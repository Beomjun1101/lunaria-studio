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
  let stale,elapsed=0,now=0;
  await runInNewContext(source,{
    Date:{now:()=>now},
    document:{querySelector:()=>canvas},
    clearTimeout(){stale=null;},
    setTimeout(resolve,ms){
      if(ms===5000){stale=resolve;elapsed=0;return 1;}
      waits.push(ms);elapsed+=ms;
      if(elapsed>=5000&&stale){stale();stale=null;}
      resolve();
    },
    async fetch(path,config){
      assert.equal(path,'frame');
      assert.equal(config.credentials,'omit');
      assert.equal(config.redirect,'error');
      assert.equal(config.headers['X-Lunaria-Poll'],'1');
      assert.equal(config.headers['X-Lunaria-Painted'],paints.some(v=>v!=='clear')?'1':undefined);
      if(!sequence.length)return {ok:false,status:410};
      const name=sequence.shift();
      events.push(name);
      if(name==='idle'){
        now+=1000;
        elapsed+=1000;
        if(elapsed>=5000&&stale)stale();
        return {ok:true,status:204,headers:new Headers({'X-Lunaria-Idle':'1'})};
      }
      if(name==='offline')throw Error('connection dropped');
      return {ok:typeof name==='string',status:typeof name==='string'?200:name,blob:async()=>name};
    },
    async createImageBitmap(name){
      if(name==='bad')throw Error('decoder busy');
      if(name==='late')now+=350;
      return {name,width:30,height:20,close(){events.push('close');}};
    }
  });
  return {paints,waits,events};
}

test('Idle polls hold a single desktop draw, skip a suspended decode and resume without backoff',async()=>{
  const {paints,waits,events}=await playback('first',...Array(7).fill('idle'),'late','live',410);
  assert.deepEqual(paints,['first','live','clear']);
  assert.equal(events.filter(v=>v==='close').length,3);
  assert.deepEqual(waits,[]);
});

test('The desktop viewer keeps the last good image across temporary decoding and fetch errors',async()=>{
  const {paints,waits,events}=await playback('a','bad','offline',503,'b',410);
  assert.deepEqual(paints,['a','b','clear']);
  assert.equal(events.filter(v=>v==='close').length,2);
  assert.ok(waits.length>=2&&waits.every(ms=>ms>=16));
});

test('A revoked output stops immediately and initial unconfirmed reads have a finite retry budget',async()=>{
  for(const status of [401,403,404,409,410]){
    const result=await playback('first',status,'no');
    assert.deepEqual(result.paints,['first','clear']);
    assert.deepEqual(result.waits,[]);
  }
  const {waits}=await playback(...Array(20).fill('offline'));
  assert.ok(waits.length>1&&waits.length<12);
});

test('An active receiver clears stale pixels during repeated drops and resumes on the same path',async()=>{
  for(const fault of ['offline','bad',503,429,408]){
    const {paints,waits,events}=await playback('first',...Array(18).fill(fault),'live',410,'revoked');
    assert.deepEqual(paints,['first','clear','live','clear']);
    assert.equal(waits.length,18);
    assert.equal(Math.max(...waits),2000);
    assert.ok(!events.includes('revoked'));
  }
});

test('OBS keeps its last draw over idle, packet loss and failed decodes, clearing on stop and revocation',async()=>{
  const script=readFileSync(new URL('../desktop/obs-player.js',import.meta.url),'utf8');
  const frames=[1,'idle','timeout',503,2,3,4,'stop',5,410];
  const draws=[],reads=[],closed=[],delays=[];
  const ctx={
    drawImage(image,...box){draws.push([image.id,...box]);},
    clearRect(){draws.push('clear');}
  };
  const canvas={width:1920,height:1080,getContext:()=>ctx};
  let now=0,stale;
  await runInNewContext(script,{
    document:{querySelector:()=>canvas},Date:{now:()=>now},
    AbortSignal:{timeout:()=>({aborted:false})},
    clearTimeout(){stale=null;},
    setTimeout(fn,ms){
      if(ms===5000){stale=fn;return 1;}
      delays.push(ms);
      fn();
    },
    async fetch(path,{headers,signal}){
      const frame=frames.shift()??410;
      reads.push([headers['X-Last-Frame'],headers['X-Read-Frame']]);
      if(frame==='timeout'){signal.aborted=true;throw Error('late poll');}
      if(frame==='idle'||frame==='stop')
        return {status:204,headers:new Headers(frame==='idle'?{'X-Lunaria-Idle':'1'}:{})};
      if(frame>=400)return {ok:false,status:frame};
      const layout={x:.7,y:.5,w:.3,h:.5,aspect:16/9};
      return {ok:true,status:200,blob:async()=>frame,
        headers:new Headers({'X-Frame':String(frame),'X-Layout':JSON.stringify(layout)})};
    },
    async createImageBitmap(id){
      if(id===2)now+=350;
      if(id===3)throw Error('decode failed');
      return {id,close(){closed.push(id);}};
    }
  });
  assert.equal(ctx.globalCompositeOperation,'copy');
  assert.deepEqual(draws,[[1,1344,540,576,540],[4,1344,540,576,540],'clear',[5,1344,540,576,540],'clear']);
  assert.deepEqual(reads.slice(4),[['1','1'],['1','2'],['1','3'],['4','4'],['0','0'],['5','5']]);
  assert.deepEqual(closed,[1,2,4,5]);
  assert.deepEqual(delays,[32,64]);
  assert.equal(stale,null);
});

