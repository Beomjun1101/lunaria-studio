// OBS browser source. No media capture API, device, audio or storage.
const canvas=document.querySelector('canvas');
const ctx=canvas.getContext('2d');
// Replace transparent pixels and the image in one operation. A failed
// decode must not leave an empty output between otherwise good frames.
ctx.globalCompositeOperation='copy';
let timer;
function clear(){
  if(timer===undefined)return;
  clearTimeout(timer);
  timer=undefined;
  ctx.clearRect(0,0,canvas.width,canvas.height);
}
function hold(){
  clearTimeout(timer);
  timer=setTimeout(clear,5000);
}
async function display(){
  let last=0,seen=0,failures=0;
  for(;;){
    let image,signal;
    try{
      signal=AbortSignal.timeout(4000);
      const response=await fetch('frame',{credentials:'omit',redirect:'error',cache:'no-store',
        headers:{'X-Last-Frame':String(last),'X-Read-Frame':String(seen),'X-Lunaria-Poll':'1'},signal});
      if(response.status===204){
        if(response.headers.get('X-Lunaria-Idle')==='1'){
          if(timer!==undefined)hold();
        }else{
          last=seen=0;
          clear();
        }
        failures=0;
        continue;
      }
      if([401,403,404,410].includes(response.status))return;
      if(!response.ok)throw Error('Frame unavailable');
      const received=Date.now();
      seen=Number(response.headers.get('X-Frame'));
      const {x,y,w,h,aspect}=JSON.parse(response.headers.get('X-Layout'));
      image=await createImageBitmap(await response.blob());
      if(signal.aborted||Date.now()-received>250)continue;
      const width=canvas.width,height=canvas.height;
      const unit=Math.min(height,width/(w*aspect));
      const wide=Math.round(unit*aspect*w),high=Math.round(unit*h);
      // Preserve edge anchoring when the monitor is 16:10 and OBS is 16:9.
      const left=x+w>=.99999&&x>0?width-wide:x<=.00001&&w<1?0:
        Math.max(0,Math.min(width-wide,Math.round((x+w/2)*width-wide/2)));
      const bottom=Math.min(height,Math.max(high,Math.round((y+h)*height)));
      ctx.drawImage(image,left,bottom-high,wide,high);
      last=seen;
      failures=0;
      hold();
    }catch{
      if(signal?.aborted)continue;
      const delay=Math.min(1000,32*2**failures);
      failures=Math.min(5,failures+1);
      await new Promise(resolve=>setTimeout(resolve,delay));
    }finally{image?.close();}
  }
}
display().catch(()=>{}).finally(clear);
