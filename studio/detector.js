import {measureHand} from './hands.js';
import {HandTracker} from './hand-tracker.js';
import {Eyelids} from './eyelids.js';
import {faceAxes,mouthShape,MouthGestures} from './face-nodes.js';
import {collectFaceNodes} from './node-view.js';
import {CheekSensor} from './cheek-sensor.js';

const validXY=p=>Number.isFinite(p?.x) && Number.isFinite(p?.y);

// Estimate the face scale from the cheek span in 3D, so turning to profile
// doesn't suddenly magnify hand travel. Depth uses the same units as x.
export function faceReference(points,aspect,previous,dt,eyes=eyeCenters(points),halfSpan=.22) {
  if (!points || !Number.isFinite(aspect) || aspect<=0) return null;
  const a=points[454], b=points[234];
  const [left,right]=eyes;
  if (!validXY(a) || !validXY(b) || (!left&&!right)) return null;
  const width=Math.max(.055,Math.hypot(a.x-b.x,(a.y-b.y)/aspect,(a.z-b.z)||0));
  if (!Number.isFinite(width)) return null;
  const blend=previous && dt<500 ? 1-Math.exp(-Math.max(0,dt)/170) : 1;
  // A single missing corner need not invalidate the cheeks, mouth and
  // head transform. Estimate only the pivot, not the missing landmark.
  const eye=left||right,offset=left?-halfSpan:halfSpan;
  const center=left&&right?mean(left,right):{
    x:eye.x+offset*(a.x-b.x),y:eye.y+offset*(a.y-b.y)
  };
  return {...center,width:previous ? previous.width+(width-previous.width)*blend : width};
}

const clamp01=x=>Math.max(0,Math.min(1,x));
const confidence=p=>validXY(p)?clamp01(Math.min(p.visibility??1,p.presence??1)):0;
const mean=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const distance=(a,b,aspect)=>Math.hypot(a.x-b.x,(a.y-b.y)/aspect);
const relative=(p,ref,aspect)=>({
  x:(ref.x-p.x)/ref.width,y:(p.y-ref.y)/(ref.width*aspect)
});

function eyeCenters(points){
  function center(a,b){
    if(!validXY(a)||!validXY(b)||(a.presence??1)<.4||(b.presence??1)<.4)return null;
    return mean(a,b);
  }
  return [center(points?.[362],points?.[263]),center(points?.[33],points?.[133])];
}

// A finger can pass over a lid or lip while the palm stays below the chin.
// Use distances in image-width units, including on a portrait camera.
function masksPoint(hand,point,width,aspect){
  if(hand?.length!==21||!hand.every(validXY))return false;
  const palm=distance(hand[0],hand[9],aspect);
  if(distance(point,mean(hand[0],hand[9]),aspect)<Math.min(.32*width,.52*palm))return true;
  const radius=Math.min(.055*width,.12*palm);
  for(let tip=4;tip<=20;tip+=4)for(let j=tip-3;j<tip;j++){
    const a=hand[j],b=hand[j+1];
    const dx=b.x-a.x,dy=(b.y-a.y)/aspect;
    const x=point.x-a.x,y=(point.y-a.y)/aspect;
    const length2=dx*dx+dy*dy;
    if(length2===0||length2>(.4*width)**2)continue;
    const t=clamp01((dx*x+dy*y)/length2);
    if((x-t*dx)**2+(y-t*dy)**2<radius*radius)return true;
  }
  return false;
}

// Pose indices are anatomical. Image coordinates stay unmirrored until
// projection. The avatar's left arm is the user's left in a selfie preview.
function bodyNodes(points,age){
  const weight=clamp01((165-age)/100);
  function node(i,threshold=.45){
    const p=points?.[i],score=confidence(p)*weight;
    if(!(score>=threshold)||p.x<-.05||p.x>1.05||p.y<-.05||p.y>1.05)return null;
    return {x:p.x,y:p.y,confidence:score,...(Number.isFinite(p.z)?{z:p.z}:{})};
  }
  return [0,1].map(i=>{
    const shoulder=node(11+i),elbow=node(13+i),wrist=node(15+i,.38);
    const index=node(19+i,.4),pinky=node(17+i,.4);
    if(!shoulder&&!elbow&&!wrist)return null;
    return {shoulder,elbow,wrist,tip:index&&pinky?mean(index,pinky):index||pinky};
  });
}

