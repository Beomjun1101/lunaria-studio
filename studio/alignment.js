import {avatarFor} from './avatars.js';
import {projection} from './render.js';
import {clamp,eyes as anchors} from './physics.js';

const zero={x:0,y:0};
const mean=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const plus=(p,d)=>({x:p.x+(d?.x??0),y:p.y+(d?.y??0)});
const joints={eye:'눈',shoulder:'어깨',elbow:'팔꿈치'};
const editable=new Set(['0','1'].flatMap(side=>Object.keys(joints).map(name=>side+name)));
const label=key=>(key[0]==='0'?'왼쪽 ':'오른쪽 ')+joints[key.slice(1)];

// Fit the portrait to the observed eye midpoint and shoulder span. All
// corrections are stored in illustration units, independent of camera size.
export function jointFrame(nodes,rig,width,height){
  const ref=nodes?.reference;
  if(!ref||![ref.x,ref.y,ref.width,nodes.aspect].every(Number.isFinite)||
     ref.width<=0||nodes.aspect<=0)return null;
  const w=Math.min(width,height*nodes.aspect),h=w/nodes.aspect;
  const left=(width-w)/2,top=(height-h)/2;
  const mirror=p=>({x:left+(1-p.x)*w,y:top+p.y*h});
  const center=mirror(nodes.reference);
  const eyeMap=rig.profile?.eyes??anchors;
  const head=rig.trackedHead??((x,y)=>rig.head(x,y));
  const eyes=[head(eyeMap.left,eyeMap.y),head(eyeMap.right,eyeMap.y)];
  const pivot=mean(...eyes);
  const a=nodes.arms?.[0]?.shoulder,b=nodes.arms?.[1]?.shoulder;
  const faceScale=nodes.reference.width*w/(rig.profile?.handUnit??354);
  const bodyScale=Number.isFinite(a?.x)&&Number.isFinite(b?.x)?(a.x-b.x)*w/(2*(rig.profile?.shoulder??306.5)):faceScale;
  // After a cut or an occlusion the old face reference can describe a
  // different distance from the lens. Pin the overlay to the observed
  // shoulders until eyes are available again.
  const shoulders=!nodes.eyes?.length&&a&&b&&a.x-b.x>.055&&
    [a.x,a.y,b.x,b.y].every(Number.isFinite);
  const origin=shoulders?mirror(mean(a,b)):center;
  const anchor=shoulders?mean(rig.arms[0].shoulder,rig.arms[1].shoulder):pivot;
  const span=rig.arms[1].shoulder.x-rig.arms[0].shoulder.x;
  const scale=shoulders?(a.x-b.x)*w/Math.max(1,span):
    clamp(bodyScale,faceScale*.84,faceScale*1.22)*.66+faceScale*.34;
  const x=origin.x-anchor.x*scale,y=origin.y-anchor.y*scale;
  const project=p=>({x:x+p.x*scale,y:y+p.y*scale});
  const source={},target={};
  for(let i=0;i<2;i++){
    const arm=rig.arms[i],camera=nodes.arms?.[i],hand=nodes.hands?.[i];
    const mark=(id,p,q)=>{
      if(!p||!q||![p.x,p.y,q.x,q.y].every(Number.isFinite))return;
      source[i+id]=mirror(p);
      target[i+id]=project(q);
    };
    mark('eye',nodes.eyes?.[i],eyes[i]);
    mark('shoulder',camera?.shoulder,arm.shoulder);
    mark('elbow',camera?.elbow,arm.elbow);
    mark('wrist',hand?.[0]??camera?.wrist,arm.wrist);
    if(hand){
      const positions=arm.landmarks();
      for(let k=1;k<=20;k++)mark(String(k),hand[k],positions?.[k]);
    }
  }
  for(const [id,anchor] of Object.entries(rig.profile?.face??{})){
    const point=nodes.features?.[id];
    if(!Number.isFinite(point?.x)||!Number.isFinite(point.y))continue;
    source[id]=mirror(point);
    target[id]=project(head(...anchor));
  }
  return {source,target,scale,x,y,left,top,w,h};
}

