import test from 'node:test';
import assert from 'node:assert/strict';
import {TrackingFilter} from '../studio/camera.js';
import {BlinkGate,HeadContinuity,ExpressionMixer,Rig,rest} from '../studio/physics.js';
import {interval} from '../studio/clock.js';

// Start with measured eyelid travel, not a preclassified blink. Each case
// contains a captured edge. No renderer can infer a blink entirely between
// camera frames. The filter, sample clock and Maltese rig are production code.
function replay(hz,level,variant){
  const filter=new TrackingFilter(variant%2?'front':'lap');
  const gate=new BlinkGate(),head=new HeadContinuity(),mixer=new ExpressionMixer(),rig=new Rig();
  const step=1000/hz,phase=(variant+.25)*interval/40;
  const delay=[8,48,109,175,212][variant%5];
  const [near,far]=[[.47,.54],[.57,.61],[.64,.71],[.77,.85],[.96,1]][level];
  const resting=level===0?.075:.045+.298*(variant%8)/7;
  const start=Math.ceil(540/step);
  const length=level===0?1:Math.max(1,Math.round((60+(variant%4)*35)/step));
  const end=(start+length)*step;
  let n=0,last=0,contacts=0,held=0,before=0,after=0,down=0,up=0;
  for(let t=phase;t<end+990;t+=interval){
    while(n*step<=t){
      const stamp=n*step,closing=n>=start&&n<start+length;
      const wobble=.031*Math.sin(n*1.3+variant);
      let a=closing?near:resting+wobble,b=closing?far:resting-wobble;
      if(variant%2)[a,b]=[b,a];
      filter.push({...rest,eyeMeasured:true,closedL:a,closedR:b,
        yaw:.04*Math.sin(stamp/430),smile:variant%3===0?.83:.15},stamp,stamp+delay);
      n++;
    }
    const now=t+delay;
    const p=gate.sample(filter.read(now),now,true,filter.faceReceived);
    const stable=head.sample(p,now-filter.faceReceived,now);
    const goal=mixer.sample(mixer.react(stable,interval/1000,true,1),'happy',interval/1000);
    rig.step(goal,interval/1000,now/1000,{avatar:1,eyeCorrection:1});
    const low=Math.min(rig.pose.closedL,rig.pose.closedR);
    const high=Math.max(rig.pose.closedL,rig.pose.closedR);
    if(t<start*step)before=Math.max(before,high);
    if(t>end+740)after=Math.max(after,high);
    if(low===1){
      held++;
      if(last!==1)contacts++;
    }
    if(low>.05&&low<.95){
      if(low>last)down++;
      if(low<last)up++;
    }
    last=low;
  }
  if(before>.05)return 'false movement before';
  if(contacts!==1)return contacts?'repeated':'missed';
  if(held<2||down<2||up<2)return 'abrupt';
  if(after>.05)return 'partial reopening';
}

test('2,000 measured Maltese blink replays each produce one complete smooth blink and fully reopen',()=>{
  const failures={};
  let total=0,failed=0;
  for(const hz of [5,7,8,10,12,15,20,24,30,32]){
    for(let level=0;level<5;level++)for(let variant=0;variant<40;variant++){
      total++;
      const reason=replay(hz,level,variant);
      if(reason){
        failed++;
        const key=hz+'Hz group '+level+' '+reason;
        (failures[key]??=[]).push(variant);
      }
    }
  }
  assert.equal(total,2000);
  assert.equal(failed,0,JSON.stringify(failures));
});
