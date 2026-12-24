import {clamp,rest} from './physics.js';
import {createVts} from './vts.js';

// VTS returns calibrated angles in degrees and openness in [0,1].
// Map only face channels. Local arms, joints and shoulder tracking stay intact.
export function vtsPose(frame){
  const read=(key,otherwise=0)=>Number.isFinite(frame[key])?frame[key]:otherwise;
  const gaze=axis=>{
    const left='EyeLeft'+axis,right='EyeRight'+axis;
    return clamp((read(left,read(right))+read(right,read(left)))/2,-1,1);
  };
  const signed=(key,fallback=.5)=>clamp(read(key,fallback)*2-1,-1,1);
  const smile=signed('MouthSmile'),brows=read('Brows',.5);
  return {...rest,
    yaw:clamp(read('FaceAngleX')/30,-1,1),
    pitch:clamp(-read('FaceAngleY')/30,-1,1),
    roll:clamp(read('FaceAngleZ')/30,-1,1),
    x:clamp(read('FacePositionX')/10,-.55,.55),y:clamp(-read('FacePositionY')/10,-.55,.55),
    gazeX:gaze('X'),gazeY:-gaze('Y'),
    closedL:1-clamp(read('EyeOpenLeft',1)),closedR:1-clamp(read('EyeOpenRight',1)),
    jaw:clamp(read('MouthOpen')),smile:clamp(smile),frown:clamp(-smile),
    browL:signed('BrowLeftY',brows),browR:signed('BrowRightY',brows)
  };
}

export function setupVtsFace($,host,changed){
  const panel=$('vtsPanel'),toggle=$('vtsToggle'),status=$('vtsStatus');
  let pose=null,lastFace=-Infinity,state='off',lastMessage='';
  const client=createVts({
    WebSocket:host.WebSocket,
    onStatus(next,message){
      state=next;
      if(next==='off'){pose=null;lastFace=-Infinity;}
      status.textContent=lastMessage=message;
      toggle.textContent=client.active?'VTube Studio 연결 해제':'VTube Studio 연결';
      changed();
    },
    onFrame(data){
      if(!data){pose=null;return;}
      if(!pose)status.textContent=lastMessage;
      pose=vtsPose(data);
      lastFace=host.performance.now();
    }
  });
  toggle.onclick=()=>{
    if(client.active)client.stop();
    else if(!panel.hidden)client.start();
  };
  return {
    select(id){
      panel.hidden=id!=='maltese'||typeof host.WebSocket!=='function';
      if(panel.hidden)client.stop();
    },
    read(now){
      if(pose&&now-lastFace>250){
        pose=null;
        status.textContent='추적값을 기다리고 있어요. 연결된 웹캠이 있으면 그 움직임을 사용해요.';
      }
      return pose;
    },
    stop:client.stop,
    get active(){return client.active;},
    get connected(){return state==='looking'||state==='live';},
    get lastFace(){return lastFace;}
  };
}
