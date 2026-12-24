import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector} from '../studio/detector.js';
import {TongueSensor} from '../studio/tongue-sensor.js';
import {TongueTracker} from '../studio/camera.js';

// The entire fixture uses analytic colors in landmark coordinates.
// No camera, video, image, browser or DOM is involved.
function fixture({angle=0,width=640,height=480,size=72,cx=width/2,cy=height*.60,
  skin=[212,162,130],lip=[148,65,73],tint=[212,102,115],gap=8,thickness=4,
  protrusion=0,teeth=false,inside=false,disconnected=false,dim=1,insideTop=.55}={}){
  const k=size/32,c=Math.cos(angle),s=Math.sin(angle),edge=gap+thickness;
  const point=(x,y)=>({x:(cx+k*(c*x-s*y))/width,y:(cy+k*(s*x+c*y))/height,z:0});
  const points=[];
  for(const [id,x,y] of [[61,-16,3],[291,16,3],[13,0,0],[14,0,gap],[17,0,edge],
    [234,-45,-24],[454,45,-24],[362,8,-34],[263,22,-34],[33,-22,-34],[133,-8,-34]]){
    points[id]=point(x,y);
  }
  function pixel(x,y){
    const u=((x-cx)*c+(y-cy)*s)/k,v=((y-cy)*c-(x-cx)*s)/k;
    const ellipse=(w,top,bottom)=> (u/w)**2+((2*v-top-bottom)/(bottom-top))**2<1;
    let rgb=skin;
    if(ellipse(16,-4,edge))rgb=lip;
    if(ellipse(14,0,gap))rgb=[39,16,17];
    if(inside&&ellipse(9,gap*insideTop,gap))rgb=tint;
    if(teeth&&ellipse(11,0,gap*.56))rgb=[239,236,220];
    if(protrusion&&ellipse(8,2,edge+protrusion))rgb=tint;
    if(disconnected&&ellipse(8,edge+4,edge+14))rgb=tint;
    return [...rgb.map(channel=>channel*dim),255];
  }
  return {frame:{width,height,pixel},points};
}

function canvas(t,fail=false){
  const previous=globalThis.OffscreenCanvas;
  t.after(()=>{if(previous===undefined)delete globalThis.OffscreenCanvas;else globalThis.OffscreenCanvas=previous;});
  const audit={created:0,draws:[],clears:0,copies:[]};
  globalThis.OffscreenCanvas=class {
    constructor(width,height){
      audit.created++;audit.size=[width,height];
    }
    getContext(){
      let matrix,frame;
      return {
        setTransform(...args){matrix=args;},
        drawImage(src,...rect){frame=src;audit.draws.push(rect);},
        getImageData(x,y,w,h){
          if(fail)throw Error('readback blocked');
          const data=new Uint8ClampedArray(w*h*4);
          const [a,b,c,d,e,f]=matrix,det=a*d-b*c;
          for(let j=0;j<h;j++)for(let i=0;i<w;i++){
            const dx=x+i+.5-e,dy=y+j+.5-f;
            data.set(frame.pixel((d*dx-c*dy)/det,(a*dy-b*dx)/det),(j*w+i)*4);
          }
          audit.copies.push(data);
          return {data};
        },
        clearRect(...rect){frame=null;audit.reset=matrix;audit.clears++;audit.rect=rect;}
      };
    }
  };
  return audit;
}

function infer(d,{frame,points},t=0,hand=false,extra=[]){
  const face={faceLandmarks:[points],faceBlendshapes:[{categories:[{categoryName:'jawOpen',score:.3},...extra]}]};
  const mask=Array.from({length:21},(_,i)=>({x:.5+.002*(i%3),y:i===0?.46:i===9?.76:.6,z:0}));
  return d.infer(frame,t,{face,hands:{landmarks:hand?[mask]:[]}});
}

