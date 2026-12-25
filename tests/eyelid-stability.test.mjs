import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,BlinkGate,ExpressionMixer,rest} from '../studio/physics.js';
import {TrackingFilter} from '../studio/camera.js';
const eyes=(closedL,closedR=closedL)=>({...rest,closedL,closedR});
const dt=1/32;
test('An uncertain capture cannot confirm itself across multiple paints',()=>{
  for(const step of [31.25,125,143,200]){
    const gate=new BlinkGate();
    for(let i=0;i<90;i++){
      const now=i*31.25,stamp=Math.floor(now/step)*step;
      const pose=gate.sample(eyes(Math.round(stamp/step)%2?.56:.04),now,true,stamp);
      assert.ok(pose.closedL<.06&&pose.closedR<.06);
    }
  }
  for(const level of [.24,.46]){
    const gate=new BlinkGate();
    let value;
    for(let i=0;i<40;i++){
      const stamp=Math.floor(i/4)*125;
      value=gate.sample(eyes((stamp/125)%2?.70-level:level),i*31.25,true,stamp).closedL;
      assert.ok(Math.abs(value-level)<.05);
    }
  }
});
test('Confirmed squints, winks and sustained closure survive filtering and opt-out',()=>{
  const gate=new BlinkGate();
  gate.sample(rest,0,true,0);
  let p;
  for(let i=1;i<16;i++)p=gate.sample(eyes(.45),i*31.25,true,Math.ceil(i/4)*125);
  assert.ok(p.closedR>.40&&p.closedR<.5);
  assert.equal(gate.sample(eyes(1,0),500,true,500).closedL,1);
  assert.equal(gate.sample(rest,625,true,625).closedL,0);
  assert.equal(gate.sample(eyes(1,0),750,true,750).closedL,0);
  assert.equal(gate.sample(eyes(1,0),875,true,875).closedL,1);
  assert.equal(gate.sample(eyes(1),1000,true,1000).closedR,1);
  const original=eyes(.48,.55);
  assert.equal(gate.sample(original,1025,false,1025),original);
});
test('Rapid reversals centre both pupils. Steady glances and opt-out restore motion',()=>{
  for(const interval of [1,3,4,5,6]){
    const rig=new Rig();
    let frame=0;
    function step(value,enabled=1){
      rig.step({...rest,gazeX:value,gazeY:value*.75},dt,frame++*dt,{avatar:1,eyeCorrection:enabled});
    }
    for(let i=0;i<64;i++)step(Math.floor(i/interval)%2?-.94:.94);
    assert.ok(Math.abs(rig.pose.gazeX)<.01&&Math.abs(rig.pose.gazeY)<.01);
    for(let i=0;i<24;i++)step(.94);
    assert.ok(rig.pose.gazeX>.56);
    step(-.94);step(.94);
    for(let i=0;i<10;i++)step(-.94,0);
    assert.ok(rig.pose.gazeX<-.9);
  }
});
test('Talking through a smile does not repeatedly squeeze the eyelids',()=>{
  for(const step of [3,4,5]){
    const m=new ExpressionMixer(),levels=[];
    for(let i=0;i<100;i++){
      const p=m.react({...rest,smile:1,jaw:Math.floor(i/step)%2?.42:0},dt);
      if(i>32)levels.push(p.closedL);
    }
    assert.ok(Math.max(...levels)-Math.min(...levels)<.125);
  }
});
test('A single vertical jump at webcam cadence cannot bump the whole portrait',()=>{
  for(const step of [125,145,195]){
    const filter=new TrackingFilter();
    for(let i=0;i<8;i++)filter.push(rest,i*step);
    filter.push({...eyes(1),eyeMeasured:true,y:-.13},8*step);
    const p=filter.read(8*step);
    assert.equal(p.closedL,1);
    assert.ok(Math.abs(p.y)<.01);
    filter.push({...rest,y:-.13},9*step);
    assert.ok(filter.read(9*step).y<-.07);
  }
});
