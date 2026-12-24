import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {FPS,interval} from '../studio/clock.js';
import {rest,clamp,ease,lerp} from '../studio/physics.js';

// Run the real camera session and calibration against local, synthetic
// observations. Neither the machine's cameras nor its clock are used.
const source=readFileSync(new URL('../studio/camera.js',import.meta.url),'utf8')
  .replace(/^import .*;$/gm,'').replaceAll('export ','')
  .replaceAll('import.meta.url','"file:///studio/camera.js"')
  .replace("import('./detector.js')",'Promise.resolve(models)');
const flush=()=>new Promise(setImmediate);
const failure=name=>Object.assign(new Error(name),{name});

async function setup(t,id='front-01'){
  t.mock.timers.enable({apis:['setTimeout','setInterval','Date']});
  const video={currentTime:0,readyState:3,async play(){}};
  const modes=[],requests=[],streams=[];
  const device={id,permission:'granted',pose:{...rest},async open(){
    const track=new EventTarget();
    const deviceId=device.id;
    track.getSettings=()=>({deviceId});
    track.readyState='live';
    track.stop=()=>{track.readyState='ended';track.stopped=true;};
    track.disconnect=()=>{track.readyState='ended';track.dispatchEvent(new Event('ended'));};
    const stream={track,getTracks:()=>[track],getVideoTracks:()=>[track]};
    streams.push(stream);
    return stream;
  }};
  const navigator={
    permissions:{query:async()=>({state:await device.permission})},
    mediaDevices:{async getUserMedia(options){
      requests.push(options);
      return device.open();
    }}
  };
  const models={prepare:async()=>({setMount(){},infer:()=>device.pose,release(){}})};
  const workers=[];
  class Worker {
    constructor(){workers.push(this);}
    postMessage(){}
    terminate(){this.terminated=true;}
  }
  const window={setTimeout,clearTimeout,setInterval,clearInterval,Worker,createImageBitmap:true};
  const document={hidden:false,visibilityState:'visible'};
  const createCamera=runInNewContext(source+'\ncreateCamera',{
    rest,clamp,ease,lerp,FPS,interval,navigator,window,models,console,Date,
    document,...window,URL,performance:{now:Date.now}
  });
  const camera=createCamera(video,mode=>modes.push(mode));
  t.after(()=>camera.stop());
  await camera.start();
  async function advance(ms,frozen=false){
    let pose;
    for(let elapsed=0;elapsed<ms;elapsed+=50){
      t.mock.timers.tick(50);
      await flush();
      if(!frozen&&video.srcObject)video.currentTime+=.05;
      pose=camera.read(Date.now());
    }
    await flush();
    return pose;
  }
  async function hold(pose){
    device.pose=pose;
    return advance(800);
  }
  await advance(100);
  assert.equal(modes.at(-1),'live');
  return {camera,device,requests,streams,video,modes,advance,hold,document,window,workers};
}

test('A disconnected track returns to the same camera and resumes the current guide step',async t=>{
  const {camera,device,requests,streams,video,modes,advance,hold}=await setup(t);
  await hold(rest);
  assert.equal(camera.guide.step,'left');
  device.pose={...rest,yaw:-.4};
  await advance(150);
  assert.ok(camera.guide.progress>0);
  device.pose=rest;
  const old=streams[0].track;
  old.disconnect();
  await flush();
  assert.equal(camera.active,true);
  assert.equal(modes.at(-1),'reconnecting');
  assert.equal(camera.guide.step,'left');
  assert.equal(camera.guide.progress,0);
  await advance(1000);
  assert.equal(requests.length,2);
  assert.equal(requests[1].video.deviceId.exact,'front-01');
  assert.equal(requests[1].audio,false);
  assert.equal(video.srcObject,streams[1]);
  assert.equal(camera.guide.step,'left');
  assert.equal(modes.at(-1),'live');
  old.disconnect();
  await hold({...rest,yaw:-.4});
  assert.equal(camera.guide.step,'right');
  assert.equal(requests.length,2);
  assert.equal(video.srcObject,streams[1]);
});

