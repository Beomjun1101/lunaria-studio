import {clamp, ease, lerp} from './physics.js';

export function measureHand(points, face, aspect) {
  const wrist = points[0];
  // Normalized z has the same scale as x. Include it for bending and
  // extension, so a finger aimed at the camera doesn't become a fist.
  const length = (a,b)=>Math.hypot((a.x-b.x)*aspect,a.y-b.y,((a.z-b.z)||0)*aspect);
  const across=key=>(points[5][key]+2*points[9][key]+points[13][key])/4;
  const axis=Math.atan2((wrist.x-across('x'))*aspect,wrist.y-across('y'));
  const palm = Math.max(.001,length(wrist,points[9]));
  const extended = [4,8,12,16,20].map((tip,i) => {
    const a = points[tip-3], b = points[tip-2], c = points[tip-1], d = points[tip];
    const reach = length(d,a) / Math.max(.001,length(a,b)+length(b,c)+length(c,d));
    if (i === 0) return ease((length(d,points[5])/palm-.45)/.52);
    return ease((reach-.57)/.38) * ease((length(d,wrist)/palm-.94)/.49);
  });
  // Two measured bend angles per finger, projected in metric camera
  // coordinates. Only these normalized values travel to the overlay.
  const curl=[];
  function flex(a,b,c){
    const x=length(a,b),y=length(b,c),z=length(a,c);
    if(x*y<1e-10)return 0;
    return clamp(Math.acos(clamp((z*z-x*x-y*y)/(2*x*y),-1,1))/1.8);
  }
  for(let i=1;i<21;i+=4){
    curl.push(flex(points[i],points[i+1],points[i+2]),
      flex(points[i+1],points[i+2],points[i+3]));
  }
  const [thumb,index,middle,ring,pinky] = extended;
  const spread = clamp((length(points[8],points[20])/palm-.5)/.9);
  const dx = (points[5].x-points[17].x)*aspect;
  const dy = points[5].y-points[17].y;
  // Project across the palm, perpendicular to its direction in the raw
  // camera. This sign stays fixed when turning a wrist through 90 degrees.
  const facing = (dx*Math.cos(axis)-dy*Math.sin(axis))/palm;
  // A fully extended index with three folded fingers has a score of
  // exactly one. Check isolated fingers before the closed-hand fallback.
  let style = 'palm';
  if (index>.58 && middle<.42 && ring+pinky<.8) style = 'point';
  else if (index>.68 && middle>.68 && ring+pinky<.75 && length(points[8],points[12])>.28*palm) style = 'peace';
  else if (index+middle+ring+pinky < 1.14) style = thumb>.57 ? 'thumb':'fist';
  else if (spread<.25 && ring+pinky>1.4 && index+middle>1.35) style = 'together';

  // The thumbs-up artwork already has its knuckles turned sideways. Using
  // the knuckle axis again rotates an upright thumb nearly 60 degrees.
  const tip=style==='thumb'?points[4]:style==='point'?points[8]:null;
  const vx=(wrist.x-(tip?.x??across('x')))*aspect;
  const vy=wrist.y-(tip?.y??across('y'));
  const angle=tip?Math.atan2(vx,vy)+Math.sign(facing)*(style==='thumb'?.112:.046):axis;
  const orientation=ease((Math.hypot(vx,vy)/palm-.12)/.42);
  // Bone directions in the local palm plane. Send small signed offsets
  // to the mesh, independent of hand size, camera roll and mirroring.
  const splay=[4,8,12,16,20].map((tip,i)=>{
    const a=points[tip-3],b=points[tip];
    const transverse=((b.x-a.x)*aspect*Math.cos(axis)-(b.y-a.y)*Math.sin(axis))*Math.sign(facing);
    const rest=[-.58,-.16,.05,.22,.33][i];
    return clamp((transverse/palm-rest*spread)*4,-1,1)*extended[i]*ease(Math.abs(facing)/.38);
  });
  return {
    x:(face.x-wrist.x)/face.width,
    y:(wrist.y-face.y)/(face.width*aspect),
    angle, orientation, style, spread, extended, splay, curl, facing, size:palm/(face.width*aspect)
  };
}

const poses = {
  palm:[598,776,311,613,.47], back:[595,776,317,613,.47],
  fist:[274,471,137,370,.81], peace:[274,471,137,370,.81],
  point:[274,480,137,374,.81], thumb:[274,480,137,374,.81], together:[274,480,137,374,.81]
};

// Sprite pixels in MediaPipe order, four (x,y) pairs per digit starting
// at the thumb base. Curled fingertips are estimated under the other digits.
// Node zero is the actual rig wrist, shared by the cuff and the hand.
const maltesePalm=[
  104,345, 64,279, 44,224, 11,192,
  119,199, 118,136, 118,82, 118,29,
  155,191, 168,118, 180,62, 196,9,
  194,203, 218,137, 236,87, 254,41,
  242,232, 268,200, 289,159, 307,128
];

