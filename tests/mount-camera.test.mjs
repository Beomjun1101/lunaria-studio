import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {FPS,interval} from '../studio/clock.js';
import {rest,clamp,ease,lerp} from '../studio/physics.js';

// Use the real camera loop and worker with in-memory models. No permissions,
// devices, network connections or WASM are required for these lifecycle tests.
const source=file=>readFileSync(new URL('../studio/'+file,import.meta.url),'utf8')
  .replace("import('./detector.js')",'Promise.resolve(models)');
const cameraSource=source('camera.js').replace(/^import .*;$/gm,'').replaceAll('export ','')
  .replaceAll('import.meta.url','"file:///studio/camera.js"');
const sample=mount=>({...rest,nodes:{mount},hands:[{x:mount==='lap'?-.5:.5,y:.7,angle:0},null]});
const tick=()=>new Promise(setImmediate);

function harness(local=false){
  let now=0;
  const streams=[],workers=[],detectors=[];
  const video={
    readyState:3,currentTime:0,async play(){},
    requestVideoFrameCallback(fn){this.next=fn;return 1;},
    cancelVideoFrameCallback(){this.next=null;}
  };
  const navigator={mediaDevices:{async getUserMedia(){
    const track={addEventListener(){},stop(){this.stopped=true;}};
    const stream={track,getTracks:()=>[track],getVideoTracks:()=>[track]};
    streams.push(stream);
    return stream;
  }}};
  class Worker {
    constructor(){workers.push(this);this.messages=[];}
    postMessage(data){this.messages.push(data);}
    reply(data){this.onmessage({data});}
    terminate(){this.terminated=true;}
  }
  const models={async prepare(){
    const detector={
      setMount(mount){this.mount=mount;},
      infer(){return sample(this.mount);},
      release(){this.released=true;}
    };
    detectors.push(detector);
    return detector;
  }};
  const bitmap=async()=>({close(){}});
  const createCamera=runInNewContext(cameraSource+'\ncreateCamera',{
    FPS,interval,rest,clamp,ease,lerp,URL,models,navigator,Worker,console,
    performance:{now:()=>now},createImageBitmap:bitmap,
    window:local?{}:{OffscreenCanvas:true,createImageBitmap:bitmap,Worker}
  });
  const camera=createCamera(video,()=>{});
  async function frame(time,metadata,currentTime=time/1000){
    now=time;
    video.currentTime=currentTime;
    video.next?.(time,metadata??{mediaTime:video.currentTime});
    await tick();
  }
  return {camera,video,streams,workers,detectors,frame};
}

for(const counted of [true,false]){
  test(counted?'Increasing presentedFrames keeps all 100 fresh frames when mediaTime stays zero':
    'An advancing video clock restores full camera cadence when mediaTime stays zero without a frame count',async t=>{
    const {camera,workers,frame}=harness();
    camera.setFaceOnly(true);
    await camera.start();
    t.after(()=>camera.stop());
    const [worker]=workers;
    worker.reply({type:'ready'});
    const accepted=[];
    for(let i=1;i<=100;i++){
      const time=i*interval;
      await frame(time,counted?{mediaTime:0,presentedFrames:i}:{mediaTime:0});
      camera.read(time);
      await tick();
      if(worker.messages.at(-1)?.time!==time)continue;
      worker.reply({type:'pose',time,pose:rest});
      assert.equal(camera.lastFace,time);
      accepted.push(time);
    }
    if(counted)assert.equal(accepted.length,100);
    else{
      assert.ok(accepted.length>=70,`Only ${accepted.length}/100 frames processed`);
      assert.ok(accepted[1]-accepted[0]<=140+2*interval,'Recovery took too long');
    }
    assert.equal(accepted.length,worker.messages.filter(m=>m.frame).length);
    assert.ok(camera.read(100*interval));
    assert.equal(camera.guide.step,'left');
  });
}

