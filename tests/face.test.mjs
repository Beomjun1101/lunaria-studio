import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFace} from '../studio/face.js';
import {rest} from '../studio/physics.js';

// Inspect the draw calls without a GPU, live camera, or private assets.
function capture() {
  const draws=[], stack=[];
  const context={
    globalAlpha:1,
    save(){stack.push(this.globalAlpha);},
    restore(){this.globalAlpha=stack.pop();},
    drawImage(name,x,y,w,h){
      if(typeof name==='string')draws.push({name,x,y,w,h,alpha:this.globalAlpha});
    },
    createRadialGradient(){return {addColorStop(){}};},
    createLinearGradient(){return {addColorStop(){}};},
    getImageData(){return {data:new Uint8ClampedArray(4)};}
  };
  const ctx=new Proxy(context,{get:(obj,k)=>obj[k]??(()=>{})});
  const parts=new Proxy({},{get:(_,key)=>key});
  const previous=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>ctx})};
  try {
    const face=makeFace(parts);
    return (pose,software=false)=>{
      draws.length=0;
      face.paint({...rest,...pose},software);
      assert.equal(stack.length,0);
      return draws;
    };
  }finally{
    if(previous)globalThis.document=previous;
    else delete globalThis.document;
  }
}

test('A wink fades the iris continuously and keeps the other eye open',()=>{
  const paint=capture();
  let prior=1;
  for(let i=0;i<=200;i++){
    const draws=paint({closedL:i/200});
    const visible=draws.find(d=>d.name==='irisL')?.alpha??0;
    assert.equal(draws.find(d=>d.name==='irisR').alpha,1);
    assert.ok(visible<=prior && prior-visible<.025);
    assert.ok(!draws.some(d=>d.name==='blink'),'The eyelids must use one contour throughout a blink');
    prior=visible;
  }
  assert.equal(prior,0);
});

test('A small and a wide laugh both keep smiling lips and fully hide the irises',()=>{
  const paint=capture();
  for(const software of [true,false]){
    for(const gazeX of [-1,0,1]){
      for(const jaw of [.22,.36,.72]){
        const closed=paint({joy:1,smile:1,closedL:1,closedR:1,jaw,gazeX},software);
        assert.ok(!closed.some(d=>d.name.startsWith('iris')));
        const alpha=closed.filter(d=>d.name==='smile').reduce((sum,d)=>sum+d.alpha,0);
        assert.ok(Math.abs(alpha-1)<1e-9);
      }
      const open=paint({smile:.72,gazeX},software);
      assert.equal(open.filter(d=>d.name.startsWith('iris')&&d.alpha===1).length,2);
    }
  }
});

test('Viseme transitions align lip openings without a brightness pulse',()=>{
  const paint=capture();
  const aperture={parted:.29,'ah-medium':.41,ah:.65,smile:.55,'o-medium':.46,o:.55};
  for(let i=0;i<=200;i++){
    const jaw=i/200;
    const mouth=paint({jaw,round:.35,smile:.65}).filter(d=>!/iris|blink/.test(d.name));
    assert.ok(Math.abs(mouth.reduce((sum,d)=>sum+d.alpha,0)-1)<1e-10);
    const heights=mouth.filter(d=>aperture[d.name]).map(d=>d.h*aperture[d.name]);
    for(const height of heights)assert.ok(Math.abs(height-heights[0])<1e-9);
    for(const d of mouth)assert.ok(d.w>0 && d.h>0 && d.x===-d.w/2);
  }
});