// Both calibration layers are limited to eyes, shoulders and elbows.
// Wrist position, palm rotation and fingers always follow the detector.
export function correctMotion(live,offsets,reach=70,profile=avatarFor("lunaria")){
  if(!live||!offsets||!Object.keys(offsets).some(key=>editable.has(key)))return live;
  const result={...live};
  const a=offsets['0eye']??zero,b=offsets['1eye']??zero;
  result.x=clamp((live.x||0)+(a.x+b.x)/144,-1,1);
  result.y=clamp((live.y||0)+(a.y+b.y)/84,-1,1);
  result.roll=clamp((live.roll||0)+(b.y-a.y)/45,-1,1);
  const left=offsets['0shoulder']??zero,right=offsets['1shoulder']??zero;
  result.shoulderTilt=clamp((live.shoulderTilt||0)+(right.y-left.y)/330,-.38,.38);
  result.shoulderShift=clamp((live.shoulderShift||0)+(right.x+left.x)/190,-.55,.55);
  result.shoulderLift=clamp((live.shoulderLift||0)+(right.y+left.y)/180,-.4,.4);
  const unit=profile.handUnit*reach/70;
  result.hands=live.hands?.map((hand,i)=>{
    if(!hand)return null;
    const adjusted={...hand};
    for(const joint of ['shoulder','elbow']){
      const bias=offsets[i+joint];
      if(!bias)continue;
      for(const key of ['x','y']){
        const field=joint+key.toUpperCase();
        if(Number.isFinite(hand[field]))adjusted[field]+=bias[key]/unit;
      }
    }
    return adjusted;
  });
  return result;
}

function drawSkeleton(ctx,frame,source,offsets,selected){
  const points={};
  for(const [id,p] of Object.entries(frame[source?'source':'target'])){
    const d=editable.has(id)?offsets[id]??zero:zero;
    points[id]=plus(p,{x:d.x*frame.scale,y:d.y*frame.scale});
  }
  const color=source?'#65ebd6':'#c2a2ff';
  ctx.strokeStyle=color;
  ctx.lineWidth=selected?3:1.8;
  ctx.globalAlpha=selected?1:.75;
  ctx.beginPath();
  const link=(a,b)=>{
    const p=points[a],q=points[b];
    if(p&&q){ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);}
  };
  link('0shoulder','1shoulder');
  link('0eye','1eye');
  link('browL','0eye');link('browR','1eye');
  link('0eye','nose');link('1eye','nose');
  link('nose','mouth');link('mouth','chin');
  for(const side of ['0','1']){
    link(side+'shoulder',side+'elbow');
    link(side+'elbow',side+'wrist');
    for(let k=1;k<=20;k++)link(side+(k%4===1?'wrist':k-1),side+k);
  }
  ctx.stroke();
  for(const [id,p] of Object.entries(points)){
    const movable=editable.has(id),active=selected&&movable;
    ctx.beginPath();
    ctx.arc(p.x,p.y,movable?(selected?8:7):id.endsWith('wrist')?5:3.8,0,2*Math.PI);
    ctx.fillStyle=active?color:'#1e2035';
    ctx.fill();
    ctx.lineWidth=active?1.6:2;
    ctx.strokeStyle=active?'#131624':color;
    ctx.stroke();
  }
  ctx.globalAlpha=1;
  return points;
}

