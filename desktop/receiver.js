// The decoder owns a single outstanding read. A completed frame replaces
// the previous one (including transparent pixels) in one paint operation.
const canvas=document.querySelector('canvas');
const ctx=canvas.getContext('2d');
let stale;
const clear=()=>ctx.clearRect(0,0,canvas.width,canvas.height);
async function display(){
  ctx.globalCompositeOperation='copy';
  let failures=0,connected=false,painted=false;
  for(;;){
    let image;
    try{
      // A lost long poll must not occupy the only read slot indefinitely.
      const signal=globalThis.AbortSignal?.timeout?.(connected?1800:4000);
      // Only acknowledge a decoded and drawn frame, never just a connected
      // socket. The acknowledgment stays inside this read-only session.
      const response=await fetch('frame',{cache:'no-store',credentials:'omit',redirect:'error',signal,
        headers:painted?{'X-Lunaria-Painted':'1'}:{}});
      if(!response.ok){
        if(response.status<500&&response.status!==408&&response.status!==429)return;
        throw Error('Temporary frame transport error');
      }
      connected=true;
      image=await createImageBitmap(await response.blob());
      if(signal?.aborted)continue;
      if(canvas.width!==image.width||canvas.height!==image.height){
        canvas.width=image.width;
        canvas.height=image.height;
        ctx.globalCompositeOperation='copy';
      }
      ctx.drawImage(image,0,0);
      painted=true;
      clearTimeout(stale);
      stale=setTimeout(clear,1200);
      failures=0;
    }catch{
      // A live viewer polls at most once every two seconds through a
      // sustained outage. Only the same read-only path can resume it.
      // Without even one authorized response, bound startup retries.
      if(!connected&&failures>=11)return;
      const delay=Math.min(2000,32*2**failures);
      failures=Math.min(failures+1,11);
      await new Promise(resolve=>setTimeout(resolve,delay));
    }finally{image?.close();}
  }
}
display().catch(()=>{}).finally(()=>{clearTimeout(stale);clear();});
