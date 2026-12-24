import assert from 'node:assert/strict';
import test from 'node:test';
import {Rig,rest} from '../studio/physics.js';
import {drawMaltese,makeMaltese} from '../studio/maltese.js';
import {puppyEye,puppyMouth,socketX,socketY} from '../studio/puppy-face.js';
import {proportions} from '../studio/proportions.js';

function skin(rig,puff){
  rig.pose.puff=puff;
  let mesh;
  drawMaltese((name,w,h,draw)=>{
    if(name==='dogFace')mesh={w,h,draw};
  },rig,rig.head.bind(rig),true);
  return mesh;
}

test('Maltese cheek pressure moves the lower silhouette but never the eyes, mouth centre or chin',()=>{
  const r=new Rig();
  r.step({...rest,smile:.72},1/32,0,{avatar:1});
  const base=skin(r,0).draw,full=skin(r,1).draw;
  for(const side of [-1,1]){
    const eye=(250+side*socketX)/500;
    assert.deepEqual(full(eye,socketY/540),base(eye,socketY/540));
    const u=.5+side*.295,v=426/540;
    const dx=side*(full(u,v).x-base(u,v).x);
    assert.ok(dx>12&&dx<24);
  }
  for(const y of [429,509])assert.deepEqual(full(.5,y/540),base(.5,y/540));
});

test('Puffed cheek mesh stays oriented on both sides during speech, winks and rapid turns',()=>{
  const r=new Rig();
  const area=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y);
  for(let i=0;i<128;i++){
    r.step({...rest,yaw:Math.sin(i/6),roll:Math.sin(i/10),pitch:Math.cos(i/9),
      closedL:i%2,closedR:1-i%2,smile:.87,jaw:i%2,joy:1},1/32,i/32,{avatar:1,turn:100});
    const {w,h,draw}=skin(r,1);
    let prev;
    for(let j=22;j<=h;j++){
      const row=Array.from({length:w+1},(_,x)=>draw(x/w,j/h));
      if(prev)for(let x=1;x<=w;x++){
        const a=prev[x-1],b=prev[x],c=row[x-1],d=row[x];
        assert.ok(area(a,b,c)>0&&area(d,c,b)>0);
      }
      prev=row;
    }
  }
});

const gradient=()=>({addColorStop(){}});
const paint=ops=>new Proxy({
  globalAlpha:1,createLinearGradient:gradient,createRadialGradient:gradient,...ops
},{get:(obj,key)=>obj[key]??(()=>{})});

test('Winks curl the closed lash without changing the other eye or binocular blinks',()=>{
  for(const i of [0,1]){
    const key=i?'closedR':'closedL';
    function trace(pose,index=i){
      const curves=[];
      puppyEye(paint({bezierCurveTo(...args){curves.push(args);}}),{},
        {...rest,smile:.72,...pose},index,'upper');
      return curves[0];
    }
    const wink=trace({[key]:1}),blink=trace({closedL:1,closedR:1});
    assert.ok(wink[1]<blink[1]-18);
    assert.deepEqual(trace({[key]:1},1-i),trace({},1-i));
    assert.deepEqual(trace({[key]:1,puff:1,tongue:1}),wink);
  }
});

test('An oblique lid narrows on the far side without flattening its iris',()=>{
  function measure(yaw,index){
    let scale=1,iris,lid;
    const stack=[];
    const c=paint({
      save(){stack.push(scale);},restore(){scale=stack.pop();},
      scale(s){scale*=s;},moveTo(x){lid??=Math.abs(x*scale);},
      drawImage(image,x,y,w){iris=Math.abs(w*scale);}
    });
    puppyEye(c,{},rest,index,'iris',yaw);
    assert.equal(stack.length,0);
    return {lid,iris};
  }
  for(const i of [0,1]){
    const side=i?1:-1;
    const front=measure(0,i),near=measure(-side,i),far=measure(side,i);
    assert.deepEqual(near,front);
    assert.ok(far.lid<front.lid*.93&&far.lid>front.lid*.80);
    assert.ok(Math.abs(far.iris-front.iris)<.001);
  }
});

test('Both whites retain a shaded corner that follows lateral gaze',()=>{
  for(const side of [0,1]){
    const lights=[];
    for(const gazeX of [-1,0,1]){
      puppyEye(paint({createRadialGradient(x){lights.push(x);return gradient();}}),{},
        {...rest,gazeX},side,'white');
    }
    const [left,centre,right]=lights;
    assert.ok((side?-1:1)*(right-left)>8);
    assert.ok(Math.abs(centre-(left+right)*.5)<1e-6);
  }
});

