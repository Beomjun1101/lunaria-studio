import {gameOverlay,studioOrigin} from './game-overlay.js';

// Only the studio owns the camera and the microphone. Native windows use
// either the local rig stream or an isolated transparent mirror of the model.
export function avatarWindow($,toast,onChange,window=globalThis.window,local){
  const pip=window.documentPictureInPicture;
  const floats=typeof pip?.requestWindow==='function'&&window.top===window;
  const popup=typeof window.open==='function';
  const hosted=window.location?.origin===studioOrigin&&typeof window.fetch==='function'&&
    !/Android|iPhone|iPad|iPod/i.test(window.navigator?.userAgent||'');
  const native=!!local?.native;
  const quick=$('popAvatar'),top=$('topAvatar'),separate=$('separateAvatar');
  const game=$('gameStart'),status=$('gameStatus');
  quick.hidden=!hosted&&!native&&!floats&&!popup;
  top.hidden=!floats;
  separate.hidden=!popup;
  $('windowNote').hidden=!floats&&!popup;
  $('gameSetup').hidden=!hosted;
  const platform=window.navigator?.platform||'';
  $('gameLauncher').textContent=/Win/.test(platform)?'overlay-windows.cmd':
    /Linux/.test(platform)?'bash overlay-linux.sh':'루나리아 투명 창.command';
  let output=null,opening=false,owner=null,attempt=0;
  const bridge=gameOverlay(window,manual=>{
    owner=null;
    update();onChange();
    toast(manual?'투명 창을 닫았어요.':'투명 창 연결이 끊겼어요. 연결 도우미를 확인하세요.');
  });
  function update(){
    if(local?.desktopActive&&output){close();return;}
    const active=!!output||bridge.active||local?.desktopActive===true;
    $('closeAvatarWindow').hidden=!output;
    quick.setAttribute('aria-pressed',String(active));
    $('popAvatarLabel').textContent=active?'아바타 창 닫기':opening?'연결 중…':'다른 화면에 띄우기';
    quick.title=active?'아바타 창 닫기':hosted||native?'게임 위 오른쪽 아래에 투명 창 열기':
      floats?'브라우저 항상 위 창 열기':'아바타만 별도 창에 열기';
    $('gameGuide').hidden=bridge.active;
    game.textContent=bridge.active?'투명 창 닫기':opening?'연결 중…':'게임 위에 투명 창 띄우기';
    quick.disabled=game.disabled=opening;
    top.disabled=separate.disabled=opening||bridge.active||local?.desktopActive===true;
  }
  function close(){
    attempt++;
    const prior=output,connected=bridge.active;
    bridge.close();
    output=owner=null;
    opening=false;
    update();
    if(prior)try{prior.win.close();}catch{}
    if(prior||connected)onChange();
  }
  function options(){
    const dialog=$('broadcast');
    if(!dialog.open&&typeof dialog.showModal==='function')dialog.showModal();
  }
  async function transparent(){
    if(opening)return;
    if(bridge.active){close();$('broadcast').close();return;}
    if(output)close();
    const token=++attempt;
    opening=true;
    status.hidden=true;
    update();
    try{
      if(native){
        if(!await local.toggleDesktop()&&token===attempt){
          $('localStatus').hidden=false;
          options();
        }else $('localStatus').hidden=true;
      }else if(await bridge.start()&&token===attempt){
        $('broadcast').close();
        onChange();
        toast('오른쪽 아래에 투명 창을 열었어요. 드래그로 옮기고 휠로 크기를 바꿔요.');
      }
    }catch(error){
      if(token!==attempt)return;
      status.textContent=error.message==='busy'?'다른 탭에서 투명 창을 사용 중이에요. 그 창을 먼저 닫아 주세요.':
        '도우미를 실행한 뒤 다시 눌러 주세요. 브라우저에서 이 사이트의 로컬 네트워크 접근도 허용해 주세요.';
      status.hidden=false;
      options();
    }finally{if(token===attempt){opening=false;update();}}
  }
  async function open(floating){
    if(opening||bridge.active||local?.desktopActive)return;
    if(output?.floating===floating&&!output.win.closed){
      output.win.focus();$('broadcast').close();return;
    }
    const token=++attempt;
    opening=true;update();
    let win;
    try{
      // Must run directly in the user gesture, before any network request.
      const screen=window.screen;
      const height=Math.round(Math.min((screen?.availHeight||960)*.44,(screen?.availWidth||1280)*.8));
      const width=Math.round(height*.71);
      const left=Math.round((screen?.availLeft||0)+(screen?.availWidth||1280)*.974-width);
      const top=Math.round((screen?.availTop||0)+(screen?.availHeight||960)-height);
      win=floating?await pip.requestWindow({width,height,preferInitialWindowPlacement:true}):
        window.open('','_blank',`popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes`);
      if(!win||win.closed)throw Error('Blocked');
      if(token!==attempt){win.close();return;}
      if(!floating)win.opener=null;
      const doc=win.document;
      doc.title='Lunaria · 아바타';
      doc.documentElement.lang='ko';
      const style=doc.createElement('link');
      style.rel='stylesheet';
      style.href=new URL('./avatar-window.css',import.meta.url).href;
      doc.head.append(style);
      const canvas=doc.createElement('canvas');
      canvas.setAttribute('aria-label','실시간 아바타');
      doc.body.replaceChildren(canvas);
      const prior=output;
      output={win,canvas,floating};
      owner=null;
      win.addEventListener('pagehide',()=>{
        if(output?.win===win){output=owner=null;update();onChange();}
      },{once:true});
      win.addEventListener('keydown',e=>{if(e.key==='Escape'&&output?.win===win)close();});
      prior?.win.close();
      $('broadcast').close();
      onChange();
    }catch{
      if(win&&win!==output?.win)win.close();
      $('broadcast').close();
      toast(floating?'항상 위 창을 열 수 없어요. 방송 출력에서 별도 창을 선택하세요.':
        '이 사이트의 팝업을 허용한 뒤 다시 열어 주세요.');
    }finally{if(token===attempt){opening=false;update();}}
  }
  quick.onclick=()=>output?close():hosted||native?transparent():open(floats);
  game.onclick=transparent;
  top.onclick=()=>open(true);
  separate.onclick=()=>open(false);
  $('closeAvatarWindow').onclick=close;
  update();
  function target(model){
    if(bridge.active){
      const renew=owner&&owner!==model;
      owner=model;
      return bridge.target(renew);
    }
    if(!output)return null;
    const {win}=output;
    if(win.closed){close();return null;}
    if(owner&&owner!==model){
      const replacement=output.canvas.cloneNode(false);
      output.canvas.replaceWith(replacement);
      output.canvas=replacement;
    }
    owner=model;
    const {canvas}=output;
    const scale=Math.min(win.devicePixelRatio||1,2,1525/Math.max(1,win.innerWidth,win.innerHeight));
    const w=Math.max(1,Math.round(win.innerWidth*scale)),h=Math.max(1,Math.round(win.innerHeight*scale));
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    return canvas;
  }
  return {close,target,update,present:bridge.present,get active(){return !!output||bridge.active;}};
}