// The puppy's pinky ends well below the other fingertips. Use the actual
// two joints on each painted finger; a common cut line for all five barely
// moves its last joint and pulls on the ring finger instead. The three
// fractions bound total shortening even with both joints fully flexed.
function belowJoint(joint,tip,y) {
  const span=joint-tip;
  return span*ease((joint-y)/span);
}
function palmFold(arm,i,y) {
  const k=i*8,tip=maltesePalm[k+7];
  return .27*(1-arm.fingers[i])*belowJoint(maltesePalm[k+1],tip,y)+
    .16*arm.curl[2*i]*belowJoint(maltesePalm[k+3],tip,y)+
    .105*arm.curl[2*i+1]*belowJoint(maltesePalm[k+5],tip,y);
}

const fingerNodes={
  palm:[
    234,519, 157,421, 115,354, 36,301,
    244,285, 223,205, 207,138, 190,65,
    316,275, 322,182, 327,103, 334,18,
    385,290, 413,208, 437,132, 461,59,
    444,345, 486,286, 524,234, 557,181
  ],
  back:[
    242,522, 157,426, 108,368, 40,307,
    247,311, 225,207, 207,137, 196,67,
    318,306, 325,186, 332,104, 338,22,
    387,320, 417,213, 440,132, 464,60,
    446,352, 494,291, 527,237, 561,183
  ],
  together:[
    88,312, 59,247, 50,202, 29,149,
    96,179, 101,118, 103,77, 108,28,
    133,168, 134,111, 135,65, 136,11,
    166,178, 165,121, 164,77, 163,28,
    197,198, 197,156, 195,123, 193,81
  ],
  peace:[
    107,302, 71,262, 100,226, 152,212,
    106,173, 95,115, 88,75, 78,26,
    143,170, 158,116, 171,77, 182,26,
    179,211, 177,186, 155,227, 138,268,
    203,246, 202,220, 178,246, 154,276
  ],
  point:[
    99,305, 64,251, 85,205, 139,199,
    102,174, 110,115, 114,75, 121,26,
    144,206, 142,169, 125,213, 125,247,
    177,224, 177,192, 157,230, 150,260,
    207,252, 204,224, 185,249, 173,271
  ],
  fist:[
    96,302, 62,252, 87,208, 141,201,
    89,217, 110,167, 110,204, 108,237,
    131,221, 152,178, 140,215, 133,251,
    168,229, 188,192, 175,231, 160,258,
    207,251, 213,216, 199,240, 186,264
  ],
  thumb:[
    110,284, 110,204, 119,146, 104,83,
    165,194, 227,191, 181,199, 153,211,
    182,236, 241,235, 185,239, 155,246,
    187,277, 241,275, 186,277, 158,281,
    183,315, 229,315, 187,311, 162,306
  ]
};

// In the five gesture sprites some fingertips are hidden. Only bend the
// extended digits along their full length. For a curled digit, move the
// visible knuckle and pad together over a much shorter range.
const extendedDigits={point:[1],peace:[1,2],thumb:[0],together:[0,1,2,3,4],fist:[]};
function gestureOffset(arm,style,x,y) {
  const nodes=fingerNodes[style],straight=extendedDigits[style];
  let dx=0,dy=0,total=0;
  for(let i=0;i<5;i++){
    const k=8*i,tx=nodes[k+6],ty=nodes[k+7];
    const pip=arm.curl[2*i],dip=arm.curl[2*i+1],fan=arm.splay[i];
    if(straight.includes(i)){
      // Start at the painted knuckle. The distal joint follows later
      // along the finger, leaving the palm and cuff at their rest width.
      const t=clamp((nodes[k+1]-y)/(nodes[k+1]-ty));
      if(!t)continue;
      const close=style==='together';
      const center=lerp(nodes[k],tx,t);
      const w=ease(1-Math.abs(x-center)/(close?33:60));
      const flex=(1-arm.fingers[i])*17*ease(t)+8*pip*ease((t-.23)/.77)+5*dip*ease((t-.54)/.46);
      dx+=w*fan*(close?3:10)*ease(t);
      dy+=w*flex*(close?.65:1);
      total+=w;
    }else{
      // A horizontal thumb covers the curled fingers on the fist, point
      // and V sprites. On the thumbs-up art the other four run sideways.
      const horizontal=i===0||style==='thumb';
      const px=nodes[k+2],py=nodes[k+3];
      const ax=horizontal?px:py,bx=horizontal?tx:ty;
      const t=clamp(((horizontal?x:y)-ax)/(bx-ax));
      const u=(x-lerp(px,tx,t))/37,v=(y-lerp(py,ty,t))/37;
      const w=ease(1-u*u-v*v);
      const grip=6*arm.fingers[i]-2*pip-2*dip;
      dx+=w*(horizontal?(i===0?1:-1)*grip:3*fan);
      dy+=w*(horizontal?3*fan:-grip);
      total+=w;
    }
  }
  const weight=ease((342-y)/30)/Math.max(1,total);
  return {x:dx*weight,y:dy*weight};
}

