import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,rest} from '../studio/physics.js';
import {drawMaltese} from '../studio/maltese.js';
import {puppyEye,puppyMouth} from '../studio/puppy-face.js';

function layers(rig){
  const result={};
  drawMaltese((key,w,h,point)=>{result[key]=point;},rig,(x,y)=>rig.head(x,y),true);
  return result;
}

test('The rounder Maltese jaw preserves temple width on both sides of a turn',()=>{
  const front={};
  for(const yaw of [0,-1,1]){
    const r=new Rig();
    for(let i=0;i<48;i++)r.step({...rest,yaw,smile:.72},1/32,i/32,{avatar:1,turn:70,breath:0});
    const {dogFace}=layers(r);
    const {eyes,face}=r.profile;
    const eye=r.head(eyes.left,eyes.y),chin=r.head(...face.chin);
    const height=(chin.y-eye.y)*r.cos-(chin.x-eye.x)*r.sin;
    assert.ok(height>185&&height<194);
    assert.ok(Math.abs(r.yaw-yaw)<.02);
    for(const side of [-1,1]){
      const p=dogFace(.5+side*13/40,22/40),q=dogFace(.5+side*12/40,22/40);
      const width=side*((p.x-q.x)*r.cos+(p.y-q.y)*r.sin);
      if(!yaw)front[side]=width;
      else if(side===yaw)assert.ok(width/front[side]>.6&&width/front[side]<.83);
    }
  }
});

test('The fringe and its moving shadow stay registered through yaw, roll and pitch',()=>{
  const r=new Rig();
  for(let i=0;i<96;i++){
    r.step({...rest,yaw:Math.sin(i/7),roll:Math.cos(i/6),pitch:Math.sin(i/8)},
      1/32,i/32,{avatar:1,turn:100,front:100,sway:100});
    const {fringe,fringeShadow}=layers(r);
    for(const [u,v] of [[.5,.05],[.34,.47],[.12,.75],[.81,.9]]){
      const a=fringe(u,v),b=fringeShadow(u,v);
      const dx=b.x-a.x,dy=b.y-a.y;
      assert.ok(Math.abs(dx*r.cos+dy*r.sin+4*r.yaw)<1e-6);
      assert.ok(Math.abs(dy*r.cos-dx*r.sin-(6-3*r.nod))<1e-6);
    }
  }
});

function paint(callbacks){
  return new Proxy({globalAlpha:1,createLinearGradient:()=>({addColorStop(){}}),...callbacks},
    {get:(obj,key)=>obj[key]??(()=>{})});
}

test('Ivory brows keep a visible centre during a blink and follow only the laughing cheek',()=>{
  for(const side of [0,1]){
    function trace(shut,joy){
      let startY,innerY,y;
      const curves=[],colors=[];
      const c=paint({
        translate(x,dy){y=dy;},
        moveTo(x,dy){startY??=dy;},
        quadraticCurveTo(x1,y1,x2,y2){innerY??=y2;},
        bezierCurveTo(...curve){curves.push(curve);},
        createLinearGradient:()=>({addColorStop(t,color){colors.push(color);}})
      });
      puppyEye(c,{},{...rest,closedL:shut,closedR:shut,joy,smile:.8},side,'brow');
      const [upper,lower]=curves;
      const mid=(first,p)=>(first+3*p[1]+3*p[3]+p[5])/8;
      const width=mid(innerY,lower)-mid(startY,upper);
      assert.ok(width>=10&&width<=14);
      assert.deepEqual(colors,['#f7eacf','#efddbd','#e2c9ac','#d7b59b']);
      return {width,y};
    }
    const open=trace(0,0);
    assert.deepEqual(trace(1,0),open);
    assert.ok(trace(1,1).y>open.y);
  }
});

test('A small laughing mouth clips its inner colour to the two lip curves',()=>{
  for(const jaw of [.14,.28,.36,.5]){
    let path,clip;
    const c=paint({
      beginPath(){path=[];},
      bezierCurveTo(){path.push('lip');},
      ellipse(){path.push('oval');},
      clip(){clip=path.slice();}
    });
    puppyMouth(c,{lip:{height:30,width:50}},{...rest,jaw,smile:1,joy:1});
    assert.deepEqual(clip,['lip','lip']);
  }
});
