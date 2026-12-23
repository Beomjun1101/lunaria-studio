import test from 'node:test';
import assert from 'node:assert/strict';
import {Arm} from '../studio/hands.js';
import {gestureDemo} from './gesture-fixtures.mjs';

const origin={x:552,y:466};
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function tick(arm,pose,dt=1/32){
  arm.step(pose,dt,{hands:true},origin);
  arm.joints({x:arm.side===1?860:247,y:812});
}

test('Wrist lifts, folds and drops without crossing the elbow or flipping a sleeve',()=>{
  for(const style of ['palm','pat','flower','cross','heart','both','stretch']){
    for(const side of [-1,1]){
      const arm=new Arm(side);
      tick(arm,null);
      for(let i=0;i<94;i++){
        const wrist=arm.wrist, forearm=arm.forearm, angle=arm.handAngle;
        const input=i<64?gestureDemo(style,i/32)[side>0?1:0]:null;
        tick(arm,input);
        assert.ok(distance(arm.wrist,wrist)<185,style);
        assert.ok(distance(arm.wrist,arm.elbow)>109,style);
        if(arm.raise>0){
          assert.ok(Math.abs(arm.forearm-forearm)<.57,style);
          assert.ok(Math.abs(arm.handAngle-angle)<.6,style);
        }
      }
      assert.equal(arm.raise,0);
      assert.ok(Math.abs(arm.wrist.y-1502)<1);
      assert.equal(arm.style,'back');
      assert.ok(arm.landmarks().every(p=>p.y>1440));
    }
  }
});

test('Both relaxed hands hang below the crop on startup and with tracking disabled',()=>{
  for(const side of [-1,1]){
    const arm=new Arm(side);
    for(let i=0;i<48;i++){
      arm.step(i?gestureDemo('both',i/32)[side>0?1:0]:null,1/32,{hands:false},origin);
      arm.joints({x:side===1?860:247,y:812});
      assert.equal(arm.raise,0);
      const layers=[];
      arm.draw(key=>layers.push(key));
      assert.deepEqual(layers,['back','sleeve']);
      const points=arm.landmarks();
      assert.equal(points.length,21);
      assert.ok(arm.elbow.y-arm.shoulder.y>330);
      assert.ok(arm.wrist.y-arm.elbow.y>330);
      assert.ok((arm.elbow.x-arm.wrist.x)*side>10);
      assert.ok((arm.wrist.x-arm.shoulder.x)*side>45);
      assert.ok(Math.abs(points[12].x-arm.wrist.x)<60);
      assert.ok(points[12].y>arm.wrist.y+190);
      assert.ok(points.every(p=>p.y>1440&&(p.x-552)*side>210));
    }
  }
});

test('Cuff meets the hand at full width for either wrist bend and all hand sprites',()=>{
  for(const side of [-1,1]){
    const arm=new Arm(side);
    for(const style of ['palm','pat','flower','peace','thumb','point','fist']){
      const hand=gestureDemo(style,0)[1];
      for(let n=0;n<26;n++)tick(arm,{...hand,x:side,angle:1.65*side,facing:side*hand.facing});
      let wristEdge;
      arm.draw((key,cols,rows,project)=>{
        if(key==='sleeve')return;
        const a=project(.44,.99), b=project(.56,.99);
        wristEdge=distance(a,b);
        assert.ok(wristEdge>25,style);
        // The local transverse direction stays perpendicular to the sleeve.
        const along=(a.x-b.x)*(arm.wrist.x-arm.elbow.x)+(a.y-b.y)*(arm.wrist.y-arm.elbow.y);
        assert.ok(Math.abs(along)<1e-6,style);
        assert.ok(distance(project(.5,.99),arm.wrist)<85,style);
      });
      assert.ok(wristEdge);
    }
  }
});

