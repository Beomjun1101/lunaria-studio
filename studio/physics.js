import {avatars} from './avatars.js';
import {Arm} from './hands.js';
export const clamp = (value, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, value));
export const lerp = (from, to, weight) => from + (to - from) * weight;
export const ease = x => clamp(x) ** 2 * (3 - 2 * clamp(x));

const defaults={turn:70,breath:60,sway:60,front:80,rear:70,elastic:58,hands:true,earrings:75,hairpin:65,dress:70,jewels:70,damping:48};
// Lunaria artwork coordinates. Tracking and alignment use the active profile.
export const eyes=avatars.lunaria.eyes;
export const rest = {
  yaw:0, pitch:0, roll:0, x:0, y:0, gazeX:0, gazeY:0, closedL:0, closedR:0,
  jaw:0, smile:0, round:0, browL:0, browR:0, wide:0, frown:0
};

const channels=Object.keys(rest);
const bodyChannels=new Set(['x','y','pitch','roll','yaw']);
export function demo(time) {
  const pulse = (period, origin, width) => {
    const phase = (time + period - origin) % period;
    return phase < width ? Math.sin(Math.PI * phase / width) ** 1.5 : 0;
  };
  const blink = clamp(1.32 * pulse(3.93, 2.11, .2));
  const sway = .67*Math.sin(time*.82) + .24*Math.sin(time*1.35);
  return {
    ...rest,
    yaw: .29 * sway + .065 * Math.sin(time * 1.82),
    pitch: .12 * Math.sin(time * 1.26),
    roll: .17 * Math.sin(time * .91),
    x: .15 * sway, y: .06 * Math.cos(time * 1.15),
    gazeX:-sway * .15,
    closedL:blink, closedR:blink, smile:.18 + .32 * pulse(6.2, 1.5, 3.1),
    browL:.17 * sway, browR:.14 * sway
  };
}

// Only the measured lids go through this gate. A wink, the laugh key
// and calibration are independent. Keep the first blink latency-free.
const relaxOpenLid=v=>v-.72*v*(1-ease((v-.05)/.25));
// A single uncertain landmark can last several paints on a slow webcam.
// Confirm a squint on the capture clock, independently for each eye. Clear
// contact, winks and reopening must still reach the rig on the first paint.
function stableLid(lid,raw,now,elapsed,stamp,opposite){
  // A brief wink followed by a second weak closure on that same side
  // often comes from the cheek lifting. A sustained wink wins on the
  // next distinct capture. Never mask a bilateral blink or the other eye.
  if(raw<=.18){
    if(lid.wink!=null&&now-lid.wink<300)lid.released=now;
    lid.wink=lid.bounce=null;
  }else if(raw>=.69&&opposite<.31){
    if(now-lid.released<=275){
      lid.bounce??={stamp,now};
      if(Number.isFinite(stamp)?stamp===lid.bounce.stamp:now-lid.bounce.now<110)return lid.value;
    }
    lid.released=undefined;
    lid.wink??=now;
  }else if(opposite>=.50)lid.wink=lid.bounce=lid.released=undefined;
  const v=relaxOpenLid(raw);
  if(lid.value==null||v>=.69||v<=.10){
    lid.pending=null;
    lid.value=lid.target=v;
    return v;
  }
  const change=Math.abs(v-lid.target);
  if(lid.target<.69&&change>.10){
    if(!lid.pending||Math.abs(v-lid.pending.value)>.12)lid.pending={stamp,now,value:v};
    // Hot-updated studios predating capture stamps only have a paint clock.
    if(Number.isFinite(stamp)?stamp!==lid.pending.stamp:now-lid.pending.now>=150){
      lid.target=v;
      lid.pending=null;
    }
  }else{
    lid.pending=null;
    if(change>.035)lid.target=v;
  }
  lid.value=lerp(lid.value,lid.target,1-Math.exp(-elapsed/80));
  return lid.value;
}
export class BlinkGate {
  reset(){
    this.started=this.repeat=this.reopened=undefined;
    this.left=this.right=undefined;
    this.edge=this.observation=this.contactUntil=this.lastEdge=undefined;
    this.heldPair=false;
  }
  // At 5–8 Hz a blink may lie between two captures. Complete a single
  // down/up edge only when both eyes moved together from a stable opening.
  // An unchanged sample, sustained squint, profile or wink cannot qualify.
  pairedEdge(low,high,yaw,stamp,now){
    if(!Number.isFinite(stamp))return false;
    const previous=this.observation;
    if(!previous||stamp>previous.stamp+.01){
      const gap=stamp-previous?.stamp;
      const edge=this.edge;
      this.edge=undefined;
      // A stream alternating open/half/open has no stable starting
      // fixation. Require two separate open readings for a weak edge.
      const settled=high<.38&&previous?.high<.38&&gap<=260;
      this.observation={low,high,stamp,yaw,settled};
      const front=Math.abs(yaw)<.58&&Math.abs(yaw-previous?.yaw)<.17;
      const eligible=front&&gap>0&&gap<=260&&now-stamp<220;
      // Compare the change against the wearer's actual open pair. With
      // a high resting score both sides can move together quite clearly
      // without clearing an absolute 0.27 step on the weaker side.
      const coherent=high-low<.12&&low>.53&&high>.56;
      const shallow=low>.46&&high-low<.08&&previous?.high<.14;
      // A slow close may never reach the single-frame contact threshold.
      // Require two captures, then tolerate small changes until reopening.
      const closing=(a,b)=>a>=.53&&b>=.57&&b-a<.23;
      this.heldPair=eligible&&high-low<.28&&
        (this.heldPair ? low>=.42&&high>=.47&&(high>.52||previous.high>.52) :
          closing(low,high)&&closing(previous.low,previous.high));
      if(!eligible||high-low>.28){
        this.contactUntil=undefined;
      }else if(edge&&high<.38&&edge.low-high>edge.release){
        this.contactUntil=now+70;
        this.lastEdge=now;
      }else if(previous.high<.38&&low>.40&&(high>.51||shallow)&&
               low-previous.high>(coherent&&previous.settled?.17:.27)&&
               high-low<.21&&this.started==null&&this.repeat==null&&
               !(now-this.reopened<310)&&!(now-this.lastEdge<460)){
        if(high>=.73||low>=.65||coherent&&low>=.58&&high>=.68){
          this.contactUntil=now+70;
          this.lastEdge=now;
        }else if(previous.settled)this.edge={low,release:coherent?.17:.23};
      }
    }
    return (now<this.contactUntil||this.heldPair&&now-stamp<270&&low>=.42)&&high-low<.28;
  }
  sample(pose,now,enabled=true,stamp){
    if(!enabled||!pose||now-this.last>300)this.reset();
    const elapsed=clamp(now-this.last,0,100);
    this.last=now;
    if(!enabled||!pose)return pose;
    let low=Math.min(pose.closedL,pose.closedR),high=Math.max(pose.closedL,pose.closedR);
    if(this.pairedEdge(low,high,pose.yaw??0,stamp,now)){
      low=high=1;
      pose={...pose,closedL:1,closedR:1};
    }else if(Number.isFinite(stamp)&&this.started!=null&&high<=.52&&high-low<.22){
      // A clear bilateral release must not drag a smoothed half-lid
      // behind it. The rig already animates the entire opening arc.
      this.left=this.right=undefined;
      low=high=0;
      pose={...pose,closedL:0,closedR:0};
    }
    if(this.started!=null){
      if(high<.29){
        this.reopened=now-this.started<=265?now:undefined;
        this.started=undefined;
      }
    }else if(this.repeat!=null){
      if(high<.25||high-low>.48||now-this.repeat>=185){
        this.reset();
        if(low>.69)this.started=now;
      }else return {...pose,closedL:0,closedR:0};
    }else if(low>(Number.isFinite(stamp)?.40:.28)&&high-low<.46&&now-this.reopened<=260){
      this.repeat=now;
      return {...pose,closedL:0,closedR:0};
    }else if(low>.69)this.started=now;
    const closedL=stableLid(this.left??={},pose.closedL,now,elapsed,stamp,pose.closedR);
    const closedR=stableLid(this.right??={},pose.closedR,now,elapsed,stamp,pose.closedL);
    return closedL===pose.closedL&&closedR===pose.closedR?pose:{...pose,closedL,closedR};
  }
}