test('Mouth sampling is opt-in, bounded, cleared every frame and absent from visible nodes',t=>{
  const audit=canvas(t),d=new Detector(),mouth=fixture({protrusion:8});
  assert.equal(infer(d,mouth).tongueSignal,undefined);
  assert.equal(audit.created,0);
  d.setTongueEnabled(true);
  const measured=infer(d,mouth,40);
  assert.ok(measured.tongueSignal>.70);
  assert.equal(measured.tongue,0);
  assert.ok(!JSON.stringify(measured.nodes).includes('tongueSignal'));
  assert.deepEqual(audit.size,[40,36]);
  assert.ok(audit.draws[0][2]<100&&audit.draws[0][3]<100);
  assert.equal(audit.clears,1);
  assert.deepEqual(audit.rect,[0,0,40,36]);
  assert.deepEqual(audit.reset,[1,0,0,1,0,0]);
  assert.ok(audit.copies[0].every(channel=>channel===0));
  assert.equal(infer(d,mouth,80,true).tongueSignal,undefined);
  assert.equal(infer(d,fixture({gap:0}),120).tongueSignal,0);
  d.setTongueEnabled(false);
  assert.equal(infer(d,mouth,160).tongueSignal,undefined);
  assert.equal(audit.draws.length,1);
});

test('Optical protrusion remains distinguishable after rotation, exposure and orientation changes',t=>{
  canvas(t);
  const sensor=new TongueSensor(),clean=[],shallow=[],ordinary=[];
  const read=options=>{
    const {frame,points}=fixture(options);
    return sensor.sample(frame,points,{yaw:.20,pitch:-.17});
  };
  for(const angle of [-.46,0,.35])for(const width of [360,640])for(const dim of [.68,1])
    for(const skin of [[218,166,128],[97,64,46],[246,226,211]]){
      const base={angle,width,dim,skin,size:width===360?30:92};
      clean.push(read({...base,protrusion:8,teeth:true}));
      shallow.push(read({...base,protrusion:2}));
      for(const options of [{},{gap:17,teeth:true},{gap:15,inside:true},
        {gap:12,lip:[215,28,64],thickness:6},{disconnected:true},{gap:.35}]){
        ordinary.push(read({...base,...options}));
      }
    }
  assert.ok(clean.every(v=>v>.7&&v<=1));
  assert.ok(shallow.every(v=>v>.3&&v<.65));
  assert.ok(ordinary.every(v=>v>=0&&v<.3));
  for(const [label,items] of Object.entries({clean,shallow,ordinary}))
    t.diagnostic(label+' ('+items.length+') '+Math.min(...items).toFixed(3)+'–'+Math.max(...items).toFixed(3));
});

test('A visible tongue can trigger the uncalibrated tracker when the lower lip follows its tip',t=>{
  canvas(t);
  const sensor=new TongueSensor();
  function hold(options,offset){
    const {frame,points}=fixture(options);
    // Keep the actual pixels fixed. Only perturb the lower lip estimate.
    const shifted=fixture({...options,gap:options.gap+offset}).points;
    for(const id of [14,17])points[id]=shifted[id];
    const tracker=new TongueTracker(),pose={yaw:0,pitch:0,jaw:.4};
    for(let i=0;i<12;i++){
      const signal=sensor.sample(frame,points,pose);
      assert.ok(Number.isFinite(signal));
      tracker.sample(pose,signal,32*i);
    }
    return tracker.value;
  }
  for(const angle of [-.31,0,.24]){
    for(const offset of [6,7,8])
      assert.ok(hold({angle,gap:8,protrusion:8},offset)>.8);
    // During speech the lower lip can instead be underestimated. A tongue
    // still behind the teeth and a thick red lip must not become a gesture.
    for(const offset of [-4,-3,0]){
      assert.equal(hold({angle,gap:18,inside:true,teeth:true},offset),0);
      assert.equal(hold({angle,gap:12,lip:[215,28,64],thickness:6},offset),0);
    }
  }
});

