import test from 'node:test';
import assert from 'node:assert/strict';
import {TrackingFilter,createCamera} from '../studio/camera.js';
import {Detector} from '../studio/detector.js';
import {rest} from '../studio/physics.js';

const near=(x,y,tol=.025)=>assert.ok(Math.abs(x-y)<tol,`${x} ≠ ${y}`);
function fixture(mount='front',hz=16){
  const filter=new TrackingFilter(mount);
  let time=0;
  const push=(pose,dt=1000/hz,delay=0)=>{
    time+=dt;
    filter.push(pose,time,time+delay);
    return filter.read(time+delay);
  };
  const hold=(pose,count=Math.ceil(hz*.75))=>{
    let result;
    for(let i=0;i<count;i++)result=push(pose);
    return result;
  };
  filter.beginGuide();
  return {filter,push,hold,get time(){return time;}};
}

test('Stable medians calibrate asymmetric turns, laptop tilt, jaw and smile at varying camera rates',()=>{
  for(const hz of [8,15,32])for(const mount of ['front','lap']){
    const stream=fixture(mount,hz),{filter,hold,push}=stream;
    const pitch=mount==='lap' ? .56 : 0;
    const shoulders={roll:.04,shift:-.11,height:1.24};
    const front={...rest,yaw:.055,pitch,faceWidth:.36,shoulders,jaw:.09,smile:.16};
    const turn=angle=>({...front,
      yaw:front.yaw+Math.atan2(Math.sin(angle),Math.cos(pitch)*Math.cos(angle)),
      roll:Math.atan2(-Math.sin(pitch)*Math.sin(angle),Math.cos(angle))
    });
    push({...front,faceWidth:.44,shoulders:{...shoulders,height:3},yaw:.08});
    hold(front);
    assert.equal(filter.guide.step,'left');
    hold(turn(-.36));
    assert.equal(filter.guide.step,'right');
    hold(turn(.59));
    assert.equal(filter.guide.step,'closed');
    hold(front);
    assert.equal(filter.guide.step,'open');
    hold({...front,jaw:.43});
    assert.equal(filter.guide.step,'smile');
    hold({...front,smile:.64});
    assert.deepEqual(filter.guide,{step:'done',progress:1});
    assert.equal(filter.center.faceWidth,.36);
    assert.deepEqual(filter.neutralShoulders,shoulders);
    const neutral=hold(front);
    near(neutral.jaw,0);
    near(neutral.smile,0);
    near(neutral.yaw,0);
    for(const angle of [-.36,.59]){
      const pose=hold(turn(angle));
      near(pose.yaw,.92*Math.sign(angle));
      near(pose.roll,0);
    }
    const face=hold({...front,jaw:.43,smile:.64});
    near(face.jaw,.95);
    near(face.smile,.95);
    for(const key of ['profile','guide','shoulders','faceWidth','center','raw'])assert.ok(!(key in face));

    // A cancelled retry must not replace the last completed calibration.
    filter.beginGuide();
    hold({...front,yaw:-.07});
    assert.equal(filter.guide.step,'left');
    filter.cancelGuide();
    assert.equal(filter.guide,null);
    near(hold(turn(-.36)).yaw,-.92);
    filter.beginGuide();
    const newer={...front,yaw:.19};
    push(newer);
    assert.equal(filter.calibrate(stream.time),true);
    assert.equal(filter.guide,null);
    near(hold(newer).yaw,0);
    near(hold({...newer,jaw:.43}).jaw,.95);
  }
});

test('Lost, delayed or moving faces and incorrect gestures cannot advance a step',()=>{
  const {filter,hold,push}=fixture();
  for(const invalid of [null,{...rest,occluded:true},{...rest,yaw:NaN},{...rest,faceWidth:0},
    {...rest,closedL:1},{...rest,yaw:.4}]){
    hold(rest,4);
    assert.ok(filter.guide.progress>0 && filter.guide.progress<1);
    push(invalid);
    assert.equal(filter.guide.progress,0);
    assert.ok(filter.guide.hint);
  }
  hold(rest,4);
  push(rest,550);
  assert.equal(filter.guide.progress,0);
  for(let i=0;i<16;i++)push(rest,50,500);
  for(let i=0;i<30;i++)push({...rest,x:i%2 ? .06 : -.06});
  assert.equal(filter.guide.step,'front');
  hold(rest);
  for(const yaw of [.45,-.10,-1.3])hold({...rest,yaw});
  assert.equal(filter.guide.step,'left');
  hold({...rest,yaw:-.42});
  hold({...rest,yaw:-.50});
  assert.equal(filter.guide.step,'right');
  hold({...rest,yaw:.52});
  hold({...rest,jaw:.54});
  assert.equal(filter.guide.step,'closed');
  hold(rest);
  hold({...rest,jaw:.1});
  assert.equal(filter.guide.step,'open');
  hold({...rest,jaw:.63});
  hold({...rest,smile:.17});
  assert.equal(filter.guide.step,'smile');
  assert.ok(!filter.profile);
  assert.equal(hold({...rest,hands:[{x:.35,y:.4},null]}).hands[0].x,.35);
});