function bodyReference(points,arms,aspect,previous){
  const a=arms[0]?.shoulder,b=arms[1]?.shoulder;
  if(!a||!b)return null;
  const span=distance(a,b,aspect);
  if(span<.055||a.x-b.x<.035)return null;
  const center=mean(a,b);
  const eyes=confidence(points[2])>.55&&confidence(points[5])>.55?mean(points[2],points[5]):null;
  const anchor=eyes??{x:center.x,y:center.y-span*aspect*.52};
  const width=Math.max(.045,span*.43);
  // A hand can cover the face while the upper body stays visible.
  // Stay on the same scale as the last face when switching references.
  if(!previous || width<previous.width*.45 || width>previous.width*2.2)
    return {...anchor,width};
  return {x:previous.x*.72+anchor.x*.28,y:previous.y*.72+anchor.y*.28,
    width:previous.width*.95+width*.05};
}

function withElbow(hand,arm,reference,aspect){
  if(!hand||!arm?.shoulder||!arm.elbow)return hand;
  const shoulder=relative(arm.shoulder,reference,aspect);
  const elbow=relative(arm.elbow,reference,aspect);
  const length=Math.hypot(elbow.x-shoulder.x,elbow.y-shoulder.y);
  if(length<.08||length>3.6)return hand;
  let weight=Math.min(arm.shoulder.confidence,arm.elbow.confidence);
  if(arm.wrist&&!hand.poseOnly){
    const p=relative(arm.wrist,reference,aspect);
    // Don't guide the elbow toward an unrelated wrist during a crossing.
    weight*=clamp01((1.18-Math.hypot(hand.x-p.x,hand.y-p.y))/.72);
  }
  if(weight<.4)return hand;
  const dz=arm.wrist?.z-arm.shoulder.z;
  const depth=Number.isFinite(dz)&&weight>.55?{behind:clamp01((dz/reference.width-.22)/.48)}:{};
  return {...hand,...depth,shoulderX:shoulder.x,shoulderY:shoulder.y,
    elbowX:elbow.x,elbowY:elbow.y,elbowConfidence:weight};
}

// In a heavy overlap the body model can report the same forearm twice.
// Wrists alone can legitimately touch, so require matching elbows as well.
function copiedForearm(arms,ref,aspect){
  const [a,b]=arms;
  if(!a?.wrist||!b?.wrist||!a.elbow||!b.elbow ||
     distance(a.wrist,b.wrist,aspect)>.08*ref.width ||
     distance(a.elbow,b.elbow,aspect)>.08*ref.width)return -1;
  const score=arm=>arm.shoulder ? Math.min(arm.wrist.confidence,arm.elbow.confidence)/
    (1+distance(arm.elbow,arm.shoulder,aspect)/ref.width) : 0;
  return score(a)>=score(b)?1:0;
}

function coarseHand(arm,i,ref,aspect,last,now,bodyTime){
  const {wrist,elbow,tip}=arm;
  const pos=relative(wrist,ref,aspect);
  if(wrist.confidence<.55||wrist.x<0||wrist.x>1||wrist.y<0||wrist.y>1)return null;
  // Hold only the finger articulation when hand detection disappears.
  // The wrist continues moving with the forearm during that interval.
  const prior=last&&now-last.time<300?last.hand:null;
  const towardTip=tip&&distance(tip,wrist,aspect)>.09*ref.width;
  // Do not rewind a tracked wrist to an older pose while the hand is hidden.
  if(prior && bodyTime<=last.time && Math.hypot(pos.x-prior.x,pos.y-prior.y)>.18)return null;
  if(!prior){
    if(!arm.shoulder||!elbow)return null;
    const upper=distance(arm.shoulder,elbow,aspect)/ref.width;
    const lower=distance(elbow,wrist,aspect)/ref.width;
    if(upper<.08 || upper>3.6 || lower>3.6 || (lower<.08&&!towardTip))return null;
  }
  let angle=prior?.angle;
  // Keep the finger shape briefly, but provide a fresh direction for
  // the wrist. The display filter blends from the last confirmed palm.
  if(towardTip||elbow){
    const a=towardTip?tip:wrist,b=towardTip?wrist:elbow;
    if(towardTip||distance(a,b,aspect)>.08*ref.width)angle=Math.atan2((b.x-a.x)*aspect,b.y-a.y);
  }
  const side=i?1:-1;
  const relaxed={style:'together',extended:[.65,.85,.86,.78,.72],spread:.16,
    size:.45,facing:side,side};
  return {...(prior||relaxed),...pos,angle,poseOnly:true,confidence:wrist.confidence};
}

