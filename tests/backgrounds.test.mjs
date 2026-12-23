import test from 'node:test';
import assert from 'node:assert/strict';
import {drawBackground} from '../studio/backgrounds.js';

test('Saved photos and video respect centered cover and contain for either orientation',()=>{
  for(const [iw,ih,fit,expected] of [
    [100,200,'cover',[0,-150,200,400]],
    [100,200,'contain',[75,0,50,100]],
    [400,100,'cover',[-100,0,400,100]],
    [400,100,'contain',[0,25,200,50]],
    [400,200,'cover',[0,0,200,100]],
    [400,200,'contain',[0,0,200,100]]
  ]){
    const image={naturalWidth:iw,naturalHeight:ih},calls=[];
    const ctx={
      fillRect(...bounds){calls.push([this.fillStyle,...bounds]);},
      drawImage(...args){calls.push(args);}
    };
    drawBackground(ctx,image,200,100,fit);
    assert.deepEqual(calls,[['#10142b',0,0,200,100],[image,...expected]]);
  }
});
