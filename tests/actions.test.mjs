import test from 'node:test';
import assert from 'node:assert/strict';
import {ExpressionMixer,express,rest} from '../studio/physics.js';

const dt=1/32;
const pose=Object.freeze({...rest,yaw:.46,roll:-.24,gazeX:.35,shoulderLift:.08});
function sample(mixer,action,count,input=pose,preset='natural'){
  return Array.from({length:count},()=>mixer.sample(input,preset,dt,action));
}
function range(frames,channel){
  const values=frames.map(frame=>frame[channel]);
  return Math.max(...values)-Math.min(...values);
}

test('Z eases into a laugh with moving jaw, chin and shoulders while following gaze',()=>{
  const mixer=new ExpressionMixer();
  const [first,...laugh]=sample(mixer,'laugh',50);
  assert.ok(first.smile>0&&first.smile<.22&&first.closedL<.22);
  const held=laugh.slice(17);
  for(const frame of held){
    assert.equal(frame.smile,1);
    assert.equal(frame.joy,1);
    assert.equal(frame.closedL,1);
    assert.equal(frame.closedR,1);
    assert.equal(frame.yaw,pose.yaw);
    assert.equal(frame.gazeX,pose.gazeX);
    assert.ok(frame.jaw>=.52&&frame.jaw<=.83);
  }
  assert.ok(range(held,'jaw')>.25);
  assert.ok(range(held,'pitch')>.07);
  assert.ok(range(held,'shoulderLift')>.04);
  const live={...rest,yaw:-.36,jaw:.32};
  const release=sample(mixer,'',20,live);
  assert.equal(release[0].yaw,live.yaw);
  assert.ok(release[0].smile>.78);
  assert.deepEqual(release.at(-1),live);
});

test('C varies syllables and vowel shape while keeping the preset and live eye movements',()=>{
  const mixer=new ExpressionMixer();
  const held=sample(mixer,'talk',80,pose,'happy').slice(18);
  assert.ok(range(held,'jaw')>.61);
  assert.ok(range(held,'round')>.39);
  const live={...pose,jaw:.41,closedL:1,gazeX:-.28};
  const blink=mixer.sample(live,'happy',dt,'talk');
  assert.equal(blink.closedL,1);
  assert.equal(blink.closedR,0);
  assert.equal(blink.gazeX,live.gazeX);
  assert.equal(blink.smile,.72);
  assert.equal(blink.shoulderLift,pose.shoulderLift);
  assert.deepEqual(sample(mixer,'',20,live,'happy').at(-1),express(live,'happy'));
});

test('Switching held actions preserves the current frame and follows elapsed time',()=>{
  const run=fps=>{
    const mixer=new ExpressionMixer();
    let before;
    for(const action of ['laugh','talk','laugh','','talk']){
      if(before)assert.deepEqual(mixer.sample(pose,'wink',0,action),before);
      for(let i=0;i<fps/8;i++){
        before=mixer.sample(pose,'wink',1/fps,action);
        for(const key of ['closedL','closedR','jaw','round','smile','joy']){
          assert.ok(before[key]>=-1e-9&&before[key]<=1+1e-9);
        }
      }
    }
    return before;
  };
  const a=run(32),b=run(64);
  for(const key of Object.keys(a))assert.ok(Math.abs(a[key]-b[key])<1e-9,key);
});
