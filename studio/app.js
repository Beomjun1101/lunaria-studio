import {connectOutput} from './output-control.js';
import {FPS,FrameClock} from './clock.js';
import {Rig, clamp, demo, rest, ExpressionMixer} from './physics.js';
import {createModel,projection} from './render.js';
import {gestureDemo} from './hands.js';
import {setupVoice} from './voice.js';
import {createCamera} from './camera.js';
import {createJointMonitor} from './joints.js';
import {createAlignment} from './alignment.js';

const $ = id=>document.getElementById(id);
const stage = $('stage'), avatar = $('avatar');
const icons = {
  broadcast:'<rect x="2" y="4" width="20" height="14" rx="3"/><path d="M8 21h8m-4-3v3m-2-13 5 3-5 3Z"/>',
  mic:'<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"/>',
  hand:'<path d="M7 13V5a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-12 5l-5-7q0-3 3-2l2 2"/>',
  moon:'<path fill="currentColor" stroke="none" d="M19.8 17.4A10 10 0 0 1 8.5 1.9a10.6 10.6 0 1 0 11.3 15.5"/><path fill="currentColor" stroke="none" d="M15.5 1c.9 5 1.8 6 6.3 7-4.5 1-5.4 2-6.3 7-1-5-1.9-6-6.4-7 4.5-1 5.4-2 6.4-7"/><path d="M21 13v3m-1.5-1.5h3"/>',
  pause:'<rect x="5" y="4" width="4" height="16" rx="1"/><rect x="15" y="4" width="4" height="16" rx="1"/>',
  play:'<path d="M6 4l13 8-13 8z"/>',
  camera:'<path d="M3 7h4l2-3h6l2 3h4q1 0 1 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 1-2Z"/><circle cx="12" cy="13" r="4"/>',
  webcam:'<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-3v10l-6-3"/>',
  stop:'<rect x="5" y="5" width="14" height="14" rx="2"/>',
  expand:'<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  exit:'<path d="M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5"/>',
  minus:'<path d="M5 12h14"/>',
  plus:'<path d="M5 12h14M12 5v14"/>',
  focus:'<path d="M8 3H5q-2 0-2 2v3m13-5h3q2 0 2 2v3M3 16v3q0 2 2 2h3m13-5v3q0 2-2 2h-3"/><circle cx="12" cy="12" r="3.5"/>',
  panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  reset:'<path d="M3 4v6h6m-6 0a9 9 0 1 1 2 8"/>',
  smile:'<circle cx="12" cy="12" r="9.5"/><path d="M8 14q4 5 8 0M9 9h.1m5.9 0h.1"/>',
  motion:'<path d="M2 12h4l3-9 5 18 3-9h5"/>',
  landscape:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4-4q-1-1-2 0L5 21"/>'
};
function icon(name) {
  return '<svg viewBox="0 0 24 24" aria-hidden="true">'+icons[name]+'</svg>';
}
document.querySelectorAll('[data-icon]').forEach(node=>node.outerHTML=icon(node.dataset.icon));
const rig = new Rig();
const mixer = new ExpressionMixer();
const view = {zoom:1,x:0,y:0};
const cursor = {x:0,y:0};
const settings = {};
let time = 0, paused = false, selected = 'natural';
let tracking = 'off', toastTimer, drag, uiTimer;
let shakeStart = -10;
let model,handStyle='',manualHands;
const handles = new Map();
// Check browser support without opening a camera, microphone or audio context.
// A missing API should leave the other tools and the offline demo usable.
const policy=document.permissionsPolicy??document.featurePolicy;
const media=typeof navigator.mediaDevices?.getUserMedia==='function';
const canCamera=media && policy?.allowsFeature?.('camera')!==false;
const canVoice=media && policy?.allowsFeature?.('microphone')!==false &&
  typeof window.Audio==='function' && typeof window.AudioContext==='function' &&
  typeof window.AudioWorkletNode==='function' && 'audioWorklet' in window.AudioContext.prototype;
