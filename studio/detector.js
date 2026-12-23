import {measureHand} from './hands.js';
let faceModel, handModel;
import {HandTracker} from './hand-tracker.js';
let tracker = new HandTracker();
let previousHands = [], lastHands = -100, reference, lastFace=-Infinity, pair=[];

export async function prepare() {
  const {FaceLandmarker,HandLandmarker,FilesetResolver} = await import('../runtime/vision_bundle.mjs');
  const root = new URL('../runtime/',import.meta.url);
  const files = await FilesetResolver.forVisionTasks(new URL('wasm',root).href);
  faceModel = await FaceLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetPath:new URL('face_landmarker.task',root).href,delegate:'CPU'},
    runningMode:'VIDEO', numFaces:1, outputFaceBlendshapes:true,
    outputFacialTransformationMatrixes:true, minTrackingConfidence:.5
  });
  handModel = await HandLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetPath:new URL('hand_landmarker.task',root).href,delegate:'CPU'},
    runningMode:'VIDEO', numHands:2,minHandDetectionConfidence:.55,
    minHandPresenceConfidence:.55,minTrackingConfidence:.55
  });
}

export function infer(frame, timestamp) {
  const result = faceModel.detectForVideo(frame,timestamp);
  const aspect = (frame.videoWidth||frame.width)/(frame.videoHeight||frame.height);
  const points = result.faceLandmarks[0];
  if (points) {
    const width = Math.max(.1,Math.hypot((points[454].x-points[234].x),(points[454].y-points[234].y)/aspect));
    reference = {x:(points[33].x+points[263].x)/2,y:(points[33].y+points[263].y)/2,
      width:reference && timestamp-lastFace<500 ? reference.width*.84+width*.16:width};
    lastFace=timestamp;
  }
  if (timestamp>lastHands) {
    const hands = handModel.detectForVideo(frame,timestamp);
    previousHands = hands.landmarks.map((landmarks,i)=>{
      const label=hands.handedness[i]?.[0];
      // Raw input is not mirrored. Reverse MediaPipe's selfie labels.
      return {landmarks,side:label?.categoryName==='Left'?1:-1,confidence:label?.score??.5};
    });
    if (reference) pair=tracker.match(previousHands.map(({landmarks,...identity})=>({
      ...measureHand(landmarks,reference,aspect), ...identity
    })),timestamp);
    lastHands = timestamp;
  }
  if (!points) return timestamp-lastFace<850 && pair.some(Boolean) ? {occluded:true,hands:pair}:null;
  const m = result.facialTransformationMatrixes[0].data;
  const b = Object.fromEntries(result.faceBlendshapes[0].categories.map(item=>[item.categoryName,item.score]));
  // MediaPipe uses camera coordinates. Mirror horizontally for the performer's view.
  const eyesX = (points[33].x + points[263].x) / 2;
  const eyesY = (points[33].y + points[263].y) / 2;
  return {
    hands:pair,
    yaw:-Math.atan2(m[8],m[10]), pitch:-Math.atan2(m[9],Math.hypot(m[8],m[10])),
    roll:Math.atan2(m[1],m[0]), x:.5-eyesX, y:eyesY-.42,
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

export function release() {
  faceModel?.close();
  handModel?.close();
  previousHands = [];
  lastHands = -100;
  faceModel = handModel = reference = null;
  lastFace=-Infinity;
  pair=[];
  tracker=new HandTracker();
}
