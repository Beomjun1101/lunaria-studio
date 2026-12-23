import test from 'node:test';
import assert from 'node:assert/strict';
import {TrackingFilter,normalize} from '../studio/camera.js';
import {validFrame} from '../studio/clock.js';
import {Rig,rest,express} from '../studio/physics.js';
import {gestureDemo} from './gesture-fixtures.mjs';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} vs ${b}`);

test('Laptop elevation does not turn horizontal head rotation into a sideways tilt',()=>{
  for(const pitch of [-.64,-.25,.33,.58]){
    const neutral={...rest,pitch,faceWidth:.42};
    for(const turn of [-.42,.1,.31]){
      const raw={...neutral,yaw:Math.atan2(Math.sin(turn),Math.cos(pitch)*Math.cos(turn)),
        roll:Math.atan2(-Math.sin(pitch)*Math.sin(turn),Math.cos(turn)),x:.1,y:-.12};
      const result=normalize(raw,neutral,'lap');
      near(result.yaw,turn*1.95);
      near(result.roll,0);
      near(result.pitch,0);
      near(result.x,.355*.26/.42);
      near(result.y,-.12*3.2*.26/.42);
      assert.deepEqual(normalize(raw,neutral),normalize(raw,neutral,'front'));
      near(normalize(raw,neutral).x,.355);
    }
  }
});

test('Lap baseline ignores a lid movement during startup and stops learning after seating',()=>{
  const f=new TrackingFilter('lap');
  f.push({...rest,pitch:.08},0);
  for(let i=1;i<=18;i++)f.push({...rest,pitch:.49},i*40);
  near(f.center.pitch,.49);
  near(f.read(720).pitch,0);
  for(let i=19;i<70;i++)f.push({...rest,pitch:.68},i*40);
  near(f.read(2760).pitch,.19*2.48);
  assert.ok(f.calibrate(2770));
  near(f.center.pitch,.68);
  const explicit=new TrackingFilter('lap');
  explicit.push({...rest,pitch:.48},0);
  explicit.calibrate(2);
  for(let i=1;i<12;i++)explicit.push({...rest,pitch:.62},i*45);
  near(explicit.center.pitch,.48);
});

test('Attention lowers both wrists alongside the torso, then resumes live tracking',()=>{
  const rig=new Rig();
  for(let i=0;i<140;i++){
    const attention=i>=35&&i<96;
    const settings={attention,hands:true};
    const hands=gestureDemo('both',i/32);
    const goal={...rest,yaw:.18,closedL:i>=50?1:0,jaw:.48};
    const old=rig.arms.map(a=>a.wrist);
    rig.step(goal,1/32,i/32,settings,hands);
    for(const [j,a] of rig.arms.entries()){
      if(old[j])assert.ok(Math.hypot(a.wrist.x-old[j].x,a.wrist.y-old[j].y)<185);
      if(i===92){
        assert.ok(a.wrist.y>a.elbow.y+330);
        assert.ok(a.elbow.y>a.shoulder.y+330);
        assert.ok(a.landmarks().every(p=>p.y>1440));
        assert.ok((a.wrist.x-a.shoulder.x)*a.side>30);
        assert.ok(Math.abs(a.wrist.x-a.elbow.x)<15);
        assert.ok(Math.abs(a.elbow.x-a.shoulder.x)<26);
        assert.equal(a.style,'back');
        assert.ok(rig.pose.closedL>.98 && rig.pose.jaw>.45 && rig.pose.yaw>.15);
      }
      if(i===139)assert.ok(a.wrist.y<a.shoulder.y);
    }
    assert.ok(validFrame({time:i/32,settings,goal,hands:attention?[]:hands}));
  }
});

test('Smile defaults keep the mouth closed at rest and pass through speech and winks',()=>{
  const p=express(rest,'happy');
  assert.ok(p.smile>.5);
  assert.equal(p.jaw,0);
  for(const key of ['closedL','closedR','jaw','round','gazeX','gazeY']){
    for(const value of [0,.5,1])near(express({...rest,[key]:value},'happy')[key],value);
  }
});

test('A broadcast cannot pin wrists to canvas coordinates',()=>{
  for(const key of ['worldX','worldY']){
    const hands=gestureDemo('both',0);
    hands[0][key]=640;
    assert.equal(validFrame({time:0,goal:rest,settings:{hands:true},hands}),false);
  }
});
