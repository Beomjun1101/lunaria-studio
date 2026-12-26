import {headroom} from './proportions.js';

// Only the production studio may connect. A saved opt-in permits a single
// readiness probe. Opening the avatar still requires a click.
const endpoint='http://127.0.0.1:18765/overlay/';
export const studioOrigin='https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site';
// The signed Mac host can carry the isolated portrait to the same local
// relay when WebKit rejects HTTPS-to-loopback requests. It accepts no URL,
// arbitrary headers, camera stream or page capture. Other clients use HTTP.
function nativePort(host){
  if(host.location?.origin!==studioOrigin)return;
  const port=host.webkit?.messageHandlers?.lunariaOBS;
  return typeof port?.postMessage==='function'?port:undefined;
}
async function nativePost(port,action,token,blob,layout){
  const message={action,token};
  if(action==='frame'){
    if(blob?.type!=='image/png'||blob.size>5*1024*1024)throw Error('invalid portrait');
    message.layout=layout;
    if(typeof Uint8Array.prototype.toBase64==='function'){
      message.png=new Uint8Array(await blob.arrayBuffer()).toBase64();
    }else{
      message.png=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.onerror=reader.onabort=()=>reject(Error('encoding'));
        reader.readAsDataURL(blob);
      });
    }
  }
  const {status,body,painted,resumed,standby,obs}=await port.postMessage(message);
  const flags={'X-Overlay-Ready':painted,'X-Overlay-Resumed':resumed,'X-Lunaria-Standby':standby};
  return {status,ok:status>=200&&status<300,json:async()=>JSON.parse(body),
    headers:{get:key=>key==='X-Lunaria-OBS'?obs:flags[key]?'1':null}};
}
export function standbyCheck($,host){
  const checkbox=$('autoConnect'),status=$('connectState');
  if(host.location?.origin!==studioOrigin||!checkbox||!status)return;
  const key='lunaria.overlay.checkOnEntry';
  let request;
  function cancel(){
    request?.abort();
    request=null;
  }
  async function check(){
    cancel();
    if(!checkbox.checked){
      status.textContent='화면에 띄우기를 누를 때만 연결해요.';
      return;
    }
    const current=request=new AbortController();
    status.textContent='이 컴퓨터의 투명 출력 확인 중…';
    const timer=setTimeout(()=>current.abort(),4500);
    try{
      const port=nativePort(host);
      const response=port?await nativePost(port,'status','check'):await host.fetch(endpoint+'status',{
        method:'POST',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
        cache:'no-store',mode:'cors',signal:current.signal,headers:{'X-Lunaria-Overlay':'check'}
      });
      if(request!==current)return;
      if(response.headers?.get('X-Lunaria-Standby')!=='1')throw Error('Unavailable');
      status.textContent=response.status===204?'투명 출력 준비 완료 · 하단에서 아바타를 띄우세요.':
        response.status===409?'이 컴퓨터에서 투명 출력 사용 중':'투명 창 실행 파일을 확인해 주세요.';
    }catch{
      if(request===current)status.textContent='연결을 확인할 수 없어요. 투명 출력 버전과 로컬 네트워크 권한을 확인하세요.';
    }finally{
      clearTimeout(timer);
      if(request===current)request=null;
    }
  }
  checkbox.checked=false;
  try{checkbox.checked=host.localStorage?.getItem(key)==='1';}catch{}
  checkbox.onchange=()=>{
    try{host.localStorage.setItem(key,checkbox.checked?'1':'0');}catch{
      cancel();
      checkbox.checked=false;
      status.textContent='이 브라우저에서 자동 연결 설정을 저장할 수 없어요.';
      return;
    }
    return check();
  };
  host.addEventListener?.('pagehide',cancel,{once:true});
  void check();
}
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));

