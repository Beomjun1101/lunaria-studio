// The decoder owns a single outstanding read. A completed frame replaces
// the previous one (including transparent pixels) in one paint operation.
const canvas=document.querySelector('canvas');
const ctx=canvas.getContext('2d');
async function display(){
  ctx.globalCompositeOperation='copy';
  for(;;){
    const response=await fetch('frame',{cache:'no-store',credentials:'omit',redirect:'error'});
    if(!response.ok)return;
    const image=await createImageBitmap(await response.blob());
    if(canvas.width!==image.width||canvas.height!==image.height){
      canvas.width=image.width;
      canvas.height=image.height;
      ctx.globalCompositeOperation='copy';
    }
    ctx.drawImage(image,0,0);
    image.close();
  }
}
display().catch(()=>{}).finally(()=>ctx.clearRect(0,0,canvas.width,canvas.height));
