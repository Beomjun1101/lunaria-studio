import {FPS, interval} from './clock.js';
import {rest, clamp, ease, lerp} from './physics.js';

const yawGain=(yaw,profile)=>(yaw<0?profile?.left:profile?.right)??1.95;
const guidedTurn=.92;

function angles(raw,center,mount){
  let yaw=raw.yaw-center.yaw,roll=raw.roll-center.roll;
  if(mount==='lap'){
    // A turn seen from below also tilts the projected eye line. Undo the
    // camera's elevation before applying the usual portrait sensitivities.
    const pitch=clamp(center.pitch,-.78,.78);
    const c=Math.cos(pitch),s=Math.sin(pitch);
    yaw=Math.atan2(Math.sin(yaw)*c,Math.cos(yaw));
    roll=Math.atan2(Math.sin(roll)*Math.cos(yaw)+s*Math.sin(yaw)*Math.cos(roll),c*Math.cos(roll));
  }
  return {yaw,roll};
}

// Compare the inner-lip separation (in face widths) with the user's
// own resting gap, independently of the jaw blendshape score.
function partedLips(raw,center,profile){
  if(raw.mouthCovered||!Number.isFinite(raw.lipGap))return 0;
  const restGap=profile?.lipRest??clamp(center.lipGap??.006,0,.018);
  return Math.max(0,raw.lipGap-restGap);
}

function visibleJaw(raw,center,profile){
  const floor=profile?.closed??(Math.min(center.jaw,.065)+.012);
  const model=clamp((raw.jaw-floor)*(profile?.jawGain??2.15));
  const delta=partedLips(raw,center,profile);
  const span=profile?.lipSpan??.17;
  const t=clamp((delta-.005)/(span-.005));
  // Preserve a small dead zone for landmark jitter, lift the first few
  // signs of speech and rejoin the existing cap at full opening.
  const visible=.95*(t+.97*t*(1-t)**2)*ease((delta-.005)/.009);
  return Math.max(model,visible);
}

// Use the same per-eye travel during fitting and playback. The two resting
// apertures, and the range of a wink versus a full blink, can differ.
function lidTravel(raw,key,lids){
  const range=lids?.[key];
  return range?clamp((raw[key]-range.open)/(range.shut-range.open)):clamp(raw[key]);
}

export function normalize(raw, center, mount='front', profile) {
  const relative = (key, factor) => clamp((raw[key]-center[key])*factor,-1,1);
  const gesture=key=>!raw.mouthCovered&&Number.isFinite(raw[key])?clamp(raw[key]):0;
  const blink=key=>{
    if(!raw.eyeMeasured)return ease((raw[key]-Math.min(.2,center[key])-.035)/.51);
    return lidTravel(raw,key,profile?.lids);
  };
  const {yaw,roll}=angles(raw,center,mount);
  const gain=yawGain(yaw,profile);
  // Close cameras see a larger displacement for the same physical lean.
  const scale=mount==='lap'?clamp(.26/(center.faceWidth||.26),.52,1):1;
  return {
    hands:raw.hands,
    yaw:clamp(yaw*gain,-1,1), pitch:relative('pitch',2.48), roll:clamp(roll*2.65,-1,1),
    x:relative('x',3.55*scale), y:relative('y',3.2*scale),
    gazeX:relative('gazeX',1.8), gazeY:relative('gazeY',1.35),
    closedL:blink('closedL'), closedR:blink('closedR'),
    puff:gesture('puff'),
    jaw:visibleJaw(raw,center,profile),
    round:clamp((raw.round-(profile?.roundFloor??.07))*1.55),
    smile:clamp((raw.smile-(profile?.neutral??.05))*(profile?.smileGain??1.45)),
    frown:clamp(raw.frown*1.5), wide:clamp(raw.wide*2.2),
    browL:relative('browL',1.7), browR:relative('browR',1.7)
  };
}

const channels = Object.keys(rest);
const head = new Set(['x','y','yaw','pitch','roll']);
const eyelids = new Set(['closedL','closedR']);
const emptyHands = [null,null];

// Measure in units of a large one-sample movement. Roll is in radians,
// while shoulder height and lateral shift are in face widths.
const shoulderChange=(a,b)=>Math.max(
  Math.abs(a.roll-b.roll)/.16,Math.abs(a.height-b.height)/.24,Math.abs(a.shift-b.shift)/.28);

// Keep the filter in linear camera space so speed, recovery and the two
// calibration ranges remain comparable. Emphasize comfortable small turns
// only after prediction. Blend back into the exact guided pose at ±.92.
export function displayYaw(yaw){
  const x=Math.abs(yaw);
  const gain=.47*ease((x-.018)/.09)*(1-ease(x/guidedTurn));
  return clamp(yaw*(1+gain),-1,1);
}

// Smooth small tracking errors in detector units, before the calibrated
// gain can magnify them. A lip closure or a clear syllable passes at once.
function trackJaw(previous,target,elapsed,gain=2.15,gapChange=Infinity){
  if(!target || (!previous && target<.025))return 0;
  if(elapsed>340)return target;
  // A noisy jaw score can jump even when both lip contours stay still.
  // Restore full response as soon as the visible opening changes.
  const travel=ease((gapChange-.005)/.016);
  const movement=ease((Math.abs(target-previous)/gain-.02)/.045)*travel;
  const smoothing=Math.min(lerp(.16,.34,travel),1-Math.exp(-elapsed/96));
  return lerp(previous,target,lerp(smoothing,1,movement));
}

function medians(samples,keys){
  const result={};
  for(const key of keys){
    const values=samples.map(s=>s?.[key]).filter(Number.isFinite).sort((a,b)=>a-b);
    if(values.length)result[key]=values[Math.floor(values.length/2)];
  }
  return result;
}

// Collect consecutive camera observations, never predicted display frames.
// The current calibration stays live until every step has a stable median.
const steps=['front','left','right','eyes','closed','open','smile','done'];
const expressionSteps=['front','left','right','eyes','winkL','winkR','closed','puff','open','smile','done'];
const frontYaw=.24,frontRoll=.33,frontPitch=.95;
const validWidth=raw=>raw.faceWidth==null || (raw.faceWidth>=.055 && raw.faceWidth<=1);

// Only dimensionless gains and eyelid travel leave the capture session.
// Center, shoulders, eye opening and mouth offsets come from a fresh hold.
function calibrationData(data,avatar,mount){
  if(!data || data.version!==1 || data.avatar!==avatar || data.mount!==mount)return null;
  const {left,right,jawGain,smileGain,spanL,spanR}=data;
  const within=(n,min,max)=>Number.isFinite(n) && n>=min && n<=max;
  if(!within(left,1.15,3.2) || !within(right,1.15,3.2) ||
     !within(jawGain,.9,4.8) || !within(smileGain,.9,4.4))return null;
  const result={version:1,avatar,mount,left,right,jawGain,smileGain};
  if(Object.hasOwn(data,'spanL')||Object.hasOwn(data,'spanR')){
    if(!within(spanL,.38,1)||!within(spanR,.38,1))return null;
    Object.assign(result,{spanL,spanR});
  }
  // Optional v1 extensions. A skipped side stays absent. Reject incomplete
  // pairs and fits that could never have passed the one-sided guide.
  if(avatar==='maltese'){
    for(const side of ['L','R']){
      const gain='wink'+side+'Gain',ratio='wink'+side+'Ratio';
      if(!Object.hasOwn(data,gain)&&!Object.hasOwn(data,ratio))continue;
      if(!within(data[gain],1,1/.51)||!within(data[ratio],0,1)||
         data[ratio]/data[gain]>.540001||(1-data[ratio])/data[gain]<.269999)return null;
      result[gain]=data[gain];
      result[ratio]=data[ratio];
    }
    for(const [key,min,max] of [['lipGain',.17/.255,.17/.09],['puffGain',1,11],['contourGain',.0058/.11,1]]){
      if(!Object.hasOwn(data,key))continue;
      if(!within(data[key],min,max))return null;
      result[key]=data[key];
    }
  }
  return Object.keys(data).length===Object.keys(result).length &&
    Object.keys(result).every(key=>Object.hasOwn(data,key)) ? result : null;
}

// Two independent, device-local references. The smaller absolute radius
// can switch sides during a tiny turn. Compare the *changes* instead.
function cheekPair(value){
  if(Number.isFinite(value))value={left:value,right:value};
  if(value?.left>.25&&value.left<.65&&value.right>.25&&value.right<.65&&
     Number.isFinite(value.left)&&Number.isFinite(value.right))return value;
}
function cheekReference(pairs){
  const valid=pairs.filter(Boolean);
  if(valid.length<3)return;
  const left=middle(valid.map(p=>p.left)),right=middle(valid.map(p=>p.right));
  const noise=middle(valid.map(p=>Math.abs((p.left-left+p.right-right)/2)));
  if(noise>.006)return;
  // On a stable feed even a small expansion is measurable. Keep the
  // larger margin on noisy feeds and still require both sides to move.
  return {left,right,min:Math.max(.0058,3*noise)};
}
function cheekChange(pair,base){
  if(!pair||!base)return;
  const a=pair.left-base.left,b=pair.right-base.right;
  const mean=(a+b)/2;
  // A turn tends to widen one side while narrowing the other.
  if(mean>.11||Math.min(a,b)<Math.max(.0025,.16*mean))return 0;
  return mean;
}

