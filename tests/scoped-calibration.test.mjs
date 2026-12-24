import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {FPS,interval} from '../studio/clock.js';
import {rest,clamp,ease,lerp} from '../studio/physics.js';

const source=readFileSync(new URL('../studio/camera.js',import.meta.url),'utf8')
  .replace(/^import .*;$/gm,'').replaceAll('export ','')
  .replaceAll('import.meta.url','"file:///studio/camera.js"');
const front={...rest,yaw:.05,eyeMeasured:true,closedL:.05,closedR:.07,smile:.1,jaw:.04,
  nodes:{face:{width:.26}},shoulders:{height:1.7,shift:.06,roll:.03}};

async function fixture(t,mount='front'){
  let now=0,opens=0,worker;
  class Worker {
    constructor(){worker=this;}
    postMessage(){}
    terminate(){}
    reply(data){this.onmessage({data});}
  }
  const video={currentTime:0,readyState:3,async play(){},requestVideoFrameCallback(fn){this.next=fn;return 1;}};
  const navigator={mediaDevices:{async getUserMedia(){
    const deviceId='not-for-storage-'+(++opens);
    const track={addEventListener(){},getSettings:()=>({deviceId}),stop(){}};
    return {getVideoTracks:()=>[track],getTracks:()=>[track]};
  }}};
  const createCamera=runInNewContext(source+'\ncreateCamera',{
    navigator,FPS,interval,rest,clamp,ease,lerp,URL,Worker,performance:{now:()=>now},
    window:{Worker,OffscreenCanvas:true,createImageBitmap:true},createImageBitmap:async()=>({close(){}})
  });
  const camera=createCamera(video,()=>{});
  camera.setCalibrationAvatar('maltese');
  camera.setMount(mount);
  t.after(()=>camera.stop());
  async function start(){
    await camera.start();
    worker.reply({type:'ready'});
  }
  async function frame(pose,delay=0,beforeReply){
    const time=now+=50;
    video.currentTime=time/1000;
    video.next(time,{mediaTime:video.currentTime});
    await Promise.resolve();
    now+=delay;
    beforeReply?.();
    worker.reply({type:'pose',pose,time});
    return camera.read(now);
  }
  async function hold(pose){
    let result;
    for(let i=0;i<14;i++)result=await frame(pose);
    return result;
  }
  await start();
  return {camera,frame,hold,start,age:ms=>now+=ms,get opens(){return opens;}};
}

async function complete({camera,hold},measured=true){
  for(const changes of [{},{yaw:-.33},{yaw:.55},...(measured?[{closedL:.76,closedR:.9}]:[]),
    {},{jaw:.53},{smile:.71}]){
    assert.equal(camera.captureCalibration(),null);
    await hold({...front,eyeMeasured:measured,...changes});
  }
  assert.equal(camera.guide.step,'done');
  return JSON.parse(JSON.stringify(camera.captureCalibration()));
}

test('Only relative gains round-trip and a newly opened camera still needs a fresh front hold',async t=>{
  for(const mount of ['front','lap']){
    const session=await fixture(t,mount);
    const {camera,start,hold}=session;
    const data=await complete(session);
    assert.deepEqual(Object.keys(data).sort(),
      ['avatar','jawGain','left','mount','right','smileGain','spanL','spanR','version']);
    assert.equal(data.mount,mount);
    assert.equal(data.avatar,'maltese');
    camera.stop();
    assert.equal(camera.captureCalibration(),null);
    assert.equal(camera.restoreCalibration(data),false);
    await start();
    assert.equal(camera.guide.step,'front');
    const next={...front,yaw:-.12,jaw:.08,closedL:.12,closedR:.06,x:.11,roll:-.05};
    await hold(next);
    assert.equal(camera.guide.step,'left');
    assert.equal(camera.captureCalibration(),null);
    assert.equal(camera.restoreCalibration(data),true);
    data.left=0;
    assert.equal(camera.guide.restoring,true);
    await hold({...next,eyeCovered:true});
    await hold({...next,yaw:.38});
    assert.equal(camera.captureCalibration(),null);
    await hold(next);
    assert.equal(camera.guide.step,'done');
    const center=await hold(next);
    for(const key of ['yaw','x','roll','jaw','closedL','closedR'])assert.ok(Math.abs(center[key])<.001,key);
    assert.ok(Math.abs((await hold({...next,yaw:-.5})).yaw+.92)<.01);
    assert.ok(Math.abs((await hold({...next,jaw:.57})).jaw-.95)<.01);
    assert.equal(session.opens,2);
  }
});

test('Invalid, stale, other avatar and other mount profiles cannot replace active calibration',async t=>{
  const session=await fixture(t),{camera,frame,hold}=session;
  const data=await complete(session,false);
  assert.equal('spanL' in data,false);
  for(const bad of [{left:Infinity},{left:.5},{right:3.3},{jawGain:'3'},{smileGain:5},
    {spanL:.7},{spanL:.02,spanR:.8},{avatar:'lunaria'},{mount:'lap'},{version:2},{yaw:.02}]){
    assert.equal(camera.restoreCalibration({...data,...bad}),false);
    assert.equal(camera.guide.step,'done');
  }
  camera.setCalibrationAvatar('maltese');
  assert.ok(camera.captureCalibration());
  await frame(front,25,()=>camera.setCalibrationAvatar('lunaria'));
  assert.equal(camera.captureCalibration(),null);
  assert.equal(camera.guide.progress,0);
  assert.equal(camera.restoreCalibration(data),false);
  camera.setCalibrationAvatar('maltese');
  camera.setMount('lap');
  assert.equal(camera.restoreCalibration(data),false);
  camera.setMount('front');
  assert.equal(camera.restoreCalibration(data),true);
  await hold(front);
  assert.ok(camera.captureCalibration());
  camera.clearCalibration();
  assert.equal(camera.guide.step,'front');
  assert.equal(camera.captureCalibration(),null);
  assert.equal(session.opens,1);
});

test('Inference lag and load state follow fresh replies and expire across camera sessions',async t=>{
  const {camera,frame,start,age}=await fixture(t);
  assert.equal(camera.processingMs,null);
  await frame(front,23);
  assert.equal(camera.processingMs,23);
  for(let i=0;i<6;i++)await frame(front,100);
  assert.equal(camera.reduced,true);
  assert.ok(camera.processingMs>23 && camera.processingMs<100);
  for(let i=0;i<24;i++)await frame(front,15);
  assert.equal(camera.reduced,false);
  assert.ok(camera.faceRate>0);
  age(1001);
  assert.equal(camera.processingMs,null);
  assert.equal(camera.faceRate,0);
  await frame(front,15);
  assert.ok(camera.processingMs!==null);
  camera.stop();
  await start();
  assert.equal(camera.processingMs,null);
  assert.equal(camera.reduced,false);
});
