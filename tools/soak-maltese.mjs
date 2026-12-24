// One hour of rig time. No camera, microphone, game or encoder required.
import assert from 'node:assert/strict';
import {Rig,ExpressionMixer,rest} from '../studio/physics.js';
import {FPS,PoseStream,interval} from '../studio/clock.js';
import {gestureDemo} from '../tests/gesture-fixtures.mjs';

const rig=new Rig(),stream=new PoseStream(),mix=new ExpressionMixer();
const settings={avatar:1,turn:100,hands:true,sway:97,placeSize:.86,placeX:.92,placeY:1};
const styles=['flower','pat','cross','both','palm','peace','fist','point','thumb',''];
let stalled=0,depth=0;
const frames=3600*FPS,minute=60*FPS;
for(let i=0;i<frames;i++){
  const time=i/FPS,stamp=i*interval;
  const phase=i%minute,blink=Number(i%128===7||i%128===8);
  const goal=mix.sample({...rest,yaw:Math.sin(time*2.8),roll:Math.cos(time*2.46),
    pitch:Math.sin(time*1.33),closedL:blink,closedR:blink,jaw:.36+.36*Math.sin(time*4)},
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
  const points=[rig.chin,...rig.arms.flatMap(a=>[a.elbow,a.wrist,...a.landmarks()])];
  for(const p of points)assert.ok(Number.isFinite(p.x+p.y));
  assert.ok(Object.values(rig.pose).every(Number.isFinite));
  if(phase===minute-1){
    assert.ok(rig.pose.jaw<.001);
    assert.ok(rig.arms.every(a=>a.raise<.01));
  }
}
assert.ok(depth<=6);
console.log({frames,stalled,seconds:3600,depth,ok:true});
