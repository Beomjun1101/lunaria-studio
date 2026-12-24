import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {TrackingFilter} from '../studio/camera.js';
import {BlinkGate,rest,Rig} from '../studio/physics.js';
import {interval} from '../studio/clock.js';

const source=readFileSync(new URL('../studio/app.js',import.meta.url),'utf8');
const panel=source.slice(source.indexOf('let check;\nfunction showTracking'),source.indexOf('let frameCount=0,statsSince;'));
const open={...rest,eyeMeasured:true};
const peak={...open,closedL:.58,closedR:.65};
const shut={...open,closedL:1,closedR:1};

// Mimic the render loop running independently of webcam inference.
function playback(samples,phase=0,step=200,delay=212){
  const camera={active:true,faceRate:1000/step};
  const filter=new TrackingFilter('lap'),gate=new BlinkGate(),rig=new Rig();
  const fields={},$=id=>fields[id]??={dataset:{}};
  const show=runInNewContext(panel+'\nshowTracking',{camera,tracking:'live',$});
  const frames=[];
  let now=delay+phase;
  for(const [i,raw] of samples.entries()){
    const stamp=i*step;
    filter.push(raw,stamp,stamp+delay);
    camera.lastFace=filter.faceReceived;
    for(;now<stamp+delay+step;now+=interval){
      const pose=gate.sample(filter.read(now),now);
      show(pose,now);
      rig.step(pose||rest,interval/1000,now/1000,{avatar:1},[]);
      frames.push({i,lid:Math.min(pose?.closedL??0,pose?.closedR??0),
        rendered:Math.min(rig.pose.closedL,rig.pose.closedR)});
    }
  }
  return {frames,label:fields.blinkCheck.textContent};
}

test('A single 5 Hz capture reaches both the rig and the blink counter at every repaint offset',()=>{
  for(const pose of [peak,shut])for(let phase=0;phase<interval;phase+=.5){
    const {frames,label}=playback([open,pose,open,open,open],phase);
    assert.equal(label,'깜빡임 1회');
    assert.ok(frames.filter(f=>f.lid===1).length>=2);
    assert.ok(frames.some(f=>f.rendered>.95));
    assert.ok(frames.at(-1).rendered<.02);
  }
});

test('Measured closure has no false reopening or double-blink suppression at low cadence',()=>{
  for(const step of [155,180,200,235,250]){
    const {frames,label}=playback([open,shut,shut,shut,shut,open,open,open],7,step);
    assert.ok(frames.filter(f=>f.i>=1&&f.i<=4).every(f=>f.lid===1));
    assert.equal(label,'깜빡임 0회');
    assert.ok(frames.find(f=>f.i===5).lid<.08);
  }
});

test('Partial closure requires a clear bilateral change and a fresh return to open',()=>{
  for(const invalid of [{...peak,eyeCovered:true},{...peak,eyeMissing:true},{...peak,yaw:.8},
    {...open,closedL:.54,closedR:.57},{...open,closedL:.95,closedR:.24}]){
    const {frames,label}=playback([open,invalid,open,open]);
    assert.equal(label,'깜빡임 0회');
    assert.ok(!frames.some(f=>f.lid>.75));
  }
  assert.equal(playback([open,shut,null,null,open,open]).label,'깜빡임 0회');
  const {frames}=playback([open,peak,peak,peak,peak,open,open]);
  assert.ok(frames.filter(f=>f.i>=2).every(f=>f.lid<.75));
});
