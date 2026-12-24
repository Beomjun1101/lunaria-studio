import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileFunction} from 'node:vm';

const quantum=128, delay=1024;
const source=readFileSync(new URL('../studio/noise-worklet.js',import.meta.url),'utf8');
const load=compileFunction(source,['sampleRate','AudioWorkletProcessor','registerProcessor']);

function render(rate,input,enabledAt=()=>1){
  let Processor;
  load(rate,class {port={postMessage(){}};},(name,implementation)=>{
    assert.equal(name,'lunaria-noise');
    Processor=implementation;
  });
  const param=Processor.parameterDescriptors.find(p=>p.name==='enabled');
  assert.equal(param.defaultValue,0);
  assert.equal(param.automationRate,'k-rate');
  const node=new Processor({processorOptions:{}});
  const padded=new Float32Array(Math.ceil((input.length+delay)/quantum)*quantum);
  padded.set(input);
  const output=new Float32Array(padded.length).fill(NaN);
  for(let i=0;i<padded.length;i+=quantum){
    const enabled=new Float32Array([enabledAt(i/rate)]);
    assert.ok(node.process([[padded.subarray(i,i+quantum)]],[[output.subarray(i,i+quantum)]],{enabled}));
  }
  assert.ok(output.every(Number.isFinite),'every sample must be written and finite');
  assert.ok(output.subarray(0,delay).every(x=>Math.abs(x)<1e-7),'audio before the fixed delay');
  return output.subarray(delay,delay+input.length);
}

function random(seed){
  return ()=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/2**31-1;
  };
}

function fan(rate,length){
  const draw=random(9345);
  let low=0;
  return Float32Array.from({length},(_,i)=>{
    const white=draw(),phase=2*Math.PI*60*i/rate;
    low+=.095*(white-low);
    return .0016*Math.sin(phase)+.001*Math.sin(phase*2)+.005*low+.0018*white;
  });
}

// Two differently voiced syllables with a breathy sibilant and a soft final vowel.
function speech(rate,start,amplitude){
  const draw=random(8642);
  let phase=0,last=0;
  return Float32Array.from({length:Math.round((start+.76)*rate)},(_,i)=>{
    const t=i/rate-start;
    if(t<0||t>.62)return 0;
    const envelope=(from,to)=>Math.max(0,Math.min(1,(t-from)/.025,(to-t)/.055));
    const f0=175+28*Math.sin(8*t)+3*Math.sin(31*t);
    phase+=2*Math.PI*f0/rate;
    const a=envelope(0,.28),b=envelope(.36,.62);
    const vowel=a*(.7*Math.sin(phase)+.45*Math.sin(3*phase)+.2*Math.sin(6*phase)+.1*Math.sin(12*phase))
      +.26*b*(.8*Math.sin(phase)+.48*Math.sin(2*phase)+.16*Math.sin(11*phase));
    const white=draw(),hiss=.22*envelope(.26,.39)*(white-last);
    last=white;
    return amplitude*(vowel+hiss);
  });
}

function heldVowel(rate,pitch){
  let phase=0;
  return Float32Array.from({length:rate*2},(_,i)=>{
    const t=i/rate-.8;
    if(t<0)return 0;
    const f0=pitch+1.25*Math.sin(2*Math.PI*5.6*t);
    phase+=2*Math.PI*f0/rate;
    return .003*Math.min(1,t/.03)*(.8*Math.sin(phase)+.5*Math.sin(2*phase)+.26*Math.sin(3*phase)
      +.18*Math.sin(4*phase)+.11*Math.sin(6*phase)+.08*Math.sin(9*phase));
  });
}

const section=(samples,rate,a,b)=>samples.subarray(Math.round(a*rate),Math.round(b*rate));
const db=ratio=>20*Math.log10(ratio);
const rms=samples=>Math.sqrt(samples.reduce((sum,x)=>sum+x*x,0)/samples.length);

// Projection ignores uncorrelated fan energy that could mask a muted voice in an RMS check.
function gain(clean,actual){
  let power=0,cross=0;
  for(let i=0;i<clean.length;i++){
    power+=clean[i]*clean[i];
    cross+=clean[i]*actual[i];
  }
  return cross/power;
}

