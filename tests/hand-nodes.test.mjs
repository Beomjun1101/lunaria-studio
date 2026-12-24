import test from 'node:test';
import assert from 'node:assert/strict';
import {Arm,handSprites} from '../studio/hands.js';
import {avatars} from '../studio/avatars.js';

const styles=handSprites.filter(key=>key!=='sleeve');
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,`${x} vs ${y}`);
function fixture(side,style){
  const arm=new Arm(side);
  Object.assign(arm,{raise:1,style,bend:0,wrist:{x:550,y:770},elbow:{x:550,y:1100}});
  return arm;
}

test('Both hands expose 21 mirrored avatar points exactly while visible',()=>{
  assert.equal(new Arm(1).landmarks(),null);
  for(const style of styles){
    const left=fixture(-1,style),right=fixture(1,style);
    const a=left.landmarks(),b=right.landmarks();
    assert.equal(a.length,21);
    assert.deepEqual(a[0],left.wrist);
    for(let i=0;i<21;i++){
      near(a[i].x+b[i].x,1100);
      near(a[i].y,b[i].y);
    }
    if(style==='back')assert.ok(b[4].x>b[20].x);
    else if(style!=='thumb')assert.ok(b[4].x<b[20].x);
    right.raise=0;
    assert.equal(right.landmarks().length,21);
  }
});

test('Fingertips stay on the same rendered triangles through a bent, rotating wrist',()=>{
  const arm=fixture(1,'palm');
  Object.assign(arm,{bend:1.48,elbow:{x:255,y:687},depth:.84,spread:.16,
    fingers:[.9,.63,.22,.02,.62]});
  const nodes=arm.landmarks();
  arm.draw((style,cols,rows,project)=>{
    if(style!=='palm')return;
    for(const [index,x,y] of [[4,36,301],[8,190,65],[12,334,18],[16,461,59],[20,557,181]]){
      const u=x/598*cols,v=y/776*rows,i=Math.floor(u),j=Math.floor(v);
      const lower=u-i+v-j>1;
      const corner=lower?project((i+1)/cols,(j+1)/rows):project(i/cols,j/rows);
      const adjacent=project((i+1)/cols,j/rows),other=project(i/cols,(j+1)/rows);
      const f=lower?1-(v-j):u-i,g=lower?1-(u-i):v-j;
      for(const axis of ['x','y']){
        near(nodes[index][axis],corner[axis]+f*(adjacent[axis]-corner[axis])+g*(other[axis]-corner[axis]));
      }
    }
  });
  arm.fingers.fill(1);
  assert.ok(Math.hypot(nodes[12].x-arm.landmarks()[12].x,nodes[12].y-arm.landmarks()[12].y)>20);
});

test('Joint positions crossfade between the matching hand sprites without a pop',()=>{
  const arm=fixture(-1,'peace');
  const a=arm.landmarks();
  arm.previousStyle='peace';
  arm.style='thumb';
  const b=arm.landmarks();
  for(let step=0;step<=20;step++){
    arm.transition=step/20;
    const t=arm.transition**2*(3-2*arm.transition);
    const nodes=arm.landmarks();
    assert.deepEqual(nodes[0],arm.wrist);
    for(let i=1;i<21;i++)for(const axis of ['x','y']){
      near(nodes[i][axis],a[i][axis]*(1-t)+b[i][axis]*t);
    }
  }
});

test('All five digits respond continuously to extension, bend and splay in every pose',()=>{
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  for(const profile of Object.values(avatars))for(const style of styles){
    const arm=fixture(1,style);
    arm.profile=profile;
    arm.fingers.fill(1);
    arm.bend=.65;
    for(let digit=0;digit<5;digit++)for(const control of ['fingers','curl','splay']){
      const sample=t=>{
        if(control==='curl')arm.curl[2*digit]=arm.curl[2*digit+1]=t;
        else arm[control][digit]=control==='fingers'?1-t:t;
        return arm.landmarks();
      };
      const a=sample(0),b=sample(.5),c=sample(1);
      sample(0);
      const tip=4*digit+4;
      const amount=dist(a[tip],c[tip]);
      const step=dist(a[tip],b[tip]);
      assert.ok(amount>.5&&step>.2*amount&&step<.8*amount,
        `${profile.id} ${style} digit ${digit} ${control}: ${step}/${amount}`);
      assert.deepEqual(a[0],c[0]);
    }
  }
});

test('Opposing curls and finger spread preserve both triangle windings and the cuff',()=>{
  const area=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y);
  for(const profile of Object.values(avatars))for(const side of [-1,1])for(const style of styles){
    const arm=fixture(side,style);
    arm.profile=profile;
    const sign=style==='back'?-side:side;
    for(const bend of [-1.7,0,1.7])for(const attention of [0,1])for(const edge of [0,1]){
      Object.assign(arm,{bend,attention,edge,spread:0});
      let cuff;
      for(const direction of [1,-1]){
        arm.splay=arm.splay.map((_,i)=>i%2?direction:-direction);
        arm.fingers=arm.splay.map(x=>x>0?1:0);
        arm.curl=arm.fingers.flatMap(x=>[1-x,1-x]);
        arm.draw((key,cols,rows,point)=>{
          if(key==='sleeve')return;
          const seam=[.36,.5,.64].map(x=>point(x,.9));
          if(cuff)assert.deepEqual(seam,cuff);
          cuff=seam;
          const row=y=>Array.from({length:cols+1},(_,x)=>point(x/cols,y/rows));
          let top=row(0);
          for(let y=1;y<=rows;y++){
            const bottom=row(y);
            for(let x=0;x<cols;x++){
              assert.ok(sign*area(top[x],top[x+1],bottom[x])>0,style);
              assert.ok(sign*area(bottom[x],top[x+1],bottom[x+1])>0,style);
            }
            top=bottom;
          }
        });
      }
    }
  }
});
