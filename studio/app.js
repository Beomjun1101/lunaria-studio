import {liveCheck} from './live-check.js';
import {avatarWindow} from './avatar-window.js';
import {studioOrigin} from './game-overlay.js';
import {createShareWindow} from './share-window.js';
import {prepareAvatar} from './refresh.js';
import {BlinkGate,HeadContinuity} from './physics.js';
import {avatarFor} from './avatars.js';
import {connectOutput} from './output-control.js';
import {FPS,FrameClock} from './clock.js';
import {Rig, clamp, demo, rest, ExpressionMixer} from './physics.js';
import {createModel,projection} from './render.js';
import {setupVoice} from './voice.js';
import {setupPresets} from './presets.js';
import {setupBackgrounds} from './backgrounds.js';
import {setupVtsFace} from './vts-face.js';
import {createCamera} from './camera.js';
import {createJointMonitor} from './joints.js';
import {createAlignment} from './alignment.js';
import {expressionKeys,shortcutEditor} from './shortcuts.js';
import {Greeting,HeadShake} from './greeting.js';

const $ = id=>document.getElementById(id);
const diagnostics=liveCheck($);
const stage = $('stage');
let avatar = $('avatar');
let motion={Rig,ExpressionMixer,BlinkGate,HeadContinuity},project=projection;
let blinks=new BlinkGate(),continuity=new HeadContinuity();
const icons = {
  avatar:'<circle cx="12" cy="7.5" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2M2 3v5m20-5v5"/>',
  trash:'<path d="M3 6h18m-12 0V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  solo:'<rect x="2" y="4" width="20" height="16" rx="3"/><circle cx="12" cy="10" r="2.5"/><path d="M7 17a5.5 5.5 0 0 1 10 0"/>',
  pip:'<rect x="2" y="4" width="20" height="16" rx="3"/><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor" stroke="none"/><path d="m5.5 7.5 4 4m0-3v3h-3"/>',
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
let rig = new Rig();
let mixer = new ExpressionMixer();
const greeting = new Greeting();
const shake = new HeadShake();
const view = {zoom:1,x:0,y:0};
const settings = {};
let current='lunaria';
const slot=key=>current==='lunaria'?key:key+'.'+current;
function readSetting(key){
  try{return window.localStorage.getItem(slot(key));}catch{}
}
function readJSON(key){
  try{return JSON.parse(readSetting(key));}catch{}
}
function writeSetting(key,value){
  try{window.localStorage.setItem(slot(key),value);}
  catch{toast('저장 공간에 접근할 수 없어 이 탭에서만 적용해요.');}
}
let time = 0, paused = false, selected = 'happy';
let lostInput=false;
let tracking = 'off', toastTimer, drag, uiTimer;
let model,lastPixelRatio,syncGlobalKeys,recording;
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
$('webcam').hidden=$('status').hidden=$('cameraMount').hidden=!canCamera;
$('faceMode').hidden=!canCamera;
const faceOnly=$('faceOnly');
// Only the dedicated lightweight app defaults to face tracking. Existing
// web studio sessions retain full upper-body tracking unless opted in.
faceOnly.checked=/LunariaStudioMac\//.test(navigator.userAgent||'');
try{
  const saved=window.localStorage.getItem('lunaria.faceOnly');
  if(saved==='1'||saved==='0')faceOnly.checked=saved==='1';
}catch{}
faceOnly.onchange=()=>{
  try{window.localStorage.setItem('lunaria.faceOnly',faceOnly.checked?'1':'0');}catch{}
};
$('reach').parentElement.hidden=!canCamera;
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
if(!canRecord)$('monitorHint').textContent='울림을 막으려면 이어폰을 착용하세요.';
const voice=canVoice?setupVoice($,toast,canRecord):null;
const output=connectOutput($,toast,()=>{popout.update();syncClock();});
const popout=avatarWindow($,toast,()=>{
  if(!popout.active)model?.releaseMirror?.();
  resize();
  syncClock();
},window,output,()=>({width:window.screen?.width||stage.clientWidth,height:window.screen?.height||stage.clientHeight,
  settings,project}),
  {recording:()=>!!recording,stopRecording,hidePreviews(){alignment.close();updateJoints(null,false);}});
const gameScene=popout.scene;
const sharing=createShareWindow($,window,()=>syncClock());
$('wideArms').onchange=()=>{settings.wideArms=$('wideArms').checked;saveMotion();};
$('wideArms').onchange();
for(const b of $('tabs').children) b.onclick=()=>{
  for(const tab of $('tabs').children) {
    tab.setAttribute('aria-pressed',tab===b);
    $(tab.dataset.tab).hidden=tab!==b;
  }
};
function setAttention(active){
  settings.attention=active;
  settings.hands=!active;
  $('attention').setAttribute('aria-pressed',String(active));
  if(active)alignment.close();
}
$('attention').onclick=()=>setAttention(!settings.attention);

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
  $('mode').classList.toggle('live',vts.connected||tracking==='live');
  if(vts.active){
    setButton('mode','stop',vts.connected?'VTube Studio':'VTube Studio 연결 중');
    $('mode').title='VTube Studio 연결 해제';
    return;
  }
  if (tracking === 'live') setButton('mode','pause','얼굴 추적 중');
  else if (tracking === 'arms') setButton('mode','stop','팔과 손 추적 중');
  else if (tracking === 'reconnecting') setButton('mode','stop','웹캠 복구 중');
  else if (tracking === 'looking') setButton('mode','stop','얼굴 찾는 중');
  else if (tracking !== 'off') setButton('mode','stop','웹캠 연결 중');
  else if(lostInput)setButton('mode','play','추적 중단 · 데모 재생');
  else setButton('mode',paused?'play':'pause',paused?'데모 재생':'데모 재생 중');
  $('mode').title = tracking === 'off' ? '데모 재생 또는 일시 정지' : '웹캠 연결 해제';
}