test('An unmirrored camera rotation towards image right maps to the performer’s left',()=>{
  const detector=new Detector();
  const points=Array.from({length:478},()=>({x:.5,y:.42,z:0}));
  points[234].x=.33;
  points[454].x=.67;
  const {filter,hold}=fixture();
  hold(rest);
  for(const angle of [.41,-.47]){
    const c=Math.cos(angle),s=Math.sin(angle);
    const data=[c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1];
    const face={faceLandmarks:[points],facialTransformationMatrixes:[{data}]};
    const raw=detector.infer({width:1280,height:720},angle>0?50:100,{face,hands:{}});
    near(raw.yaw,-angle);
    hold({...rest,yaw:raw.yaw});
    assert.equal(filter.guide.step,angle>0?'right':'closed');
  }
});

test('Connecting and changing mount start a fresh guide, stop discards it without a device',async t=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  const {promise,resolve}=Promise.withResolvers();
  Object.defineProperty(globalThis,'navigator',{value:{mediaDevices:{getUserMedia:()=>promise}},configurable:true});
  t.after(()=>previous?Object.defineProperty(globalThis,'navigator',previous):delete globalThis.navigator);
  const camera=createCamera({},()=>{});
  assert.equal(camera.guide,null);
  const pending=camera.start();
  assert.deepEqual(camera.guide,{step:'front',progress:0});
  camera.cancelGuide();
  assert.equal(camera.guide,null);
  camera.setMount('lap');
  assert.equal(camera.guide.step,'front');
  camera.cancelGuide();
  camera.beginGuide();
  assert.equal(camera.guide.step,'front');
  camera.stop();
  resolve({getTracks:()=>[]});
  await pending;
  camera.beginGuide();
  assert.equal(camera.guide,null);
});

test('Measured lids use individual endpoints and stay shut through 8 Hz gaps without sticking open or closed',()=>{
  for(const hz of [8,15,32]){
    const {filter,hold,push}=fixture('front',hz);
    const front={...rest,eyeMeasured:true,closedL:.04,closedR:.12};
    hold(front);
    hold({...front,yaw:-.38});
    hold({...front,yaw:.39});
    assert.equal(filter.guide.step,'eyes');
    hold({...front,closedL:.6});
    assert.equal(filter.guide.step,'eyes');
    const shut={...front,closedL:.61,closedR:.73};
    hold(shut);
    hold(front);
    hold({...front,jaw:.55});
    hold({...front,smile:.76});
    assert.equal(filter.guide.step,'done');
    hold(shut);
    for(let i=0;i<hz*5;i++){
      const frame=push(i%3?shut:{...shut,closedL:.405,closedR:.51});
      assert.equal(frame.closedL,1);
      assert.equal(frame.closedR,1);
      const delayed=filter.read(filter.lastFace+1880/hz);
      assert.ok(delayed.closedL>.995 && delayed.closedR>.995);
    }
    const wink=hold({...front,closedL:.55});
    assert.equal(wink.closedL,1);
    assert.ok(wink.closedR<.02);
    const open=hold(front);
    assert.ok(open.closedL<.02&&open.closedR<.02);
  }
});

test('Eye calibration can be skipped independently and never learns a palm covering an eye',()=>{
  const {filter,hold}=fixture('front',32);
  const front={...rest,eyeMeasured:true};
  hold(front);hold({...front,yaw:-.4});hold({...front,yaw:.4});
  assert.equal(filter.guide.step,'eyes');
  hold({...front,eyeCovered:true,closedL:1,closedR:1});
  assert.equal(filter.guide.step,'eyes');
  assert.ok(filter.skipEyes());
  assert.equal(filter.guide.step,'closed');
  assert.equal(filter.skipEyes(),false);
  hold(front);hold({...front,jaw:.62});hold({...front,smile:.75});
  assert.equal(filter.guide.step,'done');
  const wink=hold({...front,closedR:.95});
  assert.equal(wink.closedR,1);
  assert.ok(wink.closedL<.02);
});

test('A small comfortable turn reaches the indicated side and confirms independently',()=>{
  const {filter,push,hold}=fixture();
  hold(rest);
  push({...rest,yaw:.28});
  assert.equal(filter.guide.step,'left');
  assert.ok(filter.guide.position>.60);
  assert.equal(filter.guide.progress,0);
  push({...rest,yaw:-.225});
  assert.ok(filter.guide.position<.4);
  assert.ok(filter.guide.holding);
  hold({...rest,yaw:-.21},6);
  assert.equal(filter.guide.step,'right');
  push({...rest,yaw:.25});
  assert.ok(filter.guide.position>.6);
  assert.ok(filter.guide.holding);
  hold({...rest,yaw:.26},6);
  assert.equal(filter.guide.step,'closed');
});

test('A hand crossing the mouth invalidates calibration samples until lips are visible',()=>{
  const {filter,hold}=fixture();
  const front={...rest,faceWidth:.36};
  hold({...front,mouthCovered:true});
  assert.equal(filter.guide.step,'front');
  assert.equal(filter.guide.progress,0);
  assert.match(filter.guide.hint,/입/);
  hold(front);
  assert.equal(filter.guide.step,'left');
});