export function express(pose, style) {
  switch (style) {
    case 'happy':
      // A resting smile leaves speech, gaze and both eyelids under camera control.
      return {...pose, smile:.72+.28*pose.smile, frown:0,
        browR:.12+.88*pose.browR, browL:.12+.88*pose.browL};
    case 'wink':
      return {...pose, closedL:1, smile:.88, roll:pose.roll * .62 - .5, browR:.48, frown:0};
    case 'shy':
      return {...pose,blush:1,smile:.56,roll:pose.roll*.74+.22,gazeY:.35+.55*pose.gazeY,
        closedL:.24+.76*pose.closedL,closedR:.24+.76*pose.closedR,browL:.48,browR:.5};
    case 'sleepy':
      return {...pose,closedL:.68+.32*pose.closedL,closedR:.68+.32*pose.closedR,
        pitch:pose.pitch*.64+.25,browL:-.3,browR:-.3,smile:.06};
    case 'pout':
      return {...pose,smile:0,round:.68,frown:.83,browL:-.7,browR:-.68,
        pitch:pose.pitch*.8-.12};
    case 'curious':
      return {...pose,roll:pose.roll*.48+.47,browL:-.18,browR:.86,
        wide:.38,smile:.3,round:.28};
    case 'flustered':
      return {...pose,blush:.72,smile:.12,round:.58,frown:.28,browL:.85,browR:.52,
        jaw:.21+.79*pose.jaw,wide:.7,gazeX:.38+.58*pose.gazeX};
    case 'sad':
      return {...pose,smile:0,frown:.83,browL:.46,browR:.46,
        closedL:.21+.79*pose.closedL,closedR:.21+.79*pose.closedR,gazeY:.48+.45*pose.gazeY};
    case 'surprise':
      return {...pose, jaw:.64 + pose.jaw * .3, wide:1, round:1, smile:0, browL:1, browR:1, frown:0};
    default: return pose;
  }
}

// Each change contributes a smooth, finite step. Overlapping steps keep
// their previous velocity on rapid reversals. A common curve for all
// presets keeps the sum of their weights bounded, even mid-transition.
class Fade {
  target=0;
  changes=[];
  constructor(duration){this.duration=duration;}
  sample(active,dt){
    if(!dt)return this.weight??0;
    const target=active?1:0;
    if(target!==this.target){
      const last=this.changes.at(-1);
      if(last?.age===0)this.changes.pop();
      else this.changes.push({age:0,delta:target-this.target});
      this.target=target;
    }
    let weight=target;
    for(const change of this.changes){
      change.age+=dt;
      const t=clamp(change.age/this.duration);
      // 1 - the integral of 12 t (1-t)^2. Starts and ends at zero speed.
      weight-=change.delta*(1-t)**3*(1+3*t);
    }
    while(this.changes[0]?.age>=this.duration)this.changes.shift();
    this.weight=clamp(weight);
    return this.weight;
  }
}

const details=['closedL','closedR','puff'];
const strength=x=>Number.isFinite(x)?clamp(x):0;

// These controls add to a live expression without inheriting a whole
// preset's tilt, gaze, brows or eyelids. The face preview uses the same mix.
function combineFace(result,amount){
  for(const k of ['closedL','closedR']){
    result[k]=lerp(result[k],1,amount[k]);
  }
  const puff=Math.max(strength(result.puff),amount.puff);
  if(puff){
    result.puff=puff;
    // Seal a relaxed mouth, but retain intentional open vowels.
    const seal=puff*(1-ease((result.jaw-.14)/.31));
    result.jaw*=1-seal;
    result.round=lerp(result.round,.35,seal);
  }
  return result;
}

// Ease only the preset weights. Re-evaluate every preset on the current
// camera pose so a transition never holds back a blink or syllable.
export class ExpressionMixer {
  layers=['happy','surprise','wink','shy','sleepy','pout','curious','flustered','sad'].map(style=>({
    style,fade:new Fade(.46),brow:new Fade(.46),lip:new Fade(.46)
  }));
  accents=Object.fromEntries(details.map(k=>[k,{x:0,v:0}]));
  preview(selected,amounts){
    const levels=Object.fromEntries(details.map(k=>[k,strength(amounts?.[k])]));
    return combineFace({...express(rest,selected)},levels);
  }

  accentLevels(target,dt){
    const levels={};
    for(const k of details){
      const state=this.accents[k],value=strength(target?.[k]);
      // Critically damped. Keep velocity when a key is released mid-fade.
      const rate=k.startsWith('closed')?29:17;
      const decay=Math.exp(-rate*dt),error=state.x-value;
      const tangent=state.v+rate*error;
      state.x=clamp(value+(error+tangent*dt)*decay);
      state.v=(state.v-rate*tangent*dt)*decay;
      if(Math.abs(state.x-value)<.001&&Math.abs(state.v)<.025){
        state.x=value;state.v=0;
      }
      levels[k]=state.x;
    }
    return levels;
  }
  laughEyes=new Fade(.50);
  laughSmile=new Fade(.59);
  laughBody=new Fade(.62);
  laughTime=0;
  minLaugh=0;
  pressed=false;
  mic=new Fade(.19);
  lastMouth={jaw:0,round:0};

  speak(pose,speech,dt,tracked=false){
    const weight=this.mic.sample(!!speech,dt);
    if(!weight)return pose;
    if(speech){
      // A connected microphone may return silence even while the lips
      // visibly open. Let sound fill in syllables, never erase a measured
      // opening. The rig still applies the same final aperture limit.
      const jaw=clamp(speech.jaw),round=clamp(speech.round);
      const seen=tracked?clamp(pose.jaw):0;
      const visual=tracked?ease(seen/.18):0;
      this.lastMouth={
        jaw:Math.max(seen,lerp(jaw,seen,.24*visual)),
        round:lerp(round,pose.round,visual*(1-.38*ease(jaw/.28)))
      };
    }
    // A fading microphone may still carry the previous closed vowel.
    // Keep the current camera opening as the floor throughout that fade.
    const jaw=tracked?Math.max(pose.jaw,this.lastMouth.jaw):this.lastMouth.jaw;
    return {...pose,jaw:lerp(pose.jaw,jaw,weight),
      round:lerp(pose.round,this.lastMouth.round,weight)};
  }

  joy=0;
  lift=0;
  settle=0;
  shoulders=0;

  restingEyes(input){
    // Changes inside the open band have zero gain. Ease out of it without
    // turning noise at the boundary into motion. Preserve deliberate winks.
    const relax=(v,other)=>v*lerp(ease((v-.40)/.27),1,ease((other-.57)/.20));
    const closedL=relax(input.closedL,input.closedR);
    const closedR=relax(input.closedR,input.closedL);
    return closedL===input.closedL&&closedR===input.closedR?input:{...input,closedL,closedR};
  }

  react(input,dt,enabled=true,correctEyes=true){
    if(enabled&&correctEyes)input=this.restingEyes(input);
    // Use the measured expression *before* presets. A resting smile or
    // speech alone must never trigger a laugh. Lift first, then settle the
    // chin. Follow slower jaw changes rather than bobbing on each syllable.
    const smile=enabled?ease((input.smile-.28)/.58):0;
    const open=ease((input.jaw-.08)/.48);
    const eyes=Math.min(input.closedL,input.closedR);
    const intensity=smile*(.24+.57*open+.19*ease(eyes/.52));
    const follow=(a,b,tau)=>lerp(a,b,1-Math.exp(-dt/tau));
    this.joy=follow(this.joy,intensity,intensity>this.joy?.075:.23);
    this.lift=follow(this.lift,intensity,.145);
    this.settle=follow(this.settle,this.lift,.32);
    this.shoulders=follow(this.shoulders,this.lift,.19);
    const joy=this.joy;
    if(joy<.001)return input;
    const pose={...input,joy};
    // A real wink or blink still closes completely. A broad laugh lifts
    // the lower lids, while relaxed smiles keep both irises visible.
    const wink=ease((Math.abs(input.closedL-input.closedR)-.12)/.25)*
      (1-ease((eyes-.28)/.40));
    // Preserve the actual asymmetric eyelid pose, including the open
    // side, throughout the smile. Explicit laugh keys are mixed later.
    // Use the slower cheek motion for automatic smiles. Jaw peaks between
    // syllables should not keep triggering the full laugh pose.
    const lidJoy=correctEyes?Math.min(joy,.62*this.lift+.38*this.settle):joy;
    const laugh=ease((lidJoy-.56)/(correctEyes?.17:.22));
    const liftJoy=correctEyes?Math.max(0,lidJoy-.275):lidJoy;
    const squeeze=lerp(.48*liftJoy+.38*lidJoy*eyes,1,laugh)*(1-wink);
    for(const key of ['closedL','closedR'])pose[key]+=squeeze*(1-pose[key]);
    const room=1-.7*ease(Math.max(Math.abs(input.pitch),Math.abs(input.roll)));
    const pulse=(this.lift-this.settle)*room;
    const side=clamp(input.yaw*1.6+input.roll,-1,1);
    pose.pitch=clamp(input.pitch-.20*pulse+.056*this.settle*room,-1,1);
    pose.roll=clamp(input.roll+.065*this.settle*side*room,-1,1);
    pose.y=clamp(input.y-.19*pulse,-1,1);
    pose.shoulderLift=clamp((input.shoulderLift||0)-.059*this.shoulders-.066*pulse,-.4,.4);
    return pose;
  }

