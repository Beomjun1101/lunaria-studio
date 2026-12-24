// The companion is only contacted on explicit request from the production
// studio. No credentials or camera data are sent to its loopback port.
const endpoint='http://127.0.0.1:18765/overlay/';
export const studioOrigin='https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site';
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));

// Use the *effective* studio transform after pan, zoom and bounds checks.
// Keep the same centre and waist fractions and the same apparent height
// even when the destination monitor is wider or narrower. Only the padded
// avatar region is transmitted. Its transparent margins allow limb motion.
export function mirrorFrame(width,height,screen,settings,project){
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
  const density=Math.min(supersample*(screen?.availHeight||height),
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

export function gameOverlay(host,disconnected){
  let active=null,generation=0;
  const post=(action,token,body,layout)=>host.fetch(endpoint+action,{
    method:'POST',credentials:'omit',redirect:'error',cache:action==='frame'?'default':'no-store',
    referrerPolicy:'no-referrer',mode:'cors',keepalive:action==='stop',
    signal:AbortSignal.timeout(action==='open'?18000:4000),
    headers:{'X-Lunaria-Overlay':token,...(body?{'Content-Type':'image/png','X-Lunaria-Layout':layout}:{})},body
  });
  const release=token=>post('stop',token).catch(()=>{});
  function close(){
    generation++;
    const previous=active;
    active=null;
    if(previous?.token)release(previous.token);
  }
  function attach(token){
    const canvas=host.document.createElement('canvas');
    if(typeof canvas.toBlob!=='function')throw Error('unsupported');
    active={token,canvas,pending:false,failures:0};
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
    const {token,layout}=await response.json();
    if(typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))throw Error('invalid');
    if(ticket!==generation){release(token);return false;}
    try{
      if(layout!==1)throw Error('update');
      attach(token);
      return true;
    }catch(error){release(token);throw error;}
  }

  // Capture the layout with the pixels. A slow encoder can skip poses, but
  // must never send an earlier pose with the next slider position.
  function present(layout){
    const frame=active;
    if(!frame)return;
    const now=host.performance?.now()??performance.now();
    // A hidden canvas or a lost graphics context can strand a toBlob
    // callback. Retire only an encoder, never overlap two uploads.
    if(frame.pending){
      if(frame.pending.uploading||now-frame.pending.time<1500)return;
      if(++frame.failures>=3){close();disconnected(false);return;}
    }
    const bounds=JSON.stringify(layout);
    const capture=frame.pending={time:now,uploading:false};
    frame.canvas.toBlob(async blob=>{
      if(frame!==active||capture!==frame.pending)return;
      capture.uploading=true;
      try{
        if(!blob||blob.type!=='image/png')throw Error();
        const response=frame.token?await post('frame',frame.token,blob,bounds):
          await host.fetch('/broadcast/portrait',{method:'POST',credentials:'same-origin',
            redirect:'error',signal:AbortSignal.timeout(4000),body:blob,
            headers:{'Content-Type':'image/png','X-Lunaria-Layout':bounds}});
        if(frame!==active)return;
        if(response.status===410){close();disconnected(true);return;}
        if(!response.ok)throw Error();
        frame.failures=0;
      }catch{
        if(frame===active&&++frame.failures>=3){close();disconnected(false);}
      }finally{if(frame.pending===capture)frame.pending=null;}
    },'image/png');
  }
  function target(renew){
    if(!active)return null;
    if(renew){
      active.canvas=active.canvas.cloneNode(false);
      if(!active.pending?.uploading)active.pending=null;
    }
    return active.canvas;
  }
  return {start,syncLocal,close,present,target,get active(){return !!active;}};
}
