import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,rest} from '../studio/physics.js';
import {drawMaltese} from '../studio/maltese.js';
import {socketX,socketY} from '../studio/puppy-face.js';
import {fitLayers,fitRig,proportions,paintFeature} from '../studio/proportions.js';
import {projection} from '../studio/render.js';
import {mirrorFrame} from '../studio/game-overlay.js';

const near=(a,b,tolerance=1e-7)=>assert.ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`);
const shapeAt=t=>({headSize:t,bodyWidth:t,bodyHeight:t,shoulderWidth:t,mouthSize:t,
  faceWidth:t,faceHeight:t,eyeSize:t,eyeGap:t});

test('Default ratios leave all vertex and feature transforms untouched',()=>{
  const draw=()=>{};
  for(const settings of [{},shapeAt(1),shapeAt(NaN),shapeAt('1.2')]){
    assert.equal(proportions(settings),null);
    assert.equal(fitLayers(draw,fitRig({settings})),draw);
    assert.deepEqual(projection(1280,720,{broadcast:true},settings),
      projection(1280,720,{broadcast:true},{}));
  }
  let called=0;
  paintFeature({},250,429,1,1,0,()=>called++);
  assert.equal(called,1);
  const large=proportions(shapeAt(20)),small=proportions(shapeAt(-20));
  near(large.width,1.32);near(large.height,1.32);
  near(small.width,.72);near(small.height,.72);
  assert.equal(large.shoulders,1.2);
  assert.equal(small.bodyHeight,.8);
});

test('Both models pivot at the chin and retain the sleeve joints and hem under opposing ratios',()=>{
  for(const avatar of [0,1])for(const size of [.8,1.2]){
    const rig=new Rig(),settings={avatar,...shapeAt(size),faceHeight:2-size,bodyWidth:2-size};
    rig.step({...rest,yaw:.5,pitch:.3,roll:.1},1/32,0,settings);
    const before=rig.arms.map(a=>[a.shoulder,a.elbow,a.wrist]);
    const fit=fitRig(rig),shape=proportions(settings);
    const chin=rig.crown(...rig.profile.face.chin,false);
    const pivot=fit.head(chin);
    near(pivot.x,chin.x);
    near(pivot.y-chin.y,(rig.profile.shoulderY-1440)*(size-1));
    const p=fit.head({x:chin.x+100*rig.cos,y:chin.y+100*rig.sin});
    near(Math.hypot(p.x-pivot.x,p.y-pivot.y),100*shape.width);
    const hem=fit.body({x:752,y:1440});
    near(hem.x,552+200*settings.bodyWidth);near(hem.y,1440);
    for(const [i,arm] of fit.arms.entries()){
      assert.deepEqual(arm.shoulder,fit.body(before[i][0]));
      assert.deepEqual(arm.elbow,fit.body(before[i][1]));
      assert.deepEqual(arm.landmarks()[0],arm.wrist);
    }
    near(fit.arms[1].shoulder.x-fit.arms[0].shoulder.x,
      size*(before[1][0].x-before[0][0].x),.1);
    assert.deepEqual(rig.arms.map(a=>[a.shoulder,a.elbow,a.wrist]),before);
  }
});

test('Enlarged Maltese eyes follow their markers, stay round and clear the hair during turns',()=>{
  for(const aspect of [-.1,.1])for(const gap of [.9,1.1]){
    const rig=new Rig(),settings={avatar:1,headSize:.8,faceWidth:1+aspect,faceHeight:1-aspect,
      eyeSize:1.1,eyeGap:gap,turn:100,sway:100,front:100,damping:0,elastic:100};
    const shape=proportions(settings);
    near(shape.eyeX*shape.width,shape.eyeY*shape.height);
    near(shape.mouthX*shape.width,shape.mouthY*shape.height);
    assert.ok(shape.eyeX>proportions({...settings,eyeSize:1.09}).eyeX);
    for(let i=0;i<100;i++){
      rig.step({...rest,yaw:Math.sign(Math.sin(i/12)),pitch:Math.sin(i/13),roll:Math.sin(i/5),
        x:Math.cos(i/8),smile:1,joy:1},1/32,i/32,settings);
      const fit=fitRig(rig),head=rig.head.bind(rig),layers={};
      drawMaltese(fitLayers((key,w,h,project)=>{layers[key]=project;},fit),rig,head,true);
      const {eyes}=rig.profile;
      for(const side of [-1,1]){
        const eye=(dx,dy=0)=>layers.dogFace((250+side*(socketX*gap+dx*shape.eyeX))/500,
          (socketY+dy*shape.eyeY)/540);
        const center=eye(0),marker=fit.marker(head,side<0?eyes.left:eyes.right,eyes.y);
        near(center.x,marker.x);near(center.y,marker.y);
        const outward=p=>side*((p.x-center.x)*rig.cos+(p.y-center.y)*rig.sin);
        const down=p=>(p.y-center.y)*rig.cos-(p.x-center.x)*rig.sin;
        near(outward(eye(30)),down(eye(0,30)),.4);
        const temple=layers.fringe((280+side*179)/560,(socketY+79)/598);
        const cheek=layers.dogFace((250+side*191)/500,socketY/540);
        const limit=Math.min(outward(temple),outward(cheek));
        assert.ok(limit-outward(eye(73*1.12))>1.5);
        assert.ok(limit-outward(eye(55*1.12))>9);
      }
    }
  }
});

test('Larger silhouettes fit the broadcast corner without shifting the waist',()=>{
  for(const avatar of [0,1])for(const placeX of [0,.922,1]){
    const settings={avatar,...shapeAt(1.2),placeSize:1,placeX,placeY:1};
    const {x,y,scale}=projection(1280,720,{broadcast:true},settings);
    const center=x+552*scale,half=(avatar?596:672)*scale;
    assert.ok(center>=half&&center+half<=1280);
    near(y+1440*scale,720);
  }
});

test('The game overlay reserves the extra crown height without moving the studio anchor',()=>{
  const screen={availWidth:1920,availHeight:1080};
  const settings={avatar:1,placeSize:1,placeX:.5,placeY:1};
  const frame=ratios=>mirrorFrame(1280,720,screen,{...settings,...ratios},projection);
  const original=frame({}),small=frame(shapeAt(.8)),large=frame(shapeAt(1.2));
  assert.deepEqual(small.layout,original.layout);
  const scale=projection(1280,720,{broadcast:true},settings).scale/720;
  near(original.layout.y-large.layout.y,(600*.32+650*.2)*scale);
  near(large.layout.y+large.layout.h,settings.placeY);
  const {layout,viewport,height}=large;
  near(viewport.scale*layout.h/height,scale);
  near(layout.y+(viewport.y+1440*viewport.scale)*layout.h/height,settings.placeY);
});
