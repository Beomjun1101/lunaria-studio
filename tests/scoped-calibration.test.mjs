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

async function fixture(t,mount='front',avatar='maltese'){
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
  camera.setCalibrationAvatar(avatar);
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
  for(const changes of [{},{yaw:-.33},{yaw:.55},...(measured?[{closedL:.76,closedR:.9},
    {closedL:.93,closedR:.25},{closedL:.22,closedR:.98}]:[]),
    {cheekSignal:.43},{cheekSignal:.461},{jaw:.53},{smile:.71}]){
    assert.equal(camera.captureCalibration(),null);
    await hold({...front,eyeMeasured:measured,...changes});
  }
  assert.equal(camera.guide.step,'done');
  return JSON.parse(JSON.stringify(camera.captureCalibration()));
}

test('Maltese setup advances on measured expressions, never a timer or a wrong-side wink',async t=>{
  const {camera,frame,hold,age}=await fixture(t);
  assert.equal(camera.guide.count,10);
  const expect=async(step,wrong,right,next)=>{
    assert.equal(camera.guide.step,step);
    for(let i=0;i<2;i++)await hold({...front,...wrong});
    assert.equal(camera.guide.step,step);
    assert.equal(camera.guide.progress,0);
    const pose={...front,...right};
    await frame(pose);await frame(pose);
    const current=camera.guide.progress;
    assert.ok(current>0&&current<1,step);
    age(2250);
    assert.equal(camera.guide.progress,current);
    await hold(pose);
    assert.equal(camera.guide.step,next);
  };
  await expect('front',{jaw:.6},{},'left');
  await expect('left',{yaw:.46},{yaw:-.35},'right');
  await expect('right',{yaw:-.34},{yaw:.45},'eyes');
  await expect('eyes',{closedL:1},{closedL:.96,closedR:1},'winkL');
  await expect('winkL',{closedR:1},{closedL:1,closedR:.22},'winkR');
  await expect('winkR',{closedR:.98,closedL:.94},{closedL:.2,closedR:1},'closed');
  await expect('closed',{jaw:.31},{cheekSignal:.442},'puff');
  await expect('puff',{cheekSignal:.444},{cheekSignal:.47},'open');
  await expect('open',{jaw:.08},{jaw:.4},'smile');
  assert.equal(camera.guide.index,10);
  await expect('smile',{smile:.04},{smile:.74},'done');
  assert.equal(camera.guide.progress,1);
  const calibrated=await hold({...front,cheekSignal:.47});
  assert.ok(calibrated.puff>.88);
  assert.ok(!('cheekSignal' in calibrated));
  assert.ok(!('cheeks' in camera.captureCalibration()));
  assert.ok((await hold({...front,jaw:.10,smile:.40,cheekSignal:.47})).puff>.88);
  assert.equal((await hold({...front,jaw:.10,smile:.42,cheekSignal:.47})).puff,0);
  assert.equal((await hold({...front,jaw:.44,cheekSignal:.47})).puff,0);
});

test('Maltese preserves a held vowel, independent winks and a clean return on the same virtual input',async t=>{
  for(const mount of ['front','lap']){
    const session=await fixture(t,mount,'maltese');
    const {camera,hold,frame}=session;
    const saved=await complete(session);
    assert.equal(saved.avatar,'maltese');
    assert.equal(saved.mount,mount);
    for(const [closed,open] of [['closedL','closedR'],['closedR','closedL']]){
      await hold(front);
      const wink=await hold({...front,[closed]:.96});
      assert.ok(wink[closed]>.92&&wink[open]<.08);
    }
    await hold(front);
    await hold({...front,jaw:.45});
    for(let n=0;n<64;n++){
      const pose=await frame({...front,jaw:.45+.004*Math.sin(n)});
      assert.ok(pose.jaw>.65&&pose.closedL<.08&&pose.closedR<.08);
    }
    assert.ok((await hold(front)).jaw<.05);
    camera.setCalibrationAvatar('lunaria');
    assert.equal(camera.restoreCalibration(saved),false);
    assert.equal(camera.guide.step,'front');
    assert.equal(session.opens,1);
  }
});

