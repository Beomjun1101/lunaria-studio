// OBS browser source. No media capture API, device, audio or storage.
const canvas=document.querySelector('canvas');
const ctx=canvas.getContext('2d');
const clear=()=>ctx.clearRect(0,0,canvas.width,canvas.height);
async function display(){
  let last=0,timer;
  for(;;){
    let image;
    try{
      const response=await fetch('frame',{credentials:'omit',redirect:'error',cache:'no-store',
        headers:{'X-Last-Frame':String(last)},signal:AbortSignal.timeout(1800)});
      if(response.status===204){clear();continue;}
      if(!response.ok)throw Error('Frame unavailable');
      const {x,y,w,h,aspect}=JSON.parse(response.headers.get('X-Layout'));
      image=await createImageBitmap(await response.blob());
      const width=canvas.width,height=canvas.height;
      const unit=Math.min(height,width/(w*aspect));
      const wide=Math.round(unit*aspect*w),high=Math.round(unit*h);
      // Preserve edge anchoring when the monitor is 16:10 and OBS is 16:9.
      const left=x+w>=.99999&&x>0?width-wide:x<=.00001&&w<1?0:
        Math.max(0,Math.min(width-wide,Math.round((x+w/2)*width-wide/2)));
      const bottom=Math.min(height,Math.max(high,Math.round((y+h)*height)));
      clear();
      ctx.drawImage(image,left,bottom-high,wide,high);
      last=Number(response.headers.get('X-Frame'));
      clearTimeout(timer);
      timer=setTimeout(clear,1200);
    }catch{
      clear();
      await new Promise(resolve=>setTimeout(resolve,300));
    }finally{image?.close();}
  }
}
display().catch(clear);
