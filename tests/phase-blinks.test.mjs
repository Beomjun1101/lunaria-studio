import test from 'node:test';
import assert from 'node:assert/strict';
import {TrackingFilter} from '../studio/camera.js';
import {BlinkGate,HeadContinuity,ExpressionMixer,Rig,rest} from '../studio/physics.js';
import {interval} from '../studio/clock.js';
import {Eyelids} from '../studio/eyelids.js';
import {Detector} from '../studio/detector.js';

// The real peak may occur anywhere between captures. Keep the same 140ms
// trajectory at every rate and shift the onset, never a preclassified peak.
function replay(hz,phase,input,delay=18){
  const camera=new TrackingFilter('front'),gate=new BlinkGate(),head=new HeadContinuity();
  const mixer=new ExpressionMixer(),rig=new Rig(),step=1000/hz;
  const start=(Math.ceil(570/step)+phase/100)*step;
  let n=0,contacts=0,last=0,before=0,after=0,max=0,peak=0;
  for(let t=0;t<start+1000;t+=interval){
    while(n*step<=t){
      const at=n++*step,delta=at-start;
      const v=Math.max(0,Math.min(1,delta/45,(140-delta)/70));
      peak=Math.max(peak,v);
      const c=.04+.96*v;
      camera.push({...rest,closedL:c,closedR:c,eyeMeasured:true,...input?.(delta,c,n)},at,at+delay);
    }
    const now=t+delay;
    const pose=gate.sample(camera.read(now),now,true,camera.faceReceived);
    const smooth=head.sample(pose,now-camera.faceReceived,now);
    rig.step(mixer.sample(mixer.react(smooth,interval/1000,true,1),'happy',interval/1000),
      interval/1000,now/1000,{avatar:1,eyeCorrection:1});
    const low=Math.min(rig.pose.closedL,rig.pose.closedR),high=Math.max(rig.pose.closedL,rig.pose.closedR);
    if(t<start)before=Math.max(before,high);
    if(t>start+850)after=Math.max(after,high);
    max=Math.max(max,high);
    if(low===1&&last<1)contacts++;
    last=low;
  }
  return {contacts,before,after,max,peak};
}
for(const hz of [8,10,15,20,24,32]){
  test('Maltese blink onset across 100 offsets at '+hz+' Hz',()=>{
    const misses=[],repeats=[];
    for(let i=0;i<100;i++){
      const {contacts,before,after,peak}=replay(hz,i,undefined,[18,85,165,205][i%4]);
      if(!contacts)misses.push([i,+peak.toFixed(3)]);
      if(contacts>1||before>.05||after>.05)repeats.push(i);
    }
    assert.deepEqual(repeats,[]);
    assert.ok(!misses.length,JSON.stringify({hz,misses}));
  });
}
test('A paired dip cannot be confirmed by cover, weak muscle evidence, turning, sustained squint or idle noise',()=>{
  for(const hz of [8,10,15,24,32])for(const variant of ['covered','missing','turn','squint','glance','noise','wink']){
    const {contacts,after}=replay(hz,3,(t,v,n)=>{
      const edge=t>=0&&t<(variant==='squint'?410:130);
      const score=variant==='noise'?.075+.061*Math.sin(n*2):edge?.35:.04;
      return {closedL:score,closedR:variant==='wink'?.04:score,
        yaw:variant==='turn'&&edge?.52:0,eyeCovered:variant==='covered'&&edge,
        eyeMissing:variant==='missing'&&edge,blinkEffort:variant==='glance'?.03:score};
    });
    assert.equal(contacts,0,hz+' '+variant);
    assert.ok(after<.05,hz+' '+variant);
  }
});
test('Fresh measured evidence and the eye correction switch control recovery',()=>{
  for(const active of [true,false]){
    const filter=new TrackingFilter();
    filter.recoverEdges=active;
    for(let i=0;i<9;i++){
      const v=i===7?.32:.04;
      filter.push({...rest,closedL:v,closedR:v,blinkEffort:v,eyeMeasured:true},125*i);
    }
    assert.equal(filter.read(1001).closedL===1,active);
    assert.ok(filter.read(1150).closedL<.05);
  }
});

// Include the actual landmark-to-aperture conversion, including the
// blendshape floor. Reuse the three measured lid pairs on each side.
function landmarks(hz,depth,activation){
  const eyes=new Eyelids();
  return (delta,c,n)=>{
    const v=(c-.04)/.96;
    const pts=[],score=.05+activation*v;
    for(const [x,a,b,up,down] of [[.57,362,263,385,380],[.43,33,133,160,144]]){
      pts[a]={x:x-.03,y:.4};pts[b]={x:x+.03,y:.4};
      const dy=.009*(1-v*depth);
      for(let i=0;i<3;i++){
        pts[up+i]={x:x+.01*(i-1),y:.4-dy};
        pts[down-i]={x:x+.01*(i-1),y:.4+dy};
      }
    }
    const travel=eyes.measure(pts,1,{closedL:score,closedR:score,yaw:0},1000*n/hz);
    return {...travel,blinkEffort:score-.05};
  };
}
test('Both contours and muscle scores reject small variations of resting eyes',()=>{
  for(const hz of [8,10,15,24,32])for(let i=0;i<100;i+=5){
    const {contacts}=replay(hz,i,landmarks(hz,.28,.14));
    assert.equal(contacts,0,'false closure at '+hz+' Hz and phase '+i);
  }
});
test('Bilateral lid landmarks follow a physical blink at ordinary capture rates',()=>{
  for(const hz of [10,15,20,24,32])for(let i=0;i<100;i+=5){
    const {contacts}=replay(hz,i,landmarks(hz,.95,.82));
    assert.equal(contacts,1,'contacts at '+hz+' Hz and phase '+i);
  }
});
test('One catch-up scan on a loaded device cannot starve fingers, wrists or the next body scan',()=>{
  const d=new Detector();
  Object.assign(d,{loaded:true,emptyHands:6,lastPalm:900,lastScan:1000,lidFollow:1000});
  assert.deepEqual(d.scanPlan(1080),{skipPalm:true,bodyInterval:Infinity});
  d.lidFollow=d.lastScan=1080;
  assert.equal(d.scanPlan(1160).skipPalm,false);
  assert.ok(Number.isFinite(d.scanPlan(1160).bodyInterval));
  d.lidFollow=d.lastScan=d.lastPalm=1800;
  d.visibleWrist=()=>true;
  assert.equal(d.scanPlan(1880).skipPalm,false);
  d.visibleWrist=()=>false;
  d.emptyHands=0;
  assert.equal(d.scanPlan(1880).skipPalm,false);
});