const root=new URL('../runtime/',import.meta.url);
// Use a detached HTML canvas for main-thread recovery. Retrying with
// the same OffscreenCanvas backend can repeat a WebKit worker failure.
const options=part=>({
  ...(typeof document!=='undefined'?{canvas:document.createElement('canvas')}:{}),
  baseOptions:{modelAssetPath:new URL(part+'_landmarker.task',root).href,
  delegate:'CPU'},runningMode:'VIDEO'});
async function vision(){
  const tasks=await import('../runtime/vision_bundle.mjs');
  const files=await tasks.FilesetResolver.forVisionTasks(new URL('wasm',root).href);
  return {...tasks,files};
}
export async function prepareBody(){
  const {PoseLandmarker,files}=await vision();
  return PoseLandmarker.createFromOptions(files,{
    ...options('pose'),numPoses:1,minPoseDetectionConfidence:.4,
    minPosePresenceConfidence:.4,minTrackingConfidence:.45,outputSegmentationMasks:false
  });
}
export async function prepare({body=true,faceOnly=false}={}) {
  const {FaceLandmarker,HandLandmarker,files}=await vision();
  const faceModel = await FaceLandmarker.createFromOptions(files,{
    ...options('face'),numFaces:1,outputFaceBlendshapes:true,
    outputFacialTransformationMatrixes:true,minTrackingConfidence:.41,
    minFaceDetectionConfidence:.43,minFacePresenceConfidence:.4
  });
  // The face network supplies eyelids, jaw, cheeks and head rotation.
  // Skip both of the other WASM graphs before allocating their weights.
  if(faceOnly)return new Detector(faceModel,null,null,true);
  let handModel;
  try {
    handModel = await HandLandmarker.createFromOptions(files,{
      ...options('hand'),numHands:2,minHandDetectionConfidence:.38,
      minHandPresenceConfidence:.38,minTrackingConfidence:.42
    });
  } catch (error) {
    faceModel.close();
    throw error;
  }
  let poseModel;
  try {
    if(body)poseModel=await prepareBody();
  } catch {
    // The optional body network must never take down face and finger tracking.
  }
  return new Detector(faceModel,handModel,poseModel);
}

