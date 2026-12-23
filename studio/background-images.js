const maxBytes=20*1024*1024;
const invalid='JPG, PNG 또는 WebP 이미지 파일을 선택해 주세요.';
const tooLarge='한 변이 16,384px 이하이고 4천만 화소 이하인 이미지를 선택해 주세요.';
const fits=(w,h)=>w>0&&h>0&&w<=16384&&h<=16384&&w*h<=40_000_000;

// Inspect the encoded dimensions before asking the browser to allocate a
// bitmap. JPEG metadata can contain an unrelated, smaller thumbnail.
function header(bytes){
  const view=new DataView(bytes),length=bytes.byteLength;
  const u16=i=>view.getUint16(i),u32=i=>view.getUint32(i);
  if(u32(0)===0x89504e47&&u32(4)===0x0d0a1a0a&&u32(8)===13&&u32(12)===0x49484452&&length>=33)
    return ['image/png',u32(16),u32(20)];
  if(u16(0)===0xffd8){
    const data=new Uint8Array(bytes);
    let i=2;
    while(data[i]===0xff){
      while(data[i]===0xff)i++;
      const marker=data[i++],size=u16(i);
      if(size<2||i+size>length||marker===0xda||marker===0xd9)return;
      if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker)&&size>=8)
        return ['image/jpeg',u16(i+5),u16(i+3)];
      i+=size;
    }
  }
  if(u32(0)!==0x52494646||u32(8)!==0x57454250||view.getUint32(4,true)+8!==length)return;
  // WebP may have a VP8X canvas in front of a lossy or lossless frame.
  // Check both to prevent a tiny advertised canvas hiding a large frame.
  let canvas;
  const u24=i=>view.getUint16(i,true)+65536*view.getUint8(i+2);
  for(let i=12;i+8<=length;){
    const kind=u32(i),size=view.getUint32(i+4,true),p=i+8;
    if(p+size>length)return;
    let frame;
    if(kind===0x56503858&&i===12&&size===10){
      canvas=[1+u24(p+4),1+u24(p+7)];
      if(!fits(...canvas))return ['image/webp',...canvas];
    }else if(kind===0x56503820&&size>=10&&u24(p+3)===0x2a019d){
      frame=[view.getUint16(p+6,true)&16383,view.getUint16(p+8,true)&16383];
    }else if(kind===0x5650384c&&size>=5&&view.getUint8(p)===0x2f){
      const bits=view.getUint32(p+1,true);
      frame=[1+(bits&16383),1+((bits>>>14)&16383)];
    }else if(kind===0x414e4d46&&canvas&&size>=16){
      // Animated WebP is flattened to the first frame by createImageBitmap.
      if(1+u24(p+6)>canvas[0]||1+u24(p+9)>canvas[1])return;
      return ['image/webp',...canvas];
    }
    if(frame){
      if(canvas&&(canvas[0]!==frame[0]||canvas[1]!==frame[1]))return;
      return ['image/webp',...frame];
    }
    i=p+size+(size&1);
  }
}

async function encode(canvas,bitmap,limit,quality){
  const scale=Math.min(1,limit/Math.max(bitmap.width,bitmap.height));
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));
  canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext('2d',{alpha:false});
  ctx.fillStyle='#171a28';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  // Browsers without a WebP encoder return PNG. Never reuse the source
  // file, even when no resize was necessary, to discard its metadata.
  const save=type=>new Promise(resolve=>canvas.toBlob(resolve,type,quality));
  const blob=await save('image/webp')??await save('image/jpeg');
  if(!blob?.size||!['image/webp','image/png','image/jpeg'].includes(blob.type))throw Error();
  return blob;
}

export async function prepareBackground(file){
  if(!file?.size)throw Error(invalid);
  if(file.size>maxBytes)throw Error('20MB 이하의 이미지를 선택해 주세요.');
  let bytes,info;
  try{
    bytes=await file.arrayBuffer();
    if(bytes.byteLength===file.size)info=header(bytes);
  }catch{throw Error(invalid);}
  const type=file.type==='image/jpg'?'image/jpeg':file.type;
  if(!info||(type&&type!==info[0]))throw Error(invalid);
  if(!fits(info[1],info[2]))throw Error(tooLarge);
  let bitmap,canvas;
  try{
    // Hash the original bytes, as canvas encoders differ between devices.
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    const id=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    bitmap=await createImageBitmap(new Blob([bytes],{type:info[0]}),{imageOrientation:'from-image'});
    if(!fits(bitmap.width,bitmap.height))throw Error();
    canvas=document.createElement('canvas');
    const image=await encode(canvas,bitmap,3840,.91);
    const thumb=await encode(canvas,bitmap,240,.82);
    return {id,image,thumb};
  }catch{throw Error('이미지를 처리하지 못했어요. 다른 사진을 선택해 주세요.');}
  finally{
    bitmap?.close?.();
    if(canvas)canvas.width=canvas.height=1;
  }
}
