import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {Detector} from '../studio/detector.js';
import {FPS,interval} from '../studio/clock.js';
import {rest,clamp,ease,lerp} from '../studio/physics.js';

const source=file=>readFileSync(new URL('../studio/'+file,import.meta.url),'utf8')
  .replace("import('./detector.js')",'Promise.resolve(models)');
const loader=source('detector.js').split('const root=')[1].split('export class Detector')[0]
  .replace('import.meta.url','"file:///studio/detector.js"')
  .replace("import('../runtime/vision_bundle.mjs')",'Promise.resolve(mockTasks)').replaceAll('export ','');
function mockModels(){
  const opened=[],closed=[];
  let detector;
  const points=[];
  for(const [i,x,y] of [[234,.34,.4],[454,.66,.4],[362,.535,.4],[263,.595,.4],
    [33,.405,.4],[133,.465,.4],[13,.5,.5],[14,.5,.54]])points[i]={x,y,z:0};
  const model=key=>({createFromOptions(){
    opened.push(key);
    return {close(){closed.push(key);},detectForVideo(){
      if(key!=='face')return {landmarks:[]};
      return {faceLandmarks:[points],faceBlendshapes:[{categories:[
        {categoryName:'eyeBlinkLeft',score:.95},{categoryName:'eyeBlinkRight',score:.95},
        {categoryName:'jawOpen',score:.6}
      ]}]};
    }};
  }});
  const tasks={FilesetResolver:{forVisionTasks(){}},FaceLandmarker:model('face'),
    HandLandmarker:model('hands'),PoseLandmarker:model('pose')};
  const models=runInNewContext('const root='+loader+'\n({prepare,prepareBody})',{mockTasks:tasks,URL,Detector});
  const prepare=models.prepare;
  models.prepare=async options=>detector=await prepare(options);
  return {models,opened,closed,get detector(){return detector;}};
}

test('Face only skips both extra model allocations and preserves face and cheek measurements',async()=>{
  const m=mockModels();
  const d=await m.models.prepare({faceOnly:true});
  assert.deepEqual(m.opened,['face']);
  let disposed=false;
  const cheeks={left:.24,right:.29};
  d.cheekSensor={samplePair:()=>cheeks,dispose(){disposed=true;}};
  d.setMount('lap');
  const p=d.infer({width:640,height:640},100);
  assert.equal(p.nodes.mount,'lap');
  assert.equal(p.nodes.poseAvailable,false);
  assert.ok(p.eyeMeasured&&p.closedL>.95&&p.closedR>.95&&p.jaw>0);
  assert.deepEqual(p.hands,[null,null]);
  assert.deepEqual(p.nodes.arms,[null,null]);
  assert.equal(p.shoulders,null);
  assert.equal(p.cheekSignal,cheeks);
  d.release();
  assert.ok(disposed);
  assert.deepEqual(m.closed,['face']);
  const normal=await m.models.prepare();
  assert.deepEqual(m.opened,['face','face','hands','pose']);
  normal.release();
  assert.deepEqual(m.closed,m.opened);
});

test('Face-only worker loads once without a nested worker and closes each input bitmap',async()=>{
  let children=0,closed=0;
  const m=mockModels(),replies=[];
  const self={postMessage:message=>replies.push(message)};
  runInNewContext(source('tracking-worker.js'),{self,models:m.models,clearTimeout,setTimeout,
    Worker:class {constructor(){children++;}},createImageBitmap(){}});
  const send=data=>self.onmessage({data});
  const load={type:'load',faceOnly:true,mount:'lap'};
  await Promise.all([send(load),send(load)]);
  await send(load);
  assert.deepEqual(m.opened,['face']);
  assert.equal(children,0);
  await send({type:'cheeks',enabled:true});
  assert.ok(m.detector.cheekSensor);
  await send({type:'cheeks',enabled:false});
  assert.equal(m.detector.cheekSensor,null);
  await send({frame:{width:640,height:640,close(){closed++;}},time:140});
  assert.deepEqual(replies.map(r=>r.type),['ready','pose']);
  assert.equal(replies[1].pose.nodes.mount,'lap');
  assert.equal(closed,1);
  m.detector.release();
});

test('Camera mode is captured at start, including worker failure and device retry, and resets on next start',async()=>{
  const m=mockModels(),workers=[],tracks=[],timers=[];
  const navigator={mediaDevices:{async getUserMedia(){
    const track={getSettings:()=>({deviceId:'same'}),addEventListener(type,fn){this[type]=fn;},stop(){this.stopped=true;}};
    tracks.push(track);
    return {getTracks:()=>[track],getVideoTracks:()=>[track]};
  }}};
  class Worker {
    constructor(){this.sent=[];workers.push(this);}
    postMessage(value){this.sent.push(value);}
    terminate(){this.terminated=true;}
  }
  const video={async play(){},currentTime:0,readyState:3};
  const cameraSource=source('camera.js').replace(/^import .*;$/gm,'').replaceAll('export ','')
    .replaceAll('import.meta.url','"file:///studio/camera.js"');
  const make=runInNewContext(cameraSource+'\ncreateCamera',{FPS,interval,rest,clamp,ease,lerp,URL,
    models:m.models,navigator,Worker,console,performance:{now:()=>100},
    setTimeout(fn){return timers.push(fn);},clearTimeout(){},window:{OffscreenCanvas:true,createImageBitmap:true,Worker}});
  const camera=make(video,()=>{});
  assert.equal(camera.faceOnly,false);
  camera.setCalibrationAvatar('maltese');
  camera.setFaceOnly(true);
  const starting=camera.start();
  camera.setFaceOnly(false);
  await starting;
  assert.equal(camera.faceOnly,true);
  assert.equal(workers[0].sent[0].faceOnly,true);
  tracks[0].ended();
  await timers.shift()();
  assert.ok(workers[0].terminated);
  assert.equal(workers[1].sent[0].faceOnly,true);
  await workers[1].onerror();
  assert.ok(workers[1].terminated);
  assert.deepEqual(m.opened,['face']);
  assert.equal(camera.guide.step,'front');
  assert.ok(m.detector.cheekSensor);
  camera.stop();
  assert.equal(m.detector.cheekSensor,null);
  assert.deepEqual(m.closed,['face']);
  assert.equal(camera.faceOnly,false);
  await camera.start();
  assert.equal(workers[2].sent[0].faceOnly,false);
  camera.stop();
  assert.ok(tracks.every(track=>track.stopped));
});
