import {savedBindings,validBindings,mixIds} from './shortcuts.js';

// A portable snapshot contains only operator-selected controls. Never dump
// browser storage, media tracks, device IDs, model URLs or tracked positions.
const format='lunaria-studio',version=1,library='lunaria.presets.v1',maxBytes=64*1024;
const avatars=['lunaria','maltese'];
const poses=['natural','happy','wink','surprise','shy','sleepy','pout','curious','flustered','sad'];
const targets=new Set([...poses,'laugh','wave','shake']);
const malteseTargets=new Set([...targets,...mixIds()]);
const commands=id=>id==='maltese'?malteseTargets:targets;
const shapeRange={headSize:20,faceWidth:10,faceHeight:10,eyeSize:10,eyeGap:10,mouthSize:20,
  shoulderWidth:20,bodyWidth:20,bodyHeight:20};
const defaults={
  emotion:80,turn:70,sway:60,jewels:70,dress:70,elastic:58,front:80,rear:70,
  earrings:75,hairpin:65,damping:48,breath:60,reach:70,lipDelay:0,
  wardrobe:0,accessory:1,wideArms:false,eyeCorrection:1
};
const baseLayout={placeX:.922,placeY:1,placeSize:1};
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,...fields)=>record(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));
const within=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
const validName=name=>typeof name==='string'&&name.trim()===name&&name.length>=1&&name.length<=40&&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(name);
function validMotion(key,value){
  if(key==='autoLip'||key==='wideArms')return typeof value==='boolean';
  if(!Number.isInteger(value))return false;
  if(Object.hasOwn(shapeRange,key))return Math.abs(value-100)<=shapeRange[key];
  if(key==='lipDelay')return within(value,0,240)&&value%10===0;
  if(key==='accessory'||key==='wardrobe')return within(value,0,2);
  if(key==='eyeCorrection')return within(value,0,1);
  return within(value,key==='reach'?30:0,100);
}
function validOffsets(joints){
  return record(joints)&&Object.entries(joints).every(([key,p])=>
    /^[01](eye|shoulder|elbow)$/.test(key)&&exact(p,'x','y')&&
    within(p.x,-200,200)&&within(p.y,-200,200));
}
function validLayout(layout){
  return exact(layout,...Object.keys(baseLayout))&&within(layout.placeSize,.35,2.5)&&
    within(layout.placeX,0,1)&&within(layout.placeY,0,1.2);
}
function validProfile(p,id){
  const motionKeys=Object.keys(defaults);
  if(record(p?.motion)&&Object.hasOwn(p.motion,'autoLip'))motionKeys.push('autoLip');
  return exact(p,'motion','layout','defaultPose','shortcuts','joints')&&
    poses.includes(p.defaultPose)&&validLayout(p.layout)&&validOffsets(p.joints)&&
    validBindings(p.shortcuts,commands(id))&&
    (exact(p.motion,...motionKeys)||exact(p.motion,...motionKeys,...Object.keys(shapeRange)))&&
    Object.entries(p.motion).every(([key,value])=>validMotion(key,value));
}
function validVoice(v){
  // Earlier v1 files omit noiseReduction. Leave it absent so the voice
  // engine can apply its default without overriding an explicit false.
  const validFields=exact(v,'mode','pitch','robot')||
    (exact(v,'mode','pitch','robot','noiseReduction')&&typeof v.noiseReduction==='boolean');
  return validFields&&['local','vcclient','virtual'].includes(v.mode)&&
    typeof v.robot==='boolean'&&Number.isInteger(v.pitch)&&within(v.pitch,-12,12);
}
// The image stays local. A preset can only refer to an exact image already
// imported in this browser, never a file path, URL or inline payload.
export function validScene(scene){
  return ['sky','iris','night','green','alpha'].includes(scene)||
    (exact(scene,'id','fit')&&typeof scene.id==='string'&&/^[0-9a-f]{64}$/.test(scene.id)&&
     ['cover','contain'].includes(scene.fit));
}
function validate(p){
  const mix=p?.mix;
  if(!exact(p,'format','version','name','avatar','pose','mount','scene','attention','closeup','voice','profiles',...(mix===undefined?[]:['mix']))||
    (mix!==undefined&&(p.avatar!=='maltese'||!exact(mix,'closedL','closedR','puff')||
      !Object.values(mix).every(v=>within(v,0,1))))||
    p.format!==format||p.version!==version||!validName(p.name)||p.avatar!=='maltese'||
    !poses.includes(p.pose)||!['front','lap'].includes(p.mount)||typeof p.attention!=='boolean'||
    !validScene(p.scene)||typeof p.closeup!=='boolean'||
    !validVoice(p.voice)||!exact(p.profiles,...avatars)||!avatars.every(id=>validProfile(p.profiles[id],id)))
    throw Error('Invalid preset');
  return p;
}
// Earlier v1 snapshots included retired motion and expression controls. Only
// normalize parsed imports, keeping the current capture and restore strict.
function readPreset(p){
  // Old v1 exports included every profile, even if only Maltese was
  // used. Never copy the previous selection's controls into Maltese.
  const three=exact(p?.profiles,...avatars,'pingttuk');
  if(three)delete p.profiles.pingttuk;
  const inactive=p?.avatar==='lunaria'||(three&&p?.avatar==='pingttuk');
  if(inactive&&p.avatar==='lunaria'&&p.mix!==undefined)throw Error('Invalid preset');
  if(inactive)p.avatar='maltese';
  if(p?.pose==='tongue')p.pose='happy';
  if(exact(p?.mix,'closedL','closedR','puff','tongue')&&within(p.mix.tongue,0,1))delete p.mix.tongue;
  for(const id of avatars){
    const profile=p?.profiles?.[id];
    // Older exports stored the resolution toggle as a flag or 0/1.
    if([false,true,0,1].includes(profile?.motion?.eco))delete profile.motion.eco;
    if(profile?.defaultPose==='tongue')profile.defaultPose='happy';
    const list=profile?.shortcuts;
    if(!Array.isArray(list)||!list.some(b=>b?.pose==='tongue'||b?.pose==='mixTongue'))continue;
    const legacy=new Set([...commands(id),'tongue']);
    if(id==='maltese')legacy.add('mixTongue');
    if(!validBindings(list,legacy)||list.some(b=>b.pose==='mixTongue'&&!b.hold))throw Error('Invalid preset');
    profile.shortcuts=savedBindings(list);
  }
  validate(p);
  if(inactive){
    p.pose=p.profiles.maltese.defaultPose;
    delete p.mix;
  }
  return p;
}
export function decodePreset(text){
  if(typeof text!=='string'||text.length>maxBytes||new TextEncoder().encode(text).length>maxBytes)
    throw Error('Preset too large');
  return readPreset(JSON.parse(text));
}

