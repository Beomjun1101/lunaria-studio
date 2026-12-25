import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import {FrameClock,PoseStream,interval,validFrame} from '../studio/clock.js';
import {connectOutput} from '../studio/output-control.js';
import {drawMaltese} from '../studio/maltese.js';
import {Rig,rest,demo} from '../studio/physics.js';
import {gestureDemo} from './gesture-fixtures.mjs';

const near=(a,b,tol=1e-7)=>assert.ok(Math.abs(a-b)<tol,`${a} != ${b}`);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const frame=(stamp,x)=>({stamp,goal:{...rest,x},time:stamp/1000,settings:{hands:true},
  hands:[{...gestureDemo('both',0)[0],x,angle:x? -3.1:3.1,extended:[x,1,1,1,1]},null]});

test('Fixed integration steps, bounded catch-up, no bursts after a stall',()=>{
  for(const hz of [60,90,120,144]){
    const clock=new FrameClock();
    let count=0;
    for(let i=0;i<hz*10;i++){
      if(!clock.due(480+i*1000/hz))continue;
      near(clock.stamp,480+interval*count++);
      near(clock.seconds,1/32);
    }
    assert.equal(count,320);
    assert.ok(clock.due(12480));
    near(clock.seconds,3/32);
    assert.ok(!clock.due(12481));
  }
});

test('Switching to the background preserves deadlines across different time origins',()=>{
  const clock=new FrameClock();
  clock.due(230);
  const origin=10000,start=origin+236;
  let now=0,scheduled,count=0;
  const self={postMessage(){
    assert.ok(clock.due(start-origin+now));
    near(clock.seconds,1/32);
    count++;
  }};
  const worker=readFileSync(new URL('../studio/frame-worker.js',import.meta.url),'utf8');
  runInNewContext(worker,{self,performance:{now:()=>now,timeOrigin:start},
    setTimeout(fn,delay){scheduled=()=>{now+=delay+(count%3)*.56;fn();};}});
  self.onmessage({data:{fps:32,deadline:origin+clock.next}});
  for(let i=0;i<96;i++)scheduled();
  assert.equal(count,96);
});

test('OBS keeps the full device resolution across slow frames and legacy studio settings',async()=>{
  const source=readFileSync(new URL('../studio/overlay.js',import.meta.url),'utf8').replace(/^import .*$/gm,'');
  let feed,tick,now=0,paints=0,resizes=0;
  const canvas=new Proxy({dataset:{avatar:'maltese'},style:{}},{
    set(target,key,value){
      if(key==='width'||key==='height')resizes++;
      target[key]=value;
      return true;
    }
  });
  class EventSource {
    static CLOSED=2;
    constructor(){feed=this;}
    addEventListener(){}
  }
  const context={
    document:{querySelector:()=>canvas},FrameClock,PoseStream,Rig,EventSource,
    createModel:async()=>({select(){},render(){paints++;}}),
    performance:{now:()=>now},location:{hash:''},innerWidth:1280,innerHeight:720,devicePixelRatio:2,
    fetch:async()=>({}),requestAnimationFrame(fn){tick=fn;}
  };
  await runInNewContext('(async()=>{'+source+'})()',context);
  const draw=()=>{
    feed.onmessage({data:JSON.stringify({stamp:now,time:now/1000,goal:rest,hands:[],
      settings:now<1000?{}:{eco:1}})});
    tick(now);
  };
  for(const hz of [32,12,24,30])for(let i=0;i<hz*2;i++){
    draw();
    assert.deepEqual([canvas.width,canvas.height],[2160,1215]);
    now+=1000/hz;
  }
  assert.ok(paints>180);
  assert.equal(resizes,2);
  context.innerWidth=960;context.innerHeight=540;
  draw();
  assert.deepEqual([canvas.width,canvas.height],[1920,1080]);
});