  sample(pose,selected,dt,action='',wave=0,shortcut=false,accents){
    const seconds=Number.isFinite(dt)?clamp(dt,0,1):0;
    // Ease only the contribution of the keyed pose. Within each region
    // every layer uses the same clock, preserving normalized sums even
    // if a second key is hit before a fade finishes.
    const browTime=shortcut?seconds*.46/.54:seconds;
    const lipTime=shortcut?seconds*.46/.58:seconds;
    const presetTime=shortcut?seconds*.46/.62:seconds;
    const result={...pose};
    let blush=0;
    for(const layer of this.layers){
      const active=selected===layer.style;
      const weight=layer.fade.sample(active,presetTime);
      const brow=layer.brow.sample(active,browTime),lip=layer.lip.sample(active,lipTime);
      if(!weight&&!brow&&!lip)continue;
      const styled=express(pose,layer.style);
      blush+=weight*(styled.blush||0);
      for(const key of channels){
        if(styled[key]===pose[key])continue;
        const w=key==='browL'||key==='browR'?brow:
          key==='smile'||key==='jaw'||key==='round'||key==='frown'?lip:weight;
        result[key]=w===1?styled[key]:result[key]+(styled[key]-pose[key])*w;
      }
    }

    // Keep the blush independent from the mouth. Only set nonzero
    // channels so the neutral camera contract stays unchanged.
    if(blush)result.blush=clamp(blush);
    // Follow the arm envelope through its return. A greeting leaves
    // mouth opening, vowel shape, blinks and gaze under live control.
    if(wave>0){
      result.smile=lerp(result.smile,1,.54*wave);
      result.roll=clamp(result.roll+.13*wave,-1,1);
      result.pitch=clamp(result.pitch+.055*wave,-1,1);
      result.browR=lerp(result.browR,.27,wave*.6);
    }

    const levels=this.accentLevels(accents,seconds);
    if(levels.puff||levels.closedL||levels.closedR||result.puff)
      combineFace(result,levels);
    // Give even a tap time to read as a smile. Eyes reopen first, the
    // cheeks and lip corners relax next, and the shoulders settle last.
    const pressed=action==='laugh';
    if(seconds){
      if(pressed&&!this.pressed)this.minLaugh=.5;
      if(action&&!pressed)this.minLaugh=0;
      this.pressed=pressed;
    }
    // Split the frame if a short tap ends part-way through it.
    const held=pressed?seconds:Math.min(seconds,this.minLaugh);
    this.minLaugh=Math.max(0,this.minLaugh-seconds);
    const sample=fade=>{
      if(held===seconds)return fade.sample(pressed||held>0,seconds);
      if(held)fade.sample(true,held);
      return fade.sample(false,seconds-held);
    };
    const eyes=sample(this.laughEyes);
    const smile=sample(this.laughSmile);
    const body=sample(this.laughBody);
    if(!body&&!eyes&&!smile){this.laughTime=0;return result;}
    this.laughTime+=seconds;
    const t=this.laughTime;
    const phase=2*Math.PI*1.55*t+.26*Math.sin(4*t);
    const bounce=.5+.5*Math.sin(phase-.69)*Math.exp(-.56*Math.max(0,t-1));
    const blend=(key,value,w)=>{result[key]=w===1?value:lerp(result[key]??0,value,w);};
    if(result.puff)result.puff*=1-smile;
    blend('joy',1,smile);
    blend('smile',1,smile);
    blend('round',0,smile);
    blend('wide',0,eyes);
    blend('frown',0,smile);
    // Lift the corners first, then part the lips once. The same envelope
    // retraces smoothly on release, even when a second press interrupts it.
    blend('jaw',.36,smile*smile);
    for(const side of ['L','R']){
      blend('closed'+side,1,eyes);
      blend('brow'+side,.25,smile);
    }
    const room=1-.65*ease(Math.abs(result.roll));
    result.roll=clamp(result.roll-(.18+.035*Math.sin(3.6*t))*body*room,-1,1);
    result.pitch=clamp(result.pitch+(-.11+.085*bounce)*body,-1,1);
    result.y=clamp(result.y-.045*bounce*body,-1,1);
    result.shoulderLift=clamp((result.shoulderLift||0)-(.044+.055*bounce)*body,-.4,.4);
    return result;
  }
}

// A pinned chain of particles. Integrate inertia in world space, then restore
// each link's rest length. The root follows the exact mesh attachment point.
class Strand {
  constructor(count, length, gravity, drag, bend) {
    this.length = length;
    this.link = length / count;
    this.gravity = gravity;
    this.drag = drag;
    this.bend = bend;
    this.points = Array.from({length:count + 1}, () => ({x:0, y:0, vx:0, vy:0}));
    this.ready = false;
  }

  solve(root, dt, damping, lean, wind, carry=0, tipWind=wind) {
    const points = this.points;
    if (!this.ready) {
      points.forEach((p,i) => { p.x = root.x; p.y = root.y + i * this.link; });
      this.ready = true;
    }
    // Translate a portion of the chain with its attachment before
    // integration. Reacquisition must not launch the tip like a spring.
    if(carry){
      const x=root.x-points[0].x,y=root.y-points[0].y;
      const follow=1-(1-carry)/(1+(Math.hypot(x,y)/(dt*790))**2);
      for(const p of points){p.x+=x*follow;p.y+=y*follow;}
    }
    const startX = points[0].x, startY = points[0].y;
    const steps = Math.max(1, Math.ceil(dt * 120));
    const step = dt / steps;
    const friction = Math.exp(-this.drag * damping * step);
    for (let iteration = 1; iteration <= steps; iteration++) {
      const anchor = points[0];
      anchor.x = lerp(startX, root.x, iteration / steps);
      anchor.y = lerp(startY, root.y, iteration / steps);
      for (let i = 1; i < points.length; i++) {
        const point = points[i], parent = points[i - 1];
        const distance = i * this.link;
        const targetX = anchor.x + lean * distance * (1 - .71 * distance / this.length);
        const t=distance/this.length;
        const ax = this.bend * (targetX - point.x) + lerp(wind,tipWind,t) * t;
        const dx = point.x + point.vx * friction * step + ax * step * step - parent.x;
        const dy = point.y + point.vy * friction * step + this.gravity * step * step - parent.y;
        const angle = clamp(Math.atan2(dx, Math.max(dy, .1)), -.78, .78);
        const x = parent.x + this.link * Math.sin(angle);
        const y = parent.y + this.link * Math.cos(angle);
        point.vx = (x - point.x) / step;
        point.vy = (y - point.y) / step;
        point.x = x;
        point.y = y;
      }
    }
  }

  offset(t, amount) {
    // Interpolate the particle chain with matching tangents on both sides
    // of each knot. Both ends still pass through the exact simulated point.
    const p=this.points, n=p.length-1, s=clamp(t)*n;
    const i=Math.min(n-1,Math.floor(s)), k=s-i;
    const a=p[i], b=p[i+1], prev=p[Math.max(0,i-1)], next=p[Math.min(n,i+2)];
    const w=k*k*(3-2*k), u=k*(1-k)*(1-k)*(i>0?.5:1);
    const v=k*k*(k-1)*(i+1<n?.5:1);
    return {
      x:(lerp(a.x,b.x,w)+u*(b.x-prev.x)+v*(next.x-a.x)-p[0].x)*amount,
      y:(lerp(a.y,b.y,w)+u*(b.y-prev.y)+v*(next.y-a.y)-p[0].y-s*this.link)*amount
    };
  }

  angle(t = 1) {
    const points=this.points;
    const s=clamp(t*(points.length-1)-.5,0,points.length-2);
    const i=Math.floor(s),j=Math.min(i+1,points.length-2);
    const a=points[i], b=points[i+1], c=points[j], d=points[j+1];
    return Math.atan2(lerp(b.x-a.x,d.x-c.x,s-i),lerp(b.y-a.y,d.y-c.y,s-i));
  }
}