test('Recovery preserves the actual seven-step calibration including asymmetric turns and jaw gain',async t=>{
  const {camera,streams,hold}=await setup(t);
  camera.beginGuide();
  const front={...rest,yaw:.105,jaw:.06,eyeMeasured:true};
  const left={...front,yaw:front.yaw-.32},open={...front,jaw:.38};
  for(const pose of [front,left,{...front,yaw:.69},{...front,closedL:.74,closedR:.81},
    front,open,{...front,smile:.74}])await hold(pose);
  assert.equal(camera.guide.step,'done');
  streams[0].track.disconnect();
  await hold(left);
  assert.equal(streams.length,2);
  assert.equal(camera.guide.step,'done');
  const turned=await hold(left);
  assert.ok(Math.abs(turned.yaw+.92)<.025);
  const speaking=await hold(open);
  assert.ok(Math.abs(speaking.yaw)<.025);
  assert.ok(Math.abs(speaking.jaw-.95)<.025);
});

async function reachTongueStep(t){
  const session=await setup(t);
  const {camera,hold}=session;
  camera.setCalibrationAvatar('maltese');
  camera.beginGuide();
  const front={...rest,yaw:.105,jaw:.06,eyeMeasured:true,tongueSignal:0};
  for(const pose of [front,{...front,yaw:front.yaw-.32},{...front,yaw:.69},
    {...front,closedL:.74,closedR:.81},{...front,closedL:.94},{...front,closedR:.9},
    {...front,cheekSignal:.444},{...front,cheekSignal:.476},
    {...front,jaw:.38,tongueSignal:.04},{...front,smile:.74}])await hold(pose);
  assert.equal(camera.guide.step,'tongue');
  assert.equal(camera.tongueState.step,3);
  // A valid tip that the unfitted tracker would reject.
  return {...session,front,tip:{...front,jaw:.25,tongueSignal:.45}};
}

test('Recovery during the last Maltese hold resets progress but keeps the validated vowel',async t=>{
  const {camera,device,streams,advance,hold,front,tip}=await reachTongueStep(t);
  device.pose=tip;
  await advance(150);
  assert.ok(camera.guide.progress>0&&camera.guide.progress<1);
  streams[0].track.disconnect();
  assert.equal(camera.guide.step,'tongue');
  assert.equal(camera.guide.progress,0);
  await hold(front);
  assert.equal(streams.length,2);
  assert.equal(camera.guide.step,'tongue');
  assert.equal(camera.tongueState.step,3);
  assert.equal(camera.guide.progress,0);
  assert.equal(camera.tongueState.fitted,false);
  await hold(tip);
  assert.equal(camera.guide.step,'done');
  assert.equal(camera.tongueState.fitted,true);
});

test('Same-camera recovery after the guide keeps the tongue fit without replaying the expression',async t=>{
  const {camera,streams,hold,front,tip}=await reachTongueStep(t);
  await hold(tip);
  assert.equal(camera.guide.step,'done');
  camera.cancelGuide();
  assert.ok((await hold(tip)).tongue>.9);
  streams[0].track.disconnect();
  assert.equal(camera.tongueState.value,0);
  const neutral=await hold(front);
  assert.equal(streams.length,2);
  assert.equal(camera.guide,null);
  assert.equal(camera.tongueState.fitted,true);
  assert.equal(camera.tongueState.value,0);
  assert.equal(neutral.tongue,0);
  assert.ok((await hold(tip)).tongue>.9);
});

test('Explicit stop cancels a queued retry and late device events cannot turn the camera back on',async t=>{
  const {camera,streams,requests,advance,video}=await setup(t);
  streams[0].track.disconnect();
  await advance(100);
  camera.stop();
  streams[0].track.disconnect();
  await advance(3000);
  assert.equal(requests.length,1);
  assert.equal(camera.active,false);
  assert.equal(video.srcObject,null);
});

test('Stopping during a pending retry releases its late stream without changing a newer connection',async t=>{
  const {camera,streams,requests,advance,device,video}=await setup(t);
  const open=device.open;
  const pending=Promise.withResolvers();
  device.open=()=>pending.promise;
  streams[0].track.disconnect();
  await advance(1200);
  assert.equal(requests.length,2);
  camera.stop();
  device.open=open;
  await camera.start();
  const active=video.srcObject;
  const late=await open();
  pending.resolve(late);
  await advance(100);
  assert.ok(late.track.stopped);
  assert.equal(video.srcObject,active);
  assert.equal(active.track.readyState,'live');
  assert.equal(requests.length,3);
});

