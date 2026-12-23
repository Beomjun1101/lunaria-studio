import test from 'node:test';
import assert from 'node:assert/strict';
import {measureHand,Arm} from '../studio/hands.js';
import {TrackingFilter} from '../studio/camera.js';
import {rest,Rig,eyes} from '../studio/physics.js';
import {PoseStream,validFrame,interval} from '../studio/clock.js';

const ref={x:.5,y:.3,width:.2};
function measure(style,roll=0,mirror=1,aspect=1){
  const xy=[[0,0],[-.24,-.32],[-.42,-.65],[-.22,-.73],[-.05,-.68]];
  if(style==='thumb')xy.splice(1,4,[-.2,-.4],[-.24,-.81],[-.16,-1.2],[-.12,-1.63]);
  for(let i=0;i<4;i++){
    const x=(i-1)*.218,y=-1+(i-1)**2*.04;
    const open=style==='palm'||style==='together'||i===0&&style==='point'||i<2&&style==='peace';
    const s=style==='together'||style==='point'?0:style==='peace'?(i-.5)*.42:(i-1)*.15;
    if(style==='thumb')xy.push([.51,-.79+i*.19],[.88,-.78+i*.19],[.58,-.75+i*.19],[.27,-.72+i*.19]);
    else if(open)xy.push([x,y],[x+.33*s,y-.33],[x+.67*s,y-.58],[x+s,y-.81]);
    else xy.push([x,y],[x,y-.21],[x,y+.06],[x,y+.38]);
  }
  const c=Math.cos(roll),s=Math.sin(roll);
  return measureHand(xy.map(([x,y])=>({
    x:.5+.12*mirror*(x*c-y*s)/aspect,y:.5+.12*(x*s+y*c),z:0
  })),ref,aspect);
}

test('An isolated index and a thumb resolve to distinct poses after mirroring, roll and aspect correction',()=>{
  for(const aspect of [1,16/9])for(const mirror of [1,-1])for(const angle of [-2.2,0,1.3]){
    for(const style of ['point','fist','thumb','peace','palm','together']){
      const h=measure(style,angle,mirror,aspect);
      assert.equal(h.style,style);
      if(style==='thumb'||style==='point'){
        const d=h.angle+angle*mirror;
        assert.ok(Math.abs(Math.atan2(Math.sin(d),Math.cos(d)))<.21);
      }
      assert.ok(h.splay.every(n=>Number.isFinite(n)&&Math.abs(n)<=1));
    }
  }
});

test('A single false gesture at 8–32 Hz cannot be confirmed by redraws or a pose-only fallback',()=>{
  for(const rate of [8,12,24,32]){
    const filter=new TrackingFilter(),period=1000/rate;
    const push=(i,style,x,poseOnly=false)=>filter.push({...rest,hands:[{...measure(style),x,poseOnly},null]},i*period);
    push(0,'palm',0);
    push(1,'thumb',.21);
    for(let t=period;t<2*period;t+=interval){
      const h=filter.read(t).hands[0];
      assert.equal(h.style,'palm');
      assert.ok(h.x>=.21);
    }
    push(2,'thumb',.35,true);
    assert.equal(filter.read(2*period).hands[0].style,'palm');
    push(3,'palm',.39);
    push(4,'point',.4);
    push(5,'point',.41);
    assert.equal(filter.read(5*period).hands[0].style,'point');
  }
});

test('Partial tracking carries the wrist direction across the finger timeout on the short arc',()=>{
  const f=new TrackingFilter();
  const h={...measure('palm'),angle:2.55};
  f.push({...rest,hands:[h,null]},0);
  let angle=h.angle;
  for(let t=30;t<=300;t+=30){
    f.push({...rest,hands:[{...h,angle:-2.55,poseOnly:true},null]},t);
    const next=f.read(t).hands[0].angle;
    const d=Math.atan2(Math.sin(next-angle),Math.cos(next-angle));
    assert.ok(d>=-1e-6&&d<.27);
    angle=next;
    if(t===150)assert.ok(angle>2.9);
    if(t===270)assert.ok(Math.abs(Math.cos(angle)-Math.cos(-2.55))<.001);
  }
});

test('A stationary palm rejects small wrist noise but follows the next deliberate reach',()=>{
  const f=new TrackingFilter();
  for(let i=0;i<36;i++){
    f.push({...rest,hands:[{...measure('palm'),x:i===0?0:i%2?.007:-.007},null]},i*interval);
    if(i>1)assert.ok(Math.abs(f.read((i+1)*interval-1).hands[0].x)<.004);
  }
  f.push({...rest,hands:[{...measure('palm'),x:.5},null]},36*interval);
  assert.equal(f.read(36*interval).hands[0].x,.5);
});

test('A separate finger motion changes its fingertip without pulling the wrist or distant fingers',()=>{
  const arm=new Arm(-1);
  Object.assign(arm,{style:'palm',wrist:{x:350,y:720},elbow:{x:350,y:1000},bend:.3,spread:1});
  arm.fingers.fill(1);
  const a=arm.landmarks();
  arm.splay[1]=1;
  const b=arm.landmarks();
  assert.deepEqual(a[0],b[0]);
  assert.ok(Math.abs(b[8].x-a[8].x)>7);
  assert.deepEqual(b[20],a[20]);
});

test('Hands framing the chin stay anchored to the eye midpoint through head turns',()=>{
  for(const yaw of [-.65,0,.65]){
    const rig=new Rig();
    const hands=[-1,1].map(s=>({...measure('together',0,-s),x:s*.18,y:.69,confidence:.96}));
    for(let i=0;i<55;i++)rig.step({...rest,yaw,roll:yaw*.7},interval/1000,i/32,{breath:0},hands);
    const a=rig.head(eyes.left,eyes.y),b=rig.head(eyes.right,eyes.y);
    for(const [i,h] of hands.entries()){
      const w=rig.arms[i].wrist;
      assert.ok(Math.hypot(w.x-(a.x+b.x)/2-h.x*354,w.y-(a.y+b.y)/2-h.y*354)<4);
    }
  }
});

test('Finger direction survives overlay interpolation and invalid offsets are rejected',()=>{
  const stream=new PoseStream();
  const frame=(stamp,n)=>({goal:rest,stamp,time:stamp/1000,settings:{hands:true},
    hands:[{...measure('palm'),splay:[n,0,-n,0,n]},null]});
  stream.push(frame(0,-1),100);
  stream.push(frame(2*interval,1),100+2*interval);
  assert.ok(Math.abs(stream.sample(100+2*interval+6).hands[0].splay[0])<.001);
  assert.ok(!validFrame(frame(0,1.01)));
  assert.ok(!validFrame(frame(0,NaN)));
  const bad=frame(0,.5);
  bad.hands[0].orientation=Infinity;
  assert.ok(!validFrame(bad));
});