const updateJoints=createJointMonitor($);
const alignment=createAlignment($,()=>setAttention(false));
setAttention(false);
// The decoder is intentionally detached. Only the detector receives it.
const decoder=document.createElement('video');
decoder.muted=decoder.playsInline=decoder.disablePictureInPicture=decoder.disableRemotePlayback=true;
const camera = createCamera(decoder,(state,message)=>{
  const connected = state !== 'off';
  faceOnly.disabled=connected;
  $('faceModeNote').textContent=connected
    ?(faceOnly.checked?'손·몸 추적 꺼짐 · 연결 해제 후 변경':'웹캠 연결 해제 후 변경')
    :'손·몸 추적 모델을 불러오지 않아요';
  // A failed input must never silently start a scripted performance.
  if(!connected&&message&&!vts.connected)lostInput=true;
  if(state==='live'||state==='arms')lostInput=false;
  tracking = state;
  if(!connected||state==='reconnecting'){
    sharing.interrupt();
    alignment.close();
    updateJoints(null,false);
    lastFitState='';
    $('faceLibrary').hidden=$('performance').hidden=true;
  }
  if(!connected){
    check=null;
    blinks.reset();continuity=new motion.HeadContinuity();
  }
  $('webcam').classList.toggle('active',connected);
  const status = {
    off:'웹캠은 이 기기에서 동작만 분석해요. 원본 영상은 표시하지 않아요.',
    starting:'브라우저에서 카메라 사용을 허용해 주세요.',
    loading:faceOnly.checked?'얼굴 추적 모델을 불러오고 있어요.':'얼굴·팔·손 추적 모델을 불러오고 있어요.',
    arms:'팔과 손을 따라가고 있어요. 얼굴이 보이면 표정 추적도 다시 시작해요.',
    looking:mount==='lap'?'화면을 살짝 뒤로 기울여 얼굴이 보이게 해 주세요.':'얼굴이 카메라 중앙에 오도록 맞춰 주세요.',
    live:'표정과 고개 움직임을 따라가고 있어요.'
  };
  $('status').textContent = message || status[state];
  $('status').classList.toggle('error',!connected&&Boolean(message));
  if(state==='reconnecting'){
    $('status').hidden=false;
    $('faceGuide').hidden=$('restartGuide').hidden=$('calibrate').hidden=true;
    $('eyeStatus').hidden=true;
    if(check)check.shut=false;
    blinks.reset();
  }
  if(!connected){
    $('faceGuide').hidden=$('restartGuide').hidden=$('calibrate').hidden=true;
    $('status').hidden=!canCamera;
  }
  setButton('webcam',connected?'stop':'webcam',connected?'웹캠 연결 해제':'웹캠 연결');
  modeButton();
  updateNotice();
});

const vts=setupVtsFace($,window,interrupted=>{
  if(vts.connected){paused=false;lostInput=false;}
  else if(interrupted&&!camera.active)lostInput=true;
  blinks.reset();
  modeButton();
});

const prompts={
  front:['정면을 바라봐 주세요','눈을 편하게 뜨고 입을 가볍게 다물어 주세요.'],
  left:['← 고개를 왼쪽으로','내 왼쪽 어깨 쪽으로 고개를 살짝 돌려 점을 초록 칸에 넣어 주세요.'],
  right:['고개를 오른쪽으로 →','내 오른쪽 어깨 쪽으로 고개를 살짝 돌려 점을 초록 칸에 넣어 주세요.'],
  eyes:['두 눈을 감아 주세요','정면에서 양쪽 눈을 1초 정도 감았다가 떠 주세요.'],
  winkL:['왼쪽 눈으로 윙크해 주세요','내 왼쪽 눈만 감고 오른쪽 눈은 떠 주세요.'],
  winkR:['오른쪽 눈으로 윙크해 주세요','내 오른쪽 눈만 감고 왼쪽 눈은 떠 주세요.'],
  closed:['정면에서 입을 다물어 주세요','입술에 힘을 빼고 편하게 다물어 주세요.'],
  puff:['양 볼을 빵빵하게 부풀려 주세요','입을 다물고 양쪽 볼에 공기를 넣은 채 유지하세요.'],
  open:['입을 크게 벌려 주세요','정면을 보며 “아” 하듯 입을 열어 주세요.'],
  smile:['활짝 웃어 주세요','카메라를 보며 입꼬리를 올려 주세요.'],
  done:['표정 보정 완료','고개를 돌리고 눈을 감아 보세요. 왼눈과 오른눈 상태를 따로 확인할 수 있어요.']
};
const guideSteps=['front','left','right','eyes','closed','open','smile'];
const skipLabels={eyes:'눈 보정만 건너뛰기',winkL:'왼쪽 윙크 건너뛰기',winkR:'오른쪽 윙크 건너뛰기',
  puff:'볼 보정만 건너뛰기',done:'확인'};
const calibrationKey=()=>'lunaria.fit.'+mount;
let lastFitState='';
function updateFaceLibrary(loaded,step){
  const state=[current,mount,loaded,step].join('/');
  if(lastFitState===state)return;
  lastFitState=state;
  const saved=readJSON(calibrationKey());
  const ready=!!camera.captureCalibration?.()&&(!step||step==='done');
  $('faceLibrary').hidden=!loaded||(!ready&&!saved);
  $('saveFace').hidden=!ready;
  $('loadFace').hidden=!saved;
  $('faceNote').textContent=avatarFor(current).name+' · '+(mount==='lap'?'무릎 위':'정면')+
    ' · 이 기기에 보정 강도만 저장합니다. 불러올 때 정면을 다시 확인해요.';
}
$('saveFace').onclick=()=>{
  const data=camera.captureCalibration?.();
  if(!data)return;
  try{
    window.localStorage.setItem(slot(calibrationKey()),JSON.stringify(data));
    lastFitState='';showGuide();
    $('faceNote').textContent='현재 아바타와 카메라 위치에 맞춰 보정값을 저장했어요.';
  }catch{toast('저장 공간을 확인해 주세요.');}
};
$('loadFace').onclick=()=>{
  if(!camera.restoreCalibration?.(readJSON(calibrationKey())))return toast('보정값을 불러올 수 없어요. 표정을 다시 맞춰 주세요.');
  check=null;blinks.reset();continuity=new motion.HeadContinuity();showGuide();
};
let guideCompletedAt=null;
function showGuide(now=null){
  if(!camera.active)return;
  const loaded=['looking','live','arms'].includes(tracking);
  let guide=loaded&&camera.guide;
  if(guide?.step!=='done')guideCompletedAt=null;
  else if(now!==null){
    guideCompletedAt??=now;
    if(now-guideCompletedAt>=1250){
      camera.cancelGuide();
      guideCompletedAt=null;
      guide=null;
    }
  }
  updateFaceLibrary(loaded,guide?.step);
  $('faceGuide').hidden=!guide;
  $('status').hidden=!!guide;
  $('calibrate').hidden=!!guide || tracking!=='live';
  $('restartGuide').hidden=!!guide || !loaded;
  if(!guide)return;
  const {step,progress,hint,position,holding}=guide;
  const turning=step==='left'||step==='right';
  $('turnMeter').hidden=!turning;
  if(turning){
    $('turnMeter').dataset.side=step;
    $('turnMeter').dataset.ready=holding?'yes':'no';
    $('turnDot').hidden=tracking!=='live'||!Number.isFinite(position);
    if(Number.isFinite(position))$('turnDot').style.setProperty('--at',(position*100).toFixed(1)+'%');
  }
  const done=step==='done';
  const [title,help]=guide.retryCheeks?['볼에 힘을 빼 주세요','두 볼의 평소 윤곽을 다시 확인해요. 입을 다물고 정면을 봐 주세요.']:
    guide.restoring&&!done?['정면을 보고 잠시 멈춰 주세요','현재 정면을 확인한 뒤 저장한 보정값을 적용해요.']:prompts[step];
  const set=(id,text)=>{if($(id).textContent!==text)$(id).textContent=text;};
  const count=guide.restoring?1:guide.count??guideSteps.length;
  const index=guide.index??(guideSteps.indexOf(step)+1);
  const note=turning?'초록 칸이 목표예요':tracking!=='live'?'얼굴 찾는 중':
    progress>0&&!hint?'인식 중 · 잠시 유지하세요':hint&&progress>0?'잠시 멈춤':'동작을 기다려요';
  set('guideCount',done?count+' / '+count:index+' / '+count+' · '+note);
  set('skipGuide',skipLabels[step]??'건너뛰기');
  $('retryReference').hidden=step!=='puff'||!!guide.retryCheeks;
  const onTarget=(turning&&holding||step==='puff'&&progress>0&&!hint)&&tracking==='live'&&now-camera.lastFace<210;
  set('guideTitle',onTarget?'좋아요, 그대로 유지하세요':title);
  set('guideHint',done?help:tracking!=='live'?'얼굴 전체가 보이도록 정면에서 다시 시작해 주세요.':
    onTarget?(step==='puff'?'양 볼의 변화가 잡혔어요. 잠깐만 유지해 주세요.':'이 자세가 맞아요. 잠시 멈추면 자동으로 넘어가요.'):hint||help);
  if($('guideProgress').value!==progress)$('guideProgress').value=progress;
}
$('skipGuide').onclick=()=>{if(!camera.skipEyes?.())camera.cancelGuide();showGuide();};
$('retryReference').onclick=()=>{camera.retryReference();showGuide();};
$('restartGuide').onclick=()=>{check=null;camera.beginGuide();showGuide();};

