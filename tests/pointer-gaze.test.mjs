import test from 'node:test';
import assert from 'node:assert/strict';
import {demo} from '../studio/physics.js';

test('Idle motion is time-driven and ignores pointer data left over from an older studio tab',()=>{
  let blink=0,glance=0,turn=0;
  for(let frame=0;frame<160;frame++){
    const t=frame/32;
    const pose=demo(t);
    assert.deepEqual(pose,demo(t,{x:1,y:-1}));
    assert.deepEqual(pose,demo(t,{x:-1,y:1}));
    blink=Math.max(blink,pose.closedL);
    glance=Math.max(glance,Math.abs(pose.gazeX));
    turn=Math.max(turn,Math.abs(pose.yaw));
  }
  assert.equal(blink,1);
  assert.ok(glance>.04&&glance<.15);
  assert.ok(turn>.1&&turn<.34);
});