class Guide {
  state={step:'front',progress:0};
  order=steps;
  samples=[];
  retryCheeks(){
    if(this.state.step!=='puff')return;
    this.cheekBase=null;
    this.meshOnly=false;
    this.baseline=[];
    this.reset();
  }
  get needCheeks(){return !this.cheekBase&&!this.meshOnly;}
  measureRest(raw,cheek,time){
    if(raw.puff>.12||raw.smile>.32)
      return this.reset('입을 가볍게 다물고 볼에 힘을 빼 주세요.');
    if(time-this.baselineTime>360)this.baseline=[];
    this.baselineTime=time;
    const baseline=this.baseline??=[];
    baseline.push(cheek);
    if(baseline.length>9)baseline.shift();
    if(baseline.length>=5){
      this.cheekBase=baseline.filter(Boolean).length>=5?cheekReference(baseline):undefined;
      // Some webcams cannot measure the outer contour. After a stable
      // rest invite the puff itself, still requiring measured expansion.
      this.meshOnly=!this.cheekBase&&baseline.length>=9;
      if(!this.needCheeks){
        this.baseline=[];
        return this.reset();
      }
    }
    return this.reset('입을 다물고 양 볼의 힘을 잠시 빼 주세요.',true);
  }
  reset(hint,keepBaseline=false){
    if(!keepBaseline&&this.baseline?.length)this.baseline=[];
    this.samples=[];
    this.misses=0;
    this.paused=false;
    this.state={step:this.state.step,progress:0,hint};
  }
  skipEyes(){
    if(!['eyes','winkL','winkR','puff'].includes(this.state.step))return false;
    this.samples=[];
    this.state={step:this.order[this.order.indexOf(this.state.step)+1],progress:0};
    return true;
  }
  collect(raw,time,mount,cheek){
    const {step}=this.state;
    if(step==='done')return;
    this.position=null;
    if(!raw&&this.order===expressionSteps&&this.samples.length&&time-this.last<=360){
      this.paused=true;
      this.state={step,progress:this.state.progress,hint:'얼굴을 찾는 동안 잠시 멈췄어요.'};
      return;
    }
    if(raw?.eyeCovered)return this.reset('보정하는 동안 손을 눈에서 내려 주세요.');
    if(raw?.mouthCovered)return this.reset('보정하는 동안 입을 가린 손을 내려 주세요.');
    if(!raw || raw.eyeMissing || !validWidth(raw) ||
       raw.jaw<0 || raw.jaw>1 || raw.smile<0 || raw.smile>1){
      return this.reset('얼굴 전체가 카메라에 보이게 해 주세요.');
    }
    const front=step==='front',turn=step==='left'||step==='right';
    const {yaw,roll}=front?raw:angles(raw,this.center,mount);
    if(turn)this.position=clamp(.5+yaw/2,.03,.97);
    if(Math.abs(roll)>(turn?.41:frontRoll) || Math.abs(raw.pitch-(this.center?.pitch??0))>(front ? frontPitch : turn?.42:.34)){
      return this.reset('고개를 기울이지 않고 편하게 들어 주세요.');
    }
    if(turn){
      // Detector yaw is mirrored. The performer's left is negative.
      const directed=step==='left'?-yaw:yaw;
      const side=step==='left'?'왼쪽':'오른쪽';
      if(directed<-.10)return this.reset('반대쪽이에요. 내 '+side+' 어깨 쪽으로 천천히 돌려 보세요.');
      if(directed<(this.samples.length?.16:.20))return this.reset(side+'으로 조금만 더 돌려 점을 초록 칸에 넣어 주세요.');
      if(directed>(this.samples.length?.84:.78))return this.reset('충분히 돌렸어요. 정면 쪽으로 조금 돌아오세요.');
    }else if(Math.abs(yaw)>(front ? frontYaw : .18)){
      return this.reset('얼굴을 다시 정면으로 돌려 주세요.');
    }
    if(front && Math.max(raw.closedL,raw.closedR)>.52)return this.reset('눈을 편하게 떠 주세요.');
    if(step==='eyes'&&(!raw.eyeMeasured||[...eyelids].some(k=>raw[k]-this.center[k]<.38)))
      return this.reset('정면에서 두 눈을 편하게 감아 주세요.');
    const wink=step==='winkL'||step==='winkR';
    if(wink){
      const [shut,open]=step==='winkL'?['closedL','closedR']:['closedR','closedL'];
      if(!raw.eyeMeasured)return this.reset('양쪽 눈이 모두 보이도록 정면을 봐 주세요.');
      const peak=lidTravel(raw,shut,this.lids),other=lidTravel(raw,open,this.lids);
      const contrast=peak-other;
      if(peak<.51 || contrast<.27 || other>.54){
        // Brief noise can pause a correct hold. Never advance on it or
        // retain progress across an open face, paired blink or wrong eye.
        if(this.samples.length&&time-this.last<=300&&this.misses<2&&
            peak>=.38&&contrast>=.17&&other<=.54){
          this.misses++;
          this.paused=true;
          this.state={step,progress:this.state.progress,hint:'윙크를 잠깐 더 유지해 주세요.'};
          return;
        }
        const side=step==='winkL'?'왼쪽':'오른쪽';
        return this.reset(contrast<-.20?'반대쪽이에요. 내 '+side+' 눈만 감아 주세요.':
          other>.54?'반대쪽 눈을 조금 더 떠 주세요.':'내 '+side+' 눈만 감고 잠시 유지해 주세요.');
      }
      this.misses=0;
    }
    if(step==='puff'){
      const gap=raw.lipGap-(this.lipRest??.006);
      const sealed=Number.isFinite(gap)&&gap<=.010;
      if(gap>.017||raw.jaw>(cheek||sealed ? .18 : .10)||raw.smile>.40)
        return this.reset('입술을 다물고 웃지 않은 상태로 다시 해 주세요.');
      // Pursing the lips can raise the jaw score even while they are
      // visibly sealed. Use a lower personalized threshold only with an
      // independently measured seal and repeated cheek evidence.
      const minimum=sealed?this.sealedPuffMin:this.puffMin;
      const measured=raw.puff>=minimum;
      if(!measured&&this.needCheeks)return this.measureRest(raw,cheek,time);
      const span=cheekChange(cheek,this.cheekBase);
      const threshold=this.cheekBase?.min;
      if(!measured&&!(span>=threshold)){
        // Never award progress for an occluded or uncertain frame. A
        // brief missing edge must not erase all preceding valid frames.
        if(this.samples.length&&time-this.last<=340&&this.misses<2&&
          (span===undefined||span>=threshold*.55||raw.puff>=minimum*.65)){
          this.misses++;
          this.paused=true;
          this.state={step,progress:this.state.progress,hint:'잠시 놓쳤어요. 볼을 그대로 유지해 주세요.'};
          return;
        }
        if(Math.abs(raw.pitch)>.60&&!cheek&&Math.abs(raw.pitch-this.center.pitch)>.16)
          return this.reset('카메라가 정면을 향하도록 노트북 화면 각도를 조절해 주세요.');
        if(raw.puff>=minimum*.5||span>=threshold*.55)
          return this.reset('볼의 변화가 조금 보여요. 양쪽에 공기를 조금 더 넣고 유지해 주세요.');
        if(!cheek&&!this.meshOnly)
          return this.reset('양 볼이 모두 보이도록 얼굴을 조금 가까이 해 주세요.');
        return this.reset(this.meshOnly?'입을 다물고 양 볼에 공기를 넣어 주세요. 안 잡히면 아래에서 평소 볼 너비를 다시 맞춰 주세요.':
          '입술을 다문 채 양 볼에 공기를 조금 더 넣어 주세요.');
      }
      this.misses=0;
    }
    if(step==='closed'&&this.order===expressionSteps&&
      (Math.max(raw.closedL,raw.closedR)>.55||raw.puff>.3))
      return this.reset('두 눈을 뜨고 볼과 입술에 힘을 빼 주세요.');
    if((front||step==='closed') && (raw.jaw>(front ? .20 : .14)||raw.smile>.40)){
      return this.reset('입을 가볍게 다물고 편한 표정을 지어 주세요.');
    }
    if(step==='open' && raw.jaw<this.closed+.20 && !(raw.lipGap-this.lipRest>=.072))
      return this.reset('“아” 하듯 입을 조금 더 벌려 주세요.');
    if(step==='smile' && raw.smile<Math.max(.32,this.neutral+.22))return this.reset('입꼬리를 올려 활짝 웃어 주세요.');

    // Require both elapsed time and multiple samples. A dropped camera feed,
    // a slow sweep through the target or speaking mid-sample cannot finish it.
    // At 6–9 camera samples per second one missed frame can take 330 ms.
    // Still require five distinct valid samples and the same stable pose.
    if(time-this.last>360)this.reset();
    if(this.paused&&this.samples.length)this.since+=time-this.last-(step==='puff'?Math.min(80,time-this.last):0);
    this.paused=false;
    this.last=time;
    const unstable=this.samples.some(s=>Math.abs(s.yaw-yaw)>.11 || Math.abs(s.roll-roll)>.14 ||
      Math.abs(s.pitch-raw.pitch)>.13 || Math.abs(s.x-raw.x)>.055 || Math.abs(s.y-raw.y)>.065 ||
      (!turn && Math.abs(s.jaw-raw.jaw)>.15) || (step==='smile' && Math.abs(s.smile-raw.smile)>.18));
    if(unstable)this.reset();
    if(!this.samples.length)this.since=time;
    const {hands,...face}=raw;
    this.samples.push({...face,yaw,roll,cheek});
    const progress=Math.min(1,(time-this.since)/(turn?300:wink||step==='puff'?330:460),
      this.samples.length/(turn||wink?4:5));
    if(progress<1){
      this.state=turn?{step,progress,holding:true}:{step,progress};
      return;
    }
    const sample=medians(this.samples,[...channels,'faceWidth','lipGap']);
    if(front){
      this.center=sample;
      if(this.order===expressionSteps)
        this.frontCheeks=cheekReference(this.samples.filter(s=>s.jaw<=.10&&!(s.puff>.12)&&s.smile<.28).map(s=>s.cheek));
      const shoulders=medians(this.samples.map(s=>s.shoulders),['height','shift','roll']);
      if(Object.keys(shoulders).length===3)this.shoulders=shoulders;
    }else if(turn){
      this[step]=clamp(guidedTurn/Math.abs(sample.yaw),1.15,3.2);
    }else if(step==='eyes'){
      this.lids={};
      for(const key of eyelids)this.lids[key]={open:this.center[key],shut:sample[key]};
    }else if(wink){
      const [shut,open]=step==='winkL'?['closedL','closedR']:['closedR','closedL'];
      this.winks??={};
      this.winks[shut]={peak:lidTravel(sample,shut,this.lids),other:lidTravel(sample,open,this.lids)};
    }else if(step==='closed'){
      this.closed=sample.jaw+.012;
      if(Number.isFinite(sample.lipGap))this.lipRest=clamp(sample.lipGap,0,.027);
      this.neutral=sample.smile+.015;
      this.roundFloor=Math.min(sample.round,this.center.round);
      if(this.order===expressionSteps){
        this.cheekBase=cheekReference(this.samples.map(s=>s.cheek))??this.frontCheeks;
        const resting=medians(this.samples,['puff']).puff??0;
        this.puffMin=Math.max(.30,resting+.20);
        this.sealedPuffMin=Math.max(.20,resting+.15);
      }
    }else if(step==='puff'){
      const high=medians(this.samples,['puff']).puff;
      this.cheeks=fitCheeks(this.cheekBase,this.samples);
      const verified=this.samples.filter(s=>s.lipGap-(this.lipRest??.006)<=.010&&
        s.puff>=this.sealedPuffMin).length>=Math.max(4,this.samples.length*.75);
      if(!this.cheeks&&!verified&&!(high>=this.puffMin))
        return this.reset('양 볼에 바람을 고르게 넣은 채로 잠깐 유지해 주세요.');
      if(high>=this.puffMin||verified)this.puffPeak=high;
    }else if(step==='open'){
      const span=sample.lipGap-this.lipRest;
      if(span>=.07)this.lipSpan=clamp(span,.090,.255);
      this.jawGain=clamp(.95/Math.max(.20,sample.jaw-this.closed),.9,4.8);
      this.roundFloor=Math.min(this.roundFloor,sample.round);
    }
    this.samples=[];
    this.position=null;
    const done=step==='smile' || !!this.saved;
    this.state={step:this.order[this.order.indexOf(step)+1],progress:done?1:0};
    if(this.saved){
      const {left,right,jawGain,smileGain,spanL,spanR,lipGain,puffGain,contourGain}=this.saved;
      const range=(open,span)=>({open,shut:Math.min(open+span,1)});
      const lids=spanL && raw.eyeMeasured ? {
        closedL:range(sample.closedL,spanL),closedR:range(sample.closedR,spanR)
      } : undefined;
      this.state.step='done';
      const cheeks=this.frontCheeks;
      const winks={};
      for(const side of ['L','R']){
        const gain=this.saved['wink'+side+'Gain'];
        if(gain)winks['closed'+side]={peak:1/gain,other:this.saved['wink'+side+'Ratio']/gain};
      }
      // Scale contour travel against the noise of this new face sample.
      // Never reuse a resting width, aperture or other camera coordinate.
      if(cheeks)cheeks.span=contourGain?Math.min(.11,cheeks.min/contourGain):Math.max(.014,cheeks.min*1.5);
      return {left,right,jawGain,smileGain,lids,closed:Math.min(.14,sample.jaw)+.012,
        ...(cheeks?{cheeks}:{}),
        ...(winks.closedL||winks.closedR?{winks}:{}),
        ...(puffGain?{puffPeak:.12+.88/puffGain}:{}),
        ...(lipGain&&Number.isFinite(sample.lipGap)?{lipRest:clamp(sample.lipGap,0,.027),lipSpan:.17/lipGain}:{}),
        ...(this.order===expressionSteps&&sample.round>.35?{roundFloor:Math.min(.85,sample.round)}:{}),
        neutral:sample.smile+.015};
    }
    if(step==='right'&&!raw.eyeMeasured)this.state.step='closed';
    if(done)return {
      ...(this.lipSpan?{lipRest:this.lipRest,lipSpan:this.lipSpan}:{}),
      ...(this.order===expressionSteps&&this.roundFloor>.35?{roundFloor:Math.min(.85,this.roundFloor)}:{}),
      ...(this.winks?{winks:this.winks}:{}),...(this.cheeks?{cheeks:this.cheeks}:{}),
      ...(this.puffPeak?{puffPeak:this.puffPeak}:{}),
      lids:this.lids,
      left:this.left,right:this.right,closed:this.closed,jawGain:this.jawGain,
      neutral:this.neutral,smileGain:clamp(.95/(sample.smile-this.neutral),.9,4.4)
    };
  }
}

