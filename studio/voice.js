import {SpeechMouth} from './speech.js';
import {checkVC,connectVC,VoiceError} from './vcclient.js';

export async function createProcessor(context) {
  await context.audioWorklet.addModule(new URL('./pitch-worklet.js',import.meta.url));
  return new AudioWorkletNode(context,'voice-pitch',{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
}

const specific=id=>!!id&&id!=='default'&&id!=='communications';
const release=stream=>stream?.getTracks().forEach(track=>track.stop());

export function setupVoice($,toast,canRecord=true){
  const audio=new Audio();
  const pitch=$('pitch'),monitor=$('monitor'),sink=$('sink'),meter=$('level');
  const noise=$('noiseReduction'),noiseHint=$('noiseHint');
  const mode=$('voiceMode'),device=$('micDevice'),find=$('findMics'),check=$('vcCheck');
  let current=null,robot=false,checking=null,listing=false;
  function lock(){
    mode.disabled=device.disabled=find.disabled=!!current||listing;
    check.disabled=!!current||!!checking||listing;
    $('microphone').disabled=$('micToggle').disabled=listing;
  }
  function update(message,error=false) {
    lock();
    $('microphone').classList.toggle('active',!!current);
    $('microphone').title=$('micToggle').textContent=current?'마이크 연결 해제':'마이크 연결';
    $('microphone').setAttribute('aria-label',$('microphone').title);
    $('audioStatus').textContent=message;
    $('audioStatus').classList.toggle('error',error);
    if(error)toast(message);
  }
  function info(message,error=false){
    $('vcInfo').textContent=message;
    $('vcInfo').classList.toggle('error',error);
  }
  function cancelCheck(){
    checking?.abort();
    checking=null;
    info('');
  }
  function showMode(value){
    cancelCheck();
    mode.value=value;
    $('localEffects').hidden=value!=='local';
    $('vcHelp').hidden=value!=='vcclient';
    $('virtualHelp').hidden=value!=='virtual';
    if(value==='vcclient')$('vcArgs').textContent='--port 18888 --allow-origin '+location.origin;
    device.value='';
    if(device.options)device.options[0].text=value==='virtual'?'가상 입력 선택':'기본 마이크';
    update(value==='virtual'?'장치 찾기에서 가상 입력을 선택하세요.':'마이크를 연결하면 말소리에 맞춰 입이 움직여요.');
  }
  mode.onchange=()=>showMode(mode.value);
  check.onclick=async()=>{
    if(current||listing||checking||mode.value!=='vcclient')return;
    const controller=checking=new AbortController();
    lock();
    info('서버와 모델을 확인하고 있어요…');
    try{
      const {model}=await checkVC(controller.signal);
      if(checking===controller)info('연결 준비 완료 · '+model);
    }catch(error){
      if(checking===controller)info(error instanceof VoiceError?error.message:'서버를 확인할 수 없어요.',true);
    }finally{
      if(checking===controller){checking=null;lock();}
    }
  };
  // A discovery stream is requested only when a click needs device labels.
  // It never enters either the recording graph or the conversion socket.
  find.onclick=async()=>{
    if(current||listing)return;
    cancelCheck();
    listing=true;
    update('입력 장치 이름을 보려면 마이크 권한을 허용하세요.');
    try{
      const media=navigator.mediaDevices;
      const inputs=async()=>(await media.enumerateDevices()).filter(d=>d.kind==='audioinput'&&specific(d.deviceId));
      let list=await inputs();
      if(!list.some(d=>d.label)){
        const stream=await media.getUserMedia({audio:true,video:false});
        try{list=await inputs();}finally{release(stream);}
      }
      const old=device.value;
      device.length=1;
      for(const d of list)device.add(new Option(d.label||'입력 '+device.length,d.deviceId));
      device.value=list.some(d=>d.deviceId===old)?old:'';
      update(list.length?'입력 장치를 선택하고 마이크를 연결하세요.':'선택할 입력 장치가 없어요.');
    }catch{update('입력 장치와 마이크 권한을 확인해 주세요.',true);}
    finally{listing=false;lock();}
  };
  function apply(){
    const value=Number(pitch.value);
    pitch.previousElementSibling.value=(value>0?'+':'')+value+' 반음';
    pitch.style.setProperty('--progress',(value+12)/24*100+'%');
    for(const b of $('voices').children){
      b.setAttribute('aria-pressed',b.dataset.voice===(robot?'robot':String(value)));
    }
    if(current?.mode!=='local'||!current.node)return;
    current.node.parameters.get('pitch').value=value;
    current.node.parameters.get('robot').value=Number(robot);
  }
  function syncNoise(){
    const failed=!!current?.filterFailed;
    noise.disabled=failed;
    if(current?.filter)current.filter.parameters.get('enabled').value=Number(noise.checked);
    noiseHint.textContent=failed?'필터를 불러오지 못해 소음 감소를 껐어요. 마이크를 다시 연결하면 재시도해요.':
      noise.checked?'팬 소리처럼 계속 들리는 소음을 줄여요. 작은 목소리와 말끝을 살리기 위해 일부 소음은 남겨요.':
      '팬 소리 등 지속적인 소음을 줄여요. 마이크 연결 중에도 켜고 끌 수 있어요.';
    noiseHint.classList.toggle('error',failed);
  }
  noise.onchange=syncNoise;

  async function filterInput(session,input,destination){
    const {context}=session;
    function bypass(){
      if(current!==session||session.filterFailed)return;
      if(session.filter){
        session.filter.onprocessorerror=null;
        input.disconnect();
        session.filter.disconnect();
        session.filter=null;
      }
      // Always stay upstream of the chosen effect, especially the VC socket.
      input.connect(destination);
      session.filterFailed=true;
      session.retryNoise=noise.checked;
      noise.checked=false;
      syncNoise();
      toast('입력 소음 감소를 사용할 수 없어요. 음성 연결은 유지했어요.');
    }
    try{
      await context.audioWorklet.addModule(new URL('./noise-worklet.js',import.meta.url));
      if(current!==session)return;
      const filter=session.filter=new AudioWorkletNode(context,'lunaria-noise',{
        channelCount:1,channelCountMode:'explicit',outputChannelCount:[1],
        parameterData:{enabled:Number(noise.checked)}
      });
      filter.onprocessorerror=bypass;
      input.connect(filter).connect(destination);
      syncNoise();
    }catch{bypass();}
  }
  function reset(){
    current?.mouth?.reset();
    if(current?.filterFailed)current.retryNoise=false;
    noise.checked=false;
    syncNoise();
    robot=false;
    pitch.value='0';
    apply();
    monitor.checked=false;
    audio.pause();
  }
  function getSettings(){
    return {mode:mode.value,pitch:Number(pitch.value),robot,noiseReduction:current?.retryNoise??noise.checked};
  }
  function applySettings(config){
    if(current||listing)return false;
    // A file never grants a permission, chooses hardware or arms a paired start.
    $('paired').checked=false;
    showMode(config.mode);
    noise.checked=config.noiseReduction===true;
    syncNoise();
    robot=config.robot;
    pitch.value=String(config.pitch);
    apply();
    return true;
  }
  for(const b of $('voices').children)b.onclick=()=>{
    robot=b.dataset.voice==='robot';
    pitch.value=robot?'0':b.dataset.voice;
    apply();
  };
  pitch.oninput=()=>{robot=false;apply();};
  monitor.onchange=async()=>{
    if(!monitor.checked)return audio.pause();
    const session=current;
    try{await audio.play();}catch{
      if(current===session&&monitor.checked){monitor.checked=false;toast('출력 장치를 확인해 주세요.');}
    }
  };
  sink.onchange=async()=>{
    try{await audio.setSinkId(sink.value);}
    catch{sink.value=audio.sinkId;toast('출력 장치를 바꿀 수 없어요.');}
  };

  function stop(message){
    const s=current;
    current=null;
    cancelCheck();
    audio.pause();
    audio.srcObject=null;
    monitor.disabled=true;
    monitor.checked=false;
    sink.hidden=true;
    meter.value=0;
    if(s){
      s.controller.abort();
      if(s.mode==='local'&&s.node)s.node.onprocessorerror=null;
      if(s.filter)s.filter.onprocessorerror=null;
      if(s.filterFailed)noise.checked=s.retryNoise;
      syncNoise();
      if(s.frame)cancelAnimationFrame(s.frame);
      release(s.stream);
      release(s.output?.stream);
      s.context?.close().catch(()=>{});
    }
    update(message||'마이크 연결을 해제했어요.',!!message);
  }

  async function start(){
    if(current||listing)return;
    cancelCheck();
    const route=mode.value,id=device.value;
    if(route==='virtual'&&!specific(id))return update('먼저 변조된 소리가 들어오는 가상 입력을 선택하세요.',true);
    const direct=route==='vcclient',local=route==='local';
    if(!direct&&!local&&route!=='virtual')return update('음성 변조 방식을 확인하세요.',true);
    const session=current={mode:route,controller:new AbortController()};
    update(direct?'VCClient 모델을 준비하고 있어요…':'브라우저에서 마이크를 허용해 주세요.');
    try{
      const context=session.context=new AudioContext({latencyHint:'interactive'});
      if(!navigator.mediaDevices?.getUserMedia||!context.audioWorklet)throw Error();
      await context.resume();
      if(session!==current)return;
      if(direct){
        const bridge=await connectVC(context,session.controller.signal,message=>{
          if(current===session)stop(message);
        });
        if(current!==session)return bridge.close();
        session.node=bridge.node;
        update('VCClient 준비 완료 · 마이크를 허용해 주세요.');
      }
      const stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{
        // Avoid a second, opaque suppression pass that can gate quiet speech.
        echoCancellation:local,noiseSuppression:false,autoGainControl:false,channelCount:1,
        ...(specific(id)?{deviceId:{exact:id}}:{})
      }});
      if(session!==current)return release(stream);
      session.stream=stream;
      session.mic=stream.getAudioTracks()[0];
      if(specific(id)&&session.mic.getSettings().deviceId!==id)throw new VoiceError('선택한 입력을 사용할 수 없어요. 장치를 다시 찾으세요.');
      session.mic.onended=()=>{if(current===session)stop('마이크 연결이 끊겼어요.');};
      if(local)session.node=await createProcessor(context);
      if(session!==current)return;
      // Local lip analysis is upstream of pitch conversion. If conversion
      // fails, stop both together and never expose an unconverted route.
      if(local)session.node.onprocessorerror=()=>{
        if(current===session)stop('음성 변조가 중단되어 마이크를 껐어요. 다시 연결해 주세요.');
      };
      const input=context.createMediaStreamSource(stream);
      const speechInput=context.createAnalyser();
      session.mouth=new SpeechMouth(speechInput,context.sampleRate);
      const compressor=context.createDynamicsCompressor();
      compressor.threshold.value=-15;
      compressor.ratio.value=3;
      const analyser=context.createAnalyser();
      analyser.fftSize=1024;
      const output=session.output=context.createMediaStreamDestination();
      // AI lip sync follows returned samples. No direct mic-to-output edge.
      await filterInput(session,input,direct?session.node:speechInput);
      if(session!==current)return;
      if(direct)session.node.connect(speechInput);
      if(local)speechInput.connect(session.node).connect(compressor);
      else speechInput.connect(compressor);
      compressor.connect(analyser).connect(output);
      audio.srcObject=output.stream;
      apply();
      monitor.disabled=false;
      const samples=new Float32Array(analyser.fftSize);
      function volume(){
        if(session!==current)return;
        analyser.getFloatTimeDomainData(samples);
        let sum=0;
        for(const v of samples)sum+=v*v;
        meter.value=Math.min(1,4*Math.sqrt(sum/samples.length));
        session.frame=requestAnimationFrame(volume);
      }
      volume();
      update((direct?'VCClient 연결됨':local?'마이크 연결됨':'가상 입력 연결됨')+
        ' · 말소리에 맞춰 입이 움직여요.'+(canRecord?' 새 녹화에 음성이 포함돼요.':''));
      if(audio.setSinkId){
        const devices=await navigator.mediaDevices.enumerateDevices().catch(()=>[]);
        if(session!==current)return;
        sink.replaceChildren(new Option('기본 출력 장치',''));
        for(const device of devices){
          if(device.kind==='audiooutput'&&specific(device.deviceId))
            sink.add(new Option(device.label||'출력 '+sink.length,device.deviceId));
        }
        sink.value=audio.sinkId;
        sink.hidden=sink.length<2;
      }
    }catch(error){
      if(session===current)stop(error instanceof VoiceError?error.message:
        error.name==='NotAllowedError'?'브라우저의 마이크 권한을 확인해 주세요.':
        error.name==='OverconstrainedError'?'선택한 장치를 찾을 수 없어요. 장치를 다시 찾으세요.':'마이크와 음성 변조를 연결할 수 없어요.');
    }
  }
  $('microphone').onclick=$('micToggle').onclick=()=>current?stop():start();
  function speech(dt){
    if(!current?.mouth)return null;
    const {context,mic,mouth}=current;
    return mouth.read(dt,mic.muted||!mic.enabled||context.state!=='running');
  }
  showMode('local');
  reset();
  // The local analyser precedes the dual-window shifter. Follow its
  // weighted centre delay, including the 3-sample interpolation guard.
  // VCClient and virtual inputs are measured after conversion already.
  function offset(){
    if(!current?.mouth||current.mode!=='local')return 0;
    const rate=current.context.sampleRate;
    return (3+.5*Math.round(rate*.05))*1000/rate;
  }
  return {start,stop,reset,speech,getSettings,applySettings,get lipOffset(){return offset();},get active(){return !!current||listing;},track:()=>current?.output?.stream.getAudioTracks()[0]};
}