test('The latest pending frame survives a frozen mediaTime and repeated callbacks do not duplicate it',async t=>{
  const {camera,workers,frame}=harness();
  await camera.start();
  t.after(()=>camera.stop());
  const [worker]=workers;
  worker.reply({type:'ready'});
  const sent=()=>worker.messages.filter(m=>m.frame).map(m=>m.time);
  await frame(32,{mediaTime:0,presentedFrames:1});
  await frame(64,{mediaTime:0,presentedFrames:2});
  await frame(96,{mediaTime:0,presentedFrames:3});
  assert.deepEqual(sent(),[32]);
  worker.reply({type:'pose',time:32,pose:rest});
  await tick();
  assert.deepEqual(sent(),[32,96]);
  worker.reply({type:'pose',time:96,pose:rest});
  await frame(104,{mediaTime:0,presentedFrames:3},.096);
  assert.deepEqual(sent(),[32,96]);
  await frame(128,{mediaTime:0,presentedFrames:4});
  assert.deepEqual(sent(),[32,96,128]);
});

test('A poll before the first callback does not suppress later presented frames at a fixed playhead',async t=>{
  const {camera,workers,frame}=harness();
  await camera.start();
  t.after(()=>camera.stop());
  const [worker]=workers;
  worker.reply({type:'ready'});
  camera.read(0);
  await tick();
  worker.reply({type:'pose',time:0,pose:null});
  await frame(32,{mediaTime:0,presentedFrames:1},0);
  await frame(64,{mediaTime:0,presentedFrames:2},0);
  assert.deepEqual(worker.messages.filter(m=>m.frame).map(m=>m.time),[0,64]);
});

test('A frozen playhead falls back to the decoder count without inventing new guide samples',async t=>{
  const {camera,video,workers,frame}=harness();
  let totalVideoFrames=1;
  video.getVideoPlaybackQuality=()=>({totalVideoFrames});
  await camera.start();
  t.after(()=>camera.stop());
  const [worker]=workers;
  worker.reply({type:'ready'});
  for(let i=1;i<=60;i++){
    const time=i*interval;
    if(i>36)totalVideoFrames++;
    await frame(time,{mediaTime:0,presentedFrames:1},0);
    camera.read(time);
    await tick();
    if(worker.messages.at(-1)?.time===time)worker.reply({type:'pose',time,pose:rest});
    if(i===36){
      assert.equal(worker.messages.filter(m=>m.frame).length,1);
      assert.equal(camera.guide.step,'front');
      assert.equal(camera.waitReason,'새 프레임 대기 중');
    }
  }
  assert.equal(worker.messages.filter(m=>m.frame).length,25);
  assert.equal(camera.guide.step,'left');
});

test('An in-flight legacy worker signal cannot revive a removed expression',async()=>{
  const {camera,workers,frame}=harness();
  camera.setCalibrationAvatar('maltese');
  await camera.start();
  const [worker]=workers;
  worker.reply({type:'ready'});
  camera.cancelGuide();
  const pose={...sample('front'),jaw:.16,tongueSignal:.92,tongue:1,nodes:{detail:{jaw:.16}}};
  for(let i=1;i<=9;i++){
    await frame(32*i);
    worker.reply({type:'pose',time:32*i,pose});
    const result=camera.read(32*i);
    assert.ok(result.jaw>0);
    assert.ok(!('tongueSignal' in result));
    assert.ok(!('tongue' in result));
    assert.ok(!('tongue' in camera.nodes(32*i).detail));
  }
  assert.ok(!worker.messages.some(m=>m.type==='tongue'));
  camera.stop();
});