let mount='front';
function selectMount(value){
  if(mount===value)return;
  mount=value;
  diagnostics.clear();
  $('frontMount').setAttribute('aria-pressed',String(value==='front'));
  $('lapMount').setAttribute('aria-pressed',String(value==='lap'));
  $('mountHint').hidden=value!=='lap';
  alignment.close();
  camera.setMount(value);
  showGuide();
}
$('frontMount').onclick=()=>selectMount('front');
$('lapMount').onclick=()=>selectMount('lap');

$('webcam').onclick = () => {
  lastFitState='';
  if (camera.active) {
    if ($('paired').checked) voice?.stop();
    return camera.stop();
  }
  if ($('paired').checked) voice?.start();
  paused = false;
  camera.setFaceOnly?.(faceOnly.checked);
  camera.start();
};
$('calibrate').onclick = ()=>{
  if (camera.calibrate()) toast('현재 자세를 정면으로 맞췄어요.');
};
$('mode').onclick = ()=>{
  if(vts.active)return vts.stop();
  if (camera.active) return $('webcam').click();
  if(lostInput){lostInput=false;paused=false;}
  else paused = !paused;
  modeButton();
};
function shutdown() {
  sharing.close();
  keys.clear();
  greeting.reset();
  shake.reset();
  popout.close();
  output.stop();
  stopRecording();
  vts.stop();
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
function studioBusy(){
  return camera.active||vts.active||voice?.active||output.active||output.locksAvatar||
    sharing.active||popout.active||popout.opening||gameScene.active||recording||finalizing.size||pendingShots||$('avatarPicker').disabled;
}
function updateNotice(){
  if($('edition').hidden)return;
  const busy=!!studioBusy();
  const hint=busy?'웹캠과 방송은 계속 사용할 수 있어요. 추적·마이크·방송·녹화를 종료하면 전체 업데이트가 가능합니다.':
    '아바타와 함께 추적·음성·방송 기능을 업데이트하고 스튜디오를 다시 엽니다.';
  if($('editionHint').textContent!==hint)$('editionHint').textContent=hint;
  $('reloadStudio').disabled=busy;
}
function checkEdition(response){
  const version=response.headers?.get('X-Studio-Version');
  if(!version||!$('edition').dataset.build)return;
  $('edition').hidden=version===$('edition').dataset.build;
  updateNotice();
}
$('reloadStudio').onclick=async()=>{
  if(studioBusy())return updateNotice();
  try{
    const response=await fetch('/session',{cache:'no-store',redirect:'error'});
    if(!response.ok)throw Error();
    checkEdition(response);
    if(!studioBusy()&&!$('edition').hidden)location.reload();
  }catch{toast('연결을 확인한 뒤 다시 업데이트해 주세요.');}
};
async function verifySession() {
  try {
    const response=await fetch('/session',{cache:'no-store',redirect:'manual'});
    if(response.ok)checkEdition(response);
    if (response.status===401 || response.type==='opaqueredirect') {shutdown();location.replace('/');}
  } catch { /* A temporary network interruption must not discard the recording. */ }
}
setInterval(verifySession,30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden) verifySession();});

const inputs = [...document.querySelectorAll('input[type=range]:not([data-layout]):not([data-mix]):not(#pitch):not(#alignOpacity)')];
const shapeInputs=inputs.filter(input=>input.dataset.shape!==undefined);
function shapeStatus(){
  const count=shapeInputs.filter(input=>Number(input.value)!==100).length;
  $('shapeCount').textContent=count?count+'개 조절 중':'기본값';
  $('resetShape').disabled=!count;
}
function sync(input) {
  input.style.setProperty('--progress',((input.value-input.min)/(input.max-input.min)*100)+'%');
  const delay=input.id==='lipDelay';
  input.previousElementSibling.value=input.value+(delay?' ms':'%');
  const shape=shapeInputs.includes(input);
  settings[input.id]=Number(input.value)/(shape?100:delay?1000:1);
  if(shape){
    input.dataset.edited=String(Number(input.value)!==100);
    shapeStatus();
  }
}
for (const input of inputs) {
  sync(input);
  input.oninput=()=>{sync(input);saveMotion();};
}
// Repaint the expression gallery once a drag finishes. The main avatar
// keeps receiving live settings on every input event during the drag.
function redrawFaces(){
  if(!model)return;
  for(const b of poses)model.thumbnail(b.firstElementChild,b.dataset.pose,settings);
  showMix();
}
for(const input of shapeInputs)input.onchange=redrawFaces;
$('resetShape').onclick=()=>{
  for(const input of shapeInputs){input.value='100';sync(input);}
  saveMotion();
  redrawFaces();
  toast('얼굴과 몸 비율을 원래대로 되돌렸어요.');
};

