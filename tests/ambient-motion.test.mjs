import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,ExpressionMixer,rest} from '../studio/physics.js';

test('Idle air moves the hair tips differently on each side and keeps the roots fixed',()=>{
  const r=new Rig(),samples=[];
  for(let i=0;i<420;i++){
    r.step(rest,1/32,i/32,{breath:0});
    assert.deepEqual(r.locks[0],r.crown(275,660));
    assert.deepEqual(r.locks[1],r.crown(1120,660));
    samples.push([r.fringeMove,r.lock(0,.52,1).x,r.lock(1,.48,1).x,r.rear(180,1260).x]);
  }
  const range=v=>Math.max(...v)-Math.min(...v);
  const [bangs,a,b,back]=samples[0].map((_,j)=>range(samples.map(s=>s[j])));
  assert.ok(bangs>2&&bangs<12);
  assert.ok(a>10 && b>10 && back>20 && Math.max(a,b,back)<95);
  assert.ok(range(samples.map(s=>s[1]-s[2]))>4);
  r.step(rest,1/32,14,{sway:0,breath:0});
  assert.ok(Math.abs(r.fringeMove)<1e-6);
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
