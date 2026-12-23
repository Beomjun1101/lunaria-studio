import test from 'node:test';
import assert from 'node:assert/strict';
import {createCamera,TrackingFilter} from '../studio/camera.js';
import {Detector,faceReference} from '../studio/detector.js';
import {HandTracker} from '../studio/hand-tracker.js';
import {Rig,rest} from '../studio/physics.js';
import {interval} from '../studio/clock.js';

const hand=(x,side=1)=>({x,y:.7,angle:0,side,confidence:.99});

test('Filter rejects noise yet follows real blinks and speech promptly',()=>{
  const f=new TrackingFilter();
  f.push({...rest},0);
  let peak=0;
  for(let n=1;n<=32;n++){
    f.push({...rest,yaw:n%2?.01:-.01},n*interval);
    peak=Math.max(peak,Math.abs(f.read(n*interval).yaw));
  }
  assert.ok(peak<.01);
  f.push({...rest,closedL:.75,jaw:.6},33*interval);
  const live=f.read(33*interval);
  assert.ok(live.closedL>.95&&live.closedR===0&&live.jaw>.95);
  f.push({...rest,closedL:0,jaw:0},34*interval);
  assert.ok(f.read(34*interval).closedL<.05);
});

test('Uneven capture intervals produce bounded movement and stale frames never rewind the pose',()=>{
  const f=new TrackingFilter();
  f.push({...rest,hands:[null,hand(.3)]},0);
  f.push({...rest,yaw:.1,hands:[null,hand(.42)]},47);
  const current=f.read(47),between=f.read(71);
  assert.ok(between.yaw>current.yaw&&between.yaw-current.yaw<.085);
  assert.ok(between.hands[1].x>.42&&between.hands[1].x<.51);
  f.push({...rest,yaw:-.5},29);
  assert.deepEqual(f.read(71),between);
  f.push({...rest,yaw:NaN},83);
  assert.ok(Number.isFinite(f.read(85).yaw));
});

test('A frozen camera relaxes expressions first, expires, then reacquires without a position snap',()=>{
  const f=new TrackingFilter();
  f.push({...rest},0);
  f.push({...rest,x:.27,closedL:.8,jaw:.6,hands:[hand(-.4,-1),null]},100);
  const tracked=f.read(100);
  assert.ok(tracked.x>.65);
  assert.ok(f.read(135).closedL>.99);
  const fading=f.read(370);
  assert.ok(fading.x>0&&fading.x<tracked.x&&fading.closedL===0&&fading.jaw===0);
  assert.deepEqual(fading.hands,[null,null]);
  assert.equal(f.read(590),null);
  assert.equal(f.calibrate(590),false);
  f.push({...rest,x:-.29},700);
  const recovered=f.read(700);
  assert.ok(recovered.x<0&&recovered.x>=-.26);
  assert.equal(f.calibrate(701),true);
  for(let i=1;i<=6;i++)f.push({...rest,x:-.29},700+i*interval);
  assert.ok(Math.abs(f.read(900).x)<.02);
});

test('Wrist tracking can cover the face briefly but cannot hold a stale expression forever',()=>{
  const f=new TrackingFilter();
  f.push({...rest,closedL:1},0);
  f.push({occluded:true,hands:[null,hand(.3)]},620);
  assert.equal(f.read(620).hands[1].x,.3);
  assert.equal(f.read(620).closedL,0);
  assert.equal(f.calibrate(620),false);
  f.push({occluded:true,hands:[null,hand(.4)]},840);
  assert.equal(f.read(860),null);
});

test('One rotating hand retains its arm through label errors, gaps and invalid landmarks',()=>{
  const tracker=new HandTracker();
  assert.ok(tracker.match([hand(.04)],0)[1]);
  assert.ok(tracker.match([hand(-.04,-1)],35)[1]);
  assert.deepEqual(tracker.match([hand(NaN)],80),[null,null]);
  assert.ok(tracker.match([hand(-.14,-1)],150)[1]);
  assert.ok(tracker.match([hand(-.14,-1)],670)[0]);
});

