import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
import {gameOverlay} from '../studio/game-overlay.js';

const png=new Blob(['avatar'],{type:'image/png'});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(){
  const captures=[],sent=[],workers=[];
  let time=0;
  class Worker{
    constructor(url){
      assert.ok(url.pathname.endsWith('/studio/overlay-encoder.js'));
      workers.push(this);
    }
    postMessage(data,transfer){
      assert.deepEqual(Object.keys(data).sort(),['bitmap','id']);
      assert.deepEqual(transfer,[data.bitmap]);
      captures.push(data);
    }
    terminate(){this.closed=true;}
  }
  const canvas=()=>({
    toBlob:()=>assert.fail('Hidden tab scheduled an idle callback'),
    toDataURL:()=>'data:image/png;base64,YXZhdGFy',
    cloneNode:canvas
  });
  const host={Worker,OffscreenCanvas:class{},document:{hidden:true,createElement:canvas},
    performance:{now:()=>time},async createImageBitmap(source){
      return {source,close(){this.closed=true;}};
    },async fetch(path,{body,headers}){
      sent.push([JSON.parse(headers['X-Lunaria-Layout']).x,await body.text()]);
      return {status:204,ok:true};
    }};
  const overlay=gameOverlay(host,()=>assert.fail('disconnected'));
  overlay.syncLocal(true);
  return {overlay,host,worker:workers[0],captures,sent,advance:ms=>{time+=ms;}};
}

test('A hidden studio sends isolated avatar bitmaps and never replays retired captures',async()=>{
  const {overlay,worker,captures,sent}=setup();
  overlay.present({x:.1});
  overlay.present({x:.2});
  await tick();
  assert.equal(captures.length,1);
  assert.equal(captures[0].bitmap.source,overlay.target());
  overlay.target(true);
  overlay.present({x:.5});
  await tick();
  assert.equal(captures.length,2);
  assert.notEqual(captures[0].bitmap.source,captures[1].bitmap.source);
  for(const {id} of captures)await worker.onmessage({data:{id,blob:png}});
  assert.deepEqual(sent,[[.5,'avatar']]);
  overlay.close();
  assert.equal(worker.closed,true);
});

test('When an encode spans a render deadline only the newest fresh snapshot follows it',async()=>{
  const {overlay,worker,captures,sent,advance}=setup();
  const finish=i=>worker.onmessage({data:{id:captures[i].id,blob:png}});
  overlay.present({x:.1});
  await tick();
  advance(31);
  overlay.present({x:.2});
  await tick();
  advance(31);
  overlay.present({x:.3});
  await tick();
  assert.equal(captures.length,1);
  await finish(0);
  assert.equal(captures.length,2);
  advance(31);
  overlay.present({x:.4});
  await tick();
  advance(32);
  await finish(1);
  assert.equal(captures.length,2);
  assert.deepEqual(sent,[[.1,'avatar'],[.3,'avatar']]);
  overlay.close();
});

test('Closing with an unresolved bitmap releases it without posting or drawing',async()=>{
  const {overlay,host,worker,captures,sent}=setup();
  const image={close(){this.closed=true;}};
  host.createImageBitmap=async()=>image;
  overlay.present({x:.1});
  overlay.close();
  await tick();
  assert.ok(worker.closed&&image.closed);
  assert.equal(captures.length+sent.length,0);
});

test('An unavailable or stalled worker falls back without passing stale frames through',async()=>{
  for(const error of ['error','timeout','encode']){
    const {overlay,worker,advance,captures,sent}=setup();
    overlay.present({x:.2});
    await tick();
    const {id}=captures[0];
    if(error==='error')worker.onerror();
    else if(error==='timeout')advance(1650);
    else worker.onmessage({data:{id,blob:null}});
    overlay.present({x:.9});
    await worker.onmessage({data:{id,blob:png}});
    await tick();
    assert.ok(worker.closed);
    assert.deepEqual(sent,[[.9,'avatar']]);
    overlay.close();
  }
});

test('Worker replaces transparent pixels, resizes on demand and cleans up after encode errors',async()=>{
  const source=readFileSync(new URL('../studio/overlay-encoder.js',import.meta.url),'utf8');
  const self={postMessage:message=>output.push(message)},output=[];
  let surfaces=0;
  class Surface{
    constructor(width,height){Object.assign(this,{width,height});surfaces++;}
    getContext(){return this;}
    drawImage(bitmap){
      assert.equal(this.globalCompositeOperation,'copy');
      assert.equal(this.width,bitmap.width);
      this.fail=bitmap.fail;
    }
    async convertToBlob({type}){
      assert.equal(type,'image/png');
      if(this.fail)throw Error('encoder unavailable');
      return png;
    }
  }
  runInNewContext(source,{self,OffscreenCanvas:Surface});
  for(const id of [0,1,2]){
    const bitmap={width:id===2?400:200,height:320,fail:id===1,close(){this.closed=true;}};
    await self.onmessage({data:{id,bitmap}});
    assert.equal(output[id].id,id);
    assert.equal(output[id].blob,id===1?null:png);
    assert.equal(bitmap.closed,true);
  }
  assert.equal(surfaces,2);
});
