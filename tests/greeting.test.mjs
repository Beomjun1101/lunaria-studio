import test from 'node:test';
import assert from 'node:assert/strict';
import {Greeting,HeadShake} from '../studio/greeting.js';
import {Rig,rest} from '../studio/physics.js';
import {validFrame} from '../studio/clock.js';
import {projection} from '../studio/render.js';
import {gestureDemo} from './gesture-fixtures.mjs';

const dt=1/32;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const live=style=>gestureDemo(style,.25).map(h=>h&&{...h,confidence:.96});

test('Head shake eases through two diminishing cycles and the rig settles at the live heading',()=>{
  for(const avatar of [0,1])for(const fps of [16,24,32,60]){
    const shake=new HeadShake(),rig=new Rig(),turns=[];
    const input=Object.freeze({...rest,closedL:.8,tongue:.9,gazeX:.4,jaw:.19});
    assert.equal(shake.sample(input,1/fps),input);
    shake.start();
    for(let n=1;n<=2*fps;n++){
      if(n===Math.round(.55*fps))shake.start();
      const frame=shake.sample(input,1/fps);
      for(const key of ['closedL','tongue','gazeX','jaw'])assert.equal(frame[key],input[key]);
      rig.step(frame,1/fps,n/fps,{avatar});
      turns.push(rig.yaw);
      assert.ok(Math.abs(rig.yaw)<.65&&Math.abs(rig.roll)<.04);
    }
    const peaks=[];
    for(const yaw of turns){
      if(Math.abs(yaw)<.08)continue;
      if(!peaks.length||Math.sign(yaw)!==Math.sign(peaks.at(-1)))peaks.push(yaw);
      else if(Math.abs(yaw)>Math.abs(peaks.at(-1)))peaks[peaks.length-1]=yaw;
    }
    assert.deepEqual(peaks.map(Math.sign),[-1,1,-1,1]);
    assert.ok(peaks[0]<peaks[2]&&peaks[1]>peaks[3]);
    assert.ok(Math.abs(turns.at(-1))<.001);
    assert.equal(shake.active,false);
    shake.start();
    let live;
    for(let i=0;i<fps*1.25;i++){
      live=shake.sample({...rest,yaw:i<fps/2?-.8:.6},1/fps);
      assert.ok(Math.abs(live.yaw)<=1);
    }
    assert.equal(live.yaw,.6);
    shake.start();shake.reset();
    assert.equal(shake.sample(input,1/fps),input);
  }
});

test('The chin follows an arc, with delayed shoulder shifts and distinct reversals',()=>{
  const shake=new HeadShake();
  const live={...rest,shoulderTilt:.035,shoulderShift:.1,tongue:.7};
  shake.start();
  const trace=Array.from({length:44},()=>shake.sample(live,dt));
  const peak=key=>trace.reduce((n,v,i)=>v[key]<trace[n][key]?i:n,0);
  assert.ok(peak('yaw')<peak('shoulderShift'));
  assert.ok(peak('yaw')<peak('roll'));
  assert.ok(trace[10].pitch>trace[6].pitch);
  assert.ok(Math.min(...trace.map(f=>f.x))<-.03);
  assert.ok(trace.every(f=>f.tongue===live.tongue&&f.gazeX===live.gazeX));
  assert.equal(trace.at(-1),live);
  const peaks=trace.map((v,i)=>i>0&&i<trace.length-1&&
    (v.yaw-trace[i-1].yaw)*(trace[i+1].yaw-v.yaw)<0?i:0).filter(Boolean);
  assert.equal(peaks.length,4);
  assert.ok(peaks[1]-peaks[0]>peaks[3]-peaks[2]);
});

