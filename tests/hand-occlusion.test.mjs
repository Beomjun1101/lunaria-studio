import test from 'node:test';
import assert from 'node:assert/strict';
import {HandTracker} from '../studio/hand-tracker.js';

const rates=[8,10,12,16,20,24,32];
const palm=(side,x,size=.46)=>({side,x,y:.45,size,angle:0,confidence:.98});
const hints=(time,hz,lag,position)=>lag===null?[]:[-1,1].map(side=>({
  x:position(side,time-lag),y:.45,confidence:.91,age:lag*1000/hz
}));

test('A palm stopping over a hidden wrist does not make the idle arm take over',()=>{
  for(const hz of rates)for(const side of [-1,1])for(const lag of [null,0,1,2]){
    for(const [start,end,speed] of [[.52,-.8,6.5],[.4,-.42,9],[.66,-1.1,5]]){
      const tracker=new HandTracker();
      const index=side>0?1:0;
      const position=(id,i)=>side*(id===side?Math.max(end,start-Math.max(0,i-3)*speed/hz):end);
      for(let i=0;i<hz+3;i++){
        const active=palm(side,position(side,i));
        const other=i<3?palm(-side,position(-side,i)):null;
        const pair=tracker.match([active,other],i*1000/hz,hints(i,hz,lag,position));
        assert.equal(pair[index],active);
        assert.equal(pair[1-index],other);
      }
    }
  }
});

test('A missed palm can rejoin on the far side after a quick turn at low sampling rates',()=>{
  for(const hz of rates)for(const speed of [3,7,9])for(const lag of [null,0,1,2]){
    const tracker=new HandTracker();
    const position=(id,n)=>id*.93*Math.cos(n*speed/hz);
    for(let i=0;i<hz*2;i++){
      const n=i+.92;
      const crossing=Math.abs(n/hz-Math.PI/2/speed)<.125;
      const sample=id=>palm(id,position(id,n),.46+id*.04);
      const left=sample(-1),right=i>0&&crossing?null:sample(1);
      const pair=tracker.match(i%2?[right,left]:[left,right],1000*n/hz,hints(n,hz,lag,position));
      assert.equal(pair[0],left);
      assert.equal(pair[1],right);
    }
  }
});

test('Fresh opposing evidence can restore the returning arm after a palm handoff',()=>{
  for(const hz of rates)for(const side of [-1,1]){
    const tracker=new HandTracker();
    const a=palm(side,side*.25),b=palm(-side,-side*.25);
    tracker.match([a,b],0);
    for(let i=1;i<=3;i++)tracker.match([a],i*1000/hz);
    for(let i=4;i<=7;i++){
      const hints=side===1?[b,null]:[null,b];
      const pair=tracker.match([b],i*1000/hz,hints);
      if(i===7)assert.deepEqual(pair,hints);
    }
  }
});
