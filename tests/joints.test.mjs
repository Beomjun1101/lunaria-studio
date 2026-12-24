import test from 'node:test';
import assert from 'node:assert/strict';
import {createJointMonitor} from '../studio/joints.js';

function monitor(){
  const events=()=>({addEventListener(name,fn){this[name]=fn;}});
  const doc={...events(),body:{classList:new Set()}};
  doc.body.classList.contains=doc.body.classList.has;
  const nodes={};
  const $=id=>{
    assert.ok(!['input','gameVideo','jointImage','avatar'].includes(id),'Unexpected surface '+id);
    return nodes[id]??=events();
  };
  const calls=[];
  const ctx=new Proxy({},{get:(o,key)=>o[key]??((...args)=>calls.push([key,...args]))});
  Object.assign($('jointMap'),{width:640,height:480,ownerDocument:doc,getContext:()=>ctx});
  const update=createJointMonitor($);
  return {update,$,doc,calls,select:name=>calls.filter(c=>c[0]===name)};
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
  assert.equal(select('lineTo').length,47);
  assert.equal($('jointLeft').textContent,'팔과 손');
  assert.equal($('jointRight').textContent,'팔과 손');
});

test('Landmarks fit wide and portrait input without accessing a video or sampling pixels',()=>{
  const {update,select,calls}=monitor();
  for(const [aspect,w,h] of [[16/9,640,360],[3/4,360,480]]){
    calls.length=0;
    update(rig(aspect),true);
    assert.equal(select('drawImage').length,0);
    assert.equal(select('putImageData').length,0);
    assert.deepEqual(select('arc')[0].slice(1,3),[320-w/4,240]);
    assert.deepEqual(select('arc')[1].slice(1,3),[320-w/4,240+h/4]);
    assert.deepEqual(select('arc')[2].slice(1,3),[320+w/4,240]);
  }
});

test('Eye and mouth labels follow only observed features and clear on face loss',()=>{
  const {update,$,select}=monitor();
  const nodes={...rig(),eyes:[{x:.6,y:.29},{x:.4,y:.29}],blink:{closedL:.95,closedR:.1},
    features:{mouth:{x:.5,y:.4}},detail:{jaw:.2}};
  update(nodes,true);
  assert.equal($('jointFace').textContent,'왼눈 감음 · 오른눈 뜸 · 입 벌림');
  nodes.eyes[0]=null;
  nodes.blink.closedR=.56;
  nodes.features.mouth=null;
  update(nodes,true);
  assert.equal($('jointFace').textContent,'왼눈 미인식 · 오른눈 반쯤 · 입 미인식');
  update({...nodes,face:null},true);
  assert.equal($('jointFace').textContent,'얼굴 인식 대기 중');
  assert.equal($('jointLeft').textContent,'팔과 손');
  assert.equal(select('drawImage').length,0);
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
  assert.equal(select('lineTo').length,22);
  calls.length=0;
  update(null,true);
  assert.deepEqual(select('clearRect'),[['clearRect',0,0,640,480]]);
  assert.equal(select('arc').length,0);
  assert.equal($('jointRight').textContent,'대기');
  update({...rig(),arms:[null,null],poseAvailable:false},true);
  assert.equal($('jointLeft').textContent,'손만');
  assert.match($('jointHint').textContent,/추정/);
});

test('Disconnect, reset and navigation clear the skeleton and labels',()=>{
  const {update,$,doc,calls,select}=monitor();
  for(const leave of [()=>update(null,false),$('reset').click,$('tabs').click,
                      $('panel').click,$('only').click,$('logout').click,doc.visibilitychange,doc.fullscreenchange]){
    update(rig(),true);
    leave();
    assert.equal(calls.at(-1)[0],'clearRect');
    for(const id of ['jointLeft','jointRight','jointFace','jointHint'])assert.equal($(id).textContent,'');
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
