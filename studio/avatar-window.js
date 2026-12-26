import {projection} from './render.js';
import {gameOverlay,studioOrigin,mirrorFrame,standbyCheck} from './game-overlay.js';
import {gameScene} from './game-scene.js';

// Only the studio owns the camera and the microphone. Native windows use
// an isolated transparent mirror of the model rendered by this same tab.
export function avatarWindow($,toast,onChange,window=globalThis.window,local,source=()=>({}),hooks){
  const pip=window.documentPictureInPicture;
  const floats=typeof pip?.requestWindow==='function'&&window.top===window;
  const popup=typeof window.open==='function';
  const hosted=window.location?.origin===studioOrigin&&typeof window.fetch==='function'&&
    !/Android|iPhone|iPad|iPod/i.test(window.navigator?.userAgent||'');
  const top=$('topAvatar'),separate=$('separateAvatar');
  const quick=$('quickWindow');
  // Only the desktop renderer can preserve alpha across other applications.
  // PiP and popups are explicit previews in the broadcast dialog.
  quick.hidden=!hosted&&!local?.native;
  const help=$('windowHelp'),copy=$('copyStudio');
  let cancelOpening,localPending=false;
  function explain(message){
    $('windowIssue').textContent=message;
    $('windowHint').textContent=hosted?
      '웹사이트만으로는 다른 앱 위에 투명 창을 만들 수 없어요. 이 컴퓨터에서 루나리아 투명 출력이 이미 켜져 있다면 브라우저의 로컬 네트워크 접근 권한을 확인해 주세요.':
      '이 운영체제용 루나리아 실행 파일로 스튜디오를 열어 주세요.';
    copy.hidden=!hosted;
    copy.textContent='스튜디오 주소 복사';
    help.hidden=false;
  }
  $('dismissWindowHelp').onclick=()=>{help.hidden=true;quick.focus?.();};
  copy.onclick=async()=>{
    const address=window.location.origin+'/';
    try{
      await window.navigator.clipboard.writeText(address);
      copy.textContent='주소를 복사했어요';
    }catch{
      $('windowIssue').textContent=address;
    }
  };
  const game=$('gameStart'),status=$('gameStatus');
  const mode=$('displayMode'),pref='lunaria.quickDisplay.v1';
  const initialTitle=window.document?.title;
  const scene=gameScene($,window,()=>{
    if(!scene.active&&!scene.pending&&mode.value==='both'){
      // The browser can end the share while the local permission prompt
      // is still open. Invalidate both the pending request and its token.
      if(opening||bridge.active){
        attempt++;
        opening=false;
        bridge.close();
        owner=frame=null;
      }
      help.hidden=status.hidden=true;
      if(initialTitle)window.document.title=initialTitle;
    }
    update(false);onChange();
  },toast,hooks);
  const canMix=hosted&&scene.supported;
  mode.hidden=!canMix;
  mode.value=canMix?'scene':'desktop';
  if(canMix)try{
    const saved=window.localStorage?.getItem(pref);
    if(saved==='desktop'||saved==='both')mode.value=saved;
  }catch{}
  mode.onchange=()=>{
    try{window.localStorage?.setItem(pref,mode.value);}catch{}
    status.hidden=true;
    update(false);
  };
  top.hidden=!floats;
  separate.hidden=!popup;
  $('windowNote').hidden=!floats&&!popup;
  $('gameSetup').hidden=!hosted;
  if(hosted)standbyCheck($,window);
  const platform=window.navigator?.platform||'';
  $('gameLauncher').textContent=/Win/.test(platform)?'overlay-windows.cmd':
    /Linux/.test(platform)?'bash overlay-linux.sh':'루나리아 투명 창.command';
  let output=null,opening=false,owner=null,attempt=0,frame=null;
  function framing(){
    const studio=source(),screen=window.screen;
    const surface=scene.active?scene.fit():null;
    return mirrorFrame(surface?.clientWidth||studio.width||screen?.availWidth||1280,
      surface?.clientHeight||studio.height||screen?.availHeight||720,
      screen,studio.settings??{placeSize:1},studio.project??projection);
  }
  function bounds(rect){
    const screen=window.screen;
    const w=screen?.availWidth||1280,h=screen?.availHeight||720;
    return {left:Math.round((screen?.availLeft||0)+rect.x*w),top:Math.round((screen?.availTop||0)+rect.y*h),
      width:Math.max(1,Math.round(rect.w*w)),height:Math.max(1,Math.round(rect.h*h))};
  }
  // Document PiP can be smaller than the requested viewport. Snapshot its
  // limits at open and at a studio size change, never on a manual resize.
  function measurePiP(panel){
    const {innerWidth:width,innerHeight:height}=panel.win;
    if(width<=0||height<=0)return;
    panel.available={width,height};
    panel.bounds=null;
    panel.request=null;
  }
  if(floats)$('placeSize')?.addEventListener?.('change',()=>{
    const panel=output;
    if(!panel?.floating||panel.win.closed)return;
    const {win}=panel;
    const {width,height}=bounds(framing().layout);
    measurePiP(panel);
    if(!panel.available)return;
    const dx=width-win.innerWidth,dy=height-win.innerHeight;
    if(!dx&&!dy)return;
    // PiP resize consumes transient activation. Make exactly one attempt
    // from the slider gesture and accept the browser's final dimensions.
    try{
      panel.request={width,height,until:performance.now()+300};
      if(typeof win.resizeBy==='function')win.resizeBy(dx,dy);
      else if(typeof win.resizeTo==='function')win.resizeTo((win.outerWidth||win.innerWidth)+dx,
        (win.outerHeight||win.innerHeight)+dy);
      else panel.request=null;
    }catch{panel.request=null;}
    if(win.innerWidth!==panel.available.width||win.innerHeight!==panel.available.height)measurePiP(panel);
  });
  const bridge=gameOverlay(window,(manual,reason)=>{
    owner=frame=null;
    if(local?.mirrorActive)void local.toggleDesktop();
    if(scene.active){
      status.textContent=manual?'투명 창이 닫혀 방송 합성만 진행 중이에요.':'투명 출력 연결이 끊겨 방송 합성만 진행 중이에요.';
      status.hidden=false;
    }
    update(false);onChange();
    if(manual)toast('투명 창을 닫았어요.');
    else explain(reason==='no-paint'?'아바타가 투명 창에 그려지지 않아 연결을 종료했어요.':'투명 출력 연결이 끊겼어요.');
  },retrying=>toast(retrying?'투명 창을 다시 연결하고 있어요.':'투명 창이 다시 연결됐어요.'),()=>{
    update(false);
    toast('아바타만 화면에 띄웠어요. 위치와 크기는 방송 배치에서 조절하세요.');
  });
  function update(sync=true){
    if(sync){
      if(local?.desktopActive&&(output||opening))close();
      const previous=bridge.active;
      bridge.syncLocal(!!local?.mirrorActive);
      if(previous!==bridge.active){owner=frame=null;onChange();}
    }
    const native=bridge.active||!!local?.desktopActive;
    const both=canMix&&mode.value==='both'&&(!native||scene.active);
    const mix=both||canMix&&mode.value==='scene'&&!native;
    const active=!!output||native||scene.active;
    const busy=opening||localPending||scene.pending;
    mode.disabled=busy||native||scene.active;
    $('sceneHint').hidden=!mix||both;
    $('desktopHint').hidden=mix;
    $('bothHint').hidden=!both;
    $('gameExpandHint').hidden=!mix||$('expand').hidden;
    $('gameSharpMode').hidden=!mix;
    $('retryDesktop').hidden=!both||!scene.active||native||busy;
    $('sceneBadge').hidden=!scene.active||!both||busy||native;
    $('sceneBadge').textContent='방송만';
    if(both&&scene.active&&initialTitle){
      const label=opening||bridge.waiting?'투명 출력 연결 중':native?'게임 + 방송':'방송만 · 투명 출력 꺼짐';
      window.document.title=label+' | '+initialTitle;
    }
    $('closeAvatarWindow').hidden=!output;
    $('onair').setAttribute('data-window',active?'active':'off');
    $('gameGuide').hidden=bridge.active||mix&&!both;
    const endText=both&&native?'두 출력 종료':'게임 공유 종료';
    game.textContent=mix?(scene.active?endText:both?'게임 창 선택 후 동시 표시':'게임 창 선택'):
      bridge.active?'투명 창 닫기':opening?'연결 중…':'게임 위에 투명 창 띄우기';
    quick.disabled=!scene.active&&(busy||(!native&&$('avatarPicker').disabled===true));
    game.disabled=quick.disabled;
    top.disabled=separate.disabled=busy||native||scene.active;
    quick.setAttribute('aria-pressed',String(native||scene.active));
    quick.setAttribute('aria-busy',String(busy||bridge.waiting));
    $('quickWindowLabel').textContent=scene.pending?'게임 창 선택 중…':scene.active?endText:localPending&&native?'내리는 중…':
      busy||bridge.waiting?'띄우는 중…':native?'화면에서 내리기':'화면에 띄우기';
    quick.title=scene.active?endText+' · Esc':
      bridge.waiting?'투명 출력 취소':native?'화면에서 아바타 내리기':
      '게임과 다른 앱 위에 배경과 테두리 없이 아바타만 표시';
  }
  function close(){
    attempt++;
    scene.stop();
    cancelOpening?.();
    help.hidden=true;
    const prior=output,connected=bridge.active;
    bridge.close();
    output=owner=frame=null;
    opening=false;
    update(false);
    if(prior)try{prior.win.close();}catch{}
    if(prior||connected)onChange();
  }
  // A resolved request can still represent a closed or 0x0 surface. Don't
  // commit a mirror until the browser supplies a real viewport. Bound both
  // the API call and the layout wait, including late results after logout.
  function readyWindow(create){
    return new Promise((resolve,reject)=>{
      let panel,done=false,poll;
      const discard=w=>{try{if(w&&w!==window&&w!==output?.win)w.close();}catch{}};
      const fail=()=>{
        if(done)return;
        finish();
        discard(panel);
        reject(Error('No visible window'));
      };
      const timer=setTimeout(fail,2200);
      cancelOpening=fail;
      function finish(){
        done=true;
        clearTimeout(timer);
        clearTimeout(poll);
        cancelOpening=null;
      }
      function check(){
        if(done)return;
        try{
          if(!panel||panel===window||panel.closed)return fail();
          if(panel.innerWidth>0&&panel.innerHeight>0){
            finish();
            resolve(panel);
          }else poll=setTimeout(check,32);
        }catch{fail();}
      }
      // Call create synchronously while the click still authorizes a window.
      try{
        Promise.resolve(create()).then(w=>{
          if(done){discard(w);return;}
          panel=w;
          check();
        },fail);
      }catch{fail();}
    });
  }
  async function transparent(){
    if(!hosted||opening)return;
    if(bridge.active){close();$('broadcast').close();return;}
    if(output)close();
    const token=++attempt;
    opening=true;
    status.hidden=help.hidden=true;
    update();
    try{
      if(await bridge.start()&&token===attempt){
        $('broadcast').close();
        onChange();
        if(!bridge.waiting)toast('투명 출력에 연결했어요. 위치와 크기는 방송 배치에서 조절하세요.');
      }
    }catch(error){
      if(token!==attempt)return;
      const busy=error.message==='busy';
      const message=error.message==='update'?'투명 출력 실행 파일을 최신 버전으로 업데이트해 주세요.':
        busy?'다른 탭에서 투명 출력을 사용 중이에요. 그 탭에서 먼저 내려 주세요.':
        '이 컴퓨터의 투명 출력에 연결하지 못했어요.';
      status.textContent=scene.active?message+' 방송 합성만 유지 중이에요.':message;
      status.hidden=false;
      $('gameGuide').open=!busy;
      if(!$('broadcast').open){
        if(busy)toast(message);
        else explain(status.textContent);
      }
    }finally{if(token===attempt){opening=false;update();}}
  }
  async function openLocal(){
    if(output)close();
    const token=++attempt;
    const closing=local.desktopActive;
    help.hidden=true;
    localPending=true;
    update(false);
    try{
      const ok=await local.toggleDesktop();
      if(!ok&&token===attempt){
        if(closing)toast('화면에서 아바타를 내리지 못했어요. 다시 눌러 주세요.');
        else explain('이 컴퓨터에서 투명 출력을 시작하지 못했어요.');
      }
    }finally{localPending=false;update();}
  }
  async function open(floating){
    if(opening||bridge.active||local?.desktopActive)return;
    if(output?.floating===floating&&!output.win.closed){
      output.win.focus();$('broadcast').close();return;
    }
    const token=++attempt;
    help.hidden=true;
    opening=true;update();
    let win;
    try{
      // Must run directly in the user gesture, before any network request.
      const {width,height,left,top}=bounds(framing().layout);
      if(floating){
        win=await readyWindow(()=>pip.requestWindow({width,height,preferInitialWindowPlacement:true}));
      }else{
        win=await readyWindow(()=>window.open('','_blank',`popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=no`));
      }
      if(!win||win===window||win.closed)throw Error('Blocked');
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
      if(floating){
        measurePiP(output);
        win.addEventListener('resize',()=>{
          if(output?.win!==win)return;
          const {available,request}=output;
          if(!available)return measurePiP(output);
          if(!request||performance.now()>request.until)return;
          // Some browsers silently ignore resizeBy. Ignore unrelated
          // edge drags that move away from the requested dimensions.
          const distance=(w,h)=>Math.abs(request.width-w)+Math.abs(request.height-h);
          if(distance(win.innerWidth,win.innerHeight)<distance(available.width,available.height))measurePiP(output);
        });
      }
      owner=null;
      win.addEventListener('pagehide',()=>{
        if(output?.win!==win)return;
        output=owner=frame=null;
        update();onChange();
      },{once:true});
      win.addEventListener('keydown',e=>{if(e.key==='Escape'&&output?.win===win)close();});
      prior?.win.close();
      $('broadcast').close();
      onChange();
    }catch{
      if(token!==attempt)return;
      if(output?.win===win&&win){output=owner=frame=null;}
      if(win&&win!==window&&win!==output?.win)win.close();
      $('broadcast').close();
      if(!floating)toast('이 사이트의 팝업을 허용한 뒤 다시 열어 주세요.');
      else toast(popup?'항상 위 창을 열 수 없어요. 방송 출력에서 별도 창을 선택하세요.':
        '이 브라우저에서는 아바타 창을 열 수 없어요. Chrome에서 시도해 주세요.');
    }finally{if(token===attempt){opening=false;update();}}
  }
  function toggle(){
    if(quick.disabled||scene.safe)return;
    if(local?.native)return openLocal();
    if(!canMix||mode.value==='desktop'||(bridge.active&&!scene.active))return transparent();
    $('broadcast').close();
    help.hidden=status.hidden=true;
    if(scene.active)return scene.stop('게임 공유가 종료됐어요.');
    if(output)close();
    const both=mode.value==='both';
    return scene.start().then(started=>{
      if(started&&both&&scene.active)return transparent();
    });
  }
  $('retryDesktop').onclick=()=>{
    if(scene.active&&!bridge.active&&mode.value==='both')return transparent();
  };
  game.onclick=toggle;
  quick.onclick=()=>{
    if(quick.disabled||quick.hidden||scene.safe)return;
    // A stored broadcast choice must never turn a desktop click into a
    // display-capture request. Only the broadcast dialog starts sharing.
    if(scene.active||local?.native)return toggle();
    return transparent();
  };
  top.onclick=()=>open(true);
  separate.onclick=()=>open(false);
  $('closeAvatarWindow').onclick=close;
  update();
  function target(model){
    if(!output&&!bridge.active)return null;
    if(output?.win.closed){close();return null;}
    const renew=owner&&owner!==model;
    owner=model;
    frame=framing();
    if(output){
      const {win,floating}=output;
      if(renew){
        const replacement=output.canvas.cloneNode(false);
        output.canvas.replaceWith(replacement);
        output.canvas=replacement;
      }
      // Browser chrome may have its own resize handles. A manually resized
      // window must not be used as the scale input for the avatar.
      const {width,height,left,top}=bounds(frame.layout);
      const key=[width,height,left,top].join(',');
      if(output.bounds!==key){
        output.bounds=key;
        if(output.canvas.style){
          const room=output.available;
          const fit=room?Math.min(1,room.width/width,room.height/height):1;
          output.canvas.style.width=width*fit+'px';
          output.canvas.style.height=height*fit+'px';
        }
        if(!floating){
          try{
            win.resizeTo?.(width+Math.max(0,win.outerWidth-win.innerWidth),
              height+Math.max(0,win.outerHeight-win.innerHeight));
            win.moveTo?.(left,top);
          }catch{} // Browsers can disallow programmatic window positioning.
        }
      }
    }
    const canvas=output?.canvas??bridge.target(renew);
    if(canvas.width!==frame.width)canvas.width=frame.width;
    if(canvas.height!==frame.height)canvas.height=frame.height;
    return canvas;
  }
  function present(){if(frame&&bridge.active)bridge.present(frame.layout);}
  return {close,target,update,present,scene,sampleRate:bridge.sampleRate,obsStatus:bridge.obsStatus,syncTicks:bridge.syncTicks,syncKeys:bridge.syncKeys,get viewport(){return frame?.viewport;},
    get mirroring(){return bridge.active;},
    get opening(){return opening||scene.pending;},get active(){return !!output||bridge.active;}};
}