const canSave=typeof URL.createObjectURL==='function' && typeof URL.revokeObjectURL==='function';
const canRecord=canSave && typeof window.MediaRecorder==='function' && typeof avatar.captureStream==='function';
$('webcam').hidden=$('status').hidden=$('gestureHint').hidden=!canCamera;
$('hands').parentElement.hidden=$('reach').parentElement.hidden=!canCamera;
$('microphone').hidden=$('tabs').querySelector('[data-tab="voice"]').hidden=!canVoice;
$('webcam').parentElement.hidden=!canCamera&&!canVoice;
$('paired').parentElement.hidden=!canCamera||!canVoice;
$('record').hidden=!canRecord;
$('record').parentElement.hidden=!canRecord && $('paired').parentElement.hidden;
$('capture').hidden=!canSave || typeof avatar.toBlob!=='function';
$('expand').hidden=document.fullscreenEnabled===false || typeof stage.requestFullscreen!=='function' ||
  typeof document.exitFullscreen!=='function';
$('onair').hidden=typeof $('broadcast').showModal!=='function';
$('alignOpen').hidden=!canCamera || typeof $('alignDialog').showModal!=='function';
if(!canRecord)$('voice').querySelector('.hint').textContent='울림을 막으려면 이어폰을 착용하세요.';
const voice=canVoice?setupVoice($,toast):null;
const output=connectOutput($,toast,syncClock);
$('wideArms').onchange=()=>{settings.wideArms=$('wideArms').checked;};
$('wideArms').onchange();
for(const b of $('tabs').children) b.onclick=()=>{
  for(const tab of $('tabs').children) {
    tab.setAttribute('aria-pressed',tab===b);
    $(tab.dataset.tab).hidden=tab!==b;
  }
};
function setHand(style) {
  if(style && alignment.active)alignment.close();
  handStyle=style;
  handles.clear();
  manualHands = style==='manual' ? gestureDemo('both',0).map((hand,i)=>({
    ...hand,worldX:552+(i?1:-1)*378,worldY:750,angle:0
  })) : null;
  $('manual').setAttribute('aria-pressed',!!manualHands);
  $('manualHint').hidden=!manualHands;
  for (const b of $('gestures').children) b.setAttribute('aria-pressed',style===b.dataset.hand);
}
for(const b of $('gestures').children) b.onclick=()=>{
  paused=false;
  setHand(handStyle===b.dataset.hand?'':b.dataset.hand);
  modeButton();
};
$('manual').onclick=()=>{paused=false;setHand(manualHands?'':'manual');modeButton();};

function worldPosition(e) {
  const {left,top,width:w,height:h}=avatar.getBoundingClientRect();
  const {x,y,scale}=projection(w,h,view,settings);
  return {x:(e.clientX-left-x)/scale,y:(e.clientY-top-y)/scale};
}

function toast(text) {
  clearTimeout(toastTimer);
  $('notice').textContent = text;
  $('notice').hidden = false;
  toastTimer = setTimeout(()=>$('notice').hidden=true,2250);
}

function setButton(id,symbol,text) {
  $(id).innerHTML = icon(symbol)+'<span>'+text+'</span>';
}

function modeButton() {
  $('mode').classList.toggle('live', tracking === 'live');
  if (tracking === 'live') setButton('mode','pause','얼굴 추적 중');
  else if (tracking === 'arms') setButton('mode','stop','팔과 손 추적 중');
  else if (tracking === 'looking') setButton('mode','stop','얼굴 찾는 중');
  else if (tracking !== 'off') setButton('mode','stop','웹캠 연결 중');
  else setButton('mode',paused?'play':'pause',paused?'데모 재생':'데모 재생 중');
  $('mode').title = tracking === 'off' ? '데모 재생 또는 일시 정지' : '웹캠 연결 해제';
}

