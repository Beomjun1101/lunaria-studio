import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {gameOverlay,studioOrigin} from '../studio/game-overlay.js';

// Exercise both ends of the real worker protocol. Rendering, wall clocks,
// the local receiver and task delivery are all isolated in memory.
const source=readFileSync(new URL('../studio/overlay-encoder.js',import.meta.url),'utf8');
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const token='a'.repeat(64);
const ok=()=>new Response(null,{status:204,headers:{'X-Overlay-Ready':'1'}});
const png=id=>new Blob([String(id)],{type:'image/png'});

async function studio(t,{upload=ok,encode,allocate,unsupported=false,workerBlocked=false}={}){
  let now=1000,painted=0;
  const workerPosts=[],pagePosts=[],messages=[],bitmaps=[],disconnects=[],workers=[];
  const credits=[];
  class Surface{
    constructor(width,height){Object.assign(this,{width,height});}
    getContext(){allocate?.();return this;}
    drawImage(bitmap){this.value=bitmap.value;}
    async convertToBlob(){return encode?encode(this.value,this):png(this.value);}
    transferToImageBitmap(){
      const bitmap={width:this.width,height:this.height,value:this.value,closed:0,close(){this.closed++;}};
      bitmaps.push(bitmap);
      return bitmap;
    }
  }
  class Worker{
    constructor(url){
      if(workerBlocked)throw Error('Worker unavailable');
      assert.ok(url.pathname.endsWith('/studio/overlay-encoder.js'));
      workers.push(this);
      const self=this.scope={postMessage:data=>{
        if(data.relay==='encoded')credits.push(data.id);
        messages.push(()=>this.onmessage({data}));
      }};
      runInNewContext(source,{self,OffscreenCanvas:Surface,AbortController,AbortSignal,
        // The two performance.now() origins must never be compared directly.
        performance:{timeOrigin:10800,now:()=>now-800},
        fetch:async(url,request)=>{
          workerPosts.push({url,request});
          return upload(workerPosts.length);
        }});
    }
    postMessage(data,transfer){
      if(data.bitmap)assert.deepEqual(transfer,[data.bitmap]);
      void this.scope.onmessage({data});
    }
    terminate(){this.terminated=true;}
  }
  const canvas=()=>({toBlob(callback){callback(png(this.value));},cloneNode:canvas});
  const host={location:{origin:studioOrigin},performance:{timeOrigin:10000,now:()=>now},
    document:{createElement:canvas,hidden:false},Worker,
    OffscreenCanvas:unsupported?undefined:Surface,
    createImageBitmap:()=>assert.fail('Direct transfers must not wait for main-thread bitmap copies'),
    async fetch(url,request){
      if(url.endsWith('/open'))return Response.json({layout:1,token,receiver:2,confirmPaint:true});
      if(url.endsWith('/stop'))return ok();
      pagePosts.push({url,request});
      return ok();
    }};
  const overlay=gameOverlay(host,(...args)=>disconnects.push(args),undefined,()=>painted++);
  t.after(()=>overlay.close());
  assert.equal(await overlay.start(),true);
  function draw(id){
    overlay.target().value=id;
    overlay.present({x:id/10,y:.5,w:.2,h:.5,aspect:1.6});
  }
  async function deliver(){
    await turn();
    while(messages.length)messages.shift()();
    await turn();
  }
  return {overlay,draw,deliver,advance:ms=>{now+=ms;},workerPosts,pagePosts,disconnects,bitmaps,workers,credits,
    get painted(){return painted;}};
}

async function check(posts,expected){
  assert.equal(posts.length,expected.length);
  for(const [i,{url,request}] of posts.entries()){
    assert.equal(url,'http://127.0.0.1:18765/overlay/frame');
    assert.equal(request.method,'POST');
    assert.equal(request.credentials,'omit');
    assert.equal(request.referrerPolicy,'no-referrer');
    assert.equal(request.redirect,'error');
    assert.equal(request.headers['X-Lunaria-Overlay'],token);
    assert.equal(request.headers['Content-Type'],'image/png');
    assert.equal(JSON.parse(request.headers['X-Lunaria-Layout']).x,expected[i]/10);
    assert.equal(await request.body.text(),String(expected[i]));
  }
}

test('Worker relays OBS paints separately from successful uploads, including stall and recovery',async t=>{
  let obs='0,-1';
  const s=await studio(t,{upload:()=>new Response(null,{status:204,headers:{
    'X-Overlay-Ready':'1','X-Lunaria-OBS':obs
  }})});
  assert.equal(s.overlay.obsStatus(),null);
  s.draw(1);await s.deliver();
  assert.deepEqual(s.overlay.obsStatus(),{fps:0,age:Infinity});
  obs='26,21';
  s.draw(2);await s.deliver();
  assert.deepEqual(s.overlay.obsStatus(),{fps:26,age:21});
  s.advance(1700);
  assert.deepEqual(s.overlay.obsStatus(),{fps:0,age:1721});
  obs='32,8';
  s.draw(3);await s.deliver();
  assert.deepEqual(s.overlay.obsStatus(),{fps:32,age:8});
  s.draw(4);
  await turn();
  s.advance(1600);
  await s.deliver();
  assert.deepEqual(s.overlay.obsStatus(),{fps:0,age:1608});
  s.overlay.close();
  assert.equal(s.overlay.obsStatus(),null);
});