test('A measured vowel clears the cheek seal even with a weak jaw score',async t=>{
  const {hold,camera}=await fixture(t);
  const quiet={...front,lipGap:.009,cheekSignal:.44};
  for(const changes of [{},{yaw:-.33},{yaw:.55},{closedL:.86,closedR:.9},
    {closedL:.93,closedR:.25},{closedL:.22,closedR:.98},{},{cheekSignal:.468}])
    await hold({...quiet,...changes});
  assert.equal(camera.guide.step,'open');
  const open={...quiet,lipGap:.093,jaw:.11};
  await hold({...open,mouthCovered:true});
  assert.equal(camera.guide.progress,0);
  await hold(open);
  assert.equal(camera.guide.step,'smile');
  await hold({...quiet,smile:.71});
  assert.equal(camera.guide.step,'done');
  assert.ok((await hold({...quiet,cheekSignal:.468})).puff>.8);
  const talking=await hold({...quiet,cheekSignal:.468,lipGap:.038,jaw:.054,puff:.74});
  assert.equal(talking.puff,0);
  assert.ok(talking.jaw>.28);
  assert.equal((await hold(quiet)).jaw,0);
  for(const k of ['lipRest','lipSpan','lipGap']){
    assert.ok(!(k in camera.captureCalibration()));
    assert.ok(!(k in talking));
  }
});

test('Missing or incorrect cheek rest can be measured in place using consecutive valid samples',async t=>{
  const {camera,hold,frame}=await fixture(t);
  for(const changes of [{},{yaw:-.36},{yaw:.47}])await hold({...front,...changes});
  for(let i=0;i<3;i++)camera.skipEyes();
  await hold(front);
  assert.equal(camera.guide.retryCheeks,true);
  const neutral={...front,cheekSignal:.44};
  for(let i=0;i<4;i++)await frame(neutral);
  await frame({...neutral,mouthCovered:true});
  await frame(neutral);
  assert.equal(camera.guide.retryCheeks,true);
  await hold(neutral);
  assert.equal(camera.guide.step,'puff');
  assert.equal(camera.guide.progress,0);
  assert.ok(!camera.guide.retryCheeks);
  camera.retryReference();
  assert.equal(camera.guide.retryCheeks,true);
  await hold({...front,cheekSignal:.46});
  assert.equal(camera.guide.step,'puff');
  assert.equal(camera.guide.progress,0);
  await hold({...front,cheekSignal:.49});
  assert.equal(camera.guide.step,'open');
});

async function toPuff(t,baseline,first){
  const session=await fixture(t);
  const {camera,hold}=session;
  for(const changes of [{cheekSignal:first},{yaw:-.36},{yaw:.47},
    {closedL:1,closedR:1},{closedL:1},{closedR:1},{cheekSignal:baseline}]){
    await hold({...front,...changes});
  }
  assert.equal(camera.guide.step,'puff');
  assert.equal(camera.guide.index,8);
  return session;
}

test('Step 8 uses each cheek’s own reference and accepts a small, repeatable expansion at 8 Hz',async t=>{
  const rest={left:.438,right:.454};
  const {camera,frame,hold,age}=await toPuff(t,rest);
  assert.ok(!camera.guide.retryCheeks);
  // A sideways displacement, a single inflated cheek, speech and a
  // sealed-lip pucker alone must never count as a bilateral expansion.
  for(const change of [{cheekSignal:{left:.462,right:.43}},{cheekSignal:{left:.438,right:.481}},
    {jaw:.25,puff:.9},{mouthCovered:true,puff:1},{smile:.61,puff:.7},{round:.98,cheekSignal:rest}]){
    await hold({...front,...change});
    assert.equal(camera.guide.step,'puff');
    assert.equal(camera.guide.progress,0);
  }
  const lifted={...front,cheekSignal:{left:.444,right:.468},round:.82};
  for(let i=0;i<12&&camera.guide.step==='puff';i++){
    age(75);
    const previous=camera.guide.progress;
    await frame(i%3===2?front:lifted);
    if(i%3===2)assert.equal(camera.guide.progress,previous);
  }
  assert.equal(camera.guide.step,'open');
  await hold({...front,jaw:.41});
  await hold({...front,smile:.74});
  assert.equal(camera.guide.step,'done');
  assert.ok((await hold(lifted)).puff>.88);
  assert.ok((await frame(front)).puff>.5);
  assert.equal((await hold({...front,cheekSignal:rest})).puff,0);
  assert.equal((await hold({...front,cheekSignal:{left:.46,right:.454}})).puff,0);
  assert.equal((await hold({...lifted,jaw:.28})).puff,0);
  assert.doesNotMatch(JSON.stringify(camera.captureCalibration()),/cheek|puff/i);
});