for(const [id,permission] of [['','granted'],['front-01','denied'],['front-01','prompt']]){
  test('No automatic camera request with '+(id?'permission '+permission:'an unknown original device'),async t=>{
    const {camera,device,streams,advance,requests}=await setup(t,id);
    device.permission=permission;
    streams[0].track.disconnect();
    await advance(2000);
    assert.equal(requests.length,1);
    assert.equal(camera.active,false);
  });
}

test('A permission error during recovery stops all further attempts',async t=>{
  const {camera,device,streams,advance,requests}=await setup(t);
  device.open=async()=>{throw failure('NotAllowedError');};
  streams[0].track.disconnect();
  await advance(5000);
  assert.equal(requests.length,2);
  assert.equal(camera.active,false);
});

test('A missing camera uses a limited retry budget and never switches to the default camera',async t=>{
  const {camera,device,streams,advance,requests}=await setup(t);
  device.open=async()=>{throw failure('NotFoundError');};
  streams[0].track.disconnect();
  await advance(40000);
  assert.equal(requests.length,7);
  for(const options of requests.slice(1))assert.equal(options.video.deviceId.exact,'front-01');
  assert.equal(camera.active,false);
});

test('A visible, frozen video recovers even when the track has not fired ended',async t=>{
  const {streams,advance,requests,video}=await setup(t);
  await advance(4000,true);
  await advance(1500);
  assert.equal(requests.length,2);
  assert.equal(video.srcObject,streams[1]);
  assert.ok(streams[0].track.stopped);
});

test('Losing a face or briefly stalling does not restart a working camera',async t=>{
  const {camera,device,streams,requests,advance,video}=await setup(t);
  device.pose=null;
  await advance(5000);
  await advance(500,true);
  device.pose=rest;
  const pose=await advance(1000);
  assert.equal(requests.length,1);
  assert.equal(video.srcObject,streams[0]);
  assert.equal(camera.active,true);
  assert.ok(pose);
});

test('A replacement track with an unexpected device ID never reaches the video element',async t=>{
  const {camera,device,streams,requests,advance,video}=await setup(t);
  let plays=0;
  video.play=async()=>{plays++;};
  device.id='other-device';
  streams[0].track.disconnect();
  await advance(2000);
  assert.equal(requests.length,2);
  assert.equal(requests[1].video.deviceId.exact,'front-01');
  assert.equal(plays,0);
  assert.ok(streams[1].track.stopped);
  assert.equal(video.srcObject,null);
  assert.equal(camera.active,false);
});

test('Stopping while permission status is pending prevents any later camera request',async t=>{
  const {camera,device,streams,requests,advance}=await setup(t);
  const permission=Promise.withResolvers();
  device.permission=permission.promise;
  streams[0].track.disconnect();
  await advance(1000);
  camera.stop();
  permission.resolve('granted');
  await advance(2000);
  assert.equal(requests.length,1);
  assert.equal(camera.active,false);
});

test('A hung recovery request times out once and releases a late media stream',async t=>{
  const {camera,device,streams,requests,advance,video}=await setup(t);
  const open=device.open,pending=Promise.withResolvers();
  device.open=()=>pending.promise;
  streams[0].track.disconnect();
  await advance(16000);
  assert.equal(camera.active,false);
  assert.equal(requests.length,2);
  const late=await open();
  pending.resolve(late);
  await flush();
  assert.ok(late.track.stopped);
  assert.equal(video.srcObject,null);
});

test('A browser suspension or platform camera mute does not trigger an automatic restart',async t=>{
  const {camera,document,streams,requests,advance}=await setup(t);
  document.hidden=true;
  await advance(5000,true);
  streams[0].track.muted=true;
  document.hidden=false;
  await advance(5000,true);
  streams[0].track.muted=false;
  await advance(1000);
  assert.equal(requests.length,1);
  assert.equal(camera.active,true);
});

test('A silent replacement worker falls back to local inference on the restored camera',async t=>{
  const {window,workers,streams,requests,advance,modes}=await setup(t);
  window.OffscreenCanvas=true;
  streams[0].track.disconnect();
  await advance(21000);
  assert.equal(workers.length,1);
  assert.ok(workers[0].terminated);
  assert.equal(requests.length,2);
  assert.equal(modes.at(-1),'live');
});
