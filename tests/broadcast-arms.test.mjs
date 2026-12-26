import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,rest,express} from '../studio/physics.js';
import {Greeting} from '../studio/greeting.js';
import {projection,fitStageArms} from '../studio/render.js';
import {gestureDemo} from './gesture-fixtures.mjs';
import {fitRig} from '../studio/proportions.js';
for(const [w,h,x,size,shoulderWidth] of [[1920,1080,.922,1,1],[1280,720,0,1,1],[2048,1278,1,1.28,1.14],[900,1200,.03,.84,.90]]){
  test('Maltese hand margins and cuff length at '+w+' × '+h,()=>{
    const settings={avatar:1,hand:1,turn:70,reach:70,placeSize:size,placeX:x,placeY:1,wideArms:false,shoulderWidth};
    const p=projection(w,h,{broadcast:true},settings);
    for(const style of ['wave','palm','stretch','both','pat','flower']){
      const greeting=new Greeting(),rig=new Rig(),pose=express(rest,'happy');
      for(let n=0;n<96;n++){
        const t=n/32;
        rig.step(pose,1/32,t,settings,style==='wave'?greeting.sample([],true,1/32,settings):gestureDemo(style,t));
        const arms=fitRig(rig)?.arms??rig.arms;
        const placed=fitStageArms(arms,settings,w,h);
        assert.equal(fitStageArms(arms,{...settings,wideArms:true},w,h),arms);
        for(const [i,a] of placed.entries()){
          assert.equal(a.shoulder,arms[i].shoulder);
          const span=b=>Math.hypot(b.wrist.x-b.elbow.x,b.wrist.y-b.elbow.y);
          assert.ok(Math.abs(span(a)-span(arms[i]))<1e-6);
          for(const point of a.landmarks()){
            if(p.y+point.y*p.scale>=h)continue;
            const screen=p.x+point.x*p.scale;
            assert.ok(screen>=0&&screen<=w,style+' '+i+' '+n+' '+screen);
          }
        }
      }
    }
    assert.deepEqual(projection(w,h,{broadcast:true},settings),p);
  });
}
