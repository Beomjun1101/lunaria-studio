import test from 'node:test';
import assert from 'node:assert/strict';
import {Eyelids} from '../studio/eyelids.js';
import {TrackingFilter} from '../studio/camera.js';
import {rest,BlinkGate,ExpressionMixer,Rig} from '../studio/physics.js';

// Camera-space lid gaps relative to each eye's own neutral aperture.
function frame(l,r,aspect,yaw){
  const points=[];
  for(const [center,gap,a,b,upper,lower] of [
    [.56,.30*l,362,263,[385,386,387],[380,374,373]],
    [.44,.26*r,33,133,[160,159,158],[144,145,153]]
  ]){
    const at=(x,y)=>({x:center+.06*Math.cos(yaw)*x,y:.4+.06*aspect*y,z:.06*Math.sin(yaw)*x});
    points[a]=at(-.5,0);
    points[b]=at(.5,0);
    for(let i=0;i<3;i++){
      points[upper[i]]=at((i-1)*.16,-gap/2);
      points[lower[i]]=at((i-1)*.16,gap/2);
    }
  }
  return points;
}

test('A wink with strong cheek cross-talk protects the open side from the first capture',()=>{
  for(const side of ['closedL','closedR'])for(const hz of [8,16,32]){
    const other=side==='closedL'?'closedR':'closedL';
    const lids=new Eyelids(),filter=new TrackingFilter();
    let time=0;
    function push(a,b,u,v){
      const gap={[side]:a,[other]:b};
      const measured=lids.measure(frame(gap.closedL,gap.closedR,16/9,.22),16/9,
        {[side]:u,[other]:v,yaw:.22},time);
      filter.push({...rest,...measured,eyeMeasured:true},time);
      const live=filter.read(time);
      time+=1000/hz;
      return live;
    }
    push(1,1,.02,.02);
    for(const [a,b,u,v] of [[.11,.60,.85,.64],[.29,.57,.73,.60],[.28,.55,.82,.56]]){
      const p=push(a,b,u,v);
      assert.equal(p[side],1);
      assert.ok(p[other]<.23,`${side} at ${hz} Hz closed the open lid to ${p[other]}`);
    }
    const both=push(.14,.15,.87,.85);
    assert.equal(both.closedL,1);
    assert.equal(both.closedR,1);
  }
});

test('A weaker asymmetric wink needs corroboration, then reaches contact even with no saved fit',()=>{
  for(const hz of [6,16,32])for(const left of [true,false]){
    const lids=new Eyelids(),filter=new TrackingFilter();
    const side=left?'closedL':'closedR',other=left?'closedR':'closedL';
    let now=0;
    function push(a,b,u,v,covered){
      const gap={[side]:a,[other]:b};
      const measured=lids.measure(frame(gap.closedL,gap.closedR,4/3,-.3),4/3,
        {[side]:u,[other]:v,yaw:-.3},now,covered);
      filter.push({...rest,...measured,eyeMeasured:true,eyeCovered:!!covered},now);
      const live=filter.read(now);
      now+=1000/hz;
      return live;
    }
    push(1,1,.10,.10);
    for(const args of [[.44,.70,.49,.32],[.50,.86,.55,.28]]){
      assert.ok(push(...args)[side]<.9);
      for(let i=0;i<8;i++){
        const p=push(...args);
        if(i>=1){assert.equal(p[side],1);assert.ok(p[other]<.16);}
      }
      for(let i=0;i<5;i++)push(1,1,.1,.1);
      assert.ok(push(...args)[side]<.9);
      push(...args,[true,false]);
      assert.ok(push(...args)[side]<.9);
      for(let i=0;i<5;i++)push(1,1,.1,.1);
    }
    const partial=push(.60,.61,.27,.26);
    assert.ok(Math.abs(partial.closedL-partial.closedR)<.04&&partial[side]<.7);
  }
});

