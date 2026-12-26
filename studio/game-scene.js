import {FPS} from './clock.js';

// A selected window is a local background. Only the normal avatar layer
// is drawn over it. Nothing from this input enters the desktop bridge.
export function fitGame(width,height,sourceWidth,sourceHeight){
  if(!(sourceWidth>0&&sourceHeight>0))return {x:0,y:0,width,height};
  const k=Math.min(width/sourceWidth,height/sourceHeight);
  const w=sourceWidth*k,h=sourceHeight*k;
  return {x:(width-w)/2,y:(height-h)/2,width:w,height:h};
}

// Snap both edges to physical pixels. Auto margins can put even a native
// 1:1 picture half a pixel off when the letterbox has an odd size.
function displayRect(w,h,vw,vh,dpr,sharp=false){
  const width=Math.round(w*dpr),height=Math.round(h*dpr);
  const r=fitGame(width,height,vw,vh);
  // Fractional magnification on Retina screens softens text and HUD
  // edges. Keep the whole picture, with integer magnification when it fits.
  const zoom=sharp&&vw>0&&vh>0?Math.floor(Math.min(width/vw,height/vh)):0;
  const rw=zoom?vw*zoom:Math.round(r.width),rh=zoom?vh*zoom:Math.round(r.height);
  return {x:Math.floor((width-rw)/2)/dpr,y:Math.floor((height-rh)/2)/dpr,
    width:rw/dpr,height:rh/dpr};
}

// Size files from the selected surface, never from the studio sidebar or
// browser zoom. Bound encoder cost on Retina and ultrawide displays.
export function gamePixels(w,h,movie){
  const long=movie?2560:3840,short=movie?1440:2160;
  const scale=Math.min(1,long/Math.max(w,h),short/Math.min(w,h));
  const pixels=n=>movie?Math.max(2,2*Math.floor(n*scale/2)):Math.max(1,Math.round(n*scale));
  return {width:pixels(w),height:pixels(h)};
}

function preferDetail(track){
  // A hint is optional and must never block an otherwise valid share.
  try{if(track&&'contentHint' in track)track.contentHint='detail';}catch{}
}

const gameRate={ideal:FPS,max:FPS};
// Some display pickers ignore initial ideals. Only retry if a smaller
// representation was actually negotiated, on this same validated track.
async function preferNative(track,settings){
  preferDetail(track);
  if(settings.resizeMode==='none'||!track.applyConstraints)return;
  try{
    const caps=track.getCapabilities?.();
    if(caps?.resizeMode?.includes('none')&&
       (settings.resizeMode==='crop-and-scale'||settings.width<caps.width?.max||settings.height<caps.height?.max)){
      await track.applyConstraints({resizeMode:{exact:'none'},frameRate:gameRate});
    }
  }catch{ /* Keep the valid original share if native pixels aren't available. */ }
}

export function gameRecorder(stream,canvas,Recorder){
  preferDetail(stream.getVideoTracks()[0]);
  // Allow about 0.18 bits/pixel/frame for fast motion and sharp HUD text.
  const videoBitsPerSecond=Math.max(4000000,Math.round(canvas.width*canvas.height*FPS*.18/100000)*100000);
  const mimeType=stream.getAudioTracks?.().length?'video/mp4;codecs="avc1,mp4a.40.2"':'video/mp4;codecs=avc1';
  try{
    if(Recorder.isTypeSupported?.(mimeType))return new Recorder(stream,{mimeType,videoBitsPerSecond});
  }catch{ /* A codec advertised by the browser may be unavailable at this size. */ }
  try{return new Recorder(stream,{videoBitsPerSecond});}
  catch{return new Recorder(stream);}
}

