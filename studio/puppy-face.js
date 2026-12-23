import {avatars} from './avatars.js';
import {cheek,cubic,drawTongue} from './face.js';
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

// Root positions are fractions of the painted lid, starting at the temple.
const fan=[[.018,14,8,5.4],[.107,14,12,4.6],[.19,12,13,4],[.264,9,11,3.1]];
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
export function puppyEye(c,parts,p,i,only=''){
  const side=i?'R':'L', sign=i?-1:1;
  const shut=clamp(p['closed'+side]),joy=clamp(p.joy||0);
  const open=clamp((1-shut)*(1+.18*p.wide-.045*p.smile),0,1.2);
  const wants=k=>!only||only===k;
  const brow=p['brow'+side];
  const smile=clamp(p.smile-p.frown);
  const lift=5*joy+3*smile;
  const laugh=ease(joy)*ease(shut);
  const accent=clamp(laugh+.16*smile*shut);
  c.save();
  c.translate(250-socketX*sign,socketY);
  c.scale(sign,1);
  if(wants('brow')){
    c.save();
    // Keep the arc just below the bangs when the cheeks lift.
    c.translate(-3*accent,-68-16*brow+shut*4+5*accent);
    // Level the inner tips and lift the outer tails with the cheek.
    c.rotate((brow>0?-.19:.19)*p.frown-.08*brow+.15*smile);
    c.fillStyle='rgb('+Math.round(144-39*accent)+','+Math.round(103-41*accent)+','+Math.round(99-39*accent)+')';
    c.beginPath();
    c.moveTo(-39-5*accent,7+2*accent);
    c.quadraticCurveTo(-8,-11-7*accent,41+2*accent,-2);
    c.quadraticCurveTo(46+2*accent,2,39,2+2*accent);
    c.quadraticCurveTo(-3,-6-2*accent,-39-5*accent,7+2*accent);
    c.fill();
    c.restore();
  }
  if(wants('cheek')){
    const warmth=clamp(p.blush||0);
    cheek(c,-18,73-lift,85+6*warmth,44+6*warmth,.10,.192+.17*warmth+.035*smile);
    cheek(c,-18,70-lift,55,21,.10,.052+.045*warmth);
  }
  // Keep the eye centres, cheekbones and brows on their tracking points.
  c.scale(1.12,1.15);
  // Raise the lower lid during a laugh. Ease the arch back down before
  // the eye reopens so the iris does not pop in above the closed lash.
  const happy=joy*ease(shut);
  const outer=lerp(7-10*smile,11,shut),inner=3+7*shut;
  const fold=17-13*shut*p.smile-(20+8*p.smile)*happy;
  const top=fold-open*65, bottom=fold+open*(30-3*smile);
  function upper(){
    c.moveTo(-55,outer);
    c.bezierCurveTo(-39,top,31,top-6,43,inner);
  }
  function lower(){
    c.bezierCurveTo(31,bottom-6,-39,bottom,-55,outer);
  }
  if(wants('upper')){
    // Warm occlusion follows the eyelid on its way down, including winks.
    c.save();
    c.translate(0,-4);
    c.lineCap='round';
    c.beginPath();upper();
    c.strokeStyle='rgba(160,66,81,.045)';c.lineWidth=22;c.stroke();
    c.strokeStyle='rgba(139,58,68,.09)';c.lineWidth=15;c.stroke();
    c.restore();
  }
  if(open>.006){
    c.save();
    c.beginPath();upper();lower();c.closePath();c.clip();
    if(wants('white')){
      // A curved sclera catches more light in the middle than at the corners.
      const white=c.createRadialGradient(-5,fold+2,9,-5,fold,57);
      white.addColorStop(0,'#fffefd');
      white.addColorStop(.64,'#fff5f3');
      white.addColorStop(1,'#d5acb0');
      c.fillStyle=white;
      c.fillRect(-60,-80,120,150);
    }
    // Leave a little iris under the upper lid, even at a downward glance.
    const x=1+p.gazeX*sign*10, y=p.gazeY*6.5;
    const w=34.5-1.6*p.wide, h=39-1.6*p.wide;
    if(wants('iris')){
      c.save();
      oval(c,x,y,w,h,'#572c32');
      c.clip();
      // Two irises without painted catchlights. Keep a chestnut base
      // under a translucent cherry layer and one shared moving reflection.
      const iris=img=>c.drawImage(img,x-w*1.01,y-h*1.01,w*2.02,h*2.02);
      iris(parts.chestnut);
      c.globalAlpha=.30;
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
      const light=x*.72-sign*(12+1.7*p.yaw);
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
        lash(c,cubic(t,-55,-39,31,43),cubic(t,outer,bottom,bottom-6,inner)-.5,
          9-20*t,-6,2.8);
      }
    }
  }
  if(wants('upper')){
    c.fillStyle='#412429';
    const edge=outer-10-1.7*accent;
    const a=top-17+2*shut-3.1*accent,b=top-13-1.7*accent;
    c.beginPath();upper();
    c.bezierCurveTo(32,b,-33,a,-57,edge);
    c.quadraticCurveTo(-65,outer-2-3*accent,-70-2*accent,outer-6-5*accent);
    c.quadraticCurveTo(-63,outer+2,-55,outer+4);
    c.closePath();c.fill();
    // Match the reverse cubic of the upper lash band through every blink.
    for(const [t,reach,rise,width] of fan){
      const x=cubic(t,-57,-33,32,43);
      const y=cubic(t,edge,a,b,inner);
      lash(c,x,y+2.5,reach*(1+.20*accent),rise*(1-.42*shut+.72*accent),width*(1+.46*accent));
    }
    c.lineCap='round';
    c.beginPath();
    c.moveTo(-23,top*.75-12);
    c.quadraticCurveTo(7,top*.77-19,29,top*.61-13);
    c.strokeStyle='rgba(156,84,75,'+(.39-.22*shut)+')';c.lineWidth=1.45;c.stroke();
  }
  c.restore();
}

