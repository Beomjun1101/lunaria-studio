import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareBackground} from '../studio/background-images.js';

// Minimal headers exercise the preflight separately from the native decoder.
function png(w,h){
  const b=Buffer.alloc(33);
  b.write('89504e470d0a1a0a0000000d49484452',0,'hex');
  b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);
  return b;
}
function jpeg(w,h){
  const frame=Buffer.from('ffc2000b080001000101011100','hex');
  frame.writeUInt16BE(h,5);frame.writeUInt16BE(w,7);
  // A misleading frame marker inside an APP1 block must be skipped.
  return Buffer.concat([Buffer.from('ffd8ffe1000fffc2000b080001000101011100','hex'),frame]);
}
function webp(w,h,format,extended=false){
  const data=Buffer.alloc(format==='VP8L'?6:10);
  if(format==='VP8L'){
    data[0]=0x2f;data.writeUInt32LE((w-1)|((h-1)<<14),1);
  }else{
    data.write('9d012a',3,'hex');data.writeUInt16LE(w,6);data.writeUInt16LE(h,8);
  }
  const size=Buffer.alloc(4);size.writeUInt32LE(format==='VP8L'?5:10);
  const canvas=Buffer.alloc(extended?18:0);
  if(extended){
    canvas.write('VP8X');canvas.writeUInt32LE(10,4);
    canvas.writeUIntLE(w-1,12,3);canvas.writeUIntLE(h-1,15,3);
  }
  const bytes=Buffer.concat([Buffer.from('RIFF0000WEBP'),canvas,Buffer.from(format),size,data]);
  bytes.writeUInt32LE(bytes.length-8,4);
  return bytes;
}
const file=(bytes,type='')=>new File([bytes],'private-image.jpg',{type});
function browser(t){
  const state={width:120,height:80,decoded:0,closed:0,draws:[],output:'image/webp'};
  const ctx={
    fillRect(...bounds){state.matte=[this.fillStyle,...bounds];},
    drawImage(source,...bounds){state.draws.push(bounds);assert.deepEqual(state.matte,['#171a28',...bounds]);}
  };
  const canvas={
    getContext(kind,options){assert.equal(kind,'2d');assert.equal(options.alpha,false);return ctx;},
    toBlob(done,type){
      const output=type==='image/jpeg'?state.fallback:state.output;
      done(output?new Blob(['reencoded'],{type:output}):null);
    }
  };
  const globals={
    document:{createElement:name=>{assert.equal(name,'canvas');return canvas;}},
    async createImageBitmap(source,options){
      state.decoded++;
      state.input=source;
      assert.equal(options.imageOrientation,'from-image');
      if(state.error)throw Error('private-image.jpg');
      return {width:state.width,height:state.height,close(){state.closed++;}};
    }
  };
  for(const [key,value] of Object.entries(globals)){
    const original=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key]);
  }
  state.canvas=canvas;
  return state;
}

test('Original bytes determine the ID, while rotated image and thumbnail are reencoded without filenames',async t=>{
  const state=browser(t);
  state.width=2800;state.height=5600;
  const bytes=jpeg(5600,2800);
  const result=await prepareBackground(file(bytes,'image/jpeg'));
  assert.deepEqual(Object.keys(result).sort(),['id','image','thumb']);
  assert.equal(result.id,createHash('sha256').update(bytes).digest('hex'));
  assert.match(result.id,/^[a-f0-9]{64}$/);
  assert.deepEqual(state.draws,[[0,0,1920,3840],[0,0,120,240]]);
  for(const blob of [result.image,result.thumb]){
    assert.equal(blob.type,'image/webp');
    assert.equal(await blob.text(),'reencoded');
    assert.equal(blob.name,undefined);
  }
  const second=await prepareBackground(new File([bytes],'renamed.jpeg'));
  assert.equal(result.id,second.id);
  assert.equal(state.closed,2);
  assert.equal(state.canvas.width,1);
});

test('PNG and lossy, lossless and extended WebP work without upscaling or relying on file extensions',async t=>{
  const state=browser(t);
  state.output='image/png';
  const ids=new Set();
  for(const bytes of [png(120,80),webp(120,80,'VP8 '),webp(120,80,'VP8L'),webp(120,80,'VP8L',true)]){
    const result=await prepareBackground(file(bytes));
    ids.add(result.id);
    assert.equal(result.image.type,'image/png');
    assert.deepEqual(state.draws.at(-1),[0,0,120,80]);
    assert.deepEqual(state.draws.at(-2),[0,0,120,80]);
  }
  assert.equal(ids.size,4);
  state.output=null;state.fallback='image/jpeg';
  const {image,thumb}=await prepareBackground(file(png(120,80)));
  assert.equal(image.type,'image/jpeg');
  assert.equal(thumb.type,'image/jpeg');
});

test('Reject invalid content, misleading MIME, excessive dimensions and size before decoding',async t=>{
  const state=browser(t);
  let read=false;
  await assert.rejects(prepareBackground({size:20*1024*1024+1,arrayBuffer(){read=true;}}),/20MB/);
  assert.equal(read,false);
  const clash=webp(9000,6000,'VP8L',true);
  clash.fill(0,24,30);
  for(const source of [
    file('<svg onload="test()"/>','image/png'),file(png(5,3),'image/jpeg'),
    file(png(5,3),'image/svg+xml'),file(''),file(png(5,3).subarray(0,20)),
    file(png(0,1)),file(png(16385,1)),file(png(0xffffffff,0xffffffff)),
    file(jpeg(8001,5000)),file(jpeg(10,10).subarray(0,17)),
    file(webp(8001,5000,'VP8 ')),file(webp(8001,5000,'VP8L')),file(clash)
  ])await assert.rejects(prepareBackground(source),/이미지/);
  assert.equal(state.decoded,0);
});

test('Decode and encode failures are sanitized and decoded resources are released',async t=>{
  const state=browser(t),input=file(png(120,80));
  state.error=true;
  await assert.rejects(prepareBackground(input),e=>/이미지/.test(e.message)&&!e.message.includes(input.name));
  state.error=false;
  state.output=null;
  await assert.rejects(prepareBackground(input),/이미지/);
  assert.equal(state.closed,1);
  assert.equal(state.canvas.height,1);
  state.width=20000;
  await assert.rejects(prepareBackground(input),/이미지/);
  assert.equal(state.closed,2);
});
