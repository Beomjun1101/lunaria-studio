import {avatars} from './avatars.js';
import {cheek,cubic} from './face.js';
import {clamp,ease,lerp} from './physics.js';

// Convert the tracking landmarks to the same local space as the 500 × 540 skin.
const {eyes}=avatars.maltese;
export const socketX=(eyes.right-eyes.left)*.526/2;
export const socketY=427+(eyes.y-925)*.526;

const oval=(c,x,y,w,h,color)=>{
  c.beginPath();
  c.ellipse(x,y,w,h,0,0,2*Math.PI);
  c.fillStyle=color;
  c.fill();
};

function lash(c,x,y,reach,rise,width){
  c.beginPath();
  c.moveTo(x-width*.5,y);
  c.quadraticCurveTo(x-reach*.76,y-rise*.18,x-reach,y-rise);
  c.quadraticCurveTo(x-reach*.60,y-rise*.47,x+width*.5,y);
  c.closePath();
  c.fill();
}

// Eye coordinates run from the temple to the nose. The source iris keeps
// its own round proportions while the lids clip it at every aperture.
export function puppyEye(c,parts,p,i,only='',yaw=p.yaw){
  const side=i?'R':'L', sign=i?-1:1;
  const shut=clamp(p['closed'+side]),joy=clamp(p.joy||0);
  const open=clamp((1-shut)*(1+.18*p.wide-(.018+.027*joy)*p.smile),0,1.2);
  const wants=k=>!only||only===k;
  const brow=p['brow'+side];
  const smile=clamp(p.smile-p.frown);
  // A unilateral squeeze lifts the cheek and bends the lash. Ordinary
  // binocular blinks retain their relaxed, lower closure curve.
  const other=clamp(p[i?'closedL':'closedR']||0);
  const wink=ease((shut-other-.12)/.88)*(1-joy);
  const lift=11*joy+3*smile+8*wink;
  const laugh=ease(joy*1.25)*ease(shut*1.18);
  const accent=ease(joy)*(.64+.36*ease(shut));
  c.save();
  c.translate(250-socketX*sign,socketY);
  c.scale(sign,1);
  if(wants('brow')){
    c.save();
    // The visible brow sits in the gap between the fringe and the lash.
    // Warm ivory stays distinct from the white hair at broadcast scale.
    // It follows a cheek raise, never the closing of an ordinary blink.
    c.translate(-7-2*accent,-65-12*brow+16*accent);
    c.rotate(-.17*Math.tanh(5*brow)*p.frown-.08*brow+.042*smile);
    const tail=-47-2*accent,arch=-17.6-.9*accent;
    const hair=c.createLinearGradient(0,-10,0,6);
    hair.addColorStop(0,'#f7eacf');
    hair.addColorStop(.44,'#efddbd');
    hair.addColorStop(.82,'#e2c9ac');
    hair.addColorStop(1,'#d7b59b');
    c.fillStyle=hair;
    c.beginPath();
    c.moveTo(tail,6);
    c.bezierCurveTo(-29,arch,6,arch-1,34,-5);
    c.quadraticCurveTo(40,1,33,4);
    c.bezierCurveTo(8,1-accent,-16,-5-accent,tail,6);
    c.closePath();
    c.lineJoin='round';
    c.lineWidth=3.2;
    c.strokeStyle='#ab897c';
    c.stroke();
    c.fill();
    c.restore();
  }
  if(wants('cheek')){
    const warmth=clamp(p.blush||0);
    const puff=ease(p.puff||0);
    cheek(c,-18+7*puff,73-lift+17*puff,85+6*warmth,44+6*warmth+17*puff,.10,
      .192+.17*warmth+.035*smile+.095*puff+.035*wink);
    cheek(c,-18+8*puff,70-lift+18*puff,55,21+11*puff,.10,.052+.045*warmth+.066*puff);
  }
  // Keep the eye centres, cheekbones and brows on their tracking points.
  // Only the oblique eyelid and lashes wrap away. Cancel their horizontal
  // scale inside the aperture so the iris and its reflections stay round.
  const lidWidth=1-.123*ease(-sign*yaw);
  c.scale(1.12*lidWidth,1.15);
  // Raise the lower lid during a laugh. Ease the arch back down before
  // the eye reopens so the iris does not pop in above the closed lash.
  const relaxed=ease(shut);
  const outer=lerp(7-10*smile,10-3*laugh,shut)-4*wink,inner=3+8*shut;
  const fold=lerp(lerp(17-3*smile*shut,-14,laugh),-11,wink);
  const top=fold-open*65, bottom=fold+open*(30-3*smile);
  // Both lids converge on exactly the same curve. Relax the corners
  // into a shallow, slightly asymmetric crescent as the cheeks rise.
  const ox=-39+11*relaxed,ix=31-14*relaxed,drop=6-5*relaxed;
  function upper(){
    c.moveTo(-55,outer);
    c.bezierCurveTo(ox,top,ix,top-drop,43,inner);
  }
  function lower(){
    c.bezierCurveTo(ix,bottom-drop,ox,bottom,-55,outer);
  }
  if(wants('upper')){
    // Warm occlusion follows the eyelid on its way down, including winks.
    c.save();
    c.translate(0,-4);
    c.lineCap='round';
    c.beginPath();upper();
    c.globalAlpha*=1-.55*relaxed;
    c.strokeStyle='rgba(160,66,81,.045)';c.lineWidth=22-9*relaxed;c.stroke();
    c.strokeStyle='rgba(139,58,68,.09)';c.lineWidth=15-8*relaxed;c.stroke();
    c.restore();
  }
  if(open>.006){
    c.save();
    c.beginPath();upper();lower();c.closePath();c.clip();
    const lateral=Math.tanh(p.gazeX*1.27);
    if(wants('white')){
      // Follow the iris with the lit region so the exposed corner stays
      // in warm reflected shadow even at the limits of a side glance.
      const light=-5+sign*lateral*7;
      const white=c.createRadialGradient(light,fold+2,8,light,fold,58);
      white.addColorStop(0,'#fff9f6');
      white.addColorStop(.54,'#fff4f0');
      white.addColorStop(.82,'#ebd9dd');
      white.addColorStop(1,'#d4afb2');
      c.fillStyle=white;
      c.fillRect(-60,-80,120,150);
    }
    // Keep an iris under the upper lid. Limit vertical travel during
    // lateral glances and share the foreshortening of the socket.
    // The cornea sits just ahead of the sockets. Taper this small
    // parallax to zero as live gaze approaches the edge of the lid.
    const x=1+sign*(9*lateral+1.25*yaw*(1-Math.abs(lateral)));
    const y=5.4*Math.tanh(p.gazeY*1.24)*(1-.22*lateral*lateral);
    const w=34-1.6*p.wide, h=38.2-1.6*p.wide;
    if(wants('iris')){
      c.save();
      c.scale(1/lidWidth,1);
      oval(c,x,y,w,h,'#572c32');
      c.clip();
      // Two irises without painted catchlights. Keep a chestnut base
      // under a translucent cherry layer and one shared moving reflection.
      const iris=img=>c.drawImage(img,x-w*1.01,y-h*1.01,w*2.02,h*2.02);
      iris(parts.chestnut);
      c.globalAlpha=.60;
      iris(parts.ruby);
      c.globalAlpha=1;
      const shade=c.createLinearGradient(0,top*.74,0,bottom*.78);
      shade.addColorStop(0,'rgba(63,24,41,.4)');
      shade.addColorStop(.46,'rgba(85,22,38,.05)');
      shade.addColorStop(1,'rgba(255,197,149,.1)');
      c.fillStyle=shade;
      c.fillRect(-64,-62,130,130);
      oval(c,x,y-3,10.6,13.3,'rgba(52,20,31,.72)');
      oval(c,x-sign*2,y+23,15,6,'rgba(255,214,178,.23)');
      c.restore();
    }
    if(!only){
      // The lid shades both the white and the iris. Keep the moving
      // reflection above it and within the original aperture clip.
      c.beginPath();upper();
      c.strokeStyle='rgba(68,32,57,.065)';c.lineWidth=30;c.stroke();
      c.strokeStyle='rgba(66,31,52,.095)';c.lineWidth=19;c.stroke();
      c.strokeStyle='rgba(65,29,46,.15)';c.lineWidth=10;c.stroke();
    }
    if(wants('gleam')){
      c.save();
      c.scale(1/lidWidth,1);
      const light=x*.72-sign*(12+.7*yaw);
      c.save();
      c.globalAlpha=ease(open/.49);
      c.translate(light,y*.72-15-1.4*p.pitch);
      c.rotate(-.48*sign);
      oval(c,0,0,8,5.7,'rgba(255,254,249,.94)');
      c.restore();
      c.save();
      c.globalAlpha=ease(open/.57);
      oval(c,x+16*sign,y+12-2*p.pitch,2.7,2.5,'#fff2dc');
      c.restore();
      c.restore();
    }
    c.restore();
    if(wants('lower')){
      c.save();
      c.translate(0,1.4);
      c.beginPath();c.moveTo(43,inner);lower();
      c.strokeStyle='rgba(192,91,88,'+(.19*ease(open/.55))+')';
      c.lineWidth=4.5;c.stroke();
      c.restore();
      c.beginPath();c.moveTo(43,inner);lower();
      c.strokeStyle='rgba(126,70,65,'+(.48*clamp(open*2))+')';
      c.lineWidth=1.45;
      c.stroke();
      c.fillStyle='rgba(111,58,51,'+.66*ease((open-.28)/.52)+')';
      for(const t of [.105,.19]){
        lash(c,cubic(t,-55,ox,ix,43),cubic(t,outer,bottom,bottom-drop,inner)-.5,
          9-20*t,-6,2.8);
      }
    }
  }
  if(wants('upper')){
    // Taper to the inner corner. The full upper band grows away from the
    // iris, then narrows into a brush-like stroke when the lids meet.
    const edge=outer-13+6.8*relaxed;
    const a=top-22+9.7*relaxed,b=top-drop-10+3.9*relaxed;
    const ax=ox+6-7*relaxed,bx=ix+1-4*relaxed;
    c.fillStyle='rgb('+Math.round(64+13*relaxed)+','
      +Math.round(35+8*relaxed)+','+Math.round(43+5*relaxed)+')';
    c.beginPath();upper();
    c.bezierCurveTo(bx,b,ax,a,-57,edge);
    // The outer lash sweeps sideways along the lid. Its tip and the
    // two adjoining tufts share the same base throughout a blink.
    c.quadraticCurveTo(-63,edge+4-3*relaxed,-71+3*relaxed,edge+4-6*relaxed);
    c.quadraticCurveTo(-64,outer+2-relaxed,-56,outer+2-1.6*relaxed);
    c.quadraticCurveTo(-55,outer+1,-55,outer);
    c.closePath();c.fill();
    for(const t of [.055,.153]){
      const x=cubic(t,-57,ax,bx,43);
      const y=cubic(t,edge,a,b,inner);
      const reach=(14-24*t)*(1-.22*relaxed);
      const rise=(8.3-16*t)*(1-.49*relaxed+.24*wink);
      c.beginPath();
      c.moveTo(x-4,y+3);
      c.quadraticCurveTo(x-.76*reach,y+1,x-reach,y-rise);
      c.quadraticCurveTo(x-.57*reach,y-.25*rise,x+3,y+1);
      c.closePath();c.fill();
    }
    c.lineCap='round';
    c.beginPath();
    c.moveTo(-23,top*.75-15);
    c.quadraticCurveTo(7,top*.77-22,29,top*.61-15);
    c.strokeStyle='rgba(156,84,75,'+(.35-.28*shut)+')';c.lineWidth=1.45;c.stroke();
  }
  c.restore();
}

