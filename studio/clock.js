import {handSprites} from './hands.js';

export const FPS=32;
export const interval=1000/FPS;

// Keep the fractional remainder on displays whose refresh rate isn't a
// multiple of 32. Skip stale deadlines instead of running a burst of frames.
export class FrameClock {
  next=null;
  seconds=1/FPS;
  stamp=0;
  due(now){
    if(this.next===null)this.next=now;
    if(now+.02<this.next)return false;
    const skipped=Math.floor((Math.max(0,now-this.next)+.02)/interval);
    this.stamp=this.next+skipped*interval;
    this.next=this.stamp+interval;
    // A 60 Hz display presents 32 fps on uneven vsync boundaries. Step on
    // the scheduled clock so that the rig never alternates 16 and 33 ms.
    this.seconds=Math.min(3,1+skipped)/FPS;
    return true;
  }
}

// Only software canvases reduce their internal pixel count. A skipped
// deadline once in a while (e.g. a 30 Hz OBS source) is not overload.
export class RenderBudget {
  scale=1;
  elapsed=0;
  frames=0;
  stable=0;
  update(dt){
    this.elapsed+=dt;
    this.frames++;
    if(this.elapsed<.75)return false;
    const ratio=this.frames/(this.elapsed*FPS);
    this.elapsed=this.frames=0;
    const old=this.scale;
    if(ratio<.86){
      this.scale=Math.max(.42,old*Math.max(.66,Math.sqrt(ratio)*.96));
      this.stable=0;
    }else if(ratio>=.99){
      if(++this.stable>=12){
        this.scale=Math.min(1,old+.07);
        this.stable=0;
      }
    }else this.stable=0;
    return this.scale!==old;
  }
}

const mix=(a,b,t)=>a+(b-a)*t;
function interpolate(a,b,t){
  const out={...(t<.5?a:b)};
  for(const key of Object.keys(a)){
    if(Number.isFinite(a[key])&&Number.isFinite(b[key]))out[key]=mix(a[key],b[key],t);
  }
  return out;
}
function wrist(a,b,t){
  if(!a||!b)return t<.5?a:b;
  const value=interpolate(a,b,t);
  const delta=b.angle-a.angle;
  value.angle=a.angle+t*Math.atan2(Math.sin(delta),Math.cos(delta));
  value.extended=a.extended.map((s,i)=>mix(s,b.extended[i],t));
  if(a.curl&&b.curl)value.curl=a.curl.map((s,i)=>mix(s,b.curl[i],t));
  if(a.splay&&b.splay)value.splay=a.splay.map((s,i)=>mix(s,b.splay[i],t));
  return value;
}

const number=value=>Number.isFinite(value)&&Math.abs(value)<=1e5;
function validHand(hand){
  if(hand===null)return true;
  const guide=['elbowX','elbowY','shoulderX','shoulderY','elbowConfidence'];
  if(hand?.elbowConfidence!=null&&!guide.every(k=>number(hand[k])))return false;
  return !!hand && handSprites.includes(hand.style) && hand.style!=='sleeve'
    && ['x','y','angle','spread','facing'].every(k=>number(hand[k]))
    && !('worldX' in hand) && !('worldY' in hand)
    && ['size','confidence'].every(k=>hand[k]==null||number(hand[k]))
    && (hand.orientation===undefined||number(hand.orientation)&&hand.orientation>=0&&hand.orientation<=1)
    && (hand.behind===undefined||number(hand.behind)&&hand.behind>=0&&hand.behind<=1)
    && (hand.curl===undefined||Array.isArray(hand.curl)&&hand.curl.length===10&&
      hand.curl.every(n=>number(n)&&n>=0&&n<=1))
    && (hand.splay===undefined||Array.isArray(hand.splay)&&hand.splay.length===5&&
      hand.splay.every(n=>number(n)&&Math.abs(n)<=1))
    && Array.isArray(hand.extended)&&hand.extended.length===5
    && hand.extended.every(n=>number(n)&&n>=0&&n<=1);
}
// Validate before relaying and before interpolation. One corrupt input must
// never feed a NaN into a spring that persists across all following frames.
export function validFrame(frame){
  const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
  return record(frame) && Number.isFinite(frame.time)
    && (frame.stamp===undefined || Number.isFinite(frame.stamp))
    && record(frame.goal) && Object.values(frame.goal).every(number)
    && record(frame.settings) && Object.entries(frame.settings).every(([key,n])=>
      (key==='hands'||key==='wideArms'||key==='attention')?typeof n==='boolean':number(n)&&n>=-100&&n<=100)
    && Array.isArray(frame.hands)&&frame.hands.length<=2&&frame.hands.every(validHand);
}

