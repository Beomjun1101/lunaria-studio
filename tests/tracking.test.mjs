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

test('At 8–15 Hz fresh hands remain visible from one result to the next',()=>{
  for(const hz of [8,10,12,15]){
    const filter=new TrackingFilter();
    const period=1000/hz;
    for(let i=0;i<12;i++){
      const captured=i*period,arrival=captured+125;
      filter.push({...rest,closedL:.9,hands:[hand(-.5+i*.03,-1),null]},captured,arrival);
      for(let t=arrival;t<arrival+period;t+=interval)assert.ok(filter.read(t)?.hands[0]);
      assert.equal(filter.read(arrival).closedL,1);
      assert.equal(filter.read(arrival+period-.01).hands[0].y,.7);
      assert.equal(filter.calibrate(arrival),true);
    }
    const end=11*period+125;
    assert.deepEqual(filter.read(end+161).hands,[null,null]);
    assert.equal(filter.read(end+481),null);
    filter.push({...rest,hands:[hand(-.2),null]},end+500,end+2200);
    assert.equal(filter.read(end+2200),null);
  }
});

test('At 32 fps, delayed 8–20 Hz head and hand samples keep moving without an extra frame of lag',()=>{
  for(const [periods,delays] of [[[125],[125]],[[50],[50]],[[50,95,61,125,73],[55,83,72,53,65]]]){
    for(const speed of [.14,1.1,2.1]){
      const filter=new TrackingFilter(),frames=[];
      let capture=0,index=0;
      for(let t=0;t<=Math.min(3000,900/speed)+delays[0];t+=interval){
        while(capture+delays[index%delays.length]<=t){
          const x=capture*speed/1000;
          filter.push({...rest,yaw:x/1.95,hands:[hand(x),null]},capture,capture+delays[index%delays.length]);
          capture+=periods[index%periods.length];
          index++;
        }
        if(t<delays[0]+215)continue;
        const pose=filter.read(t);
        frames.push([pose.yaw,pose.hands[0].x,t]);
      }
      for(const k of [0,1]){
        // A constant-speed sweep should travel nearly the same distance
        // on every display tick, including those between measurements.
        const step=speed*interval/1000;
        const errors=frames.slice(1).map((f,i)=>(f[k]-frames[i][k])/step-1);
        const rms=Math.sqrt(errors.reduce((sum,e)=>sum+e*e,0)/errors.length);
        assert.ok(rms<.34,`speed ${speed}, channel ${k}, RMS step error ${rms}`);
        const lag=frames.reduce((sum,f)=>sum+f[2]-1000*f[k]/speed,0)/frames.length;
        assert.ok(lag>=0&&lag<=Math.max(...delays)+5,`average lag ${lag} ms`);
      }
    }
  }
});

test('Prediction is bounded on a stalled turn, and a measured blink bypasses motion smoothing',()=>{
  const f=new TrackingFilter();
  const sample=(x,closedL=0)=>({...rest,eyeMeasured:true,closedL,yaw:x/1.95,hands:[hand(x),null]});
  f.push(sample(0),0,80);
  f.push(sample(.4,1),100,180);
  f.push(sample(.44),125,205);
  assert.equal(f.read(215).closedL,1);
  const stalled=f.read(325);
  assert.ok(stalled.closedL<.05);
  for(const x of [stalled.yaw,stalled.hands[0].x])assert.ok(x>=.44&&x<.72);
  f.push(sample(.44),250,330);
  assert.equal(f.read(390).hands[0].x,.44);
});

