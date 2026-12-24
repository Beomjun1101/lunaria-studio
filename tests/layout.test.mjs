import test from 'node:test';
import assert from 'node:assert/strict';
import {projection} from '../studio/render.js';

const near=(actual,expected,tolerance=1e-8)=>
  assert.ok(Math.abs(actual-expected)<tolerance,`${actual} vs ${expected}`);
const scene={broadcast:true,zoom:1,x:0,y:0};

test('OBS anchors the portrait to the bottom right at every 16:9 resolution',()=>{
  for(const w of [1280,1920,2560,3840]){
    const h=w*9/16;
    const {x,y,scale}=projection(w,h,scene,{position:7});
    near((x+552*scale)/w,.922);
    near((x+52*scale)/w,.853,.001);
    near((x+1052*scale)/w,.991,.001);
    near(y/h,.647,.001);
    near(y+1440*scale,h);
  }
});

test('The native transparent window is already positioned and sized',()=>{
  for(const [w,h] of [[337,475],[500,704],[620,880],[180,255],[260,330]]){
    const local=projection(w,h,{desktop:true},{});
    near(local.x+552*local.scale,w/2);
    near(local.y+1200*local.scale,h);
    assert.ok(local.y-110*local.scale>=0);
    assert.ok(770*local.scale>w*.70&&770*local.scale<w*.85);
  }
});

test('Wide reach leaves room for hands on either side without shifting the anchor',()=>{
  for(const [w,h] of [[1920,1080],[1080,1920],[2560,1080],[440,381]]){
    for(const desktop of [true,false]){
      const {scale,x,y}=projection(w,h,{desktop,broadcast:!desktop},{wideArms:true});
      const center=x+scale*552;
      near(center/w,desktop ? .5 : .922);
      assert.ok(center-1250*scale>=-1e-8);
      assert.ok(center+1250*scale<=w+1e-8);
      near(y+1440*scale,h);
    }
  }
});

test('Manual pan and zoom use canvas coordinates, position uses avatar height',()=>{
  const w=1920,h=1080;
  const base=projection(w,h,scene,{});
  const drag=projection(w,h,{...scene,x:-.2,y:.05,zoom:1.3},{position:17});
  near(drag.scale,base.scale*1.3);
  near(drag.x+552*drag.scale,w*(.922-.2));
  near(drag.y+1440*drag.scale,h*(1.05+.1*.353));
});

test('Zooming out and dragging up cannot expose the lower edge of the torso',()=>{
  for(const mode of [{},{desktop:true},{broadcast:true}]){
    const {y,scale}=projection(1920,1080,{...mode,zoom:.75,x:0,y:-.4},{position:7});
    near(y+(mode.desktop?1200:1440)*scale,1080);
    assert.ok(y>=0);
  }
});

test('At every pan limit keep the head visible, even on narrow windows and close-ups',()=>{
  for(const [w,h] of [[1920,1080],[440,380],[320,720],[2560,900]]){
    for(const mode of [{},{desktop:true},{broadcast:true}]){
      for(const zoom of [.75,1,1.3,2.25])for(const wideArms of [false,true]){
        for(const dx of [-.42,.42])for(const [dy,position] of [[-.4,-5],[.43,22]]){
          const {x,y,scale}=projection(w,h,{...mode,x:dx,y:dy,zoom},{position,wideArms});
          assert.ok(y>=-1e-8 && y+610*scale<=h+1e-8);
          assert.ok(y+1440*scale>=h-1e-8);
          const center=x+552*scale;
          assert.ok(center-350*scale>=-1e-8 && center+350*scale<=w+1e-8);
        }
      }
    }
  }
});

test('Studio editing retains the original centered projection',()=>{
  for(const wideArms of [true,false]){
    const w=1320,h=960;
    const {scale,x,y}=projection(w,h,{zoom:1,x:0,y:0},{wideArms});
    near(scale,Math.min(w/(wideArms?2500:1086),h/1525));
    near(x+552*scale,w*.5);
    near(y+1440*scale,h+.07*Math.min(h,1525*scale));
  }
});

test('Broadcast placement uses the same fractional anchor at different output resolutions',()=>{
  const settings={placeX:.38,placeY:.76,placeSize:1.5};
  for(const w of [960,1920,3840]){
    const h=w*9/16;
    const base=projection(w,h,scene,{});
    const {x,y,scale}=projection(w,h,scene,settings);
    near(x+552*scale,.38*w);
    near(y+1440*scale,.76*h);
    near(scale,1.5*base.scale);
    assert.deepEqual(projection(w,h,scene,{placeX:.922,placeY:1,placeSize:1}),base);
    assert.deepEqual(projection(w,h,{desktop:true},settings),projection(w,h,scene,settings));
  }
});

test('Reflowing the studio or enabling wide reach preserves the slider height on every broadcast surface',()=>{
  for(const [w,h] of [[1080,812],[1440,812],[820,730],[1920,1080],[3440,1440]]){
    for(const mode of [scene,{desktop:true}])for(const wideArms of [false,true]){
      for(const placeSize of [.35,1,1.118,1.5]){
        const settings={placeX:.5,placeY:.81,placeSize,wideArms};
        const {x,y,scale}=projection(w,h,mode,settings);
        near(1440*scale/h,.353*placeSize);
        near((x+552*scale)/w,.5);
        near((y+1440*scale)/h,.81);
      }
    }
  }
});

test('Wide reach shifts an off-centre anchor inward before reducing scale to the physical width',()=>{
  for(const [w,h] of [[1920,1080],[1080,812],[390,620],[320,900]]){
    for(const placeX of [0,.922,1])for(const placeSize of [.35,1.118,2.5]){
      const settings={placeX,placeY:1.072,placeSize,wideArms:true};
      const {x,y,scale}=projection(w,h,scene,settings);
      const center=x+552*scale;
      near(scale,Math.min(.353*placeSize*h/1440,w/2500));
      near(center,Math.max(1250*scale,Math.min(w-1250*scale,placeX*w)));
      assert.ok(y>=-1e-8&&y+610*scale<=h+1e-8);
      const regular=projection(w,h,scene,{...settings,wideArms:false});
      near(regular.scale,Math.min(.353*placeSize*h/1440,w/700));
    }
  }
});