// Use the *effective* studio transform after pan, zoom and bounds checks.
// Keep the same centre and waist fractions and the same apparent height
// even when the destination monitor is wider or narrower. Only the padded
// avatar region is transmitted. Its transparent margins allow limb motion.
export function mirrorFrame(width,height,screen,settings,project){
  // The desktop overlay spans the full monitor, including the Dock. Project
  // against its real aspect so a narrow settings panel cannot push a
  // right-aligned avatar towards the middle of a wider output.
  if(screen?.width>0&&screen?.height>0){
    width=screen.width;
    height=screen.height;
  }
  const stage=project(width,height,{broadcast:true},settings);
  const scale=stage.scale/height;
  const center=(stage.x+552*stage.scale)/width;
  const waist=(stage.y+1440*stage.scale)/height;
  const aspect=clamp(screen?.width>0&&screen?.height>0?width/height:
    (screen?.availWidth||width)/(screen?.availHeight||height),.1,10);
  const half=1350*scale/aspect;
  const left=Math.max(0,center-half),right=Math.min(1,center+half);
  const top=Math.max(0,waist-(1790+headroom(settings))*scale),bottom=Math.min(1,waist);
  const w=right-left,h=bottom-top;
  const layout={x:left,y:top,w,h,aspect};
  // The PNG resolution is independent of physical window size. Keep both
  // axes on one scale and cap the encoder's pixel and memory cost.
  const px=w*aspect,py=h;
  // Ramp up from native detail to 2x supersampling at a quarter of the
  // display height. This bounds the cost of padding around a tiny avatar
  // without changing the layout or reducing detail at the normal size.
  const fraction=1440*scale;
  const supersample=1+Math.min(1,fraction/.25);
  const density=Math.min(supersample*(screen?.availHeight||height),
    645/fraction,1280/Math.max(px,py),
    Math.sqrt(1024*1024/(px*py)));
  const cols=Math.max(1,Math.floor(px*density)),rows=Math.max(1,Math.floor(py*density));
  // Re-anchor after quantizing the texture. A partially off-screen waist
  // must not drift or jitter as the crop loses a fractional pixel.
  const renderScale=rows/h*scale;
  return {layout,width:cols,height:rows,
    viewport:{x:(center-left)*cols/w-552*renderScale,
      y:(waist-top)*rows/h-1440*renderScale,scale:renderScale}};
}

