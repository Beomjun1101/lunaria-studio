import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector} from '../studio/detector.js';

const near=(a,b,eps=1e-6)=>assert.ok(Math.abs(a-b)<eps,`${a} vs ${b}`);
const frame=(detector,time,{side=1,x=1.52,y=.88,size=.5,shoulders='both',
  aspect=16/9,face=true,hand=true,edge=false,height=.75}={})=>{
  const xy=(u,v)=>({x:.5-u*.18,y:.29+v*.18*aspect,z:0});
  const points=Array.from({length:478},()=>xy(0,0));
  points[454]=xy(-.5,0);points[234]=xy(.5,0);
  const body=Array(33);
  for(const s of [-1,1]){
    const k=s>0?1:0;
    if(shoulders==='both'||shoulders===s)body[11+k]=xy(s*(edge?2.05:1.46),height);
    body[13+k]=xy(s*1.91,1.54);
    if(side===s)body[15+k]=xy(s*x,y);
  }
  detector.feedBody(body,time);
  const landmarks=Array.from({length:21},(_,i)=>xy(side*x,y-i*size/9));
  return detector.infer({width:aspect*900,height:900},time,{
    face:face?{faceLandmarks:[points]}:{},
    hands:hand?{landmarks:[landmarks],handedness:[[{categoryName:side>0?'Right':'Left',score:1}]]}:{}
  });
};

test('Eye-level remains the default and lap correction leaves source nodes and arm assignment intact',()=>{
  for(const aspect of [16/9,4/3,9/16])for(const side of [-1,1]){
    const k=side>0?1:0,opts={side,aspect,size:1.18,edge:true};
    const front=frame(new Detector(),0,opts);
    const detector=new Detector();
    detector.setMount('front');
    assert.deepEqual(frame(detector,0,opts),front);
    const lap=new Detector();
    lap.setMount('lap');
    const low=frame(lap,0,opts);
    assert.deepEqual(low.nodes.arms,front.nodes.arms);
    assert.deepEqual(low.nodes.hands,front.nodes.hands);
    assert.equal(low.hands[1-k],null);
    const h=low.hands[k];
    assert.ok(h.elbowConfidence>.9);
    assert.ok((h.elbowX-h.shoulderX)*side<0);
    assert.ok(h.elbowY>h.shoulderY);
    assert.ok(h.x*side<front.hands[k].x*side&&h.y>front.hands[k].y);
    assert.deepEqual(h.extended,front.hands[k].extended);
  }
});

test('Foreshortening works from one visible shoulder without inventing a second node or tilt',()=>{
  for(const side of [-1,1]){
    const d=new Detector(),k=side>0?1:0;
    d.setMount('lap');
    const opts={side,shoulders:side,height:.55};
    const h=frame(d,0,opts);
    assert.equal(h.shoulders,null);
    assert.equal(h.nodes.arms[1-k].shoulder,null);
    assert.ok(h.hands[k].y>.88);
    assert.ok(h.hands[k].x*side<1.52);
    assert.ok(h.hands[k].elbowConfidence>.9);
    const covered=frame(d,31.25,{side,shoulders:-side});
    assert.equal(covered.hands[k].elbowConfidence,undefined);
    assert.equal(covered.nodes.arms[k].shoulder,null);
    assert.ok(covered.hands[k].x*side>0);
    const restored=frame(d,62.5,{side,height:.55});
    near(restored.shoulders.height,.55);
    assert.ok(restored.hands[k].elbowConfidence>.9);
  }
});

test('Large nearby palms have a filtered bounded correction, while cheek and chin contacts stay exact',()=>{
  const d=new Detector();
  d.setMount('lap');
  const opts={shoulders:null,x:1.6,y:.91};
  const start=frame(d,0,opts).hands[1];
  const big={...opts,size:1.6};
  const first=frame(d,31.25,big).hands[1];
  let last;
  for(let n=2;n<24;n++)last=frame(d,n*31.25,big).hands[1];
  assert.ok(start.x>first.x&&first.x>last.x&&start.x-last.x<=.33);
  assert.ok(start.y<first.y&&first.y<last.y&&last.y-start.y<=.24);
  for(const [n,[x,y]] of [[.15,.66],[.34,.32],[.46,-.6]].entries()){
    const contact=frame(d,(24+n)*31.25,{x,y,size:1.3}).hands[1];
    near(contact.x,x);near(contact.y,y);
  }
});

test('Mode changes and partial occlusion do not jump or leave a stale low-angle scale',()=>{
  const d=new Detector();
  const opts={size:1.15,height:.54};
  const first=frame(d,0,opts).hands[1];
  d.setMount('lap');
  let prev=first;
  for(let n=1;n<=36;n++){
    d.setMount('lap');
    const sample=frame(d,n*31.25,{...opts,shoulders:n>16?1:'both',face:n<12||n>15});
    const h=sample.hands[1];
    assert.ok(Math.hypot(h.x-prev.x,h.y-prev.y)<.17);
    near(sample.nodes.reference.width,.18);
    prev=h;
  }
  const single=frame(new Detector(),0,{...opts,shoulders:1}).hands[1];
  assert.ok(prev.x<single.x-.2);
  const coarse=frame(d,37*31.25,{...opts,hand:false}).hands[1];
  assert.equal(coarse.poseOnly,true);
  assert.ok(Math.hypot(coarse.x-prev.x,coarse.y-prev.y)<.16);
  d.setMount('front');
  let h;
  for(let n=38;n<88;n++)h=frame(d,n*31.25,{...opts,shoulders:null}).hands[1];
  const clean=frame(new Detector(),0,{...opts,shoulders:null}).hands[1];
  near(h.x,clean.x,.002);near(h.y,clean.y,.002);
});
