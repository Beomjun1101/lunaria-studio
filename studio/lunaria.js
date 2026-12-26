import {avatarFor} from './avatars.js';
import {driveParameters} from './cubism-params.js';

const coreURL='https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js';
const integrity='sha384-MeKqhuhBpq1ZqqshjOzqDOQJ/00BuDVdnNeYgPKul9hmgROzmT17WkmUeFJ9Jlrb';
let loading;

function readyCore(){
  const core=globalThis.Live2DCubismCore;
  try{
    // The script can finish loading while the WASM exports are still absent.
    const version=core?.Version?.csmGetVersion?.();
    if(Number.isFinite(version)&&version!==0)return core;
  }catch{ /* The runtime is still initializing. */ }
}

function initializeCore(){
  return new Promise((resolve,reject)=>{
    let script,poll;
    const timeout=setTimeout(()=>finish(),12000);
    function finish(core){
      clearTimeout(timeout);
      clearTimeout(poll);
      if(script)script.onload=script.onerror=null;
      if(core)return resolve(core);
      script?.remove?.();
      reject(Error('Live2D Cubism Core를 불러오지 못했습니다.'));
    }
    function check(){
      const core=readyCore();
      if(core)finish(core);
      else poll=setTimeout(check,25);
    }
    if(globalThis.Live2DCubismCore)return check();
    try{
      script=document.createElement('script');
      script.async=true;
      script.integrity=integrity;
      script.crossOrigin='anonymous';
      script.referrerPolicy='no-referrer';
      script.onload=check;
      script.onerror=()=>finish();
      script.src=coreURL;
      document.head.appendChild(script);
    }catch{finish();}
  });
}

export async function loadCore(){
  const core=readyCore();
  if(core)return core;
  loading??=initializeCore().finally(()=>{loading=null;});
  return loading;
}

export async function loadLunaria(id='lunaria',prefix=''){
  const profile=avatarFor(id);
  // The protected path is relative to either the studio or its live output.
  // A rejected session must never turn into a redirect to an HTML login page.
  const response=await fetch(prefix+profile.moc,{
    mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store',
    referrerPolicy:'no-referrer'
  });
  if(!response.ok || response.redirected)throw Error('루나리아 모델에 접근할 수 없습니다.');
  const bytes=await response.arrayBuffer();
  const invalid=()=>Error('루나리아 모델 파일이 손상되었거나 호환되지 않습니다.');
  if(bytes.byteLength<4 || bytes.byteLength>32*1024*1024 ||
    new DataView(bytes).getUint32(0)!==0x4d4f4333)throw invalid();
  const core=await loadCore();
  const proto=core.Moc.prototype;
  if(proto?.hasMocConsistency && !proto.hasMocConsistency(bytes))throw invalid();
  const moc=core.Moc.fromArrayBuffer(bytes);
  if(!moc)throw invalid();
  let model,disposed=false;
  function dispose(){
    if(disposed)return;
    disposed=true;
    try{model?.release();}finally{moc._release();}
  }
  try{
    model=core.Model.fromMoc(moc);
    if(!model)throw invalid();
    model.update();
    const indices=new Map(model.drawables.ids.map((id,i)=>[id,i]));
    function mesh(id){
      if(disposed)return;
      const i=indices.get(id);
      if(i!==undefined)return model.drawables.vertexPositions[i];
    }
    function update(rig){
      if(disposed)return;
      driveParameters(model,rig,true);
      model.update();
    }
    return {model,update,mesh,dispose,profile};

  }catch(error){
    dispose();
    throw error;
  }
}

// Each Head ArtMesh spans 1378 × 1142 illustration pixels. Interpolate
// that model's grid for the skin, eyes and mouth. The software
// renderer may request points between grid vertices during subdivision.
export function bindLunaria(core){
  const {drawables}=core.model;
  const [cols,rows]=core.profile?.grid??[44,40],stride=(cols+1)*2;
  const indices=['EyeLOpen','EyeLHalf','EyeROpen','EyeRHalf','MouthOpen','MouthHalf']
    .map(id=>drawables.ids.indexOf(id));
  if(indices.some(i=>i<0)||core.mesh('Head')?.length!==stride*(rows+1))
    throw Error('루나리아 얼굴 메시를 찾을 수 없습니다.');
  const [lo,lh,ro,rh,mo,mh]=indices;
  return rig=>{
    core.update(rig);
    const p=core.mesh('Head'),alpha=drawables.opacities;
    const pose={...rig.pose,closedL:1-alpha[lo]-.5*alpha[lh],
      closedR:1-alpha[ro]-.5*alpha[rh],jaw:alpha[mo]+.5*alpha[mh]};
    // The keyforms already include a settled neck rotation. Apply only
    // the live displacement (body shift, breathing and delayed neck).
    const dx=rig.origin.x-552-33*rig.yaw-125*rig.roll;
    const dy=rig.origin.y-466-16*rig.nod;
    function head(u,v,hair=true,includeJaw=true){
      const sx=u*cols/1378,sy=v*rows/1142;
      const x=Math.min(cols-1,Math.floor(sx)),y=Math.min(rows-1,Math.floor(sy));
      const a=sx-x,b=sy-y,i=stride*y+2*x;
      function sample(j){
        return (1-b)*((1-a)*p[j]+a*p[j+2])+b*((1-a)*p[j+stride]+a*p[j+stride+2]);
      }
      const jawT=Math.max(0,Math.min(1,(v-874)/195));
      const jaw=includeJaw?10*pose.jaw*jawT*jawT*(3-2*jawT):0;
      const shape=core.profile?.id==='maltese'?rig.malteseShape(u,v):
        core.profile?.id==='pingttuk'?rig.pingShape(u,v):null;
      const turn=shape?.x??0,lift=jaw+(shape?.y??0);
      // The square 1576 px model leaves space above the crown and
      // beside both elbows. Convert into the studio's portrait space.
      return {x:543+1576*sample(i)+dx+rig.cos*turn-rig.sin*lift+(hair?rig.bangs(u,v):0),
        y:660-1576*sample(i+1)+dy+rig.sin*turn+rig.cos*lift};
    }
    return {pose,head};
  };
}