const updateJoints=createJointMonitor($,$('input'));
const alignment=createAlignment($,()=>{
  setHand('');
  $('hands').checked=true;
  $('hands').onchange();
});
$('hands').onchange=()=>{
  if(handStyle)setHand('');
  settings.hands=$('hands').checked;
  if(!settings.hands && alignment.active)alignment.close();
};
$('hands').onchange();
const camera = createCamera($('input'),(state,message)=>{
  const connected = state !== 'off';
  tracking = state;
  if(!connected){
    alignment.close();
    updateJoints(null,false);
  }
  $('webcam').classList.toggle('active',connected);
  const status = {
    off:'카메라 영상은 이 기기에서만 처리돼요.',
    starting:'브라우저에서 카메라 사용을 허용해 주세요.',
    loading:'얼굴·팔·손 추적 모델을 불러오고 있어요.',
    arms:'팔과 손을 따라가고 있어요. 얼굴이 보이면 표정 추적도 다시 시작해요.',
    looking:'얼굴이 카메라 중앙에 오도록 맞춰 주세요.',
    live:'표정과 고개 움직임을 따라가고 있어요.'
  };
  $('status').textContent = message || status[state];
  $('status').classList.toggle('error',Boolean(message));
  $('calibrate').hidden = state!=='live';
  $('shake').hidden = connected;
  setButton('webcam',connected?'stop':'webcam',connected?'웹캠 연결 해제':'웹캠 연결');
  modeButton();
});

$('webcam').onclick = () => {
  if (camera.active) {
    if ($('paired').checked) voice?.stop();
    return camera.stop();
  }
  setHand('');
  if ($('paired').checked) voice?.start();
  selectPose('natural');
  shakeStart = -10;
  paused = false;
  camera.start();
};
$('shake').onclick = ()=>{
  paused = false;
  shakeStart = time;
  modeButton();
};
$('calibrate').onclick = ()=>{
  if (camera.calibrate()) toast('현재 자세를 정면으로 맞췄어요.');
};
$('mode').onclick = ()=>{
  if (camera.active) return $('webcam').click();
  paused = !paused;
  modeButton();
};
function shutdown() {
  output.stop();
  stopRecording();
  camera.stop();
  voice?.stop();
}
window.addEventListener('pagehide',shutdown);
window.addEventListener('pageshow',e=>{if(e.persisted) location.reload();});
$('logout').onclick=async()=>{
  shutdown();
  try {
    if (!(await fetch('/logout',{method:'POST'})).ok) throw Error();
    location.replace('/');
  } catch {toast('로그아웃에 실패했어요. 연결을 확인하고 다시 시도하세요.');}
};
async function verifySession() {
  try {
    const response=await fetch('/session',{cache:'no-store',redirect:'manual'});
    if (response.status===401 || response.type==='opaqueredirect') {shutdown();location.replace('/');}
  } catch { /* A temporary network interruption must not discard the recording. */ }
}
setInterval(verifySession,30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden) verifySession();});

const inputs = [...document.querySelectorAll('input[type=range]:not(#pitch):not(#alignOpacity)')];
function sync(input) {
  input.style.setProperty('--progress',((input.value-input.min)/(input.max-input.min)*100)+'%');
  input.previousElementSibling.value = input.value+'%';
  settings[input.id] = Number(input.value);
}
for (const input of inputs) {
  sync(input);
  input.oninput = ()=>sync(input);
}

const poses = [...$('expressions').querySelectorAll('button')];
function selectPose(name) {
  selected = name;
  poses.forEach(b=>b.setAttribute('aria-pressed',b.dataset.pose===name));
}
for (const button of poses) button.onclick = ()=>selectPose(button.dataset.pose);
function scene(name) {
  stage.dataset.scene = name;
  for (const item of $('scenes').children) item.setAttribute('aria-pressed',item.dataset.scene===name);
}
for (const item of $('scenes').children) item.onclick = ()=>scene(item.dataset.scene);