test('Receiver bridges a dropped packet, takes the short wrist turn and drops stale poses',()=>{
  const s=new PoseStream();
  s.push(frame(0,0),400);
  s.push(frame(2*interval,1),465);
  s.push(frame(interval,.2),466);
  const p=s.sample(400+2*interval+6);
  near(p.goal.x,.5,.003);
  near(p.hands[0].angle,Math.PI,.001);
  near(p.hands[0].extended[0],.5,.003);
  assert.equal(p.hands[1],null);
  assert.equal(s.sample(3200).goal.x,0);
  assert.equal(s.sample(12465),null);
  s.push(frame(0,.8),12480);
  near(s.sample(12480).goal.x,.8);
  for(let i=1;i<300;i++)s.push(frame(i*interval,.7),12480+i*interval);
  assert.ok(s.queue.length<=6);
});

test('Invalid hand packets cannot poison the receiver or displace a good sample',()=>{
  const stream=new PoseStream();
  const f=frame(0,0);
  stream.push(f,1);
  for(const h of [{angle:NaN},{extended:undefined},{extended:[1,1]},{style:'sleeve'},{style:'missing'},{size:Infinity}]){
    const bad={...frame(1,0),hands:[{...f.hands[0],...h}]};
    assert.equal(validFrame(bad),false);
    stream.push(bad,5);
  }
  assert.equal(stream.queue.length,1);
  assert.equal(stream.sample(80),f);
  for(const style of ['palm','peace','thumb','together','fist','point','both','pat','flower','cross','heart','stretch','']){
    assert.ok(validFrame({...frame(1,1),hands:gestureDemo(style,1)}));
  }
});

test('Native window controls require local server support, with OBS available independently',async()=>{
  const nodes={},calls=[];
  const $=id=>nodes[id]??={addEventListener(){},showModal(){},close(){}};
  const location={hostname:'127.0.0.1'};
  let available=false;
  const connect=runInNewContext('('+connectOutput.toString()+')',{
    window:{addEventListener(){}},location,fetch:async(path,{method})=>{
      calls.push([path,method]);
      if(path.endsWith('/start'))return new Response(null,{status:501});
      if(available===null)throw Error('offline');
      return Response.json({desktop:available});
    }
  });
  connect($,()=>{});
  for(available of [false,true,null,true]){
    await $('onair').onclick();
    assert.deepEqual(calls.pop(),['/broadcast/capabilities','POST']);
    assert.equal($('floating').hidden,!available);
    assert.equal($('floatingHint').hidden,!available);
    assert.equal($('localOutput').hidden,false);
    assert.ok(!$('obs').hidden);
  }
  await $('floating').onclick();
  assert.deepEqual(calls.pop(),['/broadcast/start','POST']);
  assert.equal($('floating').hidden,true);
  assert.equal($('floatingHint').hidden,true);
  location.hostname='example.org';
  connect($,()=>{});
  await $('onair').onclick();
  assert.equal(calls.length,0);
  assert.equal($('webOutput').hidden,false);
  assert.equal($('floating').hidden,true);
});

test('A slow POST keeps only the latest complete frame, and stop drops pending updates',async t=>{
  const nodes={};
  const $=id=>nodes[id]??={classList:{toggle(){}},close(){},addEventListener(){}};
  const calls=[];
  const globals={location:{hostname:'127.0.0.1'},window:{addEventListener(){}},
    fetch:async(path,options)=>{
      if(path.endsWith('/frame'))return new Promise(resolve=>calls.push({body:JSON.parse(options.body),resolve}));
      return Response.json({url:'local'});
    }};
  for(const [key,value] of Object.entries(globals)){
    const prev=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>prev?Object.defineProperty(globalThis,key,prev):delete globalThis[key]);
  }
  const output=connectOutput($,()=>{});
  await $('floating').onclick();
  const hands=gestureDemo('both',0),settings={hands:true};
  for(let n=0;n<8;n++)output.send(rest,n,settings,hands,n*interval);
  hands[1].x=2;
  settings.hands=false;
  assert.equal(calls.length,1);
  calls[0].resolve(new Response(null,{status:204}));
  await new Promise(setImmediate);
  assert.equal(calls.length,2);
  assert.equal(calls[1].body.stamp,7*interval);
  assert.equal(calls[1].body.hands[1].x,gestureDemo('both',0)[1].x);
  assert.equal(calls[1].body.settings.hands,true);
  output.send(rest,9,settings,hands,9*interval);
  output.stop();
  calls[1].resolve(new Response(null,{status:204}));
  await new Promise(setImmediate);
  assert.equal(calls.length,2);
  let resolveStart;
  globalThis.fetch=path=>path.endsWith('/start')?
    new Promise(resolve=>{resolveStart=resolve;}):Promise.resolve(new Response());
  const connecting=$('floating').onclick();
  output.stop();
  resolveStart(Response.json({url:'local'}));
  await connecting;
  assert.equal(output.active,false);
});

