import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,rest} from '../studio/physics.js';
import {gestureDemo} from './gesture-fixtures.mjs';
import {HandTracker} from '../studio/hand-tracker.js';
import {FrameClock} from '../studio/clock.js';
const settings={turn:70,breath:60,damping:48,sway:60,elastic:58,hands:true};
test('32 fps schedule on 60, 90, 120 and 144 Hz displays',()=>{
  for(const hz of [60,90,120,144]){
    let frames=0;
    const clock=new FrameClock();
    for(let i=0;i<hz*30;i++)if(clock.due(i*1000/hz))frames++;
    assert.equal(frames,960);
  }
});
test('Keep identity through a crossing and reverse detection order',()=>{
  const tr=new HandTracker();
  for (let i=0;i<33;i++){
    const pair=[-1,1].map(side=>({side,confidence:.95,x:side*(1-i/16),y:0,angle:0}));
    if(i%2)pair.reverse();
    const match=tr.match(pair,i*31.25);
    assert.deepEqual(match.map(h=>h.side),[-1,1]);
  }
});
test('12 gestures, overlapping limbs, body inertia and return to rest',()=>{
  const rig=new Rig();
  let n=0,peak=0;
  const sample=(style,count=112)=>{
    for(let i=0;i<count;i++){
      const t=n++/32;
      const p={...rest,x:Math.sin(t*5),roll:Math.sin(t*3)*.85,yaw:Math.cos(t*4)};
      const hands=gestureDemo(style,t);
      const previous=rig.nearest;
      rig.step(p,1/32,t,settings,hands);
      peak=Math.max(peak,Math.abs(rig.bodice[0].dx));
      const [a,b]=rig.arms;
      if(a.raise>.1&&b.raise>.1&&a.wrist.x+600>b.wrist.x)assert.equal(previous,rig.nearest);
      for(const arm of rig.arms){
        const check=(key,cols,rows,point)=>{
          for(const u of [0,.5,1])for(const v of [0,.75,1]){
            const {x,y}=point(u,v);
            assert.ok(Number.isFinite(x)&&Number.isFinite(y));
          }
        };
        arm.draw(check);
        arm.drawUpper(check);
      }
      if(i>55&&style==='cross')assert.ok(a.wrist.x>b.wrist.x);
      if(i>55&&style==='pat')assert.ok(b.wrist.y<170);
      if(i>55&&style==='flower')assert.ok(Math.abs(b.wrist.x-a.wrist.x)<120);
    }
  };
  for(const style of ['palm','peace','thumb','together','fist','point','both','pat','flower','cross','heart','stretch',''])sample(style);
  assert.ok(peak>4);
  assert.ok(rig.arms.every(a=>a.raise<.001&&a.wrist.y>1460&&a.wrist.y<1540));
  assert.ok(rig.arms.every(a=>a.landmarks().every(p=>p.y>1440)));
});