export class Detector {
  eyelids = new Eyelids();
  mouthGestures = new MouthGestures();
  setCheekEnabled(enabled){
    if(enabled){this.cheekSensor??=new CheekSensor();return;}
    this.cheekSensor?.dispose();
    this.cheekSensor=null;
  }
  lastFace = -Infinity;
  lastPose = -Infinity;
  lastBody = -Infinity;
  lastFingers = [null,null];
  lowerScale = 1;
  torsoWidth = 1;
  adjustment=[{x:0,y:0},{x:0,y:0}];
  mount='front';
  lap=0;
  lastPair=-Infinity;
  setMount(mount){
    const next=mount==='lap'?'lap':'front';
    if(this.mount===next)return;
    this.mount=next;
    // A camera change may happen while the shoulders are outside the crop.
    // Restore the original scale when the low-angle correction fades out.
    if(next==='lap')this.frontScale={width:this.torsoWidth,height:this.lowerScale};
  }
  // Keep the camera observations and the hand assignment in image space.
  // At a low angle the near hand looks larger and projects higher. Filter
  // the scale cue, never the wrist itself, and pin face contacts to the eyes.
  lapHand(hand,mapped,correction,blend){
    const free=clamp01((Math.hypot(hand.x,hand.y)-.8)/.76);
    const near=clamp01((hand.size-.63)/.61);
    correction.near=(correction.near??near)*(1-blend)+near*blend;
    const x=mapped.x-correction.near*Math.max(-.33,Math.min(.33,mapped.x*.19));
    const y=mapped.y+.24*correction.near*clamp01((1.95-mapped.y)/.9);
    mapped.x+=this.lap*(hand.x+(x-hand.x)*free-mapped.x);
    mapped.y+=this.lap*(hand.y+(y-hand.y)*free-mapped.y);
    if(mapped.elbowConfidence){
      // Apply the same horizontal fit to both ends of the upper arm.
      const scale=1+this.lap*(this.torsoWidth-1);
      mapped.shoulderX*=scale;
      mapped.elbowX*=scale;
    }
    return mapped;
  }
  // Fit in shoulder spans. Use the mean upper / lower gains from paired
  // performer and avatar motion, so moving an elbow alone cannot move a
  // stationary wrist. Keep the articulated elbow as an independent guide.
  // Keep close face contacts on the eye anchor, independent of body size.
  matchArm(i,hand,mapped,arms,ref,time){
    const correction=this.adjustment[i];
    const a=arms[0]?.shoulder,b=arms[1]?.shoulder;
    let dx=0,dy=0;
    if(hand?.elbowConfidence&&a&&b){
      const width=(a.x-b.x)/ref.width;
      if(width>.95&&width<4.3){
        const x1=hand.x-hand.shoulderX,y1=hand.y-hand.shoulderY;
        const scale=1.73/width;
        const x=(i?1:-1)*.865+scale*1.0555*x1;
        const y=1.18+scale*.9102*y1;
        const free=clamp01((Math.hypot(hand.x,hand.y)-.8)/.8);
        const strength=free*hand.elbowConfidence;
        dx=Math.max(-.34,Math.min(.34,x-mapped.x))*strength;
        dy=Math.max(-.38,Math.min(.38,y-mapped.y))*strength;
      }
    }
    const blend=correction.time==null?1:1-Math.exp(-Math.min(120,time-correction.time)/72);
    correction.time=time;
    correction.x+=blend*(dx-correction.x);
    correction.y+=blend*(dy-correction.y);
    const result={...mapped,x:mapped.x+correction.x,y:mapped.y+correction.y};
    return this.lap?this.lapHand(hand,result,correction,blend):result;
  }
  // A real performer's eye-to-shoulder distance differs from the portrait.
  // Preserve face touches and fit lower wrists to the illustrated neckline.
  fitBody(arms,ref,aspect,time){
    const a=arms[0]?.shoulder,b=arms[1]?.shoulder;
    const partial=!a||!b;
    // A cropped shoulder can still provide height and a rough half span.
    // Never turn it into a synthetic tilt, elbow guide or diagnostic node.
    if(partial&&(this.mount!=='lap'||!(a||b)||time-this.lastFace>200||time-this.lastPair<300))return null;
    const center=relative(partial?a||b:mean(a,b),ref,aspect);
    const width=partial?2*center.x*(a?-1:1):(a.x-b.x)/ref.width;
    if(width<.95||center.y<.6-.16*this.lap||center.y>2.5||
      Math.abs(center.x)>(partial?2.25:1.45))return null;
    const target=Math.min(1.16+.29*this.lap,Math.max(.64,(1.18-.4)/(center.y-.4)));
    const previous=this.lastFit??(this.lap?this.lastView:null);
    const blend=(previous==null?1:1-Math.exp(-Math.min(90,time-previous)/450))*
      (partial ? .36*this.lap : 1);
    this.lowerScale+=(target-this.lowerScale)*blend;
    const widthScale=Math.max(.74-.12*this.lap,Math.min(1.1,1.78/width));
    this.torsoWidth+=(widthScale-this.torsoWidth)*blend;
    this.lastFit=time;
    if(partial)return null;
    this.lastPair=time;
    return {roll:Math.atan2((b.y-a.y)/aspect,a.x-b.x),shift:center.x,height:center.y,sampleTime:this.lastBody};
  }
  constructor(faceModel,handModel,poseModel,faceOnly=false) {
    this.faceOnly=faceOnly;
    if(!faceOnly)this.tracker=new HandTracker();
    this.faceModel=faceModel;
    this.handModel=handModel;
    this.poseModel=poseModel;
  }

