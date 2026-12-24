import {clamp, ease, lerp, eyes} from './physics.js';
import {paintFeature} from './proportions.js';

// Skin tint follows the cheekbone. The broad peach wash has no hard
// boundary and fades before the rim of the face. Its centre is warmer.
export function cheek(ctx,x,y,w,h,angle,strength){
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(angle);
  ctx.scale(w,h);
  const tint=ctx.createRadialGradient(0,0,0,0,0,1);
  tint.addColorStop(0,'rgba(245,108,108,'+strength+')');
  tint.addColorStop(.32,'rgba(249,126,123,'+strength*.84+')');
  tint.addColorStop(.68,'rgba(255,156,132,'+strength*.34+')');
  tint.addColorStop(1,'rgba(255,167,145,0)');
  ctx.fillStyle=tint;
  ctx.fillRect(-1,-1,2,2);
  ctx.restore();
}

// Small lash roots follow the same cubic as the lid at every aperture.
export function cubic(t,a,b,c,d) {
  const u=1-t;
  return a*u*u*u + 3*b*t*u*u + 3*c*t*t*u + d*t*t*t;
}
// Positions are relative to the iris centre. Both lids share endpoints
// and approach the same curve on closure, including a laughing crescent.
function drawEye(ctx, iris, side, pose) {
  const blink=clamp(side<0?pose.closedL:pose.closedR);
  const open=(1-blink)*(1+pose.wide*.27-pose.smile*.065);
  const center=side<0?eyes.left:eyes.right;
  const brow=side<0?pose.browL:pose.browR;
  const joy=clamp(pose.joy||0);
  const crescent=joy*ease((.85-open)/.7);
  const arc=ease(open);
  const inner=16-18*open;
  const outer=10-9*open;
  const fold=40-67*crescent;
  const top=fold-87*open;
  const lower=fold+31*open;
  const opening=ease(open/.32);
  const smileLash=ease(joy/.55);

  ctx.save();
  ctx.translate(center,eyes.y);
  ctx.scale(side*1.04,1.06);
  ctx.save();
  ctx.translate(0,-78-brow*21+6*blink+6*crescent);
  ctx.rotate((brow>0?.22:-.2)*pose.frown+brow*.06);
  ctx.fillStyle='rgba(99,68,87,'+(.62+.27*crescent)+')';
  ctx.beginPath();
  ctx.moveTo(-90,9);
  ctx.bezierCurveTo(-58,-10-5*crescent,-25,-8-5*crescent,22,1);
  ctx.bezierCurveTo(-25,-2,-45,-6,-90,9);
  ctx.fill();
  ctx.restore();

  const wash=(x,y,w,h,color)=>{
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(w,h);
    const tint=ctx.createRadialGradient(0,0,0,0,0,1);
    tint.addColorStop(0,color);
    tint.addColorStop(1,'rgba(255,132,164,0)');
    ctx.fillStyle=tint;
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  };
  const warmth=clamp(pose.blush||0);
  cheek(ctx,31,87-7*joy-3*pose.smile,120+8*warmth,58+7*warmth,-.12,.096+.178*warmth);
  wash(20,top+5,108,45,'rgba(221,110,144,.24)');

  // Soft, almost level inner corner and a low, rounded outer corner.
  const lid=()=>{
    ctx.moveTo(-85,inner);
    ctx.bezierCurveTo(-57,top-5,37,top-1,84,outer);
  };
  const bottomX1=lerp(-57,-78,arc),bottomX2=lerp(37,79,arc);
  const lowerLid=()=>ctx.bezierCurveTo(bottomX2,lower-1,bottomX1,lower-5,-85,inner);
  ctx.globalAlpha=opening;
  if(opening>0){
    ctx.save();
    ctx.beginPath();
    lid();
    lowerLid();
    ctx.closePath();
    ctx.clip();
    const white=ctx.createLinearGradient(0,top+8,0,40);
    white.addColorStop(0,'#b9acc5');
    white.addColorStop(.44,'#eeeaf5');
    white.addColorStop(1,'#fffafc');
    ctx.fillStyle=white;
    ctx.fillRect(-95,-95,190,170);
    const size=1-.09*pose.wide;
    ctx.translate(pose.gazeX*side*23-1,pose.gazeY*11);
    ctx.scale(size*side,size);
    ctx.beginPath();
    ctx.ellipse(0,0,53,54,0,0,2*Math.PI);
    ctx.clip();
    ctx.drawImage(iris,-55,-56,111,113);
    const shade=ctx.createLinearGradient(0,-44,0,12);
    shade.addColorStop(0,'rgba(23,32,72,.5)');
    shade.addColorStop(.38,'rgba(31,55,100,.21)');
    shade.addColorStop(.52,'rgba(42,122,184,0)');
    shade.addColorStop(1,'rgba(174,213,255,.045)');
    ctx.fillStyle=shade;
    ctx.fillRect(-54,-54,108,108);
    const limbal=ctx.createLinearGradient(0,-33,0,37);
    limbal.addColorStop(0,'rgba(24,26,58,.85)');
    limbal.addColorStop(.55,'rgba(44,73,119,.48)');
    limbal.addColorStop(1,'rgba(129,89,123,0)');
    ctx.strokeStyle=limbal;
    ctx.lineWidth=5.6;
    ctx.beginPath();
    ctx.ellipse(0,0,50.4,51.5,0,0,2*Math.PI);
    ctx.stroke();
    ctx.fillStyle='rgba(255,255,255,.95)';
    ctx.beginPath();
    ctx.translate((pose.yaw*.9+pose.gazeX)*-3,pose.pitch*2);
    ctx.moveTo(-6,-33);
    ctx.quadraticCurveTo(0,-36,6,-33);
    ctx.lineTo(0,-26);
    ctx.fill();
    ctx.fillStyle='rgba(39,48,71,.8)';
    ctx.beginPath();
    ctx.moveTo(-5,1);
    ctx.quadraticCurveTo(0,3,5,1);
    ctx.quadraticCurveTo(3,7,0,7);
    ctx.quadraticCurveTo(-3,7,-5,1);
    ctx.fill();
    ctx.restore();

    // Short lower lash roots, fading out before either corner.
    const lowerInk=ctx.createLinearGradient(-85,0,84,0);
    for(const [pos,alpha] of [[0,0],[.23,.05],[.41,.42],[.63,.28],[.74,.04],[1,0]]){
      lowerInk.addColorStop(pos,'rgba(102,59,82,'+alpha+')');
    }
    ctx.strokeStyle=lowerInk;
    ctx.lineWidth=2.5;
    ctx.beginPath();
    ctx.moveTo(84,outer);
    lowerLid();
    ctx.stroke();
    for(const t of [.35,.46,.6]){
      const x=cubic(t,-85,bottomX1,bottomX2,84);
      const y=cubic(t,inner,lower-5,lower-1,outer);
      ctx.fillStyle='rgba(101,68,84,.44)';
      ctx.beginPath();
      ctx.moveTo(x-4,y-1);
      ctx.lineTo(x+1,y+4);
      ctx.lineTo(x+3,y-1);
      ctx.fill();
    }
    // A small tapered return under the outer edge of the lash.
    ctx.globalAlpha=opening*ease((open-.28)/.52);
    const corner=ctx.createLinearGradient(84,outer,66,outer+45);
    corner.addColorStop(0,'#221c2e');
    corner.addColorStop(1,'rgba(120,68,90,0)');
    ctx.fillStyle=corner;
    ctx.beginPath();
    ctx.moveTo(80,outer-1);
    ctx.quadraticCurveTo(91,outer+21*open,62,outer+43*open);
    ctx.quadraticCurveTo(94,outer+37*open,100,outer-5);
    ctx.fill();
  }

  ctx.globalAlpha=1;
  const ink=ctx.createLinearGradient(-85,0,101,0);
  ink.addColorStop(0,'#614359');
  ink.addColorStop(.45,'#363349');
  ink.addColorStop(1,'#201929');
  const thickness=9+7*smileLash+arc*(17-7*smileLash);
  ctx.fillStyle=ink;
  ctx.beginPath();
  lid();
  ctx.quadraticCurveTo(94,outer,106,outer-10-3*blink);
  ctx.lineTo(99-11*blink,outer-15+10*blink);
  ctx.bezierCurveTo(41,top-thickness,-54,top-thickness-11,-85,inner);
  ctx.fill();
  ctx.strokeStyle='#241f30';
  ctx.lineWidth=2.4;
  ctx.stroke();

  if(crescent>0){
    ctx.save();
    ctx.globalAlpha=crescent;
    ctx.fillStyle='#241f30';
    for(const t of [.085,.17,.255]){
      const x=cubic(t,99-11*blink,41,-54,-85);
      const y=cubic(t,outer-15+10*blink,top-thickness,top-thickness-11,inner);
      ctx.beginPath();
      ctx.moveTo(x-6,y+4);
      ctx.quadraticCurveTo(x+7,y-2,x+20-33*t,y-15-12*t);
      ctx.quadraticCurveTo(x+12,y-2,x+4,y+4);
      ctx.fill();
    }
    ctx.restore();
  }
  // A single upward flick and the fine blue sheen on the upper lash.
  const ridge=cubic(.55,inner,top-5,top-1,outer);
  ctx.fillStyle='#2a2436';
  ctx.beginPath();
  ctx.moveTo(-7,ridge-thickness+11);
  ctx.quadraticCurveTo(12,ridge-thickness+5,20,ridge-thickness-7);
  ctx.quadraticCurveTo(19,ridge-thickness+7,8,ridge-thickness+11);
  ctx.fill();
  const gleam=ctx.createLinearGradient(-65,0,77,0);
  gleam.addColorStop(0,'rgba(144,168,212,0)');
  gleam.addColorStop(.48,'rgba(144,168,212,.49)');
  gleam.addColorStop(1,'rgba(166,138,192,0)');
  ctx.fillStyle=gleam;
  ctx.beginPath();
  ctx.moveTo(-78,inner-6);
  ctx.bezierCurveTo(-48,top-thickness-9,40,top-thickness+4,97,outer-13);
  ctx.bezierCurveTo(34,top-7,-48,top-5,-78,inner-6);
  ctx.fill();
  // Keep the lower contour continuous as the iris disappears.
  ctx.globalAlpha=(1-opening)*(1-smileLash);
  ctx.fillStyle='#312639';
  for(const t of [.63,.76,.87]){
    const x=cubic(t,-85,-57,37,84);
    const y=cubic(t,inner,top-5,top-1,outer);
    ctx.beginPath();
    ctx.moveTo(x-6,y-4);
    ctx.quadraticCurveTo(x+7,y,x+13,y+6);
    ctx.lineTo(x+6,y-6);
    ctx.fill();
  }
  ctx.globalAlpha=arc;
  ctx.lineWidth=2.2;
  ctx.strokeStyle='rgba(158,78,92,.33)';
  ctx.beginPath();
  ctx.moveTo(-79,inner-35);
  ctx.quadraticCurveTo(-55,top-17,-13,ridge-thickness-5);
  ctx.stroke();
  ctx.restore();
}

