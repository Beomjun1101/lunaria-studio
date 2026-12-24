// Input is one isolated avatar bitmap. No camera, page, or network access
// is needed. Retain only the working surface between captures.
let surface,ctx;
self.onmessage=async({data:{bitmap,id}})=>{
  try{
    if(!surface||surface.width!==bitmap.width||surface.height!==bitmap.height){
      surface=new OffscreenCanvas(bitmap.width,bitmap.height);
      ctx=surface.getContext('2d',{alpha:true,willReadFrequently:true});
      ctx.globalCompositeOperation='copy';
    }
    ctx.drawImage(bitmap,0,0);
    const blob=await surface.convertToBlob({type:'image/png'});
    self.postMessage({id,blob});
  }catch{
    self.postMessage({id,blob:null});
  }finally{bitmap.close();}
};