  feedBody(points,time){
    if(points?.length===33&&time>=this.lastBody){
      this.body=points;
      this.lastBody=time;
    }
  }
  visibleWrist(time){
    return time-this.lastBody<(this.loaded?220:150)&&[15,16].some(index=>{
      const p=this.body?.[index];
      return confidence(p)>.48&&p.y>=0&&p.y<=1&&p.x>=0&&p.x<=1;
    });
  }
  scanPlan(time){
    if(this.faceOnly)return {skipPalm:true,bodyInterval:Infinity};
    // At 5–9 Hz the usual 95/106 ms budgets run all three networks on
    // every frame. Stagger idle probes only after four empty hand scans.
    // A visible wrist or active hand always keeps the full scan cadence.
    const gap=time-this.lastScan;
    // Once inference itself consistently exceeds 180 ms, a 300 ms gap
    // is normal cadence. Do not restart every idle network at that point.
    // A one-off stall (or a slow camera with cheap inference) still gets
    // a full scan, as does reacquisition after a long interruption.
    const sparse=this.loaded!==false&&gap>=80&&gap<(this.overloaded?480:240);
    const idle=this.emptyHands>=4&&!this.visibleWrist(time);
    // On a loaded device a partial blink warrants one immediate face
    // result. Defer only idle scans, for one frame, with a cooldown.
    // A visible wrist, late sample or long gap always runs the usual plan.
    if(idle&&this.loaded&&this.lidFollow===this.lastScan&&gap>0&&gap<=135&&
       time-this.lastPalm<185&&time-(this.lastPriority??-Infinity)>480){
      this.lastPriority=time;
      return {skipPalm:true,bodyInterval:Infinity};
    }
    const skipPalm=idle&&(sparse?this.lastPalm===this.lastScan:time-this.lastPalm<(this.loaded?106:74));
    const bodyInterval=idle&&sparse&&!skipPalm?Math.max(180,gap+1):this.loaded?95:this.poseModel?48:50;
    return {skipPalm,bodyInterval};
  }
  scanHands(frame,time){
    const hands=this.handModel.detectForVideo(frame,time);
    this.lastPalm=time;
    this.emptyHands=hands?.landmarks?.length?0:(this.emptyHands||0)+1;
    return hands;
  }
  scan(frame,time,plan=this.scanPlan(time)){
    this.lastScan=time;
    const face=this.faceModel.detectForVideo(frame,time);
    const hands=plan.skipPalm?null:this.scanHands(frame,time);
    return {face,hands,skippedPalm:plan.skipPalm,bodyInterval:plan.bodyInterval};
  }
  measureArms(reference,hands,aspect,timestamp){
    const arms=this.faceOnly?[null,null]:bodyNodes(this.body,Math.max(0,timestamp-this.lastBody-(this.parallelPose?50:0)));
    const torso=bodyReference(this.body,arms,aspect,this.reference);
    if(reference){
      this.reference=reference;
      this.lastFace=timestamp;
    }else if(torso&&(this.mount!=='lap'||timestamp-this.lastFace>250)){
      this.reference=torso;
    }
    const ref=this.reference??{x:.5,y:.35,width:Math.min(.38,.32/aspect)};
    if(this.faceOnly){
      const nodes={aspect,mount:this.mount,face:reference||null,reference:ref,arms,poseAvailable:false,hands:[null,null]};
      return {nodes,guided:[null,null],shoulders:null};
    }
    const mount=this.mount==='lap'?1:0;
    const elapsed=this.lastView==null?Infinity:Math.max(0,timestamp-this.lastView);
    const mix=1-Math.exp(-elapsed/130);
    this.lap+=(mount-this.lap)*mix;
    if(Math.abs(mount-this.lap)<.001)this.lap=mount;
    if(!mount&&this.frontScale){
      this.torsoWidth+=(this.frontScale.width-this.torsoWidth)*mix;
      this.lowerScale+=(this.frontScale.height-this.lowerScale)*mix;
      if(!this.lap)this.frontScale=null;
    }
    const shoulders=this.fitBody(arms,ref,aspect,timestamp);
    this.lastView=timestamp;
    const duplicate=copiedForearm(arms,ref,aspect);
    const wrists=arms.map((arm,i)=>i!==duplicate&&arm?.wrist?{
      ...relative(arm.wrist,ref,aspect),confidence:arm.wrist.confidence,age:timestamp-this.lastBody}:null);
    const pointsByHand=new Map();
    const candidates=(hands?.landmarks??[]).map((points,i)=>{
      if (points?.length!==21) return null;
      for (const p of points) if (!validXY(p)) return null;
      const label=hands.handedness?.[i]?.[0];
      // The pose and hand tasks see the same unmirrored camera. Match
      // anatomical sides here; the x coordinate is already mirrored.
      const confidence=Number.isFinite(label?.score) ? label.score : .5;
      const hand={...measureHand(points,ref,aspect),
        side:label?.categoryName==='Left'?-1:1,confidence:label?confidence:.5};
      pointsByHand.set(hand,points.map(p=>({x:p.x,y:p.y})));
      return hand;
    }).filter(Boolean);
    // Two near-identical landmark sets can be detections of one palm.
    // Compare every finger, so touching wrists or crossed arms stay distinct.
    const [a,b]=candidates;
    if(a&&b && pointsByHand.get(a).every((p,j)=>
      distance(p,pointsByHand.get(b)[j],aspect)<.04*ref.width)){
      candidates.splice(a.confidence>=b.confidence?1:0,1);
    }
    const pair=this.tracker.match(candidates,timestamp,wrists);
    const nodes={aspect,mount:this.mount,face:reference||null,reference:ref,arms,poseAvailable:!!(this.poseModel||this.parallelPose),
      hands:pair.map(hand=>pointsByHand.get(hand)??null)};
    const guided=pair.map((hand,i)=>{
      if(hand)this.lastFingers[i]={time:timestamp,hand};
      else if(wrists[i]){
        // A crossing can briefly produce two pose wrists for the same hand.
        const other=pair[1-i];
        if(other&&Math.hypot(other.x-wrists[i].x,other.y-wrists[i].y)<.28)return null;
        hand=coarseHand(arms[i],i,ref,aspect,this.lastFingers[i],timestamp,this.lastBody);
      }
      const value=withElbow(hand,arms[i],ref,aspect);
      if(!value)return null;
      const fit=y=>y+Math.max(0,y-.4)*(this.lowerScale-1);
      const y=fit(value.y);
      const chest=clamp01((y-.55)/.95);
      const x=value.x*(1+chest*(this.torsoWidth-1));
      // Leave room for a crossed forearm above the lower edge of the crop.
      const mapped={...value,x,y:y-.42*Math.max(0,Math.min(1,y-1.8))};
      if(value.elbowConfidence){
        mapped.shoulderY=fit(value.shoulderY);
        mapped.elbowY=fit(value.elbowY);
      }
      return this.matchArm(i,value,mapped,arms,ref,timestamp);
    });
    return {nodes,guided,shoulders};
  }
  infer(frame,timestamp,scan) {
    const aspect=(frame.videoWidth||frame.width)/(frame.videoHeight||frame.height);
    if (!Number.isFinite(aspect) || aspect<=0) return null;
    const capture=scan??this.scan(frame,timestamp);
    const result=capture.face;
    // Leave processing time for the fingers and facial expression. Shoulder
    // motion is slower, so sample it at most about 20 times per second.
    if(this.poseModel&&timestamp-this.lastPose>=(capture.bodyInterval??48)){
      this.lastPose=timestamp;
      try{
        const body=this.poseModel.detectForVideo(frame,timestamp)?.landmarks?.[0];
        this.feedBody(body,timestamp);
        this.poseErrors=0;
      }catch{
        this.poseErrors=(this.poseErrors||0)+1;
        if(this.poseErrors>=3){
          this.poseModel.close();
          this.poseModel=null;
        }
      }
    }
    // A body reply can arrive after the scan. Check the current frame for
    // a newly raised hand before trusting a blink or exposed mouth.
    const hands=this.faceOnly?null:capture.skippedPalm&&this.visibleWrist(timestamp)?
      this.scanHands(frame,timestamp):capture.hands;
    const points=result?.faceLandmarks?.[0];
    const eyes=eyeCenters(points);
    const previous=this.reference,age=timestamp-this.lastFace;
    if(age>1500)this.halfSpan=undefined;
    let reference=faceReference(points,aspect,previous,age,eyes,this.halfSpan);
    const covered=eyes.map(eye=>!!(reference&&eye&&hands?.landmarks?.some(
      h=>masksPoint(h,eye,reference.width,aspect))));
    if(covered.some(Boolean)){
      // Reject masked samples before fitting the pivot or learning an
      // aperture. A fully covered frame must not seed the next rotation.
      for(let i=0;i<2;i++)if(covered[i])eyes[i]=null;
      reference=faceReference(points,aspect,previous,age,eyes,this.halfSpan);
    }else if(reference&&eyes.every(Boolean)){
      const span=distance(points[454],points[234],aspect);
      const ratio=distance(...eyes,aspect)/(2*span);
      if(ratio>.13&&ratio<.33)this.halfSpan=ratio;
    }
    const {nodes,guided,shoulders}=this.measureArms(reference,hands,aspect,timestamp);
    const m=result?.facialTransformationMatrixes?.[0]?.data;
    const categories=result?.faceBlendshapes?.[0]?.categories;
    const axes=reference&&faceAxes(points,aspect);
    const rotation=reference&&faceRotation(axes,m,this.rotation,timestamp);
    if(!rotation){
      return {occluded:true,hands:guided,nodes,shoulders,independent:guided.some(Boolean)};
    }
    this.rotation={...rotation,time:timestamp};
    nodes.eyes=eyes;
    const mouth=validXY(points[13])&&validXY(points[14])?mean(points[13],points[14]):null;
    const mouthCovered=mouth&&hands?.landmarks?.some(h=>masksPoint(h,mouth,reference.width,aspect));
    const scores=Object.fromEntries((categories??[]).filter(item=>Number.isFinite(item?.score)).map(item=>[item.categoryName,item.score]));
    const blink=this.eyelids.measure(points,aspect,{
      closedL:scores.eyeBlinkLeft,closedR:scores.eyeBlinkRight,yaw:rotation.yaw
    },timestamp,covered);
    const pose=measurePose(reference,guided,rotation,scores,eyes,blink);
    // Only a scalar above the learned open-eye floor leaves the detector.
    const effort=Math.min(scores.eyeBlinkLeft-(this.eyelids.left.floor??0),
      scores.eyeBlinkRight-(this.eyelids.right.floor??0));
    if(Number.isFinite(effort))pose.blinkEffort=clamp01(effort);
    const closing=Math.min(blink.closedL,blink.closedR);
    if(effort>.14&&closing>.12&&closing<.75&&Math.abs(blink.closedL-blink.closedR)<.16&&
       !covered.some(Boolean)&&eyes.every(Boolean))this.lidFollow=timestamp;
    if(mouthCovered){
      pose.mouthCovered=true;
      // Keep a brief hand crossing from cutting off a syllable. Do not
      // renew this sample or expose the held values as current readings.
      const last=this.lastMouth;
      const hold=last?clamp01((260-(timestamp-last.time))/150):0;
      for(const key of ['jaw','round','smile','frown'])pose[key]=(last?.[key]??0)*hold;
    }else{
      const shape=mouthShape(points,aspect,axes?.width??reference.width,scores);
      if(shape)Object.assign(pose,shape);
      this.lastMouth={time:timestamp,jaw:pose.jaw,round:pose.round,smile:pose.smile,frown:pose.frown};
    }
    Object.assign(pose,this.mouthGestures.sample(pose,scores,timestamp,points,aspect));
    if(this.cheekSensor&&!covered.some(Boolean)){
      const cheeks=this.cheekSensor.samplePair(frame,points,pose);
      if(cheeks)pose.cheekSignal=cheeks;
    }
    for(const [i,key] of ['closedL','closedR'].entries()){
      const brow=i?'browR':'browL';
      if(eyes[i])this[key]={value:blink[key],brow:pose[brow],time:timestamp};
      else{
        const last=this[key];
        // Preserve the last visible brow and lid briefly. Never use
        // the occlusion to renew their timestamp or learn a new brow.
        const hold=last?clamp01((280-(timestamp-last.time))/140):0;
        if(!blink[key])blink[key]=(last?.value??0)*hold;
        pose[brow]=(last?.brow??0)*hold;
      }
    }
    nodes.features={};
    for(const [id,j] of Object.entries({nose:1,chin:152,browL:334,browR:105})){
      if(validXY(points[j]))nodes.features[id]={x:points[j].x,y:points[j].y};
    }
    if(mouth&&!mouthCovered)nodes.features.mouth=mouth;
    nodes.detail=collectFaceNodes(points,eyes,pose);
    nodes.blink=blink;
    if(covered.some(Boolean))pose.eyeCovered=true;
    else if(!eyes.every(Boolean))pose.eyeMissing=true;
    return {...pose,...blink,eyeMeasured:true,nodes,shoulders};
  }