test('One C tap completes a visible wave and lowers the right arm without a camera',()=>{
  const wave=new Greeting(),rig=new Rig(),input=[];
  const tips=[];
  for(let i=-15;i<94;i++){
    const hands=wave.sample(input,i===0,dt);
    assert.ok(validFrame({time:i*dt,hands,goal:rest,settings:{}}));
    const [left,right]=rig.arms,{wrist,elbow}=right;
    rig.step(rest,dt,i*dt,{},hands);
    assert.equal(left.raise,0);
    if(wrist){
      assert.ok(distance(wrist,right.wrist)<95);
      assert.ok(distance(elbow,right.elbow)<48);
      if(i===0)assert.ok(distance(wrist,right.wrist)<6);
    }
    if(wave.weight===1){
      assert.equal(right.style,'palm');
      tips.push(right.landmarks()[12].x);
    }
    if(i>60)assert.equal(hands,input);
  }
  assert.ok(tips.length>=15);
  assert.ok(Math.max(...tips)-Math.min(...tips)>145);
  assert.equal(wave.weight,0);
  assert.equal(rig.arms[1].raise,0);
});

test('Held C keeps waving inside the broadcast crop across the full reach slider',()=>{
  for(const reach of [30,70,100]){
    const wave=new Greeting(),rig=new Rig(),settings={reach,hands:true};
    const p=projection(1920,1080,{broadcast:true},settings);
    let min=Infinity,max=-Infinity,reversals=0,last;
    for(let i=0;i<125;i++){
      const hands=wave.sample([],true,dt,settings);
      rig.step(rest,dt,i*dt,settings,hands);
      if(i<20)continue;
      const right=rig.arms[1],nodes=right.landmarks();
      assert.equal(wave.weight,1);
      for(const n of nodes){
        assert.ok(p.x+n.x*p.scale<1920);
        assert.ok(p.y+n.y*p.scale>0&&p.y+n.y*p.scale<1080);
      }
      min=Math.min(min,right.wrist.y);
      max=Math.max(max,right.wrist.y);
      if(last*right.handAngle<0)reversals++;
      last=right.handAngle;
    }
    assert.ok(min>580&&max<710&&max-min>9);
    assert.ok(reversals>=8);
  }
});

test('Transitions keep the left hand live and return to the latest measured right hand',()=>{
  for(const pose of ['cross','pat','flower','peace']){
    const wave=new Greeting(),rig=new Rig();
    for(let i=-28;i<112;i++){
      const source=live(i<28?pose:'both');
      const hands=wave.sample(source,i>=0&&i<52,dt,{hands:true});
      assert.equal(hands[0],source[0]);
      if(i<0||i>76)assert.equal(hands,source);
      assert.ok(validFrame({time:i*dt,hands,goal:rest,settings:{hands:true}}));
      const arm=rig.arms[1],{wrist,handAngle}=arm;
      rig.step(rest,dt,i*dt,{},hands);
      if(i<0)continue;
      assert.ok(distance(wrist,arm.wrist)<115);
      assert.ok(Math.abs(arm.handAngle-handAngle)<.4);
      if(i===0||i===52)assert.ok(distance(wrist,arm.wrist)<15);
      if(i>94){
        const h=source[1];
        assert.ok(distance(arm.wrist,{x:rig.origin.x+h.x*354,y:rig.origin.y-77+h.y*354})<5);
      }
    }
  }
});

test('Re-pressing C mid-return preserves lift velocity, and attention cancels the gesture',()=>{
  const wave=new Greeting();
  for(let i=0;i<52;i++)wave.sample([],true,dt);
  for(let i=0;i<8;i++)wave.sample([],false,dt);
  const mid=wave.weight;
  assert.ok(mid>.25&&mid<.9);
  wave.sample([],true,dt);
  assert.ok(wave.weight<=mid&&mid-wave.weight<.1);
  for(let i=0;i<20;i++)wave.sample([],true,dt);
  assert.equal(wave.weight,1);
  const input=live('both');
  assert.equal(wave.sample(input,true,dt,{attention:true}),input);
  assert.equal(wave.weight,0);
  assert.equal(wave.sample(input,false,dt),input);
  assert.equal(wave.sample(input,true,dt,{hands:false}),input);
});

test('Brief wrist loss during a press or release never inserts a trip down to the waist',()=>{
  const wave=new Greeting(),rig=new Rig();
  for(let i=-28;i<93;i++){
    const input=live('flower');
    if([0,1,6,63,68].includes(i))input[1]=null;
    const hands=wave.sample(input,i>=0&&i<52,dt);
    const {wrist}=rig.arms[1];
    rig.step(rest,dt,i*dt,{},hands);
    if(i>=0)assert.ok(distance(wrist,rig.arms[1].wrist)<40);
  }
});
