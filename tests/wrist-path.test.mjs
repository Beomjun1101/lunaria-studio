import test from 'node:test';
import assert from 'node:assert/strict';
import {Arm} from '../studio/hands.js';

const origin={x:552,y:466};
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const paths=[
  ['crossing the torso',1300,1085,530,1085],
  ['reaching under the chin',936,1340,600,611],
  ['touching the cheek',916,1390,714,511],
  ['patting the head',936,1350,744,124],
  ['lifting past the elbow',916,1390,916,436],
  ['lifting out to the side without elbow tracking',1100,1390,1100,410,false]
];

for(const [name,x,y,endX,endY,guided=true] of paths){
  test(`Live wrist stays on course when ${name} and returning`,()=>{
    for(const side of [-1,1])for(const cameraHz of [32,12]){
      const arm=new Arm(side),shoulder={x:552+side*308,y:812};
      let low=Infinity,high=-Infinity;
      // Hold each end for 18 frames. The slow motion passes the shortest
      // projected sleeve length without triggering fast-motion filters.
      for(let frame=0;frame<198;frame++){
        const capture=Math.floor(frame*cameraHz/32)*32/cameraHz;
        const t=Math.max(0,Math.min(1,(capture-17)/72,(179-capture)/72));
        const target={x:552+side*(x-552+t*(endX-x)),y:y+t*(endY-y)};
        const pose={
          x:(target.x-552)/354,y:(target.y-389)/354,confidence:.96,
          style:'palm',facing:side,angle:0,spread:.8,extended:[1,1,1,1,1],
          ...(guided?{shoulderX:side,shoulderY:1,elbowX:side,elbowY:2.2,elbowConfidence:.96}:{})
        };
        const {wrist,elbow,forearm}=arm;
        for(let i=0;i<2;i++){
          arm.step(pose,1/64,{hands:true},origin);
          arm.joints(shoulder);
        }
        if(frame<18)continue;
        // Check the original camera target as well as the filtered wrist.
        assert.ok(distance(arm.wrist,target)<45);
        assert.ok(distance(arm.wrist,arm)<(cameraHz===32?5:24));
        assert.ok(distance(arm.wrist,wrist)<55);
        assert.ok(distance(arm.elbow,elbow)<80);
        assert.ok(Math.abs(arm.forearm-forearm)<.51);
        low=Math.min(low,arm.forearm);
        high=Math.max(high,arm.forearm);
      }
      assert.ok(high-low<5.3,'the forearm turned through a full revolution');
    }
  });
}