// Repeat the same input with both fan polarities. Averaging reduces
// accidental waveform correlation in very quiet, short segments.
function overFan(rate,clean){
  const background=fan(rate,clean.length);
  const mix=sign=>render(rate,clean.map((x,i)=>x+sign*background[i]));
  const pos=mix(1),neg=mix(-1);
  return pos.map((x,i)=>(x+neg[i])/2);
}

function addFricative(rate,clean,start,amplitude){
  const draw=random(4567),white=Float32Array.from({length:clean.length},draw);
  // A band of noise centered near 7–8 kHz with a falling envelope.
  for(let i=Math.round(start*rate);i<Math.min(clean.length,Math.round((start+.14)*rate));i++){
    const u=i/rate-start;
    const envelope=Math.min(1,u/.015,(.14-u)/.095);
    clean[i]=amplitude*envelope*(white[i]+2*white[i-1]-2*white[i-3]-white[i-4])/3;
  }
}

test('96 kHz fan alone cannot repeatedly trip speech protection',t=>{
  const rate=96000,input=fan(rate,rate*2),output=render(rate,input);
  const reduction=db(rms(section(input,rate,.75,2))/rms(section(output,rate,.75,2)));
  t.diagnostic('steady fan reduction '+reduction.toFixed(2)+' dB');
  assert.ok(reduction>5);
});

