// MediaPipe normalizes x and z in image widths and y in image heights.
// All calculations stay in the unmirrored detector frame.
const valid=p=>Number.isFinite(p?.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&
  p.y>=0&&p.y<=1&&Number.isFinite(p.z??0)&&(p.presence??1)>=.4;
const clamp=x=>Math.min(1,Math.max(0,x));
const lipPairs=[[82,87],[13,14],[312,317]];
const cheekPairs=[[234,454],[93,323],[127,356],[132,361]];

function median(values){
  values.sort((a,b)=>a-b);
  const i=values.length>>1;
  return values.length%2?values[i]:(values[i-1]+values[i])/2;
}

// Use several bilateral axes when a matrix drops out or briefly flips.
// In a sparse mesh keep the original cheek axis as the sole fallback.
export function faceAxes(points,aspect){
  const yaw=[],roll=[],widths=[];
  for(const [i,j] of cheekPairs){
    const a=points[i],b=points[j];
    if(!valid(a)||!valid(b))continue;
    const dx=b.x-a.x,dy=(b.y-a.y)/aspect,dz=b.z-a.z;
    const span=Math.hypot(dx,dy),width=Math.hypot(span,dz);
    if(!Number.isFinite(dz)||span<=.032||dx<=.012||width<=.055)continue;
    yaw.push(-Math.atan2(dz,span));
    roll.push(-Math.atan2(dy,dx));
    widths.push(width);
  }
  if(!yaw.length)return null;
  if(yaw.length<3)return {yaw:yaw[0],roll:roll[0],width:widths[0],multiple:false};
  return {yaw:median(yaw),roll:median(roll),width:median(widths),multiple:true};
}

// Cross-check the jaw blendshape against the visible opening. Lip gap is
// measured perpendicular to the mouth line, so roll and horizontal lip
// sliding cannot turn a closed smile into a vowel. A bad pair may be
// discarded, but a single remaining pair never overrides the model.
export function mouthShape(points,aspect,faceWidth,scores){
  const a=points[61],b=points[291];
  if(!valid(a)||!valid(b)||!(faceWidth>.055))return null;
  const x=b.x-a.x,y=(b.y-a.y)/aspect;
  const span=Math.hypot(x,y);
  const width=Math.hypot(span,(b.z??0)-(a.z??0))/faceWidth;
  if(width<.16||width>.62||span<width*faceWidth*.48)return null;
  const gaps=[];
  for(const [top,bottom] of lipPairs){
    const u=points[top],v=points[bottom];
    if(!valid(u)||!valid(v))continue;
    const along=((u.x+v.x-2*a.x)*x+(u.y+v.y-2*a.y)*y/aspect)/(2*span**2);
    if(along<.12||along>.88)continue;
    const gap=(x*(v.y-u.y)/aspect-y*(v.x-u.x))/(span*faceWidth);
    if(gap>=-.016&&gap<=.34)gaps.push(Math.max(0,gap));
  }
  if(gaps.length<2||gaps.length===2&&Math.abs(gaps[0]-gaps[1])>.04)return null;
  const gap=median(gaps);
  const measured=clamp((gap-.009)*2.65);
  // These are detector units. Guided jaw gain and the avatar's opening
  // limit remain downstream. Never amplify one noisy score at closed lips.
  const model=Number.isFinite(scores.jawOpen)?clamp(scores.jawOpen):measured;
  const trust=clamp(gap/.026)*(1-.74*clamp((Math.abs(model-measured)-.06)/.22));
  const jaw=measured+(model-measured)*trust;
  // A tall opening alone is not evidence of pursing. Require narrow
  // corners as well. Retain the model for a closed-lip pucker.
  const oval=clamp((.315-width)/.094)*clamp((gap/width-.18)/.28);
  const round=Math.max(scores.mouthFunnel??0,scores.mouthPucker??0,oval*.74);
  return {jaw,round:clamp(round)};
}
