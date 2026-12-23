import test from 'node:test';
import assert from 'node:assert/strict';
import {HandTracker} from '../studio/hand-tracker.js';

const rates=[12,16,20,24,30,32];
const hand=(side,x,y=.5)=>Object.freeze({x,y,angle:.16*side,side,confidence:1});
const wrist=({x,y},confidence=.95)=>({x,y,confidence});

test('Crossed arms override even certain handedness errors on first acquisition',()=>{
  for(const offset of [1.2,.135]){
    const left=hand(1,offset),right=hand(-1,-offset);
    const hints=[wrist(left),wrist(right)];
    const tracker=new HandTracker();
    const match=tracker.match([right,left],0,hints);
    assert.equal(match[0],left);
    assert.equal(match[1],right);
    for(const side of [0,1]){
      const detector=new HandTracker(),sample=match[side];
      const oneWrist=hints.map((w,i)=>side===i?w:null);
      assert.equal(detector.match([sample],0,oneWrist)[side],sample);
    }
  }
});

test('A delayed pose corrects a mislabel but a single pose error does not swap arms',()=>{
  const t=new HandTracker(),p=hand(-1,-.45);
  assert.equal(t.match([p],0)[0],p);
  for(let i=1;i<=3;i++){
    const pair=t.match([p],i*32,[null,wrist(p)]);
    assert.equal(pair[i<3?0:1],p);
  }
  assert.equal(t.match([p],128,[wrist(p),null])[1],p);
  assert.equal(t.match([p],160,[null,wrist(p)])[1],p);
  assert.deepEqual(t.match([],190,[null,wrist(p)]),[null,null]);
  assert.equal(t.match([p],700,[{x:NaN,y:0,confidence:1},wrist(p,.18)])[0],p);
});

test('One fast hand stays on its arm when passing an idle wrist or losing its own nodes',()=>{
  for(const id of [-1,1])for(const hz of rates)for(const lag of [0,1]){
    for(const mode of ['active','idle','swap','both']){
      const tracker=new HandTracker(),index=id===1?1:0;
      const at=n=>({...hand(n%3===1?-id:id,id*(1.85*Math.cos(8*n/hz)-.3),.6+Math.sin(8*n/hz)),angle:Math.sin(n)});
      for(let n=0;n<hz*2;n++){
        const p=at(n),wrists=[null,null];
        if(mode!=='idle')wrists[index]=wrist(at(n-lag),.91-lag*.2);
        if(mode==='swap' && n%6===4)wrists.reverse();
        if(mode==='both'||mode==='idle')wrists[1-index]={x:-id,y:1.9,confidence:.96};
        const match=tracker.match([p],1000*n/hz,wrists);
        assert.equal(match[index],p);
        assert.equal(match[1-index],null);
      }
    }
  }
});

test('Crossings tolerate pose lag, detection reordering, gaps and brief pose reversals',()=>{
  for(const hz of rates)for(const speed of [2,3,4,5,6,7])for(const gap of [0,1,2]){
    for(const lag of [0,1])for(const reverse of [false,true]){
      const tracker=new HandTracker();
      for(let n=0;n<hz;n++){
        const flip=n===hz/2-1;
        const pair=[-1,1].map(id=>({
          ...hand(flip||!n?-id:id,id*speed*(.5-n/hz),.4+id*.05),angle:id*.16,id
        }));
        const wrists=pair.map(h=>({x:h.x+h.id*lag*speed/hz,y:h.y,confidence:.9-.18*lag}));
        if(flip&&reverse)wrists.reverse();
        const missing=n<hz/2-1 && n>=hz/2-1-gap;
        if(missing)pair.pop();
        if(n%2)pair.reverse();
        const match=tracker.match(pair,1000*n/hz,wrists);
        assert.equal(match[0]?.id,-1);
        assert.equal(match[1]?.id,missing?undefined:1);
      }
    }
  }
});