test('Step 8 reuses the frontal reference when the preceding lip hold loses its contours',async t=>{
  const {camera,hold}=await toPuff(t,undefined,.441);
  assert.ok(!camera.guide.retryCheeks);
  await hold({...front,cheekSignal:.444});
  assert.equal(camera.guide.progress,0);
  await hold({...front,cheekSignal:.451});
  assert.equal(camera.guide.step,'open');
});

test('Short interruptions pause step 8, a stale hold, speech or a release clears it',async t=>{
  const {camera,hold,frame,age}=await toPuff(t,.44);
  const lifted={...front,cheekSignal:.468};
  const rest={...front,cheekSignal:.44};
  for(const breakPose of [rest,{...front,jaw:.35},{...front,eyeCovered:true}]){
    for(let i=0;i<4;i++)await frame(lifted);
    assert.ok(camera.guide.progress>0);
    await frame(breakPose);
    assert.equal(camera.guide.progress,0);
  }
  for(let i=0;i<5;i++)await frame(lifted);
  const progress=camera.guide.progress;
  await frame(front);
  assert.equal(camera.guide.progress,progress);
  age(1000);
  await frame(lifted);
  assert.equal(camera.guide.progress,0);
  await hold(front);
  assert.equal(camera.guide.step,'puff');
  assert.equal(camera.guide.progress,0);
  await hold(lifted);
  assert.equal(camera.guide.step,'open');
});

test('With no optical reference a consistent moderate landmark puff can complete step 8, rest cannot',async t=>{
  const {camera,hold}=await toPuff(t);
  for(let i=0;i<4;i++)await hold({...front,puff:.04});
  assert.equal(camera.guide.step,'puff');
  assert.equal(camera.guide.progress,0);
  assert.ok(!camera.guide.retryCheeks);
  await hold({...front,puff:.36});
  assert.equal(camera.guide.step,'open');
  await hold({...front,jaw:.41});
  await hold({...front,smile:.74});
  assert.equal(camera.guide.step,'done');
  assert.ok((await hold({...front,puff:.36})).puff>.8);
});

test('Step 8 accepts a weak sustained puff when the jaw score rises but actual lips stay sealed',async t=>{
  const {camera,hold,frame}=await toPuff(t);
  const puff={...front,lipGap:.007,jaw:.14,puff:.23};
  for(const invalid of [{lipGap:.038},{lipGap:undefined},{puff:.06},{smile:.54},{mouthCovered:true}]){
    await hold({...puff,...invalid});
    assert.equal(camera.guide.step,'puff');
    assert.equal(camera.guide.progress,0);
  }
  await frame(puff);
  await frame({...front,lipGap:.042,puff:.91});
  assert.equal(camera.guide.progress,0);
  await hold(puff);
  assert.equal(camera.guide.step,'open');
  await hold({...front,jaw:.4});
  await hold({...front,smile:.74});
  assert.equal(camera.guide.step,'done');
  assert.ok((await hold(puff)).puff>.8);
  assert.equal((await hold({...puff,lipGap:.041})).puff,0);
});

test('Step 8 accepts small bilateral changes above a quiet baseline but never one moving edge',async t=>{
  const {camera,hold}=await toPuff(t,{left:.44,right:.45});
  const move=(left,right)=>hold({...front,cheekSignal:{left,right},lipGap:.004});
  for(const change of [[.442,.455],[.455,.45],[.454,.435]]){
    await move(...change);
    assert.equal(camera.guide.progress,0);
  }
  await move(.446,.457);
  assert.equal(camera.guide.step,'open');
});

test('Restored calibration measures new local cheek widths and never exports them',async t=>{
  const session=await fixture(t);
  const {camera,start,hold}=session;
  const saved=await complete(session);
  const partial=await hold({...front,cheekSignal:.450});
  camera.stop();
  await start();
  assert.ok(camera.restoreCalibration(saved));
  await hold({...front,cheekSignal:.455});
  assert.equal(camera.guide.step,'done');
  assert.ok(Math.abs((await hold({...front,cheekSignal:.475})).puff-partial.puff)<.01);
  assert.ok((await hold({...front,cheekSignal:.486})).puff>.88);
  assert.equal((await hold({...front,cheekSignal:.455})).puff,0);
  assert.doesNotMatch(JSON.stringify(camera.captureCalibration()),/cheek|puff/i);
});