function writer(...statuses){
  let time=0;
  const callbacks=[],frames=[],ended=[],retrying=[];
  function canvas(){return {toBlob(f){callbacks.push(f);},cloneNode:canvas};}
  const host={performance:{now:()=>time},document:{createElement:canvas},
    async fetch(path,options){
      frames.push(options.headers['X-Lunaria-Layout']);
      const status=statuses.shift()??204;
      return {status,ok:status===204};
    }};
  const mirror=gameOverlay(host,manual=>ended.push(manual),flag=>retrying.push(flag));
  mirror.syncLocal(true);
  return {callbacks,frames,mirror,ended,retrying,tick:dt=>{time+=dt;}};
}
const png=new Blob(['test'],{type:'image/png'});
test('Only the freshest encoded pose waits for a slow POST and only accepted uploads count',async()=>{
  let now=0,finish;
  const sent=[];
  const canvas={toBlob:done=>done(png)};
  const mirror=gameOverlay({performance:{now:()=>now},document:{createElement:()=>canvas},
    async fetch(path,{headers}){
      sent.push(JSON.parse(headers['X-Lunaria-Layout']).x);
      if(sent.length===1)await new Promise(resolve=>{finish=resolve;});
      return {ok:true,status:204};
    }},()=>assert.fail('unexpected disconnect'));
  mirror.syncLocal(true);
  assert.equal(mirror.sampleRate(0),null);
  mirror.present({x:.1});
  for(const x of [.2,.3,.4]){now+=31;mirror.present({x});}
  assert.deepEqual(sent,[.1]);
  finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(sent,[.1,.4]);
  assert.equal(mirror.sampleRate(1000),2);
  assert.equal(mirror.sampleRate(2000),0);
  mirror.close();
  mirror.syncLocal(true);
  assert.equal(mirror.sampleRate(3000),null);
});
test('Failed uploads do not count as transfers or flush stale queued images',async()=>{
  const {callbacks,frames,mirror}=writer(503,204);
  mirror.sampleRate(0);
  mirror.present({x:.1});
  const first=callbacks.shift()(png);
  mirror.present({x:.2});
  await callbacks.shift()(png);
  await first;
  assert.equal(mirror.sampleRate(1000),0);
  assert.deepEqual(frames,[JSON.stringify({x:.1})]);
  mirror.present({x:.3});
  await callbacks.shift()(png);
  assert.equal(mirror.sampleRate(2000),1);
});
test('Mirror uploads back off, recover without reopening and stop immediately on revocation',async()=>{
  for(const status of [401,403,404,410]){
    const {callbacks,frames,mirror,ended,retrying,tick}=writer(...Array(8).fill(503),204,status);
    for(let i=0;i<10;i++){
      tick(850);mirror.present({x:i/10});
      assert.equal(callbacks.length,1);
      await callbacks.shift()(png);
      if(i>=1&&i<8){
        mirror.present({x:.999});assert.equal(callbacks.length,0);
      }
    }
    assert.equal(frames.length,10);
    assert.equal(frames[8],JSON.stringify({x:.8}));
    assert.deepEqual(retrying,[true,false]);
    assert.deepEqual(ended,[status===410]);
    assert.ok(!mirror.active);
    tick(500);mirror.present({x:1});assert.equal(callbacks.length,0);
  }
});

test('An extended upload outage or a user close cannot restart the mirror',async()=>{
  for(const manual of [false,true]){
    const {callbacks,mirror,ended,tick}=writer(503,503);
    mirror.present({x:0});await callbacks.shift()(png);
    tick(10500);mirror.present({x:.5});
    if(manual)mirror.close();
    await callbacks.shift()(png);
    assert.equal(mirror.active,false);
    assert.deepEqual(ended,manual?[]:[false]);
    mirror.present({x:1});assert.equal(callbacks.length,0);
  }
});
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

test('A delayed encoder callback cannot upload an old image after suspension',async()=>{
  const {callbacks,frames,mirror,tick}=writer();
  mirror.present({x:.1});
  tick(2700);
  await callbacks.shift()(png);
  assert.equal(frames.length,0);
  mirror.present({x:.9});
  await callbacks.shift()(png);
  assert.deepEqual(frames,[JSON.stringify({x:.9})]);
});