test('The worker delivers the portrait before the page handles any worker callbacks',async t=>{
  const s=await studio(t);
  s.draw(1);
  await turn();
  await check(s.workerPosts,[1]);
  assert.equal(s.pagePosts.length,0);
  assert.equal(s.bitmaps[0].closed,1);
  assert.equal(s.overlay.waiting,true);
  await s.deliver();
  assert.equal(s.overlay.waiting,false);
  assert.equal(s.painted,1);
  assert.equal(s.overlay.sampleRate(1000),null);
  s.draw(2);
  await s.deliver();
  assert.equal(s.overlay.sampleRate(2000),1);
  assert.equal(s.painted,1);
});

test('A busy worker sends the newest waiting pose only, with its matching bounds',async t=>{
  const first=Promise.withResolvers();
  const s=await studio(t,{upload:n=>n===1?first.promise:ok()});
  for(let i=1;i<=4;i++){s.draw(i);await s.deliver();s.advance(32);}
  await check(s.workerPosts,[1]);
  first.resolve(ok());
  await s.deliver();
  await check(s.workerPosts,[1,4]);
  assert.equal(s.pagePosts.length,0);
  assert.ok(s.bitmaps.every(b=>b.closed===1));
});

for(const first of [1,2]){
  test('Two independent PNGs overlap and free a credit when pose '+first+' finishes first',async t=>{
    const tasks=new Map(),surfaces=new Set(),upload=Promise.withResolvers();
    const s=await studio(t,{upload:n=>n===1?upload.promise:ok(),encode:async(id,surface)=>{
      const task=Promise.withResolvers();
      tasks.set(id,task);
      surfaces.add(surface);
      await task.promise;
      // Read back the surface only at completion, not at invocation.
      return png(surface.value);
    }});
    for(const i of [1,2,3,4]){s.draw(i);await s.deliver();}
    assert.deepEqual(s.credits,[1]);
    assert.deepEqual([...tasks.keys()],[1,2]);
    assert.equal(surfaces.size,2);
    assert.deepEqual(s.bitmaps.map(b=>b.closed),[1,1,1,0]);
    tasks.get(first).resolve();
    await s.deliver();
    assert.deepEqual(s.credits,[1,2]);
    assert.deepEqual([...tasks.keys()],[1,2,4]);
    assert.equal(surfaces.size,2);
    tasks.get(4).resolve();
    await s.deliver();
    tasks.get(3-first).resolve();
    await s.deliver();
    assert.deepEqual(s.credits,[1,2,4]);
    await check(s.workerPosts,[first]);
    upload.resolve(ok());
    await s.deliver();
    await check(s.workerPosts,[first,4]);
    assert.ok(s.bitmaps.every(b=>b.closed===1));
    assert.equal(s.pagePosts.length,0);
  });
}

test('Loopback denial retries the freshest waiting PNG, then ignores a delayed direct encode',async t=>{
  const blocked=Promise.withResolvers(),late=Promise.withResolvers();
  const s=await studio(t,{upload:()=>blocked.promise,encode:id=>id===2?late.promise:png(id)});
  for(const i of [1,2,3]){s.draw(i);await s.deliver();}
  blocked.reject(TypeError('blocked'));
  await s.deliver();
  s.draw(4);
  await s.deliver();
  late.resolve(png(2));
  await s.deliver();
  await check(s.workerPosts,[1]);
  await check(s.pagePosts,[3,4]);
  assert.ok(s.bitmaps.every(b=>b.closed===1));
  assert.deepEqual(s.disconnects,[]);
});

test('A second surface allocation failure preserves the first PNG and limits subsequent memory use',async t=>{
  let allocated=0;
  const first=Promise.withResolvers(),third=Promise.withResolvers();
  const s=await studio(t,{
    allocate(){if(++allocated>1)throw Error('no spare canvas');},
    encode:id=>id===1?first.promise:id===3?third.promise:png(id)
  });
  for(const i of [1,2,3]){s.draw(i);await s.deliver();}
  assert.deepEqual(s.credits,[1]);
  first.resolve(png(1));
  await s.deliver();
  assert.deepEqual(s.credits,[1,2]);
  s.draw(4);
  third.resolve(png(3));
  await s.deliver();
  await s.deliver();
  await check(s.workerPosts,[1,3,4]);
  assert.equal(allocated,2);
  assert.ok(s.bitmaps.every(b=>b.closed===1));
  assert.equal(s.pagePosts.length,0);
});

