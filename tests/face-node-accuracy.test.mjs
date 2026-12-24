import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector} from '../studio/detector.js';
import {nodeStatus} from '../studio/node-view.js';
import {TrackingFilter} from '../studio/camera.js';
import {Rig,ExpressionMixer} from '../studio/physics.js';

// Synthetic image-space nodes only. Lengths below are in face widths,
// and L/R always refer to the performer, not the raw camera frame.
function sample(d,t,{aspect=16/9,yaw=0,roll=0,size=.30,lids=[.3,.3],
  width=.36,gap=0,scores={},matrix,edit,covered=false}={}){
  const p=[],c=Math.cos(yaw),s=Math.sin(yaw);
  const project=(u,v)=>({
    x:.5+size*(c*u*Math.cos(roll)-v*Math.sin(roll)),
    y:.36+size*aspect*(c*u*Math.sin(roll)+v*Math.cos(roll)),
    z:-size*u*s
  });
  for(const [i,j,y] of [[234,454,0],[93,323,.04],[127,356,-.08],[132,361,.09]]){
    p[i]=project(-.5,y);
    p[j]=project(.5,y);
  }
  function eye(x,aperture,[a,b,...pairs]){
    p[a]=project(x-.1,0);
    p[b]=project(x+.1,0);
    pairs.forEach(([i,j],n)=>{
      p[i]=project(x+(n-1)*.035,-aperture*.1);
      p[j]=project(x+(n-1)*.035,aperture*.1);
    });
  }
  eye(.2,lids[0],[362,263,[385,380],[386,374],[387,373]]);
  eye(-.2,lids[1],[33,133,[160,144],[159,145],[158,153]]);
  p[61]=project(-width/2,.34);
  p[291]=project(width/2,.34);
  for(const [i,j,x] of [[82,87,-.05],[13,14,0],[312,317,.05]]){
    p[i]=project(x,.34-gap/2);
    p[j]=project(x,.34+gap/2);
  }
  edit?.(p);
  const categories=Object.entries(scores).map(([categoryName,score])=>({categoryName,score}));
  const face={faceLandmarks:[p],faceBlendshapes:[{categories}],
    facialTransformationMatrixes:matrix?[{data:matrix}]:[]};
  const hand=Array.from({length:21},(_,i)=>project((i%4)*.015,i===0?.49:i===9?.19:.26));
  return d.infer({width:720*aspect,height:720},t,{face,hands:{landmarks:covered?[hand]:[]}});
}

test('Strong wink with cross-talk leaves the opposite eyelid open in both orientations',()=>{
  for(const aspect of [16/9,9/16])for(const side of [0,1]){
    const d=new Detector();
    sample(d,0,{aspect});
    const pose=sample(d,32,{aspect,yaw:.35,roll:-.32,lids:side?[.30,.02]:[.02,.30],
      scores:{eyeBlinkLeft:side?.69:.98,eyeBlinkRight:side?.98:.69}});
    assert.deepEqual([pose.closedL,pose.closedR],side?[0,1]:[1,0]);
    const status=nodeStatus(pose.nodes);
    assert.deepEqual([status.left,status.right],side?['뜸','감음']:['감음','뜸']);
    const fast=sample(d,64,{aspect,lids:side?[.3,.18]:[.18,.3],
      scores:{eyeBlinkLeft:side?.03:.83,eyeBlinkRight:side?.83:.03}});
    assert.deepEqual([fast.closedL,fast.closedR],side?[0,1]:[1,0]);
  }
});

test('One drifting lid pair cannot create a wink when other pairs disappear or disagree',()=>{
  const d=new Detector();
  sample(d,0);
  for(const sparse of [true,false]){
    const pose=sample(d,sparse?40:80,{edit:p=>{
      delete p[385];
      if(sparse)delete p[387];
      p[386]=p[374];
    }});
    assert.equal(pose.closedL,0);
  }
  assert.equal(sample(d,120,{lids:[.025,.3]}).closedL,1);
});

test('Lip gap rejects a jaw spike and separates a round vowel from a broad opening',()=>{
  for(const aspect of [16/9,9/16])for(const size of [.17,.36])for(const yaw of [-.72,0,.64]){
    const d=new Detector(),opt={aspect,size,yaw,roll:-.41};
    const shut=sample(d,0,{...opt,scores:{jawOpen:.85,mouthSmileLeft:.75,mouthSmileRight:.64}});
    assert.equal(shut.jaw,0);
    assert.equal(nodeStatus(shut.nodes).mouth,'미소');
    const open=sample(d,32,{...opt,gap:.19,edit:p=>{p[13]=p[14];}});
    assert.ok(Math.abs(open.jaw-.48)<.01);
    assert.equal(nodeStatus(open.nodes).mouth,'크게 벌림');
    const round=sample(d,64,{...opt,gap:.11,width:.22,scores:{jawOpen:.01}});
    assert.ok(round.round>.6&&round.jaw>.16);
    assert.equal(nodeStatus(round.nodes).mouth,'오므림');
    const broad=sample(d,96,{...opt,gap:.11,width:.38});
    assert.equal(broad.round,0);
    assert.equal(nodeStatus(broad.nodes).mouth,'벌림');
  }
});