export function gameOverlay(host,disconnected,recovery=()=>{},onPaint=()=>{}){
  let active=null,generation=0;
  const port=nativePort(host);
  const clock=()=>host.performance?.now()??performance.now();
  const post=(action,token,body,layout,signal,keys)=>port&&action!=='keys'?
    nativePost(port,action,token,body,layout):host.fetch(endpoint+action,{
    method:'POST',credentials:'omit',redirect:'error',cache:action==='frame'?'default':'no-store',
    referrerPolicy:'no-referrer',mode:'cors',keepalive:action==='stop',
    signal:signal??AbortSignal.timeout(action==='open'?18000:action==='frame'?1200:4000),
    headers:{'X-Lunaria-Overlay':token,...(keys?{'X-Lunaria-Keys':keys}:{}),...(body?{'Content-Type':'image/png','X-Lunaria-Layout':layout}:{})},body
  });
  const release=token=>post('stop',token).catch(()=>{});
  // Only a paired local OBS session may reserve the selected accelerators.
  // Keep this stream independent of painting, worker ticks and frame uploads.
  function stopKeys(frame){
    if(!frame?.keys)return;
    const keys=frame.keys;
    frame.keys=null;
    keys.controller.abort();
    keys.clear();
  }
  function syncKeys(request,onKey,clear,report){
    const frame=active;
    if(!request||!frame?.token){
      if(frame)frame.restoreKeys=null;
      stopKeys(frame);return false;
    }
    if(frame.keys?.request===request)return true;
    frame.restoreKeys=null;
    stopKeys(frame);
    const stream=frame.keys={request,controller:new AbortController(),clear};
    void readKeys(frame,stream,onKey,report);
    return true;
  }
  async function readKeys(frame,stream,onKey,report){
    const requested=stream.request.split(':')[1];
    try{
      const response=await post('keys',frame.token,null,null,stream.controller.signal,stream.request);
      if(frame.keys!==stream||!response.ok||!response.body?.getReader)return;
      const reader=response.body.getReader(),decoder=new TextDecoder();
      let buffer='',registered;
      while(frame.keys===stream){
        const {value,done}=await reader.read();
        if(done||frame.keys!==stream)break;
        buffer+=decoder.decode(value,{stream:true});
        const lines=buffer.split('\n');
        buffer=lines.pop();
        if(buffer.length>48)break;
        for(const line of lines){
          if(!registered){
            const ready=/^ready ([A-Z0-9]{0,36})$/.exec(line);
            if(!ready||[...ready[1]].some(k=>!requested.includes(k)))return;
            registered=new Set(ready[1]);
            // OBS releases accelerators when its input goes idle. Restore
            // only confirmed keys on this same writer's next fresh frame.
            if(frame.resumeMs&&registered.size)
              frame.restoreKeys=[stream.request.split(':')[0]+':'+ready[1],onKey,stream.clear,report];
            report(ready[1]);
            if(!registered.size)return;
          }else{
            if(!/^[+-][A-Z0-9]$/.test(line)||!registered.has(line[1]))return;
            onKey(line[1],line[0]==='+');
          }
        }
      }
    }catch{/* A missing companion never interrupts the avatar stream. */}
    finally{
      if(frame.keys===stream){
        stopKeys(frame);
        report(null);
      }
    }
  }
  function stopTicks(frame,stream=frame?.stream){
    if(!stream||frame.stream!==stream)return;
    frame.stream=null;
    clearTimeout(stream.retry);
    stream.controller.abort();
  }
  // Keep the normal frame worker as a fallback. The same frame clock
  // gates both sources; coalesced reads never replay old pose updates.
  // A full-screen game can starve rAF before the OS reports an occluded
  // window. The studio opts in to a standby pulse under that condition.
  function syncTicks(tick,allowVisible=false){
    const frame=active;
    if(!frame?.ticks||(!allowVisible&&!host.document.hidden)||typeof tick!=='function'){
      stopTicks(frame);
      return;
    }
    if(frame.stream){Object.assign(frame.stream,{tick,allowVisible});return;}
    const stream=frame.stream={tick,allowVisible,controller:new AbortController(),attempts:0};
    void readTicks(frame,stream);
  }
  async function readTicks(frame,stream){
    if(frame.stream!==stream)return;
    if(!stream.allowVisible&&!host.document.hidden){stopTicks(frame);return;}
    try{
      if(port){
        // Only one wakeup may be pending. A stalled Space never queues
        // historical ticks or renews a session without a painted avatar.
        while(frame.stream===stream){
          await port.postMessage({action:'tick'});
          if(frame.stream!==stream)return;
          stream.attempts=0;
          stream.tick();
        }
        return;
      }
      const response=await post('ticks',frame.token,undefined,undefined,stream.controller.signal);
      if(frame.stream!==stream)return;
      if(response.status>=500||response.status===408||response.status===429)throw Error('pulse unavailable');
      if(!response.ok||!response.body?.getReader){stopTicks(frame,stream);return;}
      const reader=response.body.getReader();
      while(frame.stream===stream){
        const {value,done}=await reader.read();
        if(frame.stream!==stream||(!stream.allowVisible&&!host.document.hidden))break;
        if(done)throw Error('pulse interrupted');
        if(value?.length){stream.attempts=0;stream.tick();}
      }
    }catch{
      if(frame.stream===stream&&(stream.allowVisible||host.document.hidden)&&stream.attempts++<2){
        stream.retry=setTimeout(()=>readTicks(frame,stream),500*stream.attempts);
        return;
      }
    }
    stopTicks(frame,stream);
  }
  function discardNext(frame){
    frame.next?.bitmap?.close();
    frame.next=null;
  }
  function close(){
    generation++;
    const previous=active;
    active=null;
    stopTicks(previous);
    stopKeys(previous);
    if(previous)discardNext(previous);
    previous?.encoder?.terminate();
    if(previous?.timer)clearTimeout(previous.timer);
    if(previous?.token)release(previous.token);
  }
  function retire(frame){
    discardNext(frame);
    frame.encoder?.terminate();
    frame.encoder=null;
    frame.direct=false;
    frame.directReady=false;
    // Switch back to a DOM canvas if a worker/bitmap path is unavailable.
    if(frame.detached){
      frame.canvas=host.document.createElement('canvas');
      frame.detached=false;
    }
    frame.pending=null;
  }
  function attach(token){
    const canvas=host.document.createElement('canvas');
    if(typeof canvas.toBlob!=='function')throw Error('unsupported');
    const frame=active={token,canvas,pending:null,uploading:false,queued:null,accepted:0,failures:0,retryAt:0,serial:0,retiredThrough:0};
    attachEncoder(frame);
  }
  function attachEncoder(frame){
    const {token}=frame;
    if(!host.Worker||!host.OffscreenCanvas||!host.createImageBitmap)return;
    // A background tab may wait a full second for the main-thread PNG
    // idle task. Encode the isolated portrait in a worker, even when the
    // studio is visible, so changing tabs can't strand an in-flight paint.
    try{
      const worker=frame.encoder=new host.Worker(new URL('./overlay-encoder.js',import.meta.url));
      if(token&&host.location?.origin===studioOrigin&&Number.isFinite(host.performance?.timeOrigin)&&
          typeof host.OffscreenCanvas.prototype?.transferToImageBitmap==='function'){
        frame.direct=!port;
        frame.detached=true;
        frame.canvas=new host.OffscreenCanvas(1,1);
        if(frame.direct)worker.postMessage({relay:'connect',token});
      }
      worker.onerror=worker.onmessageerror=()=>{
        if(frame===active&&worker===frame.encoder)retire(frame);
      };
      worker.onmessage=({data})=>{
        if(frame!==active||worker!==frame.encoder||data.id<=frame.retiredThrough)return;
        if(data.relay==='ack'){
          if(data.status===204){
            frame.directReady=true;
            acknowledge(frame,data.painted,data.resumed,data.obs,data.sampledAt);
          }
          else if(!revoked(frame,data.status))fail(frame);
          return;
        }
        if(data.relay==='retry'){
          frame.direct=false;
          if(!frame.queued||frame.queued.id<data.id){
            frame.queued={...data,time:data.at-host.performance.timeOrigin};
          }
          return send(frame);
        }
        if(data.id!==frame.pending?.id)return;
        if(data.relay==='encoded')return encoded(frame,frame.pending,null,true);
        if(data.blob?.type!=='image/png'){retire(frame);return;}
        return encoded(frame,frame.pending,data.blob);
      };
    }catch{retire(frame);}
  }
  // Measure successful transfers on the render clock. Opening, reopening
  // or resuming starts a fresh interval, never a partial low-FPS sample.
  function sampleRate(now){
    if(!active)return null;
    const elapsed=now-active.since;
    const rate=elapsed>=1000&&elapsed<=3000?Math.round(active.accepted*1000/elapsed):null;
    active.since=now;
    active.accepted=0;
    return rate;
  }
  function syncLocal(enabled){
    if(enabled&&!active)attach(null);
    else if(!enabled&&active&&!active.token)close();
  }
  async function start(){
    if(host.location?.origin!==studioOrigin||active)return false;
    const ticket=++generation;
    const response=await post('open','start');
    if(response.status===409)throw Error('busy');
    if(!response.ok)throw Error('unavailable');
    const {token,layout,receiver,confirmPaint,ticks,resumeMs}=await response.json();
    if(typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))throw Error('invalid');
    if(ticket!==generation){release(token);return false;}
    try{
      if(layout!==1)throw Error('update');
      attach(token);
      active.resumeMs=Number.isFinite(resumeMs)?clamp(resumeMs,0,90000):0;
      active.ticks=ticks===1;
      active.legacy=receiver!==2;
      if(confirmPaint===true){
        const session=active;
        session.timer=setTimeout(()=>{
          if(active!==session||!session.timer)return;
          close();
          disconnected(false,'no-paint');
        },12000);
      }
      return true;
    }catch(error){release(token);throw error;}
  }

  function fail(frame){
    discardNext(frame);
    frame.queued=null;
    frame.pending=null;
    const now=clock();
    frame.outage??=now;
    // Only a live OBS writer that has delivered a portrait may use its
    // negotiated grace period. A stop or revocation always wins immediately.
    const timeout=frame.lastAckAt!=null&&frame.resumeMs?frame.resumeMs:10000;
    if(now-frame.outage>=timeout){close();disconnected(false);return;}
    if(++frame.failures===3)recovery(true);
    if(frame.failures>1)frame.retryAt=now+Math.min(800,32*2**(frame.failures-2));
  }
  function obsStatus(now=clock()){
    const obs=active?.obs;
    if(!obs)return null;
    const age=Math.max(0,now-obs.at);
    return {age,fps:age>=1000?0:obs.fps};
  }
  function acknowledge(frame,painted,resumed,obs,sampledAt){
    const now=clock();
    // Old bridges have no OBS data. Never substitute transfer throughput.
    if(typeof obs==='string'&&/^\d{1,2},(?:-1|\d{1,12})$/.test(obs)){
      const [fps,age]=obs.split(',').map(Number);
      const sampled=Number.isFinite(sampledAt)?Math.min(now,sampledAt-host.performance.timeOrigin):now;
      frame.obs={fps,at:age<0?-Infinity:sampled-age};
    }
    if(frame.resumeMs&&frame.restoreKeys&&(resumed||now-frame.lastAckAt>=12000)){
      const restore=frame.restoreKeys;
      stopKeys(frame);
      syncKeys(...restore);
    }
    frame.lastAckAt=now;
    frame.accepted++;
    if(frame.timer&&painted){
      clearTimeout(frame.timer);
      frame.timer=null;
      onPaint();
    }
    if(frame.failures>=3)recovery(false);
    frame.outage=undefined;
    frame.failures=frame.retryAt=0;
  }
  function revoked(frame,status){
    if(status<400||status>=500||status===408||status===429)return false;
    close();disconnected(status===410);return true;
  }
  // Encode the next pose during the previous POST. Never run concurrent
  // uploads or build a backlog. A newer PNG replaces a waiting one.
  async function send(frame){
    while(frame===active&&!frame.uploading&&frame.queued){
      const {blob,bounds,time}=frame.queued;
      frame.queued=null;
      if(clock()-time>=250)return;
      frame.uploading=true;
      try{
        const response=frame.token?await post('frame',frame.token,blob,bounds):
          await host.fetch('/broadcast/portrait',{method:'POST',credentials:'same-origin',
            redirect:'error',signal:AbortSignal.timeout(1200),body:blob,
            headers:{'Content-Type':'image/png','X-Lunaria-Layout':bounds}});
        if(frame!==active)return;
        if(revoked(frame,response.status))return;
        if(!response.ok)throw Error();
        acknowledge(frame,response.headers?.get('X-Overlay-Ready')==='1',
          response.headers?.get('X-Overlay-Resumed')==='1',response.headers?.get('X-Lunaria-OBS'));
      }catch{
        if(frame===active)fail(frame);
      }finally{frame.uploading=false;}
    }
  }
  function encoded(frame,capture,blob,relayed=false){
    if(frame!==active||capture!==frame.pending)return;
    frame.pending=null;
    if(!relayed){
      if(!blob||blob.type!=='image/png'){fail(frame);return;}
      if(!frame.encoder&&clock()-capture.time>=250)frame.slowEncoder=true;
      frame.queued={...capture,blob};
    }
    if(frame.next){
      if(clock()-frame.next.time>=1000/32)discardNext(frame);
      else{
        // Acknowledge late completions without losing the next vsync.
        // At most one not-yet-encoded snapshot is kept, never a FIFO.
        const next=frame.pending=frame.next;
        frame.next=null;
        if(next.bitmap)dispatch(frame,next,next.bitmap);
      }
    }
    return send(frame);
  }
  function dispatch(frame,capture,bitmap){
    if(frame!==active||capture!==frame.pending){bitmap.close();return;}
    capture.bitmap=null;
    try{
      const message={id:capture.id,bitmap};
      if(frame.direct){
        message.bounds=capture.bounds;
        message.at=host.performance.timeOrigin+capture.time;
      }
      frame.encoder.postMessage(message,[bitmap]);
      capture.dispatched=true;
    }catch{bitmap.close();retire(frame);}
  }
  function snapshot(frame,capture){
    // Copy the isolated canvas before WebGL discards its drawing buffer.
    if(frame.detached){
      const bitmap=frame.canvas.transferToImageBitmap();
      if(capture===frame.next)capture.bitmap=bitmap;
      else dispatch(frame,capture,bitmap);
      return;
    }
    host.createImageBitmap(frame.canvas).then(bitmap=>{
      if(frame===active&&capture===frame.next)capture.bitmap=bitmap;
      else dispatch(frame,capture,bitmap);
    },()=>{
      if(frame===active&&(capture===frame.pending||capture===frame.next))retire(frame);
    });
  }
  function present(layout){
    const frame=active;
    if(!frame)return;
    const now=clock();
    if(now<frame.retryAt)return;
    // A hidden canvas or a lost context can strand an encoder callback.
    if(frame.pending){
      if(now-frame.pending.time<1500){
        if(frame.encoder&&frame.pending.dispatched){
          discardNext(frame);
          // Both PNG slots have outlived the delivery deadline. Wait for
          // fresh credit instead of copying another GPU bitmap every tick.
          if(frame.direct&&now-frame.pending.time>=250)return;
          try{snapshot(frame,frame.next={time:now,bounds:JSON.stringify(layout),id:++frame.serial});}
          catch{retire(frame);}
        }
        return;
      }
      const paintedSurface=frame.canvas;
      const restart=frame.resumeMs&&frame.direct&&frame.directReady;
      retire(frame);
      fail(frame);
      // A suspended, previously healthy worker gets one fresh canvas. If
      // this replacement also stalls before an ACK, use the page fallback.
      if(frame===active&&restart)attachEncoder(frame);
      // A detached target was just replaced by an empty fallback canvas.
      // Let the model paint it before doing the first compatibility upload.
      if(frame!==active||now<frame.retryAt||paintedSurface!==frame.canvas)return;
    }
    const capture=frame.pending={time:now,bounds:JSON.stringify(layout),id:++frame.serial};
    try{
      if(frame.encoder){
        snapshot(frame,capture);
      }else if((host.document.hidden||frame.slowEncoder)&&frame.canvas.toDataURL){
        // Compatibility path for browsers without a usable worker. Avoid
        // scheduling another idle callback when idle time is unavailable.
        const url=frame.canvas.toDataURL('image/png');
        if(!url.startsWith('data:image/png;base64,'))throw Error('encoding');
        const raw=atob(url.slice(22)),bytes=new Uint8Array(raw.length);
        for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
        encoded(frame,capture,new Blob([bytes],{type:'image/png'}));
      }else frame.canvas.toBlob(blob=>encoded(frame,capture,blob),'image/png');
    }
    catch{retire(frame);fail(frame);}
  }
  function target(renew){
    if(!active)return null;
    if(renew){
      discardNext(active);
      active.retiredThrough=active.serial;
      if(active.direct){
        // Terminate any upload still waiting in the old model's worker.
        retire(active);
        attachEncoder(active);
      }else active.canvas=active.detached?new host.OffscreenCanvas(1,1):active.canvas.cloneNode(false);
      active.pending=active.queued=null;
    }
    return active.canvas;
  }
  return {start,syncLocal,syncTicks,syncKeys,close,present,target,sampleRate,obsStatus,get waiting(){return !!active?.timer;},
    get legacy(){return !!active?.legacy;},get active(){return !!active;}};
}
