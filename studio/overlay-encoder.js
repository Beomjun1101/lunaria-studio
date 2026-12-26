// Only isolated avatar bitmaps arrive here. A hosted session can hand the
// encoder its short-lived local writer capability. No camera or page data.
let token,sending=false,latest,controller;
// Reuse independent surfaces. A late PNG must never read the next pose or
// put an older pose back into the upload slot after a newer one finished.
const slots=[{},{}];
let newest=-1,waiting,capacity=2,busy=0;
function credit(){
  if(waiting===undefined||busy>=capacity)return;
  const id=waiting;
  waiting=undefined;
  self.postMessage({id,relay:'encoded'});
}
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
          obs:response.headers.get('X-Lunaria-OBS'),sampledAt:now(),
          painted:response.headers.get('X-Overlay-Ready')==='1',
          resumed:response.headers.get('X-Overlay-Resumed')==='1'});
      }catch{
        // Some browsers permit loopback only from the top-level page.
        // Keep the worker encoder and return to that transport once.
        token=null;
        if(!latest)self.postMessage({relay:'retry',...item});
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
  // A retry can switch the page to local uploads while another direct
  // bitmap is in flight. Its original metadata still identifies that path.
  const direct=controller&&Number.isFinite(at)&&typeof bounds==='string';
  if(direct)waiting=id;
  // A game switch can suspend a worker while a bitmap is in its mailbox.
  // Return the credit immediately instead of encoding an expired pose.
  if(direct&&now()-at>=250){
    bitmap.close();
    credit();
    return;
  }
  if(busy>=capacity){
    // A failed upload can reset the page's pending ID early. Return its
    // replacement credit on the next completion without retaining a bitmap.
    bitmap.close();
    if(!direct)self.postMessage({id,blob:null});
    return;
  }
  const slot=slots.find(s=>!s.busy&&s.surface)||slots.find(s=>!s.busy);
  slot.busy=true;
  busy++;
  try{
    try{
      if(!slot.surface||slot.surface.width!==bitmap.width||slot.surface.height!==bitmap.height){
        slot.surface=new OffscreenCanvas(bitmap.width,bitmap.height);
        slot.ctx=slot.surface.getContext('2d',{alpha:true,willReadFrequently:true});
        slot.ctx.globalCompositeOperation='copy';
      }
      slot.ctx.drawImage(bitmap,0,0);
    }finally{bitmap.close();}
    const result=slot.surface.convertToBlob({type:'image/png'});
    // The existing page sends one bitmap per 'encoded'. Grant the first
    // credit now, the second as soon as either encoder becomes available.
    if(direct)credit();
    const blob=await result;
    if(blob?.type!=='image/png')throw Error('encoding');
    if(direct&&id<=newest)return;
    newest=Math.max(newest,id);
    if(direct){
      latest={blob,id,bounds,at};
      void transmit();
    }else self.postMessage({id,blob});
  }catch{
    slot.surface=slot.ctx=null;
    if(direct&&(waiting!==id||busy>1)){
      // An early credit can't be retracted. Degrade to one surface on
      // allocation/encode pressure. A repeated failure then reaches the
      // page's normal fallback with the correct pending ID.
      capacity=1;
    }else{
      if(direct)waiting=undefined;
      self.postMessage({id,blob:null});
    }
  }finally{
    slot.busy=false;
    busy--;
    credit();
  }
};
