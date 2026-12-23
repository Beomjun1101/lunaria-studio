// One separate output target, with no access to the camera preview, node
// monitor or control panel. The studio owns the renderer and both clocks.
export function avatarWindow($,toast,onChange,window=globalThis.window){
  const pip=window.documentPictureInPicture;
  const floats=typeof pip?.requestWindow==='function'&&window.top===window;
  const popup=typeof window.open==='function';
  const quick=$('popAvatar'),top=$('topAvatar'),separate=$('separateAvatar');
  quick.hidden=!floats&&!popup;
  top.hidden=!floats;
  separate.hidden=!popup;
  $('windowNote').hidden=quick.hidden;
  let output=null,opening=false,owner=null,attempt=0;
  function update(){
    const active=!!output;
    $('closeAvatarWindow').hidden=!active;
    quick.setAttribute('aria-pressed',String(active));
    $('popAvatarLabel').textContent=active?'아바타 창 닫기':'다른 화면에 띄우기';
    quick.title=active?'아바타 창 닫기':floats?'아바타만 다른 앱 위에 띄우기':'아바타만 별도 창에 열기';
    for(const button of [quick,top,separate])button.disabled=opening;
  }
  function close(){
    attempt++;
    const prior=output;
    output=owner=null;
    opening=false;
    update();
    if(prior){
      try{prior.win.close();}catch{}
      onChange();
    }
  }
  async function open(floating){
    if(opening)return;
    if(output?.floating===floating&&!output.win.closed){
      output.win.focus();$('broadcast').close();return;
    }
    const token=++attempt;
    opening=true;update();
    let win;
    try{
      // Must run directly in the user gesture, before any network request.
      win=floating?await pip.requestWindow({width:305,height:420}):
        window.open('','_blank','popup=yes,width=390,height=540,resizable=yes');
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
  quick.onclick=()=>output?close():open(floats);
  top.onclick=()=>open(true);
  separate.onclick=()=>open(false);
  $('closeAvatarWindow').onclick=close;
  update();
  function target(model){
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
  return {close,target,get active(){return !!output;}};
}
