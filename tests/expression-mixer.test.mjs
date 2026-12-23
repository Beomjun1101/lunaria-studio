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
