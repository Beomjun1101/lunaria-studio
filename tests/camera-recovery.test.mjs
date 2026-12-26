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

async function setup(t,id='front-01',autoStart=true){
  t.mock.timers.enable({apis:['setTimeout','setInterval','Date']});
  const video={currentTime:0,readyState:3,async play(){}};
  const modes=[],messages=[],requests=[],streams=[];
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
  const camera=createCamera(video,(mode,message)=>{modes.push(mode);messages.push(message);});
  t.after(()=>camera.stop());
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
  if(autoStart){
    await camera.start();
    await advance(100);
    assert.equal(modes.at(-1),'live');
  }
  return {camera,device,requests,streams,video,modes,messages,advance,hold,document,window,workers};
}

test('Initial permission wait expires once, settles start and never revives a late camera',async t=>{
  const {camera,device,requests,video,modes,messages}=await setup(t,undefined,false);
  camera.setCalibrationAvatar('pingttuk');
  const open=device.open,pending=Promise.withResolvers();
  device.open=()=>pending.promise;
  const starting=camera.start();
  await camera.start();
  t.mock.timers.tick(29999);
  assert.equal(camera.active,true);
  assert.equal(requests.length,1);
  t.mock.timers.tick(1);
  await starting;
  assert.equal(camera.active,false);
  assert.match(messages.at(-1),/30초.*카메라 권한.*다시 연결/);
  t.mock.timers.tick(60000);
  assert.equal(requests.length,1);
  assert.deepEqual(modes,['starting','off']);
  device.open=open;
  await camera.start();
  const live=video.srcObject;
  const late=await open();
  pending.resolve(late);
  await flush();
  assert.ok(late.track.stopped);
  assert.equal(video.srcObject,live);
  assert.equal(live.track.readyState,'live');
  assert.equal(camera.guide.count,10);
  assert.equal(requests.length,2);
  assert.ok(requests.every(req=>req.audio===false));
});

test('Cancelling a pending first start does not duplicate an unanswered permission prompt',async t=>{
  const {camera,device,requests,video,messages,advance}=await setup(t,undefined,false);
  const open=device.open,pending=Promise.withResolvers();
  device.permission='prompt';
  device.open=()=>pending.promise;
  const starting=camera.start();
  camera.stop();
  await starting;
  await camera.start();
  assert.equal(requests.length,1);
  assert.match(messages.at(-1),/이전 카메라 권한 요청/);
  assert.equal(camera.active,false);
  const late=await open();
  pending.resolve(late);
  await flush();
  assert.ok(late.track.stopped);
  assert.ok(!video.srcObject);
  device.permission='granted';
  device.open=open;
  await camera.start();
  await advance(100);
  assert.equal(requests.length,2);
  assert.equal(video.srcObject.track.readyState,'live');
});

test('A late initial grant leaves a fresh playback window and no timer after success',async t=>{
  const {camera,device,requests,video,modes}=await setup(t,undefined,false);
  const open=device.open,pending=Promise.withResolvers(),playing=Promise.withResolvers();
  device.open=()=>pending.promise;
  video.play=()=>playing.promise;
  const starting=camera.start();
  t.mock.timers.tick(29999);
  pending.resolve(await open());
  await flush();
  t.mock.timers.tick(29999);
  assert.equal(camera.active,true);
  assert.equal(camera.waitReason,'웹캠 영상 재생 대기 중');
  playing.resolve();
  await starting;
  t.mock.timers.tick(60000);
  assert.equal(modes.at(-1),'loading');
  assert.equal(camera.active,true);
  assert.equal(requests.length,1);
});

test('A stalled initial play releases the track and a late rejection cannot stop a manual retry',async t=>{
  const {camera,requests,video,streams,messages,modes,advance}=await setup(t,undefined,false);
  const play=video.play,stuck=Promise.withResolvers();
  video.play=()=>stuck.promise;
  const starting=camera.start();
  await flush();
  t.mock.timers.tick(30000);
  await starting;
  assert.match(messages.at(-1),/30초.*영상 재생.*다시 연결/);
  assert.equal(camera.active,false);
  assert.ok(streams[0].track.stopped);
  assert.equal(video.srcObject,null);
  video.play=play;
  await camera.start();
  stuck.reject(failure('AbortError'));
  streams[0].track.disconnect();
  await advance(1000);
  assert.equal(modes.at(-1),'live');
  assert.equal(video.srcObject,streams[1]);
  assert.equal(requests.length,2);
});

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

async function reachSmileStep(t){
  const session=await setup(t);
  const {camera,hold}=session;
  camera.setCalibrationAvatar('maltese');
  camera.beginGuide();
  const front={...rest,yaw:.105,jaw:.06,eyeMeasured:true};
  for(const pose of [front,{...front,yaw:front.yaw-.32},{...front,yaw:.69},
    {...front,closedL:.74,closedR:.81},{...front,closedL:.94},{...front,closedR:.9},
    {...front,cheekSignal:.444},{...front,cheekSignal:.476},
    {...front,jaw:.38}])await hold(pose);
  assert.equal(camera.guide.step,'smile');
  assert.equal(camera.guide.index,10);
  return {...session,front,smiling:{...front,smile:.74}};
}

test('Recovery during the last Maltese hold resets progress but keeps the validated vowel',async t=>{
  const {camera,device,streams,advance,hold,front,smiling}=await reachSmileStep(t);
  device.pose=smiling;
  await advance(150);
  assert.ok(camera.guide.progress>0&&camera.guide.progress<1);
  streams[0].track.disconnect();
  assert.equal(camera.guide.step,'smile');
  assert.equal(camera.guide.progress,0);
  await hold(front);
  assert.equal(streams.length,2);
  assert.equal(camera.guide.step,'smile');
  assert.equal(camera.guide.progress,0);
  assert.equal(camera.captureCalibration(),null);
  await hold(smiling);
  assert.equal(camera.guide.step,'done');
  assert.ok(Math.abs((await hold({...front,jaw:.38})).jaw-.95)<.025);
});

test('Same-camera recovery keeps the Maltese calibration without replaying the last smile',async t=>{
  const {camera,streams,hold,front,smiling}=await reachSmileStep(t);
  await hold(smiling);
  assert.equal(camera.guide.step,'done');
  const saved=camera.captureCalibration();
  assert.ok(saved);
  camera.cancelGuide();
  assert.ok((await hold(smiling)).smile>.9);
  streams[0].track.disconnect();
  const neutral=await hold(front);
  assert.equal(streams.length,2);
  assert.equal(camera.guide,null);
  assert.deepEqual(camera.captureCalibration(),saved);
  assert.equal(neutral.smile,0);
  assert.ok((await hold(smiling)).smile>.9);
  assert.ok((await hold({...front,cheekSignal:.476})).puff>.88);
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