const middle=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
function fitCheeks(base,held){
  const widths=held.map(s=>cheekChange(s.cheek,base)).filter(Number.isFinite);
  if(widths.length<3)return;
  const span=middle(widths),jitter=middle(widths.map(x=>Math.abs(x-span)));
  if(span<Math.max(base.min,2.5*jitter))return;
  return {...base,span};
}

function correctWink(target,profile){
  if(!profile?.winks)return;
  const [shut,open]=target.closedL>target.closedR?['closedL','closedR']:['closedR','closedL'];
  const wink=profile.winks[shut];
  if(!wink)return;
  // Match the measured one-sided hold, even if the user can't squeeze
  // that eye as far as during a paired blink. Leave paired blinks alone.
  const contrast=target[shut]-target[open];
  const weight=ease((contrast-.14)/(Math.min(.48,wink.peak-wink.other)-.14))*
    ease((target[shut]-.30)/(Math.min(.72,wink.peak)-.30))*
    (1-ease((target[open]-.54)/.15));
  target[open]=Math.max(0,target[open]-.90*wink.other*weight);
  target[shut]=lerp(target[shut],clamp(target[shut]/wink.peak),weight);
}

// Predict over the *display* interval. Model inference can already have
// taken a whole camera frame by the time a fresh result reaches the UI.
// Ease out past the expected next frame, limiting travel on fast turns.
function leadMs(age,period,speed){
  const span=Math.min(period+24,.24/Math.max(.0001,speed));
  const linear=.82*span;
  if(age<=linear)return Math.max(0,age);
  const tail=.32*span;
  return linear+tail*(1-Math.exp((linear-age)/tail));
}

// A hand sample may be painted several times. Count changes in the
// detector clock so a single misread cannot turn into a confirmed gesture.
class HandSamples {
  time=-Infinity;
  shape='';
  update(hand,time){
    const prior=this.last,dt=time-this.time;
    if(!hand?.splay)return hand;
    if(hand.poseOnly){
      if(!prior||dt>=300)return hand;
      const out={...hand};
      for(const k of ['style','facing','spread','extended','splay','curl'])out[k]=prior[k];
      const blend=ease((dt-60)/210);
      const turn=Math.atan2(Math.sin(hand.angle-prior.angle),Math.cos(hand.angle-prior.angle));
      out.angle=prior.angle+turn*blend;
      out.orientation=lerp(prior.orientation??1,1,blend);
      return out;
    }
    const side=Math.abs(hand.facing)>.21?Math.sign(hand.facing):this.side??0;
    const shape=side+hand.style;
    const out={...hand};
    if(prior&&dt<200){
      const d=Math.hypot(hand.x-prior.x,hand.y-prior.y);
      const response=lerp(1-Math.exp(-dt/95),1,ease((d-.008)/.038));
      out.x=lerp(prior.x,hand.x,response);
      out.y=lerp(prior.y,hand.y,response);
      if(shape!==this.shape&&this.candidate!==shape){
        // Preserve the new wrist and elbow even on a doubtful finger read.
        for(const k of ['style','facing','spread','extended','splay','curl'])out[k]=prior[k];
        if(hand.style==='thumb'||prior.style==='thumb')out.angle=prior.angle;
      }else{
        this.shape=shape;
        this.side=side;
      }
      if(out.curl&&prior.curl)out.curl=out.curl.map((value,i)=>{
        const motion=ease(Math.abs(prior.curl[i]-value)/.24);
        return lerp(prior.curl[i],value,1-Math.exp(-dt/(54-33*motion)));
      });
      const turn=Math.atan2(Math.sin(out.angle-prior.angle),Math.cos(out.angle-prior.angle));
      const alpha=lerp(1-Math.exp(-dt/85),1,ease((Math.abs(turn)-.025)/.105));
      out.angle=prior.angle+turn*alpha*(hand.orientation??1);
      out.angle=Math.atan2(Math.sin(out.angle),Math.cos(out.angle));
    }else{
      this.shape=shape;
      this.side=side;
    }
    this.last=out;
    this.time=time;
    this.candidate=shape;
    return out;
  }
}

// The camera, detector and renderer run at different rates. Store measurements
// at capture time, and sample them at render time, even if the feed stalls.
export class TrackingFilter {
  constructor(mount='front'){
    this.mount=mount;
    this.seating=[];
  }

