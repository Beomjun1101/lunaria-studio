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
  async function frame(time){
    now=time;
    video.currentTime=time/1000;
    video.next?.(time,{mediaTime:video.currentTime});
    await tick();
  }
  return {camera,video,streams,workers,detectors,frame};
}

test('Only confirmed tongue motion leaves capture, and switching off discards an in-flight signal',async()=>{
  const {camera,workers,frame}=harness();
  camera.setCalibrationAvatar('maltese');
  await camera.start();
  const [worker]=workers;
  worker.reply({type:'ready'});
  assert.equal(worker.messages.at(-1).enabled,true);
  camera.cancelGuide();
  const pose={...sample('front'),jaw:.16,tongueSignal:.92,nodes:{detail:{jaw:.16}}};
  for(let i=1;i<=9;i++){
    await frame(32*i);
    worker.reply({type:'pose',time:32*i,pose});
    const result=camera.read(32*i);
    assert.ok(!('tongueSignal' in result));
    assert.ok(!JSON.stringify(camera.nodes(32*i)).includes('tongueSignal'));
    if(i===1)assert.equal(result.tongue,0);
    if(i===9){
      assert.ok(result.tongue>.9);
      assert.ok(camera.nodes(32*i).detail.tongue>.9);
    }
  }
  await frame(320);
  camera.setTongueEnabled(false);
  assert.equal(worker.messages.at(-1).enabled,false);
  worker.reply({type:'pose',time:320,pose});
  assert.equal(camera.read(320).tongue,0);
  assert.equal(camera.tongueState,undefined);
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
