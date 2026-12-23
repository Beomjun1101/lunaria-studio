import test from 'node:test';
import assert from 'node:assert/strict';
import {Arm} from '../studio/hands.js';
import {gestureDemo} from './gesture-fixtures.mjs';
import {Detector} from '../studio/detector.js';
import {Rig,rest} from '../studio/physics.js';

const origin={x:552,y:466};
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const wristTarget=p=>({x:origin.x+p.x*354,y:origin.y-77+p.y*354});
const shoulder=side=>({x:552+side*308,y:812});
const sample=(side,x,y,ux,uy)=>({
  ...gestureDemo('both',0)[side>0?1:0],confidence:.95,x:x*side,y,
  shoulderX:1.25*side,shoulderY:1.25,elbowX:(1.25+ux)*side,elbowY:1.25+uy,
  elbowConfidence:1
});
function tick(arm,pose,n=1){
  while(n--){
    arm.step(pose,1/32,{hands:true},origin);
    arm.joints(shoulder(arm.side));
  }
}

test('Camera lifts stay on the sampled path at both 32 Hz and 12 Hz',()=>{
  for(const side of [-1,1])for(const hz of [32,12]){
    const arm=new Arm(side);
    tick(arm,null);
    let error=0;
    for(let i=0;i<25;i++){
      const capture=Math.floor(i*hz/32)/hz;
      const y=2.65-1.9*Math.min(1,capture/.65);
      const pose=sample(side,1.25,y,.1,1.5);
      const target=wristTarget(pose);
      const {wrist,forearm,handAngle}=arm;
      // The rig uses two simulation steps per 32 fps display frame.
      for(let j=0;j<2;j++){
        arm.step(pose,1/64,{hands:true},origin);
        arm.joints(shoulder(side));
      }
      // The wrist starts below the crop. Measure the deviation from
      // each movement segment, including the initial rise into view.
      const dx=target.x-wrist.x,dy=target.y-wrist.y;
      const progress=((arm.wrist.x-wrist.x)*dx+(arm.wrist.y-wrist.y)*dy)/Math.max(.001,dx*dx+dy*dy);
      const t=Math.max(0,Math.min(1,progress));
      assert.ok(distance(arm.wrist,{x:wrist.x+dx*t,y:wrist.y+dy*t})<18);
      assert.ok(distance(arm.wrist,wrist)<185);
      assert.ok(Math.abs(arm.forearm-forearm)<.51);
      assert.ok(Math.abs(arm.handAngle-handAngle)<.55);
      if(i>=9&&i<22)error+=distance(arm.wrist,target);
    }
    assert.ok(error/13<22);
  }
});

test('A newly visible raised hand reaches its mark without a demo arc',()=>{
  for(const side of [-1,1]){
    const arm=new Arm(side);
    tick(arm,null);
    const pose=sample(side,1.25,.75,.1,1.5);
    const target=wristTarget(pose);
    for(let i=0;i<10;i++){
      const {wrist,elbow,forearm}=arm;
      for(let j=0;j<2;j++){
        arm.step(pose,1/64,{hands:true},origin);
        arm.joints(shoulder(side));
      }
      assert.ok((arm.wrist.x-target.x)*side<55);
      assert.ok(distance(arm.wrist,wrist)<185);
      assert.ok(distance(arm.elbow,elbow)<165);
      assert.ok(Math.abs(arm.forearm-forearm)<.51);
    }
    assert.ok(distance(arm.wrist,target)<15);
  }
});

test('Lost tracking and attention both lower the hands, then rejoin the live wrist path',()=>{
  const rig=new Rig();
  const raised=[-1,1].map(side=>sample(side,1.25,.75,.1,1.5));
  for(let i=0;i<168;i++){
    const attention=i>=100&&i<136;
    const visible=i<32||i>=67;
    const before=rig.arms.map(a=>a.wrist);
    rig.step(rest,1/32,i/32,{hands:true,attention},visible?raised:[]);
    for(const [s,arm] of rig.arms.entries()){
      if(before[s])assert.ok(distance(before[s],arm.wrist)<185);
      if(i===66||i===135){
        assert.ok(arm.wrist.y>1480);
        assert.ok(arm.landmarks().every(p=>p.y>1440));
        const spread=(arm.elbow.x-arm.shoulder.x)*arm.side;
        assert.ok(attention?spread<26:spread>60);
      }
      if([31,35,99,167].includes(i))assert.ok(distance(arm.wrist,wristTarget(raised[s]))<14);
    }
  }
});

