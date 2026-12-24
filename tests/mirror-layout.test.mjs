import test from 'node:test';
import assert from 'node:assert/strict';
import {mirrorFrame} from '../studio/game-overlay.js';
import {projection} from '../studio/render.js';

const near=(actual,expected,epsilon)=>assert.ok(Math.abs(actual-expected)<=epsilon,
  'expected '+expected+' ± '+epsilon+', received '+actual);

test('Rightmost placement is anchored to the physical monitor, independent of sidebar and Dock',()=>{
  const settings={avatar:1,placeX:1,placeY:1.062,placeSize:.94};
  const screen={width:1440,height:900,availWidth:1440,availHeight:782};
  const a=mirrorFrame(1080,812,screen,settings,projection);
  const b=mirrorFrame(1440,812,screen,settings,projection);
  assert.deepEqual(a,b);
  const {viewport:v,width,layout:l}=a;
  near(l.x+(v.x+552*v.scale)*l.w/width,1-.353*.94*502/1440/1.6,.001);
  near(l.x+l.w,1,1e-7);
  near(l.y+l.h,1,1e-7);
  near(l.aspect,1.6,1e-7);
});

test('Crop and viewport preserve the studio anchor, scale and waist to within one source pixel',()=>{
  const screens=[[1920,1080],[1440,875],[1080,1920],[3440,1440]];
  const stages=[[1920,1080],[824,760],[390,620]];
  for(const [availWidth,availHeight] of screens)for(const [w,h] of stages)
  for(const [placeX,placeY] of [[.922,1.072],[0,0],[.38,.81],[1,1.2],[.5,1]])
  for(const placeSize of [.35,1,1.118,2.5])for(const wideArms of [false,true]){
    const settings={placeX,placeY,placeSize,wideArms};
    const screen={availWidth,availHeight};
    const p=projection(w,h,{broadcast:true},settings);
    const {layout:a,width,height,viewport:v}=mirrorFrame(w,h,screen,settings,projection);
    assert.ok(a.x>=0&&a.y>=0&&a.w>0&&a.h>0&&a.x+a.w<=1+1e-10&&a.y+a.h<=1+1e-10);
    assert.ok(width>0&&width<=1280&&height>0&&height<=1280&&width*height<=1048576);
    near(a.aspect,availWidth/availHeight,1e-8);
    near(a.x+(v.x+552*v.scale)*a.w/width,(p.x+552*p.scale)/w,a.w/width);
    near(a.y+(v.y+1440*v.scale)*a.h/height,(p.y+1440*p.scale)/h,a.h/height);
    near(a.y+v.y*a.h/height,p.y/h,a.h/height);
    near(a.h/height*v.scale*1440,p.scale*1440/h,a.h/height);
    const eco=mirrorFrame(w,h,screen,{...settings,eco:1,emotion:48,sway:0,accessory:2},projection);
    assert.deepEqual(eco.layout,a);
    assert.ok(eco.width<=width&&eco.height<=height);
  }
});

test('At a constant aspect ratio the physical screen resolution never changes placement',()=>{
  const settings={placeX:.38,placeY:.76,placeSize:1.5};
  const frame=(w,h)=>mirrorFrame(960,540,{availWidth:w,availHeight:h},settings,projection);
  assert.deepEqual(frame(3840,2160).layout,frame(1280,720).layout);
});

test('Tiny placements cap the encoding cost without changing their screen size',()=>{
  const screen={availWidth:1920,availHeight:1080};
  const {width,height,layout}=mirrorFrame(824,760,screen,
    {placeX:.5,placeY:1,placeSize:.35},projection);
  assert.ok(width<=2*layout.w*screen.availWidth+1);
  assert.ok(height<=2*layout.h*screen.availHeight+1);
  assert.ok(width*height<100000);
});

test('Hiding the studio sidebar does not resize or move the mirrored portrait at a safe anchor',()=>{
  const screen={availWidth:1920,availHeight:1080};
  const settings={placeX:.58,placeY:.82,placeSize:1.118};
  const obs=projection(1920,1080,{broadcast:true},settings);
  for(const wideArms of [false,true])for(const [w,h] of [[1080,812],[1440,812],[820,730],[1920,1080]]){
    const {layout,width,height,viewport:v}=mirrorFrame(w,h,screen,{...settings,wideArms},projection);
    near(layout.h/height*v.scale,obs.scale/1080,1e-9);
    near(layout.x+(v.x+552*v.scale)*layout.w/width,(obs.x+552*obs.scale)/1920,1e-9);
    near(layout.y+(v.y+1440*v.scale)*layout.h/height,(obs.y+1440*obs.scale)/1080,1e-9);
  }
});

test('Tiny mirrored portraits retain native detail and normal portraits retain the full encoder budget',()=>{
  const screen={availWidth:1920,availHeight:1080};
  for(const [w,h] of [[824,760],[1920,1080]]){
    const frame=placeSize=>mirrorFrame(w,h,screen,{placeX:.5,placeY:1,placeSize},projection);
    const tiny=frame(.35);
    assert.ok(tiny.width*tiny.height<100000);
    assert.ok(tiny.width>=tiny.layout.w*screen.availWidth);
    assert.ok(tiny.height>=tiny.layout.h*screen.availHeight);
    near(frame(1).viewport.scale*1440,645,1);
  }
});

test('Adaptation under load reduces only the texture size, preserving the physical avatar',()=>{
  const settings={placeX:.922,placeY:1.072,placeSize:1.118};
  const frame=q=>mirrorFrame(1080,810,{availWidth:1920,availHeight:1080},settings,projection,q);
  const a=frame(1),b=frame(.65);
  assert.deepEqual(a.layout,b.layout);
  assert.ok(b.width*b.height<a.width*a.height*.44);
  const anchor=f=>[(f.viewport.x+552*f.viewport.scale)/f.width,
    (f.viewport.y+1440*f.viewport.scale)/f.height,f.viewport.scale/f.height];
  anchor(a).forEach((value,i)=>near(value,anchor(b)[i],1e-8));
});
