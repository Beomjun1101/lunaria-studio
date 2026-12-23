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

test('Z eases into a laugh with a steady mouth and moving chin and shoulders while following gaze',()=>{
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
  assert.ok(range(held,'jaw')<.07);
  const steady=sample(mixer,'laugh',160,{...pose,jaw:1});
  assert.ok(range(steady,'jaw')<.001);
  assert.ok(range(held,'pitch')>.07);
  assert.ok(range(held,'shoulderLift')>.04);
  const live={...rest,yaw:-.36,jaw:.32};
  const release=sample(mixer,'',20,live);
  assert.equal(release[0].yaw,live.yaw);
  assert.ok(release[0].smile>.78);
  assert.deepEqual(release.at(-1),live);
});

test('C adds a smile and head tilt without producing speech or changing blinks',()=>{
  const mixer=new ExpressionMixer();
  const live={...pose,jaw:.41,closedL:1,gazeX:-.28};
  for(let i=0;i<60;i++){
    const frame=mixer.sample(live,'happy',dt,'wave',1);
    assert.equal(frame.closedL,1);
    assert.equal(frame.closedR,0);
    assert.equal(frame.gazeX,live.gazeX);
    assert.equal(frame.jaw,live.jaw);
    assert.ok(frame.smile>.52);
    assert.ok(frame.roll>live.roll);
  }
  assert.deepEqual(sample(mixer,'',20,live,'happy').at(-1),express(live,'happy'));
});

test('Even a short Z tap reaches full closure, the eyelids return before the cheeks',()=>{
  const mixer=new ExpressionMixer();
  const frames=[pose,...sample(mixer,'laugh',1),...sample(mixer,'',38)];
  assert.ok(frames.some(p=>p.closedL===1&&p.closedR===1));
  for(const [i,p] of frames.entries()){
    assert.equal(p.closedR,p.closedL);
    if(i)assert.ok(Math.abs(p.closedL-frames[i-1].closedL)<.15);
  }
  assert.ok(frames.some(p=>p.closedL===0&&p.smile>.01));
  assert.deepEqual(frames.at(-1),pose);
});

test('A sustained broad webcam laugh closes both eyes but speech alone leaves them open',()=>{
  for(const smile of [0,1]){
    const mixer=new ExpressionMixer();
    for(let i=0;i<64;i++){
      const p=mixer.react({...rest,jaw:.8,smile},dt);
      if(i>20){assert.equal(p.closedL,p.closedR);assert.equal(p.closedL,smile);}
    }
  }
});

test('Switching held actions preserves the current frame and follows elapsed time',()=>{
  const run=fps=>{
    const mixer=new ExpressionMixer();
    let before;
    for(const action of ['laugh','wave','laugh','','wave']){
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
