import test from 'node:test';
import assert from 'node:assert/strict';
import {driveParameters} from '../studio/cubism-params.js';
import {Rig,demo} from '../studio/physics.js';
import {gestureDemo} from './gesture-fixtures.mjs';

function fixture(table){
  const ids=Object.keys(table);
  const column=i=>Float32Array.from(ids,id=>table[id][i]);
  const parameters={ids,minimumValues:column(0),defaultValues:column(1),maximumValues:column(2),values:column(1)};
  return {parameters,read:id=>parameters.values[ids.indexOf(id)]};
}
const axis=[-1,0,1],eye=[0,1,1.5],unit=[0,0,1];
const close=(a,b)=>assert.ok(Math.abs(a-b)<.0001,`${a} vs ${b}`);

test('Cubism angles, blink, gaze and lips follow the mirrored pose once',()=>{
  const model=fixture({
    ParamAngleX:[-20,5,45],ParamAngleY:[-30,0,30],ParamAngleZ:[-30,0,30],
    ParamEyeLOpen:eye,ParamEyeROpen:eye,ParamEyeBallX:axis,ParamEyeBallY:axis,
    ParamMouthForm:axis,ParamMouthOpenY:[0,0,1.5],ParamBrowRY:axis,Outfit:unit
  });
  const v=model.parameters.values;
  v[v.length-1]=.75;
  const count=driveParameters(model,{pose:{
    yaw:.5,pitch:.5,roll:-.2,closedL:1,closedR:0,gazeX:.2,gazeY:.6,
    jaw:.8,smile:.7,frown:.1,browR:.45
  }});
  assert.equal(count,10);
  assert.equal(model.parameters.values,v);
  const expected=[25,-15,-6,0,1,.2,-.6,.6,.8,.45,.75];
  expected.forEach((value,i)=>close(v[i],value));
  driveParameters(model,{pose:{yaw:-.5,closedL:.5,closedR:1,wide:1,jaw:NaN}});
  close(model.read('ParamAngleX'),-7.5);
  close(model.read('ParamEyeLOpen'),.65);
  close(model.read('ParamEyeROpen'),0);
  close(model.read('ParamMouthOpenY'),0);
  close(model.read('Outfit'),.75);
});

test('Articulated arm parameters affect only existing IDs and release to authored defaults',()=>{
  const model=fixture({ParamArmLA:[-30,0,30],ParamArmLB:axis,ParamHandL:[-10,0,10],
    ParamElbowL:unit,ParamWristL:axis,ParamHandLY:axis,ParamFingerL1:unit,ParamIndexL:unit,
    ParamHandLMiddle:unit,ParamWristR:axis,ParamArmRA:[-10,2,10]});
  const arm={upperAngle:Math.PI/2,forearm:0,raise:1,bend:-.85,fingers:[1,.8,.7,.6,.4],
    wrist:{x:400,y:246},shoulder:{x:220,y:700}};
  driveParameters(model,{arms:[arm,{...arm,raise:0}]});
  [30,0,4,.5,.5,.5,1,.8,.7,0,2].forEach((v,i)=>close(model.parameters.values[i],v));
  driveParameters(model,{arms:[{...arm,raise:0}]});
  assert.deepEqual(model.parameters.values,model.parameters.defaultValues);
});

test('A running rig drives finite bounded hair, body, breath and wrist parameters',()=>{
  const model=fixture({ParamBodyAngleX:axis,ParamBodyAngleY:axis,ParamBodyAngleZ:axis,
    ParamHairFront:axis,ParamHairSide:axis,ParamHairBack:axis,ParamBreath:unit,
    ParamWristL:axis,ParamWristR:axis,ParamBustX:axis,ParamBustY:axis});
  const rig=new Rig(),ranges=model.parameters.ids.map(()=>[Infinity,-Infinity]);
  for(let i=0;i<180;i++){
    const t=i/32;
    const goal={...demo(t),yaw:.74*Math.sin(t*5),pitch:.5*Math.cos(t*4)};
    rig.step(goal,1/32,t,{},gestureDemo('both',t));
    driveParameters(model,rig);
    const {values,minimumValues,maximumValues}=model.parameters;
    values.forEach((value,i)=>{
      assert.ok(value>=minimumValues[i]&&value<=maximumValues[i]);
      ranges[i]=[Math.min(value,ranges[i][0]),Math.max(value,ranges[i][1])];
    });
  }
  ranges.forEach(([lo,hi],i)=>assert.ok(hi-lo>.005,model.parameters.ids[i]));
});

test('Maltese cuff parameters use the measured eye origin, with independent ear and bell channels',()=>{
  const model=fixture({ParamArmRA:axis,ParamArmRB:unit,ParamEarL:axis,ParamEarR:axis,ParamBell:axis});
  const origin={x:583,y:470};
  const wrist={x:origin.x+368*1.295,y:origin.y-119+368*(3.05-2.48*.75)};
  const rig={origin,profile:{id:'maltese',handUnit:368,wristOrigin:119},arms:[null,{wrist,raise:1}],
    ears:[.24,-.16],pendant:{angle:()=>.1}};
  driveParameters(model,rig,true);
  for(const [key,expected] of Object.entries({ParamArmRA:.5,ParamArmRB:.75,ParamEarL:.6,ParamEarR:-.4,ParamBell:.3})){
    close(model.read(key),expected);
  }
});