function zoom(amount) {
  view.zoom = clamp(Math.round(amount*100)/100,.75,2.25);
  $('percent').textContent = Math.round(view.zoom*100)+'%';
  $('minus').disabled = view.zoom<=.75;
  $('plus').disabled = view.zoom>=2.25;
}
function fit() {
  zoom(1);
  view.x = view.y = 0;
}
$('studioCloseup').onchange=fit;
$('fit').onclick = $('percent').onclick = fit;
$('plus').onclick = ()=>zoom(view.zoom+.1);
$('minus').onclick = ()=>zoom(view.zoom-.1);
avatar.ondblclick = fit;
avatar.onpointerdown = e=>{
  avatar.setPointerCapture(e.pointerId);
  if (manualHands) {
    const {x,y}=worldPosition(e);
    const choices=manualHands.map((h,i)=>{
      const dx=x-h.worldX,dy=y-h.worldY;
      return {i,dx,dy,d:Math.hypot(dx-Math.sin(h.angle)*95,dy+Math.cos(h.angle)*95)};
    }).filter(c=>![...handles.values()].some(p=>p.i===c.i)).sort((a,b)=>a.d-b.d);
    const pick=choices[0];
    if(pick) handles.set(e.pointerId,{...pick,rotate:Math.hypot(pick.dx,pick.dy)>147&&pick.d<220});
    return;
  }
  drag = {x:e.clientX,y:e.clientY,ox:view.x,oy:view.y};
};
avatar.onpointermove = e=>{
  const active=handles.get(e.pointerId);
  if (manualHands && active){
    const h=manualHands[active.i],{x,y}=worldPosition(e);
    if(active.rotate) h.angle=Math.atan2(x-h.worldX,h.worldY-y);
    else {
      h.worldX=clamp(x-active.dx,-320,1424);
      h.worldY=clamp(y-active.dy,-66,1460);
    }
    return;
  }
  const rect = avatar.getBoundingClientRect();
  if (drag) {
    view.x = clamp(drag.ox+(e.clientX-drag.x)/rect.width,-.42,.42);
    view.y = clamp(drag.oy+(e.clientY-drag.y)/rect.height,-.4,.43);
  } else {
    cursor.x = clamp((e.clientX-rect.left)/rect.width*2-1,-1,1);
    cursor.y = clamp((e.clientY-rect.top)/rect.height*2-1,-1,1);
  }
};
avatar.onlostpointercapture = e=>{ drag = null; handles.delete(e.pointerId); };
avatar.onpointerleave = ()=>{cursor.x=cursor.y=0;};
avatar.addEventListener('wheel',e=>{
  if (innerWidth<=760 && !e.ctrlKey) return;
  e.preventDefault();
  zoom(view.zoom * Math.exp(-e.deltaY*.0015));
},{passive:false});

$('reset').onclick = ()=>{
  inputs.forEach(input=>{input.value=input.defaultValue;sync(input);});
  selectPose('natural');
  shakeStart = -10;
  setHand('');
  $('wideArms').checked=false;
  $('wideArms').onchange();
  $('hands').checked=true;
  $('hands').onchange();
  $('studioCloseup').checked=false;
  voice?.reset();
  scene('sky');
  fit();
  toast('기본 설정으로 돌아왔어요.');
};
$('panel').onclick = ()=>{
  const hidden = document.body.classList.toggle('clean');
  $('panel').setAttribute('aria-expanded',!hidden);
};
function wake() {
  stage.classList.remove('quiet');
  clearTimeout(uiTimer);
  if (document.fullscreenElement) uiTimer = setTimeout(()=>stage.classList.add('quiet'),2300);
}
stage.addEventListener('pointermove',wake);
stage.addEventListener('pointerdown',wake);
document.onfullscreenchange = ()=>{
  $('expand').innerHTML = icon(document.fullscreenElement?'exit':'expand');
  wake();
};
$('expand').onclick = async ()=>{
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await stage.requestFullscreen();
  } catch { toast('브라우저에서 전체 화면을 열 수 없어요.'); }
};

