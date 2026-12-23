// Original client for VCClient v3's REST v1 and mono f32 WebSocket protocol.
// https://github.com/w-okada/voice-changer/blob/v.3/src/apps/vcclient-server/docs/api.md
// Never take a connection target, command, or credentials from a preset.
const base='http://127.0.0.1:18888/api/v1/';
// The desktop studio cookie belongs to 127.0.0.1. WebSocket has no
// credentials:omit, so use a separate loopback hostname for the upgrade.
const socketURL='ws://localhost:18888/ws/audio';
const unavailable='이 기기의 VCClient v3 서버와 브라우저의 로컬 네트워크 권한을 확인해 주세요.';
const busy='다른 VCClient 연결이 사용 중이에요. 먼저 그쪽 변조를 멈춰 주세요.';
const disconnected='VCClient 응답이 끊겨 마이크를 중지했어요.';
export class VoiceError extends Error {}

async function request(path,{signal,method='GET',body,timeout=6000}={}){
  const timer=AbortSignal.timeout(timeout);
  try{
    const response=await fetch(base+path,{
      method,mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',
      referrerPolicy:'no-referrer',signal:signal?AbortSignal.any([signal,timer]):timer,
      ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
    });
    if([401,403].includes(response.status))throw new VoiceError('VCClient의 허용 주소를 확인하거나 가상 오디오 입력을 사용하세요.');
    if(response.status===409&&path.startsWith('start?'))throw new VoiceError('VCClient의 음성 모델과 공용 모델 다운로드가 완료됐는지 확인하세요.');
    if(!response.ok)throw new VoiceError(response.status===409?busy:unavailable);
    return await response.json();
  }catch(e){
    throw e instanceof VoiceError?e:new VoiceError(unavailable);
  }
}

const network=route=>route?.input==='ws'&&route?.output==='ws';
function validate(status,settings){
  if(!status?.route||!settings?.global)throw new VoiceError(unavailable);
  if(!network(status.route))throw new VoiceError('VCClient의 입출력을 네트워크로 바꾸고 설정 탭을 닫으세요.');
  if(status.route.monitor_device||status.monitor_device)throw new VoiceError('VCClient의 별도 모니터 출력을 끈 다음 연결하세요.');
  if(!settings.model_id)throw new VoiceError('VCClient에서 사용 권한이 있는 음성 모델을 먼저 선택하세요.');
  if(settings.global.passthrough!==false)throw new VoiceError('VCClient의 원음 통과를 끈 뒤 다시 연결하세요.');
  if(status.state==='error')throw new VoiceError('VCClient의 모델과 변환 엔진 상태를 확인해 주세요.');
}
export async function checkVC(signal){
  const [status,result]=await Promise.all([request('status',{signal}),request('settings',{signal})]);
  const settings=result?.settings;
  validate(status,settings);
  if(status.ws||status.state==='loading')throw new VoiceError(busy);
  if(!['running','stopped'].includes(status.state))throw new VoiceError(unavailable);
  return {model:settings.model_id,status};
}

export function decodeReply(data,rate){
  if(!(data instanceof ArrayBuffer)||data.byteLength<28)throw new VoiceError(disconnected);
  const n=new DataView(data).getUint32(4,true);
  if(!n||n>rate*2||data.byteLength!==24+4*n)throw new VoiceError(disconnected);
  // Supported desktop platforms are little-endian. Do not play the header.
  return new Float32Array(data,24,n);
}

function openSocket(rate,signal){
  return new Promise((resolve,reject)=>{
    const socket=new WebSocket(socketURL);
    socket.binaryType='arraybuffer';
    const timer=setTimeout(fail,7000);
    function cleanup(){
      clearTimeout(timer);
      signal.removeEventListener('abort',fail);
      socket.onerror=socket.onclose=socket.onmessage=socket.onopen=null;
    }
    function fail(){
      cleanup();socket.close();reject(new VoiceError('VCClient 오디오 연결에 실패했어요. 다른 연결을 닫거나 가상 오디오 입력을 선택하세요.'));
    }
    signal.addEventListener('abort',fail,{once:true});
    if(signal.aborted)return fail();
    socket.onclose=socket.onerror=fail;
    socket.onopen=()=>socket.send(JSON.stringify({
      type:'hello',sample_rate:rate,format:'f32',channels:1,out_sample_rate:rate,out_format:'f32'
    }));
    socket.onmessage=({data})=>{
      try{
        const m=JSON.parse(data);
        if(m.type!=='ready'||!network(m.route)||m.sample_rate!==rate||m.out_sample_rate!==rate||
           m.format!=='f32'||m.out_format!=='f32'||!Number.isFinite(m.chunk_sec)||m.chunk_sec<=0||
           m.chunk_sec>2||m.session==null)return fail();
        cleanup();
        resolve({socket,session:m.session,chunkSec:m.chunk_sec});
      }catch{fail();}
    };
  });
}