// Keep the edges nearly parallel as they pass over the lower lip. The
// round tip, rather than the mouth corners, carries the downward motion.
function tongueTip(c,w,root,tip,t){
  c.save();
  c.translate(0,root);
  c.globalAlpha*=ease(t/.46);
  // A short, diffused shadow at the point of contact with the chin.
  c.save();
  c.translate(0,tip*.94);
  c.scale(w*1.16,tip*.32);
  const shade=c.createRadialGradient(0,0,.14,0,0,1);
  shade.addColorStop(0,'rgba(154,60,56,.24)');
  shade.addColorStop(1,'rgba(154,60,56,0)');
  c.fillStyle=shade;c.fillRect(-1,-1,2,2);
  c.restore();
  c.beginPath();
  c.moveTo(-w,0);
  c.quadraticCurveTo(0,-1.8,w,0);
  c.bezierCurveTo(w*.90,tip*.15,w*.97,tip*.34,w*.86,tip*.54);
  c.bezierCurveTo(w*.74,tip*.81,w*.39,tip,0,tip);
  c.bezierCurveTo(-w*.39,tip,-w*.74,tip*.81,-w*.86,tip*.54);
  c.bezierCurveTo(-w*.97,tip*.34,-w*.90,tip*.15,-w,0);
  const pink=c.createLinearGradient(0,0,0,tip);
  pink.addColorStop(0,'#983548');
  pink.addColorStop(.22,'#e56678');
  pink.addColorStop(.54,'#fc8493');
  pink.addColorStop(.81,'#ffa4a5');
  pink.addColorStop(1,'#f58c8a');
  c.fillStyle=pink;c.fill();
  c.strokeStyle='#b54c60';c.lineWidth=1.8;c.stroke();
  c.clip();
  c.beginPath();c.moveTo(-1.55,0);
  c.quadraticCurveTo(-2.4,tip*.27,.75,tip*.61);
  c.quadraticCurveTo(.2,tip*.26,1.7,0);
  c.fillStyle='rgba(151,42,64,.44)';c.fill();
  oval(c,-w*.34,tip*.68,w*.20,tip*.047,'rgba(255,239,215,.49)');
  c.restore();
}

