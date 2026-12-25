import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,BlinkGate,ExpressionMixer,rest} from '../studio/physics.js';
import {TrackingFilter} from '../studio/camera.js';
const eyes=(closedL,closedR=closedL)=>({...rest,closedL,closedR});
const dt=1/32;
test('An uncertain capture cannot confirm itself across multiple paints',()=>{
  for(const step of [31.25,125,143,200]){
    const gate=new BlinkGate();
    for(let i=0;i<90;i++){
      const now=i*31.25,stamp=Math.floor(now/step)*step;
      const pose=gate.sample(eyes(Math.round(stamp/step)%2?.56:.04),now,true,stamp);
      assert.ok(pose.closedL<.06&&pose.closedR<.06);
    }
  }
  for(const level of [.24,.46]){
    const gate=new BlinkGate();
    let value;
    for(let i=0;i<40;i++){
      const stamp=Math.floor(i/4)*125;
      value=gate.sample(eyes((stamp/125)%2?.70-level:level),i*31.25,true,stamp).closedL;
      assert.ok(Math.abs(value-level)<.05);
    }
  }
});
test('Confirmed squints, winks and sustained closure survive filtering and opt-out',()=>{
  const gate=new BlinkGate();
  gate.sample(rest,0,true,0);
  let p;
  for(let i=1;i<16;i++)p=gate.sample(eyes(.45),i*31.25,true,Math.ceil(i/4)*125);
  assert.ok(p.closedR>.40&&p.closedR<.5);
  assert.equal(gate.sample(eyes(1,0),500,true,500).closedL,1);
  assert.equal(gate.sample(rest,625,true,625).closedL,0);
  assert.equal(gate.sample(eyes(1,0),750,true,750).closedL,0);
  assert.equal(gate.sample(eyes(1,0),875,true,875).closedL,1);
  assert.equal(gate.sample(eyes(1),1000,true,1000).closedR,1);
  const original=eyes(.48,.55);
  assert.equal(gate.sample(original,1025,false,1025),original);
});
test('Rapid reversals centre both pupils. Steady glances and opt-out restore motion',()=>{
  for(const interval of [1,3,4,5,6]){
    const rig=new Rig();
    let frame=0;
    function step(value,enabled=1){
      rig.step({...rest,gazeX:value,gazeY:value*.75},dt,frame++*dt,{avatar:1,eyeCorrection:enabled});
    }
    for(let i=0;i<64;i++)step(Math.floor(i/interval)%2?-.94:.94);
    assert.ok(Math.abs(rig.pose.gazeX)<.01&&Math.abs(rig.pose.gazeY)<.01);
    for(let i=0;i<24;i++)step(.94);
    assert.ok(rig.pose.gazeX>.56);
    step(-.94);step(.94);
    for(let i=0;i<10;i++)step(-.94,0);
    assert.ok(rig.pose.gazeX<-.9);
  }
});
test('Talking through a smile does not repeatedly squeeze the eyelids',()=>{
  for(const step of [3,4,5]){
    const m=new ExpressionMixer(),levels=[];
    for(let i=0;i<100;i++){
      const p=m.react({...rest,smile:1,jaw:Math.floor(i/step)%2?.42:0},dt);
      if(i>32)levels.push(p.closedL);
    }
    assert.ok(Math.max(...levels)-Math.min(...levels)<.125);
  }
});
test('A single vertical jump at webcam cadence cannot bump the whole portrait',()=>{
  for(const step of [125,145,195]){
    const filter=new TrackingFilter();
    for(let i=0;i<8;i++)filter.push(rest,i*step);
    filter.push({...eyes(1),eyeMeasured:true,y:-.13},8*step);
    const p=filter.read(8*step);
    assert.equal(p.closedL,1);
    assert.ok(Math.abs(p.y)<.01);
    filter.push({...rest,y:-.13},9*step);
    assert.ok(filter.read(9*step).y<-.07);
  }
});
test('The returning edge of a sparse partial bilateral blink animates exactly one complete closure',()=>{
  for(const hz of [5,7,8,15,24])for(const phase of [0,11,26]){
    const gate=new BlinkGate(),rig=new Rig(),samples=[];
    for(let now=phase;now<1450;now+=31.25){
      const i=Math.floor(now*hz/1000);
      const pose=gate.sample(i===2?eyes(.47,.53):eyes(.04,.03),now,true,i*1000/hz);
      rig.step(pose,dt,now/1000,{avatar:1,eyeCorrection:1});
      samples.push(Math.min(rig.pose.closedL,rig.pose.closedR));
    }
    assert.equal(samples.filter((v,i)=>v===1&&samples[i-1]<1).length,1);
    assert.ok(samples.filter(v=>v===1).length>=3);
    const shut=samples.indexOf(1);
    assert.ok(samples.slice(0,shut).filter(v=>v>.05&&v<.94).length>=2);
    assert.ok(samples.slice(shut+1).filter(v=>v>.05&&v<.94).length>=3);
    assert.ok(samples.at(-1)<.06);
  }
});
test('Nothing on a missing capture, a large turn, or an unpaired edge fabricates a bilateral blink',()=>{
  for(const middle of [{...eyes(.46,.55),yaw:.75},eyes(.53,.19),eyes(.36,.37)]){
    const gate=new BlinkGate();
    for(const [n,p] of [rest,middle,rest,rest].entries()){
      const result=gate.sample(p,n*125,true,n*125);
      assert.ok(Math.min(result.closedL,result.closedR)<.58);
    }
  }
  const gate=new BlinkGate();
  gate.sample(rest,0,true,0);
  gate.sample(eyes(.5,.6),150,true,150);
  assert.equal(gate.sample(rest,440,true,440).closedL,0);
});

