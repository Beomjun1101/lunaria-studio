// Live2D's suggested IDs and sign conventions:
// https://docs.live2d.com/en/cubism-editor-manual/standard-parameter-list/
const indexByIDs=new WeakMap();
const fingers=['Thumb','Index','Middle','Ring','Pinky'];
const clamp=(value,min,max)=>Math.max(min,Math.min(value,max));
const finite=(value,fallback=0)=>Number.isFinite(value)?value:fallback;
const angleOf=strand=>finite(strand?.angle?.());

// Write Core's parameter buffer before the renderer calls model.update().
// Never reset the rest of the buffer: an artist may have keyed expressions,
// clothing switches or custom controls unrelated to camera tracking.
export function driveParameters(model,rig,lunaria=false){
  const {ids,values,minimumValues:min,maximumValues:max,defaultValues:defaults}=model.parameters;
  let indices=indexByIDs.get(ids);
  if(!indices){
    indices=new Map(ids.map((id,i)=>[id,i]));
    indexByIDs.set(ids,indices);
  }
  let written=0;
  // Signed channels pivot at the artist's default, including asymmetric
  // ranges. Binary intensities may instead use the full authored interval.
  function put(id,input,mode='signed',weight=1){
    const i=indices.get(id);
    if(i===undefined)return;
    const lo=min[i],hi=max[i];
    if(!Number.isFinite(lo)||!Number.isFinite(hi)||hi<lo)return;
    const neutral=clamp(finite(defaults?.[i]),lo,hi);
    let target=neutral;
    if(Number.isFinite(input)){
      if(mode==='raw')target=input;
      else if(mode==='unit')target=lo+(hi-lo)*clamp(input,0,1);
      else target=neutral+(input<0?neutral-lo:hi-neutral)*clamp(input,-1,1);
    }
    values[i]=clamp(neutral+(target-neutral)*clamp(weight,0,1),lo,hi);
    written++;
  }

  // The rig already mirrors the webcam. Its positive Y points down while
  // Cubism's gaze, head pitch and body elevation point up.
  const p=rig.pose??{};
  const smile=finite(p.smile),frown=finite(p.frown),round=finite(p.round);
  const yaw=finite(rig.yaw,finite(p.yaw));
  const roll=Number.isFinite(rig.roll)?rig.roll/.265:finite(p.roll);
  put('ParamAngleX',yaw);
  put('ParamAngleY',-finite(rig.nod,finite(p.pitch)));
  put('ParamAngleZ',roll);
  put('ParamBaseX',p.x);
  put('ParamBaseY',-p.y);
  put('ParamBodyAngleX',finite(rig.chestYaw,yaw)+finite(rig.shoulderShift)/100);
  put('ParamBodyAngleY',-finite(p.y)-finite(rig.shoulderLift)/72);
  put('ParamBodyAngleZ',finite(rig.chestLean,roll*.265)/.265+finite(rig.shoulderTilt)/.205);
  put('ParamShoulderY',-finite(rig.shoulderLift)/36);
  put('ParamEyeBallX',p.gazeX);
  put('ParamEyeBallY',-p.gazeY);
  put('ParamMouthOpenY',clamp(finite(p.jaw),0,1),'raw');
  put('ParamMouthForm',smile-frown-.45*round);
  put('ParamMouthRound',round,'unit');
  put('ParamCheekPuff',finite(p.puff),'unit');
  put('ParamBreath',.5+finite(rig.breath)/14.6,'unit',clamp((rig.settings?.breath??60)/60,0,1));
  const sway=(rig.settings?.sway??60)/60;
  put('ParamHairExtension',angleOf(rig.profile?.id==='pingttuk'?rig.braid:rig.extension)*sway*2);
  put('ParamBell',angleOf(rig.pendant)*(rig.settings?.jewels??72)/24);
  put('ParamHairFront',finite(rig.fringeMove)/26);
  put('ParamHairSide',(angleOf(rig.hair?.[0])+angleOf(rig.hair?.[1]))*sway*(rig.settings?.front??80)/80);
  put('ParamHairBack',(angleOf(rig.back?.[0])+angleOf(rig.back?.[1]))*sway*(rig.settings?.rear??70)/70);
  const [a,b]=rig.bodice??[];
  put('ParamBustX',(finite(a?.dx)+finite(b?.dx))/38);
  put('ParamBustY',-(finite(a?.dy)+finite(b?.dy))/28);

  for(let i=0;i<2;i++){
    const side=i?'R':'L';
    put('ParamEar'+side,finite(rig.ears?.[i])*(rig.settings?.earrings??75)/30);
    const brow=finite(p['brow'+side]);
    // Normal eye aperture remains 1 even if a model supports extra-wide eyes.
    const open=1-clamp(finite(p['closed'+side]),0,1);
    put('ParamEye'+side+'Open',open*(lunaria?1:1+.3*finite(p.wide)),'raw');
    put('ParamEye'+side+'Smile',smile,'unit');
    put('ParamBrow'+side+'Y',brow);
    put('ParamBrow'+side+'X',-frown);
    put('ParamBrow'+side+'Angle',.35*brow-frown);
    put('ParamBrow'+side+'Form',smile-frown);

    const arm=rig.arms?.[i];
    if(!arm)continue;
    const weight=clamp(finite(arm.raise,1),0,1);
    const upper=finite(arm.upperAngle),bend=finite(arm.bend);
    const sign=i?1:-1;
    if(lunaria && (rig.profile?.id==='maltese'||rig.profile?.id==='pingttuk') && rig.origin && arm.wrist){
      // These shared keyforms were posed in face-width units relative to the
      // eyes. The dress rig below uses a shoulder-space authoring grid.
      const {handUnit,wristOrigin}=rig.profile;
      const x=sign*(arm.wrist.x-rig.origin.x)/handUnit;
      const y=(arm.wrist.y-rig.origin.y+wristOrigin)/handUnit;
      put('ParamArm'+side+'A',(x-1.02)/.55,'raw',weight);
      put('ParamArm'+side+'B',(3.05-y)/2.48,'raw',weight);
      continue;
    }
    if(lunaria && arm.wrist && arm.shoulder){
      // This rig's two arm axes are shoulder-relative reach and height.
      // Invert the authoring coordinates, including the resting elbow.
      const reach=(sign*(arm.wrist.x-arm.shoulder.x)+73)/335;
      const height=(1085-arm.wrist.y)/880;
      const keyed=-2.15*Math.max(0,1-height/.45)+Math.min(1,height/.5)*reach*.7;
      const turn=sign*(finite(arm.forearm)+bend)-keyed;
      put('ParamArm'+side+'A',reach,'raw');
      put('ParamArm'+side+'B',height,'raw');
      put('ParamWrist'+side,Math.atan2(Math.sin(turn),Math.cos(turn))/.92,'signed',weight);
      continue;
    }
    const spread=Math.sin(upper)*.75+(1-Math.cos(upper))*.45;
    const forearm=finite(arm.forearm);
    const elbow=Math.acos(clamp(-Math.cos(upper+sign*forearm),-1,1))/Math.PI;
    const openness=(arm.fingers??[]).reduce((sum,x)=>sum+finite(x),0)/5;
    put('ParamArm'+side+'A',spread,'signed',weight);
    put('ParamArm'+side+'B',sign*Math.sin(forearm),'signed',weight);
    put('ParamHand'+side,openness*2-1,'signed',weight);
    // Optional artist-defined channels. These have no universal naming or
    // range conventions. A missing ID is skipped, never created in Core.
    put('ParamArm'+side,spread,'signed',weight);
    put('ParamElbow'+side,elbow,'unit',weight);
    put('ParamWrist'+side,sign*bend/1.7,'signed',weight);
    put('ParamHand'+side+'Open',openness,'unit',weight);
    if(arm.wrist&&arm.shoulder){
      put('ParamHand'+side+'X',(arm.wrist.x-arm.shoulder.x)/908,'signed',weight);
      put('ParamHand'+side+'Y',(arm.shoulder.y-arm.wrist.y)/908,'signed',weight);
    }
    for(let j=0;j<fingers.length;j++){
      const extension=arm.fingers?.[j];
      put('ParamFinger'+side+(j+1),extension,'unit',weight);
      put('Param'+fingers[j]+side,extension,'unit',weight);
      put('ParamHand'+side+fingers[j],extension,'unit',weight);
    }
  }
  return written;
}