// Reserve the single audio socket before starting a stopped engine. Leave
// engines that were already running alone, even on errors and cancellation.
export async function connectVC(context,signal,onFailure){
  const rate=context.sampleRate;
  const {status,model}=await checkVC(signal);
  await context.audioWorklet.addModule(new URL('./vc-worklet.js',import.meta.url));
  signal.throwIfAborted();
  const {socket,session,chunkSec}=await openSocket(rate,signal);
  let node,started=false,closed=false,timer,firstSend=0,lastReply=0;
  const cancelStartup=()=>socket.close();
  signal.addEventListener('abort',cancelStartup,{once:true});
  function close(){
    if(closed)return;
    signal.removeEventListener('abort',cancelStartup);
    closed=true;
    clearTimeout(timer);
    signal.removeEventListener('abort',close);
    if(node){node.port.onmessage=null;node.port.close();}
    socket.onmessage=socket.onclose=socket.onerror=null;
    socket.close();
    if(started){
      request('status',{timeout:2000}).then(now=>{
        if(network(now.route)&&(!now.ws||now.ws.session===session)&&now.model===model)
          return request('stop',{method:'POST',timeout:2500});
      }).catch(()=>{});
    }
  }
  function fail(message=disconnected){
    if(closed)return;
    close();
    if(!signal.aborted)onFailure(message);
  }
  try{
    signal.throwIfAborted();
    if(status.state==='stopped'){
      const result=await request('start?wait_ms=30000',{method:'POST',timeout:34000});
      started=true;
      if(result.status?.state!=='running')throw new VoiceError('VCClient가 모델을 준비 중이거나 시작하지 못했어요. 서버 상태를 확인해 주세요.');
    }
    signal.throwIfAborted();
    async function check(){
      const [now,{settings}]=await Promise.all([request('status',{signal}),request('settings',{signal})]);
      validate(now,settings);
      if(now.state!=='running'||now.model!==model||settings.model_id!==model||now.ws?.session!==session)throw new VoiceError(disconnected);
    }
    await check();
    signal.throwIfAborted();
    if(socket.readyState!==1)throw new VoiceError(disconnected);
    node=new AudioWorkletNode(context,'lunaria-vc',{channelCount:1,channelCountMode:'explicit',
      outputChannelCount:[1],processorOptions:{chunkSec}});
    socket.onclose=socket.onerror=node.onprocessorerror=()=>fail();
    socket.onmessage=({data})=>{
      try{
        if(typeof data==='string'){
          if(JSON.parse(data).type!=='pong')fail();
          return;
        }
        const samples=decodeReply(data,rate);
        lastReply=performance.now();
        node.port.postMessage(samples,[samples.buffer]);
      }catch{fail();}
    };
    node.port.onmessage=({data})=>{
      if(closed||socket.readyState!==1||socket.bufferedAmount>rate*.5)return;
      firstSend ||= performance.now();
      try{socket.send(data);}catch{fail();}
    };
    signal.removeEventListener('abort',cancelStartup);
    signal.addEventListener('abort',close,{once:true});
    const watchdog=async()=>{
      try{
        if(firstSend&&performance.now()-(lastReply||firstSend)>Math.max(4500,chunkSec*3500))throw new VoiceError(disconnected);
        await check();
        if(!closed)timer=setTimeout(watchdog,1250);
      }catch(e){fail(e instanceof VoiceError?e.message:disconnected);}
    };
    timer=setTimeout(watchdog,1250);
    return {node,close};
  }catch(e){close();throw e;}
}
