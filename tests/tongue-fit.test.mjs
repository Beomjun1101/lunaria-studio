import test from 'node:test';
import assert from 'node:assert/strict';
import {TongueTracker} from '../studio/camera.js';
import {rest} from '../studio/physics.js';
import {vtsPose} from '../studio/vts-face.js';
import {nodeStatus} from '../studio/node-view.js';

test('Personal tongue fit compares closed and open lips before accepting a shallow extension',()=>{
  const tracker=new TongueTracker();
  let time=0;
  const hold=(jaw,score,n=18)=>{
    for(let i=0;i<n;i++)tracker.sample({...rest,jaw},score,time+=32);
    return tracker.value;
  };
  assert.equal(hold(.26,.45),0);
  tracker.begin();
  hold(0,0);
  assert.equal(tracker.state.step,2);
  hold(.28,.09);
  assert.equal(tracker.state.step,3);
  hold(.26,.21);
  assert.equal(tracker.state.step,3);
  hold(.22,.45);
  assert.equal(tracker.state.fitted,true);
  assert.equal(tracker.state.step,0);
  assert.ok(hold(.22,.45)>.9);
  assert.equal(tracker.sample({...rest,mouthCovered:true},.95,time+=32),0);
  assert.equal(hold(.6,.09),0);
  const before=tracker.on;
  tracker.begin();
  hold(0,0);
  tracker.cancel();
  assert.equal(tracker.on,before);
});

test('A bad vowel in manual setup stays at the vowel and never replaces a good fit',()=>{
  const tracker=new TongueTracker();
  let now=0;
  const hold=(jaw,score)=>{
    for(let n=0;n<12;n++)tracker.sample({...rest,jaw},score,now+=92);
  };
  tracker.begin();
  hold(.02,0);hold(.36,.13);hold(.22,.56);
  assert.ok(tracker.fitted);
  const saved=tracker.on;
  tracker.begin();
  hold(.02,0);hold(.38,.94);
  assert.equal(tracker.step,2);
  assert.equal(tracker.progress,0);
  hold(.32,.07);
  assert.equal(tracker.step,3);
  tracker.cancel();
  assert.equal(tracker.on,saved);
});

test('A single capture, duplicate timestamps and a dropped camera cannot arm a tongue',()=>{
  const tracker=new TongueTracker();
  for(const time of [0,0,0,500,500])assert.equal(tracker.sample(rest,.9,time),0);
  for(let i=1;i<9;i++)tracker.sample(rest,.9,500+32*i);
  assert.ok(tracker.value>.95);
  assert.equal(tracker.sample(null,undefined,800),0);
  tracker.begin();
  for(const time of [850,880,913,947,1700])tracker.sample(rest,0,time);
  assert.equal(tracker.state.step,1);
  assert.equal(tracker.state.progress,0);
});

test('Sparse explicit tracking values and diagnostic status stay independent of ordinary speech',()=>{
  assert.deepEqual(vtsPose({TongueOut:1.2,CheekPuff:.7}),{tongue:1,puff:.7});
  assert.deepEqual(vtsPose({MouthOpen:.85}),{jaw:.85});
  const p={x:.5,y:.5},nodes={face:p,eyes:[p,p],features:{mouth:p},detail:{jaw:.2,tongue:.9}};
  assert.equal(nodeStatus(nodes).mouth,'메롱');
  nodes.detail={jaw:.02,puff:.8};
  assert.equal(nodeStatus(nodes).mouth,'볼 빵빵');
  delete nodes.features.mouth;
  assert.equal(nodeStatus(nodes).mouth,'미인식');
});
