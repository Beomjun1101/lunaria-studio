import test from 'node:test';
import assert from 'node:assert/strict';
import {MouthGestures} from '../studio/face-nodes.js';
import {Detector} from '../studio/detector.js';

// Synthetic landmark positions in face widths, with a weak cheek score
// like the one produced by the bundled blendshape head on a widened mesh.
function sample(tracker,t,{left=0,right=left,roll=0,yaw=0,pitch=0,aspect=16/9,
  scale=.32,x=.5,mouth=.34,gap=.003,badPoint=false,pose={},score=.00007,missing=false}={}){
  const p=[];
  const add=(i,u,v)=>{
    const a=u*Math.cos(yaw),b=v*Math.cos(pitch);
    p[i]={x:x+scale*(a*Math.cos(roll)-b*Math.sin(roll)),
      y:.38+scale*aspect*(a*Math.sin(roll)+b*Math.cos(roll)),z:-scale*u*Math.sin(yaw)};
  };
  for(const [sign,expansion,indices] of [[-1,left,[127,234,132,58,215,61]],[1,right,[356,454,361,288,435,291]]]){
    const [temple,ear,upper,lower,mid,lip]=indices;
    add(temple,sign*.50,-.15);
    add(ear,sign*.49,-.04);
    add(upper,sign*(.47+expansion),.18);
    add(lower,sign*(.44+expansion),.31);
    add(mid,sign*(.43+expansion),.25);
    add(lip,sign*mouth/2,.28);
  }
  add(13,0,.28);add(14,0,.28+gap);
  if(badPoint){p[132].x-=.05;p[361].x+=.05;}
  if(tracker instanceof Detector){
    add(33,-.3,-.16);add(133,-.12,-.16);add(362,.12,-.16);add(263,.3,-.16);
    const face={faceLandmarks:[p],faceBlendshapes:[{categories:missing?[]:[{categoryName:'cheekPuff',score}]}]};
    return tracker.infer({width:aspect*720,height:720},t,{face}).puff;
  }
  return tracker.sample({yaw,pitch,roll,smile:.03,round:.01,jaw:0,...pose},missing?{}:{cheekPuff:score},t,p,aspect).puff;
}

function baseline(fps=32){
  const tracker=new MouthGestures();
  for(let i=0;i<fps;i++)assert.equal(sample(tracker,1000*i/fps),0);
  return tracker;
}

test('The camera detector forwards the cheek contours when the blendshape is nearly zero',()=>{
  const detector=new Detector();
  for(let i=0;i<30;i++)assert.equal(sample(detector,32*i),0);
  for(let i=30;i<60;i++)sample(detector,32*i,{left:.035,roll:.25});
  assert.ok(sample(detector,1920,{left:.035,roll:.25})>.95);
});

test('Face-only capture at 4 Hz recognizes a small bilateral puff even without a cheek category',()=>{
  for(const options of [{missing:true},{score:0}]){
    const d=new Detector(null,null,null,true);
    for(let i=0;i<6;i++)assert.equal(sample(d,250*i,options),0);
    for(let i=6;i<10;i++)assert.equal(sample(d,250*i,{...options,left:.018,right:0}),0);
    for(let i=10;i<18;i++){
      const value=sample(d,250*i,{...options,left:.0085,right:.0095,roll:.12});
      if(i===10)assert.equal(value,0);
      if(i>=12)assert.ok(value>.30,`Small puff only reached ${value}`);
    }
    for(let i=18;i<22;i++)sample(d,250*i,options);
    assert.equal(sample(d,5500,options),0);
  }
});

test('A steady steep laptop angle can learn a neutral mesh while moving pitch and speech are rejected',()=>{
  for(const pitch of [-.85,.78]){
    const tracker=new MouthGestures();
    const neutral={pitch,missing:true};
    for(let i=0;i<12;i++)assert.equal(sample(tracker,i*100,neutral),0);
    for(let i=12;i<15;i++)assert.equal(sample(tracker,i*100,{...neutral,left:.03,pitch:pitch*.6}),0);
    for(let i=15;i<20;i++)assert.equal(sample(tracker,i*100,{...neutral,left:.03,gap:.065}),0);
    for(let i=20;i<28;i++)sample(tracker,i*100,{...neutral,left:.014});
    assert.ok(tracker.puff>.8);
  }
});

test('A sustained expansion on both cheeks survives weak model scores and a wink, then releases',()=>{
  for(const fps of [8,16,32,60]){
    const tracker=baseline(fps);
    for(let i=fps;i<fps*5;i++){
      const puff=sample(tracker,i*1000/fps,{left:.04,right:.037,pose:{closedR:1},roll:.2,aspect:.75});
      if(i===fps)assert.equal(puff,0);
      if(i>=fps*2)assert.ok(puff>.95);
    }
    for(let i=fps*5;i<=fps*6;i++)sample(tracker,i*1000/fps);
    assert.equal(tracker.puff,0);
  }
});