test('Visible paired lips can open softly even if the jaw model stays at zero',()=>{
  const d=new Detector();
  for(const [n,gap] of [0,.028,.045,.085,.15,.04,0].entries()){
    const pose=sample(d,n*60,{gap,scores:{jawOpen:0}});
    if(!gap)assert.equal(pose.jaw,0);
    else assert.ok(pose.jaw>=(gap-.01)*2.2);
  }
});

test('A biased jaw at rest cannot erase a soft vowel on the way from landmarks to the rig',()=>{
  for(const hz of [8,16,32])for(const mount of ['front','lap']){
    const filter=new TrackingFilter(mount),d=new Detector(),rig=new Rig(),m=new ExpressionMixer();
    const dt=1/hz;
    let t=0;
    const advance=(gap,jawOpen,pose={})=>{
      const raw=sample(d,t+=dt*1000,{roll:.18,gap,scores:{jawOpen}});
      filter.push({...raw,eyeMeasured:false,...pose},t);
      const face=filter.read(t);
      assert.ok(!('lipGap' in face));
      const mixed=m.sample(m.speak(face,{jaw:0,round:0,speaking:false},dt,true),'happy',dt);
      rig.step(mixed,dt,t/1000,{avatar:1});
      return rig.pose.jaw;
    };
    filter.beginGuide();
    for(const pose of [{},{yaw:-.43},{yaw:.44},{},{open:true},{smile:.7}]){
      for(let i=0;i<Math.ceil(hz*.9);i++)
        advance(pose.open ? .173 : .012,pose.open ? .57 : .14,pose);
    }
    assert.equal(filter.guide.step,'done');
    for(let i=0;i<12;i++)assert.ok(advance(i%2 ? .012 : .017,0)<.001);
    for(let i=0;i<8;i++)advance(.036,0,{puff:.96});
    assert.ok(rig.pose.jaw>.16&&rig.pose.puff<.01);
    for(let i=0;i<8;i++)assert.ok(advance(.24,.95)<=.87);
    assert.ok(rig.pose.jaw>.84);
    for(let i=0;i<10;i++)advance(0,0);
    assert.ok(rig.pose.jaw<.001);
  }
});

test('Insufficient lip evidence preserves the model, masked lips are never shown as measured',()=>{
  const d=new Detector();
  const pose=sample(d,0,{gap:.01,scores:{jawOpen:.41,mouthPucker:.60},
    edit:p=>{delete p[82];p[312].y=NaN;}});
  assert.equal(pose.jaw,.41);
  assert.equal(pose.round,.60);
  for(const time of [80,200,310]){
    const hidden=sample(d,time,{covered:true,gap:.24,scores:{jawOpen:.91}});
    assert.ok(hidden.mouthCovered);
    assert.equal(hidden.nodes.features.mouth,undefined);
    assert.equal(hidden.nodes.detail.lips,undefined);
    assert.equal(nodeStatus(hidden.nodes).mouth,'미인식');
    if(time===80)assert.equal(hidden.jaw,.41);
    else if(time===200)assert.ok(hidden.jaw>0&&hidden.jaw<.41);
    else assert.equal(hidden.jaw,0);
  }
  assert.equal(nodeStatus(sample(d,350).nodes).mouth,'다묾');
});

test('A corrupt cheek depth and a front-facing matrix spike do not flip the head',()=>{
  for(const aspect of [16/9,9/16]){
    const d=new Detector();
    sample(d,0,{aspect});
    const matrix=[.6,.8,0,0,0,1,0,0,.8,0,.6,0,0,0,0,1];
    const centered=sample(d,32,{aspect,matrix});
    assert.ok(Math.abs(centered.yaw)+Math.abs(centered.roll)<1e-6);
    for(let n=1;n<=32;n++){
      const yaw=.71*Math.sin(n*Math.PI/16),roll=.21*Math.cos(n*Math.PI/16);
      const pose=sample(d,32+n*32,{aspect,yaw,roll,edit:p=>{p[454].z=-.27;}});
      assert.ok(Math.abs(pose.yaw-yaw)<1e-6&&Math.abs(pose.roll+roll)<1e-6);
    }
  }
});