function resize(full=false) {
  const scale=full===true?1:model?.budget?.scale??1;
  const ratio=scale*Math.min(2,devicePixelRatio,2140/Math.max(stage.clientWidth,stage.clientHeight));
  const w=Math.max(1,Math.round(stage.clientWidth*ratio)),h=Math.max(1,Math.round(stage.clientHeight*ratio));
  if(avatar.width!==w||avatar.height!==h){avatar.width=w;avatar.height=h;}
}
if(typeof ResizeObserver==='function')new ResizeObserver(resize).observe(stage);
else window.addEventListener('resize',resize);

const sky = new Image();
sky.src='studio/twilight.png';
function paintShot(shot) {
  const w = shot.width, h = shot.height;
  const ctx = shot.getContext('2d');
  if (stage.dataset.scene==='sky') {
    const cover = getComputedStyle(stage).backgroundSize==='cover';
    const scale = Math.max(w/sky.width,h/sky.height);
    if (cover) ctx.drawImage(sky,(w-sky.width*scale)*.25,(h-sky.height*scale)/2,sky.width*scale,sky.height*scale);
    else ctx.drawImage(sky,0,0,w,h);
  } else if (stage.dataset.scene!=='alpha') {
    const gradient = ctx.createLinearGradient(0,0,w,h);
    gradient.addColorStop(0,'#9381cc');
    gradient.addColorStop(1,'#e9cce8');
    ctx.fillStyle = stage.dataset.scene==='iris' ? gradient : getComputedStyle(stage).backgroundColor;
    ctx.fillRect(0,0,w,h);
  }
  ctx.drawImage(avatar,0,0,w,h);
}
function captureCanvas(){
  const c=document.createElement('canvas');
  c.width=avatar.width;c.height=avatar.height;
  return c;
}
$('capture').onclick = ()=>{
  if (!model||!rig.settings) return;
  resize(true);
  const shot=captureCanvas();
  model.render(rig,view);
  paintShot(shot);
  // The next preview frame restores its adaptive resolution.
  shot.toBlob(blob=>{
    if (!blob) return toast('이미지를 저장할 수 없어요.');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'Lunaria-'+Date.now()+'.png';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),3000);
  });
};

let recording;
function stopRecording(){
  const r=recording;
  if(!r) return;
  recording=null;
  syncClock();
  clearTimeout(r.timer);
  if(r.recorder.state!=='inactive') r.recorder.stop();
  r.stream.getTracks().forEach(t=>t.stop());
  $('record').classList.remove('live');
  $('record').textContent='● 녹화';
}
$('record').onclick=()=>{
  if(recording) return stopRecording();
  if(!model || !canRecord)return;
  const canvas=captureCanvas();
  const manual=typeof CanvasCaptureMediaStreamTrack!=='undefined' && 'requestFrame' in CanvasCaptureMediaStreamTrack.prototype;
  let stream;
  try {
    stream=canvas.captureStream(manual?0:FPS);
    const track=voice?.track();
    if(track)stream.addTrack(track.clone());
    const recorder=new MediaRecorder(stream);
    const chunks=[];
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    recorder.onstop=()=>{
      if(recording?.recorder===recorder)stopRecording();
      if(!chunks.length)return toast('녹화된 장면이 없어요.');
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob(chunks,{type:recorder.mimeType}));
      link.download='Lunaria-'+Date.now()+(recorder.mimeType.includes('mp4')?'.mp4':'.webm');
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    };
    recorder.onerror=()=>{stopRecording();toast('녹화가 중단됐어요.');};
    recorder.start(1000);
    recording={recorder,stream,canvas,timer:setTimeout(stopRecording,300000)};
    syncClock();
    $('record').classList.add('live');
    $('record').textContent='■ 저장';
    toast(track?'변조된 음성 포함 · 최대 5분':'무음 녹화 · 최대 5분');
  } catch {
    stream?.getTracks().forEach(t=>t.stop());
    toast('녹화를 시작하지 못했어요.');
  }
};

