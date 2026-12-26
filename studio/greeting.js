import {clamp,ease,lerp} from './physics.js';

// Times in seconds. The chin dips on the first travel, crosses back a
// little faster and settles into a short second sweep. Each reversal
// has zero angular speed. Hair and ears still react through the rig.
const turns=[[0,0],[.209,.575],[.495,-.54],[.744,.388],[.959,-.255],[1.164,0]];
function arc(t){
  if(t<=0)return 0;
  for(let i=1;i<turns.length;i++){
    const [end,b]=turns[i];
    if(t<=end){
      const [start,a]=turns[i-1];
      const u=(t-start)/(end-start);
      // Taper acceleration into the first sweep and out of the return.
      // Retain momentum through the intermediate reversals.
      const arc=.5-.5*Math.cos(Math.PI*u);
      const settle=u*u*u*(10-15*u+6*u*u);
      return lerp(a,b,i===1?lerp(settle,arc,ease(u)):
        i===turns.length-1?lerp(arc,settle,ease(u)):arc);
    }
  }
  return 0;
}

export class HeadShake {
  time=null;
  get active(){return this.time!==null;}
  reset(){this.time=null;}
  start(){if(!this.active)this.time=0;}
  sample(pose,dt){
    if(!this.active)return pose;
    if(!this.time)this.side=pose.yaw<0?1:-1;
    this.time+=clamp(dt,0,3/32);
    const t=this.time;
    if(t>=1.24){this.reset();return pose;}
    const swing=this.side*arc(t),follow=this.side*arc(t-.057);
    const shoulders=this.side*arc(t-.075);
    const bow=ease(t/.29)*ease((1.214-t)/.46);
    // Keep the current camera heading, with less excursion towards an
    // already turned side. The neck follows a short arc, the torso lags.
    const yaw=pose.yaw+swing*(1-Math.max(0,Math.sign(swing)*pose.yaw));
    return {...pose,yaw:clamp(yaw,-1,1),
      roll:clamp(pose.roll+.204*follow-.026*bow*this.side,-1,1),
      pitch:clamp(pose.pitch+.096*bow-.155*follow*follow,-1,1),
      x:clamp(pose.x+.087*follow,-1,1),
      y:clamp(pose.y+.056*bow-.082*swing*swing,-1,1),
      shoulderShift:clamp((pose.shoulderShift??0)+.077*shoulders,-.55,.55),
      shoulderTilt:clamp((pose.shoulderTilt??0)+.026*shoulders,-.38,.38)};
  }
}

// Same eye-relative units as the webcam. This reproduces the hanging
// sleeve when there is no right hand to take over from or return to.
const lowered={
  x:1.03,y:3.145,angle:-3.02,style:'back',facing:-.7,size:.31,
  spread:.05,extended:[.6,.79,.84,.74,.64],
  shoulderX:.87,shoulderY:1.18,elbowX:1.18,elbowY:2.68,elbowConfidence:1
};

export class Greeting {
  constructor(){this.reset();}

  reset(){
    this.time=this.progress=this.velocity=this.weight=0;
    this.angle=null;
    this.observed=null;
    this.missing=0;
  }

  sample(hands,active,dt,settings={}){
    if(settings.attention||settings.hands===false){
      this.reset();
      return hands;
    }
    const step=clamp(dt,0,3/32);
    // Match the rig's short tracking grace. A single missing camera
    // frame must not replace a hand near the face with a lowered arm.
    if(hands[1]){
      this.observed=hands[1];
      this.missing=0;
    }else{
      this.missing+=step;
      if(this.missing>=.185&&(!this.progress||this.progress===1))this.observed=null;
    }
    if(!active&&!this.progress)return hands;
    // Give a short tap one visible wave. Reverse an interrupted descent
    // from its current velocity and phase instead of replaying the lift.
    this.time+=step;
    const speed=active||this.time<1.04?1/.48:-1/.53;
    this.velocity=lerp(this.velocity,speed,1-Math.exp(-step*18));
    this.progress=clamp(this.progress+step*this.velocity);
    if(!this.progress){
      this.reset();
      return hands;
    }
    if(this.progress===1){
      this.velocity=0;
      this.angle=null;
    }
    const w=this.weight=ease(this.progress);
    const mix=(a,b)=>lerp(a,b,w);
    const source=this.observed??lowered;
    // The reach slider scales measured hands inside the rig. Compensate
    // only the synthetic part so fingertips stay inside the broadcast crop.
    const gain=70/clamp(settings.reach??70,30,100);
    const from=source.confidence==null?gain:1;
    const coordinate=(key,value)=>mix(source[key]!=null?source[key]*from:value*gain,value*gain);
    // A hanging forearm folds inward on the way up. Give its cuff room
    // to pass the elbow without sending the elbow out in a sudden arc.
    const fold=ease((source.y*from/gain-1.7)/1.3)*4*w*(1-w);
    // Start with the forearm, follow with the wrist, then the fingertips.
    const t=Math.max(0,this.time-.33),phase=t*9.7+.24*Math.sin(3.4*t);
    const motion=ease(t/.24)*(.91+.09*Math.cos(4*t));
    const swing=motion*Math.sin(phase);
    const turn=motion*Math.sin(phase-.56);
    const previous=this.angle??0,delta=source.angle-previous;
    this.angle=previous+Math.atan2(Math.sin(delta),Math.cos(delta));
    const palm={
      x:coordinate('x',1.01+.076*swing)-.38*gain*fold,
      y:coordinate('y',.745+.024*Math.cos(phase*2)*motion+.02*Math.sin(t*3)),
      angle:mix(this.angle,-.06+.41*turn),
      shoulderX:coordinate('shoulderX',.87),shoulderY:coordinate('shoulderY',1.18),
      elbowX:coordinate('elbowX',1.26+.05*motion*Math.sin(phase+.52)),
      elbowY:coordinate('elbowY',2.27+.034*Math.sin(t*3)),
      elbowConfidence:mix(source.elbowConfidence??0,1),
      confidence:1,orientation:mix(source.orientation??1,1),
      style:w<.42?source.style:'palm',
      facing:mix(source.facing,.74),size:mix(source.size??.47,.43),
      spread:mix(source.spread,.73+.045*turn),
      ...(source.curl?{curl:source.curl.map(v=>mix(v,0))}:{}),
      extended:[.83,.96,.99,.96,.91].map((n,i)=>mix(source.extended[i],n)),
      splay:[-.08,-.07,0,.08,.14].map((n,i)=>mix(source.splay?.[i]??0,n*turn))
    };
    return [hands[0]??null,palm];
  }
}
