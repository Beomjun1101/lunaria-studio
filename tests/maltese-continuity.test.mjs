import test from 'node:test';
import assert from 'node:assert/strict';
import {TrackingFilter,displayYaw} from '../studio/camera.js';
import {Detector} from '../studio/detector.js';
import {HeadContinuity,Rig,rest} from '../studio/physics.js';
import {interval} from '../studio/clock.js';

function maltese(){
  const filter=new TrackingFilter(),neck=new HeadContinuity(),rig=new Rig();
  function render(now){
    const sample=filter.read(now);
    if(sample)sample.yaw=displayYaw(sample.yaw);
    const goal=neck.sample(sample,now-filter.faceReceived,now)??rest;
    rig.step(goal,interval/1000,now/1000,{avatar:1});
    return goal;
  }
  return {filter,rig,render};
}

test('One false turn between sparse camera samples cannot move the Maltese head or suppress a blink',()=>{
  for(const hz of [8,10,12,16,20,32]){
    const {filter,rig,render}=maltese();
    let n=0;
    const spike={...rest,x:.13,y:-.24,roll:.46,pitch:-.51,yaw:.71,
      jaw:.54,closedL:1,closedR:1,eyeMeasured:true};
    for(let t=0;t<1500;t+=interval){
      while(n*1000/hz<=t){
        filter.push(n===hz?spike:rest,n*1000/hz);
        n++;
      }
      const goal=render(t);
      if(t===1000){
        assert.equal(goal.closedL,1);
        assert.equal(goal.closedR,1);
        assert.ok(goal.jaw>.9);
      }
      for(const key of ['x','y','yaw','roll','pitch'])assert.equal(rig.pose[key],0,key+' at '+hz+' Hz');
    }
    // A second *camera* observation is enough to confirm a deliberate turn.
    const turn=n*1000/hz;
    filter.push(spike,turn);
    assert.equal(filter.read(turn).yaw,0);
    filter.push(spike,turn+1000/hz);
    assert.ok(filter.read(turn+1000/hz).yaw>.28);
  }
});

test('A held side pose returns without a reverse step after repeated 156–500 ms gaps',()=>{
  for(const side of [-1,1]){
    const {filter,rig,render}=maltese();
    const lean={...rest,yaw:side*.4};
    let t=0;
    filter.push(rest,t);
    render(t);
    for(const gap of [5,8,10,13,14,15,16]){
      for(let k=0;k<32;k++){
        filter.push(lean,t+=interval);
        render(t);
      }
      const before=side*rig.pose.yaw;
      let prior=0;
      for(let k=1;k<gap;k++)prior=side*render(t+=interval).yaw;
      filter.push(lean,t+=interval);
      const resumed=side*render(t).yaw;
      assert.ok(resumed>=prior-.001,'hold reversed after '+gap*interval+' ms');
      assert.ok(Math.abs(resumed-prior)<.09);
      assert.ok(side*rig.pose.yaw>before-.14);
    }
  }
});

test('Only independent body measurements can confirm a sudden shoulder movement',()=>{
  const {filter,rig,render}=maltese();
  const detector=new Detector();
  const xy=(x,y)=>({x:.5-x*.16,y:.25+y*.16,z:0});
  const points=Array.from({length:478},()=>xy(0,0));
  points[454]=xy(-.5,0);
  points[234]=xy(.5,0);
  function frame(t,shift){
    if(shift!=null){
      const body=Array(33);
      body[11]=xy(shift-1.1,1);
      body[12]=xy(shift+1.1,1);
      detector.feedBody(body,t);
    }
    const {shoulders}=detector.infer({width:720,height:720},t,{face:{faceLandmarks:[points]},hands:{}});
    assert.ok(shoulders);
    filter.push({...rest,shoulders},t);
    return render(t);
  }
  frame(0,0);
  frame(125,.65);
  // A body result is commonly used for multiple face frames.
  for(const t of [156.25,187.5,218.75]){
    assert.equal(frame(t).shoulderShift,0);
    assert.equal(rig.shoulderShift,0);
  }
  frame(250,0);
  assert.equal(rig.shoulderShift,0);
  assert.equal(frame(375,.65).shoulderShift,0);
  assert.equal(frame(500,.64).shoulderShift,.55);
  assert.ok(rig.shoulderShift>10);
});

test('Reacquiring a turned face cannot write the retained pose into the shared resting expression',()=>{
  const filter=new TrackingFilter(),original={...rest};
  filter.push(rest,0);
  for(let n=1;n<=12;n++)filter.push({...rest,yaw:.4},n*interval);
  filter.push({...rest,yaw:.4},12*interval+500);
  assert.deepEqual(rest,original);
  assert.ok(filter.read(12*interval+500).yaw>.68);
});
