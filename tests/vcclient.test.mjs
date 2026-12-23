import test from 'node:test';
import assert from 'node:assert/strict';
import {checkVC,connectVC,decodeReply,VoiceError} from '../studio/vcclient.js';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const base='http://127.0.0.1:18888/api/v1/';

function frame(samples){
  const bytes=new ArrayBuffer(24+4*samples.length);
  const view=new DataView(bytes);
  view.setUint32(0,23,true);
  view.setUint32(4,samples.length,true);
  view.setBigUint64(8,4800n,true);
  view.setBigUint64(16,240n,true);
  samples.forEach((v,i)=>view.setFloat32(24+4*i,v,true));
  return bytes;
}

// All traffic stays inside this test. Socket events are asynchronous as in
// the browser, but watchdog and handshake timers only run on demand.
function harness(t,rate=48000){
  const controller=new AbortController(),session=42;
  const route={input:'ws',output:'ws',monitor_device:null};
  const env={
    controller,status:{route,model:'voice-a',ws:null,state:'stopped'},
    settings:{model_id:'voice-a',global:{passthrough:false}},
    ready:{type:'ready',route,session,sample_rate:rate,out_sample_rate:rate,
      format:'f32',out_format:'f32',chunk_sec:.08},
    modules:[],requests:[],errors:[],incoming:[],outgoing:[],timers:new Set(),
    context:{sampleRate:rate,audioWorklet:{async addModule(url){env.modules.push(url.pathname);}}},
    connect:()=>connectVC(env.context,controller.signal,message=>env.errors.push(message)),
    posts:()=>env.requests.filter(r=>r.method==='POST').map(r=>r.path.split('?')[0]),
    async fireTimer(){
      assert.equal(env.timers.size,1);
      const [timer]=env.timers;
      env.timers.delete(timer);
      await timer();
    }
  };
  class Socket {
    readyState=0;
    bufferedAmount=0;
    constructor(url){
      env.socket=this;this.url=url;
      queueMicrotask(()=>{
        if(this.readyState!==0)return;
        this.readyState=1;this.onopen?.();
      });
    }
    send(data){
      if(typeof data!=='string'){env.outgoing.push(data);return;}
      env.hello=JSON.parse(data);
      if(env.stall)return;
      queueMicrotask(()=>{
        if(this.readyState!==1)return;
        env.status.ws={session};
        this.receive(JSON.stringify(env.ready));
      });
    }
    receive(data){this.onmessage?.({data});}
    close(){
      this.readyState=3;
      if(env.status.ws?.session===session)env.status.ws=null;
      this.onclose?.();
    }
  }
  class Worklet {
    constructor(context,name,options){
      env.worklet={context,name,options};
      this.port={
        close(){env.closedPort=true;},
        postMessage(data,transfer){env.incoming.push(structuredClone(data,{transfer}));}
      };
    }
  }
  const globals={
    WebSocket:Socket,AudioWorkletNode:Worklet,
    setTimeout(fn){env.timers.add(fn);return fn;},
    clearTimeout(fn){env.timers.delete(fn);},
    async fetch(url,options){
      const path=url.slice(base.length);
      env.requests.push({url,path,...options});
      options.signal.throwIfAborted();
      const reply=payload=>({ok:true,status:200,json:async()=>structuredClone(payload)});
      if(env.httpError)return {ok:false,status:env.httpError};
      if(path==='status')return reply(env.status);
      if(path==='settings')return reply({settings:env.settings});
      if(path.startsWith('start')){
        env.reserved=env.status.ws?.session;
        if(env.waitForStart)await env.waitForStart;
        env.status.state='running';
        return reply({settled:true,status:env.status});
      }
      if(path==='stop'){env.status.state='stopped';return reply({status:env.status});}
      throw Error('unexpected endpoint');
    }
  };
  for(const [name,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,value});
    t.after(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);
  }
  return env;
}

test('VCClient reply validates the little-endian sample count and skips all 24 metadata bytes',()=>{
  const pcm=frame([.25,-.75,0]);
  assert.deepEqual([...decodeReply(pcm,48000)],[.25,-.75,0]);
  const wrongCount=pcm.slice(0);
  new DataView(wrongCount).setUint32(4,3,false);
  for(const data of [null,'ready',new Uint8Array(pcm),frame([]),pcm.slice(0,27),
    pcm.slice(0,-1),wrongCount,frame(new Float32Array(96001))]){
    assert.throws(()=>decodeReply(data,48000),VoiceError);
  }
});