// Each guide is one chain of length-constrained links. The UV columns
// follow the illustrated locks, which have different lengths and stiffness.
// Blend neighbouring guides on one surface so no gaps open at the roots.
const bob={width:560,height:598,cx:280,cy:506,guides:[
  // atlas u, start v, tip v, reach, drag, bend
  [.05,.21,.80,19,7.6,45],[.115,.19,.98,25,6.5,32],[.18,.23,.90,16,8,41],
  [.27,.12,.56,11,9.7,60],[.39,.12,.55,12,7.8,52],
  [.49,.09,.58,14,8.5,46],[.60,.12,.56,11,9.5,57],
  [.74,.15,.54,13,8.3,55],[.82,.23,.90,17,7.4,46],[.89,.20,.98,23,6.9,36],[.95,.19,.79,18,8.1,42]
]};
// Short layers at the nape are suspended from the back of the skull.
// Their tips have less travel and settle later than the temple strands.
const nape={width:520,height:380,cx:260,cy:220,behind:true,guides:[
  [.09,.15,.80,13,8,41],[.30,.18,.95,16,8.4,36],
  [.69,.18,.96,15,7.9,38],[.91,.15,.79,12,8.5,42]
]};
const swept={width:1378*.526,height:1142*.526,cx:702*.526,cy:925*.526,guides:[
  [.16,.28,.64,10,8,48],[.33,.20,.61,8,9,57],[.49,.23,.66,10,8.3,47],
  [.66,.26,.62,8,9.1,56],[.81,.34,.68,10,7.2,42]
]};
// The long layer fans out from the narrower silhouette at the crown.
const rearLocks={width:530,height:1448,cx:265,cy:466,guides:[
  [.04,.29,.95,16,6,30],[.18,.22,.99,14,7,35],[.34,.26,.97,8,8,43],
  [.65,.24,.98,8,8.1,42],[.81,.26,.96,14,7.4,37],[.96,.28,.99,16,6.3,28]
]};
class HairLayer {
  constructor({width,height,cx,cy,guides,behind=false}){
    this.behind=behind;
    this.guides=guides.map(([u,start,end,reach,drag,bend],i)=>{
      const length=(end-start)*height;
      const chain=new Strand(length>310?6:4,length,5200,drag,bend);
      // Roots are measured in each texture, in the same space as its renderer.
      const x=width*u-cx,y=height*start-cy;
      // The shorter cheek wisps spring back before the curled under-layer.
      const rate=clamp(17*Math.sqrt(320/length)*(bend/45),9,22);
      return {u,start,end,reach,chain,x:702+x/.526,y:925+y/.526,phase:i*2.31+u,
        rate,flex:{x:0,y:0,vx:0,vy:0}};
    });
  }
  step(rig,dt,time,damping,wind,gain){
    // Leave room at maximum sway for the overlap of neighbouring tips.
    this.gain=.90*Math.tanh(gain/.87);
    // Sample the filtered pose once per physics tick. Bounded velocity
    // keeps a lost or reacquired face from throwing the tips across an eye.
    const {yaw,nod,roll,shift,lift}=rig;
    const last=this.last??rig;
    const turn=(yaw-last.yaw)/dt,tilt=(roll-last.roll)/dt;
    const lateral=((shift-last.shift)*.002)/dt+.54*tilt+(this.behind?-.08:.18)*turn;
    const vertical=(.22*(nod-last.nod)+.003*(lift-last.lift))/dt;
    this.last={yaw,nod,roll,shift,lift};
    const drag=clamp(1.08*damping,1.13,1.82);
    for(const g of this.guides){
      const {x,y,u,start,chain,phase,rate,flex}=g;
      const root=this.behind?rig.napeRoot(u,start):rig.crown(x,y);
      // A shared slow breeze sets the direction. A delayed second force
      // lets the ends ripple and settle at different times after a turn.
      const a=time*(1.28+.78*u)+phase+.47*Math.sin(time*1.06+phase);
      const b=time*(2.18+.57*u)-phase*.7;
      const lag=.23+chain.length*.00076;
      const air=(.99+.22*Math.sin(time*.87-2.8*u))*(1+.40*ease((360-chain.length)/100));
      const gust=wind*.73+air*(630*Math.sin(a)+205*Math.sin(b));
      // The curl at the nape takes longer to catch the same gust than
      // the short wisps. Vary only the free end, not the pinned hairline.
      const ripple=rig.profile===avatars.maltese?
        126*Math.sin((2.87+.5*u)*time+phase-.71*lag-.28*Math.cos(a)):0;
      const tip=wind*.73+air*(630*Math.sin(a-lag)+205*Math.sin(b-lag*1.6)+ripple);
      const carry=.76-.25*Math.abs(2*u-1)+.12*Math.cos(phase);
      chain.solve(root,dt,Math.max(.91,damping)*1.18,rig.roll*.68,gust,carry,tip);
      // A hanging chain straightens under gravity. The curved ends also
      // flex in depth, flaring out on a nod and settling in their own time.
      const side=2*u-1;
      const bounce=-Math.tanh(vertical+.62*side*tilt);
      const sweep=-Math.tanh(lateral)-.43*side*bounce;
      const flutter=air*(.109*Math.sin(a-lag+.96)+.041*Math.sin(b-lag));
      flex.vx+=rate*dt*(rate*(sweep-flex.x)-drag*flex.vx);
      flex.vy+=rate*dt*(rate*(bounce-flex.y)-drag*flex.vy);
      flex.x+=flex.vx*dt;
      flex.y+=flex.vy*dt;
      g.sweep=.54*flex.x+.00041*ripple;
      g.lift=.54*flex.y+flutter;
    }
  }
  sample(g,v){
    const f=ease((v-g.start)/(g.end-g.start));
    if(!f||!this.gain)return {x:0,y:0};
    const d=g.chain.offset(f,1);
    const scale=this.gain*f*g.reach;
    const x=scale*Math.tanh(d.x/(g.chain.length*.108)+f*g.sweep);
    // Curved ends lift a little as they swing away from the cheek.
    return {x,y:scale*(.42*Math.tanh(d.y/(g.chain.length*.085))+f*g.lift)+x*(1-2*g.u)*.14};
  }
  offset(u,v){
    const list=this.guides;
    let j=1;
    while(j<list.length-1&&u>list[j].u)j++;
    const a=list[j-1],b=list[j];
    // Limit the slope between guides when adjacent locks swing apart.
    const k=clamp((u-a.u)/(b.u-a.u));
    const w=lerp(k,ease(k),.38);
    const left=this.sample(a,v),right=this.sample(b,v);
    return {x:lerp(left.x,right.x,w),y:lerp(left.y,right.y,w)};
  }
}

// The fitted bodice follows the ribcage through a pair of damped springs.
// Attachment points for embroidery and jewelry share this displacement field.
class Bodice {
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  update(anchor, dt, damping, gain) {
    if (!this.last) {
      this.last = anchor;
      this.x = anchor.x;
      this.y = anchor.y;
    }
    const steps = Math.ceil(dt*120);
    const h = dt/steps;
    for (let i=1;i<=steps;i++) {
      const x = lerp(this.last.x,anchor.x,i/steps);
      const y = lerp(this.last.y,anchor.y,i/steps);
      this.vx += ((x-this.x)*274 - this.vx*14*damping)*h;
      this.vy += ((y-this.y)*312 - this.vy*15*damping)*h;
      this.x += this.vx*h;
      this.y += this.vy*h;
    }
    this.last = anchor;
    this.dx = gain * 19 * Math.tanh((this.x-anchor.x)/30);
    this.dy = gain * 14 * Math.tanh((this.y-anchor.y)/16);
  }
}

// Feed the rig a short hold instead of repeatedly re-centring the head
// when tracking flickers. Only bridge a sustained eye closure, never
// a brief blink, speech or the hands.
const neckChannels=['x','y','roll','pitch','yaw','shoulderShift','shoulderLift','shoulderTilt'];
export class HeadContinuity {
  last=null;
  sample(pose,age,now){
    if(!Number.isFinite(age)){this.last=this.resume=this.start=this.stamp=this.shutSince=null;this.holdEyes=false;return pose;}
    if(!this.last&&!pose)return pose;
    const stamp=now-age;
    const fresh=pose&&(this.stamp==null||stamp>this.stamp+.01);
    this.stamp=stamp;
    const next={...(pose||rest)};
    if(fresh&&age<135){
      if(Math.min(pose.closedL,pose.closedR)>.78){
        this.shutSince??=stamp;
        this.holdEyes=stamp-this.shutSince>=155;
      }else{
        this.shutSince=null;
        this.holdEyes=false;
      }
    }
    if(age>=460){this.holdEyes=false;this.shutSince=null;}
    if(this.holdEyes&&!fresh&&age>=90){
      const floor=1-ease((age-330)/125);
      for(const k of ['closedL','closedR'])next[k]=Math.max(next[k]||0,floor);
    }
    if(age>135&&this.last&&(!fresh||age>310)){
      const fade=ease((age-310)/500);
      for(const k of neckChannels)next[k]=lerp(this.last[k]||0,0,fade);
      this.resume=next;
      this.start=null;
    }else if(pose){
      if(this.resume){
        // Make progress even when the only fresh result in a long
        // interval is already more than 135 ms old on delivery.
        if(this.start==null){
          const distance=Math.max(...neckChannels.map(k=>Math.abs((pose[k]||0)-(this.resume[k]||0))));
          this.span=42+103*ease((distance-.06)/.52);
          this.start=now-(age>135?45:this.span<84?18:0);
        }
        const weight=ease((now-this.start)/(this.span||145));
        for(const k of neckChannels)next[k]=lerp(this.resume[k]||0,pose[k]||0,weight);
        if(weight===1){this.resume=null;this.start=null;}
      }
      this.last=Object.fromEntries(neckChannels.map(k=>[k,next[k]??0]));
    }
    return next;
  }
}