// Each image has different transparent margins. Align the centre of the
// visible mouth and the gap between lips before blending the illustrations.
// Values are opening centre (v), opening height fraction and width scale.
const lips = {
  neutral:[.50,0,1], 'barely-open':[.42,0,1], parted:[.48,.29,.98],
  'ah-medium':[.46,.41,1], ah:[.50,.65,1.05], smile:[.50,.55,1],
  'o-medium':[.49,.46,1.31], o:[.50,.55,1.30]
};
const shapes = [
  [0,'neutral'],[.09,'barely-open'],[.22,'parted'],
  [.48,'ah-medium'],[.75,'smile'],[1,'ah']
];

// A common mouth shape in local face coordinates. The upper rim stays
// pinned while the tip rounds out, then tucks back behind the same lip.
export function drawTongue(c,amount,x,y,scale=1){
  if(!amount)return;
  const t=ease(amount);
  const w=25+5*t,h=2+32*t;
  c.save();
  c.translate(x,y);
  c.scale(scale,scale);
  c.globalAlpha*=ease(amount/.60);
  c.lineJoin=c.lineCap='round';
  const pink=c.createLinearGradient(0,0,0,h);
  pink.addColorStop(0,'#cb6872');
  pink.addColorStop(.23,'#f68f97');
  pink.addColorStop(.74,'#ffa4a9');
  pink.addColorStop(1,'#f7979e');
  c.fillStyle=pink;
  c.beginPath();c.moveTo(-w,0);
  c.quadraticCurveTo(0,3,w,0);
  c.bezierCurveTo(w*.88,h*.57,w*.48,h,0,h);
  c.bezierCurveTo(-w*.48,h,-w*.88,h*.57,-w,0);
  c.fill();c.strokeStyle='#cf7780';c.lineWidth=1.25;c.stroke();
  c.beginPath();c.moveTo(0,1);c.quadraticCurveTo(-1,h*.2,0,h*.48);
  c.strokeStyle='rgba(188,76,92,.23)';c.lineWidth=1.35;c.stroke();
  c.beginPath();c.moveTo(-w-2,-.6);c.quadraticCurveTo(0,3,w+2,-.6);
  c.strokeStyle='#994957';c.lineWidth=2.1;c.stroke();
  c.restore();
}

