import test from 'node:test';
import assert from 'node:assert/strict';
import {HandTracker} from '../studio/hand-tracker.js';
import {Detector} from '../studio/detector.js';

const rates=[8,10,12,15,20,32];
const hand=(side,x)=>({x,y:.5,angle:0,side,confidence:.99});

test('One fast wave cannot activate the idle arm on a single incorrect label without pose',()=>{
  for(const hz of rates)for(const side of [-1,1]){
    const tracker=new HandTracker(),index=side>0?1:0;
    for(let n=0;n<hz*2;n++){
      const palm=hand(n%6===2?-side:side,-side*1.6*Math.sin(n*7/hz-.8));
      const pair=tracker.match([palm],n*1000/hz);
      assert.equal(pair[index],palm);
      assert.equal(pair[1-index],null);
    }
  }
});

test('A different hand taking over after a gap is still recognized without pose',()=>{
  for(const side of [-1,1]){
    const tracker=new HandTracker(),next=hand(-side,-side*.62);
    tracker.match([hand(side,side*.62)],0);
    tracker.match([],40);
    for(let i=2;i<=5;i++)tracker.match([next],40*i);
    assert.equal(tracker.match([next],240)[side>0?0:1],next);
  }
});

test('Repeated crossing and reversal preserve identity with delayed pose and missing palms',()=>{
  for(const hz of rates)for(const speed of [6,7])for(const lag of [-1,0,1]){
    const tracker=new HandTracker();
    const at=(side,n)=>({...hand(side,side*1.3*Math.cos(n*speed/hz)),
      y:.5+(speed===6?side*.047:0),angle:speed===6?side*.22:0});
    for(let n=0;n<2*hz;n++){
      const pair=[at(-1,n),at(1,n)];
      const hints=lag<0?[]:[at(-1,n-lag),at(1,n-lag)];
      if(speed===6 && n>1 && n%9<2)pair.pop();
      const match=tracker.match(n%2?[...pair].reverse():pair,n*1000/hz,hints);
      assert.equal(match[0],pair[0]);
      assert.equal(match[1],pair[1]??null);
    }
  }
});

const point=(x,y)=>({x,y,z:0});
function skeleton(){
  const body=Array(33);
  body[11]=point(.68,.46);
  body[12]=point(.32,.46);
  body[13]=point(.68,.70);
  body[15]=point(.69,.56);
  return body;
}
const palm=x=>Array.from({length:21},(_,i)=>point(x,.56-i*.006));
const frame=(detector,t,landmarks=[],labels=[])=>detector.infer({width:1280,height:720},t,{
  hands:{landmarks,handedness:landmarks.map((_,i)=>[{categoryName:labels[i]??'Left',score:.99}])}
});

test('A missing palm cannot rewind to an older body pose, and a fresh wrist restores it',()=>{
  const detector=new Detector(),body=skeleton();
  detector.feedBody(body,0);
  frame(detector,0,[palm(.69)]);
  const crossed=frame(detector,50,[palm(.46)]);
  assert.ok(crossed.hands[0].x>0);
  assert.deepEqual(frame(detector,90).hands,[null,null]);
  body[15]=point(.45,.56);
  detector.feedBody(body,100);
  const next=frame(detector,110);
  assert.ok(next.hands[0].poseOnly && next.hands[0].x>0);
  assert.deepEqual(next.hands[0].extended,crossed.hands[0].extended);
  assert.equal(next.nodes.hands[0],null);
});

test('Collapsed and copied pose limbs cannot raise an extra hand, touching wrists still work',()=>{
  const detect=body=>{
    const detector=new Detector();
    detector.feedBody(body,0);
    return frame(detector,0);
  };
  const body=skeleton();
  body[15]=body[13];
  assert.deepEqual(detect(body).hands,[null,null]);
  body[15]=point(.69,.56);
  body[14]=point(.679,.701);
  body[16]=point(.691,.562);
  const duplicate=detect(body);
  assert.ok(duplicate.hands[0].poseOnly);
  assert.equal(duplicate.hands[1],null);
  assert.ok(duplicate.nodes.arms[1].wrist);
  body[14]=point(.32,.70);
  body[16]=body[15]=point(.50,.50);
  assert.ok(detect(body).hands.every(h=>h?.poseOnly));
});

test('Repeated landmarks do not create a second palm, distinct fingers may share a wrist',()=>{
  const duplicate=frame(new Detector(),0,[palm(.69),palm(.691)]);
  assert.equal(duplicate.hands.filter(Boolean).length,1);
  assert.equal(duplicate.nodes.hands.filter(Boolean).length,1);
  const a=palm(.5),b=palm(.5);
  for(let i=1;i<b.length;i++)b[i].x+=.006*i;
  const together=frame(new Detector(),0,[a,b],['Left','Right']);
  assert.ok(together.hands.every(Boolean));
  assert.ok(together.nodes.hands.every(points=>points?.length===21));
});