// Interpolate inside the same two triangles per cell as render.js. At a
// bent wrist the rasterized triangle differs from the continuous curve.
function meshPoint(x,y,cols,rows,project){
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
  const lower=u+v>1;
  const a=project((i+1)/cols,j/rows),b=project(i/cols,(j+1)/rows);
  const c=lower?project((i+1)/cols,(j+1)/rows):project(i/cols,j/rows);
  const wa=lower?1-v:u,wb=lower?1-u:v,wc=1-wa-wb;
  return {x:a.x*wa+b.x*wb+c.x*wc,y:a.y*wa+b.y*wb+c.y*wc};
}

const wrap = angle => Math.atan2(Math.sin(angle),Math.cos(angle));
const moveAngle = (angle,target,limit) => angle+clamp(wrap(target-angle),-limit,limit);

// In shoulder space, the elbow lies on a ray and the wrist bounds the
// possible length of that ray. Constrain it before placing the sleeve so a
// difference in performer and model proportions doesn't drag the hand away.
function fitElbow(angle,length,dx,dy,upper,lower,previous) {
  const reach=Math.max(.01,Math.hypot(dx,dy));
  const wrist=Math.atan2(dx,dy);
  const limit=(u,r)=>Math.acos(clamp((reach*reach+u*u-r*r)/(2*reach*u),-1,1));
  // The widest possible angle occurs at the tangent to the forearm disk.
  const tangent=clamp(Math.sqrt(Math.max(0,reach*reach-lower*lower)),170,upper);
  const maximum=limit(tangent,lower);
  let delta=wrap(angle-wrist);
  const prior=wrap(previous-wrist);
  // During a vertical lift the elbow can lie almost exactly opposite the
  // wrist. Preserve the existing side of the bend across the angle wrap.
  if(Math.abs(delta)>Math.max(maximum,2.65) && Math.abs(prior)>.12)delta=Math.sign(prior)*Math.abs(delta);
  delta=clamp(delta,-maximum,maximum);
  const along=reach*Math.cos(delta);
  const free=Math.sqrt(Math.max(0,lower*lower-(reach*Math.sin(delta))**2));
  length=clamp(length,Math.max(170,along-free),Math.min(upper,along+free));
  // Keep enough visible forearm for the cuff when pointing into the lens.
  const minimum=limit(length,110);
  if(Math.abs(delta)<minimum){
    const sign=Math.abs(delta)<.13 ? Math.sign(prior)||1 : Math.sign(delta);
    delta=sign*minimum;
  }
  return {angle:wrist+delta,length};
}

// Relaxed arms hang beside the waist, elbows slightly outward and wrists
// below the portrait crop. Coordinates are relative to the sleeve seam.
const idle={x:57,y:690,elbowX:72,elbowY:346,spread:.05,depth:.31,
  fingers:[.6,.79,.84,.74,.64],bend:.08};

export class Arm {
  raise = 0;
  attention = 0;
  angle = 0;
  spread = idle.spread;
  fingers = [...idle.fingers];
  splay = [0,0,0,0,0];
  curl = Array(10).fill(0);
  edge = 0;
  style = 'back';
  pending = '';
  hold = 0;
  missing = 1;
  transition = 1;
  depth = idle.depth;
  behind = 0;
  occluded = false;
  occlusionTime = 0;
  depthAge = 0;
  dt = 1/32;
  liftRate = 2.7;
  upperAngle = Math.atan2(idle.elbowX,idle.elbowY);
  upperLength = Math.hypot(idle.elbowX,idle.elbowY);
  radius = Math.hypot(idle.x-idle.elbowX,idle.y-idle.elbowY);
  guide = 0;
  guideAngle = 0;
  guideLength = 385;
  guideAge = Infinity;

  constructor(side) {
    this.side = side;
    this.x = 552+side*(306+idle.x);
    this.y = 812+idle.y;
    this.forearm = side*Math.atan2(idle.x-idle.elbowX,idle.elbowY-idle.y);
    this.bend=idle.bend*side;
    this.handAngle = this.forearm+this.bend;
  }

