// MediaPipe normalizes x and z in image widths and y in image heights.
// All calculations stay in the unmirrored detector frame.
const valid=p=>Number.isFinite(p?.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&
  p.y>=0&&p.y<=1&&Number.isFinite(p.z??0)&&(p.presence??1)>=.4;
const clamp=x=>Math.min(1,Math.max(0,x));
const lipPairs=[[82,87],[13,14],[312,317]];
const cheekPairs=[[234,454],[93,323],[127,356],[132,361]];

function median(values){
  values.sort((a,b)=>a-b);
  const i=values.length>>1;
  return values.length%2?values[i]:(values[i-1]+values[i])/2;
}

// Use several bilateral axes when a matrix drops out or briefly flips.
// In a sparse mesh keep the original cheek axis as the sole fallback.
export function faceAxes(points,aspect){
  const yaw=[],roll=[],widths=[];
  for(const [i,j] of cheekPairs){
    const a=points[i],b=points[j];
    if(!valid(a)||!valid(b))continue;
    const dx=b.x-a.x,dy=(b.y-a.y)/aspect,dz=b.z-a.z;
    const span=Math.hypot(dx,dy),width=Math.hypot(span,dz);
    if(!Number.isFinite(dz)||span<=.032||dx<=.012||width<=.055)continue;
    yaw.push(-Math.atan2(dz,span));
    roll.push(-Math.atan2(dy,dx));
    widths.push(width);
  }
  if(!yaw.length)return null;
  if(yaw.length<3)return {yaw:yaw[0],roll:roll[0],width:widths[0],multiple:false};
  return {yaw:median(yaw),roll:median(roll),width:median(widths),multiple:true};
}

// Cross-check the jaw blendshape against the visible opening. Lip gap is
// measured perpendicular to the mouth line, so roll and horizontal lip
// sliding cannot turn a closed smile into a vowel. A bad pair may be
// discarded, but a single remaining pair never overrides the model.
export function mouthShape(points,aspect,faceWidth,scores){
  const a=points[61],b=points[291];
  if(!valid(a)||!valid(b)||!(faceWidth>.055))return null;
  const x=b.x-a.x,y=(b.y-a.y)/aspect;
  const span=Math.hypot(x,y);
  const width=Math.hypot(span,(b.z??0)-(a.z??0))/faceWidth;
  if(width<.16||width>.62||span<width*faceWidth*.48)return null;
  const gaps=[];
  for(const [top,bottom] of lipPairs){
    const u=points[top],v=points[bottom];
    if(!valid(u)||!valid(v))continue;
    const along=((u.x+v.x-2*a.x)*x+(u.y+v.y-2*a.y)*y/aspect)/(2*span**2);
    if(along<.12||along>.88)continue;
    const gap=(x*(v.y-u.y)/aspect-y*(v.x-u.x))/(span*faceWidth);
    if(gap>=-.016&&gap<=.34)gaps.push(Math.max(0,gap));
  }
  if(gaps.length<2||gaps.length===2&&Math.abs(gaps[0]-gaps[1])>.04)return null;
  const gap=median(gaps);
  const measured=clamp((gap-.009)*2.65);
  const paired=gaps.filter(value=>Math.abs(value-gap)<=.021).length>=2;
  // These are detector units. Guided jaw gain and the avatar's opening
  // limit remain downstream. Never amplify one noisy score at closed lips.
  const model=Number.isFinite(scores.jawOpen)?clamp(scores.jawOpen):measured;
  const trust=clamp(gap/.026)*(1-.74*clamp((Math.abs(model-measured)-.06)/.22));
  // A weak jawOpen can be zero throughout a quiet syllable. Two or
  // three agreeing lip pairs are evidence even when the model is silent.
  const jaw=Math.max(measured*.86,measured+(model-measured)*trust);
  // A tall opening alone is not evidence of pursing. Require narrow
  // corners as well. Retain the model for a closed-lip pucker.
  const oval=clamp((.315-width)/.094)*clamp((gap/width-.18)/.28);
  const round=Math.max(scores.mouthFunnel??0,scores.mouthPucker??0,oval*.74);
  // Retain the independent measurement for this camera session. A
  // blendshape bias at rest must not cancel a later visible lip gap.
  return {jaw,round:clamp(round),...(paired?{lipGap:gap}:{})};
}

// The bundled cheekPuff score can stay near zero even when both lower
// cheeks expand. Compare each side with the same person's resting face.
// The upper face supplies the scale and roll axis, independent of the jaw.
function cheekWidths(points,aspect){
  if(!(aspect>0)||!points)return null;
  const ids=[127,356,234,454,132,58,215,361,288,435,61,291,13,14];
  if(!ids.every(i=>valid(points[i])))return null;
  const [a,b,c,d]=[points[127],points[356],points[234],points[454]];
  const x=(b.x-a.x+d.x-c.x)/2,y=(b.y-a.y+d.y-c.y)/(2*aspect);
  const width2=x*x+y*y;
  if(width2<.08**2||x<.8*Math.sqrt(width2))return null;
  const cx=(a.x+b.x+c.x+d.x)/4,cy=(a.y+b.y+c.y+d.y)/4;
  const along=i=>((points[i].x-cx)*x+(points[i].y-cy)*y/aspect)/width2;
  const mouth=along(291)-along(61);
  const gap=((points[14].y-points[13].y)*x/aspect-(points[14].x-points[13].x)*y)/width2;
  if(mouth<.18||mouth>.48||Math.abs(gap)>.022)return null;
  const left=[132,58,215].map(i=>-2*along(i));
  const right=[361,288,435].map(i=>2*along(i));
  return [...left,...right].every(v=>v>.48&&v<1.24)?{left,right,mouth}:null;
}

function cheekLift(state,pose,score,points,aspect,time,dt){
  if(pose.mouthCovered||pose.jaw>.10||pose.smile>.35||
     Math.abs(pose.yaw)>.36||Math.abs(pose.pitch)>.95)return 0;
  const widths=cheekWidths(points,aspect);
  if(!widths)return 0;
  // Some faces report a high mouthPucker even with relaxed, closed lips.
  // Learn that resting score only while the visible lip gap is small.
  const base=state.neutral;
  const quiet=score<.14&&pose.smile<.22&&pose.jaw<=.065&&pose.round<=.86;
  if(!base||Math.abs(pose.pitch-base.pitch)>.16||Math.abs(pose.yaw-base.yaw)>.21){
    // Do not relearn a turned face during a glance, then a puff as the
    // new resting face on return. A sustained change can still re-centre.
    if(base?.ready){
      base.turned??=time;
      if(time-base.turned<360)return 0;
    }
    if(quiet)state.neutral={...widths,since:time,pitch:pose.pitch,yaw:pose.yaw,
      round:pose.round,count:1,noise:0};
    return 0;
  }
  base.turned=undefined;
  const rounding=Math.max(0,pose.round-base.round);
  if(pose.round>.70&&rounding>.16)return 0;
  const change=side=>median(widths[side].map((value,i)=>value-base[side][i]));
  const l=change('left'),r=change('right');
  // A noisy first frame must not make a neutral expression look inflated.
  if(!base.ready){
    if(!quiet||Math.abs(pose.round-base.round)>.24||Math.max(Math.abs(l),Math.abs(r))>.035){
      state.neutral=undefined;
      return 0;
    }
    base.count++;
    base.ready=base.count>=4&&time-base.since>=250;
  }
  // Allow a downward correction after a session starts on inflated cheeks.
  // Never absorb a held expansion into the idle reference.
  const low=Math.min(l,r),high=Math.max(l,r),spread=high-low;
  if(!base.ready||quiet&&rounding<.24&&high<.012&&spread<.055){
    const alpha=base.ready?1-Math.exp(-dt/(high<-.015?170:1700)):1/base.count;
    for(const side of ['left','right'])for(let i=0;i<3;i++)
      base[side][i]+=(widths[side][i]-base[side][i])*alpha;
    base.mouth+=(widths.mouth-base.mouth)*alpha;
    base.round+=(pose.round-base.round)*alpha;
    base.noise+=(Math.min(.010,Math.abs((l+r)/2))-base.noise)*alpha;
    return 0;
  }
  if(widths.mouth<base.mouth*.76||widths.mouth>base.mouth*1.10||
     spread>.07||high>.18||low<.010||low<high*.33)return 0;
  // Widths are doubled radii. Check both sides, then use the bilateral
  // change to cancel small opposite shifts from yaw. Require more movement
  // on a noisy feed and still reject isolated or asymmetrical shifts.
  const threshold=Math.max(.0125,3*base.noise)+.003*Math.max(rounding,pose.smile);
  return clamp(((l+r)/2-.12*spread-threshold)/.012);
}

// Cheek inflation is a sustained gesture. Require two separate camera
// observations before moving the cheeks, then use elapsed capture time
// so a slow camera does not need a long hold. Learn only quiet, relaxed
// cheeks. A held puff must never become the new resting expression.
export class MouthGestures {
  last=-Infinity;
  puff=0;
  sample(pose,scores,time,points,aspect){
    const elapsed=time-this.last;
    this.last=time;
    if(elapsed>1500||elapsed<0)this.floor=undefined;
    // At 4 Hz a normal interval already exceeds 240 ms. Only extend the
    // deadline for a consistently slow feed, never for a single late frame.
    const deadline=Math.max(240,Math.min(340,(this.period??0)*1.35));
    if(elapsed>480||elapsed<0)this.period=undefined;
    else if(elapsed>0)this.period=this.period==null?elapsed:.75*this.period+.25*elapsed;
    const hasPuff=Number.isFinite(scores.cheekPuff);
    const invalid=!hasPuff&&scores.cheekPuff!==undefined;
    if(elapsed>deadline||elapsed<0||pose.mouthCovered||invalid){
      this.puff=0;
      this.pendingPuff=false;
      this.liftSince=undefined;
      // Clear an active gesture on a dropped frame, but keep the learned
      // resting width through a short inference stall on a loaded webcam.
      if(elapsed>480||elapsed<0)this.neutral=undefined;
    }
    if(pose.mouthCovered||invalid)return {puff:0};
    const dt=Math.min(125,Math.max(0,elapsed));
    const score=hasPuff?clamp(scores.cheekPuff):0;
    if(hasPuff&&score<.18&&pose.jaw<.07&&pose.round<.20&&pose.smile<.25&&Math.abs(pose.yaw)<.45){
      this.floor??=Math.min(score,.12);
      if(score<this.floor+.04){
        const tau=score<this.floor?250:2500;
        this.floor+=(Math.min(score,.12)-this.floor)*(1-Math.exp(-dt/tau));
      }
    }
    const floor=this.floor??.055;
    const speech=clamp((pose.jaw-.065)/.14);
    // A rounded vowel, broad smile or profile can raise weak cheek scores.
    // Keep strong independent evidence during a wink or a slight head turn.
    const effort=Math.max(pose.round,pose.smile,clamp((Math.abs(pose.yaw)-.48)/.38));
    const threshold=floor+.088+.13*effort;
    // Some runtimes omit cheekPuff. The mesh still contains independent
    // lower-cheek landmarks and a measured lip seal on those frames.
    const lift=cheekLift(this,pose,score,points,aspect,time,dt);
    if(lift>.04)this.liftSince??=time;
    else this.liftSince=undefined;
    const sustained=time-this.liftSince>=80?lift:0;
    const puff=Math.max(clamp((score-threshold)/(.62-threshold))*(1-speech),sustained);
    const follow=(value,target,confirmed)=>{
      if(!confirmed&&!value)return 0;
      const tau=target>value?64:54;
      const next=value+(target-value)*(1-Math.exp(-dt/tau));
      return next<.01?0:next;
    };
    this.puff=follow(this.puff,puff,this.pendingPuff);
    this.pendingPuff=puff>.04||lift>.04;
    return {puff:this.puff};
  }
}
