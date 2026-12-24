import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Rig,rest} from '../studio/physics.js';
import {gestureDemo} from './gesture-fixtures.mjs';

// Two independent module graphs, as in a tab with a staged release.
// Only the canvas renderer is replaced. No model assets or devices.
const release='a'.repeat(32);
let root,prepareAvatar,updated,avatarFor;
before(async()=>{
  root=await mkdtemp(join(tmpdir(),'lunaria-refresh-'));
  const base=join(root,'studio'),next=join(root,'r'+release,'studio');
  await mkdir(base);
  await mkdir(next,{recursive:true});
  await writeFile(join(root,'package.json'),'{"type":"module"}');
  for(const file of ['refresh.js','physics.js','hands.js','avatars.js']){
    await copyFile(new URL('../studio/'+file,import.meta.url),join(file==='refresh.js'?base:next,file));
  }
  await writeFile(join(next,'render.js'),'export const createModel=surface=>surface.model;');
  ({prepareAvatar}=await import(pathToFileURL(join(base,'refresh.js'))));
  updated=await import(pathToFileURL(join(next,'physics.js')));
  ({avatarFor}=await import(pathToFileURL(join(next,'avatars.js'))));
});
after(async()=>{if(root)await rm(root,{recursive:true,force:true});});

function stage(render){
  return {width:960,height:540,
    cloneNode(){return {model:{select(){},render,activate(){this.active=true;}}};},
    replaceWith(surface){assert.ok(surface.model.active);this.replacement=surface;}
  };
}
function frame(rig,avatar,n){
  const hands=gestureDemo(n<12?'both':'cross',n/32);
  for(const hand of hands){
    hand.splay=[0,.1,.03,-.03,-.1];
    hand.curl=Array(10).fill(.25);
    hand.confidence=.93;
  }
  rig.step({...rest,yaw:.38,smile:.72,closedL:n===12?1:0},1/32,n/32,{avatar},hands);
}
function assertUpdated(rig,profile){
  const fresh=new updated.Rig();
  assert.ok(rig instanceof updated.Rig);
  assert.equal(rig.profile,profile);
  for(const arm of rig.arms){
    assert.equal(arm.profile,profile);
    assert.equal(arm.drawHand,fresh.arms[0].drawHand);
    assert.equal(arm.landmarks,fresh.arms[0].landmarks);
  }
  for(const key of ['closedL','closedR'])assert.equal(rig.lids[key].sample,fresh.lids[key].sample);
  assert.equal(rig.bodice[0].update,fresh.bodice[0].update);
  for(const chain of [...rig.pin,...rig.earrings,...rig.pearls,rig.fringe,rig.waist,rig.pendant]){
    assert.equal(chain.solve,fresh.fringe.solve);
  }
  for(const layer of profile.index?[rig.frontHair,rig.napeHair]:[rig.sweptHair,rig.rearHair]){
    assert.equal(layer.guides[0].chain.solve,fresh.fringe.solve);
    assert.ok(Number.isFinite(layer.gain));
  }
}

for(const id of ['maltese','lunaria'])test(id+' refresh adopts the new solvers before a paused first draw',async()=>{
  const old=new Rig(),profile=avatarFor(id),avatar=profile.index;
  for(let n=0;n<12;n++)frame(old,avatar,n);
  const canvas=stage(rig=>{
    assertUpdated(rig,profile);
    assert.equal(rig.trackedHead,null);
    assert.equal(rig.nearest,rig.arms[avatar]);
    assert.deepEqual(rig.pose,old.pose);
    assert.deepEqual(rig.arms[0].landmarks(),old.arms[0].landmarks());
    rig.trackedHead=(u,v)=>rig.head(u,v,false);
  });
  const pending=await prepareAvatar(canvas,id,release);
  // Crossfade fingers and start a single wink while the new model loads.
  for(let n=12;n<14;n++)frame(old,avatar,n);
  old.nearest=old.arms[avatar];
  old.trackedHead=()=>assert.fail('stale face projection');
  const rig=pending.commit(old,{});
  assert.equal(canvas.replacement,pending.canvas);
  assert.notEqual(rig.pose,old.pose);
  assert.notEqual(rig.arms[0].curl,old.arms[0].curl);
  assert.notEqual(rig.fringe.points,old.fringe.points);
  assert.notEqual(rig.trackedHead,old.trackedHead);
  let contact=false;
  for(let n=14;n<26;n++){
    frame(rig,avatar,n);
    frame(old,avatar,n);
    assert.deepEqual(rig.pose,old.pose);
    assert.deepEqual(rig.arms[1].landmarks(),old.arms[1].landmarks());
    assert.deepEqual(rig.fringe.points,old.fringe.points);
    contact||=rig.pose.closedL===1;
  }
  assert.ok(contact);
  assert.equal(rig.pose.closedL,0);
});

test('A tab using the legacy shallow refresh adopts on the first step without losing contact or arm order',()=>{
  const old=new Rig(),profile=avatarFor('maltese');
  for(let n=0;n<14;n++)frame(old,1,n);
  old.nearest=old.arms[0];
  delete old.lids.closedL.intervals;
  const rig=Object.assign(new updated.Rig(),old,{profile,trackedHead:null});
  frame(rig,1,14);
  assertUpdated(rig,profile);
  assert.equal(rig.nearest,rig.arms[0]);
  frame(rig,1,15);
  assert.equal(rig.pose.closedL,1);
  assert.equal(rig.pose.closedR,0);
});

test('A failed staged draw leaves the live rig and canvas intact',async()=>{
  const old=new Rig();
  for(let n=0;n<=12;n++)frame(old,1,n);
  const snapshot=structuredClone(old);
  const canvas=stage(rig=>{frame(rig,1,13);throw Error('staging failed');});
  const pending=await prepareAvatar(canvas,'maltese',release);
  assert.throws(()=>pending.commit(old,{}),/staging failed/);
  assert.equal(canvas.replacement,undefined);
  assert.deepEqual(structuredClone(old),snapshot);
});
