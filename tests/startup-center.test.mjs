import test from 'node:test';
import assert from 'node:assert/strict';
import {TrackingFilter} from '../studio/camera.js';
import {rest} from '../studio/physics.js';

const front={...rest,faceWidth:.31,eyeMeasured:true};

test('The first turned webcam frame cannot cause a reverse turn before calibration',()=>{
  for(const mount of ['front','lap'])for(const hz of [8,16,32])for(const yaw of [-.35,.35]){
    const f=new TrackingFilter(mount);
    f.beginGuide();
    const wrist={x:-.7,y:.6,angle:.1};
    f.push({...front,yaw,closedL:1,closedR:1,jaw:.5,hands:[wrist,null]},0);
    assert.equal(f.center,undefined);
    const output=f.read(0);
    assert.equal(output.yaw,0);
    assert.equal(output.closedL,1);
    assert.ok(output.jaw>.85);
    assert.equal(output.hands[0],wrist);
    for(let i=1;i<=hz;i++){
      const t=i*1000/hz;
      f.push(front,t);
      assert.equal(f.read(t).yaw,0);
    }
    assert.equal(f.center.yaw,0);
    assert.equal(f.guide.step,'left');
  }
});

test('Stale or poorly framed observations cannot seed the baseline across a reconnect',()=>{
  for(const mount of ['front','lap']){
    let f=new TrackingFilter(mount);
    f.beginGuide();
    f.push({...front,yaw:.2},0,320);
    f.push({...front,roll:.43},350);
    f.push({...front,pitch:1.1},400);
    f.push({...front,faceWidth:0},450);
    assert.equal(f.center,undefined);
    f=f.resumeCalibration();
    f.push({...front,yaw:-.4},1200);
    assert.equal(f.center,undefined);
    f.push({...front,yaw:.04},1232);
    assert.equal(f.center.yaw,.04);
    assert.equal(f.read(1232).yaw,0);
  }
});

test('A clear front median corrects provisional yaw without absorbing later turns',()=>{
  for(const mount of ['front','lap']){
    const f=new TrackingFilter(mount);
    f.beginGuide();
    const pose={...front,yaw:.16};
    for(let i=0;i<7;i++)f.push(pose,i*32);
    for(let i=7;i<30;i++)f.push(front,i*32);
    assert.equal(f.guide.step,'left');
    assert.equal(f.center.yaw,0);
    assert.ok(Math.abs(f.read(928).yaw)<.001);
    for(let i=30;i<50;i++)f.push(pose,i*32);
    assert.ok(f.read(1568).yaw>.3);
    assert.equal(f.center.yaw,0);
    assert.ok(f.calibrate(1570));
    const next=f.resumeCalibration();
    next.beginGuide();
    for(let i=50;i<80;i++)next.push(front,i*32);
    next.cancelGuide();
    assert.equal(next.center.yaw,.16);
    assert.ok(next.read(2528).yaw<-.3);
  }
});
