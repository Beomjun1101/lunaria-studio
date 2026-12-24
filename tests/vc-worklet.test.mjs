import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../studio/vc-worklet.js',import.meta.url),'utf8');

function worklet(sampleRate,chunkSec=.08){
  let Processor;
  const packets=[];
  class AudioWorkletProcessor {
    port={
      postMessage(block,transfer){
        assert.ok(block instanceof Float32Array);
        assert.equal(transfer[0],block.buffer);
        packets.push(structuredClone(block,{transfer}));
      }
    };
  }
  runInNewContext(source,{sampleRate,AudioWorkletProcessor,Float32Array,
    registerProcessor(name,implementation){
      assert.equal(name,'lunaria-vc');Processor=implementation;
    }});
  const node=new Processor({processorOptions:{chunkSec}});
  function process(size,mic){
    const output=new Float32Array(size).fill(NaN);
    assert.ok(node.process([mic?[mic]:[]],[[output]]));
    return output;
  }
  return {packets,process,receive:data=>node.port.onmessage({data}),get depth(){return node.depth;}};
}

for(const rate of [44100,48000]){
  test(rate+' Hz preserves a negotiated two-second reply delivered 100 ms early',()=>{
    const long=worklet(rate,2),reply=new Float32Array(rate*2);
    long.receive(reply);
    long.process(rate*1.9+Math.round(rate*.024));
    assert.equal(long.depth,rate/10);
    long.receive(reply);
    assert.equal(long.depth,2*rate+rate/10);
    long.process(long.depth);
    assert.equal(long.depth,0);
  });
  const packet=rate/100,chunk=packet*8,lead=packet*2;
  test(rate+' Hz captures exact 10 ms transfers without letting the microphone reach playback',()=>{
    const {process,packets}=worklet(rate);
    const mic=Float32Array.from({length:rate},(_,i)=>Math.sin(.01*i)*.7);
    for(let i=0;i<mic.length;i+=128){
      const block=mic.subarray(i,i+128);
      assert.ok(process(block.length,block).every(v=>v===0));
    }
    assert.equal(packets.length,100);
    packets.forEach((data,i)=>assert.deepEqual(data,mic.slice(i*packet,(i+1)*packet)));
    // Disconnecting mid-packet cannot leak a partial utterance into the next one.
    process(128,mic.subarray(0,128));
    process(packet);
    process(packet,new Float32Array(packet).fill(-.25));
    assert.equal(packets.length,101);
    assert.ok(packets.at(-1).every(v=>v===-.25));
  });

  test(rate+' Hz plays only converted samples across jitter and ring wraps, then fades to silence',()=>{
    const {process,receive}=worklet(rate);
    const data=new Float32Array(chunk).fill(.5);
    const mic=new Float32Array(chunk+packet).fill(-.8);
    receive(data);
    assert.ok(process(lead,mic.subarray(0,lead)).every(v=>v===0));
    const first=process(packet,mic.subarray(0,packet));
    assert.ok(first[0]>0&&first[0]<.01);
    assert.equal(first.at(-1),.5);
    for(let i=0;i<20;i++){
      receive(data);
      const length=chunk+(i%2?packet:-packet);
      assert.ok(process(length,mic.subarray(0,length)).every(v=>v===.5));
    }
    const last=process(chunk-packet,mic.subarray(0,chunk-packet));
    assert.equal(last[0],.5);
    assert.ok(last.at(-1)>0&&last.at(-1)<.01);
    assert.ok(process(2*chunk,new Float32Array(2*chunk).fill(.7)).every(v=>v===0));
    receive(new Float32Array(chunk).fill(-.4));
    const resumed=process(lead+packet);
    assert.ok(resumed.slice(0,lead).every(v=>v===0));
    assert.ok(resumed.at(-1)<-.39);
  });

  test(rate+' Hz bounds stalled playback and discards old samples before resuming',()=>{
    const {receive,process}=worklet(rate);
    const old=new Float32Array(chunk).fill(.6);
    receive(old);
    process(lead+packet);
    for(let i=0;i<50;i++)receive(old);
    const recent=new Float32Array(chunk*10).fill(-.5);
    receive(recent);
    const out=process(3*chunk);
    assert.ok(out[0]>.59);
    assert.equal(out[packet],-.5);
    assert.ok(out.subarray(chunk+lead).every(v=>v===0));
    assert.equal(process(chunk).at(-1),0);
  });
}

test('Malformed converted blocks cannot insert invalid samples or enable direct monitoring',()=>{
  const {receive,process,packets}=worklet(48000,NaN);
  for(const invalid of [null,'ready',new Uint8Array(16),new Float32Array(0),{}])receive(invalid);
  const mic=new Float32Array(480);
  mic.set([NaN,Infinity,-Infinity,12,-8]);
  assert.ok(process(mic.length,mic).every(v=>v===0));
  assert.deepEqual(Array.from(packets[0].slice(0,5)),[0,0,0,1,-1]);
  const block=new Float32Array(3840);
  block.set([NaN,Infinity,-Infinity,12,-8],500);
  receive(block);
  const out=process(4800);
  assert.ok(out.every(v=>Number.isFinite(v)&&Math.abs(v)<=1));
  assert.deepEqual(Array.from(out.slice(1460,1465)),[0,0,0,1,-1]);
});