  step(found,dt,settings,origin,profile) {
    const shoulder=profile?.shoulder??306;
    const [restX,restY]=profile?.arms.wrist??[idle.x,idle.y];
    const baseline=(profile?.shoulderY??812)+restY;
    this.dt=dt;
    if(settings.attention)found=null;
    this.attention=clamp(this.attention+(settings.attention?1:-1)*dt*2.6);
    this.transition=Math.min(1,this.transition+dt/.115);
    this.missing = found ? 0 : this.missing+dt;
    const raised = !settings.attention && settings.hands && this.missing < .185;
    // A sustained tracking loss lowers the whole arm beside the body.
    // Filter relative wrist depth before changing body occlusion. A
    // single noisy z estimate must never hide a palm touching the face.
    let behind=raised&&(found?.behind??0)>.55;
    if(profile?.id==='maltese'){
      // Pose depth becomes noisy at the cheek and is sometimes missing
      // between body scans. Keep the committed layer across short gaps.
      const contact=found&&Math.hypot(found.x,found.y)<1.24;
      this.depthAge=Number.isFinite(found?.behind)?0:this.depthAge+dt;
      if(!raised||this.depthAge>.25){
        this.occluded=false;
        this.occlusionTime=0;
      }else if(!this.depthAge){
        const target=this.occluded?found.behind>.38:found.behind>(contact?.81:.64);
        this.occlusionTime=target===this.occluded?0:this.occlusionTime+dt;
        if(this.occlusionTime>=(target&&contact?.13:.059)){
          this.occluded=target;
          this.occlusionTime=0;
        }
      }
      behind=this.occluded;
    }
    this.behind=lerp(this.behind,behind?1:0,1-Math.exp(-dt*(behind?10:19)));
    const entering = this.raise === 0;
    if (!found || !raised) {
      this.contactOrigin=null;
      this.guideAge+=dt;
      if(!raised){
        this.guide*=Math.exp(-dt*15);
        const distance = Math.hypot(this.x-origin.x-this.side*(shoulder+restX),this.y-baseline);
        this.raise=clamp(this.raise-dt*clamp(3050/distance,1.95,3.45));
        const relax=1-Math.exp(-dt*12);
        this.depth=lerp(this.depth,idle.depth,relax);
        this.spread=lerp(this.spread,idle.spread,relax);
        this.edge*=1-relax;
        for(let i=0;i<5;i++){
          this.fingers[i]=lerp(this.fingers[i],idle.fingers[i],relax);
          this.splay[i]*=1-relax;
          this.curl[2*i]*=1-relax;
          this.curl[2*i+1]*=1-relax;
        }
        if(this.raise<.6&&this.style!=='back'&&this.transition===1){
          this.previousStyle=this.style;
          this.style='back';
          this.transition=0;
        }
      }
      return;
    }
    const unit = (settings.handUnit??354)*(found.confidence==null?1:(settings.reach??70)/70);
    this.live=found.confidence!=null||found.poseOnly||Number.isFinite(found.elbowConfidence);
    // Shoulder translation stays with the bodice. Retarget the measured
    // upper-arm vector relative to that seam, including foreshortening.
    const ux=(found.elbowX-found.shoulderX)*this.side;
    const uy=found.elbowY-found.shoulderY;
    const span=Math.hypot(ux,uy);
    const strength=Number.isFinite(span)&&Number.isFinite(found.elbowConfidence)
      ? ease((found.elbowConfidence-.18)/.66)*ease((span-.08)/.26) : 0;
    // The elbow often leaves the camera crop while the wrist remains in
    // view. Bridge short gaps before relaxing back to wrist-only IK.
    this.guideAge=strength>.12?0:this.guideAge+dt;
    if(strength>.12){
      const alpha=this.guide<.01?1:1-Math.exp(-25*dt);
      this.guideAngle+=wrap(Math.atan2(ux,uy)-this.guideAngle)*alpha;
      this.guideLength=lerp(this.guideLength,clamp(span*unit*.65,170,profile?.upper??410),alpha);
      this.guide=lerp(this.guide,strength,1-Math.exp(-(strength>this.guide?20:10)*dt));
    }else if(this.guideAge>.125){
      this.guide*=Math.exp(-dt*8);
    }
    const x = origin.x + clamp(found.x*unit,-890,890);
    const y = clamp(origin.y-(profile?.wristOrigin??77)+found.y*unit,-95,1640);
    // Near the face the wrist is measured relative to the eyes. Remove
    // the shared head movement *before* smoothing the relative movement.
    // Otherwise a hand resting on a cheek slips behind every turn.
    const contact=profile?.id==='maltese'&&found.confidence!=null&&!found.poseOnly
      ? ease((1.35-Math.hypot(found.x,found.y))/.38):0;
    const prior=this.contactOrigin;
    if(contact&&prior&&this.raise===1){
      const dx=origin.x-prior.x,dy=origin.y-prior.y;
      const weight=Math.min(contact,prior.weight)*ease((55-Math.hypot(dx,dy))/35);
      this.x+=dx*weight;
      this.y+=dy*weight;
    }
    this.contactOrigin=contact?{x:origin.x,y:origin.y,weight:contact}:null;
    if(this.live&&this.raise<1){
      // A camera already supplies the path. Pursue each sample from the
      // current cuff, even when tracking resumes during a return to rest.
      this.x=this.wrist?.x??origin.x+this.side*(shoulder+restX);
      this.y=this.wrist?.y??baseline;
      this.swing=0;
      this.raise=1;
    }else if(entering){
      const outward=(x-origin.x)*this.side-shoulder;
      this.liftRate=clamp(3050/Math.hypot(outward-restX,baseline-y),1.95,3.45);
      this.swing=outward>0?Math.min(55,outward*.25):-24;
    }
    this.raise=clamp(this.raise+dt*this.liftRate);
    const distance = Math.hypot(x-this.x,y-this.y);
    const rate=found.poseOnly?16:22;
    const speed=1-Math.exp(-rate*dt);
    // Retain the old small-motion filter for jitter. Respond faster to a
    // deliberate reach, especially when the camera samples below 32 Hz.
    const response=this.live
      ? 1-Math.exp(-lerp(rate,found.poseOnly?28:43,ease((distance-5)/36))*dt)
      : speed;
    const travel=entering&&!this.live?1:Math.min(response,(this.live?4900:3600)*dt/Math.max(1,distance));
    this.x = lerp(this.x,x,travel);
    this.y = lerp(this.y,y,travel);
    // When the fingers point at the lens their projection can reverse
    // in a single sample. Keep the last usable direction through that turn.
    // On a held pose even a few degrees of wrist noise sweep the fingers
    // across a cheek. Use the shortest arc, releasing the extra damping
    // as soon as the performer turns the hand or changes finger shape.
    const turn=wrap(found.angle-this.angle);
    const settle=contact*(1-ease((distance-4)/21));
    const calm=1-Math.exp(-8*dt);
    const follow=(delta,threshold)=>settle
      ? lerp(speed,calm,settle*(1-ease((Math.abs(delta)/threshold-.35)/.65))):speed;
    this.angle += turn*follow(turn,.13)*(found.orientation??1);
    const edge=found.poseOnly||!Number.isFinite(found.facing)?0:1-ease((Math.abs(found.facing)-.06)/.44);
    this.edge=lerp(this.edge,edge,1-Math.exp(-dt*15));
    const smooth=(a,b,threshold)=>lerp(a,b,follow(b-a,threshold));
    this.spread = smooth(this.spread,found.spread,.22);
    for(let i=0;i<5;i++){
      this.fingers[i]=smooth(this.fingers[i],found.extended[i],.22);
      this.splay[i]=smooth(this.splay[i],found.splay?.[i]??0,.28);
    }
    for(let j=0;j<10;j++){
      const target=found.curl?.[j]??0;
      // The distal joint follows the knuckle fractionally later as a
      // finger curls. Release both together to keep quick taps readable.
      const slower=profile?.id==='maltese'&&j%2&&target>this.curl[j];
      const response=follow(target-this.curl[j],.22);
      this.curl[j]=lerp(this.curl[j],target,slower?Math.min(response,1-Math.exp(-17*dt)):response);
    }
    this.depth = smooth(this.depth,clamp(found.size ?? .47,.25,.85),.085);
    const facing = found.facing*this.side;
    if (Math.abs(facing)>.21) this.back = facing<0;
    const style = this.back && ['palm','together'].includes(found.style) ? 'back' : found.style;
    if (style !== this.pending) {
      this.pending = style;
      this.hold = 0;
    }
    this.hold += dt;
    if ((entering||this.hold>=.06||found.splay&&!found.poseOnly) && this.style!==style && this.transition===1) {
      this.previousStyle=this.style;
      this.style=style;
      this.transition=0;
    }
  }

