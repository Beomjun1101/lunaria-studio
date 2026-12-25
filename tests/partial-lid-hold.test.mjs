import test from 'node:test';
import assert from 'node:assert/strict';
import {TrackingFilter} from '../studio/camera.js';
import {BlinkGate,rest} from '../studio/physics.js';
import {interval} from '../studio/clock.js';

const open={...rest,eyeMeasured:true};
const squint={...open,closedL:.43,closedR:.35};

function steady(hz,delay){
  const filter=new TrackingFilter('lap'),step=1000/hz;
  filter.push(open,0,delay);
  for(let n=1;n<=7;n++){
    const arrival=n*step+delay;
    filter.push(squint,n*step,arrival);
    if(n<2)continue;
    // Sample at the rendering cadence and immediately before the next
    // inference. Repainting must never count as a new measurement.
    for(let t=0;t<=step+interval;t+=interval){
      const pose=filter.read(arrival+Math.min(t,step-.01));
      for(const key of ['closedL','closedR']){
        assert.ok(Math.abs(pose[key]-squint[key])<.01,
          `${hz} Hz, ${delay} ms: ${key} moved to ${pose[key]} at +${t} ms`);
      }
    }
  }
  return {filter,step,last:7*step+delay};
}

test('Partial lids stay stable at 7 and 8 Hz with 184 ms of processing and release on fresh open',()=>{
  for(const hz of [7,8]){
    const {filter,step,last}=steady(hz,184);
    filter.push(open,8*step,last+step);
    const pose=filter.read(last+step);
    assert.ok(pose.closedL<.02&&pose.closedR<.02);
  }
});

test('At 5 Hz a steady squint survives inference latency but fades fully during a stall',()=>{
  for(const delay of [212,265]){
    const {filter,step,last}=steady(5,delay);
    filter.push(null,8*step,last+step);
    const fading=filter.read(last+300);
    assert.ok(fading.closedL>0&&fading.closedL<squint.closedL);
    assert.equal(filter.read(filter.faceReceived+479).closedL,0);
    assert.equal(filter.read(filter.faceReceived+480),null);
  }
});

test('A partial measurement cannot extend a simultaneous full blink on the opposite eye',()=>{
  for(const side of ['closedL','closedR']){
    const other=side==='closedL'?'closedR':'closedL';
    const filter=new TrackingFilter();
    filter.push(open,0,212);
    filter.push({...open,[side]:1,[other]:.38},200,412);
    assert.equal(filter.read(412)[side],1);
    const later=filter.read(412+199);
    assert.ok(later[side]<.03);
    assert.ok(later[other]>.35);
  }
});

test('Occluded, missing and stale samples never renew the partial lid hold',()=>{
  for(const extra of [{eyeMissing:true},{eyeCovered:true},{eyeMeasured:false},{}]){
    const {filter,step,last}=steady(5,212);
    const arrival=last+step+(Object.keys(extra).length?0:100);
    filter.push({...squint,...extra},8*step,arrival);
    assert.equal(filter.read(filter.faceReceived+250).closedL,0);
  }
});

test('Repeated weak edges cannot keep creating contact, but isolated peaks, blinks and winks survive',()=>{
  for(const [step,delay] of [[125,184],[143,184],[200,212],[245,243]]){
    const filter=new TrackingFilter(),gate=new BlinkGate();
    const weak={...open,closedL:step<170?.52:.58,closedR:.65};
    let now=delay;
    for(let n=0;n<16;n++){
      const arrival=n*step+delay;
      filter.push(n%2?weak:open,n*step,arrival);
      if(n===1)assert.equal(filter.read(arrival).closedL,1);
      for(;now<arrival+step;now+=interval){
        const pose=gate.sample(filter.read(now),now,true,filter.faceReceived);
        if(n>=5)assert.ok(Math.max(pose.closedL,pose.closedR)<.15);
      }
    }
    for(const [i,p] of [open,{...open,closedL:1,closedR:1},open,{...open,closedR:1}].entries()){
      const t=(16+i)*step;
      filter.push(p,t,t+delay);
      const pose=filter.read(t+delay);
      assert.ok(Math.abs(pose.closedL-p.closedL)<.05&&Math.abs(pose.closedR-p.closedR)<.05);
    }
    const stamp=20*step+600;
    filter.push(open,stamp,stamp+delay);
    filter.push(weak,stamp+step,stamp+step+delay);
    assert.equal(filter.read(stamp+step+delay).closedL,1);
  }
});

test('Confirmed contact bridges a very slow capture, releases promptly and expires on a stall',()=>{
  for(const closedL of [0,1])for(const [step,delay] of [[275,279],[300,270]]){
    const filter=new TrackingFilter();
    filter.push(open,0,delay);
    for(let n=1;n<=5;n++){
      filter.push({...open,closedL,closedR:1},n*step,n*step+delay);
      if(n<2)continue;
      const last=filter.read((n+1)*step+delay-.01);
      assert.ok(last.closedR>.98&&Math.abs(last.closedL-closedL)<.02);
    }
    assert.ok(filter.read(filter.faceReceived+479).closedR<.001);
    assert.equal(filter.read(filter.faceReceived+480),null);
    filter.push(open,6*step,6*step+delay);
    assert.ok(filter.read(6*step+delay).closedR<.03);
  }
});