const poses=[...$('expressions').querySelectorAll('button'),...$('extraPoses').querySelectorAll('button')];
// Keep the rehearsal separate from the active expression. Only committed
// values and currently held keys enter the mixer or the output window.
const mixControls={closedL:$('mixLeft'),closedR:$('mixRight'),puff:$('mixPuff')};
const mixPanel=$('faceMix');
let appliedMix;
function mixDraft(){
  return Object.fromEntries(Object.entries(mixControls).map(([key,el])=>[key,clamp(Number(el.value)||0,0,100)/100]));
}
function showMix(){
  if(mixPanel.hidden)return;
  const draft=mixDraft();
  const dirty=Object.keys(draft).some(k=>draft[k]!== (appliedMix?.[k]??0));
  for(const [key,input] of Object.entries(mixControls)){
    const percent=Math.round(draft[key]*100)+'%';
    input.style.setProperty('--progress',percent);
    const label=input.previousElementSibling.querySelector?.('output');
    if(label)label.value=percent;
  }
  if(mixPanel.open&&model)model.thumbnail($('mixPreview'),mixer.preview(selected,draft),settings);
  mixPanel.dataset.active=String(!!appliedMix);
  $('mixBadge').textContent=dirty?'미적용 변경':appliedMix?'적용 중':'미리보기';
  $('mixMessage').textContent=dirty?'미리보기만 바뀌었어요. 적용하면 아바타에도 반영돼요.':
    appliedMix?'선택한 표정에 조합을 더했어요.':'조합을 적용하기 전까지는 미리보기에만 보여요.';
  $('mixApply').disabled=!dirty;
  $('mixClear').disabled=!dirty&&!appliedMix;
}
function setMix(levels){
  for(const [key,input] of Object.entries(mixControls))input.value=String(Math.round((levels?.[key]??0)*100));
  const draft=mixDraft();
  appliedMix=Object.values(draft).some(Boolean)?draft:undefined;
  showMix();
}
for(const input of Object.values(mixControls))input.oninput=showMix;
mixPanel.ontoggle=showMix;
$('mixApply').onclick=()=>setMix(mixDraft());
$('mixClear').onclick=()=>setMix();
let shortcutBlend=false;
function selectPose(name,fromShortcut=false) {
  shortcutBlend=fromShortcut;
  selected=name;
  setMix();
  if(poses.slice(4).some(b=>b.dataset.pose===name))$('extra').open=true;
  poses.forEach(b=>b.setAttribute('aria-pressed',b.dataset.pose===name));
}
const defaultPose=$('defaultPose');
// Preserve Lunaria's original key. Each newer avatar has a separate slot.
const preference=()=>current==='lunaria'?'lunaria.defaultPose':'lunaria.defaultPose.v2';
function useDefault(name,save=false){
  const pose=poses.some(b=>b.dataset.pose===name)?name:'happy';
  defaultPose.value=pose;
  selectPose(pose);
  if(save||(name&&name!==pose)){
    writeSetting(preference(),pose);
  }
}
defaultPose.onchange=()=>{
  useDefault(defaultPose.value,true);
  defaultPose.blur?.();
};
for (const button of poses) button.onclick = ()=>selectPose(button.dataset.pose);
const shakeButton=$('headShake');
shakeButton.onclick=()=>shake.start();
const keys=expressionKeys(name=>selectPose(name,true),poses.map(b=>b.dataset.pose),shakeButton.onclick);
const keymap=shortcutEditor($,poses,keys,readJSON,writeSetting);
const backgrounds=setupBackgrounds($);
if(/Mac/.test(navigator.platform||'')&&window.location?.origin===studioOrigin){
  const mode=$('keyPriority'),note=$('keyConnection');
  $('globalKeys').hidden=false;
  // Plain letters block typing in other apps. Never restore that mode
  // from a file or re-enable it for the next broadcast.
  try{if(window.localStorage.getItem('lunaria.globalKeys')==='off')mode.value='off';}catch{}
  let request;
  syncGlobalKeys=()=>{
    const letters=keys.letters;
    const plain=mode.value==='plain';
    $('plainWarning').hidden=!plain;
    const disabled=mode.value==='off'?'스튜디오 안에서만 작동해요.':
      !letters?'먼저 단축키를 지정하세요.':
      plain&&letters.length>12?'게임용은 단축키를 12개 이하로 줄여 주세요.':
      !popout.mirroring?'Mac에서 루나리아 OBS를 연결하면 활성화돼요.':'';
    if(disabled){
      popout.syncKeys(null);
      request=null;
      note.textContent=disabled;
      return;
    }
    const next=mode.value+':'+letters;
    if(request===next)return;
    request=next;
    note.textContent='Mac에 단축키 등록 중…';
    const report=active=>{
      if(request!==next)return;
      if(!active){
        note.textContent='등록할 수 없어요. 최신 루나리아 OBS 연결과 키 충돌을 확인하세요.';
        return;
      }
      const missing=[...letters].filter(k=>!active.includes(k));
      note.textContent='다른 창에서도 사용 중 · '+[...active].join(' ')+
        (missing.length?' · 등록 실패 '+missing.join(' '):'');
    };
    if(!popout.syncKeys(next,keys.remote,keys.clear,report))report(null);
  };
  keys.watch(syncGlobalKeys);
  mode.onchange=()=>{
    try{window.localStorage.setItem('lunaria.globalKeys',mode.value==='off'?'off':'chord');}catch{}
    syncGlobalKeys();mode.blur?.();
  };
  syncGlobalKeys();
}

const layoutKey='lunaria.broadcastLayout';
const placement={placeX:.922,placeY:1,placeSize:1};
const broadcastView=()=>gameScene.active||document.body.classList.contains('only') ||
  (!$('studioCloseup').checked&&!alignment.active);
function layout(values,save=true){
  for(const key of Object.keys(placement)){
    const input=$(key);
    const value=Number.isFinite(values[key])?values[key]:settings[key]??placement[key];
    input.value=Math.round(value*1000)/10;
    sync(input);
    settings[key]=Number(input.value)/100;
  }
  $('percent').textContent=$('placeSize').value+'%';
  if(save)writeSetting(layoutKey,JSON.stringify(settings,Object.keys(placement)));
}
layout(readJSON(layoutKey)||placement,false);
for(const key of Object.keys(placement)){
  $(key).oninput=()=>{
    $('studioCloseup').checked=false;
    layout({[key]:Number($(key).value)/100});
  };
}
function resetPreview(){
  view.x=view.y=0;
}
$('studioCloseup').onchange=resetPreview;
$('resetLayout').onclick=()=>{
  $('studioCloseup').checked=false;
  layout({placeX:placement.placeX,placeY:placement.placeY});
};
$('sizeShortcut').onclick=()=>{
  if(document.body.classList.contains('clean'))$('panel').click();
  $('tabs').querySelector('[data-tab="character"]').click();
  const slider=$('placeSize');
  slider.focus({preventScroll:true});
  slider.scrollIntoView({block:'center'});
};
function bindControls(avatar){
  avatar.onpointerdown=e=>{
    avatar.setPointerCapture(e.pointerId);
    let ox=view.x,oy=view.y;
    const live=broadcastView();
    if(live){
      const {width,height}=avatar;
      const {x,y,scale}=project(width,height,{broadcast:true},settings);
      ox=(x+552*scale)/width;
      oy=(y+1440*scale)/height;
    }
    drag={x:e.clientX,y:e.clientY,ox,oy,live};
  };
  avatar.onpointermove=e=>{
    if(!drag)return;
    const rect=avatar.getBoundingClientRect();
    const x=drag.ox+(e.clientX-drag.x)/rect.width;
    const y=drag.oy+(e.clientY-drag.y)/rect.height;
    if(drag.live)layout({placeX:x,placeY:y},false);
    else{
      view.x=clamp(x,-.42,.42);
      view.y=clamp(y,-.4,.43);
    }
  };
  avatar.onlostpointercapture=()=>{
    if(drag?.live)layout({});
    drag=null;
  };
}
bindControls(avatar);

