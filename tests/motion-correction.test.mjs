import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,BlinkGate,HeadContinuity,ExpressionMixer,rest} from '../studio/physics.js';
import {TrackingFilter} from '../studio/camera.js';
import {FrameClock} from '../studio/clock.js';

const eyes=value=>({...rest,closedL:value,closedR:value});

test('Only the second brief blink is suppressed, with an immediate opt-out',()=>{
  const gate=new BlinkGate();
  for(const [time,value,want] of [[0,0,0],[31,1,1],[85,1,1],[130,0,0],
    [220,.42,0],[242,1,0],[285,1,0],[345,0,0],[460,1,1],[500,0,0]]){
    const p=gate.sample(eyes(value),time);
    assert.deepEqual([p.closedL,p.closedR],[want,want]);
  }
  assert.equal(gate.sample(eyes(1),590,false).closedL,1);
  assert.equal(gate.sample(eyes(1),620,true).closedR,1);
});

test('A slight squint eases out without changing deliberate eyelid closures or the opt-out',()=>{
  let previous=0;
  for(let i=0;i<=100;i++){
    const input=eyes(i/100);
    const v=new BlinkGate().sample(input,10).closedL;
    assert.ok(v>=previous&&v<=input.closedL);
    assert.ok(input.closedL-v<.08);
    if(i===10)assert.ok(v<.05);
    if(i>=30)assert.equal(v,input.closedL);
    assert.equal(new BlinkGate().sample(input,10,false),input);
    previous=v;
  }
  const wink=new BlinkGate().sample({...rest,closedL:.10,closedR:1},0);
  assert.equal(wink.closedR,1);
  assert.ok(wink.closedL<.05);
});

test('A wink and an intentional sustained closure remain available after a blink',()=>{
  for(const wink of [true,false]){
    const gate=new BlinkGate();
    gate.sample(eyes(1),0);
    gate.sample(eyes(0),100);
    if(wink)assert.equal(gate.sample({...rest,closedL:1},200).closedL,1);
    else{
      assert.equal(gate.sample(eyes(1),200).closedL,0);
      assert.equal(gate.sample(eyes(1),410).closedL,1);
    }
  }
});

test('Face dropout preserves the neck only and a slow detector cannot freeze the rig',()=>{
  const hold=new HeadContinuity();
  hold.sample({...rest,yaw:.69,x:.32,closedL:1,jaw:.61,shoulderShift:.2},0,100);
  const p=hold.sample({...rest,hands:[null,{x:.6}]},262,362);
  assert.equal(p.yaw,.69);
  assert.equal(p.shoulderShift,.2);
  assert.equal(p.closedL,0);
  assert.equal(p.jaw,0);
  assert.equal(p.hands[1].x,.6);
  const next={...rest,yaw:-.45,jaw:.8};
  for(const ms of [0,31,62,93,124,155]){
    const p=hold.sample(next,ms%31,400+ms);
    if(!ms)assert.equal(p.yaw,.69);
    if(ms===62)assert.ok(p.yaw>.1&&p.yaw<.6);
    if(ms===155)assert.ok(Math.abs(p.yaw+.45)<1e-6);
    assert.equal(p.jaw,.8);
  }
  assert.equal(hold.sample(null,900,1455).yaw,0);
  assert.equal(hold.sample(null,Infinity,1486),null);
  hold.sample(rest,0,1500);
  hold.sample(rest,200,1700);
  assert.ok(hold.sample(next,165,1900).yaw<0);
});

test('A bad coordinate sample cannot fling the head or block a simultaneous blink and syllable',()=>{
  const filter=new TrackingFilter();
  for(let n=0;n<8;n++)filter.push(rest,n*32);
  const spike={...eyes(1),eyeMeasured:true,x:.32,y:-.34,yaw:.71,pitch:-.5,roll:.5,jaw:.49};
  filter.push(spike,256);
  for(const t of [256,276,287]){
    const pose=filter.read(t);
    for(const key of ['yaw','x','y','pitch','roll'])assert.equal(pose[key],0);
    assert.equal(pose.closedL,1);
    assert.ok(pose.jaw>.9);
  }
  filter.push(rest,288);
  assert.equal(filter.read(310).yaw,0);
  for(let n=10;n<=14;n++)filter.push(spike,n*32);
  assert.ok(filter.read(448).yaw>.95);
});