export function drawMouth(ctx, parts, pose) {
  const jaw = clamp(pose.jaw);
  const round = clamp(pose.round * 1.5);
  const smile = clamp(pose.smile);
  // Small resting lip line, with width opening gradually for vowels.
  const spread=lerp(63+smile*31,135+smile*48,ease(jaw/.63));
  const width=lerp(spread,84,round*.91)*(1-pose.frown*.13);
  const gap = jaw*(41 + jaw*69 + round*10);
  ctx.save();
  ctx.translate(703,941 + jaw * 11);
  // Blend a continuous lower lip curve instead of inverting the texture
  // through zero height when a smile changes to a pout.
  const lipsAlpha=1-ease((pose.tongue||0)/.84);
  const down=ease((pose.frown-.26)/.55)*ease((.21-jaw)/.16);
  if(down>0){
    ctx.globalAlpha=down*lipsAlpha;
    ctx.beginPath();
    ctx.moveTo(-width*.42,4*down);
    ctx.quadraticCurveTo(0,-10*down,width*.42,4*down);
    ctx.lineCap='round';
    ctx.lineWidth=3.2;
    ctx.strokeStyle='#995c70';
    ctx.stroke();
  }
  ctx.globalCompositeOperation='lighter';
  const next = shapes.findIndex(([value]) => value >= jaw);
  const [a, first] = shapes[Math.max(0,next-1)];
  const [b, last] = shapes[next];
  const t = b > a ? ease((jaw-a)/(b-a)) : 0;
  const paint = (name, alpha) => {
    if (alpha <= 0) return;
    ctx.globalAlpha=alpha*(1-down)*lipsAlpha;
    const [center,aperture,scale]=lips[name];
    const h = aperture ? gap/aperture : name==='neutral' ? 33 : 24+112*jaw;
    const w = width*scale;
    ctx.drawImage(parts[name],-w/2,-h*center,w,h);
  };
  // A soft laugh stays below the full-size smile key. Keep the lifted
  // corners while scaling that artwork to the actual gap between the lips.
  const laughing=ease(((pose.joy||0)-.38)/.54);
  const blend=(name,amount)=>{
    if (!['parted','smile','ah','ah-medium'].includes(name)) return paint(name,amount);
    const rounded=name==='parted'?0:ease((round-.25)/.55);
    const grin=(name==='smile'?1:laughing)*ease((smile-.24)/.56);
    paint(name==='ah-medium'?'o-medium':'o',rounded*amount);
    paint('smile',amount*(1-rounded)*grin);
    paint(name==='smile'?'ah':name,amount*(1-rounded)*(1-grin));
  };
  blend(first,1-t);
  blend(last,t);
  ctx.restore();
  drawTongue(ctx,pose.tongue,703,940,1.67);
}