test('Maltese restores weak asymmetric winks, sealed puff and visible vowels around a new rest pose',async t=>{
  for(const mount of ['front','lap']){
    const {camera,start,hold}=await fixture(t,mount);
    const quiet={...front,lipGap:.007};
    const winkL={closedL:.51,closedR:.17},winkR={closedL:.23,closedR:.65};
    for(const changes of [{},{yaw:-.33},{yaw:.55},{closedL:.85,closedR:.90},
      winkL,winkR,{},{puff:.24},{lipGap:.10,jaw:.16},{smile:.71}])await hold({...quiet,...changes});
    assert.equal(camera.guide.step,'done');
    const saved=JSON.parse(JSON.stringify(camera.captureCalibration()));
    assert.ok(saved.winkLGain>saved.winkRGain&&saved.winkRGain>1);
    assert.ok(saved.puffGain>7&&saved.lipGain>1.8);
    assert.doesNotMatch(JSON.stringify(saved),/lipGap|lipRest|lipSpan|puffPeak|closed[LR]|device|nodes|shoulders/);
    const sample=async base=>{
      const responses=[];
      for(const changes of [winkL,winkR,{puff:.24},{lipGap:base.lipGap+.036,jaw:.05}]){
        await hold(base);
        const {closedL,closedR,puff,jaw}=await hold({...base,...changes});
        responses.push([closedL,closedR,puff,jaw]);
      }
      assert.ok(responses[0][0]>.92&&responses[0][1]<.08);
      assert.ok(responses[1][1]>.92&&responses[1][0]<.08);
      assert.ok(responses[2][2]>.88&&responses[3][3]>.35);
      return responses.flat();
    };
    const before=await sample(quiet);
    camera.stop();
    await start();
    const next={...quiet,lipGap:.024};
    assert.ok(camera.restoreCalibration(saved));
    await hold(next);
    const after=await sample(next);
    for(const [i,value] of after.entries())assert.ok(Math.abs(before[i]-value)<.01);
    assert.equal((await hold(next)).jaw,0);
  }
});

test('Legacy gains remain loadable, and each skipped or invalid gain is handled independently',async t=>{
  const session=await fixture(t);
  const {camera,hold}=session;
  const {winkLGain,winkLRatio,winkRGain,winkRRatio,contourGain,...legacy}=await complete(session);
  for(const bad of [{winkLGain},{winkRRatio},{winkRGain:2,winkRRatio:0},{winkLGain:1.7,winkLRatio:.6},
    {lipGain:0},{puffGain:12},{contourGain:-1},{lipGain:'1'},{puffPeak:.3},{lipRest:.02}]){
    assert.equal(camera.restoreCalibration({...legacy,...bad}),false);
  }
  assert.ok(camera.restoreCalibration(legacy));
  await hold(front);
  assert.deepEqual(JSON.parse(JSON.stringify(camera.captureCalibration())),legacy);
  assert.ok(camera.restoreCalibration({...legacy,winkRGain,winkRRatio}));
  await hold(front);
  assert.deepEqual(JSON.parse(JSON.stringify(camera.captureCalibration())),{...legacy,winkRGain,winkRRatio});
});

test('Skipping winks or cheeks does not exit the guide',async t=>{
  const {camera,hold}=await fixture(t);
  assert.equal(camera.guide.count,10);
  for(const changes of [{},{yaw:-.36},{yaw:.47}])await hold({...front,...changes});
  for(const step of ['eyes','winkL','winkR']){
    assert.equal(camera.guide.step,step);
    assert.equal(camera.skipEyes(),true);
  }
  await hold(front);
  assert.equal(camera.guide.step,'puff');
  await hold({...front,cheekSignal:.47});
  assert.equal(camera.guide.progress,0);
  assert.equal(camera.skipEyes(),true);
  await hold({...front,jaw:.39});
  await hold({...front,smile:.7});
  assert.equal(camera.guide.step,'done');
  assert.ok(camera.captureCalibration());
});

test('Only relative gains round-trip and a newly opened camera still needs a fresh front hold',async t=>{
  for(const mount of ['front','lap']){
    const session=await fixture(t,mount);
    const {camera,start,hold}=session;
    const data=await complete(session);
    assert.deepEqual(Object.keys(data).sort(),
      ['avatar','contourGain','jawGain','left','mount','right','smileGain','spanL','spanR','version',
        'winkLGain','winkLRatio','winkRGain','winkRRatio']);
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