test('32 Hz and two 64 Hz substeps agree through abrupt motion and hand changes',()=>{
  const a=new Rig(), b=new Rig();
  for(const rig of [a,b])rig.step(rest,1/32,0,{});
  for(let i=1;i<=240;i++){
    const time=i/32;
    const goal={...demo(time),yaw:i%32<16 ? .85 : -.85,pitch:.5*Math.sin(time*8)};
    const hands=gestureDemo(i%64<32?'pat':'cross',time);
    a.step(goal,1/32,time,{},hands);
    b.step(goal,1/64,time-1/64,{},hands);
    b.step(goal,1/64,time,{},hands);
    near(distance(a.chin,b.chin),0);
    near(distance(a.lock(0,.3,.8),b.lock(0,.3,.8)),0);
    near(distance(a.arms[1].elbow,b.arms[1].elbow),0);
    near(distance(a.waist.points[0],a.torso(552,1343)),0);
    for(let side=0;side<2;side++){
      const center=v=>a.earring(side,.5,v);
      near(distance(center(.105),a.ear[side]),0);
      near(distance(center(.307),center(.105)),.202*110);
      near(distance(center(.7),center(.307)),.393*110);
      near(distance(center(1),center(.7)),.3*110);
      near(distance(a.lock(side,side?.24:.76,0),a.locks[side]),0);
    }
  }
});

// The renderer splits each quad at the b-c diagonal. Check both triangles:
// a positive total quad area alone does not exclude a folded corner.
function checkMesh(name,cols,rows,project,first=0){
  let prev=[];
  for(let j=first;j<=rows;j++){
    const row=[];
    for(let i=0;i<=cols;i++){
      const d=row[i]=project(i/cols,j/rows);
      if(!i||!prev.length)continue;
      const a=prev[i-1],b=prev[i],c=row[i-1];
      const left=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
      const right=(c.x-d.x)*(b.y-d.y)-(c.y-d.y)*(b.x-d.x);
      if(!(left>0 && right>0))assert.fail(`${name} folds at ${i},${j}`);
    }
    prev=row;
  }
}

test('Lace, bangs, long locks and earrings keep their winding during large turns',()=>{
  for(const settings of [{},{turn:100,damping:0,sway:100,rear:100,front:100,jewels:100,earrings:100,elastic:100}]){
    const r=new Rig();
    for(let i=0;i<336;i++){
      const t=i/32;
      const goal={...rest,yaw:Math.sin(t*7),roll:Math.cos(t*9.7),x:Math.sin(t*5.2),pitch:Math.cos(t*5),y:Math.cos(t*5),jaw:.4};
      r.step(goal,1/32,t,settings,gestureDemo(['pat','cross','flower','both','stretch'][Math.floor(i/68)],t));
      for(let side=0;side<2;side++){
        checkMesh('lock',7,36,(u,v)=>r.lock(side,u,v));
        checkMesh('earring',4,22,(u,v)=>r.earring(side,u,v));
      }
      if(i%4)continue;
      checkMesh('torso',64,80,(u,v)=>r.torso(u*1086,v*1448),30);
      checkMesh('head',44,40,(u,v)=>r.head(u*1378,v*1142));
      checkMesh('hair',32,48,(u,v)=>r.rear(u*1086,v*1448));
    }
  }
});

