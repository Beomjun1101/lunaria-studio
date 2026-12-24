// The companion is only contacted on explicit request from the production
// studio. No credentials or camera data are sent to its loopback port.
const endpoint='http://127.0.0.1:18765/overlay/';
export const studioOrigin='https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site';
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));

// Use the *effective* studio transform after pan, zoom and bounds checks.
// Keep the same centre and waist fractions and the same apparent height
// even when the destination monitor is wider or narrower. Only the padded
// avatar region is transmitted. Its transparent margins allow limb motion.
export function mirrorFrame(width,height,screen,settings,project,quality=1){
  const stage=project(width,height,{broadcast:true},settings);
  const scale=stage.scale/height;
  const center=(stage.x+552*stage.scale)/width;
  const waist=(stage.y+1440*stage.scale)/height;
  const aspect=clamp((screen?.availWidth||width)/(screen?.availHeight||height),.1,10);
  const half=1350*scale/aspect;
  const left=Math.max(0,center-half),right=Math.min(1,center+half);
  const top=Math.max(0,waist-1790*scale),bottom=Math.min(1,waist);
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
  const density=clamp(quality,.65,1)*Math.min(supersample*(screen?.availHeight||height),
    (settings.eco?365:645)/fraction,1280/Math.max(px,py),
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
  const clock=()=>host.performance?.now()??performance.now();
  const post=(action,token,body,layout)=>host.fetch(endpoint+action,{
    method:'POST',credentials:'omit',redirect:'error',cache:action==='frame'?'default':'no-store',
    referrerPolicy:'no-referrer',mode:'cors',keepalive:action==='stop',
    signal:AbortSignal.timeout(action==='open'?18000:action==='frame'?1200:4000),
    headers:{'X-Lunaria-Overlay':token,...(body?{'Content-Type':'image/png','X-Lunaria-Layout':layout}:{})},body
  });
  const release=token=>post('stop',token).catch(()=>{});
  function close(){
    generation++;
    const previous=active;
    active=null;
    if(previous?.timer)clearTimeout(previous.timer);
    if(previous?.token)release(previous.token);
  }
  function attach(token){
    const canvas=host.document.createElement('canvas');
    if(typeof canvas.toBlob!=='function')throw Error('unsupported');
    active={token,canvas,pending:null,failures:0,retryAt:0};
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
    const {token,layout,receiver,confirmPaint}=await response.json();
    if(typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))throw Error('invalid');
    if(ticket!==generation){release(token);return false;}
    try{
      if(layout!==1)throw Error('update');
      attach(token);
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
    const now=clock();
    frame.outage??=now;
    if(now-frame.outage>=10000){close();disconnected(false);return;}
    if(++frame.failures===3)recovery(true);
    if(frame.failures>1)frame.retryAt=now+Math.min(800,32*2**(frame.failures-2));
  }
  // Capture the layout with the pixels. A slow encoder can skip poses, but
  // must never send an earlier pose with the next slider position.
  function present(layout){
    const frame=active;
    if(!frame)return;
    const now=clock();
    if(now<frame.retryAt)return;
    // A hidden canvas or a lost graphics context can strand a toBlob
    // callback. Retire only an encoder, never overlap two uploads.
    if(frame.pending){
      if(frame.pending.uploading||now-frame.pending.time<1500)return;
      frame.pending=null;
      fail(frame);
      if(frame!==active||now<frame.retryAt)return;
    }
    const bounds=JSON.stringify(layout);
    const capture=frame.pending={time:now,uploading:false};
    const upload=async blob=>{
      if(frame!==active||capture!==frame.pending)return;
      capture.uploading=true;
      try{
        if(clock()-capture.time>=1500||!blob||blob.type!=='image/png')throw Error();
        const response=frame.token?await post('frame',frame.token,blob,bounds):
          await host.fetch('/broadcast/portrait',{method:'POST',credentials:'same-origin',
            redirect:'error',signal:AbortSignal.timeout(1200),body:blob,
            headers:{'Content-Type':'image/png','X-Lunaria-Layout':bounds}});
        if(frame!==active)return;
        if(response.status>=400&&response.status<500&&response.status!==408&&response.status!==429){
          close();disconnected(response.status===410);return;
        }
        if(!response.ok)throw Error();
        if(frame.timer&&response.headers?.get('X-Overlay-Ready')==='1'){
          clearTimeout(frame.timer);
          frame.timer=null;
          onPaint();
        }
        if(frame.failures>=3)recovery(false);
        frame.outage=undefined;
        frame.failures=frame.retryAt=0;
      }catch{
        if(frame===active)fail(frame);
      }finally{if(frame.pending===capture)frame.pending=null;}
    };
    try{frame.canvas.toBlob(upload,'image/png');}
    catch{frame.pending=null;fail(frame);}
  }
  function target(renew){
    if(!active)return null;
    if(renew){
      active.canvas=active.canvas.cloneNode(false);
      if(!active.pending?.uploading)active.pending=null;
    }
    return active.canvas;
  }
  return {start,syncLocal,close,present,target,get waiting(){return !!active?.timer;},
    get legacy(){return !!active?.legacy;},get active(){return !!active;}};
}