test('A failed early-credit encode cannot mask persistent failure or strand the page',async t=>{
  const first=Promise.withResolvers();
  const s=await studio(t,{encode:id=>id===1?first.promise:null});
  s.draw(1);
  await s.deliver();
  assert.deepEqual(s.credits,[1]);
  first.reject(Error('PNG failed'));
  await s.deliver();
  s.draw(2);
  await s.deliver();
  assert.equal(s.workers[0].terminated,true);
  s.draw(3);
  await s.deliver();
  assert.equal(s.workerPosts.length,0);
  await check(s.pagePosts,[3]);
  assert.deepEqual(s.bitmaps.map(b=>b.closed),[1,1]);
  assert.equal(s.painted,1);
});

test('An HTTP error resetting the pending ID cannot start a third PNG or starve the next pose',async t=>{
  const failed=Promise.withResolvers(),second=Promise.withResolvers(),third=Promise.withResolvers();
  const started=[];
  const s=await studio(t,{upload:n=>n===1?failed.promise:ok(),encode:id=>{
    started.push(id);
    return id===2?second.promise:id===3?third.promise:png(id);
  }});
  for(const i of [1,2,3]){s.draw(i);await s.deliver();}
  failed.resolve(new Response(null,{status:503}));
  await s.deliver();
  for(const i of [4,5]){s.draw(i);await s.deliver();}
  assert.deepEqual(started,[1,2,3]);
  third.resolve(png(3));
  await s.deliver();
  second.resolve(png(2));
  await s.deliver();
  assert.deepEqual(started,[1,2,3,5]);
  await check(s.workerPosts,[1,3,5]);
  assert.ok(s.bitmaps.every(b=>b.closed===1));
  assert.equal(s.painted,1);
});

test('Waiting and still-encoding poses expire at 250 ms, then a fresh capture resumes',async t=>{
  for(const slow of ['upload','encode']){
    const first=Promise.withResolvers();
    const s=await studio(t,slow==='upload'?{upload:n=>n===1?first.promise:ok()}:
      {encode:id=>id===1?first.promise:png(id)});
    s.draw(1);
    await s.deliver();
    if(slow==='upload'){s.draw(2);await s.deliver();}
    s.advance(250);
    first.resolve(slow==='upload'?ok():png(1));
    await s.deliver();
    s.draw(3);
    await s.deliver();
    await check(s.workerPosts,slow==='upload'?[1,3]:[3]);
    assert.equal(s.pagePosts.length,0);
    assert.equal(s.painted,1);
  }
});

test('A worker denied loopback retries the same PNG once on the page and keeps encoding',async t=>{
  const s=await studio(t,{upload:()=>{throw TypeError('blocked');}});
  for(const i of [1,2,3]){s.draw(i);await s.deliver();s.advance(32);}
  await check(s.workerPosts,[1]);
  await check(s.pagePosts,[1,2,3]);
  assert.equal(s.workerPosts[0].request.body,s.pagePosts[0].request.body);
  assert.equal(s.painted,1);
  assert.deepEqual(s.disconnects,[]);
});

test('Unsupported surfaces or a blocked worker leave the original page transport usable',async t=>{
  for(const options of [{unsupported:true},{workerBlocked:true}]){
    const s=await studio(t,options);
    s.draw(1);
    await s.deliver();
    await check(s.pagePosts,[1]);
    assert.equal(s.workerPosts.length,0);
    assert.equal(s.painted,1);
  }
});

test('Revoked writer credentials close the session without retrying on the page',async t=>{
  const s=await studio(t,{upload:()=>new Response(null,{status:410})});
  s.draw(1);
  await s.deliver();
  assert.equal(s.overlay.active,false);
  assert.deepEqual(s.disconnects,[[true]]);
  assert.equal(s.pagePosts.length,0);
});

test('A stuck detached canvas never uploads an empty fallback before the model repaints',async t=>{
  const s=await studio(t,{encode:()=>new Promise(()=>{})});
  s.draw(1);
  s.advance(1550);
  s.draw(2);
  await s.deliver();
  assert.equal(s.workers[0].terminated,true);
  assert.equal(s.pagePosts.length,0);
  s.draw(3);
  await s.deliver();
  assert.equal(s.pagePosts.length,1);
  assert.equal(JSON.parse(s.pagePosts[0].request.headers['X-Lunaria-Layout']).x,.3);
});

test('Renewal retires the previous worker and ignores a delayed paint acknowledgement',async t=>{
  const s=await studio(t);
  const first=s.overlay.target();
  s.draw(1);
  await turn();
  assert.notEqual(s.overlay.target(true),first);
  assert.equal(s.workers[0].terminated,true);
  await s.deliver();
  assert.equal(s.painted,0);
  assert.equal(s.overlay.waiting,true);
  s.draw(2);
  await s.deliver();
  assert.equal(s.painted,1);
  await check(s.workerPosts,[1,2]);
  assert.equal(s.pagePosts.length,0);
});