  release() {
    this.setCheekEnabled(false);
    this.faceModel.close();
    this.handModel?.close();
    this.poseModel?.close();
  }
}

// Use the 3D cheek axis when the transform drops out in a turn. Its
// depth sign is opposite to camera-space Z. Normalize on the unmirrored
// image and mirror only once. Raw coordinates never leave the detector.
function faceRotation(axes,m,last,time){
  const recent=last&&time-last.time<380;
  if(!m||![0,1,8,9,10].every(k=>Number.isFinite(m[k]))||
      Math.hypot(m[8],m[10])<.45||Math.hypot(m[0],m[1])<.12){
    if(!axes)return null;
    return {yaw:axes.yaw,pitch:recent?last.pitch:0,roll:axes.roll};
  }
  let yaw=-Math.atan2(m[8],m[10]);
  const pitch=-Math.atan2(m[9],Math.hypot(m[8],m[10]));
  let roll=Math.atan2(m[1],m[0]);
  if(axes&&recent&&(axes.multiple||Math.abs(Math.sin(axes.yaw)*axes.width)>.012)){
    // A single bad matrix may flip or reset while the cheeks keep
    // turning. Only use the second observation when it is consistent.
    if(Math.abs(yaw-axes.yaw)>.27&&Math.abs(axes.yaw-last.yaw)<.22&&Math.abs(yaw-last.yaw)>.3)
      yaw=axes.yaw;
    if(Math.abs(roll-axes.roll)>.42&&Math.abs(axes.roll-last.roll)<.22)roll=axes.roll;
  }
  return {yaw,pitch,roll};
}

