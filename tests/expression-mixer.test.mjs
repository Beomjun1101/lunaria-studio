import test from 'node:test';
import assert from 'node:assert/strict';
import {ExpressionMixer,express,rest} from '../studio/physics.js';

const pose=Object.freeze({...rest,roll:.25,smile:.14,jaw:.31,frown:.1,shoulderLift:.22});
const frame=1/32;

test('Every preset blends in and reaches its exact thumbnail pose without changing live input',()=>{
  const mixer=new ExpressionMixer();
  let before=mixer.sample(pose,'natural',frame);
  assert.deepEqual(before,pose);
  for(const style of ['happy','wink','surprise','natural']){
    const target=express(pose,style);
    const first=mixer.sample(pose,style,frame);
    assert.notDeepEqual(first,before);
    assert.notDeepEqual(first,target);
    for(const key of Object.keys(rest)){
      assert.ok(Math.abs(first[key]-before[key])<=.21*Math.abs(target[key]-before[key])+1e-9);
    }
    for(let i=0;i<16;i++)before=mixer.sample(pose,style,frame);
    assert.deepEqual(before,target);
  }
});

test('Interrupted transitions preserve position and momentum independently of render rate',()=>{
  const mixer=new ExpressionMixer();
  const mid=mixer.sample(rest,'happy',.04);
  assert.deepEqual(mixer.sample(rest,'surprise',0),mid);
  const continued=mixer.sample(rest,'surprise',.005);
  assert.ok(continued.smile>mid.smile&&continued.smile-mid.smile<.05);
  const sample=fps=>{
    const m=new ExpressionMixer();
    let result;
    for(const style of ['happy','surprise','wink','natural']){
      for(let i=0;i<fps/16;i++)result=m.sample(pose,style,1/fps);
    }
    return result;
  };
  const a=sample(16),b=sample(64);
  for(const key of Object.keys(rest))assert.ok(Math.abs(a[key]-b[key])<1e-9);
});

test('A live blink, speech and head turn pass through on the same frame during a transition',()=>{
  const mixer=new ExpressionMixer();
  const before=mixer.sample(rest,'happy',frame);
  const live={...rest,closedL:1,closedR:1,jaw:1,yaw:.7};
  const now=mixer.sample(live,'happy',0);
  assert.equal(now.closedL,1);
  assert.equal(now.closedR,1);
  assert.equal(now.yaw,.7);
  assert.ok(now.jaw-before.jaw>.85);
  assert.deepEqual(mixer.sample(rest,'happy',0),before);
});

test('Keyboard crossfades preserve momentum and live eye, jaw and head input',()=>{
  const m=new ExpressionMixer();
  const step=(style,seconds=frame,input=rest)=>m.sample(input,style,seconds,'',0,true);
  const closing=step('wink',.125);
  assert.deepEqual(step('happy',0),closing);
  const reversed=step('happy',.003);
  assert.ok(reversed.closedL>closing.closedL&&reversed.closedL-closing.closedL<.01);
  const live=step('happy',frame,{...rest,closedL:1,closedR:1,jaw:.66,yaw:.41});
  assert.equal(live.closedL,1);
  assert.equal(live.closedR,1);
  assert.equal(live.jaw,.66);
  assert.equal(live.yaw,.41);
  const release=step('happy',.63);
  assert.deepEqual(release,express(rest,'happy'));
});

test('Shortcut transitions have finite durations independent of frame rate, including tongue and laugh',()=>{
  for(const fps of [16,32,64]){
    const m=new ExpressionMixer();
    const step=(style,action='')=>m.sample(rest,style,1/fps,action,0,true);
    for(let n=0;n<fps/2;n++)step('tongue');
    const mid=step('tongue');
    assert.ok(mid.tongue>.98);
    for(let n=0;n<fps;n++)step('natural');
    const wink=Array.from({length:fps},()=>step('wink'));
    assert.equal(wink.findIndex(p=>p.closedL===1)+1,Math.ceil(.62*fps));
    for(let n=0;n<fps;n++)step('natural');
    const laugh=Array.from({length:fps},()=>step('natural','laugh'));
    assert.equal(laugh.findIndex(p=>p.closedR===1)+1,Math.ceil(.50*fps));
    assert.equal(laugh.findIndex(p=>p.joy===1)+1,Math.ceil(.59*fps));
  }
});

test('Keyed changes stagger small facial cues while clicked changes stay synchronized',()=>{
  const keyed=new ExpressionMixer(),clicked=new ExpressionMixer();
  const key=keyed.sample(rest,'surprise',.18,'',0,true);
  assert.ok(key.browL>key.round&&key.round>key.wide);
  const click=clicked.sample(rest,'surprise',.18);
  assert.equal(click.browL,click.round);
  assert.equal(click.round,click.wide);
  for(let n=0;n<140;n++){
    const p=keyed.sample(rest,['surprise','sad','shy','wink','happy'][n%5],frame,'',0,true);
    for(const k of ['jaw','wide','closedL','closedR','round','smile','frown'])
      assert.ok(p[k]>=0&&p[k]<=1,k);
  }
  assert.deepEqual(keyed.sample(rest,'happy',.63,'',0,true),express(rest,'happy'));
});