// Animate a single continuous aperture per eye. Even a one-sample
// closure reaches contact, pauses briefly and takes longer to reopen.
// Keep the phase bounded per displayed frame after a rendering stall.
class LidMotion {
  phase=null;
  hold=0;
  intervals=[];
  interval(dt){
    // A 24 Hz display on the 32 Hz clock repeats a 1,1,2 tick pattern.
    // Accept recurring long intervals, but don't jump on an isolated stall.
    const budget=this.intervals.reduce((max,i)=>Math.max(max,i.dt),1/32);
    const elapsed=!this.intervals.length&&dt<3/32?dt:Math.min(dt,budget);
    this.intervals.push({dt,elapsed});
    if(this.intervals.length>3)this.intervals.shift();
    return this.intervals.reduce((sum,i)=>sum+i.elapsed,0)/this.intervals.length;
  }
  sample(goal,current,dt,paired=false){
    const phaseOf=value=>Math.acos(1-2*clamp(value))/Math.PI;
    this.phase??=phaseOf(current);
    // A held, nearly closed eye must not repeatedly release and re-trigger.
    if(goal>.91&&current<1){
      this.closing=true;
      if(paired)this.blink=true;
    }
    // A paired blink needs a readable contact even when OBS only gets
    // every second or third frame. Keep the one-eye wink timing separate.
    const closeTime=this.blink?.145:.116;
    const openTime=this.blink?.195:.166;
    const shut=this.closing||(current===1&&goal>.88);
    const step=this.interval(dt);
    const moving=Math.max(0,step-this.hold);
    this.hold=Math.max(0,this.hold-step);
    const contact=(1-this.phase)*closeTime;
    const target=shut?1:phaseOf(goal);
    this.phase+=clamp(target-this.phase,-moving/openTime,moving/closeTime);
    // At low rates preserve a visible intermediate pose in either direction.
    // Count time past contact toward the dwell, always showing full closure.
    const aperture=clamp(.5-.5*Math.cos(Math.PI*this.phase),current-.5,current+.5);
    if(this.closing&&aperture===1){
      this.closing=false;
      this.hold=Math.max(0,(this.blink?.092:.041)-(moving-contact));
    }
    if(!this.closing&&this.phase<=target&&target<.4)this.blink=false;
    return aperture;
  }
}

export class Rig {
  lids={closedL:new LidMotion(),closedR:new LidMotion()};
  profile=avatars.lunaria;
  ears=[0,0];
  earSpeed=[0,0];
  earSwing=[0,0];
  earTips=[0,0];
  earDepth=[0,0];
  earRates=[{swing:0,tip:0,fold:0},{swing:0,tip:0,fold:0}];
  laceLift=[0,0];
  extension=new Strand(4,290,5600,9.7,54);
  frontHair;

  pose = {...rest};
  velocity = {...rest};
  chestYaw = 0;
  chestLean = 0;
  shoulderTilt = 0;
  shoulderShift = 0;
  shoulderLift = 0;
  hair = [new Strand(6, 610, 4100, 6, 31), new Strand(6, 600, 4400, 6.4, 33)];
  back = [new Strand(7, 1120, 6500, 5.6, 23), new Strand(7, 1120, 6250, 5.3, 25)];
  earrings = [new Strand(3, 89, 8900, 4.2, 2), new Strand(3, 89, 9150, 4.3, 2)];
  pin = [new Strand(2, 48, 6400, 4.6, 1), new Strand(2, 33, 6200, 4.2, 1)];
  pearls = [new Strand(2, 86, 8400, 5, 18), new Strand(2, 86, 8700, 5.1, 18)];
  pendant = new Strand(1, 91, 9900, 5.6, 12);
  waist = new Strand(1, 34, 6500, 5.1, 10);
  fringe = new Strand(2, 220, 4200, 8, 67);
  arms = [new Arm(-1),new Arm(1)];
  bodice = [new Bodice(),new Bodice()];

  // A studio tab opened before this release shallow-copies its old
  // runtime into the new Rig. Rebind all nested solvers on first use as
  // well as on explicit reload, keeping motion and front arm ownership.
  adoptSolvers(){
    if(this.pin[0] instanceof Strand&&this.arms[0] instanceof Arm)return;
    const take=old=>Object.assign(new Strand(1,1,0,0,0),old);
    for(const key of ['pin','back','hair','earrings','pearls'])this[key]=this[key].map(take);
    for(const key of ['fringe','extension','pendant','waist'])this[key]=take(this[key]);
    this.bodice=this.bodice.map(old=>Object.assign(new Bodice(),old));
    const near=this.arms.indexOf(this.nearest);
    this.arms=this.arms.map(old=>Object.assign(new Arm(old.side),old,{profile:this.profile}));
    this.nearest=this.arms[near];
    for(const [key,layout] of [['frontHair',bob],['napeHair',nape],['sweptHair',swept],['rearHair',rearLocks]]){
      const old=this[key];
      if(!old)continue;
      const layer=this[key]=new HairLayer(layout);
      layer.gain=old.gain;
      layer.last=old.last;
      for(const g of layer.guides){
        const prev=old.guides?.find(a=>a.u===g.u);
        if(prev?.chain.points.length!==g.chain.points.length)continue;
        g.chain.points=prev.chain.points;
        g.chain.ready=prev.chain.ready;
        Object.assign(g.flex,prev.flex);
        g.sweep=prev.sweep??0;
        g.lift=prev.lift??0;
      }
    }
    this.lids=Object.fromEntries(['closedL','closedR'].map(key=>
      [key,Object.assign(new LidMotion(),this.lids?.[key])]));
  }

  // Watch for quick reversals, not the size of a single intentional glance.
  // Run once per input frame, independent of physics substeps. A noisy axis
  // centres both pupils together until the tracker settles on a direction.
  steadyGaze(goal,dt,enabled){
    if(!enabled){this.fixation=null;return;}
    if(Math.min(goal.closedL,goal.closedR)>.60)return;
    const x=clamp(goal.gazeX||0,-1,1),y=clamp(goal.gazeY||0,-1,1);
    const f=this.fixation??={x:0,y:0,dx:0,dy:0,age:1,hold:0};
    f.age+=dt;
    f.hold=Math.max(0,f.hold-dt);
    const dx=x-f.x,dy=y-f.y;
    if(dx*dx+dy*dy<.16)return;
    if(f.hold>0||(f.age<=.22&&dx*f.dx+dy*f.dy<-.07)){
      if(!f.hold)this.velocity.gazeX=this.velocity.gazeY=0;
      f.hold=.24;
    }
    f.dx=dx;f.dy=dy;f.x=x;f.y=y;f.age=0;
  }

  // Coordinates are expressed in the original 1086 x 1448 illustration.
  step(goal, dt, time, settings, hands = []) {
    const duration=clamp(dt,1/1000,3/32);
    const steps=Math.ceil(duration*64);
    const start=this.time??time;
    this.profile=settings.avatar===1?avatars.maltese:avatars.lunaria;
    this.adoptSolvers();
    const paired=settings.eyeCorrection===1&&Math.min(goal.closedL,goal.closedR)>.91;
    for(const key of ['closedL','closedR']){
      const next=Number.isFinite(goal[key])?goal[key]:this.pose[key];
      this.pose[key]=this.lids[key].sample(next,this.pose[key],duration,paired);
    }
    this.trackedHead=null;
    this.settings={...defaults,...settings,handUnit:this.profile.handUnit};
    this.steadyGaze(goal,duration,this.settings.eyeCorrection!==0);
    for(let step=1;step<=steps;step++){
      this.time=lerp(start,time,step/steps);
      this.advance(goal,duration/steps,this.time,this.settings,hands);
    }
  }