for(const rate of [44100,48000]){
  test(rate+' Hz protects weak syllables after learning the room',t=>{
    const clean=speech(rate,1,.0015),output=overFan(rate,clean);
    for(const [name,a,b,min] of [['first 15 ms',1.001,1.015,.73],['sibilant',1.28,1.35,.76],
        ['quiet syllable',1.42,1.59,.85],['last 40 ms',1.58,1.62,.85]]){
      const g=gain(section(clean,rate,a,b),section(output,rate,a,b));
      t.diagnostic(name+' retained gain '+g.toFixed(3));
      assert.ok(g>=min&&g<=1.1,name+' gain '+g);
    }
  });

  test(rate+' Hz does not need a preceding vowel to protect a weak consonant',t=>{
    const clean=speech(rate,1.14,.003);
    addFricative(rate,clean,1,.0015);
    const output=overFan(rate,clean);
    const g=gain(section(clean,rate,1.01,1.04),section(output,rate,1.01,1.04));
    t.diagnostic('leading fricative gain '+g.toFixed(3));
    assert.ok(g>.87&&g<1.1);
  });

  test(rate+' Hz hot input retains headroom and OFF stays sample exact',()=>{
    const clean=speech(rate,1,.02),background=fan(rate,clean.length);
    const hot=clean.map((x,i)=>.997*Math.tanh(170*(x+background[i])));
    assert.ok(render(rate,hot).every(x=>Math.abs(x)<1));
    assert.ok(render(rate,hot,()=>0).every((x,i)=>x===hot[i]));
  });

  test(rate+' Hz preserves very quiet speech at startup, sibilants and soft endings',t=>{
    const input=speech(rate,0,.0015);
    const output=render(rate,input);
    for(const [name,from,to] of [['onset',.01,.08],['vowel',.09,.22],
                                ['sibilant',.29,.34],['tail',.48,.59]]){
      const g=gain(section(input,rate,from,to),section(output,rate,from,to));
      t.diagnostic(name+' gain '+g.toFixed(3));
      assert.ok(g>=.9&&g<=1.1,name+' gain '+g);
    }
    assert.ok(section(output,rate,.69,.76).every(x=>Math.abs(x)<1e-7),'returns to silence');
  });

  test(rate+' Hz suppresses steady hum and broadband fan noise without gating speech',t=>{
    const clean=speech(rate,1,.009),background=fan(rate,clean.length);
    const mixed=clean.map((x,i)=>x+background[i]);
    const output=render(rate,mixed);
    const before=rms(section(background,rate,.65,.95)),after=rms(section(output,rate,.65,.95));
    t.diagnostic('steady noise reduction '+db(before/after).toFixed(2)+' dB');
    assert.ok(db(before/after)>5,'fan noise must be audibly reduced');
    for(let i=rate*.6;i<rate*1.6;i+=quantum){
      assert.ok(rms(output.subarray(i,i+quantum))>1e-8,'hard mute near '+i/rate+' s');
    }
    for(const [name,from,to,floor] of [['vowel',1.03,1.23,.85],['sibilant',1.29,1.34,.8],
                                      ['ending',1.4,1.56,.8]]){
      const g=gain(section(clean,rate,from,to),section(output,rate,from,to));
      t.diagnostic('mixed '+name+' gain '+g.toFixed(3));
      assert.ok(g>=floor&&g<=1.1,name+' gain '+g);
    }
    const residual=output.map((x,i)=>x-clean[i]);
    const improvement=db(rms(section(background,rate,1,1.62))/rms(section(residual,rate,1,1.62)));
    t.diagnostic('speech error reduction '+improvement.toFixed(2)+' dB');
    assert.ok(improvement>0,'combined noise and speech distortion should decrease');
  });

  for(const pitch of [110,170,220]){
    test(rate+' Hz retains quiet '+pitch+' Hz speech held past the noise estimator window',t=>{
      const clean=heldVowel(rate,pitch);
      const output=render(rate,clean);
      const onset=gain(section(clean,rate,.85,1),section(output,rate,.85,1));
      const sustained=gain(section(clean,rate,1.6,1.95),section(output,rate,1.6,1.95));
      t.diagnostic(pitch+' Hz held vowel gain '+sustained.toFixed(3));
      assert.ok(onset>.9&&sustained>.9,'sustained voice mistaken for fan hum');
    });
  }

  test(rate+' Hz preserves a quiet final fricative after normal speech over a steady fan',t=>{
    const clean=speech(rate,1,.055),background=fan(rate,clean.length);
    addFricative(rate,clean,1.62,.002);
    const output=render(rate,clean.map((x,i)=>x+background[i]));
    const vowel=gain(section(clean,rate,1.03,1.23),section(output,rate,1.03,1.23));
    const fricative=gain(section(clean,rate,1.64,1.73),section(output,rate,1.64,1.73));
    t.diagnostic('normal speech gain '+vowel.toFixed(3)+', trailing fricative gain '+fricative.toFixed(3));
    assert.ok(vowel>.9&&fricative>.8,'quiet fricative lost after louder voice');
  });

  test(rate+' Hz bypass stays aligned at 1024 samples through live on/off changes',()=>{
    const voice=speech(rate,1.04,.006);
    const input=fan(rate,voice.length).map((x,i)=>x+voice[i]);
    const bypass=render(rate,input,()=>0);
    assert.ok(bypass.every((x,i)=>x===input[i]),'bypass must preserve every sample');
    const output=render(rate,input,time=>Number(time>=.15&&time<1.15));
    const transparent=(a,b)=>section(output,rate,a,b).every((x,i)=>x===input[Math.round(a*rate)+i]);
    assert.ok(transparent(0,.1),'initial bypass');
    assert.ok(transparent(1.24,1.8),'returned to transparent bypass without timing drift');
    assert.ok(rms(section(output,rate,.8,1))<.65*rms(section(input,rate,.8,1)),'enabled while live');
    assert.ok(gain(section(voice,rate,1.1,1.2),section(output,rate,1.1,1.2))>.75,
      'mid-syllable switch preserves speech');
    assert.ok(output.every(x=>Math.abs(x)<.02),'no large transients during switching');
    for(const change of [.15,1.15]){
      for(let i=Math.round((change-.05)*rate);i<(change+.05)*rate;i+=quantum){
        assert.ok(rms(output.subarray(i,i+quantum))>1e-8,'no dropout during switching');
      }
    }
  });

  test(rate+' Hz discards non-finite samples without poisoning later speech',()=>{
    const input=speech(rate,.8,.004);
    input.set([NaN,Infinity,-Infinity],Math.round(.72*rate));
    const output=render(rate,input);
    assert.ok(section(output,rate,0,.77).every(x=>x===0),'silence remains silent');
    assert.ok(gain(section(input,rate,.84,1),section(output,rate,.84,1))>.6,'voice recovers');
  });
}