function measurePose(reference,pair,rotation,scores,eyes,blink) {
  const b=new Proxy(scores,{get:(target,key)=>target[key]??0});
  // A winking eye can report a large fictitious look direction. Transfer
  // its weight continuously to the visible eye as the eyelid comes down.
  const left=eyes[0]?clamp01((.88-blink.closedL)/.58):0;
  const right=eyes[1]?clamp01((.88-blink.closedR)/.58):0;
  const scale=2/Math.max(.5,left+right);
  const l=left*scale,r=right*scale;
  // MediaPipe uses camera coordinates. Mirror horizontally for the performer's view.
  return {
    hands:pair,
    ...rotation,x:.5-reference.x, y:reference.y-.42,
    gazeX:l*(b.eyeLookInLeft-b.eyeLookOutLeft)+r*(b.eyeLookOutRight-b.eyeLookInRight),
    gazeY:l*(b.eyeLookDownLeft-b.eyeLookUpLeft)+r*(b.eyeLookDownRight-b.eyeLookUpRight),
    smile:(b.mouthSmileLeft+b.mouthSmileRight)*.5,
    frown:(b.mouthFrownLeft+b.mouthFrownRight)*.5,
    jaw:b.jawOpen, round: Math.max(b.mouthFunnel,b.mouthPucker),
    browL:b.browInnerUp*.52+b.browOuterUpLeft-b.browDownLeft,
    browR:b.browInnerUp*.52+b.browOuterUpRight-b.browDownRight,
    wide:Math.max(left*b.eyeWideLeft,right*b.eyeWideRight)
  };
}