  joints(shoulder,profile) {
    this.profile=profile;
    const restElbow=profile?.arms.elbow??[idle.elbowX,idle.elbowY];
    const restWrist=profile?.arms.wrist??[idle.x,idle.y];
    const restY=profile?.shoulderY??812;
    const lift = ease(this.raise);
    // Follow the torso at rest, with less shoulder lift at the fingertips.
    const swing = 4*lift*(1-lift)*ease((1640-this.y)/490)*(this.swing??0);
    // Attention straightens the slight relaxed bend, even with hands in view.
    const straight=ease(this.attention);
    const wristX = lerp(shoulder.x+this.side*lerp(restWrist[0],34,straight),this.x,lift)+this.side*swing;
    const wristY = lerp(restY+lerp(restWrist[1],706,straight)+(shoulder.y-restY)*.35,this.y,lift);
    const rawX = wristX-shoulder.x, rawY = wristY-shoulder.y;
    // Two-bone IK. Shorten the projected links when the wrist points at
    // the lens. Blend toward a bent, low elbow near the shoulder singularity.
    const length = Math.max(.1,Math.hypot(rawX,rawY));
    const upper=profile?.upper??410, lower=profile?.lower??498;
    const reach = Math.min(length,upper+lower-1);
    const ratio=lerp(1,reach/length,ease(lift/.38));
    const dx=rawX*ratio, dy=rawY*ratio;
    const along = clamp((reach*reach + upper*upper - lower*lower)/(2*reach),-upper,upper);
    const arc = ease((length-110)/330);
    const poleX = clamp(68+dx*this.side*.6,-110,345);
    // Interpolate upper-arm angles on the outward arc. Mixing opposite
    // Cartesian endpoints used to collapse the shoulder during head pats.
    const overhead = ease((-dy-130)/415);
    const blend = arc*Math.max(overhead,ease((175-dy)/485)*ease(dx*this.side/240));
    const lifted = Math.PI-Math.atan2(dx*this.side,-dy)-Math.acos(along/upper);
    const theta = lerp(Math.asin(poleX/upper),lifted,blend);
    const elbowX = upper*Math.sin(theta);
    const elbowY = upper*Math.cos(theta);
    // Avoid overextending a foreshortened forearm near the chin.
    const excess = Math.max(1,Math.hypot(elbowX-dx*this.side,elbowY-dy)/lower);
    this.shoulder = shoulder;
    // Limit the upper arm in shoulder space so the sleeve never shrinks
    // to a point or flips as the wrist crosses overhead.
    const dt=this.dt;
    const ex=lerp(lerp(restElbow[0],23,straight),dx*this.side+(elbowX-dx*this.side)/excess,lift);
    const ey=lerp(lerp(restElbow[1],351,straight),dy+(elbowY-dy)/excess,lift);
    let target=Math.atan2(ex,ey);
    let lengthUpper=clamp(Math.hypot(ex,ey),170,upper);
    if(this.live&&lift>.28){
      // Fit *after* blending. Two reachable arm poses can have an
      // unreachable intermediate angle when visibility drops partway.
      const angle=target+wrap(this.guideAngle-target)*this.guide;
      const span=lerp(lengthUpper,this.guideLength,this.guide);
      // A wrist passing over its elbow has two valid bend directions.
      // Bias the elbow outward near the torso and inward for a wide lift,
      // keeping a short projected sleeve through the ambiguous frames.
      const outward=dx*this.side;
      const guideX=Math.sin(angle)*span,guideY=Math.cos(angle)*span;
      const close=ease((232-Math.hypot(guideX-outward,guideY-dy))/155);
      const pole=1.34-2*ease((outward-30)/114);
      const gx=lerp(guideX,outward+126*Math.sin(pole),close);
      const gy=lerp(guideY,dy+126*Math.cos(pole),close);
      const guided=fitElbow(Math.atan2(gx,gy),clamp(Math.hypot(gx,gy),170,upper),outward,dy,upper,lower,this.upperAngle);
      const contact=ease((lift-.28)/.72);
      target+=wrap(guided.angle-target)*contact;
      lengthUpper=lerp(lengthUpper,guided.length,contact);
    }
    let upperAngle=moveAngle(this.upperAngle,target,dt*9);
    let upperLength=lerp(this.upperLength,lengthUpper,1-Math.exp(-24*dt));
    let sx=this.side*Math.sin(upperAngle)*upperLength;
    let sy=Math.cos(upperAngle)*upperLength;
    // Near the lens the projected forearm has no reliable direction.
    // Keep the previous bend plane and enough sleeve to carry the cuff.
    const fx=dx-sx, fy=sy-dy;
    const projected=Math.hypot(fx,fy);
    // A lagging elbow can cross the wrist even when the fitted elbow
    // stays clear. Use the fitted direction through a tight camera lift,
    // fading it out during a jump in tracking to avoid a sharp turn.
    const tracking=this.live&&lift>.99;
    const jump=tracking&&this.wrist&&dt>0?Math.hypot(wristX-this.wrist.x,wristY-this.wrist.y)/dt:0;
    const direct=tracking?ease((175-projected)/65)*ease((3800-jump)/2100):0;
    const fitted=Math.atan2(dx-this.side*Math.sin(target)*lengthUpper,Math.cos(target)*lengthUpper-dy);
    const current=Math.atan2(fx,fy);
    const toward=current+wrap(fitted-current)*direct;
    const forearm=moveAngle(this.forearm,toward,dt*16*Math.max(direct,ease((projected-20)/90)));
    const radius=clamp(projected*Math.max(.4,Math.cos(toward-forearm)),110,lower+166*(1-lift));
    // Feed the rate-limited cuff direction back into the upper arm.
    // Even slow lifts need this to keep the wrist on its measured path.
    if(tracking){
      const ux=dx-Math.sin(forearm)*radius,uy=dy+Math.cos(forearm)*radius;
      upperAngle=moveAngle(this.upperAngle,Math.atan2(this.side*ux,uy),dt*9);
      const requested=clamp(Math.hypot(ux,uy),170,upper);
      upperLength=this.upperLength+clamp(requested-this.upperLength,-dt*2400,dt*2400);
      sx=this.side*Math.sin(upperAngle)*upperLength;
      sy=Math.cos(upperAngle)*upperLength;
    }
    // Rate-limit the two links together. Clamping the wrist separately
    // would leave the cuff behind or stretch the sleeve after a dropout.
    const wx=shoulder.x+sx+Math.sin(forearm)*radius, wy=shoulder.y+sy-Math.cos(forearm)*radius;
    const distance=this.wrist?Math.hypot(wx-this.wrist.x,wy-this.wrist.y):0;
    const travel=Math.min(1,dt*5150/Math.max(distance,1));
    this.upperAngle=lerp(this.upperAngle,upperAngle,travel);
    this.upperLength=lerp(this.upperLength,upperLength,travel);
    this.forearm=lerp(this.forearm,forearm,travel);
    this.radius=lerp(this.radius,radius,travel);
    this.elbow={
      x:shoulder.x+this.side*Math.sin(this.upperAngle)*this.upperLength,
      y:shoulder.y+Math.cos(this.upperAngle)*this.upperLength
    };
    this.wrist={x:this.elbow.x+Math.sin(this.forearm)*this.radius,y:this.elbow.y-Math.cos(this.forearm)*this.radius};
    // Derive lace lift from the actual sleeve direction, including when
    // circling the hand through the angle wrap at the top of the frame.
    const tilt=lift*clamp(Math.sin(this.upperAngle)+.75*(1-Math.cos(this.upperAngle)),-.4,1.62);
    this.tilt=this.raise===0?0:moveAngle(this.tilt??0,tilt,dt*8);
    let bend=wrap(this.angle-this.forearm);
    if(Math.abs(bend)>2.5) bend=Math.abs(bend)*(Math.sign(wrap(this.handAngle-this.forearm))||this.side);
    const hand=this.forearm+lerp(lerp(idle.bend,-.025,straight)*this.side,clamp(bend,-1.65,1.65),ease(lift/.58));
    const goal=moveAngle(this.handAngle,hand,dt*12);
    this.bend=clamp(wrap(goal-this.forearm),-1.7,1.7);
    this.handAngle=this.forearm+this.bend;
  }