// Use the same per-avatar slots as the live controls, without allowing
// imported filenames or object keys to address localStorage.
function slots(id){
  const suffix=id==='maltese'?'.maltese':'';
  return {motion:'lunaria.motion'+suffix,layout:'lunaria.broadcastLayout'+suffix,
    defaultPose:id==='maltese'?'lunaria.defaultPose.v2.maltese':'lunaria.defaultPose',
    shortcuts:'lunaria.keys'+suffix,joints:'lunaria.joints.'+id};
}
function savedProfile(storage,id){
  const keys=slots(id);
  const get=field=>{
    try{
      const value=storage?.getItem(keys[field]);
      return field==='defaultPose'?value:JSON.parse(value);
    }catch{return null;}
  };
  const motion={...defaults},stored=get('motion');
  for(const key of Object.keys(defaults))if(validMotion(key,stored?.[key]))motion[key]=stored[key];
  if(typeof stored?.autoLip==='boolean')motion.autoLip=stored.autoLip;
  for(const key of Object.keys(shapeRange))motion[key]=validMotion(key,stored?.[key])?stored[key]:100;
  const layout=get('layout'),defaultPose=get('defaultPose'),joints=get('joints');
  const shortcuts=savedBindings(get('shortcuts'));
  return {motion,layout:validLayout(layout)?layout:baseLayout,
    defaultPose:poses.includes(defaultPose)?defaultPose:'happy',
    shortcuts:validBindings(shortcuts,commands(id))?shortcuts:savedBindings(null),
    joints:validOffsets(joints)?joints:{}};
}
export function capturePreset(name,state,storage){
  const {avatar,pose,mount,scene,attention,closeup,voice,profile}=state;
  const profiles=Object.fromEntries(avatars.map(id=>[id,id===avatar?profile:savedProfile(storage,id)]));
  // Keep saved objects independent of the live controls and their defaults.
  const preset=validate({format,version,name,avatar,pose,mount,scene,attention,closeup,voice,profiles,
    ...(state.mix===undefined?{}:{mix:state.mix})});
  return JSON.parse(JSON.stringify(preset));
}