test('Fast reversals with missed frames do not invert either front lock',()=>{
  const rig=new Rig();
  const settings={turn:100,damping:0,sway:100,front:100,rear:100};
  let seed=313,goal=rest;
  const next=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(let i=0;i<400;i++){
    if(i%8===0){
      goal={...rest};
      for(const key of ['yaw','roll','pitch','x','y'])goal[key]=next()>.5?1:-1;
      goal.jaw=next();
    }
    rig.step(goal,(i%72===0?3:1)/32,i/32,settings);
    for(const side of [0,1])checkMesh('front hair',7,36,(u,v)=>rig.lock(side,u,v));
  }
});

test('Broadcast interpolates ten joint bends and rejects invalid depth or finger data',()=>{
  const a=frame(0,0),b=frame(100,1);
  for(const [f,u] of [[a,0],[b,1]]){
    Object.assign(f.hands[0],{curl:Array(10).fill(u),behind:u});
    assert.ok(validFrame(f));
  }
  const stream=new PoseStream();
  stream.push(a,0);stream.push(b,100);
  const hand=stream.sample(interval+56).hands[0];
  assert.deepEqual(hand.curl,Array(10).fill(.5));
  near(hand.behind,.5);
  for(const bad of [{curl:[0]},{curl:Array(10).fill(NaN)},{curl:Array(10).fill(-1)},{behind:1.1}]){
    assert.equal(validFrame({...b,hands:[{...b.hands[0],...bad}]}),false);
  }
});

test('Maltese knit stays oriented below the neckline through shoulder turns and hand lifts',()=>{
  const r=new Rig();
  const cfg={avatar:1,turn:100,elastic:100,dress:100,damping:0,breath:100};
  for(let i=0;i<192;i++){
    const t=i/32;
    r.step({...rest,yaw:Math.sin(t*7),roll:Math.cos(t*6),x:Math.sin(t*5),
      shoulderShift:.47*Math.sin(t*6),shoulderTilt:.35*Math.cos(t*5),
      shoulderLift:.39*Math.sin(t*8)},1/32,t,cfg,
      gestureDemo(['pat','stretch','both','cross'][Math.floor(i/48)],t));
    drawMaltese((name,w,h,project)=>{
      if(name==='knit')checkMesh(name+' frame '+i,w,h,project,8);
    },r,(x,y)=>r.head(x,y),true);
  }
});

test('Maltese sockets and bob meshes stay oriented through fast reversals',()=>{
  const r=new Rig();
  const settings={avatar:1,turn:100,damping:0,sway:100,rear:100,front:100,elastic:100};
  for(let n=0;n<128;n++){
    r.step({...rest,yaw:Math.sin(n/6),pitch:Math.cos(n/9),roll:Math.sin(n/10),
      x:Math.cos(n/7),smile:1,joy:1},1/32,n/32,settings);
    for(const front of [false,true])drawMaltese((name,cols,rows,project)=>{
      if(['dogFace','fringe','nape','left','right'].includes(name))checkMesh(name+' frame '+n,cols,rows,project);
    },r,(x,y)=>r.head(x,y),front);
  }
});

test('The curled lower bob stays unfolded through tracking jumps and missed frames',()=>{
  const r=new Rig();
  const settings={avatar:1,turn:100,damping:0,sway:100,front:100,rear:100};
  let t=0;
  for(let i=0;i<320;i++){
    const dt=(i%54===0?3:1)/32;
    t+=dt;
    const goal={...rest,yaw:Math.sign(Math.sin(i/4)),pitch:Math.sign(Math.cos(i/5)),
      roll:Math.cos(i/2),x:Math.sin(i/3),y:Math.cos(i/2),jaw:Math.abs(Math.sin(i/4))};
    r.step(goal,dt,t,settings);
    drawMaltese((name,cols,rows,project)=>{
      if(name==='fringe')checkMesh('bob frame '+i,cols,rows,project,20);
    },r,r.head.bind(r),true);
  }
});