for(const rate of [44100,48000])test('VCClient negotiates mono f32 at '+rate+' Hz and plays only converted audio',async t=>{
  const v=harness(t,rate);
  const {node,close}=await v.connect();
  assert.equal(v.socket.url,'ws://localhost:18888/ws/audio');
  assert.equal(v.socket.binaryType,'arraybuffer');
  assert.deepEqual(v.hello,{type:'hello',sample_rate:rate,out_sample_rate:rate,channels:1,
    format:'f32',out_format:'f32'});
  assert.equal(v.reserved,42);
  assert.deepEqual(v.posts(),['start']);
  assert.match(v.modules[0],/\/vc-worklet\.js$/);
  assert.equal(v.worklet.name,'lunaria-vc');
  assert.equal(v.worklet.options.processorOptions.chunkSec,.08);
  const mic=new Float32Array(rate/100).fill(.25);
  node.port.onmessage({data:mic});
  assert.deepEqual(v.outgoing,[mic]);
  v.socket.bufferedAmount=rate*4;
  node.port.onmessage({data:mic});
  assert.equal(v.outgoing.length,1);
  v.socket.receive('{"type":"pong"}');
  assert.deepEqual(v.incoming,[]);
  v.socket.receive(frame([-.5,.75]));
  assert.deepEqual(v.incoming,[new Float32Array([-.5,.75])]);
  close();close();
  await tick();
  assert.equal(v.socket.readyState,3);
  assert.equal(v.closedPort,true);
  assert.equal(node.port.onmessage,null);
  assert.equal(v.timers.size,0);
  assert.deepEqual(v.errors,[]);
  assert.deepEqual(v.posts(),['start','stop']);
  for(const request of v.requests){
    assert.ok(request.url.startsWith(base));
    assert.equal(request.credentials,'omit');
    assert.equal(request.redirect,'error');
    assert.equal(request.referrerPolicy,'no-referrer');
    assert.equal(request.cache,'no-store');
  }
});

test('Preflight rejects unsafe or unavailable conversion before opening a socket',async t=>{
  const v=harness(t);
  for(const code of [401,403,409,500]){
    v.httpError=code;
    await assert.rejects(checkVC(v.controller.signal),VoiceError);
  }
  v.httpError=null;
  const initial=structuredClone({settings:v.settings,status:v.status});
  for(const change of [
    ()=>v.settings.model_id=null,()=>v.settings.global.passthrough=true,
    ()=>delete v.settings.global.passthrough,()=>v.status.state='error',()=>v.status.state='loading',
    ()=>v.status.ws={session:11},()=>v.status.route.input='mic',()=>v.status.route.output='speaker',
    ()=>v.status.route.monitor_device='speakers'
  ]){
    Object.assign(v,structuredClone(initial));
    change();
    await assert.rejects(v.connect(),VoiceError);
  }
  assert.ok(!v.socket&&!v.worklet);
  assert.deepEqual(v.posts(),[]);
});

test('A mismatched ready packet, timeout or cancelled handshake cannot start the engine',async t=>{
  const v=harness(t);
  const ready=v.ready;
  for(const changes of [{type:'error'},{sample_rate:44100},{out_sample_rate:44100},
    {format:'i16'},{out_format:'i16'},{chunk_sec:0},{session:null},{route:{input:'mic',output:'ws'}}]){
    v.ready={...ready,...changes};
    await assert.rejects(v.connect(),VoiceError);
    assert.equal(v.socket.readyState,3);
  }
  v.stall=true;
  const timeout=assert.rejects(v.connect(),VoiceError);
  await tick();await v.fireTimer();await timeout;
  const abort=assert.rejects(v.connect());
  await tick();v.controller.abort();await abort;
  assert.equal(v.socket.readyState,3);
  assert.equal(v.timers.size,0);
  assert.deepEqual(v.posts(),[]);
  assert.ok(!v.worklet);
});

test('Abort releases the browser socket without stopping a preexisting server',async t=>{
  const v=harness(t);
  v.status.state='running';
  await v.connect();
  v.controller.abort();
  await tick();
  assert.equal(v.closedPort,true);
  assert.equal(v.socket.readyState,3);
  assert.deepEqual(v.posts(),[]);
  assert.deepEqual(v.errors,[]);
  assert.equal(v.timers.size,0);
});

test('A corrupt frame ends playback once and cannot fall back to the raw input',async t=>{
  const v=harness(t);
  const {node,close}=await v.connect();
  const send=node.port.onmessage;
  v.socket.receive(new ArrayBuffer(12));
  send({data:new Float32Array([.9])});
  node.onprocessorerror?.();
  close();await tick();
  assert.equal(v.errors.length,1);
  assert.equal(v.closedPort,true);
  assert.equal(v.socket.readyState,3);
  assert.deepEqual(v.posts(),['start','stop']);
  assert.deepEqual(v.incoming,[]);
  assert.deepEqual(v.outgoing,[]);
});

test('The watchdog catches passthrough and never stops a replacement session',async t=>{
  const v=harness(t);
  await v.connect();
  await v.fireTimer();
  assert.deepEqual(v.errors,[]);
  v.settings.global.passthrough=true;
  await v.fireTimer();await tick();
  assert.equal(v.errors.length,1);
  assert.equal(v.closedPort,true);
  assert.equal(v.timers.size,0);
  v.settings.global.passthrough=false;
  await v.connect();
  v.status.ws={session:77};
  await v.fireTimer();await tick();
  assert.equal(v.errors.length,2);
  assert.deepEqual(v.posts(),['start','stop','start']);
  assert.equal(v.status.ws.session,77);
});

test('Cancellation frees the socket immediately while a pending model start settles',async t=>{
  const v=harness(t);
  let finish;
  v.waitForStart=new Promise(resolve=>{finish=resolve;});
  const started=assert.rejects(v.connect());
  await tick();
  assert.equal(v.socket.readyState,1);
  assert.deepEqual(v.posts(),['start']);
  v.controller.abort();
  assert.equal(v.socket.readyState,3);
  finish();
  await started;
  await tick();
  assert.deepEqual(v.posts(),['start','stop']);
  assert.equal(v.worklet,undefined);
  assert.deepEqual(v.errors,[]);
});