// Keep v1 portable snapshots readable without writing to dormant profiles.
export async function restorePreset(storage,preset,apply){
  validate(preset);
  const rows=[];
  for(const [key,slot] of Object.entries(slots(preset.avatar))){
    const value=preset.profiles[preset.avatar][key];
    rows.push([slot,key==='defaultPose'?value:JSON.stringify(value)]);
  }
  rows.push(['lunaria.avatar',preset.avatar]);
  const previous=rows.map(([slot])=>storage.getItem(slot));
  let written=0;
  try{
    for(const [slot,value] of rows){storage.setItem(slot,value);written++;}
    return await apply(preset);
  }catch(error){
    // Undo in reverse order to release any quota taken by new entries.
    while(written){
      const i=--written,slot=rows[i][0];
      if(previous[i]===null)storage.removeItem(slot);
      else storage.setItem(slot,previous[i]);
    }
    throw error;
  }
}

export function setupPresets($,{capture,apply,blocked}){
  const input=$('presetName'),select=$('presetList'),file=$('presetFile');
  const save=$('savePreset'),load=$('loadPreset'),remove=$('deletePreset');
  const download=$('exportPreset'),upload=$('importPreset'),status=$('presetStatus');
  let busy=false;
  function note(message,error=false){
    status.textContent=message;
    status.classList.toggle('error',error);
  }
  function read(){
    const data=JSON.parse(window.localStorage.getItem(library)??'[]');
    if(!Array.isArray(data))throw Error('Invalid library');
    return data.map(readPreset);
  }
  function show(items,selected){
    select.replaceChildren(...items.map(p=>new Option(p.name,p.name)));
    if(!items.length)select.add(new Option('저장한 설정 없음',''));
    if(selected)select.value=selected;
    select.disabled=load.disabled=remove.disabled=!items.length;
  }
  function update(items,selected){
    window.localStorage.setItem(library,JSON.stringify(items));
    show(items,selected);
  }
  function snapshot(){
    const name=input.value.trim()||'루나리아 '+new Date().toISOString().slice(0,19).replace('T',' ');
    if(!validName(name))throw Error('Invalid name');
    let storage;
    try{storage=window.localStorage;}catch{}
    return capturePreset(name,capture(),storage);
  }
  function ready(){
    const reason=blocked();
    if(reason)note(reason,true);
    return !busy&&!reason;
  }
  async function restore(p){
    if(!ready())return;
    busy=true;
    try{
      const detail=await restorePreset(window.localStorage,p,apply);
      input.value=p.name;
      note('“'+p.name+'” 설정을 불러왔어요.'+(detail?' '+detail:''));
    }catch{note('설정을 적용하지 못했어요. 저장 공간과 모델 연결을 확인해 주세요.',true);}
    finally{busy=false;}
  }
  try{show(read());}
  catch{show([]);note('기기에 저장한 설정을 읽을 수 없어요.',true);}
  save.onclick=()=>{
    if(busy)return;
    try{
      const p=snapshot(),items=read();
      if(items.some(v=>v.name===p.name)&&!window.confirm('“'+p.name+'” 설정을 덮어쓸까요?'))return;
      update([p,...items.filter(v=>v.name!==p.name)],p.name);
      input.value=p.name;
      note('“'+p.name+'” 설정을 이 브라우저에 저장했어요.');
    }catch{note('설정 이름과 기기의 저장 공간을 확인해 주세요.',true);}
  };
  load.onclick=()=>{
    try{return restore(read().find(p=>p.name===select.value));}
    catch{note('저장한 설정을 읽을 수 없어요.',true);}
  };
  remove.onclick=()=>{
    if(busy||!select.value||!window.confirm('“'+select.value+'” 설정을 삭제할까요?'))return;
    try{
      const name=select.value;
      update(read().filter(p=>p.name!==name));
      if(input.value===name)input.value='';
      note('저장한 설정을 삭제했어요. 현재 작업은 유지돼요.');
    }catch{note('저장한 설정을 삭제하지 못했어요.',true);}
  };
  download.onclick=()=>{
    if(busy)return;
    try{
      const p=snapshot();
      const link=document.createElement('a');
      link.download='Lunaria-'+p.name.replace(/[^\p{L}\p{N} _-]/gu,'_')+'.json';
      link.href=URL.createObjectURL(new Blob([JSON.stringify(p,null,2)],{type:'application/json'}));
      try{link.click();}finally{setTimeout(()=>URL.revokeObjectURL(link.href),3000);}
      note('다른 기기에서 이 JSON 파일을 불러오세요.');
    }catch{note('설정 파일을 만들 수 없어요. 이름과 다운로드 권한을 확인해 주세요.',true);}
  };
  upload.onclick=()=>{if(ready())file.click();};
  file.onchange=async()=>{
    const source=file.files?.[0];file.value='';
    if(!source||!ready())return;
    try{
      if(source.size>maxBytes)throw Error();
      await restore(decodePreset(await source.text()));
    }catch{note('루나리아 설정 파일인지 확인해 주세요. 지원하는 형식은 64KB 이하의 JSON이에요.',true);}
  };
}