test('A face reappearing in place after a missed batch does not reverse a steady lean',()=>{
  const filter=new TrackingFilter();
  filter.push(rest,0);
  const lean={...rest,x:.17,yaw:.27};
  for(let n=1;n<=12;n++)filter.push(lean,n*32,n*32+50);
  const still=filter.read(434);
  filter.push(null,524,565);
  filter.push(lean,670,720);
  assert.ok(Math.abs(still.x-filter.read(720).x)<.01);
  assert.ok(Math.abs(still.yaw-filter.read(720).yaw)<.01);
});

test('Correction stabilizes a resting gaze, preserves fixation on closure and can be disabled',()=>{
  const rig=new Rig();
  for(let n=0;n<24;n++)rig.step({...rest,gazeX:n%2?.05:-.05},1/32,n/32,{avatar:1});
  assert.equal(rig.pose.gazeX,0);
  for(let n=24;n<40;n++)rig.step({...rest,gazeX:1},1/32,n/32,{avatar:1});
  const fixed=rig.pose.gazeX;
  assert.ok(fixed>.57&&fixed<=.68);
  rig.step({...eyes(1),gazeX:-1},1/32,40/32,{avatar:1});
  assert.equal(rig.pose.gazeX,fixed);
  for(let n=41;n<60;n++)rig.step({...rest,gazeX:-1},1/32,n/32,{avatar:1,eyeCorrection:0});
  assert.ok(rig.pose.gazeX<-.9);
});

test('A one-sample blink animates contact, a short hold and a longer release, including a missed frame',()=>{
  for(const avatar of [0,1])for(const stall of [-1,0,2,5,7]){
    const r=new Rig(),samples=[0];
    for(let i=0;i<12;i++){
      r.step(eyes(i===0?1:0),i===stall?3/32:1/32,i/32,{avatar});
      assert.equal(r.pose.closedL,r.pose.closedR);
      samples.push(r.pose.closedL);
    }
    assert.equal(samples.indexOf(1),4);
    assert.equal(samples.lastIndexOf(1),5);
    assert.equal(samples.indexOf(0,1),11);
    for(let i=1;i<samples.length;i++){
      assert.ok(Math.abs(samples[i]-samples[i-1])<.42);
      assert.ok(i<=4?samples[i]>=samples[i-1]:samples[i]<=samples[i-1]);
    }
  }
});

test('A single wink takes roughly a third of a second at 32, 24, 16 and 12 Hz',()=>{
  for(const fps of [32,24,16,12])for(const warmup of [0,6,7,8]){
    // Check fixed intervals, then all three offsets of the quantized render clock.
    const rig=new Rig(),clock=new FrameClock(),samples=[0];
    for(let frame=-warmup;frame<fps;frame++){
      const now=(frame+warmup)/fps;
      if(warmup)assert.ok(clock.due(now*1000));
      rig.step({...rest,closedL:frame===0?1:0},warmup?clock.seconds:1/fps,now,{avatar:1});
      assert.equal(rig.pose.closedR,0);
      if(frame<0)continue;
      samples.push(rig.pose.closedL);
      if(!rig.pose.closedL)break;
    }
    const duration=(samples.length-1)/fps,contact=samples.indexOf(1);
    assert.ok(duration>=.31&&duration<=.38,`${fps} Hz, offset ${warmup}, ${duration}s`);
    assert.ok(samples.slice(1,contact).some(v=>v>.15&&v<.85));
    assert.ok(contact>1&&samples.slice(contact+1).some(v=>v>.15&&v<.85));
    assert.equal(samples.at(-1),0);
    for(let i=1;i<samples.length;i++){
      const delta=samples[i]-samples[i-1];
      assert.ok(Math.abs(delta)<=.500001);
      assert.ok(i<=contact?delta>=0:delta<=0);
    }
  }
});

