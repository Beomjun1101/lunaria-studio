// The decoder owns a single outstanding read. A completed frame replaces
// the previous one (including transparent pixels) in one paint operation.
const canvas=document.querySelector('canvas');
const ctx=canvas.getContext('2d');
let stale;
function clear(){
  clearTimeout(stale);
  stale=undefined;
  ctx.clearRect(0,0,canvas.width,canvas.height);
}
function hold(){
  // A stop/expired source closes the read immediately. This is only
  // the fallback for a lost connection to the local relay.
  clearTimeout(stale);
  stale=setTimeout(clear,5000);
}
async function display(){
  ctx.globalCompositeOperation='copy';
  let failures=0,connected=false,painted=false;
  for(;;){
    let image,signal;
    try{
      // A lost long poll must not occupy the only read slot indefinitely.
      signal=globalThis.AbortSignal?.timeout?.(4000);
      // Only acknowledge a decoded and drawn frame, never just a connected
      // socket. The acknowledgment stays inside this read-only session.
      const response=await fetch('frame',{cache:'no-store',credentials:'omit',redirect:'error',signal,
        headers:{'X-Lunaria-Poll':'1',...(painted?{'X-Lunaria-Painted':'1'}:{})}});
      if(response.status===204&&response.headers.get('X-Lunaria-Idle')==='1'){
        connected=true;
        failures=0;
        if(response.headers.get('X-Lunaria-Clear')==='1'){
          painted=false;
          clear();
        }else if(stale!==undefined)hold();
        continue;
      }
      if(!response.ok){
        if(response.status<500&&response.status!==408&&response.status!==429)return;
        throw Error('Temporary frame transport error');
      }
      connected=true;
      const received=Date.now();
      image=await createImageBitmap(await response.blob());
      // A suspended web view must request the latest frame on resume,
      // rather than presenting the bitmap it started decoding before sleep.
      if(signal?.aborted||Date.now()-received>250)continue;
      if(canvas.width!==image.width||canvas.height!==image.height){
        canvas.width=image.width;
        canvas.height=image.height;
        ctx.globalCompositeOperation='copy';
      }
      ctx.drawImage(image,0,0);
      painted=true;
      hold();
      failures=0;
    }catch{
      if(connected&&signal?.aborted)continue;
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
display().catch(()=>{}).finally(clear);