function motionControls(){
  const data=Object.fromEntries(inputs.map(el=>[el.id,Number(el.value)]));
  for(const k of ['wardrobe','accessory','wideArms','eyeCorrection'])data[k]=settings[k];
  return data;
}
function saveMotion(){
  if(!settings.placeSize)return;
  writeSetting('lunaria.motion',JSON.stringify(motionControls()));
}
function looks(){
  settings.eyeCorrection=$('eyeCorrection').checked?1:0;
  settings.wardrobe=Number($('wardrobe').value)||0;
  settings.accessory=Number($('accessory').value??1);
}
for(const key of ['wardrobe','accessory','eyeCorrection'])$(key).onchange=()=>{
  if(key==='eyeCorrection')blinks.reset();
  looks();saveMotion();resize();$(key).blur?.();
  if(key==='accessory'&&current==='pingttuk')redrawFaces();
};
function restoreProfile(id){
  const profile=avatarFor(id);
  const dog=profile.id==='maltese';
  const pink=profile.id==='pingttuk';
  const mixable=dog||pink;
  if(profile.id!==current)diagnostics.clear();
  current=profile.id;
  mixPanel.hidden=$('mixKeyHelp').hidden=!mixable;
  if(!mixable)mixPanel.open=false;
  $('mixPreview').setAttribute('aria-label',profile.name+' 표정 조합 미리보기');
  camera.setCalibrationAvatar?.(current);
  lastFitState='';
  vts.select(current);
  settings.avatar=profile.index;
  alignment.setProfile?.(current);
  const data=readJSON('lunaria.motion')||{};
  for(const input of inputs){
    input.value=Number.isFinite(data[input.id])?data[input.id]:input.defaultValue??input.value;
    sync(input);
  }
  $('wideArms').checked=settings.wideArms=data.wideArms===true;
  $('eyeCorrection').checked=data.eyeCorrection!==0;
  $('accessory').value=String([0,1,2].includes(data.accessory)?data.accessory:1);
  $('baseOutfit').textContent=pink?'핑크 세일러복':'기본 의상';
  $('wardrobe').disabled=pink;
  $('wardrobe').value=String(!pink&&[0,1,2].includes(data.wardrobe)?data.wardrobe:0);
  looks();
  $('simpleLook').textContent=pink?'초커만':dog?'리본만':'귀걸이만';
  $('rear').parentElement.hidden=dog;
  $('earName').textContent=pink?'땋은 머리 리본':dog?'강아지 귀':'귀걸이';
  $('jewelName').textContent=pink?'머리 리본':dog?'목걸이 방울':'머리핀 보석';
  $('profileNote').textContent=profile.name+'의 배치, 기본 표정, 동작을 따로 저장해요.';
  $('jointProfile').textContent=profile.name+' 전용 관절 · 얼굴과 양팔, 손가락 최대 53점';
  layout({...placement,...readJSON(layoutKey)},false);
  useDefault(readSetting(preference()));
  // Warm up only the new avatar. Later expression changes still crossfade.
  Object.assign(rig.pose,{puff:0},mixer.sample(rest,selected,1));
  keymap.restore(mixable);
  resize();
}
$('reset').onclick = ()=>{
  keys.clear();
  inputs.forEach(input=>{input.value=input.defaultValue;sync(input);});
  useDefault('happy',true);
  $('wardrobe').value='0';$('accessory').value='1';
  $('eyeCorrection').checked=true;blinks.reset();
  looks();redrawFaces();keymap.reset();resize();
  greeting.reset();
  shake.reset();
  selectMount('front');
  setAttention(false);
  $('wideArms').checked=false;
  $('wideArms').onchange();
  $('studioCloseup').checked=false;
  voice?.reset();
  backgrounds.reset();
  resetPreview();
  layout(placement);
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

function resize(file=recording?.canvas) {
  lastPixelRatio=devicePixelRatio;
  const {clientWidth,clientHeight}=gameScene.fit();
  let ratio=Math.min(2,devicePixelRatio,2140/Math.max(clientWidth,clientHeight));
  // Keep the avatar sharp in a full-resolution file even with the controls
  // open. A still or recording never requires a second game renderer.
  if(gameScene.active&&clientWidth&&clientHeight){
    const fit=file?.width&&file.height?Math.min(file.width/clientWidth,file.height/clientHeight):0;
    ratio=Math.min(Math.max(fit,devicePixelRatio),2560/Math.max(clientWidth,clientHeight),
      1440/Math.min(clientWidth,clientHeight));
  }
  const w=Math.max(1,Math.round(clientWidth*ratio)),h=Math.max(1,Math.round(clientHeight*ratio));
  if(avatar.width!==w||avatar.height!==h){avatar.width=w;avatar.height=h;}
}
if(typeof ResizeObserver==='function')new ResizeObserver(()=>resize()).observe(stage);
else window.addEventListener('resize',()=>resize());

const sky = new Image();
sky.src='studio/twilight.png';
function paintShot(shot) {
  const w = shot.width, h = shot.height;
  if(gameScene.active)return gameScene.paint(shot.getContext('2d',{alpha:false}),avatar,w,h);
  const ctx = shot.getContext('2d');
  if (stage.dataset.scene==='custom') {
    backgrounds.paint(ctx,w,h);
  } else if (stage.dataset.scene==='sky') {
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
function captureCanvas(movie=false){
  const c=document.createElement('canvas');
  const {width,height}=gameScene.active?gameScene.pixels(movie):avatar;
  c.width=width;c.height=height;
  if(gameScene.active)resize(c);
  return c;
}
let pendingShots=0;
const finalizing=new Set();
$('capture').onclick = ()=>{
  if (!model||!rig.settings) return;
  if(!gameScene.active)resize();
  const shot=captureCanvas();
  model.render(rig,view);
  paintShot(shot);
  pendingShots++;
  try{shot.toBlob(blob=>{
    pendingShots--;
    if (!blob) return toast('이미지를 저장할 수 없어요.');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'Lunaria-'+Date.now()+'.png';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),3000);
  });}catch{pendingShots--;toast('이미지를 저장할 수 없어요.');}
};

function stopRecording(){
  const r=recording;
  if(!r) return;
  recording=null;
  syncClock();
  clearTimeout(r.timer);
  // The last dataavailable event is asynchronous. Keep a pending
  // download protected even if the next recording has already started.
  if(r.recorder.state!=='inactive'){
    finalizing.add(r.recorder);
    try{r.recorder.stop();}catch{finalizing.delete(r.recorder);toast('녹화를 저장하지 못했어요.');}
  }
  r.stream.getTracks().forEach(t=>t.stop());
  $('record').classList.remove('live');
  $('record').textContent='● 녹화';
}
$('record').onclick=()=>{
  if(recording) return stopRecording();
  if(!model || !canRecord || gameScene.pending)return;
  const canvas=captureCanvas(true);
  const manual=typeof CanvasCaptureMediaStreamTrack!=='undefined' && 'requestFrame' in CanvasCaptureMediaStreamTrack.prototype;
  let stream;
  try {
    // captureStream can emit the initial bitmap before the next animation
    // tick. Start from a fully composed scene, including any local photo.
    if(rig.settings)model.render(rig,view);
    paintShot(canvas);
    stream=canvas.captureStream(manual?0:FPS);
    const track=voice?.track();
    if(track)stream.addTrack(track.clone());
    const game=gameScene.active;
    const recorder=game?gameScene.recorder(stream,canvas,MediaRecorder):new MediaRecorder(stream);
    const chunks=[];
    // The encoder can take a moment to produce its first frame on a busy
    // machine. A stop remains immediate, including during that interval.
    let ready=!game;
    if(game)recorder.onstart=()=>{
      if(recording?.recorder!==recorder)return;
      ready=true;
      $('record').textContent='■ 저장';
    };
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    recorder.onstop=()=>{
      finalizing.delete(recorder);
      if(recording?.recorder===recorder)stopRecording();
      if(!chunks.length)return toast(ready?'녹화된 장면이 없어요.':'녹화 준비가 끝나기 전에 중지했어요.');
      const type=chunks[0].type||recorder.mimeType;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob(chunks,{type}));
      link.download='Lunaria-'+Date.now()+(type.includes('mp4')?'.mp4':'.webm');
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    };
    recorder.onerror=()=>{
      if(recording?.recorder===recorder)stopRecording();
      finalizing.delete(recorder);
      toast('녹화가 중단됐어요.');
    };
    recorder.start(1000);
    stream.getVideoTracks()[0].requestFrame?.();
    recording={recorder,stream,canvas,timer:setTimeout(stopRecording,300000)};
    syncClock();
    $('record').classList.add('live');
    $('record').textContent=ready?'■ 저장':'■ 준비 중';
    toast(track?'변조된 음성 포함 · 최대 5분':'무음 녹화 · 최대 5분');
  } catch {
    stream?.getTracks().forEach(t=>t.stop());
    toast('녹화를 시작하지 못했어요.');
  }
};

