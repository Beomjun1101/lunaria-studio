import {measureHand} from './hands.js';
import {HandTracker} from './hand-tracker.js';

const validXY=p=>Number.isFinite(p?.x) && Number.isFinite(p?.y);

// Estimate the face scale from the cheek span in 3D, so turning to profile
// doesn't suddenly magnify hand travel. Depth uses the same units as x.
export function faceReference(points,aspect,previous,dt) {
  if (!points || !Number.isFinite(aspect) || aspect<=0) return null;
  const a=points[454], b=points[234];
  const eyes=[points[33],points[133],points[362],points[263]];
  if (!validXY(a) || !validXY(b) || !eyes.every(validXY)) return null;
  const width=Math.max(.1,Math.hypot(a.x-b.x,(a.y-b.y)/aspect,(a.z-b.z)||0));
  if (!Number.isFinite(width)) return null;
  const blend=previous && dt<500 ? 1-Math.exp(-Math.max(0,dt)/170) : 1;
  return {
    x:eyes.reduce((sum,p)=>sum+p.x,0)/eyes.length,
    y:eyes.reduce((sum,p)=>sum+p.y,0)/eyes.length,
    width:previous ? previous.width+(width-previous.width)*blend : width
  };
}

export async function prepare() {
  const {FaceLandmarker,HandLandmarker,FilesetResolver} = await import('../runtime/vision_bundle.mjs');
  const root = new URL('../runtime/',import.meta.url);
  const files = await FilesetResolver.forVisionTasks(new URL('wasm',root).href);
  const faceModel = await FaceLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetPath:new URL('face_landmarker.task',root).href,delegate:'CPU'},
    runningMode:'VIDEO', numFaces:1, outputFaceBlendshapes:true,
    outputFacialTransformationMatrixes:true, minTrackingConfidence:.5
  });
  try {
    const handModel = await HandLandmarker.createFromOptions(files,{
      baseOptions:{modelAssetPath:new URL('hand_landmarker.task',root).href,delegate:'CPU'},
      runningMode:'VIDEO', numHands:2,minHandDetectionConfidence:.55,
      minHandPresenceConfidence:.55,minTrackingConfidence:.55
    });
    return new Detector(faceModel,handModel);
  } catch (error) {
    faceModel.close();
    throw error;
  }
}

// Each connection owns its models and history, even if two model loads finish
// out of order after an immediate stop and restart.
export class Detector {
  tracker = new HandTracker();
  lastFace = -Infinity;
  constructor(faceModel,handModel) {
    this.faceModel=faceModel;
    this.handModel=handModel;
  }

  infer(frame,timestamp) {
    const aspect=(frame.videoWidth||frame.width)/(frame.videoHeight||frame.height);
    if (!Number.isFinite(aspect) || aspect<=0) return null;
    const result=this.faceModel.detectForVideo(frame,timestamp);
    const reference=faceReference(result?.faceLandmarks?.[0],aspect,this.reference,timestamp-this.lastFace);
    if (reference) {
      this.reference=reference;
      this.lastFace=timestamp;
    }
    if (!this.reference || timestamp-this.lastFace>=850) return null;
    const hands=this.handModel.detectForVideo(frame,timestamp);
    const pair=this.tracker.match((hands?.landmarks??[]).map((points,i)=>{
      // Reject one incomplete hand without losing the other or feeding NaN
      // to the persistent finger and wrist springs.
      if (points?.length!==21) return null;
      for (const p of points) if (!validXY(p)) return null;
      const label=hands.handedness?.[i]?.[0];
      // Raw input is not mirrored. Reverse MediaPipe's selfie labels.
      const confidence=Number.isFinite(label?.score) ? label.score : .5;
      return {...measureHand(points,this.reference,aspect),
        side:label?.categoryName==='Left'?1:-1,confidence};
    }),timestamp);
    const m=result?.facialTransformationMatrixes?.[0]?.data;
    const categories=result?.faceBlendshapes?.[0]?.categories;
    if (!reference || !m || !categories?.length) return pair.some(Boolean) ? {occluded:true,hands:pair}:null;
    return measurePose(reference,pair,m,categories);
  }

  release() {
    this.faceModel.close();
    this.handModel.close();
  }
}

function measurePose(reference,pair,m,categories) {
  const b = Object.fromEntries(categories.map(item=>[item.categoryName,item.score]));
  // MediaPipe uses camera coordinates. Mirror horizontally for the performer's view.
  return {
    hands:pair,
    yaw:-Math.atan2(m[8],m[10]), pitch:-Math.atan2(m[9],Math.hypot(m[8],m[10])),
    roll:Math.atan2(m[1],m[0]), x:.5-reference.x, y:reference.y-.42,
    gazeX:b.eyeLookInLeft + b.eyeLookOutRight - b.eyeLookOutLeft - b.eyeLookInRight,
    gazeY:b.eyeLookDownLeft + b.eyeLookDownRight - b.eyeLookUpLeft - b.eyeLookUpRight,
    closedL:b.eyeBlinkLeft, closedR:b.eyeBlinkRight,
    smile:(b.mouthSmileLeft+b.mouthSmileRight)*.5,
    frown:(b.mouthFrownLeft+b.mouthFrownRight)*.5,
    jaw:b.jawOpen, round: Math.max(b.mouthFunnel,b.mouthPucker),
    browL:b.browInnerUp*.52+b.browOuterUpLeft-b.browDownLeft,
    browR:b.browInnerUp*.52+b.browOuterUpRight-b.browDownRight,
    wide:Math.max(b.eyeWideLeft,b.eyeWideRight)
  };
}