// Keep one lip contour throughout speech, pursing and tongue extension.
export function puppyMouth(c,parts,p){
  const tongue=ease(p.tongue||0);
  const release=ease(tongue/.78);
  const jaw=lerp(clamp(p.jaw),.23+.10*clamp(p.jaw),release);
  const smile=clamp(p.smile), round=ease(p.round*1.3)*(1-tongue);
  // Puffed cheeks purse relaxed lips without cancelling speech or the tongue.
  const purse=ease(p.puff||0)*(1-ease(jaw/.34))*(1-tongue);
  const grin=smile-.96*p.frown;
  const joy=clamp(p.joy||0);
  const speaking=lerp(20+smile*14+ease(jaw/.7)*(12-8*joy)-4*joy,15+7*jaw,round);
  const width=lerp(speaking,Math.min(speaking,22.5),ease((jaw-.50)/.37));
  const w=lerp(lerp(width,13.5,purse),34,tongue);
  // A small smile opens onto a rounded tongue instead of stretching
  // sideways. Fade the extra height out before reaching the speech cap.
  const part=joy*ease(jaw/.32)*(1-ease((jaw-.38)/.37))*(1-round)*(1-tongue);
  // Quiet syllables otherwise disappear into the outline at broadcast
  // scale. The extra opening tapers to zero at the existing rig cap.
  const low=jaw*(1-clamp(jaw/.87))**2;
  const h=jaw*(26+42*jaw+9*round)+11*part+61*low*(1-joy)*(1-purse)*(1-release);
  const cornerLift=5.8*smile*(1-ease(jaw/.43))*(1-purse)*(1-release);
  const arch=grin*(6+3*smile+cornerLift+2*jaw)*(1-.68*round)*(1-.38*part);
  const arc=lerp(lerp(arch,.8,purse),-.7,release);
  c.save();
  c.translate(250,429+jaw*7-3*joy-2*purse);
  // Keep one lip line from rest into speech. The old flat closed-mouth
  // sprite is used only for the soft colour underneath the lower lip.
  const rim=-arc*(.70+.13*joy)-8*part;
  const span=w*(.54+round*.63+.14*part);
  const upper=arc*.75-h*.59,lower=arc*.75+h*.78;
  const topY=.25*rim+.75*upper,bottomY=.25*rim+.75*lower;
  if(grin>0&&jaw<.35){
    c.save();
    c.globalAlpha*=.60*ease(grin/.5)*(1-ease(jaw/.35))*(1-purse)*(1-tongue);
    c.drawImage(parts.lip,0,parts.lip.height*.5,parts.lip.width,parts.lip.height*.5,
      -w*.79,arc*.41,w*1.58,9);
    c.restore();
  }
  // The same cubic forms the crease and a warm, tapered lower lip. Its
  // outline persists while the cavity opens instead of fading to a sprite.
  const tint=c.createLinearGradient(0,bottomY,0,bottomY+7);
  tint.addColorStop(0,'rgba(204,94,90,.34)');
  tint.addColorStop(.65,'rgba(241,142,125,.29)');
  tint.addColorStop(1,'rgba(238,124,118,0)');
  c.beginPath();c.moveTo(-w,rim);
  c.bezierCurveTo(-span,lower,span,lower,w,rim);
  c.bezierCurveTo(span,lower+9,-span,lower+9,-w,rim);
  c.fillStyle=tint;c.fill();
  oval(c,-w*.08,bottomY+3.7,w*.29,1.15,'rgba(255,245,219,.52)');
  c.beginPath();c.moveTo(-w,rim);
  if(purse){
    // Split each cubic at its midpoint and lift just the central seal.
    // At zero pressure the two halves exactly reproduce the speech curve.
    const half=(dir,y,mid)=>{
      const centre=mid-3.2*purse;
      const edge=(rim+y)*.5,shoulder=mid+1.9*purse;
      const a=dir*(span+w)*.5,b=dir*(span+w)*.25;
      c.bezierCurveTo(a,edge,b,shoulder,0,centre);
      c.bezierCurveTo(-b,shoulder,-a,edge,-dir*w,rim);
    };
    half(-1,upper,topY);
    half(1,lower,bottomY);
  }else{
    c.bezierCurveTo(-span,upper,span,upper,w,rim);
    c.bezierCurveTo(span,lower,-span,lower,-w,rim);
  }
  const shadow=c.createLinearGradient(0,-h*.45,0,h*.64+1);
  shadow.addColorStop(0,'#592433');
  shadow.addColorStop(.8,'#b74d5b');
  shadow.addColorStop(1,'#fd9e96');
  c.fillStyle=shadow;c.fill();
  c.strokeStyle='#8e4041';c.lineWidth=2.85-.85*jaw;c.lineJoin='round';c.stroke();
  // Clip while the lip path is current. The corner highlights below
  // each start a new path and used to hide the tongue of a small smile.
  if(jaw>.01){
    c.save();
    c.clip();
    c.globalAlpha*=ease(jaw/.10)*(1-tongue);
    oval(c,0,h*(.54-.10*part)+arc*.2,w*.85,h*(.34+.05*part),'#ffaaa0');
    oval(c,0,h*(.43-.11*part)+arc*.2,w*.44,h*.12,'#ffb9ae');
    if(round<1){
      c.globalAlpha*=ease((jaw-.08)/.24)*(1-round)*(1-.65*part);
      oval(c,0,-h*.55+arc*.2,w*1.16,h*(.28-.14*part),'#fff7ee');
    }
    c.restore();
  }
  if(cornerLift>0){
    for(const side of [-1,1]){
      oval(c,side*w,rim,1.95,1.65,'rgba(151,65,57,'+cornerLift*.19+')');
    }
  }
  if(tongue){
    const root=topY+1+2.6*release;
    const length=Math.max(3,bottomY-root)+38*tongue;
    tongueTip(c,w*(.58+.10*tongue),root,length,tongue);
  }
  c.restore();
}