  attach(x,y,body) {
    if (this.raise < .001 || y<728) return body;
    // Lift the lace from the shoulder seam outward. Rotating patches by
    // different amounts used to turn the outer pleats inside out.
    const sideWeight=ease((Math.abs(x-552)-208)/122);
    // The Maltese cuff joins an off-shoulder fold. Lift that fold but
    // release the fabric just below the lace so the ribs stay on the trunk.
    const knit=this.profile?.id==='maltese';
    const release=knit?ease((1090-y)/194):ease((1162-y)/112);
    const weight=sideWeight*ease((y-728)/230)*release;
    const lift=Math.sin(this.tilt*.8)*weight;
    return {x:body.x+this.side*(knit?40:74)*lift,y:body.y-(knit?78:100)*lift};
  }

  drawUpper(draw) {
    const {side,shoulder,elbow}=this;
    const dx=shoulder.x-elbow.x, dy=shoulder.y-elbow.y;
    const length=Math.max(.1,Math.hypot(dx,dy));
    const lifted=this.profile?.id==='maltese'?this.raise*ease((this.shoulder.y-this.wrist.y+100)/480):0;
    draw('sleeve',3,10,(u,v)=>{
      // Keep the upper knit tucked into the shoulder on a head pat.
      const cap=lifted*ease((.7-v)/.58);
      const w=(u-.5)*side*172*(1+.21*cap);
      const t=1.04-v*1.17+cap*24/length;
      return {x:elbow.x+dx*t+w*dy/length,y:elbow.y+dy*t-w*dx/length};
    });
  }

