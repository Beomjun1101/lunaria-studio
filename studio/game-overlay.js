// Only the signed-in production page may contact the optional companion.
// The helper binds IPv4 loopback. Never forward credentials, follow redirects,
// or derive the destination from settings, links, or a preset.
const endpoint='http://127.0.0.1:18765/overlay/';
export const studioOrigin='https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site';

export function gameOverlay(host,disconnected){
  let active=null,generation=0;
  // The helper returns no-store on all responses. Let the browser reuse
  // the CORS preflight grant across frame POSTs.
  const post=(action,token,body)=>host.fetch(endpoint+action,{
    method:'POST',credentials:'omit',redirect:'error',cache:action==='frame'?'default':'no-store',
    referrerPolicy:'no-referrer',mode:'cors',keepalive:action==='stop',
    signal:AbortSignal.timeout(action==='open'?18000:4000),
    headers:{'X-Lunaria-Overlay':token,...(body?{'Content-Type':'image/png'}:{})},body
  });
  const release=token=>post('stop',token).catch(()=>{});
  function close(){
    generation++;
    const previous=active;
    active=null;
    if(previous)release(previous.token);
  }
  async function start(){
    if(host.location?.origin!==studioOrigin||active)return false;
    const canvas=host.document.createElement('canvas');
    if(typeof canvas.toBlob!=='function')throw Error('unsupported');
    const ticket=++generation;
    const response=await post('open','start');
    if(response.status===409)throw Error('busy');
    if(!response.ok)throw Error('unavailable');
    const {token}=await response.json();
    if(typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))throw Error('invalid');
    if(ticket!==generation){release(token);return false;}
    // A dedicated transparent mirror is drawn directly by the model. Never
    // sample the stage, the user's background, the webcam or the display.
    canvas.height=704;
    canvas.width=500;
    active={token,canvas,pending:false,failures:0};
    return true;
  }
  // At most one encode + send. When a receiver is slow, the next animation
  // frame replaces missed poses rather than building a playback queue.
  function present(){
    const frame=active;
    if(!frame||frame.pending)return;
    frame.pending=true;
    frame.canvas.toBlob(async blob=>{
      if(frame!==active)return;
      try{
        if(!blob||blob.type!=='image/png')throw Error();
        const response=await post('frame',frame.token,blob);
        if(frame!==active)return;
        if(response.status===410){
          close();disconnected(true);return;
        }
        if(!response.ok)throw Error();
        frame.failures=0;
      }catch{
        if(frame===active&&++frame.failures>=3){close();disconnected(false);}
      }finally{frame.pending=false;}
    },'image/png');
  }
  function target(renew){
    if(!active)return null;
    if(renew)active.canvas=active.canvas.cloneNode(false);
    return active.canvas;
  }
  return {start,close,present,target,get active(){return !!active;}};
}