const frameClock=new FrameClock();
function animate(now) {
  requestAnimationFrame(animate);
  renderFrame(now);
}
function renderFrame(now) {
  if(!frameClock.due(now)) return;
  if(backgroundClock&&!output.active&&!recording)syncClock();
  const dt = frameClock.seconds;
  if (!paused) time += dt;
  const live=alignment.correct(camera.read(now),settings.reach);
  const nodes=camera.nodes(now);
  updateJoints(nodes,camera.active);
  const pose = camera.active ? {...(live || rest)} : demo(time,cursor);
  const elapsed = time - shakeStart;
  if (elapsed < 2.6) {
    const weight = Math.sin(Math.PI*elapsed/2.6)**2;
    const shake = weight * Math.sin(elapsed*9.7);
    pose.yaw = shake * .95;
    pose.roll = -.72 * shake;
    pose.x = .82 * shake;
    pose.y = -.52 * weight*Math.cos(elapsed*9.7);
    pose.pitch = weight * Math.cos(elapsed*5)*.33;
    pose.gazeX = -shake*.54;
  }
  const expression = settings.emotion/80;
  for (const key of ['closedL','closedR','smile','jaw','round','wide','frown']) {
    pose[key] = clamp(pose[key]*expression);
  }
  if (paused) Object.assign(pose,rest);
  const hands=manualHands || (handStyle?gestureDemo(handStyle,time):settings.hands&&live?.hands) || [];
  const status=handStyle ? '동작 미리보기 중 · 같은 버튼을 다시 누르면 웹캠으로 돌아가요.' :
    !settings.hands?'손 추적이 꺼져 있어요.' : !camera.active ?
    '웹캠을 연결하면 관절 위치를 확인할 수 있어요.' :
    hands.some(Boolean)?'웹캠 동작을 아바타에 적용 중이에요.':'카메라에 양손과 팔꿈치를 보여 주세요.';
  if($('handStatus').textContent!==status) $('handStatus').textContent=status;
  $('handStatus').hidden=!canCamera && !handStyle;
  const goal=mixer.sample(pose,selected,dt);
  delete goal.hands;
  delete goal.nodes;
  const motion=handStyle?{...settings,hands:true}:settings;
  rig.step(goal,dt,time,motion,hands);
  output.send(goal,time,motion,hands,frameClock.stamp);
  if(!document.hidden || recording){
    if(model.budget){
      model.budget.update(dt);
      resize();
    }
    view.broadcast=document.body.classList.contains('only') ||
      (!$('studioCloseup').checked && !alignment.active && !manualHands);
    model.render(rig,view);
    // Camera pixels and joint handles are local preview layers. The shot
    // and recording paths below read only the separate avatar canvas.
    alignment.draw(nodes,rig,view);
  }
  if(recording){
    recording.canvas.getContext('2d').clearRect(0,0,recording.canvas.width,recording.canvas.height);
    paintShot(recording.canvas);
    recording.stream.getVideoTracks()[0].requestFrame?.();
  }
}
let backgroundClock;
function syncClock(){
  if(document.hidden && (output.active || recording) && model && !backgroundClock && typeof Worker==='function'){
    const worker=new Worker(new URL('./frame-worker.js',import.meta.url));
    backgroundClock=worker;
    worker.onmessage=()=>{if(backgroundClock===worker)renderFrame(performance.now());};
    worker.postMessage({fps:FPS,deadline:performance.timeOrigin+(frameClock.next??performance.now())});
  }else if(backgroundClock && (!document.hidden||(!output.active&&!recording))){
    backgroundClock.terminate();
    backgroundClock=null;
  }
}
document.addEventListener('visibilitychange',syncClock);
window.addEventListener('pagehide',()=>{backgroundClock?.terminate();backgroundClock=null;});

try {
  resize();
  model = await createModel(avatar);
  for (const button of poses) model.thumbnail(button.firstElementChild,button.dataset.pose);
  $('loading').hidden = true;
  modeButton();
  requestAnimationFrame(animate);
} catch (error) {
  console.error(error);
  $('loading').textContent = '모델을 불러오지 못했어요. 실행 파일로 다시 열어 주세요.';
}
