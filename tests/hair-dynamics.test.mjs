import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,rest} from '../studio/physics.js';
import {drawMaltese} from '../studio/maltese.js';

const settings={avatar:1,breath:0};
const tip=(rig,x,y)=>rig.fringePoint(x-280,y-79,{x:0,y:0});
const span=values=>Math.max(...values)-Math.min(...values);

test('The short cheek wisps can pass the curled ends without moving the parting',()=>{
  const rig=new Rig(),left=[],right=[],bang=[];
  for(let i=0;i<384;i++){
    rig.step(rest,1/32,i/32,settings);
    left.push(tip(rig,146,491).x-tip(rig,155,592).x);
    right.push(tip(rig,414,491).x-tip(rig,405,592).x);
    bang.push(tip(rig,238,341).y);
    assert.deepEqual(tip(rig,243,52),{x:0,y:0});
  }
  for(const side of [left,right]){
    assert.ok(Math.min(...side)<-2&&Math.max(...side)>2);
  }
  assert.ok(span(bang)>.75&&span(bang)<5);
});

test('Nod follow-through peaks first at the fringe, then at the cheek and under-layer',()=>{
  const rig=new Rig(),still=new Rig();
  const locks=[[238,341],[146,491],[155,592]];
  const paths=locks.map(()=>[]);
  for(let i=0;i<60;i++){
    rig.step({...rest,pitch:i<16?0:.78},1/32,i/32,settings);
    still.step(rest,1/32,i/32,settings);
    // Subtract the same air field to isolate the impulse from the nod.
    locks.forEach(([x,y],j)=>paths[j].push(tip(rig,x,y).y-tip(still,x,y).y));
  }
  const [bang,cheek,end]=paths.map(p=>p.indexOf(Math.min(...p)));
  assert.ok(bang<cheek&&cheek<end);
  for(const path of paths){
    assert.ok(Math.min(...path)<-2&&Math.min(...path)>-9);
    assert.ok(Math.abs(path.at(-1))<.05);
  }
});

test('The fringe and shadow stay on the skull while the chin moves during speech',()=>{
  const r=new Rig();
  r.step({...rest,roll:.6,yaw:-.7},1/32,0,settings);
  function sample(){
    const points=[];
    drawMaltese((key,w,h,point)=>{
      if(key==='fringe'||key==='fringeShadow')points.push(point(.27,.99),point(.73,.99));
    },r,r.head.bind(r),true);
    assert.equal(points.length,4);
    return points;
  }
  const before=sample(),chin=r.head(...r.profile.face.chin);
  r.pose.jaw=1;
  assert.deepEqual(sample(),before);
  assert.notDeepEqual(r.head(...r.profile.face.chin),chin);
});

test('Nape anchors follow rear parallax and both sway controls still reach zero',()=>{
  const rig=new Rig();
  for(let i=0;i<32;i++){
    rig.step({...rest,yaw:Math.sin(i/5),roll:.6,pitch:Math.cos(i/4)},1/32,i/32,
      {...settings,front:i<16?0:90,rear:i<16?90:0});
    for(const g of rig.napeHair.guides){
      const root=rig.napeRoot(g.u,g.start),p=g.chain.points[0];
      assert.ok(Math.hypot(root.x-p.x,root.y-p.y)<1e-6);
    }
    const offset=i<16?tip(rig,155,592):rig.napeHair.offset(.3,.94);
    assert.equal(Math.hypot(offset.x,offset.y),0);
  }
});

test('Hot updates preserve spring momentum and accept rigs predating the extra springs',()=>{
  const rig=new Rig(),goal={...rest,pitch:.8,yaw:-.75};
  for(let n=0;n<5;n++)rig.step(goal,1/32,n/32,settings);
  for(const legacy of [false,true]){
    const state=structuredClone(rig);
    if(legacy)for(const layer of [state.frontHair,state.napeHair]){
      delete layer.last;
      for(const g of layer.guides){delete g.flex;delete g.sweep;delete g.lift;}
    }
    const copy=Object.assign(new Rig(),state,{profile:rig.profile});
    copy.adoptSolvers();
    const initial=tip(copy,155,592);
    assert.ok(Number.isFinite(initial.x+initial.y));
    if(!legacy)assert.deepEqual(initial,tip(rig,155,592));
    copy.step(rest,1/32,5/32,settings);
    const next=tip(copy,155,592);
    assert.ok(Number.isFinite(next.x+next.y));
    if(!legacy){
      rig.step(rest,1/32,5/32,settings);
      assert.deepEqual(next,tip(rig,155,592));
    }
  }
});
