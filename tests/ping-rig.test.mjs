import test from 'node:test';
import assert from 'node:assert/strict';
import {avatars,avatarFor,avatarByIndex} from '../studio/avatars.js';
import {Rig,rest} from '../studio/physics.js';
import {bindLunaria} from '../studio/lunaria.js';
import {fitRig,fitLayers,headroom,proportions} from '../studio/proportions.js';
import {drawPingttuk,pingArm} from '../studio/pingttuk.js';

const pink=avatars.pingttuk;
const step=(r,n,pose={},settings={})=>r.step({...rest,...pose},1/32,n/32,{avatar:2,...settings});

test('The braid stays behind the sleeves and the same cloth folds around the neck and waist',()=>{
  const rig=new Rig();
  for(let n=0;n<96;n++){
    step(rig,n,{yaw:Math.sin(n/7),roll:Math.cos(n/9),pitch:Math.sin(n/10),jaw:.65},
      {accessory:1,shoulderWidth:.85,bodyHeight:1.15,bodyWidth:1.08});
    const order=[],maps={};
    const draw=fitLayers((key,cols,rows,project)=>{
      order.push(key);maps[key]=project;
    },fitRig(rig,proportions(rig.settings)));
    const head=rig.head.bind(rig);
    drawPingttuk(draw,rig,head,false);
    for(const arm of rig.arms)arm.drawUpper((...args)=>pingArm(draw,...args));
    drawPingttuk(draw,rig,head,true);
    const before=(a,b)=>assert.ok(order.includes(a)&&order.indexOf(a)<order.indexOf(b),a+' before '+b);
    before('pinkBraid','pinkCap');before('pinkTieBow','pinkUpper');
    before('pinkLining','pinkSkin');before('pinkSkin','pinkTop');
    before('pinkTop','pinkTie');before('pinkCollar','pinkFace');
    for(const v of [.015,.17,.83,.91])
      assert.deepEqual(maps.pinkTop(.51,v),maps.pinkLining(.51,v));
    assert.deepEqual(maps.pinkTie(.5,0),maps.pinkTop(228/454,178/340));
  }
});

test('Pingttuk shares a grid and motion source while keeping its own calibration and arm anchors',()=>{
  assert.equal(avatarByIndex(2),pink);
  assert.equal(avatarFor('pingttuk'),pink);
  assert.equal(avatarByIndex('2'),avatars.lunaria);
  assert.equal(pink.name,'핑뚝이');
  assert.equal(pink.moc,avatars.maltese.moc);
  assert.deepEqual(pink.grid,avatars.maltese.grid);
  assert.ok(Object.isFrozen(pink.roots.braid));
  const rig=new Rig();
  step(rig,0);
  assert.equal(rig.profile,pink);
  assert.notDeepEqual(pink.eyes,avatars.maltese.eyes);
  assert.equal(rig.settings.handUnit,pink.handUnit);
  for(const i of [0,1]){
    const arm=rig.arms[i];
    assert.deepEqual(arm.shoulder,rig.frame(...(i?pink.arms.right:pink.arms.left)));
    assert.equal(arm.landmarks().length,21);
  }
});

test('The plait remains attached during turns, has distinct inertia, and survives a paused refresh',()=>{
  const rig=new Rig(),zero={x:0,y:0};
  let max=0,independent=0;
  for(let n=0;n<110;n++){
    step(rig,n,{yaw:Math.sin(n*.22),roll:Math.cos(n*.17),pitch:Math.sin(n*.11)});
    const root=rig.crown(...pink.roots.braid,false),pin=rig.braid.points[0];
    assert.ok(Math.hypot(root.x-pin.x,root.y-pin.y)<1e-6);
    assert.deepEqual(rig.braidOffset(0),zero);
    for(const layer of [rig.pingHair,rig.pingBack,...rig.pingSide])assert.deepEqual(layer.offset(.5,0),zero);
    const tip=rig.braidOffset(1);
    assert.ok(Math.abs(tip.x)<92&&Math.abs(tip.y)<36);
    max=Math.max(max,Math.abs(tip.x));
    independent=Math.max(independent,Math.abs(tip.x-rig.pingSide[1].offset(.5,1).x));
  }
  assert.ok(max>12&&independent>10);
  const next=Object.assign(new Rig(),structuredClone(rig),{profile:pink});
  next.adoptSolvers();
  for(const r of [rig,next])step(r,110);
  assert.deepEqual(next.braidOffset(.87),rig.braidOffset(.87));
  assert.deepEqual(next.pingSide[1].offset(.5,1),rig.pingSide[1].offset(.5,1));
  step(next,111,{}, {sway:0});
  assert.deepEqual(next.braidOffset(1),zero);
  assert.deepEqual(next.pingHair.offset(.5,1),zero);
});

test('The shared Cubism mesh and fallback both inflate the lower cheeks without moving the sockets',()=>{
  const rig=new Rig(),[cols,rows]=pink.grid;
  const ids=['EyeLOpen','EyeLHalf','EyeROpen','EyeRHalf','MouthOpen','MouthHalf'];
  const mesh=new Float32Array((cols+1)*(rows+1)*2);
  const drive=bindLunaria({profile:pink,model:{drawables:{ids,opacities:[0,1,1,0,0,1]}},
    mesh:()=>mesh,update(){}});
  step(rig,0);
  const {pose,head}=drive(rig);
  assert.deepEqual([pose.closedL,pose.closedR,pose.jaw],[.5,0,.5]);
  for(const project of [head,rig.crown.bind(rig)]){
    for(const [u,v,sign] of [[429,922,-1],[975,922,1],[536,747,0],[868,747,0], [702,1081,0]]){
      rig.pose.puff=0;
      const a=project(u,v);
      rig.pose.puff=1;
      const b=project(u,v);
      if(sign)assert.ok(sign*(b.x-a.x)>8);
      else assert.deepEqual(a,b);
    }
  }
});

test('Head, braid and uniform all follow size controls and the braid root uses the head transform',()=>{
  const rig=new Rig();
  step(rig,0,{yaw:.7},{headSize:1.2,faceHeight:1.1,bodyHeight:1.2,shoulderWidth:.9});
  const fit=fitRig(rig);
  const p=rig.crown(...pink.roots.braid,false);
  const layers={};
  const draw=fitLayers((key,cols,rows,project)=>{layers[key]=project(.5,.5);},fit);
  for(const key of ['pinkFront','pinkBack','pinkSideR','pinkShadow','pinkFace','pinkBraid','pinkTieBow','pinkSkin','pinkTop'])
    draw(key,1,1,()=>p);
  for(const key of ['pinkFront','pinkBack','pinkSideR','pinkShadow','pinkFace','pinkBraid','pinkTieBow'])
    assert.deepEqual(layers[key],fit.head(p));
  assert.deepEqual(layers.pinkSkin,fit.body(p));
  assert.deepEqual(layers.pinkTop,layers.pinkSkin);
  assert.ok(headroom(rig.settings)>320);
});
