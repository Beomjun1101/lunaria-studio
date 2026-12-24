import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector} from '../studio/detector.js';
import {TrackingFilter} from '../studio/camera.js';

// Project an eye line, cheek axis and three independent lid pairs into
// unmirrored image space. All dimensions below use image-width units.
function fixture(aspect=16/9){
  const detector=new Detector();
  return (time,{yaw=0,roll=0,gaps=[.3,.3],lost=[],scores={},hand,transform=true}={})=>{
    const points=[];
    const c=Math.cos(yaw),s=Math.sin(yaw);
    const project=(u,v)=>({
      x:.5+c*u*Math.cos(roll)-v*Math.sin(roll),
      y:.4+(c*u*Math.sin(roll)+v*Math.cos(roll))*aspect,z:-s*u
    });
    points[454]=project(.16,0);
    points[234]=project(-.16,0);
    function eye(x,gap,[outer,inner,...pairs]){
      points[outer]=project(x-.03,0);
      points[inner]=project(x+.03,0);
      for(let i=0;i<3;i++){
        const u=x+(i-1)*.01;
        points[pairs[i][0]]=project(u,-gap*.03);
        points[pairs[i][1]]=project(u,gap*.03);
      }
    }
    eye(.065,gaps[0],[362,263,[385,380],[386,374],[387,373]]);
    eye(-.065,gaps[1],[33,133,[160,144],[159,145],[158,153]]);
    for(const id of lost)delete points[id];
    const data=[c,0,s,0,0,1,0,0,-s,0,c,0,0,0,0,1];
    const categories=Object.entries(scores).map(([categoryName,score])=>({categoryName,score}));
    const face={faceLandmarks:[points],faceBlendshapes:[{categories}],
      facialTransformationMatrixes:transform?[{data}]:[]};
    const hands={landmarks:(hand??[]).map(([x,y])=>{
      const p=Array.from({length:21},(_,i)=>({x:x+(i%4)*.005,y:.4+(y+.01)*aspect,z:0}));
      p[0]={x,y:.4+(y+.055)*aspect,z:0};
      p[9]={x,y:.4+(y-.055)*aspect,z:0};
      p[7]={x,y:.4+(y-.09)*aspect,z:0};
      p[8]={x,y:.4+(y-.13)*aspect,z:0};
      return p;
    })};
    return detector.infer({width:aspect*720,height:720},time,{face,hands});
  };
}
const peaks={eyeBlinkLeft:.79,eyeBlinkRight:.75};

test('A single lost corner preserves yaw, eye midpoint, speech and the visible wink on either side',()=>{
  for(const aspect of [16/9,9/16])for(const side of [-1,1]){
    const sample=fixture(aspect);
    sample(0);
    for(let n=1;n<=15;n++){
      const yaw=n*.045*side,i=side===1?0:1;
      const pose=sample(n*40,{yaw,roll:.2,transform:false,lost:[i?33:263],
        gaps:i?[.01,.3]:[.3,.01],scores:{jawOpen:.55,eyeLookUpRight:NaN}});
      assert.ok(!pose.occluded&&pose.eyeMissing);
      assert.equal(pose.nodes.eyes[i],null);
      assert.ok(Math.abs(pose.yaw-yaw)<1e-6);
      assert.ok(Math.hypot(pose.x,pose.y+.02)<1e-6);
      assert.equal(pose.jaw,.55);
      assert.equal(pose.gazeY,0);
      assert.equal(pose[i?'closedL':'closedR'],1);
      assert.equal(pose[i?'closedR':'closedL'],0);
    }
    assert.ok(sample(720,{lost:[33,263]}).occluded);
    assert.equal(sample(760).closedR,0);
  }
});

test('A palm or finger blocks false bilateral blink evidence without silencing the visible eye',()=>{
  for(const aspect of [4/3,9/16])for(const y of [0,.11]){
    const sample=fixture(aspect);
    sample(0);
    const hand=[[.565,y]];
    const pose=sample(35,{hand,gaps:[.01,.3],scores:{...peaks,eyeLookOutLeft:1,eyeWideLeft:1,browDownLeft:1}});
    assert.ok(pose.eyeCovered);
    assert.deepEqual(pose.nodes.blink,{closedL:0,closedR:0});
    assert.equal(pose.gazeX,0);
    assert.equal(pose.wide,0);
    assert.equal(pose.browL,0);
    const wink=sample(70,{hand,gaps:[.01,.01],scores:peaks});
    assert.deepEqual(wink.nodes.blink,{closedL:0,closedR:1});
    assert.deepEqual(sample(110,{gaps:[.01,.01],scores:peaks}).nodes.blink,{closedL:1,closedR:1});
  }
});

test('An obscured resting aperture cannot poison the next open frame or replace calibration',()=>{
  const sample=fixture(),filter=new TrackingFilter();
  for(let n=0;n<6;n++)filter.push(sample(n*32),n*32);
  assert.ok(filter.calibrate(160));
  const center=filter.center;
  for(let n=6;n<65;n++){
    const pose=sample(n*32,{gaps:[.45,.3],hand:[[.565,0]]});
    filter.push(pose,n*32);
    assert.equal(filter.calibrate(n*32),false);
    assert.equal(filter.center,center);
  }
  assert.deepEqual(sample(2080).nodes.blink,{closedL:0,closedR:0});
  filter.push(sample(2112,{lost:[362]}),2112);
  assert.equal(filter.calibrate(2112),false);
  assert.equal(filter.center,center);
});

test('A covered wink survives a brief occlusion but stale closures expire',()=>{
  const sample=fixture();
  sample(0);
  sample(32,{gaps:[.01,.3]});
  const hand=[[.565,0]];
  assert.equal(sample(135,{hand}).closedL,1);
  const partial=sample(230,{hand}).closedL;
  assert.ok(partial>0&&partial<1);
  assert.equal(sample(320,{hand}).closedL,0);
  assert.ok(sample(352,{hand:[[.565,0],[.435,0]]}).occluded);
  assert.equal(sample(384).closedL,0);
});

test('An obstructed first sample cannot become the neutral pose on startup or resume',()=>{
  for(const mount of ['front','lap'])for(const obstruction of [{lost:[263]},{hand:[[.56,0]]}]){
    const sample=fixture();
    const filter=new TrackingFilter(mount);
    const partial=sample(0,{yaw:.46,...obstruction,scores:{jawOpen:.45}});
    assert.ok(partial.eyeCovered||partial.eyeMissing);
    filter.push(partial,0);
    assert.ok(filter.read(0).jaw>.5);
    assert.equal(filter.center,undefined);
    assert.equal(filter.resumeCalibration().center,undefined);
    const front=sample(34);
    filter.push(front,34);
    assert.equal(filter.center.yaw,0);
    assert.equal(filter.read(34).yaw,0);
    assert.equal(filter.resumeCalibration().center.yaw,0);
  }
});
