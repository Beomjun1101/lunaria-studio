export function connectOutput($,toast){
  let broadcasting=false,pending=false,failures=0,scene,clean,waiting=0;
  const local=location.hostname==='127.0.0.1';
  $(local?'localOutput':'webOutput').hidden=false;
  $('onair').onclick=()=>$('broadcast').showModal();
  const post=(action,data,keepalive=false)=>fetch('/broadcast/'+action,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),keepalive
  });
  function change(active){
    broadcasting=active;
    $('onair').classList.toggle('live',active);
    $('endOutput').hidden=!active;
    if(!active){$('obsURL').value='';$('obsURL').hidden=true;}
  }
  async function start(desktop){
    try{
      const response=await post('start',{desktop});
      if(!response.ok)throw Error();
      const {url}=await response.json();
      change(true);
      if(desktop){
        $('broadcast').close();
        waiting=performance.now();
        toast('아바타 창을 여는 중이에요.');
      }else{
        try{
          await navigator.clipboard.writeText(url);
          $('obs').textContent='복사 완료 · OBS에 붙여 넣으세요';
          setTimeout(()=>$('obs').textContent='OBS 브라우저 주소 복사',3000);
        }catch{
          $('obsURL').value=url;
          $('obsURL').hidden=false;
          $('obsURL').select();
        }
      }
    }catch{
      $('broadcast').close();
      toast(desktop?'운영체제에 맞는 실행 파일로 열어 주세요.':'출력 연결을 확인해 주세요.');
    }
  }
  function stop(){
    if(!broadcasting)return;
    change(false);
    post('stop',{},true).catch(()=>{});
  }
  function send(goal,time,settings,hands){
    if(!broadcasting||pending)return;
    pending=true;
    post('frame',{goal,time,settings,hands}).then(r=>{
      if(!r.ok)throw Error();
      if(waiting && r.headers.get('X-Overlay-Ready')==='1'){
        toast('투명 창을 드래그해서 옮기세요.');
        waiting=0;
      }else if(waiting && performance.now()-waiting>12000){
        toast('아바타 창을 확인해 주세요. OBS 주소로도 연결할 수 있어요.');
        waiting=0;
      }
      failures=0;
    }).catch(()=>{
      if(++failures>=4&&broadcasting){
        stop();
        toast('방송 출력이 끊겼어요. 다시 연결해 주세요.');
      }
    }).finally(()=>{pending=false;});
  }
  $('floating').onclick=()=>start(true);
  $('obs').onclick=()=>start(false);
  $('endOutput').onclick=()=>{stop();$('broadcast').close();toast('방송 출력을 끝냈어요.');};
  $('only').onclick=()=>{
    scene=$('stage').dataset.scene;
    clean=document.body.classList.contains('clean');
    $('broadcast').close();
    document.body.classList.add('only');
    $('stage').dataset.scene='green';
  };
  function leave(){
    if(!document.body.classList.contains('only'))return;
    document.body.classList.remove('only');
    document.body.classList.toggle('clean',clean);
    $('stage').dataset.scene=scene;
  }
  window.addEventListener('keydown',e=>{if(e.key==='Escape')leave();});
  $('stage').addEventListener('dblclick',leave);
  return {stop,send,get active(){return broadcasting;}};
}
