// Only isolated avatar bitmaps arrive here. A hosted session can hand the
// encoder its short-lived local writer capability. No camera or page data.
let surface,ctx,token,sending=false,latest,controller;
const now=()=>performance.timeOrigin+performance.now();
async function transmit(){
  if(sending)return;
  sending=true;
  try{
    while(latest){
      const item=latest;
      latest=null;
      if(now()-item.at>=250)continue;
      if(!token){
        self.postMessage({relay:'retry',...item});
        continue;
      }
      try{
        const response=await fetch('http://127.0.0.1:18765/overlay/frame',{
          method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
          mode:'cors',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(1200)]),
          headers:{'Content-Type':'image/png','X-Lunaria-Overlay':token,'X-Lunaria-Layout':item.bounds},
          body:item.blob
        });
        self.postMessage({relay:'ack',id:item.id,status:response.status,
          painted:response.headers.get('X-Overlay-Ready')==='1'});
      }catch{
        // Some browsers permit loopback only from the top-level page.
        // Keep the worker encoder and return to that transport once.
        token=null;
        self.postMessage({relay:'retry',...item});
      }
    }
  }finally{sending=false;}
}
self.onmessage=async({data})=>{
  if(data.relay==='connect'){
    if(!controller&&/^[a-f0-9]{64}$/.test(data.token)){
      token=data.token;
      controller=new AbortController();
    }
    return;
  }
  const {bitmap,id,bounds,at}=data;
  try{
    if(!surface||surface.width!==bitmap.width||surface.height!==bitmap.height){
      surface=new OffscreenCanvas(bitmap.width,bitmap.height);
      ctx=surface.getContext('2d',{alpha:true,willReadFrequently:true});
      ctx.globalCompositeOperation='copy';
    }
    ctx.drawImage(bitmap,0,0);
    const blob=await surface.convertToBlob({type:'image/png'});
    if(token&&Number.isFinite(at)&&typeof bounds==='string'&&blob?.type==='image/png'){
      // Never queue a train of poses. Keep one in flight and replace the
      // waiting image while the main thread works on the next rig update.
      latest={blob,id,bounds,at};
      void transmit();
      self.postMessage({id,relay:'encoded'});
    }else self.postMessage({id,blob});
  }catch{
    self.postMessage({id,blob:null});
  }finally{bitmap.close();}
};