export function gameScene($,host,changed,notify,{recording=()=>false,stopRecording=()=>{},hidePreviews=()=>{}}={}){
  const doc=host.document,media=host.navigator?.mediaDevices;
  const policy=doc?.permissionsPolicy??doc?.featurePolicy;
  const supported=typeof media?.getDisplayMedia==='function'&&
    policy?.allowsFeature?.('display-capture')!==false;
  const video=$('gameVideo'),stage=$('stage'),pixelsOnly=$('gameSharp');
  const title=doc?.title;
  let session=null,active=false,timeout,clean=false,size,guard;
  const pref='lunaria.gameSharp';
  try{if(host.localStorage?.getItem(pref)==='0')pixelsOnly.checked=false;}catch{}
  pixelsOnly.onchange=()=>{
    try{host.localStorage?.setItem(pref,pixelsOnly.checked?'1':'0');}catch{}
    if(active)changed();
  };
  function controls(hide){
    clean=hide;
    doc.body.classList.toggle('game-clean',hide);
    if(hide)doc.activeElement?.blur?.();
  }
  function fit(){
    if(!active)return stage;
    const w=stage.clientWidth,h=stage.clientHeight,vw=video.videoWidth,vh=video.videoHeight;
    const dpr=host.devicePixelRatio||1,sharp=pixelsOnly.checked;
    const tabW=host.innerWidth||w,tabH=host.innerHeight||h;
    if(size&&size.w===w&&size.h===h&&size.tabW===tabW&&size.tabH===tabH&&size.dpr===dpr&&
       size.sharp===sharp&&((size.vw===vw&&size.vh===vh)||!vw||!vh))return size;
    const rect=displayRect(w,h,vw||size?.vw,vh||size?.vh,dpr,sharp);
    stage.style.setProperty('--game-left',rect.x+'px');
    stage.style.setProperty('--game-top',rect.y+'px');
    stage.style.setProperty('--game-width',rect.width+'px');
    stage.style.setProperty('--game-height',rect.height+'px');
    size={w,h,vw:vw||size?.vw,vh:vh||size?.vh,dpr,sharp,tabW,tabH,clientWidth:rect.width,clientHeight:rect.height};
    if(size.vw&&size.vh){
      const info=$('gameResolution');
      const tab=displayRect(tabW,tabH,size.vw,size.vh,dpr,sharp);
      const rw=Math.round(rect.width*dpr),rh=Math.round(rect.height*dpr);
      video.style.setProperty('image-rendering',sharp&&rw>size.vw?'pixelated':'auto');
      info.textContent='게임 입력 '+size.vw+' × '+size.vh+' · 현재 표시 '+rw+' × '+rh+
        ' · 설정을 숨긴 화면 '+Math.round(tab.width*dpr)+' × '+Math.round(tab.height*dpr)+
        (rw<size.vw?' · 더 선명하게 보려면 설정을 숨기거나 스튜디오 창을 키우세요.':
          rw>size.vw?' · 게임 원본의 세부 묘사를 늘리려면 게임 창의 해상도를 높이세요.':' · 원본 크기');
      info.hidden=false;
    }
    return size;
  }
  function pixels(movie){
    return gamePixels(video.videoWidth||size?.vw,video.videoHeight||size?.vh,movie);
  }
  function paint(ctx,avatar,w,h){
    const ready=active&&!session.muted&&video.readyState>=2&&video.videoWidth&&video.videoHeight;
    const r=displayRect(w,h,video.videoWidth||avatar.width,video.videoHeight||avatar.height,1);
    if(!ready||r.width!==w||r.height!==h){
      ctx.fillStyle='#000';
      ctx.fillRect(0,0,w,h);
    }
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality='high';
    if(ready)ctx.drawImage(video,r.x,r.y,r.width,r.height);
    ctx.drawImage(avatar,r.x,r.y,r.width,r.height);
  }
  function dispose(stream){
    for(const track of stream?.getTracks()??[])track.stop();
  }
  function leaveGuard(){
    if(!guard)return;
    guard.abort();
    guard=null;
    doc.body.classList.remove('game-safe');
    if(title!=null)doc.title=title;
    changed();
  }
  function hold(){
    // The tab may still be captured by OBS after the game ends. Never
    // reveal settings, a local background, or tracking guides on exit.
    guard=new AbortController();
    const {signal}=guard;
    doc.body.classList.add('game-safe');
    for(const modal of doc.querySelectorAll?.('dialog[open]')??[])modal.close();
    stage.addEventListener('dblclick',leaveGuard,{signal});
    host.addEventListener('keydown',e=>{
      if(e.shiftKey&&e.key==='Enter'&&!e.repeat&&!e.isComposing&&!e.ctrlKey&&!e.altKey&&!e.metaKey){
        e.preventDefault();
        leaveGuard();
      }
    },{signal});
  }
  function stop(message){
    if(!session)return;
    const previous=session;
    session=null;
    clearTimeout(timeout);
    previous.abort.abort();
    if(active){
      hold();
      active=false;
      size=null;
      stopRecording();
      controls(false);
      $('gameResolution').hidden=true;
      doc.body.classList.remove('game-active');
      stage.style.removeProperty('--game-left');
      stage.style.removeProperty('--game-top');
      stage.style.removeProperty('--game-width');
      stage.style.removeProperty('--game-height');
    }
    video.pause();
    video.srcObject=null;
    video.style.setProperty('visibility','');
    dispose(previous.stream);
    changed();
    if(guard)doc.title='게임 공유 종료 · 설정을 열려면 두 번 클릭 또는 Shift+Enter';
    else if(message)notify(message);
  }
  async function start(){
    if(!supported||session||guard)return;
    if(recording())return notify('현재 녹화를 저장한 뒤 게임 창을 선택하세요.');
    const current=session={abort:new AbortController()};
    const {signal}=current.abort;
    changed();
    try{
      // Keep this in the click task. The browser owns the chooser every time.
      const stream=await media.getDisplayMedia({
        video:{displaySurface:'window',frameRate:gameRate,
          resizeMode:{ideal:'none'},width:{ideal:3840},height:{ideal:2160}},audio:false,
        selfBrowserSurface:'exclude',monitorTypeSurfaces:'exclude',surfaceSwitching:'exclude'
      });
      if(session!==current)return dispose(stream);
      current.stream=stream;
      const [track]=stream.getVideoTracks();
      const settings=track?.getSettings?.(),type=settings?.displaySurface;
      if(!track||track.readyState!=='live')return stop('공유할 수 있는 게임 영상을 찾지 못했어요.');
      if(!type)return stop('이 브라우저에서는 창과 전체 화면을 구별할 수 없어요. 데스크톱 Chrome에서 시도하세요.');
      if(!['window','browser'].includes(type)){
        return stop('전체 화면은 사용할 수 없어요. 게임 창이나 게임 탭만 선택하세요.');
      }
      function ended(){stop('게임 공유가 종료됐어요.');}
      const valid=()=>track.readyState==='live'&&track.getSettings()?.displaySurface===type;
      function visibility(){
        if(!valid())return ended();
        // A minimized or suspended window can leave its last decoded
        // image in the video element even when readyState still says 4.
        current.muted=!!track.muted;
        video.style.setProperty('visibility',current.muted?'hidden':'visible');
      }
      track.addEventListener('ended',ended,{signal});
      track.addEventListener('mute',visibility,{signal});
      track.addEventListener('unmute',visibility,{signal});
      video.addEventListener('error',ended,{signal});
      timeout=setTimeout(()=>stop('게임 영상이 열리지 않았어요. 창 모드에서 다시 선택하세요.'),12000);
      await preferNative(track,settings);
      if(session!==current)return;
      if(!valid())return ended();
      video.srcObject=stream;
      await video.play();
      if(session!==current)return;
      clearTimeout(timeout);
      if(!video.videoWidth||!video.videoHeight)return ended();
      if(recording())return stop('현재 녹화를 저장한 뒤 다시 선택하세요.');
      visibility();
      if(session!==current)return;
      hidePreviews();
      active=true;
      doc.body.classList.add('game-active');
      controls(true);
      video.addEventListener('resize',()=>{
        if(!valid())return ended();
        if(video.videoWidth&&video.videoHeight)changed();
      },{signal});
      host.addEventListener('keydown',e=>{
        if(e.defaultPrevented||doc.querySelector('dialog[open]'))return;
        if(e.key==='Escape')return ended();
        if(clean&&e.key==='Enter'&&!e.repeat&&!e.isComposing&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&
           !$('expand').hidden){
          e.preventDefault();
          $('expand').click();
        }
      },{signal});
      stage.addEventListener('dblclick',e=>{
        if(!e.target.closest('.tools')){controls(!clean);changed();}
      },{signal});
      changed();
      return true;
    }catch(error){
      if(session!==current)return;
      stop(error.name==='NotAllowedError'||error.name==='AbortError'?
        '게임 창을 공유하지 않았어요. 권한을 확인하거나 다시 선택하세요.':
        '게임 창을 가져오지 못했어요. 창 모드와 화면 공유 권한을 확인하세요.');
    }
  }
  return {supported,start,stop,fit,paint,pixels,recorder:gameRecorder,
    get active(){return active;},get safe(){return !!guard;},get pending(){return !!session&&!active;}};
}
