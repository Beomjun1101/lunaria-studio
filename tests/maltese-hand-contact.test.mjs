import test from 'node:test';
import assert from 'node:assert/strict';
import {Arm} from '../studio/hands.js';
import {HandTracker} from '../studio/hand-tracker.js';
import {Rig,rest} from '../studio/physics.js';
import {avatars} from '../studio/avatars.js';

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const config={avatar:1,turn:70,breath:0};

test('Maltese palm folds from each painted joint without dragging the neighbouring digit',()=>{
  for(const side of [-1,1]){
    const arm=Object.assign(new Arm(side),{
      raise:1,style:'palm',bend:0,wrist:{x:550,y:770},elbow:{x:550,y:1100},
      profile:avatars.maltese,spread:.84,depth:.47
    });
    arm.fingers.fill(1);
    const rest=arm.landmarks();
    for(let i=0;i<5;i++)for(let joint=0;joint<2;joint++){
      arm.curl[2*i+joint]=1;
      const bent=arm.landmarks();
      arm.curl[2*i+joint]=0;
      assert.deepEqual(bent[0],rest[0]);
      const pivot=4*i+2+joint;
      assert.ok(distance(rest[pivot],bent[pivot])<.3);
      for(let j=0;j<5;j++){
        const tip=4*j+4,motion=distance(rest[tip],bent[tip]);
        assert.ok(i===j?motion>(joint?1.8:7):motion<.1);
      }
    }
  }
});

function contact(side,pat=false,noise=0){
  return {
    x:side*(pat?.525:.135),y:pat?-.97:.633,angle:side*((pat?-1.56:.91)+noise*.03),
    confidence:.98,style:'together',size:.47+.018*noise,spread:0,
    extended:Array(5).fill(.95+.05*noise),splay:Array(5).fill(.08*noise),
    curl:Array(10).fill(.06+.06*noise),facing:side*(pat?-.92:.8)
  };
}

test('Both cupped hands follow the moving face without slipping behind during a fast nod and turn',()=>{
  const rig=new Rig(),hands=[contact(-1),contact(1)];
  const {left,right,y}=avatars.maltese.eyes;
  for(let i=0;i<128;i++){
    const s=Math.sin(i*.2);
    rig.step({...rest,yaw:s,x:.6*s,roll:.6*s,pitch:.4*s},1/32,i/32,config,hands);
    if(i<32)continue;
    const l=rig.crown(left,y),r=rig.crown(right,y);
    for(const [k,h] of hands.entries()){
      const {wrist,elbow}=rig.arms[k],unit=avatars.maltese.handUnit;
      assert.ok(distance(wrist,{x:(l.x+r.x)/2+unit*h.x,y:(l.y+r.y)/2+unit*h.y})<3);
      assert.ok(distance(wrist,elbow)>=109.99);
    }
  }
});

test('Cheek and head contact damp alternating fingertip noise but release on a deliberate turn',()=>{
  for(const side of [-1,1])for(const pat of [false,true]){
    const rig=new Rig(),index=side<0?0:1;
    let previous;
    for(let i=0;i<80;i++){
      const hands=[null,null];
      const h=hands[index]=contact(side,pat,i%2?1:-1);
      if(i>=68)h.angle+=.53*side;
      rig.step(rest,1/32,i/32,config,hands);
      const arm=rig.arms[index],tip=arm.landmarks()[12];
      if(i>=40&&i<68)assert.ok(distance(previous,tip)<3.5);
      if(i===74)assert.ok(Math.abs(arm.angle-h.angle)<.06);
      previous=tip;
    }
  }
});

test('Coincident wrists keep their identities through reversed labels on two broadside palms',()=>{
  for(const hz of [8,12,20,24,32]){
    const tracker=new HandTracker();
    for(const [i,x] of [.22,.07,0,0,.08,.17,.43].entries()){
      const pair=[-1,1].map(side=>({x:side*x,y:.64,angle:0,confidence:.96,
        side:side*(x===0?-1:1),facing:side*.78,orientation:1}));
      const matched=tracker.match(i%2?pair:[...pair].reverse(),i*1000/hz);
      assert.equal(matched[0],pair[0]);
      assert.equal(matched[1],pair[1]);
    }
  }
});

test('Broadside palms stay on the same arm through repeated fast crossings and short label swaps',()=>{
  for(const hz of [8,10,12,20,24,32])for(const speed of [4,5,6,7])for(const flip of [1,-1]){
    const tracker=new HandTracker();
    for(let i=0;i<hz*8;i++){
      const x=1.2*Math.cos(i*speed/hz);
      const pair=[-1,1].map(side=>({x:side*x,y:.64,angle:0,confidence:.96,
        side:side*(Math.abs(x)<.018?flip:1),facing:side*.78,orientation:1}));
      const matched=tracker.match(i%2?pair:[...pair].reverse(),i*1000/hz);
      assert.equal(matched[0],pair[0]);
      assert.equal(matched[1],pair[1]);
    }
  }
});