test('A slow laptop camera keeps the wink between actual samples and releases on reopening',()=>{
  for(const side of ['closedL','closedR'])for(const step of [160,200,225]){
    const other=side==='closedL'?'closedR':'closedL';
    const filter=new TrackingFilter('lap'),delay=212;
    const open={...rest,eyeMeasured:true};
    const wink={...open,[side]:.92,[other]:.08};
    filter.push(open,0,delay);
    for(let n=1;n<=5;n++){
      const arrival=n*step+delay;
      filter.push(n===3?{...wink,[side]:.48}:wink,n*step,arrival);
      for(let t=arrival;t<arrival+step;t+=1000/32){
        const p=filter.read(t);
        assert.ok(p[side]>.98,`${side} at ${step} ms, frame ${n} faded to ${p[side]}`);
        assert.ok(p[other]<.13);
      }
    }
    filter.push(open,6*step,6*step+delay);
    assert.ok(filter.read(6*step+delay+40)[side]<.35);
    filter.push(wink,7*step,7*step+delay);
    assert.ok(filter.read(7*step+delay+425)[side]<.01);
  }
});

test('A cheeky smile cannot squeeze the other eye shut during a webcam wink',()=>{
  for(const side of ['closedL','closedR']){
    const other=side==='closedL'?'closedR':'closedL';
    const gate=new BlinkGate(),mixer=new ExpressionMixer(),rig=new Rig();
    for(let i=0;i<32;i++){
      const p=gate.sample({...rest,[side]:1,[other]:.13,jaw:.55,smile:1},i*31.25);
      const live=mixer.sample(mixer.react(p,1/32),'happy',1/32);
      rig.step(live,1/32,i/32,{avatar:1});
      assert.ok(rig.pose[other]<.17);
      if(i>=5)assert.equal(rig.pose[side],1);
    }
  }
});

test('Brief asymmetric noise during a held wink does not reopen the eye or count as a new wink',()=>{
  for(const side of ['closedL','closedR'])for(const hz of [8,16,32]){
    const other=side==='closedL'?'closedR':'closedL';
    const filter=new TrackingFilter();
    let time=0;
    const sample=(closed,open)=>{
      filter.push({...rest,eyeMeasured:true,[side]:closed,[other]:open},time);
      const live=filter.read(time);
      time+=1000/hz;
      return live;
    };
    sample(0,0);
    for(let i=0;i<8;i++)assert.ok(sample(.47,.18)[side]<.5);
    for(let i=0;i<12;i++){
      const live=sample(i%3===2?.47:.95,.18);
      assert.equal(live[side],1);
      assert.ok(live[other]<.22);
    }
    for(let i=0;i<hz;i++)sample(.47,.18);
    assert.ok(sample(.47,.18)[side]<.50);
    for(let i=0;i<4;i++)sample(.01,.02);
    assert.ok(sample(.01,.02)[side]<.05);
  }
});

function startWinkFit(hz,open,shut){
  const filter=new TrackingFilter();
  filter.beginGuide(undefined,true);
  let now=0;
  const push=(change={})=>{
    filter.push({...rest,eyeMeasured:true,...open,...change},now);
    const pose=filter.read(now);
    now+=1000/hz;
    return pose;
  };
  const hold=change=>{
    let p;
    for(let i=0;i<Math.ceil(.75*hz)+2;i++)p=push(change);
    return p;
  };
  hold({});hold({yaw:-.4});hold({yaw:.4});hold(shut);
  assert.equal(filter.guide.step,'winkL');
  return {filter,push,hold};
}

test('Each accepted Maltese wink reaches full closure on replay in its own calibrated range',()=>{
  for(const hz of [8,16,32]){
    const {filter,hold}=startWinkFit(hz,{closedL:.05,closedR:.12},{closedL:.92,closedR:.68});
    const l={closedL:.58,closedR:.27},r={closedL:.21,closedR:.45};
    hold(l);
    assert.equal(filter.guide.step,'winkR');
    hold(r);
    assert.equal(filter.guide.step,'closed');
    hold({});hold({puff:.9});hold({jaw:.5});hold({smile:.7});
    assert.equal(filter.guide.step,'done');
    for(const [side,other,p] of [['closedL','closedR',l],['closedR','closedL',r]]){
      hold({});
      const wink=hold(p);
      assert.equal(wink[side],1);
      assert.ok(wink[other]<.10);
      const neutral=hold({});
      assert.ok(neutral.closedL<.01&&neutral.closedR<.01);
      const both=hold({closedL:.92,closedR:.68});
      assert.equal(both[side],1);
      assert.equal(both[other],1);
    }
  }
});