test('Rotating a tracked elbow moves the sleeve without moving a stationary wrist',()=>{
  for(const side of [-1,1]){
    const arm=new Arm(side);
    const low=sample(side,1.3,1.05,.25,1.22), high=sample(side,1.3,1.05,1.4,.1);
    tick(arm,low,42);
    const elbow=arm.elbow;
    assert.ok(distance(arm.wrist,wristTarget(low))<.1);
    for(let i=0;i<42;i++){
      tick(arm,high);
      assert.ok(distance(arm.shoulder,shoulder(side))<.001);
      assert.ok(distance(arm.wrist,wristTarget(high))<1);
    }
    assert.ok((arm.elbow.x-elbow.x)*side>200);
    assert.ok(arm.elbow.y<elbow.y-200);
    const measured=arm.elbow;
    // The shoulder anchor belongs to the blouse. An equal translation of
    // both camera landmarks preserves the observed upper-arm vector.
    tick(arm,{...high,shoulderX:high.shoulderX+.18,elbowX:high.elbowX+.18,
      shoulderY:high.shoulderY-.2,elbowY:high.elbowY-.2},10);
    assert.ok(distance(arm.elbow,measured)<.01);
  }
});

test('Short elbow dropouts hold the sleeve, prolonged loss falls back to the wrist',()=>{
  const arm=new Arm(1),fallback=new Arm(1);
  const pose=sample(1,1.3,1.05,1.4,.1);
  const missing={...pose,elbowX:NaN,elbowConfidence:0};
  tick(arm,pose,45);
  tick(fallback,missing,45);
  const tracked=arm.elbow;
  tick(arm,missing,4);
  assert.ok(distance(arm.elbow,tracked)<.01);
  assert.ok(distance(arm.elbow,fallback.elbow)>200);
  for(let i=0;i<42;i++){
    const before=arm.elbow;
    tick(arm,{...pose,shoulderY:undefined});
    assert.ok(distance(arm.elbow,before)<100);
    assert.ok(distance(arm.wrist,wristTarget(pose))<1);
  }
  assert.ok(distance(arm.elbow,fallback.elbow)<.2);
  tick(arm,{...pose,poseOnly:true},40);
  assert.ok(distance(arm.elbow,tracked)<.1);
});

test('Body landmarks drive both sleeves even without face and finger detections',()=>{
  const body=Array(33);
  body[2]={x:.47,y:.28};body[5]={x:.53,y:.28};
  body[11]={x:.67,y:.48};body[12]={x:.33,y:.48};
  body[15]={x:.69,y:.45};body[16]={x:.31,y:.45};
  const empty={detectForVideo:()=>({})};
  const detector=new Detector(empty,empty,{detectForVideo:()=>({landmarks:[body]})});
  const rig=new Rig();
  let before;
  for(let i=0;i<96;i++){
    body[13]=i<48?{x:.69,y:.76}:{x:.91,y:.49};
    body[14]=i<48?{x:.31,y:.76}:{x:.09,y:.49};
    const {hands}=detector.infer({width:1024,height:1024},i*31.25);
    assert.ok(hands.every(hand=>hand?.poseOnly));
    rig.step(rest,1/32,i/32,{hands:true,breath:0},hands);
    if(i===47)before=rig.arms.map(({elbow,wrist})=>({elbow,wrist}));
  }
  rig.arms.forEach(({elbow,wrist,side},i)=>{
    assert.ok((elbow.x-before[i].elbow.x)*side>250);
    assert.ok(elbow.y<before[i].elbow.y-250);
    assert.ok(distance(wrist,before[i].wrist)<.1);
  });
});

test('Inconsistent elbow directions cannot pull reachable wrists away from their targets',()=>{
  const cases=[
    [1.75,-.8,0,1.7],[.2,.65,.1,1.2],[1.34,1.26,.69,.1],
    [1.2,.3,0,1.8],[.1,1.5,-.6,.22],[1.4,0,0,1.7],
    [2.45,2.45,-1.55,-.5],[.9,1.17,.4,1.21]
  ];
  for(const side of [-1,1]){
    const arm=new Arm(side);
    tick(arm,null);
    for(const elbowConfidence of [1,.7,.55,.45,0])for(const row of cases){
      const pose={...sample(side,...row),elbowConfidence};
      for(let i=0;i<48;i++){
        const {wrist,elbow}=arm;
        tick(arm,pose);
        const upper=distance(arm.shoulder,arm.elbow);
        assert.ok(upper>=169.99&&upper<=410.01);
        assert.ok(distance(arm.wrist,arm.elbow)>=109.99);
        assert.ok(distance(arm.wrist,wrist)<185);
        assert.ok(distance(arm.elbow,elbow)<165);
      }
      assert.ok(distance(arm.wrist,wristTarget(pose))<.2);
    }
  }
});