  drawHand(draw,style,opacity,zoom,nx,ny) {
    const {side,wrist} = this;
    const special=style==='palm'&&this.profile?.id==='maltese';
    const [width,height,cx,cy,pixels] = special?[320,512,148,414,.72]:poses[style];
    const scale=pixels*(this.profile?.arms.palmScale??1);
    const mirror = style === 'back' ? -side : side;
    const open = style==='palm' || style==='back';
    const bend=this.bend;
    const half=66*zoom;
    const curved=Math.abs(bend)>.001;
    const radius=curved?half/Math.tan(.5*bend):0;
    const cos=Math.cos(bend),sin=Math.sin(bend);
    // Strong cross-finger shears can invert a triangle if horizontal
    // compression still uses the unbent row. Follow the shortened rows
    // progressively, preserving the relaxed artwork at rest.
    const flex=open?ease((Math.max(...this.curl,1-Math.min(...this.fingers))-.4)/.3):0;
    draw(style,open?28:16,24,(u,v)=>{
      let x = (u*width-cx)*scale*zoom;
      let y = (v*height-cy)*scale*zoom;
      if (open) {
        let shift,fan;
        if(special){
          // Tip positions are not uniformly spaced on the open palm.
          // Blend between neighbouring digits away from their centres.
          const px=u*width;
          let a=0;
          while(a<3&&px>maltesePalm[8*a+14])a++;
          const b=a+1,left=maltesePalm[8*a+6],right=maltesePalm[8*b+6];
          const mix=ease(((px-left)/(right-left)-.12)/.76);
          shift=scale*lerp(palmFold(this,a,v*height),palmFold(this,b,v*height),mix);
          // The last two spans are narrower. Limit opposing splay enough
          // to keep straight adjacent digits from crossing their mesh.
          fan=lerp(this.splay[a]*(a<2?1:.58),this.splay[b]*(b<2?1:.58),mix);
        }else{
          const column=clamp((u-.075)*4.45,0,4);
          const a=Math.floor(column),b=Math.min(a+1,4);
          const extension=lerp(this.fingers[a],this.fingers[b],ease(column-a));
          const bendAt=j=>lerp(this.curl[a*2+j],this.curl[b*2+j],column-a);
          const thumb=clamp(1-column);
          const pip=bendAt(0)*ease((.39-v+.15*thumb)/.34);
          const dip=bendAt(1)*ease((.27-v+.22*thumb)/.25);
          shift=ease((.5-v)/.43)*(1-extension)*60+pip*15+dip*8;
          fan=lerp(this.splay[a],this.splay[b],ease(column-a));
        }
        y += shift*zoom;
        const row=v+flex*shift/(scale*height);
        // Move each fingertip around its own knuckle. Bound the shear
        // even for opposing adjacent digits and keep the cuff anchored.
        x += 10*zoom*fan*ease((.49-row)/.32);
        x *= 1 - (.84-this.spread)*ease((.5-row)/.43)*.31;
        x *= 1 - .32*this.edge*ease((.77-row)/.4);
        // Bring the fingers together while preserving the cuff width.
        x *= 1 - .43*ease(this.attention)*ease((.75-row)/.59);
      }else if(v*height<342){
        const offset=gestureOffset(this,style,u*width,v*height);
        x+=offset.x*scale*zoom;
        y+=offset.y*scale*zoom;
        if(this.profile?.id==='maltese'){
          // Turn a pointing or folded hand edge-on as well as an open
          // palm, tapering to zero before the painted wrist.
          x*=1-.24*this.edge*ease((342-v*height)/172);
        }
      }
      x *= mirror;
      // In a tight bend, compress the inside of the wrist before its edge
      // can cross the circle's centre or overlap the opposing tangent.
      if (curved && x*bend>0) {
        const limit = Math.abs(radius)*Math.max(1,Math.abs(y)/half);
        const excess = Math.max(0,Math.abs(x)-limit*.53);
        x -= Math.sign(x)*excess*excess/(excess+limit*.42);
      }
      // Wrap the wrist around a circular arc tangent to both palm and cuff.
      // Both ends meet their straight sections at full width. Interpolating
      // their rotated coordinates instead used to pinch a bent wrist shut.
      let sx=x,sy=y;
      if(y<=-half){
        sx=x*cos-y*sin;
        sy=x*sin+y*cos;
      }else if(curved&&y<half){
        const turn=(half-y)*bend/(2*half);
        sx=radius+(x-radius)*Math.cos(turn);
        sy=half+(x-radius)*Math.sin(turn);
      }
      return {x:wrist.x+nx*sx-ny*sy,y:wrist.y+ny*sx+nx*sy};
    },opacity);
  }

