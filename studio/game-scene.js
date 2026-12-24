import {FPS} from './clock.js';

// A selected window is a local background. Only the normal avatar layer
// is drawn over it. Nothing from this input enters the desktop bridge.
export function fitGame(width,height,sourceWidth,sourceHeight){
  if(!(sourceWidth>0&&sourceHeight>0))return {x:0,y:0,width,height};
  const k=Math.min(width/sourceWidth,height/sourceHeight);
  const w=sourceWidth*k,h=sourceHeight*k;
  return {x:(width-w)/2,y:(height-h)/2,width:w,height:h};
}

export function gameScene($,host,changed,notify,{recording=()=>false,stopRecording=()=>{},hidePreviews=()=>{}}={}){
  const doc=host.document,media=host.navigator?.mediaDevices;
  const policy=doc?.permissionsPolicy??doc?.featurePolicy;
  const supported=typeof media?.getDisplayMedia==='function'&&
    policy?.allowsFeature?.('display-capture')!==false;
  const video=$('gameVideo'),stage=$('stage');
  let session=null,active=false,timeout,clean=false,size;
  function controls(hide){
    clean=hide;
    doc.body.classList.toggle('game-clean',hide);
    if(hide)doc.activeElement?.blur?.();
  }
  function fit(){
    if(!active)return stage;
    const w=stage.clientWidth,h=stage.clientHeight,vw=video.videoWidth,vh=video.videoHeight;
    if(size&&size.w===w&&size.h===h&&((size.vw===vw&&size.vh===vh)||!vw||!vh))return size;
    const rect=fitGame(w,h,vw,vh);
    stage.style.setProperty('--game-width',rect.width+'px');
    stage.style.setProperty('--game-height',rect.height+'px');
    size={w,h,vw,vh,clientWidth:rect.width,clientHeight:rect.height};
    return size;
  }
  function paint(ctx,avatar,w,h){
    const r=fitGame(w,h,avatar.width,avatar.height);
    ctx.fillStyle='#000';
    ctx.fillRect(0,0,w,h);
    if(video.readyState>=2&&video.videoWidth&&video.videoHeight)ctx.drawImage(video,r.x,r.y,r.width,r.height);
    ctx.drawImage(avatar,r.x,r.y,r.width,r.height);
  }
  function dispose(stream){
    for(const track of stream?.getTracks()??[])track.stop();
  }
  function stop(message){
    if(!session)return;
    const previous=session;
    session=null;
    clearTimeout(timeout);
    previous.abort.abort();
    if(active){
      active=false;
      size=null;
      stopRecording();
      controls(false);
      doc.body.classList.remove('game-active');
      stage.style.removeProperty('--game-width');
      stage.style.removeProperty('--game-height');
    }
    video.pause();
    video.srcObject=null;
    dispose(previous.stream);
    changed();
    if(message)notify(message);
  }
  async function start(){
    if(!supported||session)return;
    if(recording())return notify('현재 녹화를 저장한 뒤 게임 창을 선택하세요.');
    const current=session={abort:new AbortController()};
    const {signal}=current.abort;
    changed();
    try{
      // Keep this in the click task. The browser owns the chooser every time.
      const stream=await media.getDisplayMedia({
        video:{displaySurface:'window',frameRate:{ideal:FPS,max:FPS}},audio:false,
        selfBrowserSurface:'exclude',monitorTypeSurfaces:'exclude',surfaceSwitching:'exclude'
      });
      if(session!==current)return dispose(stream);
      current.stream=stream;
      const [track]=stream.getVideoTracks();
      const type=track?.getSettings?.().displaySurface;
      if(!track||track.readyState!=='live')return stop('공유할 수 있는 게임 영상을 찾지 못했어요.');
      if(!type)return stop('이 브라우저에서는 창과 전체 화면을 구별할 수 없어요. 데스크톱 Chrome에서 시도하세요.');
      if(!['window','browser'].includes(type)){
        return stop('전체 화면은 사용할 수 없어요. 게임 창이나 게임 탭만 선택하세요.');
      }
      function ended(){stop('게임 공유가 종료됐어요.');}
      track.addEventListener('ended',ended,{signal});
      video.addEventListener('error',ended,{signal});
      timeout=setTimeout(()=>stop('게임 영상이 열리지 않았어요. 창 모드에서 다시 선택하세요.'),12000);
      video.srcObject=stream;
      await video.play();
      if(session!==current)return;
      clearTimeout(timeout);
      if(!video.videoWidth||!video.videoHeight||track.readyState!=='live')return ended();
      if(recording())return stop('현재 녹화를 저장한 뒤 다시 선택하세요.');
      hidePreviews();
      active=true;
      doc.body.classList.add('game-active');
      controls(true);
      video.addEventListener('resize',()=>{if(video.videoWidth&&video.videoHeight)changed();},{signal});
      host.addEventListener('keydown',e=>{
        if(e.key==='Escape'&&!e.defaultPrevented&&!doc.querySelector('dialog[open]'))ended();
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
  return {supported,start,stop,fit,paint,get active(){return active;},get pending(){return !!session&&!active;}};
}
