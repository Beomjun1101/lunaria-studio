import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector} from '../studio/detector.js';

// Count model calls on capture timestamps. Render ticks are not camera frames.
const frame={width:640,height:640};
function mock({local,loaded}){
  const p=[];
  for(const [i,x,y] of [[234,.34,.4],[454,.66,.4],[362,.535,.4],[263,.595,.4],
    [33,.405,.4],[133,.465,.4],[13,.5,.5],[14,.5,.5]])p[i]={x,y,z:0};
  const calls={faces:[],palms:[],body:[]};
  const pose=Array(33);
  let hands=[];
  const detector=new Detector(
    {detectForVideo(_,time){calls.faces.push(time);return {faceLandmarks:[p]};}},
    {detectForVideo(_,time){calls.palms.push(time);return {landmarks:hands};}},
    local?{detectForVideo(_,time){calls.body.push(time);return {landmarks:[pose]};}}:null
  );
  detector.loaded=loaded;
  function cover(x,y){
    const hand=Array.from({length:21},(_,i)=>({x:x+(i%4)*.004,y:y+.005,z:0}));
    hand[0]={x,y:y+.065,z:0};
    hand[9]={x,y:y-.065,z:0};
    hands=[hand];
    pose[15]=hand[0];
  }
  return {detector,pose,cover,calls};
}

test('Slow capture under load staggers idle palm/body probes and keeps every face frame',()=>{
  for(const fps of [5,6,8,9])for(const loaded of [true,undefined]){
    const {detector,calls,cover}=mock({local:true,loaded});
    for(let i=0;i<28;i++)detector.infer(frame,i*1000/fps);
    assert.equal(calls.faces.length,28);
    assert.equal(calls.palms.length,16);
    assert.equal(calls.body.length,16);
    for(const t of calls.faces.slice(4))
      assert.notEqual(calls.body.includes(t),calls.palms.includes(t));
    cover(.5,.5);
    for(let i=28;i<36;i++)assert.equal(detector.infer(frame,i*1000/fps).mouthCovered,true);
    assert.equal(calls.faces.length,36);
    assert.equal(calls.palms.length,24);
    assert.equal(calls.body.length,24);
  }
});

test('A same-frame wrist result resumes hand detection before measuring lids or mouth',()=>{
  for(const target of ['eyeCovered','mouthCovered']){
    const {detector,pose,cover,calls}=mock({local:false,loaded:true});
    for(let i=0;i<4;i++)detector.infer(frame,i*125);
    const scan=detector.scan(frame,500);
    assert.equal(calls.palms.length,4);
    if(target==='eyeCovered')cover(.565,.4);
    else cover(.5,.5);
    detector.feedBody(pose,500);
    const result=detector.infer(frame,500,scan);
    assert.equal(result[target],true);
    assert.equal(calls.palms.at(-1),500);
    for(let t=625;t<1400;t+=125)assert.equal(detector.infer(frame,t)[target],true);
    assert.equal(calls.palms.length,12);
  }
});

test('Idle throttling stays off after a long gap or on a slow camera without processing pressure',()=>{
  for(const [loaded,step] of [[false,125],[true,260]]){
    const {detector,calls}=mock({local:true,loaded});
    for(let i=0;i<15;i++)detector.infer(frame,i*step);
    assert.deepEqual(calls.body,calls.faces);
    assert.deepEqual(calls.palms,calls.faces);
  }
});

test('Sustained overload at 2–3 Hz still staggers idle scans and immediately restores active hands',()=>{
  for(const gap of [300,360,440]){
    const {detector,calls,cover}=mock({local:true,loaded:true});
    detector.overloaded=true;
    for(let n=0;n<20;n++)detector.infer(frame,n*gap);
    assert.equal(calls.faces.length,20);
    assert.equal(calls.palms.length,12);
    assert.equal(calls.body.length,12);
    for(const time of calls.faces.slice(4))
      assert.notEqual(calls.palms.includes(time),calls.body.includes(time));
    cover(.565,.4);
    for(let n=20;n<26;n++)assert.ok(detector.infer(frame,n*gap).eyeCovered);
    assert.equal(calls.palms.length,18);
    assert.equal(calls.body.length,18);
  }
  const {detector,calls}=mock({local:true,loaded:true});
  detector.overloaded=true;
  for(const t of [0,300,600,900,1500])detector.infer(frame,t);
  assert.deepEqual(calls.palms,calls.faces);
  assert.deepEqual(calls.body,calls.faces);
});
