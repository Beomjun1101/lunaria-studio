import test from 'node:test';
import assert from 'node:assert/strict';
import {paintPingFace} from '../studio/ping-face.js';
import {avatars} from '../studio/avatars.js';
import {express,rest} from '../studio/physics.js';
import {proportions} from '../studio/proportions.js';

// Inspect transformed paths so a reflected tooth, swapped wink or missing
// clip cannot pass merely because the correct paint was picked.
function inspect(pose,settings){
  const teeth=[],irises=[],stack=[];
  let frame={x:0,y:0,sx:1,sy:1,depth:0},path=[];
  const point=(x,y)=>{
    assert.ok(Number.isFinite(x)&&Number.isFinite(y));
    return [frame.x+x*frame.sx,frame.y+y*frame.sy];
  };
  const gradient=()=>({addColorStop(){}});
  const c={
    globalAlpha:1,save(){stack.push({...frame,alpha:this.globalAlpha});},
    restore(){frame=stack.pop();this.globalAlpha=frame.alpha;},
    translate(x,y){[frame.x,frame.y]=point(x,y);},
    scale(sx,sy){frame.sx*=sx;frame.sy*=sy;},
    rotate(){},clip(){frame.depth++;},
    createLinearGradient:gradient,createRadialGradient:gradient,
    beginPath(){path=[];},closePath(){},stroke(){},fillRect(){},
    moveTo(x,y){path.push(point(x,y));},lineTo(x,y){this.moveTo(x,y);},
    quadraticCurveTo(a,b,x,y){path.push(point(a,b),point(x,y));},
    bezierCurveTo(a,b,d,e,x,y){path.push(point(a,b),point(d,e),point(x,y));},
    ellipse(x,y,w,h){
      assert.ok(w>=0&&h>=0);
      if(w===57&&h===62)irises.push({center:point(x,y),depth:frame.depth,w:w*frame.sx,h:h*frame.sy});
    },
    fill(){if(this.fillStyle==='#fff9fc')teeth.push({path,depth:frame.depth});}
  };
  paintPingFace(c,{...rest,...pose},null,proportions(settings));
  assert.equal(stack.length,0);
  assert.equal(c.globalAlpha,1);
  return {teeth,irises};
}

test('Pingttuk has only one canine, on her own left, entirely inside the lip mask',()=>{
  const mid=avatars.pingttuk.face.mouth[0];
  for(const style of ['happy','wink','pout','surprise','sad','sleepy']){
    const preset=express(rest,style);
    for(const jaw of [0,.025,.08,.2,.36,.55,.88,1]){
      const {teeth}=inspect({...preset,jaw,joy:style==='happy'?1:0},{mouthSize:1.2,faceWidth:.9});
      assert.equal(teeth.length,jaw?1:0);
      for(const tooth of teeth){
        assert.equal(tooth.depth,1);
        assert.ok(tooth.path.length>2&&tooth.path.every(([x])=>x>mid));
      }
    }
  }
});

test('Pingttuk clips both irises, winks on either side and never squashes the pupils mid-blink',()=>{
  const {eyes}=avatars.pingttuk;
  for(const side of ['closedL','closedR']){
    for(const gazeX of [-1,0,1]){
      const {irises}=inspect({[side]:1,gazeX});
      assert.equal(irises.length,1);
      const x=side==='closedL'?eyes.right:eyes.left;
      assert.ok(Math.abs(irises[0].center[0]-x)<24);
      for(const shut of [0,.2,.5,.98,1]){
        const {irises}=inspect({gazeX,yaw:-gazeX,closedL:shut,closedR:shut,smile:.75,puff:1});
        assert.equal(irises.length,shut===1?0:2);
        for(const iris of irises){
          assert.equal(iris.depth,1);
          assert.deepEqual([iris.w,iris.h],[57,62]);
        }
      }
    }
  }
});
