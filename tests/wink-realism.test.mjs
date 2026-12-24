import test from 'node:test';
import assert from 'node:assert/strict';
import {Eyelids} from '../studio/eyelids.js';
import {TrackingFilter} from '../studio/camera.js';
import {rest} from '../studio/physics.js';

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