// A single continuous lip contour avoids blinking between phoneme sprites.
// Mouth width, curvature and opening are independent of the tongue.
export function puppyMouth(c,parts,p){
  const jaw=clamp(p.jaw), smile=clamp(p.smile), round=ease(p.round*1.3);
  const grin=smile-.96*p.frown;
  const speaking=lerp(21+smile*20+ease(jaw/.7)*(12-4*(p.joy||0)),15+7*jaw,round);
  const w=lerp(speaking,Math.min(speaking,22.5),ease((jaw-.50)/.37));
  const h=jaw*(26+42*jaw+9*round);
  const cornerLift=4*smile*(1-ease(jaw/.43));
  const arc=grin*(7+4*smile+cornerLift+3*jaw+2*(p.joy||0))*(1-.68*round);
  c.save();
  c.translate(250,429+jaw*7);
  c.globalAlpha*=1-ease((p.tongue||0)/.84);
  // Keep one lip line from rest into speech. The old flat closed-mouth
  // sprite is used only for the soft colour underneath the lower lip.
  const rim=-arc*(.66+.19*(p.joy||0));
  const span=w*(.54+round*.63);
  if(grin>0&&jaw<.35){
    c.save();
    c.globalAlpha*=.60*ease(grin/.5)*(1-ease(jaw/.35));
    c.drawImage(parts.lip,0,parts.lip.height*.5,parts.lip.width,parts.lip.height*.5,
      -w*.79,arc*.41,w*1.58,9);
    c.restore();
  }
  c.beginPath();c.moveTo(-w,rim);
  c.bezierCurveTo(-span,arc*.75-h*.59,span,arc*.75-h*.59,w,rim);
  c.bezierCurveTo(span,arc*.75+h*.78,-span,arc*.75+h*.78,-w,rim);
  const shadow=c.createLinearGradient(0,-h*.45,0,h*.64+1);
  shadow.addColorStop(0,'#592433');
  shadow.addColorStop(.8,'#b74d5b');
  shadow.addColorStop(1,'#fd9e96');
  c.fillStyle=shadow;c.fill();
  c.strokeStyle='#863e3e';c.lineWidth=2.5-.55*jaw;c.lineJoin='round';c.stroke();
  if(cornerLift>0){
    for(const side of [-1,1]){
      oval(c,side*w,rim,1.95,1.65,'rgba(151,65,57,'+cornerLift*.19+')');
    }
  }
  if(jaw>.06){
    c.clip();
    oval(c,0,h*.54+arc*.2,w*.85,h*.34,'#ffaaa0');
    oval(c,0,h*.43+arc*.2,w*.44,h*.12,'#ffb9ae');
    if(round<.84){
      c.globalAlpha*=ease((jaw-.08)/.24)*(1-round);
      oval(c,0,-h*.55+arc*.2,w*1.16,h*.28,'#fff7ee');
    }
  }
  c.restore();
  drawTongue(c,p.tongue,250,427);
}
