import {drawNodeView} from './node-view.js';

// A share has one purpose for its entire lifetime. Neither mode accepts a
// capture stream, a background or an image source from the studio document.
export function createShareWindow($,host,changed){
  const avatar=$('shareAvatar'),nodes=$('shareNodes'),layout=$('shareLayout');
  const status=$('shareState'),stop=$('stopShare'),closeButton=$('closeShare');
  const test=$('testNodes');
  let current=null;
  const available=typeof host.open==='function';
  function message(text){
    if(status.textContent!==text)status.textContent=text;
  }
  function controls(){
    stop.hidden=closeButton.hidden=!current;
    avatar.disabled=nodes.disabled=test.disabled=layout.disabled=!available||!!current;
    if(current){
      $('stopShareLabel').textContent=current.nodes?'노드 창 닫기':'아바타 공유 창 닫기';
      message('공유할 창은 ‘'+current.title+'’입니다. 다른 모드는 이 창을 닫은 후 열 수 있어요.');
    }
  }
  function blank(s){
    if(!s?.canvas)return;
    s.canvas.hidden=true;
    // Reset the backing store too, including a preserved WebGL surface.
    s.canvas.width=s.canvas.width;
    s.blank=true;
  }
  function close(reason='',leave=false){
    const s=current;
    if(!s)return;
    current=null;
    try{blank(s);}catch{}
    try{s.owner?.releaseShared();}catch{}
    if(!leave)try{s.win.close();}catch{}
    controls();
    message(reason||'공유 창을 닫았어요. Discord에서도 공유 종료를 확인하세요.');
    changed();
  }
  const stopNow=()=>close();
  const fail=()=>close('출력을 중단했어요. 전용 창을 다시 열어 주세요.');
  function surface(s){
    const canvas=s.doc.createElement('canvas');
    canvas.width=1280;
    canvas.height=720;
    canvas.hidden=true;
    Object.assign(canvas.style,{width:'100%',height:'100%',objectFit:'contain',pointerEvents:'none'});
    canvas.setAttribute('aria-label',s.title);
    canvas.addEventListener('webglcontextlost',()=>{
      if(current===s&&s.canvas===canvas)fail();
    });
    s.canvas=canvas;
    s.doc.body.replaceChildren(canvas);
  }
  function open(isNodes){
    if(!available||current)return;
    let win;
    try{
      win=host.open('about:blank','_blank','popup=yes,width=960,height=540');
      if(!win||win===host||win.closed)throw Error('No separate window');
      win.opener=null;
      const doc=win.document;
      if(doc===host.document||win.opener!==null||doc.URL!=='about:blank')throw Error('Unexpected context');
      const title=isNodes?'Lunaria · 노드 테스트':'Lunaria · 아바타 전용';
      const policy=doc.createElement('meta');
      policy.httpEquiv='Content-Security-Policy';
      policy.content="default-src 'none'; base-uri 'none'; form-action 'none'";
      doc.head.append(policy);
      // No requests or script in the receiver. Size it synchronously to
      // avoid a flash of the browser default on slow connections.
      for(const el of [doc.documentElement,doc.body]){
        Object.assign(el.style,{width:'100%',height:'100%',margin:'0',overflow:'hidden',
          backgroundColor:'#0e1324',colorScheme:'dark',userSelect:'none'});
      }
      doc.title=title;
      doc.documentElement.lang='ko';
      const s={win,doc,title,nodes:isNodes,layout:layout.checked,blank:true};
      surface(s);
      win.addEventListener('pagehide',()=>{if(current===s)close('',true);},{once:true});
      win.addEventListener('keydown',event=>{
        if(current===s&&event.key==='Escape')stopNow();
      });
      current=s;
      controls();
      $('broadcast').close();
      changed();
    }catch{
      if(current)fail();
      else if(win&&win!==host)try{win.close();}catch{}
      message('전용 창을 열지 못했어요. 브라우저에서 이 사이트의 팝업을 허용해 주세요.');
      if(!$('broadcast').open)$('broadcast').showModal();
    }
  }
  function update(mode,paint){
    const s=current;
    if(!s||s.nodes!==mode)return;
    try{
      if(s.win.closed)return close();
      if(s.win.document!==s.doc||s.doc.body.firstChild!==s.canvas||
         s.doc.body.childNodes.length!==1||s.doc.title!==s.title)return fail();
      paint(s);
    }catch{fail();}
  }
  function drawNodes(points){
    update(true,s=>{
      const ctx=s.canvas.getContext('2d',{alpha:false});
      drawNodeView(ctx,points);
      s.canvas.hidden=false;
    });
  }
  function drawAvatar(model,rig,expectFace,faceReady){
    update(false,s=>{
      s.live ||= expectFace;
      // A live camera going offline must not switch the shared performance to demo.
      if(s.live&&!faceReady){
        if(!s.blank)blank(s);
        message('얼굴 인식 대기 중 · 신호가 돌아올 때까지 아바타 창을 비워 둡니다.');
        return;
      }
      if(s.owner&&s.owner!==model){
        s.owner.releaseShared();
        surface(s);
      }
      s.owner=model;
      model.renderShared(rig,s.canvas,s.layout);
      if(s.blank)message('Discord에서 ‘'+s.title+'’ 창 하나만 선택하세요.');
      s.blank=false;
      s.canvas.hidden=false;
    });
  }
  function interrupt(){
    if(current?.nodes)return drawNodes(null);
    if(current){
      current.live=true;
      try{blank(current);}catch{fail();}
    }
  }
  avatar.onclick=()=>open(false);
  nodes.onclick=test.onclick=()=>open(true);
  stop.onclick=closeButton.onclick=stopNow;
  controls();
  if(!available)message('이 브라우저에서는 전용 창을 열 수 없어요. 데스크톱 브라우저에서 열어 주세요.');
  return {close:stopNow,fail,interrupt,drawNodes,drawAvatar,
    get active(){return !!current;},get avatar(){return current?.nodes===false;}};
}