const lids=['closedL','closedR'];
const closed=value=>value>.91; // Match the contact trigger in LidMotion.
const hold=160,lease=12000; // Mirror the local output service's idle limit.
function ease(value){
  const t=Math.min(1,Math.max(0,value));
  return t*t*(3-2*t);
}
function relax(frame,age){
  if(age<=hold)return frame;
  // Release the targets, never the rig. Its existing wrist/arm solvers
  // lower the hands from the last position. Continue hair and breathing
  // locally without re-running any old expression or changing placement.
  const weight=1-ease((age-hold)/360);
  const goal={};
  for(const [key,value] of Object.entries(frame.goal))goal[key]=weight?value*weight:0;
  return {...frame,goal,hands:[],time:frame.time+(age-hold)/1000};
}

// Move the display clock independently of HTTP deliveries. One frame of
// history handles variable transit times. The camera and OBS processes can
// have unrelated performance.timeOrigin values.
export class PoseStream {
  queue=[];
  contacts={};
  offset=null;
  lastArrival=-Infinity;
  cursor=-Infinity;
  push(frame,arrival){
    if(!validFrame(frame)||!Number.isFinite(arrival))return;
    const stamp=Number.isFinite(frame.stamp)?frame.stamp:arrival;
    const gap=arrival-this.lastArrival;
    if(gap>hold){
      const previous=this.queue.at(-1);
      // EventSource may repeat its cached frame upon reconnect. This is
      // not a new observation and cannot renew an old closed-eye pose.
      if(previous&&gap<lease&&stamp<=previous.stamp)return;
      this.clear();
      if(previous&&gap<lease)this.resume={from:relax(previous.frame,gap),at:arrival};
    }
    const previous=this.queue.at(-1);
    if(previous&&stamp<=previous.stamp)return;
    // Interpolation can split a one-tick closure across two paints, both
    // below the rig's contact threshold. Remember only the rising edge
    // per eye, leaving partial apertures and held expressions continuous.
    for(const key of lids){
      if(closed(frame.goal[key])&&!closed(previous?.frame.goal[key]))this.contacts[key]=stamp;
    }
    const offset=arrival-stamp;
    this.offset=this.offset===null?offset:Math.min(offset,this.offset+.08);
    this.lastArrival=arrival;
    this.queue.push({stamp,frame});
    if(this.queue.length>6)this.queue.shift();
  }
  sample(now){
    const age=now-this.lastArrival;
    if(!this.queue.length||age>=lease)return null;
    this.cursor=Math.max(this.cursor,now-this.offset-interval-6);
    while(this.queue.length>1&&this.queue[1].stamp<=this.cursor)this.queue.shift();
    const [left,right]=this.queue;
    let frame=left.frame;
    if(right&&this.cursor>left.stamp){
      const t=(this.cursor-left.stamp)/(right.stamp-left.stamp);
      const a=left.frame,b=right.frame;
      frame={
        goal:interpolate(a.goal,b.goal,t),
        time:mix(a.time,b.time,t),
        settings:t<.5?a.settings:b.settings,
        hands:[wrist(a.hands[0],b.hands[0],t),wrist(a.hands[1],b.hands[1],t)]
      };
    }
    for(const key of lids){
      const stamp=this.contacts[key];
      if(stamp===undefined||stamp>(right??left).stamp)continue;
      const reached=closed(frame.goal[key]);
      if(!reached&&stamp>this.cursor)continue;
      delete this.contacts[key];
      // A stalled OBS tab must not replay an old blink after it resumes.
      if(!reached&&this.cursor-stamp<=3*interval){
        frame={...frame,goal:{...frame.goal,[key]:1}};
      }
    }
    if(this.resume){
      const {from,at}=this.resume;
      const t=ease((now-at)/160);
      if(t===1)this.resume=null;
      else{
        const goal={};
        for(const [key,value] of Object.entries(frame.goal)){
          // LidMotion already drives the full close/reopen curve, and
          // even a one-frame blink on the returning stream must land.
          goal[key]=lids.includes(key)?value:mix(from.goal[key]??0,value,t);
        }
        frame={...frame,goal,time:mix(from.time+(now-at)/1000,frame.time,t)};
      }
    }
    return relax(frame,age);
  }
  clear(){
    this.queue.length=0;
    this.contacts={};
    this.resume=null;
    this.offset=null;
    this.lastArrival=this.cursor=-Infinity;
  }
}
