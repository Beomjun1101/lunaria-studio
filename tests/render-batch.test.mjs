import test from 'node:test';
import assert from 'node:assert/strict';
import {createModel} from '../studio/render.js';
import {Rig,rest} from '../studio/physics.js';
import {drawMaltese} from '../studio/maltese.js';

const noop=()=>{};
const gradient=()=>({addColorStop:noop});
function paintCanvas(){
  const canvas={};
  const context=new Proxy({canvas,globalAlpha:1,createLinearGradient:gradient,
    createRadialGradient:gradient,getImageData:()=>({data:[]})},
    {get:(o,k)=>o[k]??noop});
  canvas.getContext=key=>key==='2d'?context:null;
  return canvas;
}

// Record the actual buffers consumed by each canvas without requiring
// camera access, a window system or a GPU. Check every draw's byte offset.
function surface(width,height){
  const batches=[],uploads=[],contexts=[];
  let current,offset,indices,buffer;
  const gl=new Proxy({
    ARRAY_BUFFER:1,ELEMENT_ARRAY_BUFFER:2,
    getProgramParameter:()=>true,getShaderParameter:()=>true,
    getExtension:()=>null,createBuffer:()=>({}),createTexture:()=>({}),
    texImage2D(...args){uploads.push(args.at(-1).src??'canvas');},
    bindBuffer(key,value){if(key===2)buffer=value;},
    bufferData(key,data){
      if(key===2)buffer.indices=data;
      else{
        current={vertices:data.slice(),layers:[]};
        batches.push(current);
      }
    },
    vertexAttribPointer(index,size,type,normalize,stride,bytes){offset=bytes/4;},
    drawElements(mode,count){
      indices=buffer.indices;
      assert.equal(count,indices.length);
      const end=offset+4*(Math.max(...indices)+1);
      assert.equal(offset,current.layers.at(-1)?.end??0);
      assert.ok(end<=current.vertices.length);
      assert.deepEqual([...current.vertices.slice(offset+2,offset+4)],[0,0]);
      assert.deepEqual([...current.vertices.slice(end-2,end)],[1,1]);
      current.layers.push({offset,end,count});
    }
  },{get:(o,k)=>o[k]??noop});
  return {width,height,batches,uploads,contexts,addEventListener:noop,getContext(key,options){
    if(key!=='webgl2')return null;
    if(options)contexts.push(options);
    return gl;
  }};
}

function environment(t){
  const saved={document:globalThis.document,Image:globalThis.Image,Path2D:globalThis.Path2D};
  t.after(()=>{
    for(const [key,value] of Object.entries(saved)){
      if(value===undefined)delete globalThis[key];
      else globalThis[key]=value;
    }
  });
  globalThis.document={createElement:paintCanvas};
  const decoded=[];
  globalThis.Image=class {width=320;height=512;async decode(){decoded.push(this.src);}};
  globalThis.Path2D=class {};
  return decoded;
}

test('Alpha layers need no depth or multisample buffers and all current gestures are preloaded',async t=>{
  const decoded=environment(t);
  const studio=surface(2140,1204),mirror=surface(1024,960);
  const model=await createModel(studio,'maltese'),rig=new Rig();
  await model.select('maltese');
  const draw=()=>model.render(rig,{broadcast:true},mirror,{x:0,y:0,scale:.45});
  rig.step(rest,1/32,0,{avatar:1});
  draw();
  const unused=['parts/hands/palm.png','parts/hands/sleeve.png'];
  assert.ok(unused.every(src=>!decoded.includes(src)));
  for(const target of [studio,mirror]){
    assert.deepEqual(target.contexts,[{alpha:true,premultipliedAlpha:true,depth:false,stencil:false,antialias:false}]);
    assert.ok(unused.every(src=>!target.uploads.includes(src)));
    assert.ok(target.uploads.includes('parts/maltese/pad.png'));
    assert.ok(target.uploads.includes('parts/hands/peace.png'));
    target.uploads.length=0;
  }
  rig.arms[0].style='peace';
  rig.arms[0].transition=1;
  draw();
  assert.deepEqual(studio.uploads,[]);
  assert.deepEqual(mirror.uploads,[]);
  await model.select('lunaria');
  rig.step(rest,1/32,1/32,{avatar:0});
  draw();
  for(const src of unused){
    assert.ok(decoded.includes(src));
    for(const target of [studio,mirror])assert.equal(target.uploads.filter(v=>v===src).length,1);
  }
  model.dispose();
});

