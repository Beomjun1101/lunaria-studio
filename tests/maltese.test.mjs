import test from 'node:test';
import assert from 'node:assert/strict';
import {paths} from '../studio/render.js';
import {maltesePaths,drawMaltese} from '../studio/maltese.js';
import {Rig,rest} from '../studio/physics.js';

test('Maltese assets are unique and in the authenticated model registry',()=>{
  assert.equal(new Set(Object.values(maltesePaths)).size,12);
  for(const [id,file] of Object.entries(maltesePaths)){
    assert.match(file,/^maltese\/[a-z]+$/);
    assert.equal(paths[id],file);
  }
});

test('Maltese hair and ears stay inside Cubism sampling bounds during head turns',()=>{
  const rig=new Rig();
  for(let i=0;i<60;i++){
    rig.step({...rest,yaw:Math.sin(i/10),roll:Math.cos(i/9)},1/32,i/32,{},[]);
    const head=(x,y)=>{
      assert.ok(x>=0&&x<=1378&&y>=0&&y<=1142);
      return rig.head(x,y);
    };
    const visit=(id,w,h,project)=>{
      for(let i=0;i<=w;i+=2)for(let j=0;j<=h;j+=2){
        const {x,y}=project(i/w,j/h);
        assert.ok(Number.isFinite(x+y),id);
      }
    };
    drawMaltese(visit,rig,head,false);
    drawMaltese(visit,rig,head,true);
  }
});

test('Shoulder-length Maltese hair retains a continuous mesh from crown through curled ends',()=>{
  const rear=(x,y)=>({x,y});
  drawMaltese((key,w,h,project)=>{
    assert.equal(key,'long');
    for(const u of [0,.5,1]){
      let prev=project(u,0);
      for(let row=1;row<=h;row++){
        const point=project(u,row/h);
        assert.ok(point.y>prev.y);
        prev=point;
      }
      assert.ok(prev.y>860&&prev.y<920);
    }
  },{rear},null,false);
});