test('Short tracking gaps hold position and a pose change blends without a blank frame',()=>{
  const arm=new Arm(1);
  const palm=gestureDemo('palm',0)[1],fist=gestureDemo('fist',0)[1];
  for(let i=0;i<24;i++)tick(arm,palm);
  const before=arm.wrist;
  for(let i=0;i<5;i++)tick(arm,null);
  assert.equal(arm.raise,1);
  assert.ok(distance(before,arm.wrist)<.01);
  tick(arm,fist);
  tick(arm,palm);
  assert.equal(arm.style,'palm');
  let blended=false;
  for(let i=0;i<10;i++){
    tick(arm,fist);
    const layers=[];
    arm.draw((key,cols,rows,project,opacity)=>{
      if(key!=='sleeve')layers.push(opacity);
    });
    if(layers.length===2)blended=true;
    assert.ok(layers.reduce((a,b)=>a+b,0)>=1);
  }
  assert.ok(blended);
  assert.equal(arm.style,'fist');
});

test('Rapid pose changes and extreme reaches keep both arm links continuous at 32 fps',()=>{
  const styles=['cross','pat','flower','stretch','peace','thumb','together','fist','palm'];
  const targets=[[-310,-95],[1424,1460],[-310,1460],[1424,-95],[860,1215],
    [915,1640],[860,812],[860,1180],[180,385],[-310,-95],null,[860,1215]];
  for(const side of [-1,1]){
    const arm=new Arm(side);
    tick(arm,null);
    function check(pose){
      const {elbow,wrist,handAngle,forearm,tilt}=arm;
      const direction=p=>Math.atan2(p.x-arm.shoulder.x,p.y-arm.shoulder.y);
      tick(arm,pose);
      const upper=distance(arm.shoulder,arm.elbow);
      const turn=direction(arm.elbow)-direction(elbow);
      assert.ok(upper>169 && upper<411);
      assert.ok(distance(arm.elbow,arm.wrist)>109);
      assert.ok(Math.abs(Math.atan2(Math.sin(turn),Math.cos(turn)))<.3);
      assert.ok(distance(arm.elbow,elbow)<165);
      assert.ok(distance(arm.wrist,wrist)<185);
      assert.ok(Math.abs(arm.handAngle-handAngle)<.55);
      assert.ok(Math.abs(arm.forearm-forearm)<.55);
      assert.ok(Math.abs(arm.tilt-tilt)<.27);
    }
    for(let i=0;i<450;i++){
      const style=styles[Math.floor(i/5)%styles.length];
      const pose=gestureDemo(style,i/32)[1];
      check({...pose,x:side*pose.x,angle:side*pose.angle,facing:side*pose.facing});
    }
    for(const target of targets){
      const pose=target && {...gestureDemo('palm',0)[1],x:side*(target[0]-552)/354,
        y:(target[1]-389)/354,angle:side*(target[1]>812?3.13:-3.13)};
      for(let i=0;i<24;i++)check(pose);
    }
  }
});

test('Bent wrists and tightly spread fingers preserve triangle winding on every hand texture',()=>{
  const area=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y);
  for(const side of [-1,1]){
    const arm=new Arm(side);
    tick(arm,null);
    for(const style of ['palm','back','peace','point','thumb','fist','together']){
      const sign=style==='back'?-side:side;
      for(const bend of [-1.7,-1,0,1,1.7])for(const spread of [0,1]){
        arm.bend=bend;
        arm.spread=spread;
        for(const fingers of [[0,1,0,1,0],[1,0,1,0,1],[1,1,1,1,1]]){
          arm.fingers=fingers;
          arm.drawHand((key,cols,rows,point)=>{
            const row=y=>Array.from({length:cols+1},(_,x)=>point(x/cols,y/rows));
            let top=row(0);
            for(let y=1;y<=rows;y++){
              const bottom=row(y);
              for(let x=0;x<cols;x++){
                assert.ok(sign*area(top[x],top[x+1],bottom[x])>0,key);
                assert.ok(sign*area(bottom[x],top[x+1],bottom[x+1])>0,key);
              }
              top=bottom;
            }
          },style,1,spread?.88:1.21,.6,.8);
        }
      }
    }
  }
});
