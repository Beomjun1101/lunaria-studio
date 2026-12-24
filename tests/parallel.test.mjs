import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Execute the actual classic worker script with in-memory message ports.
const source=readFileSync(new URL('../studio/tracking-worker.js',import.meta.url),'utf8')
  .replace("import('./detector.js')",'Promise.resolve(models)');
const bitmap=(width=1280,height=720)=>({width,height,closed:0,close(){this.closed++;}});
const points=Array.from({length:33},(_,i)=>({x:i/33,y:.4}));

function harness(options={}){
  const replies=[],children=[],copies=[],timers=new Map(),events=[];
  const detector={
    setMount(mount){this.mount=mount;},
    feedBody(nodes,time){this.bodyTime=time;this.nodes=nodes;},
    scan(frame,time){events.push(['scan',time]);return {frame,time};},
    infer(frame,time,scan){
      assert.equal(scan.frame,frame);
      assert.equal(scan.time,time);
      return {time,bodyTime:this.bodyTime,parallel:this.parallelPose};
    },
    release(){this.released=true;}
  };
  const models={
    async prepare({body=true}={}){detector.localBody=body;return detector;},
    async prepareBody(){return options.body;}
  };
  class Worker {
    constructor(path){
      if(options.blocked)throw Error('No nested workers');
      this.path=path;
      this.sent=[];
      children.push(this);
    }
    terminate(){this.terminated=true;}
    postMessage(data,transfer){
      this.sent.push(data);
      if(data.frame){
        assert.equal(transfer[0],data.frame);
        events.push(['body',data.time]);
        if(options.immediate)setImmediate(()=>this.reply({type:'body',points,time:data.time}));
      }
    }
    reply(data){this.onmessage({data});}
  }
  const self={postMessage:data=>replies.push(data)};
  runInNewContext(source,{
    MessageChannel:options.channel,
    self,models,Worker:options.single?undefined:Worker,
    clearTimeout:id=>timers.delete(id),
    setTimeout(fn,delay){
      if(delay===0){
        if(options.channel)throw Error('background timers are throttled');
        return setImmediate(fn);
      }
      timers.set(fn,delay);
      return fn;
    },
    createImageBitmap:options.resize??(async (frame,opts)=>{
      const copy=bitmap(opts.resizeWidth,opts.resizeHeight);
      copies.push(copy);
      return copy;
    })
  });
  const message=data=>self.onmessage({data});
  const run=async(time,frame=bitmap())=>{
    await message({frame,time});
    assert.equal(frame.closed,1);
    assert.equal(replies.at(-1).type,'pose');
    return replies.at(-1).pose;
  };
  return {message,run,children,copies,timers,events,detector,replies};
}

test('Under OBS load a task yield merges body replies without relying on background timers',async()=>{
  class Channel {
    port1={};
    port2={postMessage:()=>setImmediate(()=>this.port1.onmessage())};
  }
  const h=harness({immediate:true,channel:Channel});
  await h.message({type:'load'});
  h.children[0].reply({type:'bodyReady'});
  for(const time of [0,310,645]){
    const frame=bitmap(640,360);
    await h.message({time,frame,loaded:true,overloaded:true});
    assert.equal(frame.closed,1);
    assert.equal(h.replies.at(-1).pose.bodyTime,time);
    assert.equal(h.detector.overloaded,true);
    assert.equal(h.copies.at(-1).width,448);
    assert.equal(h.copies.at(-1).height,252);
  }
  await h.run(890);
  assert.equal(h.detector.overloaded,false);
  assert.equal(h.copies.at(-1).width,640);
  assert.equal(h.timers.size,0);
});

