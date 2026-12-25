import test from 'node:test';
import assert from 'node:assert/strict';
import {TrackingFilter} from '../studio/camera.js';
import {rest} from '../studio/physics.js';

const shoulders=(sampleTime,height=1,roll=0,shift=0)=>({sampleTime,height,roll,shift});
const push=(filter,t,s)=>filter.push({...rest,shoulders:s},t,t+185);

test('An idle body scan every third face holds the same shrug between detections',()=>{
  const filter=new TrackingFilter();
  push(filter,0,shoulders(0));
  let body;
  for(let t=125;t<=3000;t+=125){
    if(t%375===0)body=shoulders(t,.82,.08,.10);
    push(filter,t,body);
    if(!body)continue;
    for(let elapsed=0;elapsed<125;elapsed+=31.25){
      const pose=filter.read(t+185+elapsed);
      assert.ok(Math.abs(pose.shoulderLift+.18)<1e-6);
      assert.equal(pose.shoulderTilt,.08);
      assert.equal(pose.shoulderShift,.10);
    }
  }
  // A stalled body worker cannot refresh the hold using a cached result.
  for(let t=3125;t<=4000;t+=125)push(filter,t,body);
  const relaxed=filter.read(4185);
  assert.ok(!relaxed.shoulderLift&&!relaxed.shoulderTilt&&!relaxed.shoulderShift);
});

test('A sparse body outlier needs a second independent scan even with a live face',()=>{
  const filter=new TrackingFilter();
  push(filter,0,shoulders(0));
  const jump=shoulders(375,.61,.24,.44);
  push(filter,375,jump);
  push(filter,500,jump);
  assert.equal(filter.read(685).shoulderLift,0);
  push(filter,750,shoulders(750));
  assert.equal(filter.read(935).shoulderLift,0);
  push(filter,1125,shoulders(1125,.68,.18,.33));
  assert.equal(filter.read(1310).shoulderTilt,0);
  push(filter,1500,shoulders(1500,.69,.19,.32));
  assert.equal(filter.read(1685).shoulderTilt,.19);
});

test('Small alternating landmark errors stay below the raw shoulder range',()=>{
  const filter=new TrackingFilter();
  push(filter,0,shoulders(0));
  for(let i=1;i<=16;i++){
    const t=i*140,d=i%2?1:-1;
    push(filter,t,shoulders(t,1+.028*d,.014*d));
    const pose=filter.read(t+185);
    assert.ok(Math.abs(pose.shoulderTilt)<.007);
    assert.ok(Math.abs(pose.shoulderLift)<.014);
  }
});