  advance(goal,dt,time,settings,hands){

    const pose = this.pose;
    const dog=this.profile===avatars.maltese;
    // Warmth builds a little after a smile and fades more slowly on release.
    const heat=clamp((goal.blush||0)+.42*(goal.joy||0)+.12*(goal.smile||0));
    const previous=pose.blush||0;
    pose.blush=lerp(previous,heat,1-Math.exp(-dt*(heat>previous?4:1.95)));
    pose.joy=lerp(pose.joy??0,clamp(goal.joy||0),1-Math.exp(-dt*24));
    const puff=pose.puff??0;
    pose.puff=lerp(puff,strength(goal.puff),1-Math.exp(-dt*(goal.puff>puff?23:16)));
    const turn = settings.turn / 70;
    for(const key of channels){
      if(key==='closedL'||key==='closedR')continue;
      let target=Number.isFinite(goal[key])?goal[key]:pose[key];
      if(key==='jaw'&&target>.48){
        // Preserve quiet syllables. Roll off smoothly at the illustrated
        // maximum without affecting raw camera or microphone calibration.
        const t=clamp((target-.48)/.52);
        target=.48+.52*t-.13*t*t;
      }
      if(settings.eyeCorrection!==0&&key.startsWith('gaze')){
        // Hold the last fixation during a blink. Suppress landmark noise
        // around both straight-ahead and off-centre fixation points.
        if(Math.min(goal.closedL,goal.closedR)>.60){this.velocity[key]=0;continue;}
        const limit=key==='gazeX'?.68:.54;
        const centred=this.fixation?.hold>0;
        const aim=centred?0:limit*clamp(target,-1,1)*ease((Math.abs(target)-.07)/.21);
        const delta=aim-pose[key];
        const error=centred?-delta:-Math.sign(delta)*Math.max(0,Math.abs(delta)-.022);
        const rate=32,decay=Math.exp(-rate*dt);
        const tangent=this.velocity[key]+rate*error;
        pose[key]=clamp(pose[key]+clamp((error+tangent*dt)*decay-error,-5*dt,5*dt),-limit,limit);
        this.velocity[key]=clamp((this.velocity[key]-rate*tangent*dt)*decay,-5,5);
      }else if(bodyChannels.has(key)){
        // Critically damped response. Velocities are carried across a new
        // expression, head reversal or dropped camera sample.
        const rate=key==='y'?14:key==='x'?23:27;
        const error=pose[key]-target;
        const tangent=this.velocity[key]+rate*error;
        const decay=Math.exp(-rate*dt);
        const next=target+(error+tangent*dt)*decay;
        this.velocity[key]=clamp((this.velocity[key]-rate*tangent*dt)*decay,-9,9);
        pose[key]+=clamp(next-pose[key],-9*dt,9*dt);
      }else{
        // Start with a brow cue and let the cheeks catch up. Keep speech
        // and the lid solver independent from these expression timings.
        const speed=key.startsWith('gaze')?27:key==='jaw'?28:
          dog&&key.startsWith('brow')?19:dog&&(key==='smile'||key==='frown')?12.5:15;
        pose[key]=lerp(pose[key],target,1-Math.exp(-speed*dt));
      }
    }
    // Low-amplitude breathing movement falls away when tracking a turn.
    const still=1-ease((Math.abs(pose.yaw)+Math.abs(pose.roll))/.28);
    if(dog){
      // A short refocus separated by long fixations. Release completely
      // during an intentional glance, a blink or a corrective centre hold.
      const quiet=still*(1-ease(Math.hypot(pose.gazeX,pose.gazeY)/.22))
        *(1-ease(Math.max(pose.closedL,pose.closedR)/.45));
      const refocus=Math.tanh(5*Math.sin(.81*time+.47*Math.sin(.37*time)));
      this.idleGaze=quiet*settings.breath/60*(.049*refocus+.012*Math.sin(1.39*time));
    }else this.idleGaze=still*(.055*Math.sin(time*.76)+.023*Math.sin(time*1.68))*settings.breath/60;
    if(settings.eyeCorrection!==0)this.idleGaze*=this.fixation?.hold>0?0:.14;
    this.yaw = clamp(pose.yaw * turn, -1, 1);
    this.nod = clamp(pose.pitch * turn, -1, 1);
    this.roll = clamp(pose.roll * turn, -1, 1) * .265;
    this.cos=Math.cos(this.roll);
    this.sin=Math.sin(this.roll);
    this.chestYaw = lerp(this.chestYaw, this.yaw, 1 - Math.exp(-7 * dt));
    this.chestLean = lerp(this.chestLean, this.roll, 1 - Math.exp(-6 * dt));
    this.shift = pose.x * 72 * turn;
    this.lift = pose.y * 42 * turn;
    const phase=time*1.69+(dog?.17*Math.sin(.48*time)+.09*Math.sin(.29*time):0);
    this.breath = (Math.sin(phase) * 6 + Math.sin(phase*2 - .35) * 1.3) * settings.breath / 60*this.profile.breath;
    this.origin = {
      x:552 + this.shift + 33 * this.yaw + 125 * this.chestLean,
      y:466 + this.lift + 16 * this.nod - this.breath
    };
    this.chin=this.crown(...this.profile.face.chin);
    // A shoulder shrug or tilt can move the sleeve without rotating the
    // face. Carry the correction through the same surface as the dress.
    const response=1-Math.exp(-9*dt);
    this.shoulderTilt=lerp(this.shoulderTilt,clamp(goal.shoulderTilt||0,-.38,.38)*.54,response);
    this.shoulderShift=lerp(this.shoulderShift,clamp(goal.shoulderShift||0,-.55,.55)*95,response);
    const shrug=clamp(goal.shoulderLift||0,-.4,.4)*90;
    this.shoulderLift+=clamp((shrug-this.shoulderLift)*response,-116*dt,116*dt);
    this.neckRoll=this.chestLean*.33+this.shoulderTilt;
    this.shoulderBreath=dog?
      -1.85*Math.sin(phase-.37)*settings.breath/60:1.9*Math.sin(time*1.92)*settings.breath/60;
    if(dog){
      // Limit extension along the actual neck axis. A jaw opening must
      // never lift the head, so measure at the closed-jaw anchor.
      const collar=this.frame(552,737),jaw=this.crown(...this.profile.face.chin,false);
      const x=jaw.x-collar.x,y=jaw.y-collar.y;
      const length=Math.hypot(x,y);
      if(length>193){
        const extra=length-193;
        const pull=(extra-14*Math.tanh(extra/14))/length;
        this.origin.x-=x*pull;
        this.origin.y-=y*pull;
        jaw.x-=x*pull;
        jaw.y-=y*pull;
        this.chin=this.crown(...this.profile.face.chin);
      }
      this.neckAnchor=jaw;
    }
    const damping = .53 + settings.damping * .012;
    // The camera measures from the midpoint of the eyes. For a face
    // touch follow that same projected landmark through head turns. Blend
    // back to the shirt's fit when the wrist moves down or out to the side.
    const {eyes,arms,roots}=this.profile;
    const eyeL=this.crown(eyes.left,eyes.y),eyeR=this.crown(eyes.right,eyes.y);
    for (let i=0;i<2;i++) {
      const h=hands[i];
      const contact=h?.confidence!=null?ease((1.35-Math.hypot(h.x,h.y))/.55):0;
      const origin=contact?{
        x:lerp(this.origin.x,(eyeL.x+eyeR.x)*.5,contact),
        y:lerp(this.origin.y,(eyeL.y+eyeR.y)*.5+this.profile.wristOrigin,contact)
      }:this.origin;
      this.arms[i].step(h,dt,settings,origin,this.profile);
      if(dog){
        const arm=this.arms[i];
        const pull=arm.raise*ease((this.profile.shoulderY-arm.y+100)/500);
        this.laceLift[i]=lerp(this.laceLift[i],pull,1-Math.exp(-dt*13));
      }
      this.arms[i].joints(this.frame(...(i?arms.right:arms.left)),this.profile);
      const anchor=this.frame(...this.profile.bodice[i]);
      if(dog)anchor.y+=.28*this.shoulderLift-12*this.laceLift[i];
      this.bodice[i].update(anchor,dt,damping,settings.elastic/62);
    }
    // Commit front/back ordering only while both hands and sleeves are
    // separated. Lock for the entire overlap, even if palm size jitters.
    const [a,b]=this.arms;
    const separate=(a.wrist.x+630<b.wrist.x || a.raise<.02 || b.raise<.02);
    if (separate && Math.abs(a.depth-b.depth)>.08) this.nearest=a.depth>b.depth?a:b;
    // Slow ambient air continues when the webcam is motionless. Feed it
    // into the pinned chains, so the roots never slide off the scalp.
    const breeze=.91+.24*Math.sin(time*.68)+.13*Math.sin(time*.37+1);
    const airTime=time+.19*Math.sin(time*.74);
    const wind=breeze*(355*Math.sin(airTime*1.39)+130*Math.sin(airTime*2.18));
    this.fringe.solve(this.crown(...roots.front), dt, damping, -this.roll, wind*1.7);
    this.fringeMove=26*Math.tanh(this.fringe.offset(.94,settings.sway/85).x/84);
    if(roots.extension){
      this.extension.solve(this.crown(...roots.extension),dt,Math.max(.94,damping),this.roll*.67,wind,.69);
      (this.frontHair??=new HairLayer(bob)).step(this,dt,time,damping,wind,settings.sway*settings.front/5400);
      (this.napeHair??=new HairLayer(nape)).step(this,dt,time-.17,damping,wind*.65,settings.sway*settings.rear/5600);
    }else{
      (this.sweptHair??=new HairLayer(swept)).step(this,dt,time,damping,wind,settings.sway/70);
      (this.rearHair??=new HairLayer(rearLocks)).step(this,dt,time,damping,wind,settings.sway*settings.rear/4600);
    }
    this.locks = [this.crown(...roots.left),this.crown(...roots.right)];
    this.ear = this.profile.ears.map(pt=>this.crown(...pt));
    this.pins = this.profile.pins.map(pt=>this.crown(...pt));
    for (let i = 0; i < 2; i++) {
      if(!roots.extension){
        const stream=wind+260*Math.sin((1.89+.15*i)*time+i*2.31);
        // A gust reaches the longer layers slightly later. Inertia from
        // head turns is still computed independently on each chain.
        const gust=airTime-.21-.09*i;
        const trail=breeze*(310*Math.sin(gust*1.39)+118*Math.sin(gust*2.18))
          +205*Math.sin(time*1.27-.67+i*1.45);
        this.hair[i].solve(this.locks[i], dt, damping, -this.roll * .91, stream);
        this.back[i].solve(this.crown(...(i?roots.backR:roots.backL)), dt, damping, -this.roll * .68,
          trail * 1.45,.15);
      }
      if(this.profile===avatars.maltese){
        const curiosity=(i?1:-1)*(pose.browR-pose.browL)*.19;
        const lift=.1*(pose.smile-.55)+.26*pose.wide-.23*pose.frown+
          .19*pose.joy+curiosity-.11*Math.min(pose.closedL,pose.closedR)*(1-pose.joy);
        const wink=clamp(i?pose.closedR-pose.closedL:pose.closedL-pose.closedR);
        const follow=clamp(lift+.105*ease(wink),-.34,.49)-this.ears[i];
        this.earSpeed[i]+=(follow*(i?170:186)-this.earSpeed[i]*17)*dt;
        this.ears[i]+=this.earSpeed[i]*dt;
        this.flopEar(i,dt,time,turn,damping);
      }
      this.earrings[i].solve(this.ear[i], dt, damping, 0, 0);
      this.pin[i].solve(this.pins[i],dt,roots.extension?Math.max(1.35,damping):damping,0,0,
        roots.extension?.79:0);
      this.pearls[i].solve(this.torso(...(i?arms.right:arms.left)), dt, damping, 0, 0);
    }
    this.pendant.solve(this.profile===avatars.maltese?this.frame(...this.profile.pendant):this.torso(...this.profile.pendant), dt, damping, 0, 0);
    this.waist.solve(this.torso(...this.profile.waist), dt, damping, 0, 0);
  }

