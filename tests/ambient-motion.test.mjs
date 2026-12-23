import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,ExpressionMixer,rest} from '../studio/physics.js';
import {drawMaltese} from '../studio/maltese.js';

const range=v=>Math.max(...v)-Math.min(...v);

test('Idle air moves the hair tips differently on each side and keeps the roots fixed',()=>{
  const r=new Rig(),samples=[];
  for(let i=0;i<420;i++){
    r.step(rest,1/32,i/32,{breath:0});
    assert.deepEqual(r.locks[0],r.crown(275,660));
    assert.deepEqual(r.locks[1],r.crown(1120,660));
    samples.push([r.fringeMove,r.lock(0,.52,1).x,r.lock(1,.48,1).x,r.rear(180,1260).x]);
  }
  const [bangs,a,b,back]=samples[0].map((_,j)=>range(samples.map(s=>s[j])));
  assert.ok(bangs>2&&bangs<12);
  assert.ok(a>10 && b>10 && back>20 && Math.max(a,b,back)<95);
  assert.ok(range(samples.map(s=>s[1]-s[2]))>4);
  r.step(rest,1/32,14,{sway:0,breath:0});
  assert.ok(Math.abs(r.fringeMove)<1e-6);
});

test('Maltese bob and short bangs breathe independently while face and parting stay still',()=>{
  const rig=new Rig(),samples=[];
  const face=(u,v)=>rig.head(u,v);
  function sample(i,sway){
    rig.step(rest,1/32,i/32,{avatar:1,breath:0,sway});
    let points;
    drawMaltese((id,w,h,p)=>{
      if(id==='fringe')points=[[.13,.86],[.23,.95],[.28,.56],[.425,.57],[.55,.58],[.76,.53],[.83,.95]]
        .map(([u,v])=>p(u,v).x);
    },rig,face,true);
    assert.deepEqual(rig.fringePoint(-37,-27,{x:0,y:0}),{x:0,y:0});
    assert.deepEqual(face(529,684),rig.crown(529,684));
    return points;
  }
  for(let i=0;i<384;i++)samples.push(sample(i,60));
  for(let j=0;j<samples[0].length;j++){
    const span=range(samples.map(row=>row[j]));
    assert.ok(span>2&&span<14,'idle movement '+span);
    if(j>0)assert.ok(range(samples.map(row=>row[j]-row[j-1]))>3);
    for(let i=1;i<samples.length;i++)assert.ok(Math.abs(samples[i][j]-samples[i-1][j])<1);
  }
  assert.deepEqual(sample(384,0),sample(385,0));
});

test('Lunaria keeps the pin and facial landmarks still as loose sections move past each other',()=>{
  const rig=new Rig(),samples=[];
  for(let i=0;i<384;i++){
    rig.step(rest,1/32,i/32,{breath:0});
    for(const [x,y] of rig.profile.pins)assert.deepEqual(rig.head(x,y),rig.crown(x,y));
    for(const [x,y] of Object.values(rig.profile.face))assert.deepEqual(rig.head(x,y,false),rig.crown(x,y));
    samples.push([rig.bangs(260,707),rig.bangs(648,707),rig.bangs(940,707),
      rig.rear(36,1360).x-rig.rear(198,1360).x]);
  }
  for(let i=0;i<2;i++)assert.ok(range(samples.map(row=>row[i+1]-row[i]))>3);
  assert.ok(range(samples.map(row=>row[3]))>3);
  rig.step(rest,1/32,12,{breath:0,sway:0});
  assert.equal(Math.abs(rig.bangs(648,707)),0);
  assert.equal(rig.rear(36,1360).x,36);
});

test('Only measured smiles trigger secondary motion, with a soft return independent of jaw',()=>{
  const m=new ExpressionMixer(),dt=1/32;
  for(let i=0;i<90;i++){
    const base={...rest,jaw:.72};
    const pose=m.sample(m.react(base,dt),'happy',dt);
    assert.equal(pose.pitch,0);
    assert.equal(pose.closedL,0);
    assert.equal(pose.jaw,.72);
    assert.equal(pose.joy,undefined);
  }
  const laugh=Object.freeze({...rest,smile:.95,jaw:.8,closedL:1,closedR:.48});
  let p;
  for(let i=0;i<16;i++)p=m.react(laugh,dt);
  assert.equal(p.closedL,1);
  assert.ok(p.closedR>.48&&p.closedR<1);
  assert.ok(p.shoulderLift<0&&Math.abs(p.shoulderLift)<.15);
  assert.equal(p.jaw,.8);
  p=m.react(rest,dt);
  assert.ok(p.closedR>.12);
  assert.equal(p.jaw,0);
  for(let i=0;i<80;i++)p=m.react(rest,dt);
  assert.deepEqual(p,rest);
});