test('Parallel scan merges a queued same-frame reply and sends at most 20 body frames per second',async()=>{
  const h=harness({immediate:true});
  await h.message({type:'load'});
  assert.equal(h.detector.localBody,false);
  assert.equal(h.replies[0].type,'ready');
  const [worker]=h.children;
  assert.equal(worker.sent[0].type,'loadBody');
  assert.equal((await h.run(0)).parallel,false);
  worker.reply({type:'bodyReady'});
  assert.equal((await h.run(10)).bodyTime,10);
  assert.equal(h.detector.nodes,points);
  assert.deepEqual(h.events,[['scan',0],['body',10],['scan',10]]);
  assert.equal((await h.run(59)).bodyTime,10);
  assert.equal((await h.run(60,bitmap(720,1280))).bodyTime,60);
  assert.deepEqual(h.copies.map(b=>[b.width,b.height]),[[640,360],[360,640]]);
  assert.equal(h.timers.size,0);
});

test('A slow pose task cannot block face or hands, enqueue frames or overwrite a newer result',async()=>{
  const h=harness();
  await h.message({type:'load'});
  const [worker]=h.children;
  worker.reply({type:'bodyReady'});
  for(const time of [0,32,64,96])assert.equal((await h.run(time)).time,time);
  assert.equal(h.copies.length,1);
  worker.reply({type:'body',points,time:0});
  assert.equal((await h.run(128)).bodyTime,0);
  worker.reply({type:'body',points,time:0});
  await h.run(192);
  assert.equal(h.copies.length,2);
  worker.reply({type:'body',points,time:128});
  assert.equal((await h.run(223)).bodyTime,128);
  const [expire]=h.timers.keys();
  expire();
  assert.ok(worker.terminated);
  worker.reply({type:'body',points,time:223});
  const next=await h.run(256);
  assert.equal(next.parallel,false);
  assert.equal(next.bodyTime,128);
  assert.equal(h.timers.size,0);
});

test('Unsupported nested workers use the original detector and late copies are closed',async()=>{
  for(const options of [{single:true},{blocked:true}]){
    const h=harness(options);
    await h.message({type:'load'});
    assert.ok(h.detector.localBody);
    assert.equal((await h.run(1)).parallel,false);
  }
  let resolve;
  const h=harness({resize:()=>new Promise(done=>{resolve=done;})});
  await h.message({type:'load'});
  const [child]=h.children;
  child.reply({type:'bodyReady'});
  await h.run(0);
  let prevented=false;
  child.onerror({preventDefault(){prevented=true;}});
  const copy=bitmap();
  resolve(copy);
  await new Promise(setImmediate);
  assert.ok(prevented && child.terminated);
  assert.equal(copy.closed,1);
  assert.equal((await h.run(80)).parallel,false);
  assert.equal(h.timers.size,0);
});

test('Pose startup timeouts and failed copies leave face and finger tracking active',async()=>{
  for(const loading of [true,false]){
    const h=harness({resize:async()=>{throw Error('resize failed');}});
    await h.message({type:'load'});
    const [child]=h.children;
    if(loading){
      const [expire]=h.timers.keys();
      expire();
    }else child.reply({type:'bodyReady'});
    assert.equal((await h.run(0)).parallel,false);
    assert.ok(child.terminated);
    child.reply({type:'bodyReady'});
    assert.equal((await h.run(50)).parallel,false);
    assert.equal(h.timers.size,0);
  }
});

test('Pose-only child returns 33 nodes, closes every frame and releases after consecutive failures',async()=>{
  const body={
    detectForVideo(frame,time){
      if(time>0)throw Error('bad image');
      return {landmarks:[points]};
    },
    close(){this.closed=true;}
  };
  const h=harness({body});
  await h.message({type:'loadBody'});
  assert.equal(h.children.length,0);
  assert.equal(h.replies[0].type,'bodyReady');
  for(const time of [0,50,100,150]){
    const frame=bitmap();
    await h.message({type:'body',time,frame});
    assert.equal(frame.closed,1);
    assert.equal(h.replies.at(-1).type,time===150?'error':'body');
  }
  assert.ok(body.closed);
  assert.equal(h.replies[1].points,points);
});