test('Recalibration with shoulders out of view waits for a new neutral pose',()=>{
  const f=new TrackingFilter();
  f.push({...rest,shoulders:{roll:.1,shift:0,height:1}},0);
  f.push({...rest},195);
  assert.ok(f.calibrate(200));
  assert.equal(f.read(205).shoulderTilt,undefined);
  f.push({...rest,shoulders:{roll:.3,shift:.1,height:1}},240);
  assert.equal(f.read(242).shoulderTilt,0);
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
  // A lost face no longer suppresses visible hand landmarks.
  const covered=step(38);
  assert.ok(covered.hands.every(Boolean));
  assert.equal(covered.jaw,0);
  handResult=undefined;
  assert.equal(step(39),null);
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
  let now=0;
  install('performance',{now:()=>now});
  const newStream=()=>{
    const track={addEventListener(name,fn){this[name]=fn;},stop(){this.stopped=true;}};
    const stream={track,getTracks:()=>[track],getVideoTracks:()=>[track]};
    streams.push(stream);
    return stream;
  };
  const video={
    play:async()=>{},readyState:3,currentTime:0,
    requestVideoFrameCallback(fn){this.next=(time,meta)=>{now=time;fn(time,meta);};return 1;},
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
  await Promise.resolve();
  assert.deepEqual(sent,[10,40]);
  video.currentTime=.06;
  video.next(70);
  await Promise.resolve();
  worker.onmessage({data:{type:'pose',time:10,pose:rest}});
  video.currentTime=.09;
  video.next(102); // a duplicate result must not unlock the busy worker
  await Promise.resolve();
  worker.onmessage({data:{type:'pose',time:70,pose:rest}});
  assert.deepEqual(sent,[10,40]);
  worker.onmessage({data:{type:'pose',time:40,pose:rest}});
  await Promise.resolve();
  worker.onmessage({data:{type:'pose',time:102,pose:rest}});
  video.readyState=1;
  assert.equal(camera.read(620),null);
  assert.deepEqual(sent,[10,40,102]);
  camera.stop();
  assert.equal(video.next,null);
  assert.ok(streams[0].track.stopped&&worker.terminated&&!camera.active);
  assert.deepEqual(modes,['starting','loading','live','looking','off']);
});

test('A busy worker samples just the newest frame, skipping duplicates and stale responses',async t=>{
  const copies=[];
  const {camera,video,workers,sent}=mockCamera(t,async source=>{
    copies.push(source.currentTime);
    return {close(){}};
  });
  await camera.start();
  const [worker]=workers;
  worker.onmessage({data:{type:'ready'}});
  for(let i=1;i<=6;i++){
    video.currentTime=i/32;
    video.next(i*interval,{mediaTime:video.currentTime});
    await Promise.resolve();
  }
  assert.deepEqual(copies,[1/32]);
  const nodes={hands:[]};
  worker.onmessage({data:{type:'pose',time:interval,pose:Object.freeze({...rest,nodes})}});
  await Promise.resolve();
  assert.equal(camera.nodes(6*interval),nodes);
  assert.ok(!('nodes' in camera.read(6*interval)));
  assert.deepEqual(copies,[1/32,6/32]);
  assert.deepEqual(sent,[interval,6*interval]);
  video.currentTime=6.1/32;
  video.next(7*interval,{mediaTime:6/32});
  worker.onmessage({data:{type:'pose',time:6*interval,pose:rest}});
  await Promise.resolve();
  assert.equal(copies.length,2);
  video.currentTime=8/32;
  video.next(8*interval,{mediaTime:8/32});
  await Promise.resolve();
  video.currentTime=9/32;
  video.next(9*interval,{mediaTime:9/32});
  camera.stop();
  worker.onmessage({data:{type:'pose',time:8*interval,pose:rest}});
  await Promise.resolve();
  assert.deepEqual(copies,[1/32,6/32,8/32]);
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

test('Sustained worker load reduces inference size without reopening the webcam',async t=>{
  const options=[];
  const {camera,video,workers,streams}=mockCamera(t,async(source,opts)=>{
    options.push(opts);
    return {close(){}};
  });
  video.videoWidth=1280;
  video.videoHeight=720;
  await camera.start();
  const [worker]=workers;
  worker.onmessage({data:{type:'ready'}});
  for(let i=0;i<10;i++){
    video.currentTime=(i+1)/10;
    video.next(100*i,{mediaTime:video.currentTime});
    await Promise.resolve();
    if(i)worker.onmessage({data:{type:'pose',time:100*(i-1),pose:rest}});
    await Promise.resolve();
  }
  assert.equal(options[0],undefined);
  assert.deepEqual(options.at(-1),{resizeWidth:864,resizeHeight:486,resizeQuality:'low'});
  assert.equal(streams.length,1);
  assert.equal(video.videoWidth,1280);
  assert.ok(camera.active);
  camera.stop();
});

test('Sustained severe load reduces fresh bitmaps only while facial detail is sufficient',async t=>{
  const options=[];
  const {camera,video,workers,streams,sent}=mockCamera(t,async(source,opts)=>{
    options.push(opts);
    return {close(){}};
  });
  video.videoWidth=1280;
  video.videoHeight=720;
  await camera.start();
  const [worker]=workers;
  worker.onmessage({data:{type:'ready'}});
  let now=0;
  video.next(now,{mediaTime:0});
  const reply=async(lag,width=.24,yaw=0)=>{
    await new Promise(setImmediate);
    assert.equal(sent.at(-1),now);
    const pose={...rest,yaw,nodes:{face:width?{width}:null}};
    const time=now;
    now+=lag;
    video.currentTime=now/1000;
    video.next(now,{mediaTime:video.currentTime});
    worker.onmessage({data:{type:'pose',time,pose}});
    return options.at(-1);
  };
  assert.equal(await reply(320),undefined);
  assert.equal(await reply(306),undefined);
  assert.deepEqual(await reply(370),{resizeWidth:640,resizeHeight:360,resizeQuality:'low'});
  assert.equal((await reply(300,.13)).resizeWidth,864);
  assert.equal((await reply(300,.18,.8)).resizeWidth,864);
  assert.equal((await reply(300,0)).resizeWidth,864);
  assert.equal((await reply(300)).resizeWidth,640);
  for(let i=0;i<6;i++)await reply(72);
  assert.equal(options.at(-1).resizeWidth,864);
  for(let i=0;i<24;i++)await reply(32);
  assert.equal(options.at(-1),undefined);
  assert.equal(streams.length,1);
  camera.stop();
});

test('A yaw sweep survives missing, non-finite and briefly reset transform matrices',()=>{
  for(const dir of [-1,1]){
    const d=new Detector();
    for(let i=0;i<45;i++){
      const yaw=dir*.67*Math.sin(i*Math.PI/44),c=Math.cos(yaw),s=Math.sin(yaw);
      const points=Array.from({length:478},()=>({x:.5,y:.43,z:0}));
      for(const [j,a] of [[234,-.16],[454,.16],[33,-.092],[133,-.046],[362,.046],[263,.092]]){
        points[j]={x:.5+c*a,y:.42,z:-s*a};
      }
      const data=[c,0,s,0,0,1,0,0,-s,0,c,0,0,0,0,1];
      if(i===16)data[8]=NaN;
      if(i===20){data[8]=0;data[10]=1;}
      const face={faceLandmarks:[points],facialTransformationMatrixes:i%4===3?[]:[{data}]};
      const pose=d.infer({width:960,height:540},i*32,{face,hands:{}});
      assert.ok(!pose.occluded&&Math.abs(pose.yaw-yaw)<.001);
      assert.ok(Number.isFinite(pose.pitch+pose.roll));
    }
  }
});

test('Face inference keeps priority when palms are absent, active hands retain cadence',()=>{
  let faces=0,hands=0,visible=false;
  const detector=new Detector({detectForVideo(){faces++;}},{detectForVideo(){
    hands++;return {landmarks:visible?[[]]:[]};
  }});
  detector.loaded=true;
  for(let n=0;n<32;n++)detector.scan({},n*interval);
  assert.equal(faces,32);
  assert.ok(hands>=9&&hands<=13);
  visible=true;
  for(let n=32;n<36;n++)detector.scan({},n*interval);
  const before=hands;
  for(let n=36;n<46;n++)detector.scan({},n*interval);
  assert.equal(hands-before,10);
});

test('A missed blink peak is latched for two display ticks, then fully released',()=>{
  for(const dt of [32,64,125]){
    const f=new TrackingFilter();
    const open={...rest,eyeMeasured:true};
    f.push(open,0);
    f.push({...open,closedL:.58,closedR:.65},dt);
    if(dt<64)f.push(open,2*dt);
    for(const after of [30,62]){
      const p=f.read(dt+after);
      assert.equal(p.closedL,1);
      assert.equal(p.closedR,1);
    }
    f.push(open,2*dt);
    f.push(open,3*dt);
    assert.ok(f.read(3*dt+80).closedL<.02);
  }
});