  // The cartilage follows the skull, the heavier tip lags behind it.
  // Drive both from the filtered head velocity, independently of hair wind.
  flopEar(i,dt,time,turn,damping){
    const side=i?1:-1,v=this.velocity,rates=this.earRates[i];
    const lateral=Math.tanh((.105*v.yaw+.072*v.x-.054*v.roll)*turn);
    const vertical=Math.tanh((.098*v.pitch+.075*v.y)*turn);
    const idle=(.024*Math.sin(time*(1.87+.14*i)+i*1.92)
      +.011*Math.sin(.97*time+i*2.43))*this.settings.breath/60;
    const target=-.39*lateral+.21*this.roll+idle;
    const accel=(target-this.earSwing[i])*(335+side*18)-(18+6*damping)*rates.swing;
    rates.swing=clamp(rates.swing+accel*dt,-4.2,4.2);
    this.earSwing[i]+=rates.swing*dt;
    const trail=(this.earSwing[i]-this.earTips[i])*(216-side*15)-(11+5*damping)*rates.tip;
    rates.tip=clamp(rates.tip+trail*dt,-4.2,4.2);
    this.earTips[i]+=rates.tip*dt;
    // Fold the near and far ears in opposite directions. A nod lifts
    // both tips together; a sideways turn must not do that.
    const fold=side*(.22*this.yaw-.35*lateral)+.28*vertical+.29*this.ears[i];
    rates.fold+=((fold-this.earDepth[i])*255-(14+damping*6)*rates.fold)*dt;
    this.earDepth[i]+=rates.fold*dt;
  }

  // Model-space offsets shared by the Live2D head, its fallback, contact
  // targets and the hair roots. Keep the chin on the collar axis while
  // shortening the brow-to-chin distance, with a rounded lower cheek.
  malteseShape(u,v){
    const x=(u-702)*.526,y=(v-925)*.526;
    const mid=Math.max(0,1-(x/215)**2)**2;
    const lower=ease((y+135)/218);
    // Round the underside without lifting the outer bob away from the neck.
    const under=ease((y-8)/81)*ease((140-Math.abs(x))/100);
    const height=38*(1-lower)+36*ease((-y-131)/355)
      +under*(6*ease(Math.abs(x)/62)-1.35);
    const fullness=x*ease((268-Math.abs(x))/113)*(.026+.064*ease((y+123)/165));
    // Preserve space beneath the far lash. The side locks and cheek
    // receive the same amount, tapering away before the ear.
    const far=x*Math.sign(this.yaw);
    const temple=17*ease((far-104)/84)*ease((316-far)/128)*ease((160-Math.abs(y+126))/105);
    const chin=26*ease((y+94)/184);
    const tip=6*Math.exp(-(.60*x*x+(y+52)**2)/2450);
    const crown=13*ease((-y-170)/210);
    // Move the bridge ahead of the cheeks, wrapping the far socket
    // inwards. Both Core and software rendering share this projection.
    const bridge=4.5*Math.exp(-(.45*x*x+(y+52)**2)/6800);
    const cheek=12*ease((275-Math.abs(x))/200)*ease((250-Math.abs(y+106))/170);
    // Wrap the face around the skull at three-quarter angles. The near
    // cheek opens out, the far temple recedes and the chin stays anchored.
    // Multiply by yaw so the front keyform is completely unchanged.
    const wrap=ease((y+376)/218)*ease((96-y)/141)
      *ease((far+235)/142)*ease((310-far)/93);
    const jawline=ease((y+122)/106)*ease((88-y)/81)*ease((far+215)/133)*ease((192-far)/95);
    const volume=wrap*(10+11*ease((149-far)/127)+5*jawline);
    const turn=this.yaw*(mid*(chin+tip+crown)+temple+bridge+cheek+volume)
      -x*.028*this.yaw**2*ease((280-Math.abs(x))/94);
    const rise=3.6*this.yaw**2*wrap*ease((far+16)/121);
    // The Cubism head and the software head already project a convex
    // surface. Share more of its motion with the hairline, instead of
    // pulling the sockets past the temples a second time. Fade at the
    // jaw and keep the full three-quarter silhouette on larger turns.
    const dome=Math.max(0,1-(x/233)**2-((y+137)/255)**2);
    const upper=ease((8-y)/110);
    const across=this.yaw*(30-52*dome)*upper/(1+2.1*this.yaw**2);
    const down=this.nod*(9-15*dome)*upper/(1+1.65*this.nod**2);
    return {x:fullness+turn+across,y:height-rise+down};
  }

  // Project the convex face using a separate depth for the nose and cheeks.
  crown(u, v, includeJaw=true) {
    const x = (u - 702) * .526, y = (v - 925) * .526;
    const dog=this.profile===avatars.maltese;
    const depth = Math.max(0, 1 - (x/(dog?233:238))**2 - ((y + (dog?137:123))/255)**2);
    const nose = Math.exp(-((x*x + (y+49)**2)/2700));
    const cheek=dog?Math.exp(-(((Math.abs(x)-103)**2+(y+78)**2)/4700)):0;
    const shape=dog?this.malteseShape(u,v):null;
    const dx=x*(1-(dog?.076:.052)*this.yaw**2)+this.yaw*(depth*(dog?46:37)+nose*(dog?16:9)+4*cheek-9)
      +(shape?.x??0);
    const jaw = includeJaw ? 10 * this.pose.jaw * ease((v - 874)/195) : 0;
    const dy = y + (shape?.y??0) + jaw + this.nod * (depth*22 + nose*6 - 5) + x * this.nod * this.yaw * .03;
    const cos = this.cos, sin = this.sin;
    return {x:this.origin.x + cos * dx - sin * dy, y:this.origin.y + sin * dx + cos * dy};
  }

  bangs(u,v) {
    // On Maltese the face and the fringe use separate meshes.
    if(this.profile===avatars.maltese)return 0;
    // Sweep from the centre part to the temples. The flower and its
    // dangling chain share a fixed attachment above the right temple.
    const side=ease((Math.abs(u-700)-192)/192);
    const visible=ease((840+50*side-v)/115)*ease((v-228-side*104)/320);
    if(!visible)return 0;
    const pin=ease((1040-u)/122)+ease((v-525)/120);
    const local=this.sweptHair?.offset(u/1378,v/1142).x??0;
    return visible*clamp(pin)*(local+.42*(1-side)*this.fringeMove);
  }

