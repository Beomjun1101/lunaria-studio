import test from 'node:test';
import assert from 'node:assert/strict';
import {Greeting} from '../studio/greeting.js';
import {Rig,rest} from '../studio/physics.js';
import {validFrame} from '../studio/clock.js';
import {projection} from '../studio/render.js';
import {gestureDemo} from './gesture-fixtures.mjs';

const dt=1/32;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const live=style=>gestureDemo(style,.25).map(h=>h&&{...h,confidence:.96});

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