test('Quiet syllables clear the outline without raising the maximum illustrated opening',()=>{
  function aperture(jaw,round){
    let curves=[],h;
    const c=paint({
      beginPath(){curves=[];},
      bezierCurveTo(x,y){curves.push(y);},
      stroke(){if(curves.length===2)h=(curves[1]-curves[0])*.75;}
    });
    puppyMouth(c,{lip:{height:30,width:50}},{...rest,jaw,round,smile:.72});
    return h;
  }
  for(const round of [0,1]){
    assert.equal(aperture(0,round),0);
    assert.ok(aperture(.1,round)>7);
    let last=0;
    for(let i=1;i<=87;i++){
      const current=aperture(i/100,round);
      assert.ok(current>last);
      last=current;
    }
    assert.ok(Math.abs(last-.75*1.37*.87*(26+42*.87+9*round))<1e-6);
  }
});

test('The lip line persists while a puff purses the lips and a tongue rolls over them',()=>{
  const measure=pose=>{
    const strokes=[],alphaStack=[];
    let x;
    const ctx=paint({
      save(){alphaStack.push(this.globalAlpha);},
      restore(){this.globalAlpha=alphaStack.pop();},
      moveTo(a){x=a;},
      stroke(){strokes.push({width:Math.abs(x),alpha:this.globalAlpha});}
    });
    puppyMouth(ctx,{lip:{height:20,width:40}},{...rest,smile:.7,...pose});
    return strokes;
  };
  assert.ok(measure({puff:1})[0].width<measure({})[0].width*.55);
  for(const puff of [0,1]){
    let last;
    for(let n=0;n<=64;n++){
      const strokes=measure({puff,tongue:n/64,jaw:.12,closedR:1});
      const {width,alpha}=strokes[0];
      assert.equal(alpha,1);
      if(last)assert.ok(Math.abs(last-width)<1);
      if(n===64)assert.ok(strokes.some(s=>s.width>22&&s.width<width));
      last=width;
    }
  }
});

test('An extended tongue clears the lower lip and keeps both corners and the chin visible',()=>{
  const shape=proportions({mouthSize:1.2,faceWidth:1.1,faceHeight:.9});
  function trace(pose){
    const strokes=[],stack=[];
    let y=0,clipped=false,path;
    const ctx=paint({
      save(){stack.push([y,clipped]);},
      restore(){[y,clipped]=stack.pop();},
      translate(_,dy){y+=dy;},
      clip(){clipped=true;},
      moveTo(x,dy){path={radius:Math.abs(x),top:y+dy,bottom:y+dy};},
      bezierCurveTo(_a,b,_c,d,_e,f){path.bottom=Math.max(path.bottom,y+b,y+d,y+f);},
      stroke(){strokes.push({...path,clipped});}
    });
    puppyMouth(ctx,{lip:{width:100,height:20}},{...rest,...pose});
    assert.equal(stack.length,0);
    return strokes;
  }
  assert.equal(trace({smile:1}).length,1);
  for(const smile of [0,.72,1])for(const jaw of [.12,.55,1]){
    let last;
    for(let i=1;i<=64;i++){
      const [lip,tip]=trace({tongue:i/64,jaw,smile,round:.55});
      assert.equal(tip.clipped,false);
      // Keep the stroke clear of the chin anchor at y=509, even if
      // a raw test pose opens wider than the rig's .87 speech limit.
      assert.ok(429+(tip.bottom-429)*shape.mouthY+4<509);
      if(last)assert.ok(Math.abs(tip.bottom-last)<2.5);
      if(i===64){
        assert.ok(tip.bottom-lip.bottom>30);
        assert.ok(tip.radius<lip.radius*.75);
        assert.ok(tip.bottom-tip.top>tip.radius*1.6);
      }
      last=tip.bottom;
    }
  }
});

test('An object-pose thumbnail paints into its own scratch buffer, never the live texture',t=>{
  const canvas=()=>{
    const images=[],surface={images};
    const ctx=paint({canvas:surface,drawImage(image){images.push(image);},
      getImageData(){return {data:[]};}});
    surface.getContext=()=>ctx;
    return surface;
  };
  const saved={document:globalThis.document,Path2D:globalThis.Path2D};
  t.after(()=>{
    for(const [key,old] of Object.entries(saved)){
      if(old===undefined)delete globalThis[key];
      else globalThis[key]=old;
    }
  });
  globalThis.document={createElement:canvas};
  globalThis.Path2D=class {};
  const parts={lip:{height:20,width:40},ruby:{}};
  const dog=makeMaltese(parts),target=canvas();
  dog.paint({...rest,smile:.72});
  const draws=dog.face.images.length;
  dog.thumbnail(target,{closedL:1,puff:1});
  assert.equal(dog.face.images.length,draws);
  assert.ok(!target.images.includes(dog.face));
  assert.equal(target.images[1].images.filter(image=>image===parts.ruby).length,1);
});
