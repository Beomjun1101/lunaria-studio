import test from 'node:test';
import assert from 'node:assert/strict';
import {createJointMonitor} from '../studio/joints.js';

function monitor(){
  const events=()=>({addEventListener(name,fn){this[name]=fn;}});
  const doc={...events(),body:{classList:new Set()}};
  doc.body.classList.contains=doc.body.classList.has;
  const nodes={};
  const $=id=>nodes[id]??={...events(),setAttribute(k,v){this[k]=v;},querySelector(){return $('caption');}};
  const calls=[];
  const ctx=new Proxy({},{get:(o,key)=>o[key]??((...args)=>calls.push([key,...args]))});
  Object.assign($('jointMap'),{width:640,height:480,ownerDocument:doc,getContext:()=>ctx});
  const video={...events(),readyState:2,videoWidth:640,videoHeight:480};
  const update=createJointMonitor($,video);
  return {update,$,video,doc,calls,select:name=>calls.filter(c=>c[0]===name)};
}

function rig(aspect=4/3){
  const arms=[.75,.25].map(x=>({
    shoulder:{x,y:.5},elbow:{x,y:.75},wrist:{x,y:.375}
  }));
  const hands=arms.map(({wrist})=>Array.from({length:21},(_,i)=>({...wrist,y:wrist.y-i/100})));
  return {aspect,arms,hands,face:{x:.5,y:.25},poseAvailable:true};
}

test('Show 21 mirrored points per hand plus elbows and shoulders without camera pixels',()=>{
  const {update,$,select}=monitor();
  update(rig(),true);
  assert.equal(select('drawImage').length,0);
  const points=select('arc');
  assert.equal(points.length,46);
  assert.deepEqual(points[0].slice(1,3),[160,240]);
  assert.deepEqual(points[1].slice(1,3),[160,360]);
  assert.deepEqual(points[2].slice(1,3),[480,240]);
  assert.equal(select('lineTo').length,49);
  assert.equal($('jointLeft').textContent,'팔과 손');
  assert.equal($('jointRight').textContent,'팔과 손');
});

test('Explicit local preview shares the mirrored fit of wide and portrait input',()=>{
  const {update,video,$,select,calls}=monitor();
  for(const [aspect,w,h] of [[16/9,640,360],[3/4,360,480]]){
    update(rig(aspect),true);
    $('jointImage').click();
    calls.length=0;
    update(rig(aspect),true);
    assert.deepEqual(select('drawImage'),[['drawImage',video,0,0,w,h]]);
    assert.deepEqual(select('translate'),[['translate',320+w/2,240-h/2]]);
    assert.deepEqual(select('scale'),[['scale',-1,1]]);
    assert.deepEqual(select('arc')[0].slice(1,3),[320-w/4,240]);
    $('jointImage').click();
    assert.equal(calls.at(-1)[0],'clearRect');
  }
});

test('Missing or off-frame joints do not create false lines or stale landmarks',()=>{
  const {update,$,calls,select}=monitor();
  const input=rig();
  input.arms[0].elbow=null;
  input.hands[0][4]={x:NaN,y:.2};
  input.hands[0][8]={x:1.1,y:.2};
  input.hands[1]=null;
  update(input,true);
  assert.equal($('jointLeft').textContent,'손 일부');
  assert.equal($('jointRight').textContent,'팔만');
  assert.equal(select('arc').length,23);
  assert.equal(select('lineTo').length,24);
  calls.length=0;
  update(null,true);
  assert.equal(calls[0][0],'clearRect');
  assert.equal(select('arc').length,0);
  assert.equal($('jointRight').textContent,'대기');
  update({...rig(),arms:[null,null],poseAvailable:false},true);
  assert.equal($('jointLeft').textContent,'손만');
  assert.match($('jointHint').textContent,/추정/);
});

test('Raw preview is cleared on disconnect, reset and navigation, never automatically resumed',()=>{
  const {update,$,video,doc,calls,select}=monitor();
  for(const leave of [()=>update(null,false),video.emptied,$('reset').click,$('tabs').click,
                      $('panel').click,$('only').click,$('logout').click,doc.visibilitychange,doc.fullscreenchange]){
    update(rig(),true);
    $('jointImage').click();
    update(rig(),true);
    leave();
    assert.equal(calls.at(-1)[0],'clearRect');
    assert.equal($('jointImage')['aria-pressed'],'false');
    calls.length=0;
    update(rig(),true);
    assert.equal(select('drawImage').length,0);
  }
  $('motion').hidden=true;
  calls.length=0;
  update(rig(),true);
  assert.equal(select('arc').length,0);
  update(null,false);
  assert.equal($('jointMonitor').hidden,true);
});
