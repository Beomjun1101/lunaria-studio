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
    createLinearGradient(){return {addColorStop(){}};},
    getImageData(){return {data:new Uint8ClampedArray(4)};}
  };
  const ctx=new Proxy(context,{get:(obj,k)=>obj[k]??(()=>{})});
  const parts=new Proxy({},{get:(_,key)=>key});
  const previous=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>ctx})};
  try {
    const face=makeFace(parts);
    return pose=>{
      draws.length=0;
      face.paint({...rest,...pose});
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
    assert.ok(Math.abs(visible+draws.find(d=>d.name==='blink').alpha-1)<1e-10);
    prior=visible;
  }
  assert.equal(prior,0);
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