test('Near-contact noise cannot pulse a held wink or prevent a partial release',()=>{
  for(const fps of [32,24,16,12]){
    const rig=new Rig();
    for(let i=0;i<2*fps;i++){
      const closedR=i<fps?[.95,.92,.90][i%3]:.58;
      rig.step({...rest,closedR},1/fps,i/fps,{avatar:1});
      assert.equal(rig.pose.closedL,0);
      if(i>=fps*.2&&i<fps)assert.equal(rig.pose.closedR,1);
      if(i>=fps*1.2)assert.ok(Math.abs(rig.pose.closedR-.58)<1e-8);
    }
  }
});

test('An independent wink stays closed until released, and a sustained closure survives stale samples',()=>{
  const r=new Rig();
  for(let i=0;i<48;i++){
    r.step({...rest,closedL:i<40?1:0},1/32,i/32,{avatar:1});
    assert.equal(r.pose.closedR,0);
    if(i>=4&&i<40)assert.equal(r.pose.closedL,1);
  }
  assert.equal(r.pose.closedL,0);
  const c=new HeadContinuity();
  for(const t of [0,90,185])c.sample(eyes(1),0,t);
  assert.equal(c.sample(eyes(0),240,425).closedL,1);
  assert.equal(c.sample(eyes(0),0,443).closedL,0);
});

test('Short interruptions do not restart a long ease when the same head pose resumes',()=>{
  const c=new HeadContinuity();
  c.sample({...rest,yaw:.30},0,0);
  assert.equal(c.sample(rest,180,180).yaw,.30);
  const start=c.sample({...rest,yaw:.34},0,212);
  assert.ok(start.yaw>.30&&start.yaw<.34);
  assert.equal(c.sample({...rest,yaw:.34},0,244).yaw,.34);
});

test('Large vocal and camera openings ease into the reference limit without flattening a smile',()=>{
  for(const avatar of [0,1]){
    const r=new Rig();
    let i=0;
    for(const [jaw,expected] of [[.36,.36],[.48,.48],[.74,.7075],[1,.87],[1.4,.87],[0,0]]){
      for(let j=0;j<30;j++)r.step({...rest,jaw},1/32,i++/32,{avatar});
      assert.ok(Math.abs(r.pose.jaw-expected)<.0001);
    }
  }
});

test('A silent microphone fading out cannot close a newly measured vowel',()=>{
  for(const fps of [16,24,32]){
    const mixer=new ExpressionMixer();
    for(let i=0;i<fps;i++)mixer.speak(rest,{jaw:0,round:0},1/fps,true);
    for(const jaw of [.8,.8,.64,.64,.36,0]){
      assert.equal(mixer.speak({...rest,jaw},null,1/fps,true).jaw,jaw);
    }
  }
});

test('A held vowel stays open across blinks and microphone pauses, yields to a laugh and resumes',()=>{
  for(const avatar of [0,1]){
    const r=new Rig(),m=new ExpressionMixer();
    for(let i=0;i<112;i++){
      const action=i>=24&&i<53?'laugh':'';
      const live={...eyes(i>=12&&i<16?1:0),jaw:.80};
      const speech=i%16<8?{jaw:.43,round:.24}:{jaw:0,round:0};
      const goal=m.sample(m.speak(live,speech,1/32,true),'happy',1/32,action);
      r.step(goal,1/32,i/32,{avatar});
      const p=r.pose;
      if(i===15)assert.equal(p.closedL,1);
      if((i>=10&&i<24)||i>=80)assert.ok(p.jaw>.75&&p.jaw<.752);
      if(i===52){
        assert.ok(Math.abs(p.jaw-.36)<.001);
        assert.equal(p.closedL,1);
      }
    }
  }
});
