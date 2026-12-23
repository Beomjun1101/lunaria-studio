import test from 'node:test';
import assert from 'node:assert/strict';
import {TrackingFilter} from '../studio/camera.js';
import {rest} from '../studio/physics.js';
import {interval} from '../studio/clock.js';

const rates=[8,10,12,15,24,32];
const open={...rest,jaw:.35};
const near=(actual,expected,tolerance=.001)=>assert.ok(
  Math.abs(actual-expected)<tolerance,`${actual} differs from ${expected}`);

test('Held vowels survive one missed inference or occluded face at 8–32 Hz with delayed replies',()=>{
  for(const hz of rates)for(const missing of [true,false])for(const delay of [0,95,125]){
    const f=new TrackingFilter(),period=1000/hz;
    f.push(rest,0,delay);
    f.push(open,period,period+delay);
    const extra=delay===95?55:0;
    const start=period+delay,end=3*period+delay+extra;
    const jaw=f.read(start).jaw;
    near(jaw,.7267);
    // Sample both the studio's 32 Hz rendering clock and the instant
    // before the next worker reply, where the previous fade was worst.
    for(let t=start;t<start+period;t+=interval)near(f.read(t).jaw,jaw);
    if(!missing)f.push({occluded:true},2*period,2*period+delay);
    for(let t=start+period;t<end;t+=interval)near(f.read(t).jaw,jaw);
    near(f.read(end-.001).jaw,jaw);
    f.push(open,3*period,end);
    near(f.read(end).jaw,jaw);
    f.push(rest,2*period,end+1); // a late reply cannot close the lips
    near(f.read(end+2).jaw,jaw);
  }
});

test('Irregular worker timing does not pump a steady jaw and real closures stay immediate',()=>{
  const f=new TrackingFilter();
  let time=0,last=0;
  f.push(rest,0,125);
  for(const [dt,delay] of [[125,95],[71,141],[125,114],[207,130],[95,82],[70,126],[123,90],[250,144]]){
    time+=dt;
    const arrival=time+delay;
    if(last)for(let t=last;t<arrival;t+=interval)near(f.read(t).jaw,.7267);
    f.push(open,time,arrival);
    near(f.read(arrival).jaw,.7267);
    last=arrival;
  }
  time+=245;
  f.push(rest,time,time+135);
  assert.equal(f.read(time+135).jaw,0);
});

test('An extended loss still releases a vowel and cannot prolong a blink',()=>{
  const f=new TrackingFilter();
  f.push(rest,0,125);
  f.push({...open,eyeMeasured:true,closedL:1},125,250);
  assert.equal(f.read(250).closedL,1);
  f.push({occluded:true},250,375);
  f.push({occluded:true},375,500);
  near(f.read(510).jaw,.7267);
  assert.equal(f.read(510).closedL,0);
  assert.ok(f.read(595).jaw>0 && f.read(595).jaw<.70);
  f.push({occluded:true},500,625);
  assert.equal(f.read(635).jaw,0);
  assert.equal(f.read(731),null);
});

test('Calibrated jaw rejects small alternating noise without losing speech or measured blinks',()=>{
  for(const hz of rates){
    const f=new TrackingFilter(),period=1000/hz;
    let t=0;
    const push=changes=>{
      t+=period;
      f.push({...rest,jaw:.08,...changes},t,t+105);
      return f.read(t+105);
    };
    // A small real opening yields a large calibrated gain (~4.36).
    f.beginGuide();
    for(const step of [{},{yaw:-.4},{yaw:.48},{},{jaw:.31},{smile:.62}]){
      for(let i=0;i<Math.ceil(.65*hz);i++)push(step);
    }
    assert.equal(f.guide.step,'done');
    const held=push({jaw:.25}).jaw;
    near(held,(.25-.092)*.95/(.31-.092));
    const noisy=[];
    for(let i=0;i<32;i++)noisy.push(push({jaw:.25+(i%2 ? .012 : -.012)}).jaw);
    assert.ok(Math.max(...noisy)-Math.min(...noisy)<.032);
    for(const jaw of [.08,.31,.08,.21,.08,.31,.08]){
      const pose=push({jaw,eyeMeasured:true,closedR:jaw===.21?1:0});
      near(pose.jaw,Math.max(0,(jaw-.092)*.95/(.31-.092)));
      if(jaw===.21)assert.equal(pose.closedR,1);
    }
    for(let i=0;i<12;i++)assert.equal(push({jaw:i%2 ? .096 : .086}).jaw,0);
  }
});