  landmarks() {
    if(!this.wrist||!this.elbow)return null;
    const nodes=[{...this.wrist}];
    // Use the draw pass as a geometry visitor. This includes the exact
    // mirrored sprite, finger deformation, scale and wrist rotation.
    this.draw((style,cols,rows,project,opacity)=>{
      if(style==='sleeve')return;
      const special=style==='palm'&&this.profile?.id==='maltese';
      const [width,height]=special?[320,512]:poses[style];
      const xy=special?maltesePalm:fingerNodes[style];
      for(let i=0;i<20;i++){
        const p=meshPoint(xy[2*i]*cols/width,xy[2*i+1]*rows/height,cols,rows,project);
        const prev=nodes[i+1];
        // The two hand passes use square-root opacity during a crossfade.
        if(prev){
          p.x=lerp(prev.x,p.x,opacity*opacity);
          p.y=lerp(prev.y,p.y,opacity*opacity);
        }
        nodes[i+1]=p;
      }
    });
    return nodes;
  }

  draw(draw) {
    const {side,elbow,wrist,style} = this;
    const dx = elbow.x-wrist.x, dy = elbow.y-wrist.y;
    const length = Math.max(1,Math.hypot(dx,dy));
    const nx=dy/length, ny=-dx/length;
    const zoom = clamp(1+(this.depth-.47)*.72,.88,1.21);
    const mix=ease(this.transition);
    if(mix<1)this.drawHand(draw,this.previousStyle,Math.sqrt(1-mix),zoom,nx,ny);
    if(mix>0)this.drawHand(draw,style,Math.sqrt(mix),zoom,nx,ny);
    const knit=this.profile?.id==='maltese';
    const short=knit?ease((315-length)/198):0;
    draw('sleeve',6,20,(u,v)=>{
      // The lace on the source image is oblique. Level the opening in
      // forearm space, overlapping the wrist by the same amount on both
      // sides. Short projected sleeves compress at the elbow, not the cuff.
      const cuff=knit?ease((.45-v)/.32):0;
      const w = (u-.5)*side*lerp(182*zoom,173,v)*(1-.15*cuff-.16*short*(1-cuff));
      const edge=cuff*(.072*Math.tanh((u-.5)*3.7)-.053);
      const t = .99*v + (5+47*v+edge*Math.min(length+42,440))/length;
      return {x:wrist.x+dx*t+w*nx, y:wrist.y+dy*t+w*ny};
    });
  }
}

export const handSprites = [...Object.keys(poses),'sleeve'];
