// One hour of rig time. No camera, microphone, game or encoder required.
import assert from 'node:assert/strict';
import {Rig,ExpressionMixer,rest} from '../studio/physics.js';
import {FPS,PoseStream,interval} from '../studio/clock.js';
import {gestureDemo} from '../tests/gesture-fixtures.mjs';

import {fitStageArms} from '../studio/render.js';
import {TrackingFilter} from '../studio/camera.js';
import {BlinkGate} from '../studio/physics.js';
import {liveCheck} from '../studio/live-check.js';

const filter=new TrackingFilter(),gate=new BlinkGate();
const ui={liveCheck:{open:true},liveSummary:{},restartCheck:{}};
const check=liveCheck(id=>ui[id]),heaps=[];
let contacts=0,prev=0;
const rig=new Rig(),stream=new PoseStream(),mix=new ExpressionMixer();
const settings={avatar:1,turn:100,hands:true,sway:97,placeSize:.86,placeX:.92,placeY:1};
const styles=['flower','pat','cross','both','palm','peace','fist','point','thumb',''];
let stalled=0,depth=0;
const frames=3600*FPS,minute=60*FPS;
for(let i=0;i<frames;i++){
  const time=i/FPS,stamp=i*interval;
  const phase=i%minute,blink=Number(i%128===7||i%128===8);
  if(i%2===0){
    filter.push({...rest,eyeMeasured:true,closedL:blink,closedR:blink},stamp);
  }
  const eyes=gate.sample(filter.read(stamp),stamp,true,filter.faceReceived);
  if(eyes.closedL===1&&prev<1)contacts++;
  prev=eyes.closedL;
  check.sample(stamp,filter.faceReceived,null,null,true,{camera:true,faceRate:16,processingMs:32,
    sent:phase<=minute-220?32:0,obs:{fps:32,age:phase<=minute-220?15:Infinity}});
  const goal=mix.sample({...rest,yaw:Math.sin(time*2.8),roll:Math.cos(time*2.46),
    pitch:Math.sin(time*1.33),closedL:eyes.closedL,closedR:eyes.closedR,jaw:.36+.36*Math.sin(time*4)},
    'happy',1/FPS,i%181<34?'laugh':'');
  // Pause the stream for almost seven seconds once per minute.
  if(phase<=minute-220){
    const hands=gestureDemo(styles[Math.floor(time/3)%styles.length],time);
    stream.push({time,stamp,settings,goal,hands},stamp);
  }else stalled++;
  const f=stream.sample(stamp);
  assert.ok(f);
  rig.step(f.goal,1/FPS,f.time,f.settings,f.hands);
  depth=Math.max(depth,stream.queue.length);
  const placed=fitStageArms(rig.arms,settings,1920,1080);
  const points=[rig.chin,...placed.flatMap(a=>[a.elbow,a.wrist,...a.landmarks()])];
  for(const p of points)assert.ok(Number.isFinite(p.x+p.y));
  assert.ok(Object.values(rig.pose).every(Number.isFinite));
  if(phase===minute-1){
    if(globalThis.gc){
      globalThis.gc();
      heaps.push(process.memoryUsage().heapUsed);
    }
    assert.ok(ui.liveSummary.textContent.length<500);
    assert.ok(rig.pose.jaw<.001);
    assert.ok(rig.arms.every(a=>a.raise<.01));
  }
}
assert.ok(depth<=6);
assert.equal(contacts,frames/128);
const heapDeltaMiB=heaps.length?+((heaps.at(-1)-heaps[9])/1048576).toFixed(2):null;
console.log({frames,contacts,stalled,seconds:3600,depth,heapDeltaMiB,ok:true});
