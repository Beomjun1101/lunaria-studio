import {SpeechMouth} from './speech.js';

export async function createProcessor(context) {
  await context.audioWorklet.addModule(new URL('./pitch-worklet.js',import.meta.url));
  return new AudioWorkletNode(context,'voice-pitch',{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
}

export function setupVoice($,toast){
  const audio=new Audio();
  const pitch=$('pitch'), monitor=$('monitor'), sink=$('sink'), meter=$('level');
  let current=null, robot=false;
  function update(message,error=false) {
    $('microphone').classList.toggle('active',!!current);
    $('microphone').title=$('micToggle').textContent=current?'마이크 연결 해제':'마이크 연결';
    $('microphone').setAttribute('aria-label',$('microphone').title);
    $('audioStatus').textContent=message;
    $('audioStatus').classList.toggle('error',error);
    if(error)toast(message);
  }
  function apply(){
    const value=Number(pitch.value);
    pitch.previousElementSibling.value=(value>0?'+':'')+value+' 반음';
    pitch.style.setProperty('--progress',(value+12)/24*100+'%');
    for(const b of $('voices').children){
      b.setAttribute('aria-pressed',b.dataset.voice===(robot?'robot':String(value)));
    }
    if(!current?.node)return;
    current.node.parameters.get('pitch').value=value;
    current.node.parameters.get('robot').value=Number(robot);
  }
  function reset(){
    current?.mouth?.reset();
    robot=false;
    pitch.value='0';
    apply();
    monitor.checked=false;
    audio.pause();
  }
  for(const b of $('voices').children) b.onclick=()=>{
    robot=b.dataset.voice==='robot';
    pitch.value=robot?'0':b.dataset.voice;
    apply();
  };
  pitch.oninput=()=>{robot=false;apply();};
  monitor.onchange=async()=>{
    if(!monitor.checked)return audio.pause();
    try{await audio.play();}catch{monitor.checked=false;toast('출력 장치를 확인해 주세요.');}
  };
  sink.onchange=async()=>{
    try{await audio.setSinkId(sink.value);}
    catch{sink.value=audio.sinkId;toast('출력 장치를 바꿀 수 없어요.');}
  };

  function stop(message){
    const s=current;
    current=null;
    audio.pause();
    audio.srcObject=null;
    monitor.disabled=true;
    monitor.checked=false;
    sink.hidden=true;
    meter.value=0;
    if(s){
      cancelAnimationFrame(s.frame);
      s.stream?.getTracks().forEach(track=>track.stop());
      s.output?.stream.getTracks().forEach(track=>track.stop());
      s.context?.close().catch(()=>{});
    }
    update(message||'음성은 이 브라우저에서 처리돼요.',!!message);
  }

  async function start(){
    if(current)return;
    const session=current={};
    update('브라우저에서 마이크를 허용해 주세요.');
    try{
      const context=session.context=new AudioContext({latencyHint:'interactive'});
      if(!navigator.mediaDevices?.getUserMedia||!context.audioWorklet)throw Error();
      await context.resume();
      if(session!==current) return;
      const stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{
        echoCancellation:true,noiseSuppression:true,autoGainControl:false,channelCount:1
      }});
      if(session!==current) return stream.getTracks().forEach(t=>t.stop());
      session.stream=stream;
      session.mic=stream.getAudioTracks()[0];
      session.mic.onended=()=>{if(current===session)stop('마이크 연결이 끊겼어요.');};
      const node=session.node=await createProcessor(context);
      if(session!==current)return;
      const input=context.createMediaStreamSource(stream);
      const raw=context.createAnalyser();
      session.mouth=new SpeechMouth(raw,context.sampleRate);
      const compressor=context.createDynamicsCompressor();
      compressor.threshold.value=-15;
      compressor.ratio.value=3;
      const analyser=context.createAnalyser();
      analyser.fftSize=1024;
      const output=session.output=context.createMediaStreamDestination();
      input.connect(raw).connect(node).connect(compressor).connect(analyser).connect(output);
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
      update('마이크 연결됨 · 말소리에 맞춰 입이 움직여요. 녹화에 음성이 포함돼요.');
      if(audio.setSinkId){
        const devices=await navigator.mediaDevices.enumerateDevices().catch(()=>[]);
        if(session!==current)return;
        sink.replaceChildren(new Option('기본 출력 장치',''));
        for(const device of devices){
          if(device.kind==='audiooutput' && device.deviceId && device.deviceId!=='default')
            sink.add(new Option(device.label||'출력 '+sink.length,device.deviceId));
        }
        sink.value=audio.sinkId;
        sink.hidden=sink.length<2;
      }
    }catch(error){
      if(session===current)stop(error.name==='NotAllowedError'?'브라우저의 마이크 권한을 확인해 주세요.':'마이크와 음성 변조를 연결할 수 없어요.');
    }
  }
  $('microphone').onclick=$('micToggle').onclick=()=>current?stop():start();
  function speech(dt){
    if(!current?.mouth)return null;
    const {context,mic,mouth}=current;
    return mouth.read(dt,mic.muted||!mic.enabled||context.state!=='running');
  }
  reset();
  return {start,stop,reset,speech,track:()=>current?.output?.stream.getAudioTracks()[0]};
}