test('Resting live eyes reopen completely even under a smile, without altering manual overrides',()=>{
  const gate=new BlinkGate(),mixer=new ExpressionMixer(),rig=new Rig();
  for(let t=0;t<2200;t+=31.25){
    const stamp=Math.floor(t/143)*143;
    const live=gate.sample({...eyes(.32,.38),smile:1},t,true,stamp);
    const mixed=mixer.sample(mixer.react(live,dt,true,1),'happy',dt);
    rig.step(mixed,dt,t/1000,{avatar:1,eyeCorrection:1});
    if(t>400)assert.ok(Math.max(rig.pose.closedL,rig.pose.closedR)<.05);
  }
  const p=eyes(.34);
  assert.equal(new ExpressionMixer().react(p,dt,true,0),p);
  assert.equal(new ExpressionMixer().react(p,dt,false,1),p);
});

test('Slow paired closures reach contact, stay shut through mild noise and release on reopening',()=>{
  for(const hz of [5,7,8,15,24,32]){
    const gate=new BlinkGate(),mixer=new ExpressionMixer(),rig=new Rig();
    for(let t=0;t<2700;t+=31.25){
      const i=Math.floor(t*hz/1000),stamp=i*1000/hz;
      const p=stamp<350?eyes(.29):stamp<620?eyes(.45,.47):stamp<1100?eyes(.56,.59):
        stamp<1900?(i%2?eyes(.45,.49):eyes(.62,.64)):eyes(.32,.30);
      const measured=gate.sample(p,t,true,stamp);
      const mixed=mixer.sample(mixer.react(measured,dt),'happy',dt);
      rig.step(mixed,dt,t/1000,{avatar:1,eyeCorrection:1});
      if(t>1210&&t<1900)assert.equal(Math.min(rig.pose.closedL,rig.pose.closedR),1,hz+' Hz at '+t);
      if(t>2490)assert.ok(Math.max(rig.pose.closedL,rig.pose.closedR)<.05);
    }
  }
});

test('Camera arrival latency does not split one held closure or leave a half-open status',()=>{
  for(const step of [200,143,125,66])for(const delay of [20,175,245]){
    const filter=new TrackingFilter(),gate=new BlinkGate(),mixer=new ExpressionMixer();
    let next=0;
    for(let now=0;now<3600;now+=31.25){
      if(now>=next+delay){
        const v=next<600?.31:next<2000?.58:.37;
        filter.push({...eyes(v),eyeMeasured:true},next,next+delay);
        next+=step;
      }
      const measured=gate.sample(filter.read(now),now,true,filter.faceReceived);
      if(!measured)continue;
      const p=mixer.restingEyes(measured);
      if(now>=1450&&now<2000)assert.equal(Math.min(p.closedL,p.closedR),1);
      if(now>=2900)assert.ok(Math.max(p.closedL,p.closedR)<.01);
    }
  }
});

test('Natural open fluctuations stay quiet before and after a real blink',()=>{
  const gate=new BlinkGate(),mixer=new ExpressionMixer(),rig=new Rig();
  let contacts=0,down=false;
  for(let now=0;now<3800;now+=31.25){
    const i=Math.floor(now/125);
    const input=i===10?eyes(1):eyes(.32+.075*Math.sin(i),.325+.068*Math.cos(2*i));
    const live=gate.sample(input,now,true,i*125);
    rig.step(mixer.react(live,dt),dt,now/1000,{eyeCorrection:1,avatar:1});
    const p=rig.pose;
    if(p.closedL===1&&!down)contacts++;
    down=p.closedL===1;
    if(i<10||i>=16)assert.ok(Math.max(p.closedL,p.closedR)<.01);
  }
  assert.equal(contacts,1);
});
