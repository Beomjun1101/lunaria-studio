import test from 'node:test';
import assert from 'node:assert/strict';
import {FrameClock,PoseStream,interval} from '../studio/clock.js';
import {ExpressionMixer,Rig,rest} from '../studio/physics.js';

const packet=(stamp,goal)=>({stamp,time:stamp/1000,goal,settings:{},hands:[]});

test('OBS renders each brief blink, wink, held closure and Z tap once at uneven rates',()=>{
  for(const avatar of [0,1])for(const fps of [32,30,24,16,12])for(const jitter of [false,true]){
    const stream=new PoseStream(),clock=new FrameClock(),rig=new Rig(),mixer=new ExpressionMixer();
    const events={closedL:[],closedR:[]};
    const arrival=i=>i*interval+(jitter?[0,13,3,19,5,2][i%6]:0);
    let n=0;
    for(let i=0;i<fps*7;i++){
      const now=i*1000/fps+(jitter?[0,4,9,-5,-1][i%5]:0);
      while(arrival(n)<=now){
        const both=n===35||n>=95&&n<127?1:0;
        const goal=mixer.sample({...rest,closedL:n===65?1:both,closedR:both},
          'happy',1/32,n===160?'laugh':'');
        stream.push(packet(n*interval,goal),arrival(n));
        n++;
      }
      if(!clock.due(now))continue;
      const frame=stream.sample(clock.stamp);
      const before={...rig.pose};
      rig.step(frame.goal,clock.seconds,frame.time,{avatar});
      for(const key of Object.keys(events)){
        if(before[key]<1&&rig.pose[key]===1)events[key].push(Math.floor(now/1000));
        if(now>3300&&now<3900)assert.equal(rig.pose[key],1);
      }
    }
    assert.deepEqual(events,{closedL:[1,2,3,5],closedR:[1,3,5]});
    assert.equal(rig.pose.closedL,0);
    assert.equal(rig.pose.closedR,0);
  }
});

test('OBS keeps a partial aperture continuous and expires pending contacts on stalls and reconnect',()=>{
  const stream=new PoseStream();
  const push=(t,left,arrival=t)=>stream.push(packet(t,{...rest,closedL:left}),arrival);
  push(0,0);
  push(interval,.8);
  assert.equal(stream.sample(1.5*interval+6).goal.closedL,.4);
  push(2*interval,1);
  push(3*interval,0);
  assert.equal(stream.sample(8*interval).goal.closedL,0);
  push(9*interval,1);
  push(10*interval,0);
  push(0,0,800);
  push(interval,0,800+interval);
  assert.equal(stream.sample(800+11*interval).goal.closedL,0);
  push(12*interval,1,800+12*interval);
  push(13*interval,0,800+13*interval);
  assert.equal(stream.sample(800+15*interval).goal.closedL,1);
  assert.equal(stream.sample(800+16*interval).goal.closedL,0);
});
