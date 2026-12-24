// VTube Studio public API v1.0 — https://github.com/DenchiSoft/VTubeStudio
// WebSocket upgrades can carry cookies. Use a different loopback host from
// the local studio at 127.0.0.1, and never load an address from a preset.
const endpoint='ws://localhost:8001';
const protocol={apiName:'VTubeStudioPublicAPI',apiVersion:'1.0'};
const plugin={pluginName:'Lunaria Studio',pluginDeveloper:'Lunaria'};
const allowed=new Set([
  'FaceAngleX','FaceAngleY','FaceAngleZ','FacePositionX','FacePositionY',
  'EyeOpenLeft','EyeOpenRight','EyeLeftX','EyeLeftY','EyeRightX','EyeRightY',
  'MouthSmile','MouthOpen','Brows','BrowLeftY','BrowRightY','MouthX','TongueOut','CheekPuff'
]);
const unavailable='VTube Studio의 플러그인 API와 포트 8001, 브라우저의 로컬 네트워크 권한을 확인해 주세요.';
const rejected='VTube Studio 승인을 받지 못했어요. 플러그인 설정을 확인한 뒤 다시 연결하세요.';
const invalid='VTube Studio에서 추적 데이터를 읽을 수 없어요. API 설정을 확인하세요.';
const looking='VTube Studio에 연결했어요. 얼굴을 찾고 있어요.';
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

function parameters(data){
  if(!Array.isArray(data.defaultParameters))return null;
  const frame={};
  for(const item of data.defaultParameters){
    if(allowed.has(item?.name)&&Number.isFinite(item.value))frame[item.name]=item.value;
  }
  return Object.keys(frame).length?frame:null;
}

export const vtsFrameLimit=250;

export function createVts({onStatus,onFrame,WebSocket=globalThis.WebSocket,now=()=>performance.now()}){
  // Only a successfully authenticated token can be reused in this page.
  let current=null,token=null,sequence=0;
  function status(s,state,message){
    if(s!==current||s.state===state)return;
    s.state=state;
    onStatus(state,message);
  }
  function close(s,message){
    if(!s||current!==s)return;
    current=null;
    clearTimeout(s.openTimer);
    clearInterval(s.faceTimer);
    clearInterval(s.inputTimer);
    for(const request of s.pending.values())clearTimeout(request.timer);
    s.pending.clear();
    s.candidate=null;
    if(s.socket){
      const ws=s.socket;
      ws.onopen=ws.onmessage=ws.onclose=ws.onerror=null;
      try{ws.close();}catch{}
    }
    if(s.state==='live')onFrame(null);
    if(!current)onStatus('off',message);
  }
  function request(s,kind,data,timeout=1800){
    if(s!==current||s.pending.has(kind))return;
    const requestID='Lunaria-'+(++sequence);
    const timer=setTimeout(()=>close(s,kind==='AuthenticationToken'?rejected:
      'VTube Studio가 응답하지 않아요. 다시 연결해 주세요.'),timeout);
    s.pending.set(kind,{requestID,timer,sent:now()});
    try{
      s.socket.send(JSON.stringify({...protocol,requestID,messageType:kind+'Request',data}));
    }catch{close(s,unavailable);}
  }
  function authenticate(s,candidate){
    s.candidate=candidate;
    request(s,'Authentication',{...plugin,authenticationToken:candidate},6000);
  }
  function face(s,found){
    if(typeof found!=='boolean')return close(s,invalid);
    if(found===s.found)return;
    s.found=found;
    if(!found){
      clearInterval(s.inputTimer);
      // Retire the old request before reacquisition. Its timeout must not
      // disconnect the next face and a late reply has no matching ID.
      clearTimeout(s.pending.get('InputParameterList')?.timer);
      s.pending.delete('InputParameterList');
      status(s,'looking',looking);
      if(current===s)onFrame(null);
      return;
    }
    // At most one outstanding request per type. Slow replies skip a
    // capture instead of growing a queue of outdated expressions.
    const poll=()=>{if(s.found)request(s,'InputParameterList');};
    s.inputTimer=setInterval(poll,32);
    poll();
  }
  function receive(s,raw){
    if(s!==current)return;
    if(typeof raw!=='string'||raw.length>1024*1024)return close(s,invalid);
    let msg;
    try{msg=JSON.parse(raw);}catch{return close(s,invalid);}
    if(!record(msg)||typeof msg.requestID!=='string')return close(s,invalid);
    const match=[...s.pending].find(([,req])=>req.requestID===msg.requestID);
    if(!match)return; // Late, duplicate or unsolicited message.
    const [kind,pending]=match;
    clearTimeout(pending.timer);
    s.pending.delete(kind);
    if(msg.apiName!==protocol.apiName||msg.apiVersion!==protocol.apiVersion)return close(s,invalid);
    if(msg.messageType==='APIError'){
      token=null;
      return close(s,s.state==='authorizing'?rejected:invalid);
    }
    const {data}=msg;
    if(msg.messageType!==kind+'Response'||!record(data))return close(s,invalid);
    switch(kind){
      case 'AuthenticationToken':
        if(typeof data.authenticationToken!=='string'||!/^[!-~]{1,64}$/.test(data.authenticationToken))
          return close(s,invalid);
        return authenticate(s,data.authenticationToken);
      case 'Authentication':
        if(data.authenticated!==true){
          token=null;
          return close(s,rejected);
        }
        token=s.candidate;
        s.candidate=null;
        status(s,'looking',looking);
        if(s!==current)return;
        s.faceTimer=setInterval(()=>request(s,'FaceFound'),140);
        return request(s,'FaceFound');
      case 'FaceFound':
        return face(s,data.found);
      case 'InputParameterList':{
        // A late reply cannot restart a blink or turn after a stall.
        if(!s.found||now()-pending.sent>vtsFrameLimit)return;
        const frame=parameters(data);
        if(!frame)return close(s,invalid);
        status(s,'live','VTube Studio의 얼굴 움직임을 반영하고 있어요.');
        if(s===current)onFrame(frame);
      }
    }
  }
  function start(){
    if(current)return;
    const s=current={pending:new Map(),found:false};
    status(s,'connecting','이 컴퓨터의 VTube Studio에 연결하고 있어요.');
    if(s!==current)return;
    try{
      const ws=s.socket=new WebSocket(endpoint);
      s.openTimer=setTimeout(()=>close(s,unavailable),6000);
      ws.onopen=()=>{
        if(s!==current||s.state!=='connecting')return;
        clearTimeout(s.openTimer);
        status(s,'authorizing',token?'VTube Studio 승인을 확인하고 있어요.':
          'VTube Studio에서 Lunaria Studio의 연결을 허용하세요.');
        if(s!==current)return;
        if(token)authenticate(s,token);
        else request(s,'AuthenticationToken',plugin,60000);
      };
      ws.onmessage=event=>receive(s,event.data);
      ws.onerror=ws.onclose=()=>close(s,unavailable);
    }catch{close(s,unavailable);}
  }
  return {start,stop:()=>close(current,'VTube Studio 연결을 종료했어요.'),get active(){return !!current;}};
}
