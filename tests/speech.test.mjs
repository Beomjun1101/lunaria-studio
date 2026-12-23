import test from 'node:test';
import assert from 'node:assert/strict';
import {SpeechMouth} from '../studio/speech.js';
import {setupVoice} from '../studio/voice.js';

const dt=1/32;
const vowel=[[180,-33],[360,-37],[540,-38],[900,-42],[1440,-45]];
const bright=[[180,-43],[360,-40],[900,-33],[1800,-35]];
const closed={jaw:0,round:0,speaking:false};
class Node {
  connect(next){this.next=next;return next;}
}
class Spectrum extends Node {
  tones=[];
  constructor(rate=48000){super();this.rate=rate;}
  get frequencyBinCount(){return this.fftSize/2;}
  getFloatFrequencyData(data){
    data.fill(this.noise??-Infinity);
    for(const [hz,db] of this.tones)data[Math.round(hz*this.fftSize/this.rate)]=db;
  }
}
function repeat(mouth,n,muted=false){
  return Array.from({length:n},()=>mouth.read(dt,muted));
}

test('Only sustained voiced energy starts speech, even with loud hiss, wind, hum or clicks',()=>{
  for(const rate of [16000,44100,48000,96000]){
    const a=new Spectrum(rate),mouth=new SpeechMouth(a,rate);
    for(const [noise,tones] of [[-Infinity,[]],[-38,[]],[-75,[[44,-19],[58,-20]]],
      [-85,[[230,-15]]],[-Infinity,vowel.map(([hz,db])=>[hz,db-50])]]){
      a.tones=tones;
      a.noise=noise;
      for(const frame of repeat(mouth,32))assert.deepEqual(frame,closed);
    }
    a.tones=vowel;
    assert.deepEqual(mouth.read(.1),closed);
    a.tones=[];
    assert.deepEqual(mouth.read(dt),closed);
  }
});

test('Speech follows syllable level and vowel shape at common sample rates, including quiet speech',()=>{
  for(const rate of [16000,44100,48000,96000]){
    const a=new Spectrum(rate),mouth=new SpeechMouth(a,rate);
    a.tones=vowel.map(([hz,db])=>[hz,db-18]);
    const first=repeat(mouth,9);
    assert.ok(first[1].speaking&&first.at(-1).jaw>.2);
    a.tones=vowel;
    const loud=repeat(mouth,10).at(-1);
    assert.ok(loud.jaw>first.at(-1).jaw+.18);
    a.tones=bright;
    const wide=repeat(mouth,10).at(-1);
    assert.ok(wide.speaking&&wide.round<loud.round-.12);
    a.tones=[];
    const pause=mouth.read(dt);
    assert.ok(pause.speaking&&pause.jaw>0&&pause.jaw<wide.jaw);
    a.tones=vowel;
    assert.ok(mouth.read(dt).jaw>pause.jaw);
    a.tones=[];
    const release=repeat(mouth,12);
    assert.ok(release.every((p,i)=>!i||p.jaw<=release[i-1].jaw));
    assert.deepEqual(release.at(-1),closed);
  }
});

test('Muted, invalid or reset input cannot leave a stale shape on the next frame',()=>{
  const a=new Spectrum(),mouth=new SpeechMouth(a,a.rate);
  a.tones=vowel;
  assert.ok(repeat(mouth,8).at(-1).speaking);
  assert.deepEqual(repeat(mouth,16,true).at(-1),closed);
  a.noise=NaN;
  a.tones=[[180,Infinity]];
  assert.deepEqual(mouth.read(NaN),closed);
  a.tones=vowel;
  assert.ok(repeat(mouth,8).at(-1).speaking);
  mouth.reset();
  assert.deepEqual(mouth.read(dt),closed);
});

test('Speech reads the pre-effect microphone with monitoring off and releases both tracks on stop',async t=>{
  const tracks=[],analysers=[];
  const stream=()=>{
    const track={enabled:true,muted:false,stop(){this.ended=true;}};
    tracks.push(track);
    return {getTracks:()=>[track],getAudioTracks:()=>[track]};
  };
  class AudioContext {
    audioWorklet={addModule:async()=>{}};
    sampleRate=48000;
    async resume(){this.state='running';}
    async close(){this.state='closed';}
    createMediaStreamSource(){return new Node();}
    createMediaStreamDestination(){return {stream:stream()};}
    createDynamicsCompressor(){return Object.assign(new Node(),{threshold:{},ratio:{}});}
    createAnalyser(){
      const a=new Spectrum();
      a.getFloatTimeDomainData=samples=>samples.fill(0);
      analysers.push(a);
      return a;
    }
  }
  class AudioWorkletNode extends Node {
    parameters=new Map([['pitch',{}],['robot',{}]]);
  }
  const globals={Audio:class {pause(){}},AudioContext,AudioWorkletNode,
    navigator:{mediaDevices:{async getUserMedia({video}){assert.equal(video,false);return stream();}}},
    requestAnimationFrame(){return 1;},cancelAnimationFrame(){}};
  for(const [k,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value});
    t.after(()=>old?Object.defineProperty(globalThis,k,old):delete globalThis[k]);
  }
  const ui={};
  const $=k=>ui[k]??={children:[],style:{setProperty(){}},classList:{toggle(){}},
    previousElementSibling:{},setAttribute(){}};
  const voice=setupVoice($,assert.fail);
  assert.equal(voice.speech(dt),null);
  const loading=voice.start();
  assert.equal(voice.speech(dt),null);
  await loading;
  assert.equal(ui.monitor.checked,false);
  assert.equal(voice.track(),tracks[1]);
  assert.ok(analysers[0].next instanceof AudioWorkletNode);
  analysers[0].tones=vowel;
  for(let i=0;i<6;i++)voice.speech(dt);
  assert.ok(voice.speech(dt).jaw>.5);
  voice.reset();
  assert.deepEqual(voice.speech(dt),closed);
  voice.stop();
  assert.ok(tracks.every(t=>t.ended));
  assert.equal(voice.speech(dt),null);
  assert.equal(voice.track(),undefined);
  await voice.start();
  assert.deepEqual(voice.speech(dt),closed);
  voice.stop();
});