test('A brief near miss pauses wink progress but a wrong side or both closed clears it',()=>{
  for(const hz of [8,16,32]){
    const {filter,push,hold}=startWinkFit(hz,{}, {closedL:.98,closedR:.98});
    const good={closedL:.60,closedR:.18},weak={closedL:.41,closedR:.20};
    for(const invalid of [{closedR:.97},{closedL:.95,closedR:.90},{eyeCovered:true},{}]){
      push(good);push(good);
      const prior=filter.guide.progress;
      assert.ok(prior>0);
      push(weak);
      assert.equal(filter.guide.progress,prior);
      push(invalid);
      assert.equal(filter.guide.progress,0);
    }
    hold(weak);
    assert.equal(filter.guide.progress,0);
    for(let i=0;i<2*hz&&filter.guide.step==='winkL';i++)push(i%4===3?weak:good);
    assert.equal(filter.guide.step,'winkR');
  }
});

test('A cheek lift on the open side of a wink never latches a bilateral blink',()=>{
  for(const side of ['closedL','closedR'])for(const aspect of [16/9,9/16])for(const yaw of [0,-.6,.6]){
    const other=side==='closedL'?'closedR':'closedL';
    const tracker=new Eyelids(),filter=new TrackingFilter();
    let time=0;
    function sample(gap,open,score,cross){
      const gaps={[side]:gap,[other]:open};
      const eyes=tracker.measure(frame(gaps.closedL,gaps.closedR,aspect,yaw),aspect,
        {[side]:score,[other]:cross,yaw},time);
      filter.push({...rest,...eyes,eyeMeasured:true},time);
      const live=filter.read(time);
      time+=32;
      return live;
    }
    sample(1,1,.02,.03);
    for(const args of [[.8,.87,.94,.67],[.58,.78,.95,.67],[.1,.79,.95,.67],
      [.1,.78,.95,.67],[.1,.77,.82,.66],[.1,.76,.82,.66],[.61,.80,.82,.66],[.85,.91,.91,.61]]){
      const pose=sample(...args);
      assert.ok(pose[other]<.32,'opposite lid at '+args+' closed to '+pose[other]);
      if(args[0]<.65)assert.equal(pose[side],1);
    }
    for(let n=0;n<6;n++)sample(1,1,.02,.03);
    const open=sample(1,1,.02,.03);
    assert.ok(open.closedL<.05&&open.closedR<.05);
    const blink=sample(.87,.88,.73,.69);
    assert.equal(blink.closedL,1);
    assert.equal(blink.closedR,1);
  }
});

test('Moderate sustained winks clear the opposite half-lid at 6–10 Hz without masking a blink',()=>{
  for(const fps of [6,8,10])for(const left of [true,false]){
    const tracker=new Eyelids();
    let now=0;
    const sample=(l,r,closedL,closedR)=>tracker.measure(frame(l,r,16/9,.11),16/9,
      {closedL,closedR,yaw:.11},now+=1000/fps);
    sample(1,1,.17,.10);
    const side=left?'closedL':'closedR',open=left?'closedR':'closedL';
    const wink=()=>left?sample(.1,.59,.61,.33):sample(.74,.1,.31,.50);
    const start=wink();
    assert.equal(start[side],1);
    assert.ok(start[open]<.32);
    let held=start;
    for(let i=0;i<fps;i++)held=wink();
    assert.ok(held[open]<.13&&held[open]<start[open]);
    assert.equal(held[side],1);
    const blink=sample(.15,.17,.75,.72);
    assert.deepEqual(blink,{closedL:1,closedR:1});
    for(let i=0;i<fps;i++)wink();
    const squint=sample(.59,.59,.41,.34);
    assert.ok(squint.closedL>.37&&squint.closedR>.37);
    assert.ok(Math.abs(squint.closedL-squint.closedR)<.04);
    assert.deepEqual(sample(1,1,.17,.10),{closedL:0,closedR:0});
  }
});