const frameClock=new FrameClock();
const syllables=[];
function speechAt(now,sample){
  const delay=(settings.lipDelay||0)*1000;
  if(!sample||!delay){syllables.length=0;return sample;}
  const previous=syllables.at(-1);
  // A suspended tab has no continuous speech history. Don't play its
  // last pre-suspension syllable over a fresh, potentially silent input.
  if(previous&&(now<=previous.at||now-previous.at>300))syllables.length=0;
  syllables.push({at:now,sample});
  const at=now-delay;
  while(syllables.length>1&&(syllables[1].at<=at||syllables.length>14))syllables.shift();
  const [left,right]=syllables;
  if(left.at>at)return {jaw:0,round:0,speaking:false};
  if(!right||left.at===at)return left.sample;
  // The slider moves by 10 ms, shorter than a single 32 Hz frame.
  const t=(at-left.at)/(right.at-left.at);
  const a=left.sample,b=right.sample;
  return {jaw:a.jaw+(b.jaw-a.jaw)*t,round:a.round+(b.round-a.round)*t,
    speaking:(t<.5?a:b).speaking};
}
let lastPreview=-Infinity,mirrorErrors=0;
function animate(now) {
  requestAnimationFrame(animate);
  renderFrame(now);
}
// Local UI only. Counts come from independent camera samples, not from
// the demo, expression keys, render ticks or the broadcast stream.
let check;
function showTracking(pose,now){
  const panel=$('trackingCheck');
  panel.hidden=!camera.active||tracking==='reconnecting';
  if(tracking==='reconnecting')return;
  if(!camera.active){check=null;return;}
  check??={count:0,held:0,left:0,right:0,lastUpdate:-Infinity};
  // Count transitions on the camera clock. At 5 Hz many display ticks
  // fall between closed and open. A repaint must not erase the contact.
  const sample=camera.lastFace,age=now-sample;
  const recent=age<320;
  if(age>=430||sample-check.sample>=430){
    check.left=check.right=0;
    check.shut=false;
  }
  if(pose&&recent&&sample!==check.sample){
    check.sample=sample;
    check.left=pose.yaw<-.36?check.left+1:0;
    check.right=pose.yaw>.36?check.right+1:0;
    if(check.left>=2)check.sawLeft=true;
    if(check.right>=2)check.sawRight=true;
    if(Math.min(pose.closedL,pose.closedR)>.75&&!check.shut){
      check.shut=true;
      check.since=sample;
    }
    if(check.shut){
      if(Math.max(pose.closedL,pose.closedR)<.30){
        if(sample-check.since<480)check.count++;
        check.shut=false;
      }else check.held=Math.max(check.held,sample-check.since);
    }
  }
  if(now-check.lastUpdate<160)return;
  check.lastUpdate=now;
  for(const [id,value] of [['leftCheck',check.sawLeft],['rightCheck',check.sawRight]]){
    const el=$(id);
    const ok=value?'yes':'no';
    if(el.dataset.ok===ok)continue;
    el.dataset.ok=ok;
    el.textContent=(id==='leftCheck'?'왼쪽':'오른쪽')+(value?' 인식 ✓':' 대기');
  }
  const blinkLabel='깜빡임 '+check.count+'회';
  if($('blinkCheck').textContent!==blinkLabel)$('blinkCheck').textContent=blinkLabel;
  const held=check.held>=500?' · 눈 감기 '+(check.held/1000).toFixed(1)+'초':'';
  const rate=recent?'얼굴 인식 초당 '+camera.faceRate+'회':
    tracking==='live'?'잠시 자세 유지 중':'얼굴 찾는 중';
  if($('trackingRate').textContent!==rate+held)$('trackingRate').textContent=rate+held;
}
let frameCount=0,statsSince;
function showPerformance(now){
  if(statsSince==null||now-statsSince>3000){
    popout.sampleRate(now);
    statsSince=now;frameCount=0;return;
  }
  frameCount++;
  const elapsed=now-statsSince;
  if(elapsed<1000)return;
  const rate=Math.round(frameCount*1000/elapsed);
  const accepted=popout.sampleRate(now);
  $('renderRate').textContent=rate+' FPS';
  const stats=$('performance'), lag=camera.processingMs;
  stats.hidden=!camera.active&&accepted===null;
  if(!stats.hidden){
    const trackingRate=camera.active?'얼굴 인식 '+(now-camera.lastFace<500?camera.faceRate:0)+'회/초 · '+
      (Number.isFinite(lag)?'처리 '+Math.round(lag)+' ms':camera.waitReason??'처리 대기 중'):'';
    stats.textContent=[trackingRate,accepted!==null?'투명 창 전송 '+accepted+' FPS':'',
      camera.active&&camera.reduced?'얼굴 인식 부하 조절 중':''].filter(Boolean).join(' · ');
  }
  frameCount=0;statsSince=now;
  updateNotice();
}
function renderFrame(now) {
  try{drawFrame(now);}catch(error){
    if(sharing.active)sharing.fail();
    throw error;
  }
}
function drawFrame(now) {
  if(!frameClock.due(now)) return;
  showPerformance(now);
  if(backgroundClock&&!needsOutputClock())syncClock();
  const dt = frameClock.seconds;
  if (!paused) time += dt;
  const local=alignment.correct(camera.read(now),settings.reach);
  // Keep the local filter on the camera's clock. External samples must
  // neither refresh old shoulders nor resume from an unrelated head pose.
  const blending=vts.connected||vts.handingOff;
  const webcam=camera.active&&blending?continuity.sample(local,now-camera.lastFace,now):local;
  const fallback=camera.active?webcam:vts.handingOff?rest:null;
  const {live,external}=vts.sample(now,fallback,camera.lastFace);
  const trackingFace=!!external||tracking==='live';
  const trackingInput=camera.active||blending;
  const lastFace=external?vts.lastFace:camera.lastFace;
  showGuide(now);
  const nodes=camera.nodes(now);
  if(sharing.active&&!sharing.avatar)sharing.drawNodes(camera.active&&tracking!=='reconnecting'?nodes:null);
  if(!document.hidden)updateJoints(nodes,camera.active&&!gameScene.active);
  const speech=speechAt(now,voice?.speech(dt));
  diagnostics.sample(now,lastFace,nodes,speech,trackingInput);
  const indicator=$('speechStatus');
  indicator.hidden=!speech;
  if(speech&&indicator.dataset.active!==String(speech.speaking)){
    indicator.dataset.active=String(speech.speaking);
    indicator.textContent=speech.speaking?'말소리 감지 · 입 모양 연동 중':'마이크 연결됨 · 말소리 대기';
  }
  const externalEyes=external?.closedL!==undefined||external?.closedR!==undefined;
  const corrected=blinks.sample(live,now,settings.eyeCorrection&&trackingFace&&
    (externalEyes||camera.guide?.step!=='eyes'),externalEyes?vts.lastFace:camera.lastFace);
  // Show the same calibrated eyelid travel as the live expression, before
  // applying any shortcuts, cheek motion or the animated blink envelope.
  const fitted=corrected&&settings.eyeCorrection&&trackingFace&&
    (externalEyes||!camera.guide||camera.guide.step==='done')?mixer.restingEyes(corrected):corrected;
  if(external)$('trackingCheck').hidden=true;
  else showTracking(vts.connected?local:fitted,now);
  const stable=camera.active&&!blending?continuity.sample(corrected,now-lastFace,now):corrected;
  const base=trackingInput?{...(stable||rest)}:lostInput?{...rest}:demo(time);
  if(paused)Object.assign(base,rest);
  const mixable=current==='maltese'||current==='pingttuk';
  if(paused||!mixable)delete base.puff;
  const pose=mixer.speak(base,speech,dt,external?.jaw!==undefined||tracking==='live');
  const expression = settings.emotion/80;
  const eyes=$('eyeStatus');
  eyes.hidden=!trackingFace||!live;
  if(!eyes.hidden){
    const state=v=>v>=.8?'감음':v>.32?'반쯤':'뜸';
    const label='왼눈 '+state(fitted.closedL)+' · 오른눈 '+state(fitted.closedR)+
      (mixable&&live.puff>.45?' · 볼 빵빵':'')+
      (now-lastFace>170?' · 자세 유지 중':'');
    if(eyes.textContent!==label)eyes.textContent=label;
  }
  // Expression intensity must not prevent the eyelids meeting.
  for (const key of ['smile','jaw','round','wide','frown']) {
    pose[key] = clamp(pose[key]*expression);
  }
  const temporary=keys.sample();
  const action=temporary==='wave'||temporary==='laugh'?temporary:'';
  // Keep the same timing through release back to the selected expression.
  // Clicking a preset or restoring a profile returns to the normal curve.
  if(temporary&&!action)shortcutBlend=true;
  const style=temporary&&!action?temporary:selected;
  // A deliberate greeting can temporarily lift the right arm from
  // attention. The other arm stays lowered and the setting is preserved.
  const wave=action==='wave';
  const acting=settings.attention&&(wave||greeting.weight>0)
    ? {...settings,hands:true,attention:false}:settings;
  const hands=greeting.sample(settings.hands&&live?.hands||[],wave,dt,acting);
  const status=tracking==='reconnecting'?'웹캠을 복구하는 동안 팔과 손은 쉬는 자세로 돌아가요.':greeting.weight>0?'오른손으로 인사하는 중이에요.':settings.attention?'양팔을 내렸어요. 차렷을 다시 누르면 해제돼요.':
    !camera.active?'차렷을 누르면 양팔을 몸 옆으로 내려요.':
    hands.some(Boolean)?'웹캠 동작을 아바타에 적용 중이에요.':'카메라에 양손과 팔꿈치를 보여 주세요.';
  if($('handStatus').textContent!==status) $('handStatus').textContent=status;
  const reacting=!!live && trackingFace && (!!external || !camera.guide || camera.guide.step==='done') &&
    (style==='natural'||style==='happy');
  const held=mixable?keys.sampleMixes():{};
  const mixed=mixer.sample(mixer.react(pose,dt,reacting,settings.eyeCorrection),style,dt,action,greeting.weight,shortcutBlend,
    mixable?{...appliedMix,...held}:undefined);
  const goal=shake.sample(mixed,dt);
  if(shakeButton.disabled!==shake.active)shakeButton.disabled=shake.active;
  keymap.show(selected,temporary||(shake.active?'shake':greeting.weight>0?'wave':''),held);
  delete goal.hands;
  delete goal.nodes;
  rig.step(goal,dt,time,acting,hands);
  output.send(goal,time,acting,hands,frameClock.stamp);
  // A second full-size WebGL pass for a window behind the game need not
  // compete with the actual broadcast. Keep both resolutions unchanged.
  const away=popout.mirroring&&unfocused;
  const preview=!!recording||gameScene.active||
    (!document.hidden&&(!away||now-lastPreview>=250));
  if(preview)lastPreview=now;
  if(preview||popout.active||sharing.avatar){
    if(preview&&(lastPixelRatio!==devicePixelRatio||gameScene.active))resize();
    const mode=broadcastView();
    view.broadcast=mode;
    if(popout.active){
      try{
        const target=popout.target(model);
        model.render(rig,preview?view:null,target,popout.viewport);
        popout.present();
        mirrorErrors=0;
      }
      catch{
        // Drop a failed paint, never forward the studio preview or a stale
        // image. Let a transient GPU or window change settle on a fresh tick.
        if(popout.mirroring&&++mirrorErrors<=3)return;
        mirrorErrors=0;
        popout.close();
        if(output.mirrorActive)void output.toggleDesktop();
        if(preview)model.render(rig,view);
        toast('아바타 창을 닫았어요. 스튜디오 연결은 유지됩니다.');
      }
    }else model.render(rig,preview?view:null);
    if(sharing.avatar)sharing.drawAvatar(model,rig,camera.active||vts.active||lostInput,
      trackingFace&&!!live&&now-lastFace<480);
    // Node guides and alignment handles are confined to the local preview.
    if(preview&&!gameScene.active)alignment.draw(nodes,rig,view);
  }
  if(recording){
    if(!gameScene.active)recording.canvas.getContext('2d').clearRect(0,0,recording.canvas.width,recording.canvas.height);
    paintShot(recording.canvas);
    recording.stream.getVideoTracks()[0].requestFrame?.();
  }
}
let backgroundClock,unfocused=document.hasFocus?.()===false;
function needsOutputClock(){
  return output.active||recording||popout.active||gameScene.active||sharing.active;
}
// Switching Spaces can slow rAF to 10–30 Hz without marking the document
// hidden. Let every relay pulse compete for the next FrameClock deadline.
// The same 32 Hz gate owns rAF, relay and worker ticks, including on return.
function onDesktopTick(){
  if(model&&popout.active)renderFrame(performance.now());
}
function syncClock(){
  syncGlobalKeys?.();
  popout.syncTicks(popout.active&&model?onDesktopTick:null,true);
  // Keep a single backup clock only while an output needs it. Camera-only
  // tabs can sleep, and returning focus releases the worker immediately.
  if(!(document.hidden||unfocused)||!model||!needsOutputClock()){
    backgroundClock?.terminate();
    backgroundClock=null;
    return;
  }
  if(backgroundClock||typeof Worker!=='function')return;
  try{
    const worker=backgroundClock=new Worker(new URL('./frame-worker.js',import.meta.url));
    worker.onmessage=()=>{if(backgroundClock===worker)renderFrame(performance.now());};
    worker.postMessage({fps:FPS,deadline:performance.timeOrigin+(frameClock.next??performance.now())});
  }catch{
    // Relay pulses and rAF still work if the browser blocks this worker.
    backgroundClock?.terminate();
    backgroundClock=null;
  }
}
window.addEventListener('blur',()=>{unfocused=true;syncClock();});
window.addEventListener('focus',()=>{unfocused=false;syncClock();});
document.addEventListener('visibilitychange',syncClock);
window.addEventListener('pagehide',()=>{
  popout.syncTicks(null);
  popout.syncKeys(null);
  backgroundClock?.terminate();
  backgroundClock=null;
});

