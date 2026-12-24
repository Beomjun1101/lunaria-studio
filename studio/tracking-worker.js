// Both workers are classic workers so the WASM loader can use importScripts.
let detector,bodyModel,bodyWorker,bodyTimer,mount='front';
let ready=false,pending=null,lastBody=-Infinity,failures=0;

function stopBody(){
  clearTimeout(bodyTimer);
  bodyWorker?.terminate();
  bodyWorker=null;
  pending=null;
  ready=false;
  if(detector)detector.parallelPose=false;
}

function startBody(){
  if(typeof Worker!=='function'||typeof createImageBitmap!=='function')return;
  try{
    const worker=bodyWorker=new Worker('tracking-worker.js');
    worker.onerror=worker.onmessageerror=event=>{
      // Do not propagate an optional pose error to the camera worker.
      event?.preventDefault?.();
      if(bodyWorker===worker)stopBody();
    };
    worker.onmessage=({data})=>{
      if(bodyWorker!==worker)return;
      if(data?.type==='error')return stopBody();
      if(data?.type==='bodyReady' && !ready){
        clearTimeout(bodyTimer);
        ready=true;
        if(detector)detector.parallelPose=true;
      }else if(data?.type==='body' && pending!==null && data.time===pending){
        clearTimeout(bodyTimer);
        pending=null;
        if(data.points?.length===33)detector.feedBody(data.points,data.time);
      }
    };
    bodyTimer=setTimeout(stopBody,20000);
    worker.postMessage({type:'loadBody'});
  }catch{stopBody();}
}

// One copy or inference at a time. On a slow machine skip intermediate
// frames instead of replaying stale elbow positions after a queue drains.
async function sendBody(frame,time){
  const worker=bodyWorker;
  pending=lastBody=time;
  bodyTimer=setTimeout(stopBody,2500);
  const scale=Math.min(1,640/Math.max(frame.width,frame.height));
  let copy;
  try{
    copy=await createImageBitmap(frame,{
      resizeWidth:Math.max(1,Math.round(scale*frame.width)),
      resizeHeight:Math.max(1,Math.round(scale*frame.height)),
      resizeQuality:'low'
    });
    if(bodyWorker!==worker || pending!==time)return copy.close();
    worker.postMessage({type:'body',frame:copy,time},[copy]);
  }catch{
    copy?.close();
    if(bodyWorker===worker)stopBody();
  }
}

function detectBody(frame,time){
  let points;
  try{
    points=bodyModel.detectForVideo(frame,time)?.landmarks?.[0];
    failures=0;
  }catch(error){
    if(++failures>=3)throw error;
  }
  self.postMessage({type:'body',time,points});
}

const turn=()=>new Promise(resolve=>setTimeout(resolve,0));

self.onmessage=async ({data})=>{
  const {frame,time,type}=data;
  try{
    if(type==='cheeks'){
      detector?.setCheekEnabled?.(data.enabled===true);
      return;
    }
    if(type==='tongue'){
      detector?.setTongueEnabled?.(data.enabled===true);
      return;
    }
    if(type==='mount'||type==='load'){
      mount=data.mount==='lap'?'lap':'front';
      if(type==='mount'){
        detector?.setMount(mount);
        return;
      }
    }
    if(type==='load'||type==='loadBody'){
      const {prepare,prepareBody}=await import('./detector.js');
      if(type==='loadBody'){
        bodyModel=await prepareBody();
        if(!bodyModel)throw Error('Pose model unavailable');
        self.postMessage({type:'bodyReady'});
      }else{
        startBody();
        detector=bodyWorker?await prepare({body:false}):await prepare();
        detector.setMount(mount);
        detector.parallelPose=ready;
        self.postMessage({type:'ready'});
      }
      return;
    }
    if(type==='body')return detectBody(frame,time);
    detector.loaded=!!data.loaded;
    const plan=detector.scanPlan?.(time);
    if(ready && pending===null && time-lastBody>=(plan?.bodyInterval??(detector.loaded?95:50))){
      // Send immediately resolved copies before starting synchronous WASM.
      // A slow resize is never on the critical path for face or fingers.
      await Promise.race([sendBody(frame,time),turn()]);
    }
    const scan=detector.scan(frame,time,plan);
    // A body reply may already be in the event queue after the face and
    // hand scan. Give it one turn without waiting for slow pose inference.
    if(pending!==null)await turn();
    const pose=detector.infer(frame,time,scan);
    self.postMessage({type:'pose',pose,time});
  }catch(error){
    stopBody();
    bodyModel?.close();
    detector?.release();
    self.postMessage({type:'error',message:String(error)});
  }finally{
    frame?.close();
  }
};
