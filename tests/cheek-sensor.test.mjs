import test from 'node:test';
import assert from 'node:assert/strict';
import {CheekSensor} from '../studio/cheek-sensor.js';

// Generated colours only. The mesh is deliberately identical for neutral
// and puffed cheeks, as can occur with webcam face landmark regression.
function fixture({angle=0,span=160,width=640,height=480,x=width/2,y=height*.42,
  left=0,right=left,skin=[212,162,130],room=[68,79,95],exposure=1,
  gap=.005,video=false,flat=false,missing=false}={}){
  const points=[],c=Math.cos(angle),s=Math.sin(angle);
  for(const [id,u,v] of [[127,-.5,-.05],[356,.5,-.05],[234,-.5,.05],[454,.5,.05],[13,0,.36],[14,0,.36+gap]]){
    points[id]={x:(x+span*(c*u-s*v))/width,y:(y+span*(s*u+c*v))/height};
  }
  const pixel=(i,j)=>{
    const u=((i-x)*c+(j-y)*s)/span,v=((j-y)*c-(i-x)*s)/span;
    const edge=.45-.34*(v-.33)+(u<0?left:right);
    const mix=flat||missing&&u>0?0:Math.min(1,Math.max(0,(Math.abs(u)-edge)*span*.66+.5));
    const shade=1-.34*(Math.abs(u)-.25);
    return [...skin.map((ch,n)=>((1-mix)*ch*shade+mix*room[n])*exposure),255];
  };
  return {points,frame:video?{videoWidth:width,videoHeight:height,pixel}:{width,height,pixel}};
}

function mockCanvas(t,fail=false){
  const original=globalThis.OffscreenCanvas;
  t.after(()=>{if(original===undefined)delete globalThis.OffscreenCanvas;else globalThis.OffscreenCanvas=original;});
  const audit={draws:[],clears:0,buffers:[]};
  globalThis.OffscreenCanvas=class {
    constructor(w,h){audit.size=[w,h];}
    getContext(){
      let matrix,frame;
      return {
        setTransform(...args){matrix=args;},
        drawImage(src,...rect){frame=src;audit.draws.push(rect);},
        getImageData(x,y,w,h){
          if(fail)throw Error('readback unavailable');
          const data=new Uint8ClampedArray(w*h*4);
          const [a,b,c,d,e,f]=matrix,det=a*d-b*c;
          for(let row=0;row<h;row++)for(let col=0;col<w;col++){
            const dx=x+col+.5-e,dy=y+row+.5-f;
            const u=(d*dx-c*dy)/det,v=(a*dy-b*dx)/det;
            const [l,top,sw,sh]=audit.draws.at(-1);
            if(u>=l&&u<l+sw&&v>=top&&v<top+sh)data.set(frame.pixel(u,v),(row*w+col)*4);
          }
          audit.buffers.push(data);
          return {data};
        },
        clearRect(...rect){frame=null;audit.rect=rect;audit.clears++;audit.reset=matrix;}
      };
    }
  };
  return audit;
}

function sample(sensor,options,pose={}){
  const {frame,points}=fixture(options);
  return sensor.sample(frame,points,{yaw:.03,pitch:.01,round:.9,smile:.01,jaw:0,...pose});
}

test('Both contours widen despite fixed landmarks, strong pucker and varied camera conditions',t=>{
  mockCanvas(t);
  const sensor=new CheekSensor(),rest=[],puffed=[];
  for(const angle of [-.36,0,.42])for(const span of [86,165,256])
    for(const exposure of [.67,1])for(const skin of [[212,162,130],[98,73,49],[242,218,206]])
      for(const room of [[38,36,32],[168,186,225]]){
        const options={span,angle,exposure,skin,room,video:span===86};
        rest.push(sample(sensor,options));
        puffed.push(sample(sensor,{...options,left:.032,right:.029}));
      }
  assert.ok(rest.every(v=>Math.abs(v-.45)<.006));
  assert.ok(puffed.every((v,i)=>v-rest[i]>.022&&v-rest[i]<.036));
  for(const [label,levels] of [['rest',rest],['puffed',puffed]])
    t.diagnostic(label+' ('+levels.length+') '+Math.min(...levels).toFixed(4)+'–'+Math.max(...levels).toFixed(4));
});

test('One-sided changes, unobservable contours, speech, turn and smile cannot substitute for a puff',t=>{
  mockCanvas(t);
  const sensor=new CheekSensor(),base=sample(sensor,{});
  for(const options of [{left:.044,right:0},{right:.04}])
    assert.ok(Math.abs(sample(sensor,options)-base)<.004);
  for(const options of [{right:.09},{span:57},{angle:.75},{gap:.12},{x:56},
    {flat:true},{missing:true},{exposure:.09}]){
    assert.equal(sample(sensor,options),undefined);
  }
  for(const pose of [{jaw:.3},{smile:.6},{mouthCovered:true},{eyeCovered:true},
    {occluded:true},{yaw:.42},{pitch:-.65}])assert.equal(sample(sensor,{left:.04},pose),undefined);
});

test('Transient cheek strips are small, cleared on both sides and released when disabled',t=>{
  const audit=mockCanvas(t),sensor=new CheekSensor();
  assert.ok(Number.isFinite(sample(sensor,{span:128})));
  assert.deepEqual(audit.size,[48,24]);
  assert.equal(audit.draws.length,2);
  assert.ok(audit.draws.every(([, ,w,h])=>w<=48&&h<=24));
  assert.ok(audit.buffers.every(buf=>buf.every(v=>v===0)));
  assert.equal(audit.clears,2);
  assert.deepEqual(audit.rect,[0,0,48,24]);
  assert.deepEqual(audit.reset,[1,0,0,1,0,0]);
  sensor.dispose();
  assert.equal(sample(sensor,{}),undefined);
  assert.equal(audit.draws.length,2);
});

test('Missing canvas or denied readback leaves normal face processing available',t=>{
  const audit=mockCanvas(t,true),sensor=new CheekSensor();
  assert.equal(sample(sensor,{}),undefined);
  assert.equal(sensor.unavailable,true);
  assert.equal(sample(sensor,{}),undefined);
  assert.equal(audit.clears,1);
  delete globalThis.OffscreenCanvas;
  const unsupported=new CheekSensor();
  assert.equal(unsupported.unavailable,true);
  assert.equal(sample(unsupported,{}),undefined);
});