  #guide=null;
  get guide(){
    const state=this.#guide?.state;
    if(state?.step==='puff'&&this.#guide.needCheeks&&!this.#guide.samples.length)return {...state,retryCheeks:true};
    if(this.#guide?.saved)return {...state,restoring:true};
    if(state?.step==='left'||state?.step==='right')
      return {...state,position:this.#guide.position};
    return state??null;
  }
  // Only calibration crosses a device interruption. Pending eye closures,
  // velocities, raw poses and old wrist predictions belong to the old feed.
  resumeCalibration(){
    const next=new TrackingFilter(this.mount);
    if(this.center)next.center=medians([this.center],[...channels,'faceWidth','lipGap']);
    next.profile=this.profile;
    next.neutralShoulders=this.neutralShoulders;
    if(!this.seating)next.seating=null;
    const guide=next.#guide=this.#guide;
    if(guide&&guide.state.step!=='done'){
      guide.reset();
      guide.position=null;
    }
    return next;
  }
  beginGuide(saved,extended=false){
    this.#guide=new Guide();
    if(extended)this.#guide.order=expressionSteps;
    this.#guide.startup=!this.center;
    this.#guide.saved=saved;
  }
  skipEyes(){return this.#guide?.skipEyes();}
  retryCheeks(){this.#guide?.retryCheeks();}
  cancelGuide(){this.#guide=null;}

  settle(raw,time){
    // The first frame may catch a turn or a moving laptop lid. Keep
    // expression/hand input live, but never anchor to a rejected angle.
    if(!this.seating || raw.eyeCovered || raw.eyeMissing || !validWidth(raw) ||
       Math.abs(raw.yaw)>frontYaw || Math.abs(raw.roll)>frontRoll || Math.abs(raw.pitch)>frontPitch)return;
    this.center??=raw;
    const samples=this.seating;
    if(this.since==null)this.since=time;
    if(time-this.since>700){this.seating=null;return;}
    samples.push(raw);
    if(samples.length>=5 || (samples.length>=3 && time-this.since>=420)){
      const median=medians(samples,['pitch','roll','yaw','x','y','faceWidth','gazeX','gazeY','browL','browR']);
      // A turn starting from straight ahead is intentional. Do not absorb
      // it into the baseline, or reset prediction during a steady sweep.
      if(this.mount==='lap' || Math.abs(median.yaw)<Math.abs(this.center.yaw)){
        this.center={...this.center,...median};
        this.velocity={};
      }
      this.seating=null;
    }
  }
  lastFace = -Infinity;
  faceReceived = -Infinity;
  lastShoulders = -Infinity;
  shoulderStamp = -Infinity;
  lastSample = -Infinity;
  received = -Infinity;
  pose = {...rest};
  velocity = {};
  unconfirmed = {};
  accepted = {};
  hands = emptyHands;
  handVelocity = [];
  handSamples = [new HandSamples(),new HandSamples()];
  period = interval;
  delay = 0;
  jawHold = 150;
  vowelHold = 150;
  shut={closedL:false,closedR:false};
  sustained={closedL:false,closedR:false};
  eyeHold=90;
  partialHold={closedL:90,closedR:90};
  blinkUntil = {closedL:-Infinity,closedR:-Infinity};
  lastWeakBlink=-Infinity;

  // A short blink may be split between two captures, neither of which
  // reaches contact. Accumulate paired travel on the capture clock only.
  // Estimate each session's resting level and jitter without retaining
  // landmarks. Require a measured return, never a fade on tracking loss.
  #blinkEdge(target,measured,time,elapsed,effort){
    const {closedL:l,closedR:r,yaw,pitch}=target;
    const prev=this.openPair;
    if(!measured||this.recoverEdges===false||Math.abs(yaw)>.52||Math.abs(pitch)>.58||
       Math.abs(l-r)>.115||Math.max(l,r)>=.76||elapsed>155||elapsed<=0||
       prev&&(Math.abs(prev.yaw-yaw)>.12||Math.abs(prev.pitch-pitch)>.12)){
      this.openPair=null;
      return false;
    }
    const value=(l+r)/2;
    if(!prev){
      if(value<.15)this.openPair={value,yaw,pitch,noise:0,count:1,shots:0,total:0};
      return false;
    }
    prev.yaw=yaw;
    prev.pitch=pitch;
    const delta=value-prev.value;
    const floor=Math.max(.065,prev.noise*3);
    if(delta<=floor&&value<.19){
      const pulse=prev.shots>0&&prev.total>=Math.max(.185,6*prev.noise)&&
        time-prev.start<=270&&Math.abs(delta)<.068;
      prev.rise=prev.shots?0:clamp(delta,0,.06);
      prev.noise=lerp(prev.noise,Math.abs(delta),.25);
      prev.value=lerp(prev.value,value,.24);
      prev.count=prev.shots?1:Math.min(12,prev.count+1);
      prev.shots=prev.total=0;
      return pulse;
    }
    if(prev.count<4||elapsed<48||prev.shots>=2||time-this.lastWeakBlink<520||
       delta<=floor||Math.min(l,r)-prev.value<floor*.72){
      this.openPair=null;
      return false;
    }
    // A weak contour on its own can also be a glance down. If the
    // detector supplied muscle evidence, veto a small uncorroborated dip.
    if(delta<.36&&effort<.17){this.openPair=null;return false;}
    if(!prev.shots){
      prev.start=time;
      prev.total=prev.rise||0;
    }
    prev.shots++;
    prev.total+=delta;
    return false;
  }

  #sampleShoulders(sample,time){
    // The body detector updates more slowly than the face. A repeated
    // skeleton must never confirm its own jump or extend a stale hold.
    const stamp=sample.sampleTime??time;
    if(![stamp,sample.roll,sample.shift,sample.height].every(Number.isFinite)||
       stamp<=this.shoulderStamp||time-stamp>480)return;
    const gap=stamp-this.shoulderStamp;
    this.shoulderStamp=stamp;
    // Idle body scans may alternate with hand scans. Measure the interval
    // between distinct skeletons, independently of the faster face clock.
    // A missing scan must not turn into an indefinitely extended hold.
    const previous=this.received-this.lastShoulders;
    const hold=this.shoulderHold??150;
    const prior=previous<hold+330?this.shoulders:this.neutralShoulders;
    if(prior&&this.neutralShoulders){
      const change=shoulderChange(sample,prior);
      if(change>.8&&(gap>650||!this.pendingShoulders||shoulderChange(sample,this.pendingShoulders)>.6*change)){
        this.pendingShoulders=sample;
        return;
      }
      // Dampen small alternating errors without delaying a confirmed shrug.
      const mix=.32+.68*ease((change-.07)/.48);
      if(mix<1)sample={...sample,roll:lerp(prior.roll,sample.roll,mix),
        shift:lerp(prior.shift,sample.shift,mix),height:lerp(prior.height,sample.height,mix)};
    }
    this.shoulderHold=gap<=650?clamp(Math.max(hold*.86,gap*1.4+45),150,560):150;
    this.pendingShoulders=null;
    this.shoulders=sample;
    this.neutralShoulders??=sample;
    this.lastShoulders=this.received;
  }

  push(raw, time, arrival=time,cheek) {
    if (!Number.isFinite(time) || time<=this.lastSample) return;
    // At 8 Hz a 125 ms inference leaves almost no display time if hands
    // expire from capture alone. Bound this grace so a stalled worker
    // cannot revive an old gesture by replying seconds later.
    this.received=time+(Number.isFinite(arrival)?clamp(arrival-time,0,175):0);
    if(raw?.shoulders)this.#sampleShoulders(raw.shoulders,time);
    this.independent=!!raw?.independent;
    const dt=time-this.lastSample;
    const delay=this.received-time;
    // Preserve a consistent capture clock through worker scheduling jitter.
    this.delay=dt>175?delay:lerp(this.delay,delay,.1);
    this.period=dt>175?interval:clamp(Math.max(dt,this.period*.95),interval,130);
    const hands=(raw?.hands || emptyHands).map((h,i)=>this.handSamples[i].update(h,time));
    this.handVelocity=hands.map((hand,i)=>{
      const prev=this.hands[i];
      if (!hand || !prev || dt>160 || !!hand.poseOnly!==!!prev.poseOnly) return null;
      const dx=hand.x-prev.x, dy=hand.y-prev.y;
      const distance=Math.hypot(dx,dy);
      // Extrapolate a continuing gesture, never a new wrist, jitter or a jump.
      if (!Number.isFinite(distance) || distance<=.002 || distance>.56) return null;
      const scale=Math.min(1/dt,.0035/distance)*ease((distance-.002)/.005);
      const last=this.handVelocity[i];
      const mix=last && dx*last.x+dy*last.y>0 ? 1-Math.exp(-dt/40) : 1;
      return {x:lerp(last?.x||0,dx*scale,mix),y:lerp(last?.y||0,dy*scale,mix)};
    });
    this.hands=hands;
    this.lastSample=time;
    const valid=raw && !raw.occluded && channels.every(k=>Number.isFinite(raw[k]));
    const fresh=valid && arrival-time<300;
    const initialFront=this.#guide?.startup && this.#guide.state.step==='front';
    cheek=cheekPair(cheek);
    const profile=this.#guide?.collect(fresh ? raw : null,time,this.mount,cheek);
    if (!valid) {this.openPair=null;return;}

    const first=!this.center;
    if(fresh)this.settle(raw,time);
    // Refine a provisional off-axis center as soon as step one ends,
    // without absorbing a new turn or overwriting an existing calibration.
    const closer=initialFront && this.#guide.center && Math.abs(this.#guide.center.yaw)<=Math.abs(this.center.yaw);
    if(profile || closer){
      if(profile)this.profile=profile;
      this.center=this.#guide.center;
      this.neutralShoulders=this.#guide.shoulders??this.neutralShoulders;
      this.velocity={};
      this.unconfirmed={};
      this.accepted={};
      this.seating=null;
    }
    const target=normalize(raw,this.center??raw,this.mount,this.profile);
    if(fresh&&raw.eyeMeasured&&!raw.eyeCovered&&!raw.eyeMissing)correctWink(target,this.profile);
    const fitting=this.#guide?.state.step==='puff';
    const fit=fitting?this.#guide.cheekBase:this.profile?.cheeks;
    const parted=partedLips(raw,this.center??raw,this.profile);
    const visible=fresh&&!raw.mouthCovered&&!raw.eyeCovered&&raw.smile<=.40&&parted<.018&&
      Math.abs(target.yaw)<.52&&Math.abs(target.pitch)<.52&&time-this.lastFace<450;
    const sealed=Number.isFinite(raw.lipGap)&&parted<=.010;
    if(visible&&this.profile?.puffPeak&&raw.jaw<=(sealed ? .18 : .10)&&target.puff>.12)
      target.puff=Math.max(target.puff,clamp((target.puff-.12)/(this.profile.puffPeak-.12)));
    if(visible&&fit&&cheek&&raw.jaw<=.18){
      const amount=cheekChange(cheek,fit)/(fit.span??fit.min*1.35);
      const lift=fitting||amount<2.6?ease((amount-.33)/.62):0;
      this.heldLift=Math.min(lift,this.lastLift||0);
      this.lastLift=lift;
      this.liftAt=time;
    }else if(!visible||!fit||cheek||raw.jaw>.10||time-this.liftAt>155){
      this.lastLift=this.heldLift=0;
    }
    if(this.heldLift)target.puff=Math.max(target.puff,this.heldLift);
    // Spreading the mouth can also widen the cheek contour. A verified
    // vowel must not be sealed shut by the simultaneous optical puff.
    target.puff*=1-ease((parted-.009)/.009);
    // Keep an observed closure visible through at least one render tick,
    // even when the next camera sample reopens before the next paint.
    const elapsed=time-this.lastFace;
    // Separate closing and opening thresholds keep a held eye shut through
    // partial landmark noise, while the other eye remains independent.
    const low=Math.min(target.closedL,target.closedR);
    const high=Math.max(target.closedL,target.closedR);
    const measured=fresh&&raw.eyeMeasured&&!raw.eyeCovered&&!raw.eyeMissing;
    const returned=this.#blinkEdge(target,measured,time,elapsed,raw.blinkEffort);
    const previousLid=Math.max(this.pose.closedL,this.pose.closedR);
    const fastEdge=measured&&low>.50&&high>.61&&high-low<.34&&elapsed<170&&low-previousLid>.28;
    // A sparse sample can catch just one edge of a blink. A sharp paired
    // change from open warrants a short contact, not a new held-eye state.
    const sparse=measured&&elapsed>=135&&elapsed<260;
    const slowEdge=sparse&&elapsed>=170&&previousLid<.25&&low>.53&&high>.61&&
      high-low<.20&&Math.abs(target.yaw)<.70;
    // A run of alternating open/partial samples is usually tracking noise.
    // Preserve the first edge and re-arm only after the run has stopped.
    // Full contact and unilateral winks bypass this check.
    const weakEdge=(fastEdge||slowEdge)&&high<.76;
    const repeat=weakEdge&&time-this.lastWeakBlink<520;
    if(weakEdge||returned)this.lastWeakBlink=time;
    const snap=fastEdge&&!repeat,peak=slowEdge&&!repeat;
    // Bridge a single weak observation only while the very same wink
    // is still asymmetric. Playback frames cannot extend this deadline.
    const side=target.closedL>target.closedR?'closedL':'closedR';
    const canWink=measured&&low<.32&&high-low>.22;
    if(!canWink||this.winkSide!==side)this.winkUntil=-Infinity;
    this.winkSide=side;
    const slowWink=canWink&&sparse;
    if(canWink&&high>=.76)this.winkUntil=time+(slowWink?elapsed+24:clamp(this.period*1.5,80,200));
    if(canWink&&high>=.43&&time<this.winkUntil&&this.shut[side])target[side]=1;
    // On a slow webcam the next inference can arrive after the normal
    // blink fade. Keep this observation only until the next expected one.
    // Any newer face measurement, including reopening, replaces it.
    this.winkHoldUntil=slowWink&&target[side]>=.76?arrival+elapsed:-Infinity;
    this.pairHoldUntil=sparse&&low>=.76?arrival+elapsed:-Infinity;
    for(const key of eyelids){
      const held=elapsed<360&&this.shut[key];
      this.shut[key]=!!raw.eyeMeasured&&(snap||target[key]>=(held?.54:.76));
      // Extend only a confirmed hold. An isolated blink followed by
      // tracking loss must still relax at the regular blink speed.
      this.sustained[key]=held&&this.shut[key];
      if(this.shut[key])target[key]=1;
      if(this.shut[key]||peak||returned){
        // One fast closure should survive two 32 Hz paints even when
        // inference returns twice before the next animation callback.
        const observed=measured?Math.max(arrival,this.received):this.received;
        this.blinkUntil[key]=Math.max(this.blinkUntil[key],observed+(held?35:72));
      }
    }
    if(this.shut.closedL&&this.shut.closedR){
      target.gazeX=this.pose.gazeX;
      target.gazeY=this.pose.gazeY;
    }
    // At 8 Hz two samples can be 250 ms apart after a dropped inference.
    // Hold through one missed result plus scheduling jitter, then relax if
    // the face really disappears. Never extend this on an occluded frame.
    const cadence=Math.max(this.period,elapsed<480?Math.min(elapsed,130):interval);
    this.eyeHold=clamp(cadence*2.12+Math.min(delay,32),115,275);
    // Only confirmed closures use eyeHold. At very slow capture rates
    // cover one inference, retaining at least 75 ms to fade before expiry.
    const verySlow=measured&&elapsed>=260&&elapsed<360;
    if(verySlow)this.eyeHold=clamp(elapsed+arrival-this.received,this.eyeHold,405);
    this.jawHold=clamp(2*cadence+Math.min(delay,60),150,310);
    // Slow inference can consume some of the hold before the first paint:
    // faceReceived grants at most 175 ms of arrival credit. Bridge one
    // missed 5 Hz capture, but finish fading by the existing face timeout.
    // Only the jaw gets this allowance. A new measurement always replaces it.
    const lag=arrival-time;
    const slowJaw=!raw.mouthCovered&&lag>=0&&lag<=350&&elapsed<480&&
      (elapsed>=160||lag>=170);
    this.vowelHold=slowJaw?
      clamp(Math.max(340,2*elapsed+40)+lag-delay,this.jawHold,445):this.jawHold;
    const recovering=!first && elapsed>135;
    // A sample can arrive long after its capture timestamp. Recover from
    // the displayed state at arrival, without extrapolating the whole gap.
    const gap=this.received-this.faceReceived;
    const previous=recovering ? this.read(this.received) || {...rest} : this.pose;
    if(recovering){
      // Resume a held lean from the same 500 ms fade as HeadContinuity.
      // A real change of direction should not retain the old tilt as long.
      const held=1-ease((gap-310)/500),released=1-ease((gap-310)/170);
      for(const key of head){
        const changed=ease((Math.abs(target[key]-this.pose[key])-.10)/.22);
        previous[key]=this.pose[key]*lerp(held,released,changed);
      }
    }
    const seconds=(first || recovering ? interval : elapsed)/1000;
    const yawDelta=first||recovering||profile?null:raw.yaw-this.raw.yaw;
    const turning=this.yawDelta==null||this.yawDelta*yawDelta>0;
    const gain=yawGain(target.yaw,this.profile);
    for (const key of channels) {
      if (first) {
        this.pose[key]=target[key];
        if(head.has(key))this.accepted[key]=target[key];
        continue;
      }
      if(key==='jaw'){
        const paired=elapsed<=340&&!raw.mouthCovered&&!this.raw?.mouthCovered&&
          Number.isFinite(this.raw?.lipGap)&&this.raw.lipGap>.025;
        // One lost contour is not a measured seal. Do not carry through
        // a second missing pair or mask an explicit zero lip gap.
        if(paired&&!Number.isFinite(raw.lipGap)&&target.jaw<.03&&this.pose.jaw>.12)continue;
        const change=paired&&parted>.015?Math.abs(raw.lipGap-this.raw.lipGap):Infinity;
        this.pose.jaw=trackJaw(this.pose.jaw,target.jaw,elapsed,this.profile?.jawGain,change);
        continue;
      }
      const offset=target[key]-previous[key];
      const yaw=key==='yaw';
      if(head.has(key)){
        // Confirm implausible jumps on the capture clock, never on two
        // repaints of the same image. Other channels, including a genuine
        // blink or syllable on the bad sample, still advance.
        const pending=this.unconfirmed[key];
        // At 8–10 Hz a single bad sample lasts several display frames.
        // Limit the extra travel allowed for a slow detector once two
        // samples establish its direction. Keep the initial lean responsive.
        const threshold=(yaw?.33:.18)+.0035*Math.min(elapsed,65);
        // A blink or lost landmark can briefly move the inferred eye
        // midpoint, lifting the entire torso. Confirm vertical jumps on a
        // second capture even at slow rates and with a fitted face.
        const jump=key==='y'&&!first&&elapsed<340&&
          Math.abs(target.y-this.accepted.y)>.14;
        const suspect=jump||!profile&&!recovering&&(elapsed<95||this.yawDelta!=null)&&
          Math.abs(target[key]-this.accepted[key])>threshold;
        const confirmed=pending!=null && Math.sign(pending-previous[key])===Math.sign(offset)
          && Math.abs(target[key]-pending)<Math.abs(offset)*.65;
        this.unconfirmed[key]=suspect&&!confirmed ? target[key] : null;
        if(suspect&&!confirmed){
          this.velocity[key]=0;
          continue;
        }
        this.accepted[key]=target[key];
      }
      // Evaluate small yaw residuals in radians so calibrating one side
      // more strongly cannot amplify the same amount of detector noise.
      const movement=yaw?ease((Math.abs(offset)/gain-.009)/.039):ease(Math.abs(offset)/.16);
      // Filter small deviations more heavily, but keep blinks fast.
      const rate=yaw?lerp(turning?18:9,105,movement):
        eyelids.has(key) ? lerp(37,130,movement) : lerp(16,84,movement);
      const responsiveLid=eyelids.has(key)&&(!recovering||((sparse||verySlow)&&target[key]<.18)||
        (verySlow&&this.sustained[key]));
      const speedLimit=head.has(key)?(yaw&&!recovering?10:8):(responsiveLid?60:22);
      const limit=speedLimit*seconds;
      // Carry through only a confirmed continuation. Otherwise a variable
      // sample interval also changes the apparent lag of a slow head turn.
      const travel=(!recovering && this.velocity[key]||0)*seconds;
      const carry=travel*offset>0?clamp(travel,-Math.abs(offset),Math.abs(offset)):0;
      let response=1-Math.exp(-rate*seconds);
      // At a low camera rate a tiny alternating measurement used to be
      // extrapolated for another entire frame. Require consistent direction
      // for small turns, and let deliberate motion respond immediately.
      if(yaw&&!turning)response=Math.min(response,.27+.73*movement);
      const change=clamp(lerp(carry,offset,response),-limit,limit);
      this.pose[key]=previous[key]+change;
      if (head.has(key)) {
        const speed=clamp(change/seconds,-3.5,3.5);
        this.velocity[key]=recovering ? 0 : lerp(this.velocity[key]||0,speed,1-Math.exp(-seconds*39));
        // Limit the lead on the first sample after a stop or reversal.
        if(yaw&&!turning)this.velocity[key]*=Math.min(.4,.011/seconds)*movement;
      }
    }
    // A slow camera can take more than 90 ms to deliver the next squint.
    // Keep its measured aperture until the next expected result, including
    // any arrival delay beyond the 175 ms credit. Reserve the entire fade
    // before face expiry. Contact and reopening keep their own timing.
    const partial=measured&&!peak&&elapsed<300?
      clamp(Math.max(elapsed,this.period)+interval+arrival-this.received,90,480-155):90;
    for(const key of eyelids){
      this.partialHold[key]=!this.shut[key]&&target[key]>0?partial:90;
    }
    // These optional channels already use the detector's capture clock.
    // Do not include them in required channels or exported calibration.
    this.pose.puff=fresh?target.puff:0;
    this.yawDelta=yawDelta;
    this.lastFace=time;
    this.faceReceived=this.received;
    this.faceDelay=this.delay;
    this.facePeriod=this.period;
    this.raw=raw;
  }

  read(time) {
    const age=Math.max(0,time-this.faceReceived);
    const sampleAge=Math.max(0,time-this.received);
    // Relax the face while covered. Body or hand measurements remain
    // usable independently of a face, even during initial calibration.
    if (age>=480 && !((this.independent||age<850) && sampleAge<160 && this.hands.some(Boolean))) return null;
    const faceAge=time-this.lastFace-Math.max(0,(this.faceDelay||0)-18);
    const result={};
    for (const key of channels) {
      const fade=key==='jaw' ? ease((age-this.vowelHold)/Math.min(70,480-this.vowelHold)) :
        eyelids.has(key) ? (this.sustained[key]?ease((age-this.eyeHold)/Math.min(155,480-this.eyeHold)):
          ease((age-this.partialHold[key])/155)) : ease((age-140)/340);
      const speed=head.has(key)&&this.received===this.faceReceived?(this.velocity[key]||0)/1000:0;
      const prediction=speed?speed*leadMs(faceAge,this.facePeriod,Math.abs(speed)):0;
      const contact=eyelids.has(key)&&(time<this.blinkUntil[key]||time<this.pairHoldUntil||
        (key===this.winkSide&&time<this.winkHoldUntil));
      result[key]=contact?1:lerp(clamp(this.pose[key]+prediction,-1,1),rest[key],fade);
    }
    const gestureWeight=1-ease((age-this.jawHold)/95);
    result.puff=(this.pose.puff??0)*gestureWeight;
    if(this.shoulders && this.neutralShoulders){
      const weight=1-ease((time-this.lastShoulders-(this.shoulderHold??150))/330);
      const delta=key=>this.shoulders[key]-this.neutralShoulders[key];
      result.shoulderTilt=clamp(delta('roll'),-.38,.38)*weight;
      result.shoulderShift=clamp(delta('shift'),-.55,.55)*weight;
      result.shoulderLift=clamp(delta('height'),-.4,.4)*weight;
    }
    const handAge=time-this.lastSample-Math.max(0,this.delay-18);
    result.hands=sampleAge>=160 ? emptyHands : this.hands.map((h,i)=>{
      const v=this.handVelocity[i];
      if(!h||!v)return h;
      const lead=leadMs(handAge,this.period,Math.hypot(v.x,v.y));
      return {...h,x:h.x+v.x*lead,y:h.y+v.y*lead};
    });
    return result;
  }

  calibrate(time) {
    if (!this.raw || this.raw.eyeMissing || this.raw.eyeCovered || time-this.faceReceived>135) return false;
    this.cancelGuide();
    this.seating=null;
    this.center=this.raw;
    this.unconfirmed={};
    this.accepted={};
    this.neutralShoulders=time-this.lastShoulders<165?this.shoulders:null;
    this.velocity={};
    this.yawDelta=0;
    return true;
  }
}

const reconnectDelays=[500,1000,2000,4000,8000,12000];
const blockedCamera='카메라 접근이 차단됐어요. 브라우저와 운영체제에서 카메라를 허용한 뒤 다시 연결해 주세요.';

export function createCamera(video, update) {
  let current = null,mount='front',avatar='lunaria',preferFaceOnly=false;
  let pendingOpen;
  const extendedFace=()=>avatar==='maltese';
  function updateCheeks(session){
    if(!session?.ready)return;
    const step=session.filter.guide?.step;
    const enabled=extendedFace()&&
      (step==='front'||step==='closed'||step==='puff'||!!session.filter.profile?.cheeks);
    if(enabled===!!session.cheekActive)return;
    session.cheekActive=enabled;
    session.detector?.setCheekEnabled?.(enabled);
    session.worker?.postMessage({type:'cheeks',enabled});
  }
  function setMount(value){
    const next=value==='lap'?'lap':'front';
    if(next===mount)return;
    mount=next;
    current?.detector?.setMount(mount);
    current?.worker?.postMessage({type:'mount',mount});
    current?.replacement?.worker.postMessage({type:'mount',mount});
    clearCalibration();
  }
  function setCalibrationAvatar(id){
    if(typeof id!=='string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(id) || id===avatar)return;
    avatar=id;
    clearCalibration();
  }
  function captureCalibration(){
    const profile=current?.filter.profile;
    if(!profile)return null;
    const {left,right,jawGain,smileGain,lids}=profile;
    const data={version:1,avatar,mount,left,right,jawGain,smileGain};
    if(lids){
      data.spanL=lids.closedL.shut-lids.closedL.open;
      data.spanR=lids.closedR.shut-lids.closedR.open;
    }
    if(extendedFace()){
      for(const side of ['L','R']){
        const wink=profile.winks?.['closed'+side];
        if(!wink)continue;
        data['wink'+side+'Gain']=1/wink.peak;
        data['wink'+side+'Ratio']=wink.other/wink.peak;
      }
      if(profile.lipSpan)data.lipGain=.17/profile.lipSpan;
      if(profile.puffPeak)data.puffGain=.88/(profile.puffPeak-.12);
      if(profile.cheeks)data.contourGain=profile.cheeks.min/profile.cheeks.span;
    }
    return calibrationData(data,avatar,mount);
  }
  function restoreCalibration(data){
    const saved=calibrationData(data,avatar,mount);
    if(!saved || !current?.ready)return false;
    current.pending=null;
    current.ignoreBefore=current.lastSent;
    current.filter.beginGuide(saved,extendedFace());
    updateCheeks(current);
    return true;
  }
  function clearCalibration(){
    const session=current;
    if(!session)return;
    session.filter=new TrackingFilter(mount);
    session.filter.beginGuide(undefined,extendedFace());
    updateCheeks(session);
    session.nodes=null;
    session.pending=null;
    // The worker may already own a frame from the old mount or avatar.
    session.ignoreBefore=session.lastSent;
    if(session.ready){
      session.mode='looking';
      update('looking');
    }
  }
  function release(session){
    session.cancelStart?.();
    if(session.retryTimer!=null)clearTimeout(session.retryTimer);
    if(session.deadline!=null)clearTimeout(session.deadline);
    if(session.callback!=null)video.cancelVideoFrameCallback?.(session.callback);
    if(session.ended)session.track.removeEventListener?.('ended',session.ended);
    session.stream?.getTracks().forEach(track=>track.stop());
    session.worker?.terminate();
    session.replacement?.worker.terminate();
    session.detector?.release();
    if(session.stream&&video.srcObject===session.stream)video.srcObject=null;
  }
  function stop(message) {
    const session=current;
    current=null;
    if(session)release(session);
    update('off',message);
  }
  function newSession(filter,attempt=0,deviceId,faceOnly=preferFaceOnly){
    return {filter,attempt,deviceId,faceOnly,faceTimes:[],frameTime:-1,lastSent:-Infinity,
      mode:attempt?'reconnecting':'starting'};
  }
  function reconnect(session){
    if(session!==current)return;
    // Never guess a replacement camera, even if another one becomes the
    // system default. Each attempt owns a separate set of async callbacks.
    if(!session.deviceId)return stop('같은 웹캠을 확인할 수 없어요. 웹캠을 다시 연결해 주세요.');
    const delay=reconnectDelays[session.attempt];
    if(delay==null)return stop('웹캠을 복구하지 못했어요. 장치를 확인하고 다시 연결해 주세요.');
    const next=current=newSession(session.filter.resumeCalibration(),session.attempt+1,session.deviceId,session.faceOnly);
    next.requireGrant=!!globalThis.document?.hidden||!!session.requireGrant;
    release(session);
    next.retryTimer=setTimeout(()=>connect(next),delay);
    update('reconnecting','기존 웹캠에 다시 연결하고 있어요. '+next.attempt+' / '+reconnectDelays.length+'회 · 웹캠 버튼으로 취소');
  }

  async function cameraPermission(){
    try{return await navigator.permissions?.query({name:'camera'});}catch{}
  }

  // Only an active output with regular ticks can distinguish a hidden
  // decoder stall from an OS suspension. Reuse the open stream first.
  function recoverHidden(session,time){
    if(video.srcObject!==session.stream)return;
    const elapsed=time-session.lastProgress;
    if(elapsed>=1500&&!session.rebound){
      session.rebound=true;
      session.playAttempt=time;
      video.srcObject=null;
      video.srcObject=session.stream;
      video.play().catch(()=>{});
      session.clock=video.currentTime;
      session.frameTime=video.currentTime;
      session.pending=null;
      return;
    }
    if(elapsed<4500||!session.deviceId)return;
    // Recheck on a *subsequent* output tick. A late permission result
    // alone must never wake the camera after output or polling stopped.
    if(session.checkPermission){
      if(session.checkPermission.granted)reconnect(session);
      return;
    }
    const request=session.checkPermission={};
    cameraPermission().then(permission=>{request.granted=permission?.state==='granted';});
  }

  // Advancing video time, not a recognized face, is the liveness signal.
  function checkVideo(session,time,background){
    if(!session.playing)return;
    if(session.track.readyState==='ended')return reconnect(session);
    const hidden=globalThis.document?.hidden;
    if(video.paused&&(!hidden||background)&&!session.track.muted&&session.track.enabled!==false&&video.srcObject===session.stream&&
       time-(session.playAttempt??-Infinity)>1500){
      session.playAttempt=time;
      video.play().catch(()=>{});
    }
    if((hidden&&!background)||session.track.muted||session.track.enabled===false||
       time-session.lastVideo<500||time-session.lastDecoded<500||
       video.currentTime!==session.clock||session.lastCheck==null||time-session.lastCheck>(hidden?1500:4500)){
      session.clock=video.currentTime;
      session.lastProgress=time;
      session.rebound=false;
      session.checkPermission=null;
    }else if(hidden){
      recoverHidden(session,time);
    }else if(session.deviceId&&time-session.lastProgress>=3500){
      return reconnect(session);
    }
    session.lastCheck=time;
  }

  function listen(session){
    session.ready=true;
    session.readyAt=performance.now();
    session.lastVideo=undefined;
    updateCheeks(session);
    if(!video.requestVideoFrameCallback)return;
    const next=(time,metadata)=>{
      if(current!==session || session.listener!==next)return;
      session.callback=video.requestVideoFrameCallback(next);
      capture(session,time,metadata);
    };
    session.listener=next;
    session.callback=video.requestVideoFrameCallback(next);
  }

  // Keep local inference running until the replacement has decoded one
  // frame. Its probe is never fed into calibration or painted a second time.
  function discardReplacement(session){
    session.replacement?.worker.terminate();
    session.replacement=null;
  }
  async function probe(session,candidate){
    const time=performance.now();
    candidate.time=time;
    candidate.deadline=time+2500;
    let frame;
    try{
      frame=await createImageBitmap(video);
      if(session!==current||candidate!==session.replacement)return frame.close();
      candidate.worker.postMessage({frame,time},[frame]);
    }catch{
      frame?.close();
      if(candidate===session.replacement)discardReplacement(session);
    }
  }
  function startWorker(session,replacing=false){
    let worker;
    const fail=()=>{
      if(current!==session)return;
      if(worker&&session.replacement?.worker===worker)return discardReplacement(session);
      if(session.worker===worker)return fallback(session);
    };
    try{
      worker=new Worker(new URL('tracking-worker.js',import.meta.url));
      if(replacing)session.replacement={worker,deadline:performance.now()+20000};
      else{
        session.worker=worker;
        session.loadStarted=performance.now();
      }
      worker.onerror=worker.onmessageerror=fail;
      worker.onmessage=({data})=>{
        if(session!==current||!data)return;
        if(data.type==='error')return fail();
        const candidate=session.replacement;
        if(candidate?.worker===worker){
          if(performance.now()>=candidate.deadline)return discardReplacement(session);
          if(data.type==='ready'&&candidate.time==null)return probe(session,candidate);
          if(data.type!=='pose'||candidate.time==null||data.time!==candidate.time)return;
          // Late poses would be dropped by accept(). Do not trade a live
          // detector for a worker that is already behind on the first frame.
          if(performance.now()-candidate.time>=520)return discardReplacement(session);
          session.lastSent=Math.max(session.lastSent,candidate.time);
          session.replacement=null;
          session.worker=worker;
          session.local=false;
          session.detector.release();
          session.detector=null;
          session.cheekActive=false;
          updateCheeks(session);
          return;
        }
        if(session.worker!==worker)return;
        if(data.type==='ready'&&!session.ready)listen(session);
        if(data.type==='pose')accept(session,data.pose,data.time);
      };
      worker.postMessage({type:'load',mount,faceOnly:session.faceOnly});
    }catch{
      if(!replacing||worker)return fail();
    }
  }

  async function fallback(session) {
    if (session !== current || session.local) return;
    const retryWorker=!!session.worker&&!session.retriedWorker;
    session.local = true;
    session.loadStarted=performance.now();
    session.ready = false;
    if (session.callback!=null) video.cancelVideoFrameCallback?.(session.callback);
    session.callback=session.listener=null;
    session.worker?.terminate();
    session.worker = null;
    session.pending = null;
    session.busy = false;
    try {
      const {prepare} = await import('./detector.js');
      if (session !== current) return;
      const detector = await prepare({faceOnly:session.faceOnly});
      if (session !== current) return detector.release();
      detector.setMount(mount);
      session.detector = detector;
      session.cheekActive=false;
      listen(session);
      if(retryWorker)session.workerRetryAt=performance.now()+5000;
    } catch (error) {
      console.error(error);
      if (session === current) stop('추적 모델을 열지 못했어요. 최신 Chrome에서 다시 연결해 주세요.');
    }
  }

  function accept(session, pose, time) {
    if (current !== session || !session.busy || time!==session.lastSent) return;
    session.busy = false;
    const arrival=performance.now();
    // Hysteresis avoids changing landmark resolution on an occasional
    // slow frame. Keep the camera track and preview at their native size.
    const lag=Math.max(0,arrival-time);
    session.pressure=clamp((session.pressure||0)+(lag>78?1:lag<46?-0.25:0),0,6);
    // Escalate only after sustained slow replies, not simply a low-FPS
    // camera. Recovery takes several fast samples to avoid resolution churn.
    session.overload=clamp((session.overload||0)+(lag>180?1:lag<105?-.5:0),0,3);
    if(session.overload===3)session.overloaded=true;
    if(!session.overload)session.overloaded=false;
    if(session.pressure===6||session.overloaded)session.reduce=true;
    if(!session.pressure)session.reduce=false;
    // These are local panel coordinates, separate from the avatar data.
    const {nodes,cheekSignal,...measurement}=pose??{};
    if(time>(session.ignoreBefore??-Infinity)&&arrival-time<520){
      session.processingMs=lerp(session.processingMs??lag,lag,.18);
      session.processedAt=arrival;
      // A successful getUserMedia alone does not prove the camera works.
      // Require sustained fresh frames before renewing the retry budget.
      if(session.attempt){
        if(arrival-(session.goodFrame??-Infinity)>1000)session.stableSince=arrival;
        session.goodFrame=arrival;
        if(arrival-session.stableSince>=2000){
          session.attempt=0;
          session.requireGrant=false;
        }
      }
      session.nodes=nodes;
      // Projected face size guards the eyelid and 80 px cheek contour
      // measurements. Restore the larger input immediately on face loss.
      session.faceSpan=nodes?.face?.width*Math.cos(clamp(Math.abs(measurement.yaw??0),0,1));
      if(nodes?.face)measurement.faceWidth=nodes.face.width;
      session.filter.push(pose?measurement:null,time,arrival,cheekSignal);
      if(nodes?.detail&&session.filter.lastFace===time&&!measurement.mouthCovered){
        const {jaw,puff}=session.filter.pose;
        const detail={...session.nodes.detail,puff};
        if(Number.isFinite(detail.jaw))detail.jaw=jaw;
        session.nodes={...session.nodes,detail};
      }
      updateCheeks(session);
      if(session.filter.lastFace===time){
        const times=session.faceTimes;
        times.push(arrival);
        while(times.length>1&&arrival-times[0]>=1000)times.shift();
        session.rate=times.length;
      }
    }
    const pending=session.pending;
    session.pending=null;
    // A stale pending timestamp would charge its whole queueing delay to
    // a *new* bitmap, suppressing expressions and possibly dropping it.
    // The next video callback or background poll captures the fresh frame.
    if(session.worker && pending && video.readyState>=2 && arrival-pending.time<=140)
      submit(session,pending.time);
  }

  async function start() {
    if (current) return;
    if (!navigator.mediaDevices?.getUserMedia) return stop('로컬 실행 파일로 열고 브라우저의 웹캠 지원을 확인해 주세요.');
    const session=current=newSession(new TrackingFilter(mount));
    session.filter.beginGuide(undefined,extendedFace());
    update('starting');
    // Neither the permission sheet nor a pending play() can be aborted
    // portably. Settle the caller immediately on stop, while connect()
    // retains ownership of any stream which arrives after cancellation.
    const cancelled=new Promise(resolve=>{session.cancelStart=resolve;});
    try{await Promise.race([connect(session),cancelled]);}
    finally{session.cancelStart=null;}
  }

  function watchStart(session){
    if(session.deadline!=null)clearTimeout(session.deadline);
    // Give the user a full permission window and the decoder its own
    // deadline. An explicit retry is the only way to reopen the camera.
    session.deadline=globalThis.window?.setTimeout?.(()=>{
      if(current!==session||session.playing)return;
      stop(session.stream?
        '30초 동안 웹캠 영상 재생이 시작되지 않았어요. 카메라를 사용하는 다른 앱을 확인하고 다시 연결해 주세요.':
        '30초 동안 웹캠 응답이 없어요. 카메라 권한 창과 기기 연결을 확인한 뒤 다시 연결해 주세요.');
    },30000);
  }

  async function connect(session){
    if(current!==session)return;
    try {
      const device=session.deviceId;
      if(session.attempt){
        session.retryTimer=null;
        // A delayed permission request may outlive the page's camera button.
        // Do not stack another request on top of a pending one.
        session.deadline=setTimeout(()=>{
          if(current===session)stop('웹캠 응답이 없어요. 기기를 확인하고 다시 연결해 주세요.');
        },15000);
        const permission=await cameraPermission();
        if(current!==session)return;
        if((permission||session.requireGrant||globalThis.document?.hidden)&&permission?.state!=='granted')
          return stop(blockedCamera);
      }else{
        watchStart(session);
        // A cancelled browser prompt may still be visible after a manual
        // retry. Do not stack another prompt when it is still outstanding.
        if(pendingOpen&&navigator.permissions?.query){
          const permission=await cameraPermission();
          if(current!==session)return;
          if(permission?.state==='denied')return stop(blockedCamera);
          if(pendingOpen&&permission?.state==='prompt')
            return stop('이전 카메라 권한 요청이 남아 있어요. 권한 창에서 응답한 뒤 다시 연결해 주세요.');
        }
      }
      let stream;
      pendingOpen=session;
      try{
        stream=await navigator.mediaDevices.getUserMedia({
          video:{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:FPS,max:FPS},
            ...(device?{deviceId:{exact:device}}:{facingMode:'user'})},audio:false
        });
      }finally{
        if(pendingOpen===session)pendingOpen=null;
      }
      if (current !== session) {
        stream.getTracks().forEach(track=>track.stop());
        return;
      }
      session.stream=stream;
      const track=session.track=stream.getVideoTracks()[0];
      const actual=track?.getSettings?.()?.deviceId;
      if(!track||track.readyState==='ended')return reconnect(session);
      if(device&&device!==actual)return stop('기존 웹캠과 다른 장치예요. 웹캠을 확인하고 다시 연결해 주세요.');
      session.deviceId=actual;
      session.ended=()=>reconnect(session);
      track.addEventListener('ended',session.ended);
      video.srcObject=stream;
      if(!session.attempt)watchStart(session);
      await video.play();
      if(session!==current)return;
      if(session.deadline!=null)clearTimeout(session.deadline);
      session.deadline=null;
      session.playing=true;
      session.lastCheck=session.lastProgress=performance.now();
      session.clock=video.currentTime;
      update('loading');
      if (!window.OffscreenCanvas || !window.createImageBitmap || !window.Worker) return fallback(session);
      return startWorker(session);
    } catch (error) {
      if (current !== session) return;
      if(session.attempt&&['NotFoundError','OverconstrainedError','NotReadableError','AbortError'].includes(error.name))
        return reconnect(session);
      const messages = {
        NotAllowedError:blockedCamera,SecurityError:blockedCamera,
        NotFoundError:'연결된 카메라를 찾지 못했어요.',
        NotReadableError:'카메라를 열 수 없어요. 다른 앱의 카메라 사용을 확인해 주세요.'
      };
      stop(messages[error.name] || '웹캠 연결에 실패했어요. 다시 시도해 주세요.');
    }
  }

  function capture(s,time,metadata) {
    if(s!==current || !s.ready || video.readyState<2 || !Number.isFinite(time) ||
       time<=(s.pending?.time??s.lastSent))return;
    // Some live streams keep mediaTime at zero. Do not let duplicate
    // callbacks suppress the poll indefinitely. Track the newest observed
    // frame, including one coalesced behind a busy worker.
    const count=metadata?.presentedFrames, media=metadata?.mediaTime;
    const advanced=(Number.isFinite(count)&&count>s.presented)||
      (Number.isFinite(media)&&media>s.mediaTime);
    const comparable=Number.isFinite(media)&&Number.isFinite(s.mediaTime);
    const decoded=metadata?undefined:video.getVideoPlaybackQuality?.()?.totalVideoFrames;
    // If polling won the race with the first callback, seed both counters
    // even when that callback refers to the frame we already submitted.
    if(Number.isFinite(count))s.presented=count;
    if(Number.isFinite(media))s.mediaTime=media;
    const previous=s.decoded;
    if(!metadata||video.currentTime!==s.frameTime)s.decoded=decoded;
    if(advanced)s.useClock=false;
    else{
      if(video.currentTime===s.frameTime){
        // A detached decoder may stop updating its playhead, even while
        // new frames are decoded. Never reuse the same frame to calibrate.
        if(!(decoded>previous))return;
        s.lastDecoded=time;
      }
      if(comparable&&!s.useClock){
        if(time-s.lastVideo<=140)return;
        s.useClock=true;
      }
    }
    if(metadata)s.lastVideo=time;
    s.frameTime=video.currentTime;
    if(s.busy){
      // Remember only the newest timestamp. The actual bitmap is acquired
      // when the worker replies, so no video frames accumulate in memory.
      s.pending={time};
      return;
    }
    submit(s,time);
  }

  function submit(s,time) {
    s.lastSent = time;
    s.busy = true;
    if (s.worker) {
      const worker=s.worker;
      const edge=Math.max(video.videoWidth,video.videoHeight);
      // Avoid a full-size decode/transfer under game + OBS contention.
      // Protect small and turned faces, including portrait camera inputs.
      const edgeLimit=s.overloaded&&s.faceSpan*video.videoWidth/edge>=.16?640:864;
      const scale=edgeLimit/edge;
      const bitmap=s.reduce && !s.noResize && edge>edgeLimit && video.videoWidth && video.videoHeight ?
        createImageBitmap(video,{resizeWidth:Math.round(video.videoWidth*scale),
          resizeHeight:Math.round(video.videoHeight*scale),resizeQuality:'low'}).catch(()=>{
            if(s!==current||s.worker!==worker)return;
            s.noResize=true;
            return createImageBitmap(video);
          }) : createImageBitmap(video);
      bitmap.then(frame=>{
        if(!frame)return;
        if (current!==s || s.worker!==worker) return frame.close();
        try { worker.postMessage({frame,time,loaded:!!s.reduce,overloaded:!!s.overloaded},[frame]); }
        catch { frame.close();fallback(s); }
      }).catch(()=>{if(s.worker===worker)fallback(s);});
    } else if (s.detector) {
      try { accept(s,s.detector.infer(video,time),time); }
      catch { stop('얼굴 추적이 중단됐어요. 다시 연결해 주세요.'); }
    }
  }

  function read(time,background=false,recoverEdges=true) {
    const s = current;
    if (!s) return null;
    s.filter.recoverEdges=recoverEdges;
    checkVideo(s,time,background);
    if(current!==s)return null;
    if(s.local&&!s.ready&&time-s.loadStarted>20000){
      stop('얼굴 추적 모델을 불러오지 못했어요. 연결을 확인한 뒤 웹캠을 다시 켜 주세요.');
      return null;
    }
    if (s.worker && ((!s.ready && time-s.loadStarted>20000) || (s.busy && time-s.lastSent>2500))) fallback(s);
    if(s.replacement&&time>=s.replacement.deadline)discardReplacement(s);
    if(s.local&&s.ready&&!s.retriedWorker&&time>=s.workerRetryAt&&time-s.processedAt<500&&
       video.readyState>=2&&!s.track.muted&&s.track.enabled!==false){
      s.retriedWorker=true;
      startWorker(s,true);
    }
    // A hidden or background video may stop receiving frame callbacks.
    if (s.ready && (s.lastVideo==null || time-s.lastVideo>140)) capture(s,time);
    if (s!==current || (!s.ready && (s.mode==='starting'||s.mode==='reconnecting'))) return null;
    const pose=s.filter.read(time);
    if(pose)pose.yaw=displayYaw(pose.yaw);
    const mode=pose ? (time-s.filter.faceReceived<480?'live':'arms'):'looking';
    if (s.mode!==mode) {
      s.mode=mode;
      update(mode);
    }
    return pose;
  }

  function calibrate() {
    return current?.mode==='live' && current.filter.calibrate(performance.now());
  }
  function nodes(time){
    return current && time-current.filter.received<245 ? current.nodes:null;
  }
  return {
    start,stop,read,calibrate,nodes,setMount,
    // A live detector and its automatic retries always share one model set.
    setFaceOnly(value){preferFaceOnly=value===true;},
    get faceOnly(){return current?.faceOnly??preferFaceOnly;},
    setCalibrationAvatar,captureCalibration,restoreCalibration,clearCalibration,
    beginGuide(){current?.filter.beginGuide(undefined,extendedFace());},
    skipEyes(){return current?.filter.skipEyes();},
    retryReference(){
      if(!current)return;
      if(current.filter.guide?.step==='puff')current.filter.retryCheeks();
      else return;
      current.ignoreBefore=current.lastSent;
    },
    cancelGuide(){
      current?.filter.cancelGuide();
    },
    get faceRate(){return current && performance.now()-current.filter.faceReceived<1000 ? current.rate??0 : 0;},
    get processingMs(){
      return current && performance.now()-current.processedAt<1000 ? current.processingMs : null;
    },
    get waitReason(){
      const s=current;
      if(!s?.playing)return s?.stream?'웹캠 영상 재생 대기 중':'웹캠 연결 중';
      if(s.track.muted)return '카메라 입력 일시 중지';
      if(video.paused)return '영상 재생 재시도 중';
      if(!s.ready)return s.local?'호환 모드 준비 중':'모델 준비 중';
      if(video.readyState<2)return '첫 영상 수신 대기 중';
      if(s.busy)return '프레임 분석 중';
      if(performance.now()-s.readyAt<1000)return '처리 대기 중';
      return performance.now()-s.lastSent>1000?'새 프레임 대기 중':'분석 결과 지연';
    },
    get reduced(){return !!(current?.reduce && current.worker);},
    get lastFace(){return current?.filter.faceReceived??-Infinity;},
    get guide(){
      const guide=current?.filter.guide;
      if(!guide||!extendedFace()||guide.restoring)return guide??null;
      const count=expressionSteps.length-1;
      const index=guide.step==='done'?count:expressionSteps.indexOf(guide.step)+1;
      return {...guide,index,count,cheeks:!!current.filter.profile?.cheeks};
    },
    get active(){return Boolean(current);}
  };
}
