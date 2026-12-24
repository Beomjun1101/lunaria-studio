import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {FrameClock,PoseStream,interval} from '../studio/clock.js';
import {Rig,rest} from '../studio/physics.js';
import {gestureDemo} from './gesture-fixtures.mjs';

const settings={avatar:1,placeSize:.82,placeX:.91,hands:true};
const packet=(stamp,goal={})=>({stamp,time:stamp/1000,goal:{...rest,...goal},settings,hands:[]});
const stale=()=>({...packet(0,{closedL:1,closedR:1,jaw:.65,yaw:-.7,joy:1,tongue:1}),
  hands:gestureDemo('flower',1)});

test('The Maltese OBS rig releases an interrupted gesture, retains placement and resumes gently',()=>{
  const stream=new PoseStream(),rig=new Rig();
  const before=stale();
  stream.push(before,0);
  assert.equal(stream.sample(90),before);
  for(let i=0;i<35;i++)rig.step(before.goal,1/32,i/32,settings,before.hands);
  assert.equal(rig.pose.closedL,1);
  assert.ok(rig.arms.every(arm=>arm.raise>.9));
  const mid=stream.sample(340);
  assert.equal(mid.goal.jaw,.325);
  assert.equal(mid.goal.closedL,.5);
  assert.deepEqual(mid.hands,[]);
  for(let i=11;i<120;i++){
    const frame=stream.sample(i*interval);
    assert.equal(frame.settings,settings);
    rig.step(frame.goal,1/32,frame.time,frame.settings,frame.hands);
  }
  assert.equal(rig.pose.closedL,0);
  assert.ok(rig.pose.jaw<.005&&Math.abs(rig.pose.yaw)<.005);
  assert.ok(rig.arms.every(arm=>arm.raise===0));
  const held=stream.sample(3800);
  assert.ok(Object.values(held.goal).every(v=>v===0));
  assert.ok(held.time>3.5);
  stream.push(before,3900);
  assert.equal(stream.sample(3900).goal.jaw,0);
  assert.equal(stream.lastArrival,0);
  assert.equal(before.goal.jaw,.65);
  const poses=[];
  for(let i=0;i<9;i++){
    const t=4000+i*interval;
    stream.push(packet(t,{yaw:.85,jaw:.44}),t);
    poses.push(stream.sample(t).goal.yaw);
  }
  assert.equal(poses[0],0);
  assert.ok(poses.slice(1).every((n,k)=>n>=poses[k]&&n-poses[k]<.27));
  assert.equal(poses.at(-1),.85);
  assert.equal(stream.sample(stream.lastArrival+12000),null);
});

test('A reconnect does not suppress a newly measured one-tick wink',()=>{
  const stream=new PoseStream();
  stream.push(packet(0),0);
  stream.push(packet(400,{closedL:1}),400);
  stream.push(packet(432),432);
  assert.equal(stream.sample(448).goal.closedL,1);
  assert.equal(stream.sample(480).goal.closedL,0);
});

test('OBS keeps the transparent canvas through transport retries and clears on expiry or stop',async()=>{
  const source=readFileSync(new URL('../studio/overlay.js',import.meta.url),'utf8').replace(/^import .*$/gm,'');
  for(const terminal of ['expiry','end','closed']){
    let feed,tick,now=0;
    const canvas={dataset:{avatar:'maltese'},style:{},hidden:true},poses=[];
    class EventSource {
      static CLOSED=2;
      constructor(){feed=this;this.readyState=1;}
      addEventListener(name,callback){this[name]=callback;}
      close(){this.readyState=2;}
    }
    class UpdatedRig extends Rig {}
    const createModel=async()=>({select(){},dispose(){},render(rig){poses.push({...rig.pose});}});
    let last;
    const prepareAvatar=async()=>({canvas,model:{render(rig){last=rig;poses.push({...rig.pose});}},
      commit:rig=>Object.assign(new UpdatedRig(),rig)});
    await runInNewContext('(async()=>{'+source+'})()',{
      document:{querySelector:()=>canvas},FrameClock,PoseStream,Rig,createModel,prepareAvatar,EventSource,
      performance:{now:()=>now},location:{hash:''},innerWidth:1280,innerHeight:720,devicePixelRatio:1,
      fetch:async()=>({}),requestAnimationFrame(fn){tick=fn;return 1;},cancelAnimationFrame(){tick=null;}
    });
    feed.onmessage({data:'{'});
    assert.ok(!tick);
    feed.onmessage({data:JSON.stringify(stale())});tick(now);
    assert.equal(canvas.style.visibility,'visible');
    await feed.refresh({data:'a'.repeat(32)});
    feed.readyState=0;feed.onerror();
    for(let i=1;i<=120;i++)tick(now=i*interval);
    assert.equal(poses.at(-1).closedL,0);
    assert.equal(canvas.style.visibility,'visible');
    if(terminal==='expiry')tick(now=12100);
    if(terminal==='end')feed.end();
    if(terminal==='closed'){feed.close();feed.onerror();}
    assert.equal(canvas.style.visibility,'hidden');
    assert.equal(canvas.hidden,true);
    assert.equal(tick,null);
    feed.onmessage({data:JSON.stringify(packet(now))});
    if(terminal==='expiry'){
      tick(now);assert.equal(canvas.hidden,false);
      assert.ok(last instanceof UpdatedRig,'stream recovery keeps the updated avatar solver');
    }else assert.equal(tick,null);
  }
});

test('Late packets cannot replay a closed eye or a syllable during a stalled broadcast',()=>{
  const stream=new PoseStream();
  stream.push(packet(900,{closedL:1,jaw:1}),900);
  stream.push(packet(1000),1000);
  assert.equal(stream.sample(1050).goal.closedL,0);
  for(const stamp of [900,1000]){
    stream.push(packet(stamp,{closedL:1,jaw:1}),1600);
    assert.equal(stream.lastArrival,1000);
    assert.equal(stream.sample(1600).goal.closedL,0);
    assert.equal(stream.sample(1760).goal.jaw,0);
  }
  stream.push(packet(1810,{closedR:1}),1810);
  assert.equal(stream.sample(1810).goal.closedR,1);
});