test('One cheek, isolated noisy points, off-axis or moving faces and lip movements are insufficient',()=>{
  for(const input of [{left:.04,right:0},{badPoint:true},{left:.05,yaw:.4},{left:.05,pitch:.21},
    {left:.04,mouth:.24},{left:.04,mouth:.41},{left:.04,gap:.035},{left:.04,pose:{round:.84}},
    {left:.04,pose:{smile:.75}},{left:.04,pose:{mouthCovered:true}},{left:.04,score:NaN}]){
    const tracker=baseline();
    for(let i=0;i<40;i++)assert.equal(sample(tracker,1000+32*i,input),0);
  }
  const tracker=baseline();
  for(let i=0;i<50;i++){
    const phase=Math.sin(i*.32);
    assert.equal(sample(tracker,1000+i*32,{roll:.37*phase,yaw:.16*phase,
      scale:.29+.07*phase,x:.45+.06*phase,left:.003*phase}),0);
  }
});

test('Transient expansion, losing the face and reconnecting on a wider face cannot trigger a puff',()=>{
  const tracker=baseline();
  for(let i=0;i<20;i++)assert.equal(sample(tracker,1000+i*32,{left:i%4<2?.04:0}),0);
  for(let i=0;i<32;i++)assert.equal(sample(tracker,2150+i*32,{left:.04}),0);
  for(let i=0;i<32;i++)assert.equal(sample(tracker,3174+i*32),0);
  for(let i=0;i<32;i++)sample(tracker,4198+i*32,{left:.04});
  assert.ok(tracker.puff>.95);
  assert.equal(sample(tracker,5222,{left:.04,pose:{mouthCovered:true}}),0);
});

test('An unusually narrow first capture cannot set a false reference for an idle face',()=>{
  const tracker=new MouthGestures();
  assert.equal(sample(tracker,0,{left:-.035}),0);
  for(let i=1;i<=30;i++)assert.equal(sample(tracker,32*i),0);
  for(let i=31;i<=60;i++)sample(tracker,32*i,{left:.04});
  assert.ok(tracker.puff>.95);
});

test('A brief processing stall clears the active puff without mistaking it for a new neutral face',()=>{
  const tracker=baseline(8);
  assert.equal(sample(tracker,1000,{left:.04}),0);
  assert.ok(sample(tracker,1125,{left:.04})>.7);
  assert.equal(sample(tracker,1430,{left:.04}),0);
  assert.ok(sample(tracker,1555,{left:.04})>.7);
});

test('A small sustained bilateral expansion clears the guide despite slight yaw, asymmetry and weak scores',()=>{
  for(const fps of [7,12,32]){
    const tracker=baseline(fps);
    for(let i=fps;i<fps*3;i++){
      const wobble=.001*Math.sin(i);
      const value=sample(tracker,1000*i/fps,{left:.015+wobble,right:.011-wobble,
        pose:{round:.33,smile:.06},yaw:.07,roll:.18,mouth:.32});
      if(i===fps)assert.equal(value,0);
      if(i>=2*fps)assert.ok(value>.45);
    }
    for(let i=3*fps;i<=4*fps;i++)sample(tracker,1000*i/fps);
    assert.equal(tracker.puff,0);
  }
});

test('A naturally rounded resting mouth at laptop height still learns a closed-lip reference',()=>{
  const tracker=new MouthGestures();
  const rest={pose:{round:.78,smile:.08,jaw:.016},pitch:.58};
  for(let i=0;i<16;i++)assert.equal(sample(tracker,100*i,rest),0);
  for(let i=16;i<26;i++)sample(tracker,100*i,{...rest,left:.018,
    pose:{round:.86,smile:.06,jaw:.08},pitch:.55,mouth:.32});
  assert.ok(tracker.puff>.75);
});

test('Sealed lips, scale noise and slight one-sided changes alone do not inflate the cheeks',()=>{
  for(const input of [{left:.024,right:.003},{left:.006},{left:.016,mouth:.40},
    {left:.02,gap:.029},{left:.018,pose:{round:.83}},{left:.016,pose:{smile:.48}}]){
    const tracker=baseline();
    for(let i=0;i<32;i++)assert.equal(sample(tracker,1000+i*32,input),0);
  }
});

test('A brief glance does not replace the resting reference before a puff',()=>{
  const tracker=baseline(10);
  for(let i=0;i<3;i++)assert.equal(sample(tracker,1000+i*100,{yaw:.31}),0);
  for(let i=0;i<7;i++)sample(tracker,1300+i*100,{left:.016});
  assert.ok(tracker.puff>.75);
});
