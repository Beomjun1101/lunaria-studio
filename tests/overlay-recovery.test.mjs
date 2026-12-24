import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {gameOverlay} from '../studio/game-overlay.js';

const source=readFileSync(new URL('../desktop/receiver.js',import.meta.url),'utf8');
async function playback(...sequence){
  const paints=[],waits=[];
  const ctx={drawImage(image){paints.push(image.name);},clearRect(){paints.push('clear');}};
  const canvas={getContext:()=>ctx};
  const events=[];
  await runInNewContext(source,{
    document:{querySelector:()=>canvas},
    setTimeout(resolve,ms){waits.push(ms);resolve();},
    async fetch(path,config){
      assert.equal(path,'frame');
      assert.equal(config.credentials,'omit');
      assert.equal(config.redirect,'error');
      assert.ok(sequence.length);
      const name=sequence.shift();
      events.push(name);
      if(name==='offline')throw Error('connection dropped');
      return {ok:typeof name==='string',status:typeof name==='string'?200:name,blob:async()=>name};
    },
    async createImageBitmap(name){
      if(name==='bad')throw Error('decoder busy');
      return {name,width:30,height:20,close(){events.push('close');}};
    }
  });
  return {paints,waits,events};
}

test('The desktop viewer keeps the last good image across temporary decoding and fetch errors',async()=>{
  const {paints,waits,events}=await playback('a','bad','offline',503,'b',410);
  assert.deepEqual(paints,['a','b','clear']);
  assert.equal(events.filter(v=>v==='close').length,2);
  assert.ok(waits.length>=2&&waits.every(ms=>ms>=16));
});

test('A revoked output stops immediately, repeated transient failures have a finite retry budget',async()=>{
  for(const status of [401,403,404,409,410]){
    const result=await playback('first',status,'no');
    assert.deepEqual(result.paints,['first','clear']);
    assert.deepEqual(result.waits,[]);
  }
  const {waits}=await playback(...Array(20).fill('offline'));
  assert.ok(waits.length>1&&waits.length<12);
});

function writer(){
  let time=0;
  const callbacks=[],frames=[];
  function canvas(){return {toBlob(f){callbacks.push(f);},cloneNode:canvas};}
  const host={performance:{now:()=>time},document:{createElement:canvas},
    async fetch(path,options){frames.push(options.headers['X-Lunaria-Layout']);return {ok:true};}};
  const mirror=gameOverlay(host,()=>{});
  mirror.syncLocal(true);
  return {callbacks,frames,mirror,tick:dt=>{time+=dt;}};
}
const png=new Blob(['test'],{type:'image/png'});
test('A stuck PNG encoder can recover without delivering a late frame over a new one',async()=>{
  const {callbacks,frames,mirror,tick}=writer();
  mirror.present({x:.1});
  tick(50);mirror.present({x:.2});
  assert.equal(callbacks.length,1);
  tick(2200);mirror.present({x:.7});
  assert.equal(callbacks.length,2);
  await callbacks[0](png);
  mirror.present({x:.8});
  assert.equal(callbacks.length,2);
  await callbacks[1](png);
  assert.deepEqual(frames,[JSON.stringify({x:.7})]);
});
test('An avatar update retires the old encoder without restarting the game window',async()=>{
  const {callbacks,frames,mirror}=writer();
  mirror.present({x:.2});
  mirror.target(true);mirror.present({x:.4});
  assert.equal(callbacks.length,2);
  await callbacks[1](png);await callbacks[0](png);
  assert.deepEqual(frames,[JSON.stringify({x:.4})]);
  assert.ok(mirror.active);
});
