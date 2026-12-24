import test from 'node:test';
import assert from 'node:assert/strict';
import {Rig,rest,demo} from '../studio/physics.js';
import {drawMaltese} from '../studio/maltese.js';
import {puppyEye,socketX,socketY} from '../studio/puppy-face.js';

const lashReach=73*1.12,whiteReach=55*1.12;

test('The paired eyes travel with the sides of the bob, without freezing the fringe or intentional gaze',()=>{
  const r=new Rig(),dx=[],dy=[],bang=[],turn=[];
  for(let i=0;i<416;i++){
    r.step(demo(i/32),1/32,i/32,{avatar:1,turn:100,sway:84,front:80,eyeCorrection:1});
    if(i<32)continue;
    let skin,hair;
    drawMaltese((key,w,h,p)=>{
      if(key==='dogFace')skin=sample(w,h,p);
      if(key==='fringe')hair=sample(w,h,p);
    },r,r.head.bind(r),true);
    function localMidpoint(point){
      const a=point(-1),b=point(1);
      const x=(a.x+b.x)/2-r.origin.x,y=(a.y+b.y)/2-r.origin.y;
      return [r.cos*x+r.sin*y,r.cos*y-r.sin*x];
    }
    const [ex,ey]=localMidpoint(s=>skin((250+s*socketX)/500,socketY/540));
    const [tx,ty]=localMidpoint(s=>hair((280+s*179)/560,(socketY+79)/598));
    const [fx]=localMidpoint(s=>hair((280+s*87)/560,(socketY+45)/598));
    dx.push(ex-tx);dy.push(ey-ty);bang.push(ex-fx);turn.push(ex);
  }
  const span=a=>Math.max(...a)-Math.min(...a);
  assert.ok(span(dx)<13 && span(dy)<2.5, `temple drift ${span(dx)}, ${span(dy)}`);
  assert.ok(span(bang)>1&&span(bang)<5.6, `fringe drift ${span(bang)}`);
  assert.ok(span(turn)>38);
  for(let i=0;i<18;i++)r.step({...rest,gazeX:1},1/32,14+i/32,{avatar:1,eyeCorrection:1});
  assert.ok(r.pose.gazeX>.55);
});

// Interpolate the actual two triangles used by the WebGL renderer.
function sample(cols,rows,p){
  return (u,v)=>{
    const x=u*cols,y=v*rows,i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j;
    const bottom=a+b>1;
    const origin=bottom?p((i+1)/cols,(j+1)/rows):p(i/cols,j/rows);
    const right=p((i+1)/cols,j/rows),down=p(i/cols,(j+1)/rows);
    const axis=k=>origin[k]+(bottom?1-b:a)*(right[k]-origin[k])+(bottom?1-a:b)*(down[k]-origin[k]);
    return {x:axis('x'),y:axis('y')};
  };
}

test('Maltese eyes stay round, on their landmarks and clear of the temples during rapid turns',()=>{
  const r=new Rig(),settings={avatar:1,turn:100,sway:100,front:100,elastic:100,damping:0};
  const extremes=new Set();
  for(let n=0;n<160;n++){
    r.step({...rest,yaw:n<12?0:Math.sign(Math.sin(n/12)),roll:Math.sin(n/5),
      x:Math.cos(n/8),pitch:Math.sin(n/13),smile:1,joy:1},1/32,n/32,settings);
    if(Math.abs(r.yaw)>.95)extremes.add(Math.sign(r.yaw));
    let skin,hair;
    drawMaltese((key,w,h,p)=>{
      if(key==='dogFace')skin=sample(w,h,p);
      if(key==='fringe')hair=sample(w,h,p);
    },r,(x,y)=>r.head(x,y),true);
    const {eyes}=r.profile;
    for(const side of [-1,1]){
      const eye=(dx,dy=0)=>skin((250+side*(socketX+dx))/500,(socketY+dy)/540);
      const center=eye(0),marker=r.head(side<0?eyes.left:eyes.right,eyes.y);
      assert.ok(Math.hypot(center.x-marker.x,center.y-marker.y)<.5);
      const outward=p=>side*((p.x-center.x)*r.cos+(p.y-center.y)*r.sin);
      const down=p=>(p.y-center.y)*r.cos-(p.x-center.x)*r.sin;
      const h=eye(30),v=eye(0,30);
      assert.ok(outward(h)>24&&Math.abs(outward(h)-down(v))<.4);
      assert.ok(Math.abs(down(h))+Math.abs(outward(v))<.4);

      // Conservative inner edges of the bob and cheek at the eye line,
      // measured in the 560×598 fringe and 500×540 face textures.
      const temple=hair((280+side*179)/560,(socketY+79)/598);
      const cheek=skin((250+side*191)/500,socketY/540);
      const limit=Math.min(outward(temple),outward(cheek));
      const label='frame '+n+', side '+side;
      assert.ok(limit-outward(eye(lashReach))>2,'lash '+label);
      assert.ok(limit-outward(eye(whiteReach))>9,'eye white '+label);
    }
  }
  assert.equal(extremes.size,2);
});

