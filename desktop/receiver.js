// The decoder owns a single outstanding read. A completed frame replaces
// the previous one (including transparent pixels) in one paint operation.
const canvas=document.querySelector('canvas');
const ctx=canvas.getContext('2d');
async function display(){
  ctx.globalCompositeOperation='copy';
  let failures=0;
  for(;;){
    let image;
    try{
      const response=await fetch('frame',{cache:'no-store',credentials:'omit',redirect:'error'});
      if(!response.ok){
        if(response.status<500)return;
        throw Error('Temporary frame transport error');
      }
      image=await createImageBitmap(await response.blob());
      if(canvas.width!==image.width||canvas.height!==image.height){
        canvas.width=image.width;
        canvas.height=image.height;
        ctx.globalCompositeOperation='copy';
      }
      ctx.drawImage(image,0,0);
      failures=0;
    }catch{
      // Keep the previous image visible while recovering. The next
      // request receives only the latest image, never a replay queue.
      if(failures>=6)return;
      await new Promise(resolve=>setTimeout(resolve,32*2**failures++));
    }finally{image?.close();}
  }
}
display().catch(()=>{}).finally(()=>ctx.clearRect(0,0,canvas.width,canvas.height));
