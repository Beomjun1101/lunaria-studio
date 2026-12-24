export function connectOutput($,toast,onChange=()=>{}){
  let broadcasting=false,starting=null,pending=false,latest,epoch=0,failures=0,scene,clean,waiting=0;
  let desktopActive=false,obsActive=false,mirrorActive=false;
  let retryAt=0,outage;
  const contacts=new Map(),held=new Set();
  const local=location.hostname==='127.0.0.1';
  $(local?'localOutput':'webOutput').hidden=false;
  const post=(action,data,keepalive=false)=>fetch('/broadcast/'+action,{
    method:'POST',headers:{'Content-Type':'application/json'},body:typeof data==='string'?data:JSON.stringify(data),keepalive,
    // Bound a blocked writer before the OBS receiver drops its last pose.
    signal:action==='frame'&&typeof AbortSignal!=='undefined'?AbortSignal.timeout?.(1100):undefined
  });
  const showDesktop=visible=>{$('floating').hidden=$('floatingHint').hidden=!visible;};
  let check=0;
  $('onair').onclick=async()=>{
    const request=++check;
    showDesktop(desktopActive);
    $('broadcast').showModal();
    if(!local)return;
    try{
      const response=await post('capabilities',{});
      const available=response.ok && (await response.json()).desktop===true;
      if(request===check)showDesktop(desktopActive||available);
    }catch{} // OBS and avatar-only mode can still be used without the native runtime.
  };
  function change(desktop,obs=false){
    const active=desktop||obs;
    // A frame sent before a desktop launch can report the old window
    // state after launch succeeds. Discard that reply even if OBS stayed on.
    if(active!==broadcasting||desktop!==desktopActive){
      epoch++;
      waiting=0;
      pending=false;
      latest=null;
      contacts.clear();
      held.clear();
      failures=retryAt=0;
      outage=undefined;
    }
    broadcasting=active;
    desktopActive=desktop;
    $('floating').textContent=desktop?'데스크톱 투명 창 닫기':'데스크톱 투명 창 열기';
    if(!desktop)mirrorActive=false;
    obsActive=obs;
    onChange();
    $('onair').classList.toggle('live',active);
    $('endOutput').hidden=!active;
    if(!active){$('obsURL').value='';$('obsURL').hidden=true;}
  }
  async function start(desktop,quiet=false){
    if(!local||starting)return false;
    const attempt=starting={};
    try{
      const response=await post('start',{desktop,mirror:desktop,avatar:$('avatarPicker')?.value});
      if(desktop && (response.status===501 || response.status===503))showDesktop(false);
      if(!response.ok)throw Error();
      const {url,mirror}=await response.json();
      if(starting!==attempt)return false;
      if(desktop)mirrorActive=mirror===true;
      change(desktop||desktopActive,!desktop||obsActive);
      if(desktop){
        $('broadcast').close();
        waiting=performance.now();
        toast('아바타 창을 여는 중이에요.');
      }else{
        try{
          await navigator.clipboard.writeText(url);
          if(starting!==attempt)return false;
          $('obs').textContent='복사 완료 · OBS에 붙여 넣으세요';
          setTimeout(()=>$('obs').textContent='OBS 브라우저 주소 복사',3000);
        }catch{
          if(starting!==attempt)return false;
          $('obsURL').value=url;
          $('obsURL').hidden=false;
          $('obsURL').select();
        }
      }
      return true;
    }catch{
      if(starting!==attempt||quiet)return false;
      $('broadcast').close();
      toast(desktop?'운영체제에 맞는 실행 파일로 열어 주세요.':'출력 연결을 확인해 주세요.');
      return false;
    }finally{
      if(starting===attempt)starting=null;
    }
  }
  async function toggleDesktop(quiet=true){
    if(!local||starting)return false;
    if(!desktopActive)return start(true,quiet);
    const attempt=starting={};
    try{
      const response=await post('close-desktop',{});
      if(starting!==attempt)return false;
      if(!response.ok&&response.status!==410)throw Error();
      const obs=response.headers.get('X-OBS-Active');
      starting=null;
      change(false,response.ok&&(obs===null?obsActive:obs==='1'));
      if(!quiet)$('broadcast').close();
      return true;
    }catch{
      if(!quiet&&starting===attempt)toast('투명 창을 닫지 못했어요. 다시 눌러 주세요.');
      return false;
    }
    finally{if(starting===attempt)starting=null;}
  }
  function stop(){
    if(!broadcasting&&!starting)return;
    starting=null;
    change(false);
    post('stop',{},true).catch(()=>{});
  }
  // Keep one in-flight update and one latest sample. Never replay a backlog
  // of old gestures after the receiver falls behind.
  function send(goal,time,settings,hands,stamp){
    if(!broadcasting)return;
    // A complete blink may be overwritten before the next POST. Carry
    // only an unsent rising edge, never an older wrist, mouth or head.
    let pose=goal;
    for(const key of ['closedL','closedR']){
      if(goal[key]>.91){
        if(!held.has(key))contacts.set(key,stamp);
        held.add(key);
      }else{
        held.delete(key);
        const age=stamp-contacts.get(key);
        if(age>=0&&age<=94)pose={...pose,[key]:1};
      }
    }
    // Take a snapshot before the next camera sample changes the frame.
    latest=JSON.stringify({goal:pose,time,settings,hands,stamp});
    flush();
  }
  function flush(){
    if(pending||!latest||!broadcasting||performance.now()<retryAt)return;
    const generation=epoch, update=latest;
    latest=null;
    contacts.clear();
    pending=true;
    post('frame',update).then(r=>{
      if(generation!==epoch)return;
      // A manual native close ends a desktop-only session (410) or
      // leaves its existing OBS stream and address intact.
      if(desktopActive&&!starting&&(r.status===410||(r.ok&&r.headers.get('X-Desktop-Active')==='0'))){
        if(!r.ok&&obsActive)toast('방송 주소가 만료됐어요. 새 주소를 복사해 주세요.');
        change(false,r.ok&&obsActive);
        return;
      }
      if(r.status>=400&&r.status<500&&r.status!==408&&r.status!==429){
        // Never retry a rejected or expired session or reopen it on
        // behalf of the user.
        change(false);
        toast('방송 연결을 확인한 뒤 새 OBS 주소를 복사해 주세요.');
        return;
      }
      if(!r.ok)throw Error();
      if(waiting && r.headers.get('X-Overlay-Ready')==='1'){
        toast('스튜디오의 크기 슬라이더로 투명 창의 아바타를 조절하세요.');
        waiting=0;
      }else if(waiting && performance.now()-waiting>12000){
        toast('아바타 창을 확인해 주세요. OBS 주소로도 연결할 수 있어요.');
        waiting=0;
      }
      if(failures>=4)toast('방송 출력이 다시 연결됐어요.');
      failures=retryAt=0;
      outage=undefined;
    }).catch(()=>{
      if(generation!==epoch||!broadcasting)return;
      // Reuse the same session and drive retry from send() so a timer
      // can never resurrect a stopped broadcast or replay an old pose.
      const now=performance.now();
      outage??=now;
      if(now-outage>=10000){
        stop();
        toast('방송 출력이 끊겼어요. 다시 연결해 주세요.');
        return;
      }
      if(++failures===4)toast('방송 출력을 다시 연결하고 있어요.');
      if(failures>1)retryAt=now+Math.min(800,32*2**(failures-2));
    }).finally(()=>{
      if(generation!==epoch)return;
      pending=false;
      flush();
    });
  }
  $('floating').onclick=()=>toggleDesktop(false);
  $('obs').onclick=()=>start(false);
  $('endOutput').onclick=()=>{stop();$('broadcast').close();toast('방송 출력을 끝냈어요.');};
  function only(sceneName){
    if(document.body.classList.contains('only'))return;
    scene=$('stage').dataset.scene;
    clean=document.body.classList.contains('clean');
    $('broadcast').close();
    document.body.classList.add('only');
    $('stage').dataset.scene=sceneName;
  }
  $('only').onclick=()=>only('green');
  $('quickOnly').onclick=()=>only('night');
  function leave(){
    if(!document.body.classList.contains('only'))return;
    document.body.classList.remove('only');
    document.body.classList.toggle('clean',clean);
    $('stage').dataset.scene=scene;
  }
  window.addEventListener('keydown',e=>{if(e.key==='Escape')leave();});
  $('stage').addEventListener('dblclick',leave);
  async function refresh(release){
    if(broadcasting&&!(await post('refresh',{release})).ok)throw Error('Output unavailable');
  }
  return {stop,send,refresh,native:local,toggleDesktop,
    get locksAvatar(){return obsActive||!!starting||desktopActive&&!mirrorActive;},
    get mirrorActive(){return desktopActive&&mirrorActive;},
    get desktopActive(){return desktopActive;},
    get active(){return broadcasting||!!starting;}};
}