test('Painted Maltese lashes and whites stay inside the tested envelope during a laugh',()=>{
  for(const i of [0,1])for(const shut of [0,.5,1]){
    const side=i?1:-1;
    let origin,scale=1,lash=0,white;
    const ctx=new Proxy({
      translate(x,y){origin??=[x,y];},
      scale(x){scale*=x;},
      moveTo(x){white??=side*x*scale;},
      quadraticCurveTo(cx,cy,x){lash=Math.max(lash,side*cx*scale,side*x*scale);}
    },{get:(o,k)=>o[k]??(()=>{})});
    puppyEye(ctx,{},{...rest,smile:1,joy:1,closedL:shut,closedR:shut},i,'upper');
    assert.deepEqual(origin,[250+side*socketX,socketY]);
    assert.ok(white>0&&white<=whiteReach);
    assert.ok(lash>white&&lash<=lashReach);
  }
});

test('Maltese eyelids clip both iris layers through a blink, even at full gaze',()=>{
  for(const i of [0,1])for(const gazeX of [-1,1])for(const shut of [0,.5,.9,1]){
    const stack=[],textures=[];
    let clips=[],path;
    const ctx=new Proxy({
      save(){stack.push(clips);},
      restore(){clips=stack.pop();},
      beginPath(){path='';},
      bezierCurveTo(){path='lid';},
      ellipse(){path='iris';},
      clip(){clips=[...clips,path];},
      createLinearGradient(){return {addColorStop(){}};},
      drawImage(name){
        assert.deepEqual(clips,['lid','iris']);
        textures.push(name);
      }
    },{get:(o,k)=>o[k]??(()=>{})});
    const pose={...rest,gazeX,gazeY:-gazeX,[i?'closedR':'closedL']:shut};
    puppyEye(ctx,{chestnut:'chestnut',ruby:'ruby'},pose,i,'iris');
    assert.deepEqual(textures,shut===1?[]:['chestnut','ruby']);
    assert.equal(stack.length,0);
  }
});

test('The chin follows the mouth and the nose leads both on either side of the turn',()=>{
  for(const side of [-1,1]){
    const rig=new Rig();
    let previous=0;
    for(let frame=0;frame<64;frame++){
      rig.step({...rest,yaw:side*Math.min(1,frame/38),roll:.5*side,pitch:.25},1/32,frame/32,{avatar:1,turn:70});
      let surface;
      drawMaltese((key,w,h,p)=>{
        if(key==='dogFace')surface=sample(w,h,p);
      },rig,(x,y)=>rig.head(x,y),true);
      const position=name=>{
        const [u,v]=rig.profile.face[name];
        const p=surface((250+(u-702)*.526)/500,(427+(v-925)*.526)/540);
        const anchor=rig.head(u,v);
        assert.ok(Math.hypot(anchor.x-p.x,anchor.y-p.y)<1.5,name);
        return side*((p.x-rig.origin.x)*rig.cos+(p.y-rig.origin.y)*rig.sin);
      };
      const nose=position('nose'),lips=position('mouth'),chin=position('chin');
      assert.ok(Math.abs(chin-previous)<2);
      if(Math.abs(rig.yaw)>.90){
        assert.ok(nose>lips+7&&lips>chin+7);
        assert.ok(chin>18&&chin<32);
      }
      previous=chin;
    }
    assert.ok(previous>18);
  }
});

test('The Maltese smile tapers from an open lash band to a lower crescent with two short outer tips',()=>{
  for(const i of [0,1]){
    let last;
    for(let n=0;n<=64;n++){
      const strokes=[];
      let path;
      const ctx=new Proxy({
        beginPath(){path=[];},
        moveTo(...p){path.push(p);},
        quadraticCurveTo(...p){path.push(p);},
        bezierCurveTo(...p){path.push(p);},
        fill(){strokes.push(path);}
      },{get:(obj,k)=>obj[k]??(()=>{})});
      const t=n/64;
      puppyEye(ctx,{},{...rest,smile:1,joy:1,closedL:t,closedR:t},i,'upper');
      const [band,...tips]=strokes;
      const mid=(start,y1,y2,end)=>(start+3*y1+3*y2+end)/8;
      const inner=band[1][5],outer=band[0][1];
      const lid=mid(outer,band[1][1],band[1][3],inner);
      const edge=mid(inner,band[2][1],band[2][3],band[2][5]);
      const width=lid-edge;
      assert.ok(width>6&&width<14);
      if(last!=null)assert.ok(Math.abs(last-width)<.25);
      last=width;
      if(n===0)assert.ok(width>12);
      if(n===64){
        assert.ok(width<8);
        assert.ok(inner-lid>15&&inner-lid<24);
        assert.equal(tips.length,2);
        for(const [root,tip] of tips){
          assert.ok(root[0]<-37);
          assert.ok(root[1]-tip[3]<8);
        }
      }
    }
  }
});
