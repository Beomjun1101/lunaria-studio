import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {gameOverlay,studioOrigin} from '../studio/game-overlay.js';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
const token='e'.repeat(64);
const png=new Blob(['portrait'],{type:'image/png'});
const encoder=readFileSync(new URL('../studio/overlay-encoder.js',import.meta.url),'utf8');
async function setup(t,{direct=false}={}){
  const posts=[],keys=[],ticks=[],events=[],statuses=[],workers=[];
  let now=0;
  const advance=ms=>{now+=ms;};
  async function fetch(url,request){
    const path=url.split('/').at(-1);
    posts.push(path);
    if(path==='open')return Response.json({token,layout:1,ticks:1,receiver:2,resumeMs:90000});
    assert.equal(request.headers['X-Lunaria-Overlay'],token);
    if(path==='keys'||path==='ticks'){
      const streams=path==='keys'?keys:ticks;
      return new Response(new ReadableStream({start(controller){
        streams.push({request,send:text=>controller.enqueue(new TextEncoder().encode(text)),end:()=>controller.close()});
      }}));
    }
    const result=path==='frame'?statuses.shift():204;
    return result==='resume'?new Response(null,{status:204,headers:{'X-Overlay-Resumed':'1'}}):
      new Response(null,{status:result??204});
  }
  const host={location:{origin:studioOrigin},performance:{timeOrigin:100,now:()=>now},fetch,
    document:{hidden:false,createElement:()=>({toBlob:callback=>callback(png)})}};
  if(direct){
    host.createImageBitmap=()=>assert.fail('unexpected bitmap read');
    host.OffscreenCanvas=class{
      getContext(){return this;}
      drawImage(){}
      async convertToBlob(){return png;}
      transferToImageBitmap(){return {close(){},width:8,height:8};}
    };
    host.Worker=class{
      constructor(){
        workers.push(this);
        const self=this.scope={postMessage:data=>queueMicrotask(()=>this.onmessage({data}))};
        runInNewContext(encoder,{self,fetch,performance:host.performance,
          OffscreenCanvas:host.OffscreenCanvas,AbortController,AbortSignal});
      }
      postMessage(data){if(!this.frozen)void this.scope.onmessage({data});}
      terminate(){this.stopped=true;}
    };
  }
  const overlay=gameOverlay(host,manual=>events.push(['closed',manual]),flag=>events.push(['recovery',flag]));
  t.after(()=>overlay.close());
  await overlay.start();
  async function draw(status=204){
    statuses.push(status);
    overlay.present({x:.25});
    await turn();
  }
  return {overlay,posts,ticks,keys,events,advance,draw,workers};
}

test('A healthy OBS worker can recover from a game stall without a permanent fall back to page encoding',async t=>{
  const {overlay,posts,workers,advance,draw}=await setup(t,{direct:true});
  await draw();
  workers[0].frozen=true;
  const old=overlay.target();
  overlay.present({x:.1});
  advance(320);
  old.transferToImageBitmap=()=>assert.fail('a stalled worker does not need more snapshots');
  overlay.present({x:.2});
  advance(1600);
  overlay.present({x:.3});
  assert.ok(workers[0].stopped);
  assert.equal(workers.length,2);
  assert.notEqual(overlay.target(),old);
  assert.deepEqual(posts,['open','frame']);
  await draw();
  assert.deepEqual(posts,['open','frame','frame']);
  // No spin if the worker cannot be brought back.
  for(const i of [1,2]){
    workers[i].frozen=true;
    overlay.present({x:.4});
    advance(1800);
    overlay.present({x:.5});
    assert.ok(workers[i].stopped);
  }
  assert.equal(workers.length,3);
  advance(33); // allow one tick of backoff after two consecutive timeouts
  await draw();
  assert.deepEqual(posts,['open','frame','frame','frame']);
});

test('Standby ticks survive unexpected EOF while a full-screen game obscures a visible studio',async t=>{
  const {overlay,ticks,posts}=await setup(t);
  let paints=0;
  overlay.syncTicks(()=>paints++,true);
  ticks[0].send('\n\n');
  ticks[0].end();
  await turn();
  assert.equal(paints,1);
  await new Promise(resolve=>setTimeout(resolve,550));
  assert.equal(ticks.length,2);
  ticks[1].send('\n');
  await turn();
  assert.equal(paints,2);
  overlay.close();
  ticks[1].send('\n');
  await turn();
  assert.equal(paints,2);
  assert.ok(ticks[1].request.signal.aborted);
  assert.deepEqual(posts,['open','ticks','ticks','stop']);
});

for(const direct of [true,false]){
  test((direct?'Worker':'Page')+' resumes the same OBS writer after a stall and never retries a revoked one',async t=>{
    const {draw,overlay,advance,posts,events}=await setup(t,{direct});
    await draw();
    for(let n=0;n<4;n++){advance(5000);await draw(503);}
    assert.ok(overlay.active);
    advance(1000);
    await draw('resume');
    assert.deepEqual(events,[['recovery',true],['recovery',false]]);
    await draw(410);
    assert.equal(overlay.active,false);
    assert.deepEqual(events.at(-1),['closed',true]);
    overlay.present({x:.4});
    assert.deepEqual(posts,['open',...Array(7).fill('frame'),'stop']);
  });
  test((direct?'Worker':'Page')+' restores only previously registered keys on resume, never after opting out',async t=>{
    const {draw,overlay,keys,advance}=await setup(t,{direct});
    const reports=[];
    overlay.syncKeys('chord:ZXC',()=>{},()=>{},result=>reports.push(result));
    keys[0].send('ready ZC\n');
    await draw();
    keys[0].end();
    await turn();
    assert.deepEqual(reports,['ZC',null]);
    await draw('resume');
    assert.equal(keys.length,2);
    assert.equal(keys[1].request.headers['X-Lunaria-Keys'],'chord:ZC');
    keys[1].send('ready ZC\n');
    await turn();
    // Lost resume ACK: the next successful frame detects the long interval.
    advance(15000);
    await draw();
    assert.equal(keys.length,3);
    keys[2].send('ready ZC\n');
    await turn();
    overlay.syncKeys(null);
    advance(15000);
    await draw('resume');
    assert.equal(keys.length,3);
    assert.ok(keys.every(stream=>stream.request.signal.aborted));
  });
}

test('Negotiated OBS recovery remains bounded even if the local bridge stays down',async t=>{
  const {overlay,draw,advance,events}=await setup(t);
  await draw();
  await draw(503);
  advance(90001);
  await draw(503);
  assert.equal(overlay.active,false);
  assert.deepEqual(events,[['closed',false]]);
});

test('A worker resumed after a game stall discards an expired bitmap before allocating a PNG',async()=>{
  let encoded=0,closed=0;
  const self={postMessage:msg=>{assert.equal(msg.relay,'encoded');encoded++;}};
  runInNewContext(encoder,{self,AbortController,performance:{timeOrigin:0,now:()=>400},
    OffscreenCanvas:class{constructor(){assert.fail('expired bitmap was encoded');}}});
  await self.onmessage({data:{relay:'connect',token}});
  await self.onmessage({data:{id:1,at:100,bounds:'{}',bitmap:{close(){closed++;}}}});
  assert.equal(encoded,1);
  assert.equal(closed,1);
});