test('A tip through barely parted lips reads even when a wide vowel exposes more pink',t=>{
  canvas(t);
  const sensor=new TongueSensor();
  const read=({shift=0,...options})=>{
    const {frame,points}=fixture(options);
    const moved=fixture({...options,gap:options.gap+shift}).points;
    for(const i of [14,17])points[i]=moved[i];
    return sensor.sample(frame,points,{yaw:0,pitch:0});
  };
  for(const angle of [-.22,.1])for(const size of [28,80]){
    const base={angle,size,dim:.77};
    // The jaw estimate can move the lower-lip landmarks up while someone
    // speaks or smiles, although the tongue stays completely behind the lip.
    const speech=read({...base,gap:19,inside:true,teeth:true,shift:-7});
    const smile=read({...base,gap:8,lip:[190,62,84],inside:true,shift:-3});
    const behind=read({...base,gap:16,inside:true,insideTop:.26});
    const faint=read({...base,gap:22,lip:[102,79,70],inside:true,insideTop:.26,shift:-7});
    const out=read({...base,gap:2,protrusion:7});
    const slight=read({...base,gap:4,protrusion:2});
    for(const v of [speech,smile,behind,faint])assert.ok(v>=0&&v<.21,'interior '+v);
    assert.ok(out>.8,'exposed tip '+out);
    assert.ok(slight>.32&&slight<out,'shallow tip '+slight);
    const pose={yaw:0,pitch:0,jaw:0},tracker=new TongueTracker();
    let time=0;
    const hold=score=>{
      for(let i=0;i<9;i++)tracker.sample(pose,score,time+=65);
      return tracker.value;
    };
    tracker.begin();hold(0);
    pose.jaw=.3;hold(speech);hold(slight);
    assert.ok(tracker.fitted);
    assert.ok(hold(out)>.92);
    assert.equal(hold(behind),0);
    for(const v of [speech,smile,faint])assert.equal(hold(v),0);
    assert.ok(hold(slight)>.85);
  }
});

test('A stationary tongue stays visible while the lip landmarks drift past its tip',t=>{
  canvas(t);
  const sensor=new TongueSensor();
  for(const protrusion of [4,6,8]){
    const tracker=new TongueTracker(),pose={yaw:.1,pitch:0,jaw:.22};
    const {frame,points}=fixture({gap:8,protrusion});
    let time=0;
    for(const offset of [0,protrusion+2]){
      const moved=fixture({gap:8+offset});
      for(const i of [14,17])points[i]=moved.points[i];
      const signal=sensor.sample(frame,points,pose);
      for(let i=0;i<32;i++){
        const value=tracker.sample(pose,signal,time+=32);
        if(offset)assert.ok(value>.60,'protrusion '+protrusion+' held at '+value);
      }
    }
    const back=fixture({gap:12,inside:true,teeth:true});
    const inside=sensor.sample(back.frame,back.points,pose);
    for(let i=0;i<10;i++)tracker.sample(pose,inside,time+=32);
    assert.ok(tracker.value<.02);
  }
});

test('Ambiguous evidence does not sample a clipped, masked, dark, tiny or turned face',t=>{
  const audit=canvas(t),sensor=new TongueSensor();
  for(const [options,pose] of [[{size:15},{}],[{cx:12},{}],[{cy:465},{}],[{},{mouthCovered:true}],
    [{},{yaw:.8}],[{},{pitch:-.84}]]){
    const {frame,points}=fixture({...options,protrusion:8});
    assert.equal(sensor.sample(frame,points,pose),undefined);
  }
  assert.equal(audit.draws.length,0);
  const {frame,points}=fixture({protrusion:8,dim:.08});
  assert.equal(sensor.sample(frame,points,{}),undefined);
  assert.equal(audit.clears,1);
  assert.ok(audit.copies[0].every(v=>!v));
});

test('Readback failure clears the crop and does not interrupt other tracking',t=>{
  const audit=canvas(t,true),d=new Detector(),mouth=fixture({protrusion:8});
  d.setTongueEnabled(true);
  for(const time of [0,40,80]){
    const result=infer(d,mouth,time);
    assert.equal(result.tongueUnavailable,true);
    assert.equal(result.tongueSignal,undefined);
    assert.ok(result.jaw>0&&result.nodes.face);
  }
  assert.equal(audit.clears,1);
  assert.equal(audit.draws.length,1);
  d.setTongueEnabled(false);
  assert.equal(infer(d,mouth,120).tongueUnavailable,undefined);
});

test('Unavailable optical sampling keeps independent blendshape input intact',t=>{
  const previous=globalThis.OffscreenCanvas;
  t.after(()=>{if(previous===undefined)delete globalThis.OffscreenCanvas;else globalThis.OffscreenCanvas=previous;});
  delete globalThis.OffscreenCanvas;
  const d=new Detector(),mouth=fixture();
  d.setTongueEnabled(true);
  let result;
  for(let n=0;n<10;n++)
    result=infer(d,mouth,40*n,false,[{categoryName:'tongueOut',score:.9}]);
  assert.equal(result.tongueUnavailable,true);
  assert.equal(result.tongueSignal,undefined);
  assert.ok(result.tongue>.95&&result.nodes.detail.tongue>.95);
});
