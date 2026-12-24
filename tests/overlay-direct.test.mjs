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

async function studio(t,{upload=ok,encode,unsupported=false,workerBlocked=false}={}){
  let now=1000,painted=0;
  const workerPosts=[],pagePosts=[],messages=[],bitmaps=[],disconnects=[],workers=[];
  class Surface{
    constructor(width,height){Object.assign(this,{width,height});}
    getContext(){return this;}
    drawImage(bitmap){this.value=bitmap.value;}
    async convertToBlob(){return encode?encode(this.value):png(this.value);}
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
      const self=this.scope={postMessage:data=>messages.push(()=>this.onmessage({data}))};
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
  return {overlay,draw,deliver,advance:ms=>{now+=ms;},workerPosts,pagePosts,disconnects,bitmaps,workers,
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