test('Studio, transparent output and shared canvas use one projection per frame and one upload each',async t=>{
  environment(t);
  const studio=surface(1920,1080),mirror=surface(480,640),share=surface(1280,720);
  const model=await createModel(studio,'maltese'),rig=new Rig();
  await model.select('maltese');
  const settings={avatar:1,placeSize:1,faceWidth:.95,bodyWidth:1.03};
  const original=rig.fringePoint.bind(rig);
  let solves=0;
  rig.fringePoint=(...args)=>{solves++;return original(...args);};
  for(let i=0;i<3;i++){
    rig.step({...rest,yaw:.8*i-1,jaw:.4*i},1/32,i/32,settings);
    solves=0;
    model.render(rig,{broadcast:true},mirror,{x:0,y:0,scale:.45});
    model.renderShared(rig,share,true);
    assert.equal(solves,29*33);
    for(const target of [studio,mirror,share]){
      assert.equal(target.batches.length,i+1);
      const batch=target.batches[i];
      assert.ok(batch.layers.length>=10);
      assert.equal(batch.layers.at(-1).end,batch.vertices.length);
      assert.deepEqual(batch,studio.batches[i]);
      if(i>0)assert.notDeepEqual(batch.vertices,target.batches[i-1].vertices);
    }
  }
  model.dispose();
});

test('Pingttuk paints a single moving portrait for preview, mirror and broadcast across model changes',async t=>{
  const decoded=environment(t);
  const studio=surface(1920,1080),mirror=surface(880,1040),share=surface(1280,720);
  const model=await createModel(studio,'pingttuk'),rig=new Rig();
  await model.select('pingttuk');
  assert.equal(decoded.filter(src=>src.startsWith('parts/pingttuk/')).length,12);
  assert.ok(decoded.every(src=>/^parts\/(pingttuk|hands)\//.test(src)));
  for(const [i,id] of ['pingttuk','pingttuk','maltese','lunaria','pingttuk'].entries()){
    if(i>1)await model.select(id);
    rig.step({...rest,yaw:Math.sin(i),jaw:.4*i%1,closedL:i===1?1:0},1/32,i/32,
      {avatar:id==='pingttuk'?2:id==='maltese'?1:0});
    model.render(rig,{broadcast:true},mirror,{x:0,y:0,scale:.45});
    model.renderShared(rig,share,true);
    const current=studio.batches[i];
    assert.ok(current.vertices.every(Number.isFinite));
    assert.deepEqual(mirror.batches[i],current);
    assert.deepEqual(share.batches[i],current);
    if(i===1)assert.notDeepEqual(current.vertices,studio.batches[0].vertices);
  }
  assert.equal(decoded.filter(src=>src==='parts/pingttuk/braid.png').length,1);
  model.dispose();
});

test('A small background portrait keeps the full shared mesh through missed deadlines',async t=>{
  environment(t);
  const studio=surface(1920,1080),mirror=surface(480,640),share=surface(1920,1080);
  const model=await createModel(studio,'maltese'),rig=new Rig();
  await model.select('maltese');
  rig.step({...rest,pitch:.7,yaw:-.9},1/32,0,{avatar:1,placeSize:1});
  const viewport={x:0,y:0,scale:.24};
  model.render(rig,null,mirror,viewport);
  for(let i=0;i<40;i++)assert.equal(model.budget.update(3/32),false);
  assert.equal(model.budget.scale,1);
  rig.settings.eco=1; // The sender may still have the previous studio open.
  const original=rig.fringePoint.bind(rig);
  let solves=0;
  rig.fringePoint=(...args)=>{solves++;return original(...args);};
  model.render(rig,null,mirror,viewport);
  model.renderShared(rig,share,false);
  const [full,after]=mirror.batches;
  assert.equal(studio.batches.length,0);
  assert.equal(solves,29*33);
  assert.deepEqual(after,full);
  assert.deepEqual(share.batches[0],full);
  model.dispose();
});

test('Shared hair solves match a direct projection even when shadow sampling changes',()=>{
  const rig=new Rig(),scratch=new Float64Array(29*33*4);
  for(let i=0;i<8;i++){
    rig.step({...rest,yaw:Math.sin(i),pitch:Math.cos(i)},1/32,i/32,{avatar:1});
    function points(cache){
      const result=[];
      drawMaltese((key,cols,rows,project)=>{
        if(key!=='fringe'&&key!=='fringeShadow')return;
        if(i%2&&key==='fringeShadow')cols=12;
        for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++)result.push(project(x/cols,y/rows));
      },rig,rig.head.bind(rig),true,null,null,cache);
      return result;
    }
    assert.deepEqual(points(scratch),points());
  }
});
