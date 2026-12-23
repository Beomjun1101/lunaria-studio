import test from 'node:test';
import assert from 'node:assert/strict';
import {createCamera,displayYaw,TrackingFilter} from '../studio/camera.js';
import {interval} from '../studio/clock.js';
import {rest} from '../studio/physics.js';

function sample(turn,pitch=0){
  return {...rest,pitch,faceWidth:.31,
    yaw:.043+Math.atan2(Math.sin(turn),Math.cos(pitch)*Math.cos(turn)),
    roll:Math.atan2(-Math.sin(pitch)*Math.sin(turn),Math.cos(turn))};
}

test('Small turns are more readable without a dead zone, early clipping or a change of direction',()=>{
  let last=displayYaw(-1);
  for(let i=-999;i<=1000;i++){
    const x=i/1000,y=displayYaw(x);
    assert.ok(y>last&&y-last<.002);
    assert.ok(Math.abs(y+displayYaw(-x))<1e-12);
    last=y;
  }
  for(const anchor of [-1,-.92,0,.92,1])assert.equal(displayYaw(anchor),anchor);
  for(const [degrees,gain] of [[5,1.4],[10,1.3],[15,1.17]]){
    const x=degrees*Math.PI/180*1.95;
    assert.ok(displayYaw(x)>x*gain);
  }
});

test('Both mounts suppress stationary jitter and follow a deliberate turn on its first frame',()=>{
  for(const hz of [8,16,32])for(const pitch of [0,.56])for(const side of [-1,1]){
    const filter=new TrackingFilter(pitch?'lap':'front');
    let t=0;
    function step(angle){
      t+=1000/hz;
      filter.push(sample(angle,pitch),t);
      return displayYaw(filter.read(t).yaw);
    }
    for(let i=0;i<12;i++)step(0);
    for(let i=0;i<36;i++){
      assert.ok(Math.abs(step(i%2?.01:-.01))<.01);
      assert.ok(Math.abs(displayYaw(filter.read(t+990/hz).yaw))<.01);
    }
    for(let i=0;i<12;i++)step(0);
    const turn=side*Math.PI/18;
    assert.ok(side*step(turn)>.4);
    assert.ok(side*displayYaw(filter.read(t+990/hz).yaw)<.5);
    for(let i=0;i<10;i++)step(turn);
    assert.ok(Math.abs(step(turn)-side*.451)<.003);
    assert.ok(Math.abs(filter.read(t).roll)<.001);
  }
});

test('Guided turns retain independent endpoints and a stable center at high sensitivity',()=>{
  for(const pitch of [0,-.55])for(const hz of [8,32]){
    const filter=new TrackingFilter(pitch?'lap':'front');
    filter.beginGuide();
    let t=0;
    function hold(turn,extra={}){
      for(let i=0;i<Math.ceil(.8*hz);i++)filter.push({...sample(turn,pitch),...extra},t+=1000/hz);
      return displayYaw(filter.read(t).yaw);
    }
    hold(0);hold(-.30);hold(.62);hold(0);hold(0,{jaw:.62});hold(0,{smile:.57});
    assert.equal(filter.guide.step,'done');
    assert.ok(Math.abs(hold(-.30)+.92)<.006);
    assert.ok(Math.abs(hold(.62)-.92)<.006);
    assert.ok(Math.abs(hold(-.15)+hold(.31))<.006);
    hold(0);
    for(let i=0;i<24;i++){
      filter.push(sample(i%2?.01:-.01,pitch),t+=1000/hz);
      assert.ok(Math.abs(displayYaw(filter.read(t+990/hz).yaw))<.012);
    }
  }
});

test('Camera applies the curve once and leaves live hand contacts and source nodes untouched',async t=>{
  let now=0,worker;
  const track={stop(){},addEventListener(){}};
  class Worker {
    constructor(){worker=this;}
    postMessage(){}
    terminate(){}
  }
  const globals={Worker,performance:{now:()=>now},createImageBitmap:async()=>({close(){}}),
    window:{OffscreenCanvas:true,createImageBitmap:true,Worker},
    navigator:{mediaDevices:{async getUserMedia(){
      return {getVideoTracks:()=>[track],getTracks:()=>[track]};
    }}}};
  for(const [name,value] of Object.entries(globals)){
    const before=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>before?Object.defineProperty(globalThis,name,before):delete globalThis[name]);
  }
  const video={readyState:3,async play(){},requestVideoFrameCallback(fn){this.next=fn;return 1;}};
  const camera=createCamera(video,()=>{});
  await camera.start();
  worker.onmessage({data:{type:'ready'}});
  const hands=[{x:-.15,y:.68,angle:-1},null],nodes={face:{x:.42,y:.38,width:.31}};
  for(let i=0;i<30;i++){
    now+=interval;
    video.next(now,{mediaTime:now/1000});
    await Promise.resolve();
    const pose={...sample(i>=8?.18:0),hands,nodes};
    worker.onmessage({data:{type:'pose',time:now,pose}});
  }
  const result=camera.read(now);
  assert.ok(Math.abs(result.yaw-displayYaw(.18*1.95))<.001);
  assert.deepEqual(result.hands,hands);
  assert.equal(camera.nodes(now),nodes);
  assert.equal(camera.read(now).yaw,result.yaw);
  camera.stop();
});
