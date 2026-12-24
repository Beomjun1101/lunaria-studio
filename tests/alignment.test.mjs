import test from 'node:test';
import assert from 'node:assert/strict';
import {correctMotion,createAlignment,jointFrame} from '../studio/alignment.js';
import {Rig,rest} from '../studio/physics.js';
import {gestureDemo} from './gesture-fixtures.mjs';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} vs ${b}`);
const view={x:.05,y:0,zoom:1};
function sample(aspect=4/3){
  const rig=new Rig();
  const hands=gestureDemo('both',0);
  for(let i=0;i<32;i++)rig.step(rest,1/32,i/32,{},hands);
  const nodes={aspect,reference:{x:.5,y:.34,width:.22},eyes:[],arms:[],hands:[]};
  for(const side of [-1,1]){
    const x=.5-side*.31;
    nodes.eyes.push({x:.5-side*.05,y:.34});
    nodes.arms.push({shoulder:{x:.5-side*.19,y:.52},elbow:{x:x+side*.06,y:.8},wrist:{x,y:.49}});
    nodes.hands.push(Array.from({length:21},(_,i)=>({x,y:.48-i/52})));
  }
  return {nodes,rig,hands};
}

test('Both sets of 48 points match camera aspect, mirrored wrist and exact hand mesh',()=>{
  for(const aspect of [4/3,16/9,9/16]){
    const {nodes,rig}=sample(aspect);
    const f=jointFrame(nodes,rig,960,680);
    near(f.w/f.h,aspect);
    near(f.left*2+f.w,960);
    near(f.top*2+f.h,680);
    assert.equal(Object.keys(f.source).length,48);
    assert.deepEqual(Object.keys(f.source),Object.keys(f.target));
    near((f.target['0eye'].x+f.target['1eye'].x)/2,480);
    near((f.target['0eye'].y+f.target['1eye'].y)/2,f.top+.34*f.h);
    for(const i of [0,1]){
      near(f.source[i+'wrist'].x,f.left+f.w*(1-nodes.hands[i][0].x));
      near(f.source[i+'wrist'].y,f.top+f.h*.48);
      const points=rig.arms[i].landmarks();
      for(let n=1;n<=20;n++){
        near(f.target[i+String(n)].x,f.x+points[n].x*f.scale);
        near(f.target[i+String(n)].y,f.y+points[n].y*f.scale);
      }
    }
  }
});

test('Shoulders register the preview after a depth change when no face is available',()=>{
  const {nodes,rig}=sample();
  nodes.eyes=null;
  nodes.reference={x:.85,y:.17,width:.45};
  nodes.arms[0].shoulder={x:.54,y:.51};
  nodes.arms[1].shoulder={x:.38,y:.51};
  const f=jointFrame(nodes,rig,960,680);
  near(f.scale,.16*f.w/(rig.arms[1].shoulder.x-rig.arms[0].shoulder.x));
  for(const id of ['0shoulder','1shoulder']){
    near(f.source[id].x,f.target[id].x);
    assert.ok(Math.abs(f.source[id].y-f.target[id].y)<.1);
  }
  near(f.source['0shoulder'].y+f.source['1shoulder'].y,
    f.target['0shoulder'].y+f.target['1shoulder'].y);
});

test('Lost hands fall back to pose wrists without stale finger targets or nonfinite fits',()=>{
  const {nodes,rig}=sample();
  nodes.hands[0]=null;
  nodes.arms[1].shoulder.x=NaN;
  const f=jointFrame(nodes,rig,960,680);
  near(f.scale,nodes.reference.width*f.w/354);
  near(f.source['0wrist'].y,f.top+.49*f.h);
  assert.equal(f.target['01'],undefined);
  assert.equal(f.source['1shoulder'],undefined);
  assert.ok(f.target['120']);
  assert.equal(jointFrame(null,rig,960,680),null);
  for(const aspect of [0,NaN,Infinity])assert.equal(jointFrame({...nodes,aspect},rig,960,680),null);
  nodes.reference.width=0;
  assert.equal(jointFrame(nodes,rig,960,680),null);
});

test('Motion correction is reach-independent, bounded and leaves detector samples untouched',()=>{
  const hand={...gestureDemo('both',0)[0],extended:[.5,.5,.5,.5,.5],angle:0,
    shoulderX:-1,shoulderY:1,elbowX:-1.2,elbowY:2};
  const live={...rest,hands:[hand,null]};
  const before=structuredClone(live);
  assert.equal(correctMotion(live,{}),live);
  for(const reach of [30,70,100]){
    const out=correctMotion(live,{'0wrist':{x:30,y:20},'0elbow':{x:-22,y:-30},
      '0shoulder':{x:4,y:10},'0eye':{x:0,y:100},'08':{x:0,y:-17},'020':{x:0,y:190}},reach);
    const unit=354*reach/70,adjusted=out.hands[0];
    assert.equal(adjusted.x,hand.x);
    assert.equal(adjusted.y,hand.y);
    assert.equal(adjusted.angle,hand.angle);
    near((adjusted.elbowX-hand.elbowX)*unit,-22);
    near((adjusted.shoulderY-hand.shoulderY)*unit,10);
    assert.equal(out.hands[1],null);
    assert.equal(out.roll,-1);
    assert.equal(out.y,1);
    assert.deepEqual(adjusted.extended,hand.extended);
    assert.deepEqual(live,before);
  }
});

// Only a synthetic node layer and the avatar may reach the editor.
// No browser, media device, local model or network connection is needed.
function setup(t){
  function element(){
    const listeners={};
    return {addEventListener(name,fn){listeners[name]=fn;},
      emit(name){this['on'+name]?.();listeners[name]?.();},
      setAttribute(k,v){this[k]=v;}};
  }
  const layers=[];
  function canvas(){
    const obj={...element(),width:960,height:680,painted:false,images:0,captures:0,dots:[],
      getBoundingClientRect:()=>({left:47,top:12,width:480,height:340}),setPointerCapture(){this.captures++;}};
    const ctx=new Proxy({canvas:obj,clearRect(){obj.painted=false;obj.dots=[];},fillRect(){obj.painted=true;},
      arc(x,y){obj.dots.push([x,y]);},
      putImageData(){assert.fail('Pixel input is not allowed');},
      drawImage(src){
        assert.ok(layers.includes(src),'Only local canvases are accepted');
        assert.ok(src===ids.avatar||src===layers[3]||src===layers[4]);
        obj.painted=true;
        obj.images++;
      }},{get:(obj,key)=>obj[key]??(()=>{})});
    obj.getContext=()=>ctx;
    layers.push(obj);
    return obj;
  }
  const doc={...element(),createElement(tag){assert.equal(tag,'canvas');return canvas();},
    body:{classList:{contains:()=>false}}};
  const prior=globalThis.document;
  globalThis.document=doc;
  t.after(()=>{if(prior)globalThis.document=prior;else delete globalThis.document;});
  const ids={avatar:canvas(),alignMap:canvas(),alignedPreview:canvas(),
    alignOpacity:{...element(),value:54},
    alignDialog:{...element(),showModal(){this.open=true;},close(){this.open=false;this.emit('close');}}};
  const $=id=>{
    assert.ok(!['input','gameVideo','jointImage'].includes(id),'Unexpected surface '+id);
    return ids[id]??=element();
  };
  ids.alignedPreview.hidden=true;
  const align=createAlignment($,()=>{});
  const {nodes,rig,hands}=sample();
  const draw=(sample=nodes)=>align.draw(sample,rig,view);
  const preview=value=>{$('overlayCamera').checked=value;$('overlayCamera').emit('change');};
  const drag=(side,dx,dy,id='0eye')=>{
    const f=jointFrame(nodes,rig,960,680);
    const p=f[side][id];
    const at=(x,y)=>({clientX:47+x/2,clientY:12+y/2,pointerId:1});
    const map=$('alignMap');
    map.onpointerdown(at(p.x,p.y));
    map.onpointermove(at(p.x+dx*f.scale,p.y+dy*f.scale));
    map.onlostpointercapture();
  };
  return {$,doc,align,draw,preview,drag,nodes,rig,skeleton:layers[3],live:{...rest,hands},
    cleared:()=>layers.every(layer=>!layer.painted)};
}

test('Drag edits on a scaled canvas freeze the frame and commit only on Apply',t=>{
  const {draw,$,live,align,drag,cleared}=setup(t);
  $('alignOpen').emit('click');
  draw();
  drag('source',14,-8);
  const paints=$('alignMap').images;
  draw();
  assert.equal($('alignMap').images,paints);
  assert.equal(align.correct(live,70),live);
  $('alignTarget').emit('click');
  drag('target',16,19);
  $('alignApply').emit('click');
  assert.ok(cleared());
  const changed=align.correct(live,70);
  near(changed.x-live.x,30/144);
  near(changed.y-live.y,11/84);
  near(changed.roll-live.roll,-11/45);
  assert.deepEqual(changed.hands,live.hands);
  $('alignOpen').emit('click');
  draw();
  drag('source',20,0);
  $('alignClose').emit('click');
  assert.deepEqual(align.correct(live,70),changed);
  $('reset').emit('click');
  assert.equal(align.correct(live,70),live);
});

test('All wrist and finger dots on both layers are visible but read-only',t=>{
  const {draw,$,live,align,drag}=setup(t);
  $('alignOpen').emit('click');
  draw();
  const ignored={};
  for(const side of ['source','target']){
    $(side==='source'?'alignSource':'alignTarget').emit('click');
    for(const i of [0,1])for(let j=0;j<=20;j++){
      const id=String(i)+(j||'wrist');
      ignored[id]={x:80,y:50};
      drag(side,80,50,id);
    }
  }
  assert.equal($('alignMap').captures,0);
  assert.equal($('alignFreeze').textContent,'멈춰서 조정');
  $('alignApply').emit('click');
  assert.equal(align.correct(live,70),live);
  assert.equal(correctMotion(live,ignored),live);
  assert.deepEqual(correctMotion(live,{...ignored,'0eye':{x:10,y:0}}).hands,live.hands);
});

test('A fingertip over an eye cannot drag the eye underneath it',t=>{
  const {draw,$,nodes,drag}=setup(t);
  nodes.hands[0][8]=nodes.eyes[0];
  $('alignOpen').emit('click');
  draw();
  drag('source',30,-10,'08');
  $('alignTarget').emit('click');
  drag('source',30,-10,'08');
  assert.equal($('alignMap').captures,0);
  assert.match($('alignStatus').textContent,/손가락/);
  $('alignSource').emit('click');
  drag('source',10,15,'0elbow');
  assert.equal($('alignMap').captures,1);
});

test('Only synthetic skeleton and avatar layers are visible, and exit clears both',t=>{
  const {draw,$,doc,preview,cleared,align,skeleton,nodes,rig}=setup(t);
  draw();
  assert.ok(cleared());
  for(const stop of [()=>preview(false),align.close,()=>doc.emit('fullscreenchange'),
    ()=>{doc.hidden=true;doc.emit('visibilitychange');doc.hidden=false;},
    ...['only','logout','panel','onair','reset'].map(id=>()=>$(id).emit('click'))]){
    preview(true);
    draw();
    assert.ok($('alignedPreview').painted);
    assert.equal(skeleton.images,0);
    assert.equal(skeleton.dots.length,46);
    const frame=jointFrame(nodes,rig,960,680);
    assert.deepEqual(skeleton.dots[0],[frame.source['0shoulder'].x,frame.source['0shoulder'].y]);
    assert.equal($('avatar').painted,false);
    assert.equal($('avatar').images,0);
    stop();
    assert.equal(align.active,false);
    assert.ok($('alignedPreview').hidden);
    assert.ok(cleared());
  }
});

test('Missing landmarks clear even frozen handles before the opacity slider can repaint',t=>{
  const {draw,$,preview,cleared,nodes}=setup(t);
  preview(true);
  $('alignOpen').emit('click');
  for(const missing of [null,{...nodes,reference:null},{reference:nodes.reference,aspect:1.5}]){
    draw();
    assert.ok($('alignMap').painted);
    $('alignFreeze').emit('click');
    draw(missing);
    $('alignOpacity').emit('input');
    $('alignTarget').emit('click');
    assert.ok($('alignedPreview').hidden);
    assert.ok(cleared());
  }
});

test('Switching avatars keeps only that rig’s applied offsets, never camera nodes',t=>{
  const prior=globalThis.window,db=new Map();
  globalThis.window={localStorage:{getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)}};
  t.after(()=>{if(prior)globalThis.window=prior;else delete globalThis.window;});
  const {draw,$,live,align,drag}=setup(t);
  function adjust(x){
    $('alignOpen').emit('click');draw();
    drag('source',x,0);
    $('alignApply').emit('click');
  }
  align.setProfile('lunaria');
  adjust(16);
  const a=align.correct(live).x;
  assert.ok(a>0);
  align.setProfile('maltese');
  near(align.correct(live).x,live.x);
  adjust(-23);
  const b=align.correct(live).x;
  assert.ok(b<0);
  align.setProfile('lunaria');
  near(align.correct(live).x,a);
  align.setProfile('maltese');
  near(align.correct(live).x,b);
  assert.equal(db.size,2);
  for(const val of db.values())assert.deepEqual(Object.keys(JSON.parse(val)),['0eye']);
});

test('The same performer maps to separate face, shoulder and hand anchors',()=>{
  const {nodes,hands}=sample();
  nodes.features={nose:{x:.5,y:.4},chin:{x:.5,y:.5},mouth:{x:.5,y:.44},browL:{x:.6,y:.25},browR:{x:.4,y:.25}};
  const a=[0,1].map(avatar=>{
    const r=new Rig();
    for(let k=0;k<60;k++)r.step(rest,1/32,k/32,{avatar},hands);
    const f=jointFrame(nodes,r,960,680);
    assert.equal(Object.keys(f.source).length,53);
    return f;
  });
  for(const key of Object.keys(a[0].source)){
    assert.deepEqual(a[0].source[key],a[1].source[key]);
    assert.notDeepEqual(a[0].target[key],a[1].target[key]);
  }
});
