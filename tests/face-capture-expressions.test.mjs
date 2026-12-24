import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector} from '../studio/detector.js';
import {TrackingFilter} from '../studio/camera.js';
import {rest} from '../studio/physics.js';

// Synthetic detector coordinates. No camera, microphone or image data.
function capture(detector,time,{aspect=16/9,yaw=0,lids=[.3,.3],gap=0,scores={},covered=false}={}){
  const p=[];
  const point=(x,y)=>({x:.5+x*.3*Math.cos(yaw),y:.4+y*.3*aspect,z:-x*.3*Math.sin(yaw)});
  p[234]=point(-.5,0);
  p[454]=point(.5,0);
  for(const [n,[a,b,top,bottom]] of [
    [362,263,[385,386,387],[380,374,373]],[33,133,[160,159,158],[144,145,153]]
  ].entries()){
    const x=n?-.2:.2;
    p[a]=point(x-.1,0);
    p[b]=point(x+.1,0);
    for(let i=0;i<3;i++){
      p[top[i]]=point(x+(i-1)*.035,-lids[n]*.1);
      p[bottom[i]]=point(x+(i-1)*.035,lids[n]*.1);
    }
  }
  p[61]=point(-.17,.35);
  p[291]=point(.17,.35);
  for(const [a,b,x] of [[82,87,-.055],[13,14,0],[312,317,.055]]){
    p[a]=point(x,.35-.5*gap);
    p[b]=point(x,.35+.5*gap);
  }
  const categories=Object.entries(scores).map(([categoryName,score])=>({categoryName,score}));
  const face={faceLandmarks:[p],faceBlendshapes:[{categories}]};
  const hand=Array.from({length:21},(_,i)=>point((i%4)*.012,i===0?.5:i===9?.2:.26));
  return detector.infer({width:720*aspect,height:720},time,{face,hands:{landmarks:covered?[hand]:[]}});
}

test('During a turn a partial wink with cross-talk keeps the visible gaze and open eye independent',()=>{
  for(const yaw of [-.83,.83])for(const aspect of [16/9,9/16])for(const left of [true,false]){
    const d=new Detector(),filter=new TrackingFilter();
    filter.push(capture(d,0,{aspect}),0);
    const raw=capture(d,40,{aspect,yaw,lids:left?[.19,.25]:[.25,.19],scores:{
      eyeBlinkLeft:left?.86:.55,eyeBlinkRight:left?.55:.86,
      eyeLookOutLeft:left?.94:0,eyeLookInRight:left?0:.94,
      eyeLookInLeft:left?0:.09,eyeLookOutRight:left?.09:0,
      eyeLookUpLeft:left?.75:0,eyeLookUpRight:left?0:.75,
      eyeWideLeft:left?.86:0,eyeWideRight:left?0:.86
    }});
    assert.equal(raw[left?'closedL':'closedR'],1);
    assert.ok(raw[left?'closedR':'closedL']<.15);
    assert.ok(Math.abs(raw.gazeX-.18)<1e-6);
    assert.equal(raw.gazeY,0);
    assert.equal(raw.wide,0);
    filter.push(raw,40);
    const pose=filter.read(55);
    assert.equal(pose[left?'closedL':'closedR'],1);
    assert.ok(pose[left?'closedR':'closedL']<.15);
  }
});

test('A puff needs more than one camera sample and lasts through a deliberate wink at different frame rates',()=>{
  for(const fps of [8,16,32,60]){
    const d=new Detector(),filter=new TrackingFilter();
    const frame=(n,cheekPuff,options={})=>{
      const t=1000*n/fps;
      const raw=capture(d,t,{scores:{cheekPuff},...options});
      filter.push(raw,t);
      const live=filter.read(t);
      assert.equal(live.tongue,0);
      assert.equal(live.puff,raw.puff);
      return live;
    };
    for(let i=0;i<fps;i++)assert.equal(frame(i,i%2?.09:.11).puff,0);
    assert.equal(frame(fps,.96).puff,0);
    assert.equal(frame(fps+1,.10).puff,0);
    assert.equal(frame(fps+2,.85).puff,0);
    const rising=frame(fps+3,.85);
    assert.ok(rising.puff>0&&rising.puff<1);
    for(let i=fps+4;i<=fps*3;i++){
      const live=frame(i,.85,{lids:[.02,.3]});
      assert.equal(live.closedL,1);
      assert.equal(live.closedR,0);
      if(i>=fps*2)assert.ok(live.puff>.95&&live.puff<=1);
    }
    for(let i=fps*3+1;i<=fps*4;i++){
      const live=frame(i,.10);
      if(i===fps*4)assert.equal(live.puff,0);
    }
  }
});

test('Speech, a pucker and a smile cannot stand in for cheek or tongue evidence',()=>{
  const d=new Detector();
  for(let i=0;i<24;i++){
    const scores=i<8?{cheekPuff:.93,jawOpen:.70,mouthFunnel:.9}:
      i<16?{cheekPuff:.20,mouthPucker:.94}:{cheekPuff:.23,mouthSmileLeft:.95,mouthSmileRight:.9};
    const pose=capture(d,32*i,{gap:i<8?.24:0,scores});
    assert.deepEqual([pose.puff,pose.tongue],[0,0]);
  }
});

test('Only an explicit tongue score activates that channel. Covered lips and unavailable scores clear it',()=>{
  const d=new Detector();
  const scores={tongueOut:.91};
  for(let n=0;n<9;n++){
    const pose=capture(d,n*32,{gap:.09,scores});
    assert.equal(pose.puff,0);
    if(n===8)assert.ok(pose.tongue>.95);
  }
  assert.equal(capture(d,320,{gap:.09,scores:{tongueOut:NaN}}).tongue,0);
  for(let n=11;n<20;n++)capture(d,n*32,{scores:{cheekPuff:.92}});
  const blocked=capture(d,640,{covered:true,scores:{...scores,cheekPuff:1}});
  assert.ok(blocked.mouthCovered);
  assert.deepEqual([blocked.puff,blocked.tongue],[0,0]);
  assert.equal(blocked.nodes.features.mouth,undefined);
  assert.equal(capture(d,672,{scores:{cheekPuff:.95}}).puff,0);
});

test('Optional gestures expire on tracking loss and do not survive a reconnect or delayed result',()=>{
  const f=new TrackingFilter();
  f.push({...rest,puff:1,tongue:.8},0);
  assert.equal(f.read(0).puff,1);
  f.push({occluded:true},100);
  const lost=f.read(310);
  assert.deepEqual([lost.puff,lost.tongue],[0,0]);
  const next=f.resumeCalibration();
  assert.equal(next.read(350),null);
  next.push({...rest,puff:1,tongue:1},400,765);
  assert.equal(next.read(765).tongue,0);
  next.push({...rest,puff:NaN,tongue:Infinity},800);
  const recovered=next.read(800);
  assert.deepEqual([recovered.puff,recovered.tongue],[0,0]);
});