test('A momentary label reversal during a crossing does not swap the wrists, even after a gap',()=>{
  for(const hz of [12,16,20,24,30,32])for(const gap of [0,1,2])for(const speed of [.8,1.2,2,3]){
    const tracker=new HandTracker();
    const flip=hz/2-1;
    for(let i=0;i<=hz;i++){
      const x=speed*(.5-i/hz);
      const pair=[-1,1].map(id=>({...hand(id*x,i===flip?-id:id),y:.45+id*.025,id}));
      const missing=i<flip && i>=flip-gap;
      if(missing)pair.pop();
      if(i%2)pair.reverse();
      const match=tracker.match(pair,i*1000/hz);
      assert.deepEqual(match.map(h=>h?.id),[-1,missing?undefined:1]);
    }
  }
});

test('Turning to profile preserves scale, and distance smoothing is independent of frame rate',()=>{
  const sample=(x,z=0)=>{
    const points=[];
    points[454]={x,y:0,z};
    points[234]={x:0,y:0,z:0};
    for(const i of [33,133,362,263])points[i]={x:.5,y:.4};
    return points;
  };
  const base=faceReference(sample(.3),4/3,null,0);
  const turned=faceReference(sample(.18,.24),4/3,base,35);
  assert.ok(Math.abs(turned.width-base.width)<1e-8);
  const near=sample(.5);
  const one=faceReference(near,4/3,base,60);
  const two=faceReference(near,4/3,faceReference(near,4/3,base,20),40);
  assert.ok(Math.abs(one.width-two.width)<1e-8);
});

test('Partial landmarks leave the other hand and rig usable, then recover without a restart',()=>{
  const points=Array.from({length:478},()=>({x:.5,y:.4,z:0}));
  points[454].x=.64;
  points[234].x=.36;
  const categories=[
    'eyeLookInLeft','eyeLookOutRight','eyeLookOutLeft','eyeLookInRight',
    'eyeLookDownLeft','eyeLookDownRight','eyeLookUpLeft','eyeLookUpRight',
    'eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','mouthSmileRight','mouthFrownLeft',
    'mouthFrownRight','jawOpen','mouthFunnel','mouthPucker','browInnerUp','browOuterUpLeft',
    'browDownLeft','browOuterUpRight','browDownRight','eyeWideLeft','eyeWideRight'
  ].map(categoryName=>({categoryName,score:0}));
  const face={
    faceLandmarks:[points],faceBlendshapes:[{categories}],
    facialTransformationMatrixes:[{data:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}]
  };
  const palm=x=>Array.from({length:21},(_,i)=>({x,y:.55-i*.005}));
  const hands={landmarks:[palm(.3),palm(.7)]};
  let faceResult=face,handResult=hands;
  const detector=new Detector({detectForVideo:()=>faceResult},{detectForVideo:()=>handResult});
  const filter=new TrackingFilter(),rig=new Rig();
  const settings={turn:70,breath:60,damping:48,sway:60,elastic:58,hands:true};
  const step=n=>{
    const time=n*interval;
    const raw=detector.infer({width:640,height:480},time);
    filter.push(raw,time);
    const live=filter.read(time);
    const {hands=[],...goal}=live??rest;
    rig.step(goal,interval/1000,time/1000,settings,hands);
    for(const arm of rig.arms){
      assert.ok([arm.wrist.x,arm.wrist.y,arm.angle,...arm.fingers].every(Number.isFinite));
    }
    return live;
  };
  assert.ok(step(0).hands.every(Boolean));
  hands.landmarks[0][8].y=NaN;
  points[234].x=NaN;
  for(let n=1;n<7;n++){
    const live=step(n);
    assert.ok(live.hands[0]&&!live.hands[1]);
  }
  faceResult={faceLandmarks:[[]]};
  hands.landmarks[0]=[];
  assert.ok(step(7).hands[0]);
  faceResult=handResult=undefined;
  assert.deepEqual(step(8).hands,[null,null]);
  points[234].x=.36;
  faceResult=face;
  hands.landmarks[0]=palm(.3);
  handResult=hands;
  assert.ok(step(9).hands.every(Boolean));
  faceResult=undefined;
  assert.equal(step(38),null);
});

