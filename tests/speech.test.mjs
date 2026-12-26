import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {SpeechMouth} from '../studio/speech.js';
import {setupVoice} from '../studio/voice.js';

const dt=1/32;
const vowel=[[180,-33],[360,-37],[540,-38],[900,-42],[1440,-45]];
const bright=[[180,-43],[360,-40],[900,-33],[1800,-35]];
const closed={jaw:0,round:0,speaking:false};
class Node {
  connect(next){this.next=next;return next;}
  disconnect(){this.next=null;}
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

test('Voice tracks local speech, protects active routes and fails closed on disconnected or mismatched inputs',async t=>{
  const tracks=[],analysers=[],requests=[],warnings=[],sources=[],filters=[];
  let failModule=false;
  const stream=()=>{
    const track={enabled:true,muted:false,stop(){this.ended=true;}};
    tracks.push(track);
    return {getTracks:()=>[track],getAudioTracks:()=>[track]};
  };
  class AudioContext {
    audioWorklet={addModule:async url=>{
      if(failModule&&url.pathname.endsWith('/noise-worklet.js'))throw Error('offline');
    }};
    sampleRate=48000;
    async resume(){this.state='running';}
    async close(){this.state='closed';}
    createMediaStreamSource(){const source=new Node();sources.push(source);return source;}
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
    constructor(context,name,options){
      super();
      if(name==='lunaria-noise'){
        this.parameters=new Map([['enabled',{value:options.parameterData.enabled}]]);
        filters.push(this);
      }else this.parameters=new Map([['pitch',{}],['robot',{}]]);
    }
  }
  const globals={Audio:class {pause(){}},AudioContext,AudioWorkletNode,
    location:{origin:'https://studio.example'},
    fetch:async()=>{throw Error('No VCClient server available');},
    navigator:{mediaDevices:{async getUserMedia({video,audio}){
      assert.equal(video,false);
      requests.push(audio);
      const source=stream();
      source.getAudioTracks()[0].getSettings=()=>({deviceId:'test-cable'});
      return source;
    }}},
    requestAnimationFrame(){return 1;},cancelAnimationFrame(){}};
  for(const [k,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value});
    t.after(()=>old?Object.defineProperty(globalThis,k,old):delete globalThis[k]);
  }
  const ui={};
  const $=k=>ui[k]??={children:[],style:{setProperty(){}},classList:{toggle(){}},
    previousElementSibling:{},setAttribute(){}};
  const voice=setupVoice($,message=>warnings.push(message));
  const local={mode:'local',pitch:0,robot:false,noiseReduction:false};
  assert.deepEqual(voice.getSettings(),local);
  assert.equal(voice.speech(dt),null);
  const loading=voice.start();
  assert.equal(voice.speech(dt),null);
  await loading;
  assert.ok(Math.abs(voice.lipOffset-25.0625)<.001);
  assert.equal(ui.monitor.checked,false);
  assert.equal(voice.track(),tracks[1]);
  assert.equal(requests[0].noiseSuppression,false);
  assert.equal(sources[0].next,filters[0]);
  assert.equal(filters[0].next,analysers[0]);
  const flag=filters[0].parameters.get('enabled');
  assert.equal(flag.value,0);
  ui.noiseReduction.checked=true;
  ui.noiseReduction.onchange();
  assert.equal(flag.value,1);
  assert.equal(voice.getSettings().noiseReduction,true);
  ui.noiseReduction.checked=false;
  ui.noiseReduction.onchange();
  assert.equal(flag.value,0);
  assert.equal(voice.getSettings().noiseReduction,false);
  assert.equal(voice.track(),tracks[1]);
  ui.noiseReduction.checked=true;
  ui.noiseReduction.onchange();
  assert.equal(flag.value,1);
  assert.equal(requests.length,1);
  assert.equal(voice.applySettings({mode:'vcclient',pitch:2,robot:false}),false);
  assert.deepEqual(voice.getSettings(),{...local,noiseReduction:true});
  assert.ok(analysers[0].next instanceof AudioWorkletNode);
  analysers[0].tones=vowel;
  for(let i=0;i<6;i++)voice.speech(dt);
  assert.ok(voice.speech(dt).jaw>.5);
  voice.reset();
  assert.equal(flag.value,0);
  assert.equal(ui.noiseReduction.checked,false);
  assert.deepEqual(voice.speech(dt),closed);
  voice.stop();
  assert.ok(tracks.every(t=>t.ended));
  assert.equal(voice.speech(dt),null);
  assert.equal(voice.track(),undefined);
  await voice.start();
  assert.deepEqual(voice.speech(dt),closed);
  voice.stop();
  assert.deepEqual(warnings,[]);

  // Import cannot start hardware, arm paired camera capture, or select a device.
  $('paired').checked=true;
  const ai={mode:'vcclient',pitch:-3,robot:false};
  assert.equal(voice.applySettings({...ai,noiseReduction:true}),true);
  assert.equal(ui.noiseReduction.checked,true);
  assert.equal(voice.applySettings(ai),true);
  assert.equal(ui.noiseReduction.checked,false);
  assert.equal($('paired').checked,false);
  assert.equal(requests.length,2);
  assert.deepEqual(voice.getSettings(),{...ai,noiseReduction:false});
  await voice.start();
  assert.match(warnings.pop(),/VCClient/);
  assert.equal(requests.length,2);
  assert.equal(voice.track(),undefined);

  const virtual={...ai,mode:'virtual',noiseReduction:false};
  assert.equal(voice.applySettings(virtual),true);
  for(const id of ['','default','communications']){
    ui.micDevice.value=id;
    await voice.start();
    assert.match(warnings.pop(),/가상 입력/);
    assert.equal(requests.length,2);
  }
  ui.micDevice.value='removed-device';
  await voice.start();
  assert.equal(voice.track(),undefined);
  assert.equal(tracks.at(-1).ended,true);
  assert.match(warnings.pop(),/장치/);
  ui.micDevice.value='test-cable';
  await voice.start();
  assert.deepEqual(requests.at(-1).deviceId,{exact:'test-cable'});
  assert.equal(requests.at(-1).echoCancellation,false);
  assert.equal(voice.track(),tracks.at(-1));
  assert.equal(ui.monitor.checked,false);
  assert.deepEqual(voice.getSettings(),virtual);
  assert.equal(voice.lipOffset,0);
  const last=filters.at(-1);
  assert.equal(last.parameters.get('enabled').value,0);
  assert.equal(sources.at(-1).next,last);
  assert.equal(last.next,analysers.at(-2));
  assert.deepEqual(warnings,[]);
  voice.stop();

  // A failed filter must not silence the microphone or bypass the pitch effect.
  voice.applySettings({...local,noiseReduction:true});
  await voice.start();
  const output=voice.track();
  filters.at(-1).onprocessorerror();
  assert.equal(voice.track(),output);
  assert.equal(sources.at(-1).next,analysers.at(-2));
  assert.ok(analysers.at(-2).next.parameters.has('pitch'));
  assert.equal(ui.noiseReduction.disabled,true);
  assert.match(warnings.pop(),/소음 감소/);
  voice.stop();
  assert.equal(ui.noiseReduction.checked,true);
  failModule=true;
  await voice.start();
  assert.ok(voice.track());
  assert.equal(sources.at(-1).next,analysers.at(-2));
  assert.match(warnings.pop(),/소음 감소/);
  voice.reset();
  voice.stop();
  assert.equal(ui.noiseReduction.checked,false);
  failModule=false;
  await voice.start();
  const pitchNode=analysers.at(-2).next;
  assert.ok(pitchNode.parameters.has('pitch'));
  const failPitch=pitchNode.onprocessorerror;
  failPitch();
  assert.match(warnings.pop(),/음성 변조/);
  assert.equal(voice.track(),undefined);
  assert.equal(voice.active,false);
  assert.equal(voice.speech(dt),null);
  assert.equal(pitchNode.onprocessorerror,null);
  assert.ok(tracks.every(t=>t.ended));
  await voice.start();
  const fresh=voice.track();
  failPitch();
  assert.ok(voice.active&&fresh===voice.track());
  voice.stop();
  assert.ok(tracks.every(t=>t.ended));

  // Use the actual studio graph with a converter stub. No socket or
  // physical device is opened. Lip timing must follow the converted path
  // even if the optional input noise processor subsequently fails.
  const converted=new Node();
  const moduleSource=readFileSync(new URL('../studio/voice.js',import.meta.url),'utf8')
    .replace(/^import .*;$/gm,'').replaceAll('export ','').replaceAll('import.meta.url','"file:///voice.js"');
  const setup=runInNewContext(moduleSource+'\nsetupVoice',{
    ...globals,URL,SpeechMouth,AbortController,connectVC:async()=>({node:converted})
  });
  const direct=setup($,message=>warnings.push(message));
  direct.applySettings(ai);
  await direct.start();
  assert.equal(direct.lipOffset,0);
  const input=sources.at(-1),filter=filters.at(-1),lip=analysers.at(-2);
  assert.equal(input.next,filter);
  assert.equal(filter.next,converted);
  assert.equal(converted.next,lip);
  assert.equal(lip.next.next,analysers.at(-1));
  assert.deepEqual(direct.speech(dt),closed);
  filter.onprocessorerror();
  assert.equal(input.next,converted);
  assert.equal(converted.next,lip);
  lip.tones=vowel;
  for(let i=0;i<6;i++)direct.speech(dt);
  assert.ok(direct.speech(dt).jaw>.5);
  direct.stop();
  assert.ok(tracks.every(t=>t.ended));
});
