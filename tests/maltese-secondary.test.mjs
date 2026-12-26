import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,rest} from '../studio/physics.js';
import {drawMaltese} from '../studio/maltese.js';
import {puppyEye} from '../studio/puppy-face.js';
import {gestureDemo} from './gesture-fixtures.mjs';

const settings={avatar:1,turn:100,breath:0};
const dt=1/32;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

test('A partial blink leads with the upper lid without a discontinuity at contact',()=>{
  const curves=[];
  const ctx=new Proxy({globalAlpha:1,bezierCurveTo(...points){curves.push(points);}},
    {get:(target,name)=>target[name]??(()=>{})});
  let previous=Infinity;
  const positions=[];
  for(let n=0;n<=64;n++){
    curves.length=0;
    puppyEye(ctx,{},{...rest,closedL:n/64,closedR:n/64},0,'mask');
    if(n===64){assert.equal(curves.length,0);break;}
    const [top,bottom]=curves;
    const height=bottom[3]-top[1];
    assert.ok(height>0&&height<previous);
    if(n)assert.ok(previous-height<1.6);
    previous=height;
    positions.push(top[1]);
  }
  assert.ok(positions[32]>positions[0]+34);
  assert.ok(previous<1.6);
});

test('Opposing turns and shoulder shifts bound the neck without speech moving the choker',()=>{
  const a=new Rig(),b=new Rig();
  let longest=0;
  for(let n=0;n<256;n++){
    const x=Math.sin(n*.086);
    const pose={...rest,x,y:-1,pitch:-1,yaw:x,roll:-x,shoulderShift:-.55*x};
    a.step(pose,dt,n*dt,settings);
    b.step({...pose,jaw:(n%4)/3},dt,n*dt,settings);
    const span=distance(a.frame(552,737),a.crown(...a.profile.face.chin,false));
    longest=Math.max(longest,span);
    assert.ok(span<207.01);
    assert.deepEqual(a.frame(552,647),b.frame(552,647));
    assert.deepEqual(a.origin,b.origin);
  }
  assert.ok(longest>205);
});

test('A cheek moves the lower side lock, a wink lifts the corresponding ear',()=>{
  const r=new Rig();
  const lock=()=>{
    let tip,part;
    drawMaltese((key,w,h,p)=>{
      if(key==='fringe'){tip=p(.84,.82);part=p(.5,.12);}
    },r,r.head.bind(r),true);
    return {tip,part};
  };
  r.step(rest,dt,0,settings);
  const relaxed=lock();
  r.pose.puff=1;
  const full=lock();
  assert.deepEqual(relaxed.part,full.part);
  assert.ok(full.tip.x>relaxed.tip.x+5);
  for(let i=0;i<16;i++)r.step({...rest,closedL:1},dt,i*dt,settings);
  assert.ok(r.ears[0]-r.ears[1]>.08);
});

test('A raised sleeve pulls its own shoulder, and a single depth spike cannot hide a cheek contact',()=>{
  const rig=new Rig(),still=new Rig();
  const hand={...gestureDemo('flower',0)[1],confidence:.98};
  let n=0;
  const step=(behind,count)=>{
    for(let i=0;i<count;i++){
      rig.step(rest,dt,n*dt,settings,[null,{...hand,behind}]);
      still.step(rest,dt,n*dt,settings);
      n++;
    }
    return rig.arms[1].behind;
  };
  step(0,48);
  assert.deepEqual(rig.arms[0].shoulder,still.arms[0].shoulder);
  assert.ok(rig.arms[1].shoulder.y<still.arms[1].shoulder.y-8);
  assert.equal(step(1,1),0);
  assert.equal(step(0,3),0);
  assert.ok(step(1,16)>.95);
  assert.ok(step(undefined,4)>.95);
  assert.ok(step(undefined,16)<.02);
});

test('Finger curl follows the knuckle without moving a neighbour or stretching a turned cuff',()=>{
  const rig=new Rig();
  const hand={...gestureDemo('palm',.3)[1],confidence:.98,curl:Array(10).fill(0)};
  const tick=n=>rig.step(rest,dt,n*dt,settings,[null,hand]);
  for(let i=0;i<32;i++)tick(i);
  const arm=rig.arms[1];
  hand.curl[2]=hand.curl[3]=1;
  tick(32);
  assert.ok(arm.curl[2]>arm.curl[3]&&arm.curl[3]>0);
  assert.equal(arm.curl[4],0);
  for(let i=33;i<102;i++){
    hand.angle=Math.sin(.1*i);
    hand.y=.4+1.1*Math.cos(.11*i);
    tick(i);
    arm.draw((key,w,h,point)=>{
      if(key!=='sleeve')return;
      assert.ok(distance(arm.wrist,point(.5,0))<20);
      for(const u of [.27,.5,.73]){
        let previous=-Infinity;
        for(let j=0;j<=h;j++){
          const p=point(u,j/h);
          const along=(p.x-arm.wrist.x)*(arm.elbow.x-arm.wrist.x)
            +(p.y-arm.wrist.y)*(arm.elbow.y-arm.wrist.y);
          assert.ok(along>previous);
          previous=along;
        }
      }
    });
  }
});

test('Facial cues lead the smile and an intentional glance suppresses the idle refocus',()=>{
  const rig=new Rig(),input={...rest,smile:1,browL:1};
  const tick=n=>rig.step(input,dt,n*dt,{avatar:1,eyeCorrection:0});
  tick(0);
  assert.ok(rig.pose.browL>rig.pose.smile);
  for(let i=1;i<=20;i++)tick(i);
  assert.ok(Math.abs(rig.idleGaze)>.02);
  input.gazeX=.5;
  for(let i=21;i<=35;i++)tick(i);
  assert.equal(Math.abs(rig.idleGaze),0);
});
