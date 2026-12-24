import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileFunction} from 'node:vm';

const source=readFileSync(new URL('../studio/pitch-worklet.js',import.meta.url),'utf8');
const load=compileFunction(source,['sampleRate','AudioWorkletProcessor','registerProcessor']);

for(const rate of [44100,48000,96000]){
  test(rate+' Hz pitch changes keep the weighted read delay within one 32 Hz lip frame',t=>{
    let Pitch;
    load(rate,class {},(name,P)=>{assert.equal(name,'voice-pitch');Pitch=P;});
    const node=new Pitch();
    // Feed silence and substitute read ages for amplitudes. The worklet
    // mixes these with the exact same Hann weights and pitch crossfade.
    node.read=phase=>(3+phase*node.window)*1000/rate;
    const silence=new Float32Array(128),ages=new Float32Array(128);
    let min=Infinity,max=0;
    for(const pitch of [0,-12,6,12,0]){
      for(let frame=0;frame<80;frame++){
        node.process([[silence]],[[ages]],{pitch:[pitch],robot:[0]});
        for(const age of ages){min=Math.min(min,age);max=Math.max(max,age);}
      }
    }
    t.diagnostic('weighted read age '+min.toFixed(2)+' to '+max.toFixed(2)+' ms');
    assert.ok(min>=22&&max<=28&&max<1000/32);
  });
}
