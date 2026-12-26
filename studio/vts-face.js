import {clamp,ease,lerp,rest} from './physics.js';
import {createVts,vtsFrameLimit} from './vts.js';

// VTS returns calibrated angles in degrees and openness in [0,1].
// Keep the patch sparse. A missing sample and an explicit zero are distinct.
export function vtsPose(frame={}){
  const pose={};
  const has=key=>Number.isFinite(frame[key]);
  if(has('FaceAngleX'))pose.yaw=clamp(frame.FaceAngleX/30,-1,1);
  if(has('FaceAngleY'))pose.pitch=clamp(-frame.FaceAngleY/30,-1,1);
  if(has('FaceAngleZ'))pose.roll=clamp(frame.FaceAngleZ/30,-1,1);
  if(has('FacePositionX'))pose.x=clamp(frame.FacePositionX/10,-.55,.55);
  if(has('FacePositionY'))pose.y=clamp(-frame.FacePositionY/10,-.55,.55);
  for(const axis of ['X','Y']){
    const left='EyeLeft'+axis,right='EyeRight'+axis;
    if(!has(left)&&!has(right))continue;
    const gaze=has(left)&&has(right)?(frame[left]+frame[right])/2:frame[has(left)?left:right];
    pose['gaze'+axis]=clamp(axis==='Y'?-gaze:gaze,-1,1);
  }
  for(const side of ['Left','Right']){
    const eye='EyeOpen'+side,brow='Brow'+side+'Y';
    if(has(eye))pose['closed'+side[0]]=1-clamp(frame[eye]);
    if(has(brow)||has('Brows'))pose['brow'+side[0]]=clamp((has(brow)?frame[brow]:frame.Brows)*2-1,-1,1);
  }
  if(has('MouthOpen'))pose.jaw=clamp(frame.MouthOpen);
  if(has('CheekPuff'))pose.puff=clamp(frame.CheekPuff);
  if(has('MouthSmile')){
    const smile=frame.MouthSmile*2-1;
    pose.smile=clamp(smile);
    pose.frown=clamp(-smile);
  }
  return pose;
}

// Keep the webcam's own continuity filter running in the background. Blend
// only the head axes that change owner, never a blink, syllable or hand.
const head=['yaw','pitch','roll','x','y'];
const handoff=vtsFrameLimit/2;
class HeadTransfer {
  axes=new Map();
  merge(now,local,localStamp,external,lastFace){
    if(!external&&!this.axes.size)return local;
    const live={...rest,...local,...external};
    for(const key of head){
      // A sparse frame can drop one axis while still tracking the eyes.
      // Ease that axis back just as we do when the entire stream stalls.
      const remote=external?.[key]!==undefined&&now-lastFace<=handoff;
      if(!remote)live[key]=local?.[key]??rest[key];
      let axis=this.axes.get(key);
      if(!remote&&!axis)continue;
      if(!axis||axis.remote!==remote){
        const known=Number.isFinite(localStamp)&&now-localStamp<180;
        const from=axis?.value??(known?local?.[key]:undefined);
        // Start fading before expiry so a stall never causes a snap at
        // the cutoff. With no webcam, ease the last angle back to rest.
        const release=!remote&&!local;
        const start=remote?now:Math.min(now,lastFace+handoff);
        const duration=from==null?0:release?440:handoff;
        axis={remote,from:from??live[key],start,duration};
        this.axes.set(key,axis);
      }
      const amount=axis.duration?ease((now-axis.start)/axis.duration):1;
      axis.value=live[key]=amount===1?live[key]:lerp(axis.from,live[key],amount);
      if(!remote&&amount===1&&local)this.axes.delete(key);
    }
    return live;
  }
}

export function setupVtsFace($,host,changed){
  const panel=$('vtsPanel'),toggle=$('vtsToggle'),status=$('vtsStatus');
  const headTransfer=new HeadTransfer();
  const contacts=new Map();
  let stopping=false,selected;
  let pose=null,lastFace=-Infinity,state='off',lastMessage='';
  function stale(){
    pose=null;
    contacts.clear();
    const waiting='추적값을 기다리고 있어요. 연결된 웹캠이 있으면 그 움직임을 사용해요.';
    if(status.textContent!==waiting)status.textContent=waiting;
  }
  function read(now){
    if(pose&&now-lastFace>vtsFrameLimit)stale();
    return pose;
  }
  const client=createVts({
    WebSocket:host.WebSocket,
    now:()=>host.performance.now(),
    onStatus(next,message){
      const interrupted=next==='off'&&!stopping&&(state==='live'||state==='looking');
      state=next;
      // A socket failure can arrive while the camera is looking in the
      // opposite direction. Keep only the head state until the handoff ends.
      if(next==='off'){pose=null;contacts.clear();}
      status.textContent=lastMessage=message;
      toggle.textContent=client.active?'VTube Studio 연결 해제':'VTube Studio 연결';
      changed(interrupted);
    },
    onFrame(data){
      if(!data){pose=null;contacts.clear();return;}
      const patch=vtsPose(data);
      if(!Object.keys(patch).length)return stale();
      if(!pose)status.textContent=lastMessage;
      lastFace=host.performance.now();
      for(const key of ['closedL','closedR']){
        if(patch[key]>.91&&!(pose?.[key]>.91))contacts.set(key,lastFace);
      }
      pose=patch;
    }
  });
  function stop(){
    // A deliberate stop or avatar change must not carry motion into a
    // different avatar. Discard any in-progress network handoff as well.
    headTransfer.axes.clear();
    lastFace=-Infinity;
    contacts.clear();
    stopping=true;
    try{client.stop();}finally{stopping=false;}
  }
  toggle.onclick=()=>{
    if(client.active)stop();
    else if(!panel.hidden)client.start();
  };
  return {
    select(id){
      panel.hidden=(id!=='maltese'&&id!=='pingttuk')||typeof host.WebSocket!=='function';
      if(panel.hidden||(selected&&selected!==id))stop();
      selected=id;
    },
    read,
    sample(now,local,localStamp){
      let external=read(now);
      // The VTS socket and the display use independent clocks. A full
      // closure can arrive and reopen between two paints at a low FPS.
      for(const [key,stamp] of contacts){
        if(external&&now-stamp<=94&&!(external[key]>.91))external={...external,[key]:1};
      }
      contacts.clear();
      return {external,live:headTransfer.merge(now,local,localStamp,external,lastFace)};
    },
    stop,
    get handingOff(){return state==='off'&&headTransfer.axes.size>0;},
    get active(){return client.active;},
    get connected(){return state==='looking'||state==='live';},
    get lastFace(){return lastFace;}
  };
}