function mockCamera(t,bitmap=async()=>({close(){}})) {
  const install=(name,value)=>{
    const previous=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>{
      if (previous) Object.defineProperty(globalThis,name,previous);
      else delete globalThis[name];
    });
  };
  const streams=[],workers=[],sent=[],modes=[];
  const newStream=()=>{
    const track={addEventListener(name,fn){this[name]=fn;},stop(){this.stopped=true;}};
    const stream={track,getTracks:()=>[track],getVideoTracks:()=>[track]};
    streams.push(stream);
    return stream;
  };
  const video={
    play:async()=>{},readyState:3,currentTime:0,
    requestVideoFrameCallback(fn){this.next=fn;return 1;},
    cancelVideoFrameCallback(){this.next=null;}
  };
  class Worker {
    constructor(){workers.push(this);}
    postMessage(data){if(data.frame)sent.push(data.time);}
    terminate(){this.terminated=true;}
  }
  const mediaDevices={getUserMedia:async()=>newStream()};
  install('navigator',{mediaDevices});
  install('window',{OffscreenCanvas:true,createImageBitmap:true,Worker});
  install('Worker',Worker);
  install('createImageBitmap',bitmap);
  const camera=createCamera(video,mode=>modes.push(mode));
  return {camera,video,streams,workers,sent,modes,newStream,mediaDevices};
}

test('Camera only submits fresh frames and releases the pending video callback on stop',async t=>{
  const {camera,video,streams,workers,sent,modes}=mockCamera(t);
  await camera.start();
  const [worker]=workers;
  worker.onmessage({data:{type:'ready'}});
  video.next(10);
  await Promise.resolve();
  video.currentTime=.03;
  video.next(40); // old frame is still processing
  worker.onmessage({data:{type:'pose',time:10,pose:rest}});
  assert.ok(camera.read(42));
  video.currentTime=.06;
  video.next(70);
  await Promise.resolve();
  worker.onmessage({data:{type:'pose',time:10,pose:rest}});
  video.currentTime=.09;
  video.next(102); // a duplicate result must not unlock the busy worker
  await Promise.resolve();
  worker.onmessage({data:{type:'pose',time:70,pose:rest}});
  video.readyState=1;
  assert.equal(camera.read(620),null);
  assert.deepEqual(sent,[10,70]);
  camera.stop();
  assert.equal(video.next,null);
  assert.ok(streams[0].track.stopped&&worker.terminated&&!camera.active);
  assert.deepEqual(modes,['starting','loading','live','looking','off']);
});

test('A late permission result, pending bitmap and old worker cannot affect the new session',async t=>{
  let resolvePermission,resolveImage,closed=false;
  const bitmap=()=>new Promise(resolve=>{resolveImage=resolve;});
  const {camera,video,streams,workers,sent,newStream,mediaDevices}=mockCamera(t,bitmap);
  const getStream=mediaDevices.getUserMedia;
  mediaDevices.getUserMedia=()=>new Promise(resolve=>{resolvePermission=resolve;});
  const pending=camera.start();
  camera.stop();
  mediaDevices.getUserMedia=getStream;
  await camera.start();
  const late=newStream();
  resolvePermission(late);
  await pending;
  assert.ok(late.track.stopped);
  assert.equal(video.srcObject,streams[0]);
  const [old]=workers;
  old.onmessage({data:{type:'ready'}});
  video.next(10);
  camera.stop();
  await camera.start();
  resolveImage({close(){closed=true;}});
  await Promise.resolve();
  old.onmessage({data:{type:'pose',time:10,pose:rest}});
  streams[0].track.ended();
  assert.equal(camera.read(32),null);
  assert.ok(closed&&old.terminated&&camera.active);
  assert.deepEqual(sent,[]);
  assert.equal(video.srcObject,streams[2]);
  streams[2].track.ended();
  assert.ok(!camera.active&&workers[1].terminated);
});

test('A stalled worker load or missing result triggers fallback, which can be cancelled',async t=>{
  const {camera,video,workers}=mockCamera(t);
  await camera.start();
  camera.read(performance.now()+21000);
  assert.ok(workers[0].terminated);
  camera.stop();
  await camera.start();
  workers[1].onmessage({data:{type:'ready'}});
  video.next(10);
  await Promise.resolve();
  camera.read(2550);
  assert.ok(workers[1].terminated);
  assert.equal(video.next,null);
  camera.stop();
});