  head(u, v, hair=true, includeJaw=true) {
    const p = this.crown(u,v,includeJaw);
    if(hair)p.x += this.bangs(u,v);
    return p;
  }

  frame(x,y) {
    const weight = ease((1450 - y) / 774);
    const dy = this.breath * weight;
    const neck = ease((651-y)/109);
    const arm = ease((Math.abs(x-552)-184)/180);
    const dx = weight * (this.shift * .83 + this.chestYaw*37 + this.chestLean * 125 + this.shoulderShift);
    const roll = this.neckRoll;
    const throat = ease((675-y)/126);
    // A syllable moves the chin over the throat, not the choker.
    const anchor=this.profile===avatars.maltese?(this.neckAnchor??this.chin):this.chin;
    const chinX = anchor.x - 552;
    const chinY = anchor.y - (466+(this.profile.face.chin[1]-925)*.526);
    const baseY = -dy + this.lift*.73*weight + Math.abs(this.chestYaw)*12*weight;
    const stretch = 1 + this.breath * .0015 * weight - .014 * this.chestYaw**2 * weight;
    const tension=this.profile===avatars.maltese?
      this.laceLift[x<552?0:1]*ease((y-663)/91)*ease((1125-y)/270):0;
    const shoulder = arm * (this.shoulderBreath+this.shoulderLift-23*tension);
    return {
      x:552 + (x - 552)*stretch + lerp(dx,chinX,throat*.85),
      y:y + lerp(baseY,chinY,throat*.74) + (x - 552)*lerp(roll*weight,this.roll*.65,throat) - neck*129 + shoulder
    };
  }

  torso(x,y) {
    const side = x < 552 ? 0 : 1;
    const point = this.frame(x,y);
    // Modulate the knit and lace with a small compressive fold. Fade
    // toward the sleeves so there is no moving notch at the seam.
    const cloth=ease((y-780)/160)*ease((1390-y)/180)*ease((342-Math.abs(x-552))/85);
    const fold=cloth*(this.settings.dress/70)*this.profile.torso;
    point.x-=fold*(x-552)*.038*this.chestYaw**2;
    point.y+=fold*(this.breath*.48+this.chestYaw*7*Math.sin((x-552)/78));
    if(this.profile===avatars.maltese){
      // The cable-knit below the folded edge settles after the shoulders.
      const lower=ease((y-905)/140);
      const tension=this.laceLift[side]*ease(Math.abs(x-552)/222);
      point.y+=fold*(lower*(this.shoulderBreath*.95+this.shoulderLift*.13)
        -tension*(9-5*lower));
      point.x+=fold*tension*(side?1:-1)*(6-4*lower);
    }
    const factor = ease((y-670)/213)*ease((1152-y)/153)*ease((285-Math.abs(x-552))/85);
    if (factor > 0) {
      const mix = ease((x-436)/232);
      const [left,right] = this.bodice;
      const dx = lerp(left.dx,right.dx,mix);
      point.x += factor*dx;
      point.y += factor*(lerp(left.dy,right.dy,mix)+Math.abs(dx)*.23);
    }
    return this.arms[side].attach(x,y,point);
  }

  lock(i,u,v) {
    const side=i?1:-1, root=this.locks[i], strand=this.hair[i];
    const gain=this.settings.sway/72*this.settings.front/80;
    const amount=.92*Math.tanh(gain/.92);
    const tip=strand.offset(v,amount);
    // Relax the S-shaped locks toward the long back layer. The root
    // stays pinned, with a shallow bend around the cheek and at the tip.
    const curve=-36*ease(v/.22)+68*ease((v-.22)/.36)
      -95*ease((v-.63)/.24)+36*ease((v-.9)/.1);
    const x=(u-(i?.24:.76))*(i?207:220);
    // A long lock has a wide silhouette. Smooth the rotation over several
    // links so inner and outer edges both advance through tight bends.
    const tangent=(strand.angle(v-.17)+2*strand.angle(v)+strand.angle(v+.17))/4;
    const lean=lerp(-this.roll,.16*Math.tanh(tangent*amount*2.1),ease(v*1.55));
    // The long front locks share the outer layer's nod impulse, but use
    // their own sway control and keep the attachment at the temple fixed.
    const flex=this.rearHair?.guides.at(i?-1:0)?.lift??0;
    const curl=amount*ease(v)*flex;
    return {
      x:root.x+x*Math.cos(lean)+side*curve+tip.x+side*11*Math.sin(v*4.6)-this.yaw*29*v+side*9*v-side*9*curl,
      y:root.y+644*v+tip.y*.84-x*Math.sin(lean)+18*curl
    };
  }

  earring(i,u,v) {
    // The stud follows the ear, then two rigid gems rotate around the
    // illustrated chain links. Scale their angles, never the link length.
    const pin=this.ear[i], chain=this.earrings[i];
    const swing=this.settings.jewels/72*this.settings.earrings/75;
    const top=-this.roll;
    const middle=top+.5*Math.tanh((chain.angle(.42)*swing-top)*2);
    const end=middle+.53*Math.tanh((chain.angle(.9)*swing-middle)/.53);
    const a=(Math.min(v,.307)-.105)*110;
    const b=clamp(v-.307,0,.393)*110;
    const c=Math.max(0,v-.7)*110;
    const angle=lerp(lerp(top,middle,ease((v-.157)/.3)),end,ease((v-.55)/.3));
    const width=(u-.5)*47;
    return {
      x:pin.x+width*Math.cos(angle)+Math.sin(top)*a+Math.sin(middle)*b+Math.sin(end)*c,
      y:pin.y-width*Math.sin(angle)+Math.cos(top)*a+Math.cos(middle)*b+Math.cos(end)*c
    };
  }

  // Back-of-skull parallax is shared by the visible bob and its anchors.
  napeRoot(u,v){
    const depth=1-.46*(2*u-1)**2;
    const x=(520*u-260)*(1-.035*this.yaw**2)-this.yaw*(14+27*depth);
    const y=380*v-220-this.nod*17*depth;
    return {x:this.origin.x+this.cos*x-this.sin*y,y:this.origin.y+this.sin*x+this.cos*y};
  }

  fringePoint(x,y,point){
    // The lower bob bends inward beneath the cheek. Follow that curve
    // back to the side chains instead of inheriting the short bangs.
    const v=(y+79)/598;
    // Two tips overlap at each cheek in the artwork. Bend the lower
    // section onto the longer outer guide without cutting a mesh seam.
    const cheek=.5+x*(1+.32*ease((v-.59)/.33)*ease((260-Math.abs(x))/130))/560;
    const layer=this.frontHair;
    if(!layer)return point;
    const inset=.088*ease((v-.48)/.24);
    const d=layer.offset(clamp(cheek,inset,1-inset),v);
    // The far cheek narrows in profile. Spread the transition to the
    // long guide over more rows there, before the curl turns inward.
    // Otherwise opposing tip velocities can reverse a foreshortened cell.
    const wrap=.16*ease((Math.abs(this.yaw)-.25)/.75);
    const under=ease((v-.80+wrap)/(.19+.88*wrap));
    if(under){
      // Blend displacements, not UVs. Passing through intermediate
      // guides would squeeze the tips together on a fast turn.
      const side=ease((x+124)/248);
      const left=layer.sample(layer.guides[1],v);
      const right=layer.sample(layer.guides.at(-2),v);
      d.x=lerp(d.x,lerp(left.x,right.x,side),under);
      d.y=lerp(d.y,lerp(left.y,right.y,side),under);
    }
    return {x:point.x+d.x,y:point.y+d.y};
  }

  rear(x,y) {
    const p = this.crown((x - 552) / .526 + 702, (y - 466) / .526 + 925,false);
    const t = clamp((y-274)/1160);
    const root = 1 - ease((y-225)/630);
    // The two sides share the center of the back sheet. Let that center
    // travel as well, so a long swing never folds hair over a fixed seam.
    const gain=this.settings.sway/76*this.settings.rear/70;
    const amount=Math.tanh(gain)*this.profile.fall;
    const left=this.back[0].offset(t,amount),right=this.back[1].offset(t,amount);
    const side=ease((x-122)/860);
    const tail={
      x:(left.x+right.x)*.5+(side-.5)*208*Math.tanh((right.x-left.x)/208),
      y:(left.y+right.y)*.29+(side-.5)*58*Math.tanh((right.y-left.y)/100)
    };
    // Keep the central mass quieter than the loose outer strands.
    const edge=ease(Math.abs(x-552)/430);
    const follow = ease(t)*(.76+.34*edge);
    const top = 1 - ease(y/415);
    const loose=this.rearHair?.offset(x/1086,y/1448)??{x:0,y:0};
    return {
      x:lerp(x + this.shift * .46, p.x, root) + (tail.x+loose.x) * follow - (x-552) * .13 * top,
      y:lerp(y - this.breath, p.y, root) + 52 * top + (tail.y+loose.y) * follow
    };
  }
}