export function createAlignment($,onOpen){
  const dialog=$('alignDialog'),map=$('alignMap'),video=$('input');
  const preview=$('alignedPreview'),toggle=$('overlayCamera');
  const base=document.createElement('canvas'),model=document.createElement('canvas');
  for(const layer of [base,model]){layer.width=map.width;layer.height=map.height;}
  let frame,handles,drag,frozen=false,source=true,applied={},draft=[{},{}];
  let profile=avatarFor('lunaria');
  const storageKey=()=> 'lunaria.joints.'+profile.id;
  const persist=()=>{
    try{window.localStorage.setItem(storageKey(),JSON.stringify(applied));}catch{}
  };
  function setProfile(id){
    if(profile.id!==id)close();
    profile=avatarFor(id);
    applied={};
    try{
      // Only hand-edited offsets are persisted. Camera nodes stay local
      // to the frame, including when an alignment draft is cancelled.
      const record=JSON.parse(window.localStorage.getItem(storageKey()));
      for(const key of editable){
        const p=record?.[key];
        if(Number.isFinite(p?.x)&&Number.isFinite(p.y))
          applied[key]={x:clamp(p.x,-200,200),y:clamp(p.y,-200,200)};
      }
    }catch{}
  }
  const status=text=>{if($('alignStatus').textContent!==text)$('alignStatus').textContent=text;};
  function freeze(value){
    frozen=value;
    $('alignFreeze').textContent=value?'다시 움직이기':'멈춰서 조정';
    drag=null;
  }
  function clear(canvas){canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);}
  function clearPreview(){
    if(!preview.hidden){preview.hidden=true;clear(preview);}
  }
  function clearFrame(){
    freeze(false);
    frame=handles=null;
    for(const layer of [base,model,map])clear(layer);
  }
  function discard(){
    clearFrame();
    draft=[{},{}];
  }
  function close(){
    toggle.checked=false;
    clearPreview();
    if(dialog.open)dialog.close();
    discard();
  }
  function compose(ctx,webcam,portrait){
    ctx.save();
    ctx.fillStyle='#101322';
    ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height);
    ctx.drawImage(webcam,0,0,ctx.canvas.width,ctx.canvas.height);
    ctx.globalAlpha=Number($('alignOpacity').value)/100;
    ctx.drawImage(portrait,0,0,ctx.canvas.width,ctx.canvas.height);
    ctx.restore();
  }
  function paint(){
    if(!frame)return;
    const ctx=map.getContext('2d');
    compose(ctx,base,model);
    drawSkeleton(ctx,frame,!source,draft[source?1:0],false);
    handles=drawSkeleton(ctx,frame,source,draft[source?0:1],true);
  }
  function choose(which){
    source=which;drag=null;
    $('alignSource').setAttribute('aria-pressed',String(which));
    $('alignTarget').setAttribute('aria-pressed',String(!which));
    paint();
  }
  $('alignOpen').onclick=()=>{
    onOpen();
    discard();
    choose(true);
    status('양손과 어깨를 카메라에 보여 주세요.');
    dialog.showModal();
  };
  $('alignSource').onclick=()=>choose(true);
  $('alignTarget').onclick=()=>choose(false);
  $('alignClose').onclick=()=>dialog.close();
  dialog.addEventListener('close',discard);
  $('alignOpacity').oninput=paint;
  $('alignFreeze').onclick=()=>{
    if(!frame)return;
    freeze(!frozen);
    if(frozen)status('눈·어깨·팔꿈치의 색이 채워진 점을 끌어 보세요.');
  };
  $('alignReset').onclick=()=>{
    draft=[{},{}];applied={};persist();freeze(false);
    status('관절 보정을 초기화했어요.');
  };
  $('alignApply').onclick=()=>{
    for(const group of draft)for(const [key,d] of Object.entries(group)){
      if(!editable.has(key))continue;
      const p=plus(applied[key]??zero,d);
      applied[key]={x:clamp(p.x,-200,200),y:clamp(p.y,-200,200)};
    }
    persist();
    dialog.close();
  };
  const point=e=>{
    const r=map.getBoundingClientRect();
    return {x:(e.clientX-r.left)*map.width/r.width,y:(e.clientY-r.top)*map.height/r.height};
  };
  map.onpointerdown=e=>{
    if(!handles||!frame||drag)return;
    const p=point(e);
    // A hand can pass in front of an elbow or eye on either layer. Do
    // not let a click on the visible hand move the underlying anchor.
    for(const layer of [frame.source,frame.target]){
      for(const [id,q] of Object.entries(layer)){
        if(!editable.has(id)&&Math.hypot(q.x-p.x,q.y-p.y)<=9){
          status('손목과 손가락은 웹캠을 따라가요.');
          return;
        }
      }
    }
    let key,best=27;
    for(const [id,q] of Object.entries(handles)){
      if(!editable.has(id))continue;
      const d=Math.hypot(q.x-p.x,q.y-p.y);
      if(d<best){best=d;key=id;}
    }
    if(key==null)return;
    freeze(true);
    drag={key,p,pointerId:e.pointerId,from:draft[source?0:1][key]??zero};
    map.setPointerCapture(e.pointerId);
    status((source?'내 관절 · ':'아바타 관절 · ')+label(key));
  };
  map.onpointermove=e=>{
    if(!drag||!frame||e.pointerId!==drag.pointerId)return;
    const p=point(e),{key,from}=drag;
    draft[source?0:1][key]={
      x:clamp(from.x+(p.x-drag.p.x)/frame.scale,-190,190),
      y:clamp(from.y+(p.y-drag.p.y)/frame.scale,-190,190)
    };
    paint();
  };
  map.onlostpointercapture=e=>{if(e?.pointerId===undefined||e.pointerId===drag?.pointerId)drag=null;};
  for(const id of ['only','logout','panel','onair'])$(id).addEventListener('click',close);
  $('reset').addEventListener('click',()=>{close();applied={};persist();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)close();});
  document.addEventListener('fullscreenchange',close);
  video.addEventListener('emptied',close);
  toggle.onchange=()=>{
    if(toggle.checked)return onOpen();
    clearPreview();
    if(!dialog.open)discard();
  };
  function drawLayers(cameraCanvas,portraitCanvas,f,rig,view){
    const cam=cameraCanvas.getContext('2d'),ink=portraitCanvas.getContext('2d');
    cam.fillStyle='#101322';
    cam.fillRect(0,0,cameraCanvas.width,cameraCanvas.height);
    cam.save();
    cam.translate(f.left+f.w,f.top);cam.scale(-1,1);
    try{cam.drawImage(video,0,0,f.w,f.h);}
    catch{return false;} // The stream may end after checking readyState.
    finally{cam.restore();}
    clear(portraitCanvas);
    const avatar=$('avatar');
    const viewport=projection(avatar.width,avatar.height,view,rig.settings);
    const scale=f.scale/viewport.scale;
    ink.drawImage(avatar,f.x-viewport.x*scale,f.y-viewport.y*scale,
      avatar.width*scale,avatar.height*scale);
    return true;
  }
  function lostFrame(){
    // Opacity and side controls can repaint even between camera frames.
    // Invalidate their handles and raw pixels too, preserving draft offsets.
    clearPreview();
    clearFrame();
    status('카메라에서 관절을 찾고 있어요.');
  }
  function draw(nodes,rig,view){
    if(!dialog.open&&!toggle.checked)return;
    if(document.hidden||document.body.classList.contains('only'))return close();
    if(video.readyState<2)return lostFrame();
    if(dialog.open&&frozen)return;
    frame=jointFrame(nodes,rig,map.width,map.height);
    if(!frame||!drawLayers(base,model,frame,rig,view))return lostFrame();
    if(dialog.open){
      paint();
      status('관절 '+Object.keys(handles).length+'개 연결 · 눈·어깨·팔꿈치만 보정할 수 있어요.');
    }
    if(toggle.checked){
      if(preview.width!==map.width)preview.width=map.width;
      if(preview.height!==map.height)preview.height=map.height;
      compose(preview.getContext('2d'),base,model);
      preview.hidden=false;
    }
  }
  return {draw,close,setProfile,offsets:()=>applied,correct:(live,reach)=>correctMotion(live,applied,reach,profile),
    get active(){return dialog.open||toggle.checked;}};
}