test('Switching a live camera drops the old pose and in-flight result without reopening the device',async()=>{
  const {camera,video,streams,workers,frame}=harness();
  await camera.start();
  const [worker]=workers;
  assert.equal(worker.messages[0].type,'load');
  assert.equal(worker.messages[0].mount,'front');
  worker.reply({type:'ready'});
  await frame(32);
  worker.reply({type:'pose',time:32,pose:sample('front')});
  assert.equal(camera.nodes(32).mount,'front');
  assert.equal(camera.read(32).hands[0].x,.5);
  await frame(64);
  await frame(78); // Queued behind the in-flight frame when the profile changes.
  assert.equal(worker.messages.at(-1).time,64);
  camera.setMount('lap');
  assert.equal(worker.messages.at(-1).type,'mount');
  assert.equal(worker.messages.at(-1).mount,'lap');
  assert.equal(camera.nodes(79),null);
  worker.reply({type:'pose',time:64,pose:sample('front')});
  await tick();
  assert.ok(!worker.messages.some(message=>message.time===78));
  assert.equal(camera.read(80),null);
  assert.equal(camera.nodes(80),null);
  await frame(96);
  assert.equal(worker.messages.at(-1).time,96);
  worker.reply({type:'pose',time:96,pose:sample('lap')});
  assert.equal(camera.read(96).hands[0].x,-.5);
  assert.equal(camera.nodes(96).mount,'lap');
  assert.equal(streams.length,1);
  assert.equal(workers.length,1);
  assert.equal(video.srcObject,streams[0]);
  assert.ok(!streams[0].track.stopped);
  camera.stop();
  assert.ok(worker.terminated && streams[0].track.stopped);
  await camera.start();
  assert.equal(workers[1].messages[0].mount,'lap');
  camera.stop();
});

test('Selecting a mount before camera access and during worker load uses the latest selection',async()=>{
  const {camera,workers}=harness();
  camera.setMount('lap');
  assert.equal(workers.length,0);
  await camera.start();
  const [worker]=workers;
  assert.equal(worker.messages[0].mount,'lap');
  camera.setMount('front');
  worker.reply({type:'ready'});
  assert.equal(worker.messages.at(-1).type,'mount');
  assert.equal(worker.messages.at(-1).mount,'front');
  camera.stop();
});

test('A change while models load cannot be overwritten by the original worker request',async()=>{
  const replies=[],detector={setMount(mount){this.mount=mount;}};
  const self={postMessage:data=>replies.push(data)};
  const {promise,resolve}=Promise.withResolvers();
  runInNewContext(source('tracking-worker.js'),{self,models:{prepare:()=>promise},clearTimeout,setTimeout});
  const loading=self.onmessage({data:{type:'load',mount:'front'}});
  await tick();
  await self.onmessage({data:{type:'mount',mount:'lap'}});
  resolve(detector);
  await loading;
  assert.equal(replies.at(-1).type,'ready');
  assert.equal(detector.mount,'lap');
  await self.onmessage({data:{type:'mount',mount:'front'}});
  assert.equal(detector.mount,'front');
});

test('Local inference applies the selected mount on load, live changes and reconnect',async()=>{
  const {camera,streams,detectors,frame}=harness(true);
  camera.setMount('lap');
  await camera.start();
  await frame(32);
  assert.equal(camera.read(32).hands[0].x,-.5);
  assert.equal(camera.nodes(32).mount,'lap');
  camera.setMount('front');
  assert.equal(camera.nodes(33),null);
  await frame(64);
  assert.equal(camera.read(64).hands[0].x,.5);
  assert.equal(camera.nodes(64).mount,'front');
  assert.equal(streams.length,1);
  assert.equal(detectors.length,1);
  camera.stop();
  assert.ok(detectors[0].released);
  await camera.start();
  assert.equal(detectors[1].mount,'front');
  camera.stop();
});

test('Worker failure carries the selected mount into local inference on the same stream',async()=>{
  const {camera,workers,streams,detectors,frame}=harness();
  await camera.start();
  const [worker]=workers;
  worker.reply({type:'ready'});
  await frame(32);
  camera.setMount('lap');
  worker.reply({type:'error'});
  await tick();
  assert.ok(worker.terminated);
  assert.equal(detectors[0].mount,'lap');
  await frame(64);
  assert.equal(camera.read(64).hands[0].x,-.5);
  worker.reply({type:'pose',time:32,pose:sample('front')});
  assert.equal(camera.nodes(65).mount,'lap');
  assert.equal(streams.length,1);
  camera.stop();
});
