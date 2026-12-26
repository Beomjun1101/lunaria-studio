import {clamp,ease,lerp} from './physics.js';
import {avatars} from './avatars.js';

const ratio=(value,range=.2)=>Number.isFinite(value)?clamp(value,1-range,1+range):1;

// One set of dimensions for all render targets. Only the drawing stage
// scales the rig, leaving tracking, joint lengths and spring state intact.
export function proportions(settings={}){
  const head=ratio(settings.headSize);
  const width=head*ratio(settings.faceWidth,.1),height=head*ratio(settings.faceHeight,.1);
  const bodyWidth=ratio(settings.bodyWidth),bodyHeight=ratio(settings.bodyHeight);
  const shoulders=ratio(settings.shoulderWidth);
  const eye=ratio(settings.eyeSize,.1),gap=ratio(settings.eyeGap,.1);
  const mouth=ratio(settings.mouthSize);
  if(width===1&&height===1&&bodyWidth===1&&bodyHeight===1&&shoulders===1&&eye===1&&gap===1&&mouth===1)
    return null;
  // Cancel the face aspect change on the painted irises. The vertical
  // counter-scale preserves the proportions of the mouth opening too.
  const unit=Math.sqrt(width*height);
  // On a narrow face take the width as the size reference. Use less
  // extra growth at the widest spacing, without a dead zone on the slider.
  const growth=eye>1?1-4.5*Math.max(0,gap-1):1;
  const eyeX=(1+(eye-1)*growth)*Math.min(1,unit/width);
  return {width,height,bodyWidth,bodyHeight,shoulders,gap,
    eyeX,eyeY:eyeX*width/height,mouthX:mouth*unit/width,mouthY:mouth*unit/height};
}

// Reserve room for a taller model only when the stage would crop its crown.
export function headroom(settings={}){
  const pink=settings.avatar===avatars.pingttuk.index;
  // The parting reaches the top of the pink sheet, just above the origin
  // of the portrait. Its shoulder pivot sits higher than the knit collar.
  const torso=pink?1440-avatars.pingttuk.shoulderY:650;
  return Math.max(0,(pink?28:0)+600*(ratio(settings.headSize)*ratio(settings.faceHeight,.1)-1)
    +torso*(ratio(settings.bodyHeight)-1));
}

// Move a painted feature and all its sublayers about the same anchor.
export function paintFeature(ctx,x,y,sx,sy,offset,paint){
  if(sx===1&&sy===1&&!offset)return paint();
  ctx.save();
  ctx.translate(x+offset,y);
  ctx.scale(sx,sy);
  ctx.translate(-x,-y);
  paint();
  ctx.restore();
}

export function fitRig(rig,shape=proportions(rig.settings)){
  if(!shape)return null;
  const {width,height,bodyWidth,bodyHeight,shoulders,gap}=shape;
  const {cos,sin,profile}=rig;
  // The jaw animates independently of the skull. Pivot the hair, ears
  // and face on the closed-jaw chin so the nape meets the neck.
  const chin=rig.crown(...profile.face.chin,false);
  const rise=(profile.shoulderY-1440)*(bodyHeight-1);
  const unchanged=p=>p;
  const head=width===1&&height===1&&!rise?unchanged:({x,y})=>{
    const dx=x-chin.x,dy=y-chin.y;
    const across=(cos*dx+sin*dy)*width;
    const down=(cos*dy-sin*dx)*height;
    return {x:chin.x+cos*across-sin*down,y:chin.y+sin*across+cos*down+rise};
  };
  // Long strands take the full head transform at their roots. The lower
  // ends keep their original length relative to the hem of the dress.
  const tail=head===unchanged?unchanged:p=>{
    const weight=ease((p.y-650)/790);
    const q=head(p);
    return {x:lerp(q.x,p.x,weight),y:lerp(q.y,p.y,weight)};
  };
  const mid=rig.frame(552,profile.shoulderY);
  const body=bodyWidth===1&&bodyHeight===1&&shoulders===1?unchanged:({x,y})=>{
    const t=ease((y-profile.shoulderY)/310);
    const span=lerp(shoulders,bodyWidth,t);
    const center=lerp(mid.x,552,t);
    // Preserve the width of the neck above the clavicles. At the waist
    // the length change reaches zero, keeping the broadcast anchor fixed.
    const weight=ease((y-550)/Math.min(200,profile.shoulderY-550));
    return {x:x+(x-center)*(span-1)*weight,
      y:y+(Math.max(profile.shoulderY,y)-1440)*(bodyHeight-1)};
  };
  // Rebuild the sleeve and hand bases at their adjusted joints. The hand
  // retains its shape and follows the head when touching the face.
  const wrist=p=>{
    const q=body(p),r=head(p);
    const touch=ease((780-p.y)/250)*ease((600-Math.abs(p.x-chin.x))/220);
    return {x:lerp(q.x,r.x,touch),y:lerp(q.y,r.y,touch)};
  };
  const arms=head===unchanged&&body===unchanged?rig.arms:rig.arms.map(arm=>Object.assign(Object.create(arm),{
    shoulder:body(arm.shoulder),elbow:body(arm.elbow),wrist:wrist(arm.wrist)
  }));
  function marker(project,u,v){
    const {eyes,face}=profile;
    if((v===eyes.y&&(u===eyes.left||u===eyes.right))||
       (u===face.browL[0]&&v===face.browL[1])||(u===face.browR[0]&&v===face.browR[1])){
      const side=u<(eyes.left+eyes.right)/2?-1:1;
      const pivot=side<0?eyes.left:eyes.right;
      u=pivot+(u-pivot)*shape.eyeX+side*(eyes.right-eyes.left)*.5*(gap-1);
      v=eyes.y+(v-eyes.y)*shape.eyeY;
    }
    return head(project(u,v,false));
  }
  return {head,body,tail,arms,marker};
}

const headLayers=new Set(['dogFace','fringe','fringeShadow','left','right','nape',
  'pinkFront','pinkBack','pinkSideL','pinkSideR','pinkBowL','pinkBowR','pinkFace','pinkShadow',
  'head','face','drop','chain','earL','earR']);
const longLayers=new Set(['hairBack','lockL','lockR','pinkBraid','pinkTieBow']);
const bodyLayers=new Set(['knit','collar','bow','bell','torso','midnight','rose','shadow',
  'pinkTop','pinkSkin','pinkCollar','pinkTie','pinkLining']);

export function fitLayers(draw,fit){
  if(!fit)return draw;
  return (key,cols,rows,project,alpha)=>{
    const map=headLayers.has(key)?fit.head:bodyLayers.has(key)?fit.body:longLayers.has(key)?fit.tail:null;
    draw(key,cols,rows,map?(u,v)=>map(project(u,v)):project,alpha);
  };
}
