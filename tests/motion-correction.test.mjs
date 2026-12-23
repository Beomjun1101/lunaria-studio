import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,BlinkGate,HeadContinuity,rest} from '../studio/physics.js';
import {TrackingFilter} from '../studio/camera.js';

const eyes=value=>({...rest,closedL:value,closedR:value});

test('Only the second brief blink is suppressed, with an immediate opt-out',()=>{
  const gate=new BlinkGate();
  for(const [time,value,want] of [[0,0,0],[31,1,1],[85,1,1],[130,0,0],
    [220,.42,0],[242,1,0],[285,1,0],[345,0,0],[460,1,1],[500,0,0]]){
    const p=gate.sample(eyes(value),time);
    assert.deepEqual([p.closedL,p.closedR],[want,want]);
  }
  assert.equal(gate.sample(eyes(1),590,false).closedL,1);
  assert.equal(gate.sample(eyes(1),620,true).closedR,1);
});

test('A wink and an intentional sustained closure remain available after a blink',()=>{
  for(const wink of [true,false]){
    const gate=new BlinkGate();
    gate.sample(eyes(1),0);
    gate.sample(eyes(0),100);
    if(wink)assert.equal(gate.sample({...rest,closedL:1},200).closedL,1);
    else{
      assert.equal(gate.sample(eyes(1),200).closedL,0);
      assert.equal(gate.sample(eyes(1),410).closedL,1);
    }
  }
});

test('Face dropout preserves the neck only and a slow detector cannot freeze the rig',()=>{
  const hold=new HeadContinuity();
  hold.sample({...rest,yaw:.69,x:.32,closedL:1,jaw:.61,shoulderShift:.2},0,100);
  const p=hold.sample({...rest,hands:[null,{x:.6}]},262,362);
  assert.equal(p.yaw,.69);
  assert.equal(p.shoulderShift,.2);
  assert.equal(p.closedL,0);
  assert.equal(p.jaw,0);
  assert.equal(p.hands[1].x,.6);
  const next={...rest,yaw:-.45,jaw:.8};
  for(const ms of [0,31,62,93,124,155]){
    const p=hold.sample(next,ms%31,400+ms);
    if(!ms)assert.equal(p.yaw,.69);
    if(ms===62)assert.ok(p.yaw>.1&&p.yaw<.6);
    if(ms===155)assert.ok(Math.abs(p.yaw+.45)<1e-6);
    assert.equal(p.jaw,.8);
  }
  assert.equal(hold.sample(null,900,1455).yaw,0);
  assert.equal(hold.sample(null,Infinity,1486),null);
  hold.sample(rest,0,1500);
  hold.sample(rest,200,1700);
  assert.ok(hold.sample(next,165,1900).yaw<0);
});

test('A bad coordinate sample cannot fling the head or block a simultaneous blink and syllable',()=>{
  const filter=new TrackingFilter();
  for(let n=0;n<8;n++)filter.push(rest,n*32);
  const spike={...eyes(1),eyeMeasured:true,x:.32,y:-.34,yaw:.71,pitch:-.5,roll:.5,jaw:.49};
  filter.push(spike,256);
  for(const t of [256,276,287]){
    const pose=filter.read(t);
    for(const key of ['yaw','x','y','pitch','roll'])assert.equal(pose[key],0);
    assert.equal(pose.closedL,1);
    assert.ok(pose.jaw>.9);
  }
  filter.push(rest,288);
  assert.equal(filter.read(310).yaw,0);
  for(let n=10;n<=14;n++)filter.push(spike,n*32);
  assert.ok(filter.read(448).yaw>.95);
});

test('A face reappearing in place after a missed batch does not reverse a steady lean',()=>{
  const filter=new TrackingFilter();
  filter.push(rest,0);
  const lean={...rest,x:.17,yaw:.27};
  for(let n=1;n<=12;n++)filter.push(lean,n*32,n*32+50);
  const still=filter.read(434);
  filter.push(null,524,565);
  filter.push(lean,670,720);
  assert.ok(Math.abs(still.x-filter.read(720).x)<.01);
  assert.ok(Math.abs(still.yaw-filter.read(720).yaw)<.01);
});

test('Correction stabilizes a resting gaze, preserves fixation on closure and can be disabled',()=>{
  const rig=new Rig();
  for(let n=0;n<24;n++)rig.step({...rest,gazeX:n%2?.05:-.05},1/32,n/32,{avatar:1});
  assert.equal(rig.pose.gazeX,0);
  for(let n=24;n<40;n++)rig.step({...rest,gazeX:1},1/32,n/32,{avatar:1});
  const fixed=rig.pose.gazeX;
  assert.ok(fixed>.57&&fixed<=.68);
  rig.step({...eyes(1),gazeX:-1},1/32,40/32,{avatar:1});
  assert.equal(rig.pose.gazeX,fixed);
  for(let n=41;n<60;n++)rig.step({...rest,gazeX:-1},1/32,n/32,{avatar:1,eyeCorrection:0});
  assert.ok(rig.pose.gazeX<-.9);
});