// A small moving facial texture is projected onto the same mesh as the skin.
// The mask keeps the eyebrows behind individual wisps of fringe.
export function makeFace(parts) {
  const canvas = document.createElement('canvas');
  canvas.width = 644;
  canvas.height = 544;
  const ctx = canvas.getContext('2d');
  const mask = document.createElement('canvas');
  mask.width = canvas.width;
  mask.height = canvas.height;
  const m = mask.getContext('2d');
  m.drawImage(parts.head, -380, -490);
  const pixels = m.getImageData(0,0,mask.width,mask.height);
  for (let i=0; i<pixels.data.length; i+=4) {
    const red = pixels.data[i], blue = pixels.data[i+2];
    pixels.data[i+3] = 255*clamp((red-blue+15)/34)*clamp((red-145)/45);
  }
  m.putImageData(pixels,0,0);
  m.globalCompositeOperation='source-in';
  m.drawImage(parts.head,-380,-490);
  function paint(pose,software=false,shape=null) {
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.save();
    ctx.translate(-380,-490);
    if(shape){
      const offset=(eyes.right-eyes.left)*.5*(shape.gap-1);
      paintFeature(ctx,eyes.left,eyes.y,shape.eyeX,shape.eyeY,-offset,()=>drawEye(ctx,parts.irisL,-1,pose));
      paintFeature(ctx,eyes.right,eyes.y,shape.eyeX,shape.eyeY,offset,()=>drawEye(ctx,parts.irisR,1,pose));
      paintFeature(ctx,703,941,shape.mouthX,shape.mouthY,0,()=>drawMouth(ctx,parts,pose));
    }else{
      drawEye(ctx,parts.irisL,-1,pose);
      drawEye(ctx,parts.irisR,1,pose);
      drawMouth(ctx,parts,pose);
    }
    ctx.restore();
    ctx.globalCompositeOperation='destination-in';
    ctx.drawImage(mask,0,0);
    // Canvas2D patches overlap by a pixel to cover the seams. Composite
    // the skin first so that blush and eyelids cannot accumulate there.
    if(software){
      ctx.globalCompositeOperation='destination-over';
      ctx.drawImage(mask,0,0);
    }
    ctx.globalCompositeOperation='source-over';
    return canvas;
  }
  return {canvas,paint};
}