try {
  resize();
  let saved;
  try{saved=window.localStorage.getItem('lunaria.avatar');}catch{}
  model = await createModel(avatar,avatarFor(saved).id);
  const picker=$('avatarPicker'),refresh=$('refreshAvatar');
  let release='';
  refresh.onclick=async()=>{
    if(picker.disabled||refresh.disabled||!rig.settings)return;
    picker.disabled=refresh.disabled=true;
    popout.update(false);
    refresh.textContent='확인 중';
    let next;
    try{
      const session=await fetch('/session',{cache:'no-store',redirect:'error'});
      if(!session.ok)throw Error('Session unavailable');
      checkEdition(session);
      const version=session.headers.get('X-Avatar-Version')||crypto.randomUUID().replaceAll('-','');
      if(version===release)return toast('이미 최신 아바타예요.');
      refresh.textContent='적용 중';
      next=await prepareAvatar(avatar,current,version);
      const previous=model;
      const nextMixer=Object.assign(new next.motion.ExpressionMixer(),mixer);
      const nextBlinks=Object.assign(new next.motion.BlinkGate(),blinks);
      const nextContinuity=Object.assign(new next.motion.HeadContinuity(),continuity);
      bindControls(next.canvas);
      rig=next.commit(rig,view);
      avatar=next.canvas;model=next.model;motion=next.motion;project=next.projection;
      mixer=nextMixer;blinks=nextBlinks;continuity=nextContinuity;
      release=version;
      drag=null;
      previous.dispose();
      redrawFaces();
      await output.refresh?.(release);
      toast($('edition').hidden?'최신 아바타를 적용했어요.':'아바타 적용 완료 · 추적과 음성은 전체 업데이트 후 바뀝니다.');
    }catch{
      if(next&&next.model!==model)next.model.dispose();
      toast(next&&next.model===model?'아바타를 적용했어요. 별도 방송 출력을 확인해 주세요.':
        '업데이트에 실패해 기존 아바타를 유지합니다.');
    }finally{
      picker.disabled=refresh.disabled=false;
      popout.update(false);
      refresh.textContent='업데이트';refresh.blur?.();
    }
  };
  async function choose(id,initial=false,restoring=false){
    picker.disabled=refresh.disabled=true;
    $('onair').disabled=true;
    popout.update(false);
    try{
      if(!restoring||id!==current)await model.select(id);
      if(id!==current){
        rig=new motion.Rig();
        mixer=new motion.ExpressionMixer();
        blinks.reset();continuity=new motion.HeadContinuity();
        greeting.reset();
        shake.reset();
        keys.clear();
      }
      syllables.length=0;
      restoreProfile(id);
      avatar.setAttribute('aria-label',avatarFor(current).name+' 실시간 상반신 모델');
      try{window.localStorage.setItem('lunaria.avatar',id);}catch{}
    }catch(error){
      if(restoring)throw error;
      console.error(error);
      if(initial){
        if(id==='lunaria')throw error;
        await model.select('lunaria');
        restoreProfile('lunaria');
        toast(avatarFor(id).name+' 모델을 불러오지 못해 루나리아로 시작해요.');
      }else toast('아바타를 불러오지 못해 현재 모델을 유지해요.');
    }finally{
      picker.value=current;
      picker.disabled=refresh.disabled=false;
      $('onair').disabled=false;
      popout.update(false);
    }
    redrawFaces();
  }
  await choose(avatarFor(saved).id,true);
  picker.onchange=()=>{
    if(output.locksAvatar||recording){
      picker.value=current;
      toast('방송 출력이나 녹화를 종료한 뒤 아바타를 바꿔 주세요.');
      return;
    }
    return choose(picker.value).finally(()=>picker.blur?.());
  };
  setupPresets($,{
    capture:()=>({
      avatar:current,pose:selected,scene:backgrounds.selection(),mount,mix:appliedMix,
      attention:settings.attention,closeup:$('studioCloseup').checked,
      voice:voice?.getSettings()??{mode:'local',pitch:0,robot:false,noiseReduction:false},
      profile:{
        defaultPose:defaultPose.value,motion:motionControls(),
        layout:Object.fromEntries(Object.keys(placement).map(key=>[key,settings[key]])),
        joints:alignment.offsets(),shortcuts:keymap.bindings()
      }
    }),
    blocked:()=>picker.disabled?'모델을 불러온 뒤 다시 시도해 주세요.':
      output.locksAvatar||recording?'방송 출력이나 녹화를 종료한 뒤 불러와 주세요.':
      alignment.active?'관절 맞추기와 노드 겹쳐 보기를 닫은 뒤 불러와 주세요.':'',
    async apply(preset){
      const record=$('record'),wasDisabled=record.disabled;
      record.disabled=true;
      try{
        await choose(preset.avatar,false,true);
        blinks.reset();greeting.reset();shake.reset();
        selectPose(preset.pose);
        setMix(preset.mix);
        const backgroundNote=await backgrounds.restore(preset.scene);
        setAttention(preset.attention);
        $('studioCloseup').checked=preset.closeup;
        resetPreview();
        const notes=backgroundNote?[backgroundNote]:[];
        // Changing camera position restarts its live calibration. Preserve
        // that calibration if a user imports during a tracking session.
        if(camera.active&&mount!==preset.mount)notes.push('연결 중인 카메라 위치는 유지했어요.');
        else selectMount(preset.mount);
        if(!voice)notes.push('이 브라우저에서는 음성 설정을 적용할 수 없어요.');
        else if(voice.applySettings(preset.voice)===false)notes.push('연결 중인 음성 입력은 유지했어요.');
        return notes.join(' ');
      }finally{record.disabled=wasDisabled;}
    }
  });
  $('loading').hidden = true;
  modeButton();
  requestAnimationFrame(animate);
} catch (error) {
  console.error(error);
  $('loading').textContent = '모델을 불러오지 못했어요. 실행 파일로 다시 열어 주세요.';
}
