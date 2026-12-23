import {cheek} from './face.js';
import {clamp,ease,lerp} from './physics.js';

const oval=(c,x,y,w,h,color)=>{
  c.beginPath();
  c.ellipse(x,y,w,h,0,0,2*Math.PI);
  c.fillStyle=color;
  c.fill();
};

// Eye coordinates run from the temple to the nose. The source iris keeps
// its own round proportions while the lids clip it at every aperture.
export function puppyEye(c,parts,p,i,only=''){
  const side=i?'R':'L', sign=i?-1:1;
  const shut=clamp(p['closed'+side]),joy=clamp(p.joy||0);
  const open=clamp((1-shut)*(1+.18*p.wide-.045*p.smile),0,1.2);
  const wants=k=>!only||only===k;
  const brow=p['brow'+side];
  c.save();
  c.translate(250-92*sign,296);
  c.scale(sign,1);
  if(wants('brow')){
    c.save();
    c.translate(0,-63-18*brow+shut*4);
    c.rotate((brow>0?-.19:.19)*p.frown-.11*brow);
    c.fillStyle='#906763';
    c.beginPath();
    c.moveTo(-39,7);
    c.quadraticCurveTo(-8,-11,41,-2);
    c.quadraticCurveTo(46,2,39,2);
    c.quadraticCurveTo(-3,-6,-39,7);
    c.fill();
    c.restore();
  }
  if(wants('cheek')){
    const warmth=clamp(p.blush||0);
    const lift=5*joy+2*p.smile;
    cheek(c,-17,65-lift,78+6*warmth,39+6*warmth,.14,.104+.184*warmth);
  }
  // Raise the lower lid during a laugh. Ease the arch back down before
  // the eye reopens so the iris does not pop in above the closed lash.
  const happy=joy*ease(shut);
  const outer=8+shut*3,inner=3+7*shut;
  const fold=17-13*shut*p.smile-(20+8*p.smile)*happy;
  const top=fold-open*65, bottom=fold+open*30;
  function upper(){
    c.moveTo(-55,outer);
    c.bezierCurveTo(-39,top,31,top-6,43,inner);
  }
  function lower(){
    c.bezierCurveTo(31,bottom-6,-39,bottom,-55,outer);
  }
  if(open>.006){
    c.save();
    c.beginPath();upper();lower();c.closePath();c.clip();
    if(wants('white')){
      const white=c.createLinearGradient(0,top*.7,0,bottom);
      white.addColorStop(0,'#bda1a8');
      white.addColorStop(.55,'#fff9fa');
      white.addColorStop(1,'#fff');
      c.fillStyle=white;
      c.fillRect(-60,-80,120,150);
    }
    const x=1+p.gazeX*sign*12, y=1+p.gazeY*8;
    const w=33.5-1.6*p.wide, h=35.5-1.6*p.wide;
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
      const shade=c.createLinearGradient(0,y-h,0,y+h);
      shade.addColorStop(0,'rgba(63,24,41,.4)');
      shade.addColorStop(.46,'rgba(85,22,38,.05)');
      shade.addColorStop(1,'rgba(255,197,149,.1)');
      c.fillStyle=shade;
      c.fillRect(-64,-62,130,130);
      oval(c,x,y-3,10.6,13.3,'rgba(52,20,31,.72)');
      oval(c,x-sign*2,y+23,15,6,'rgba(255,214,178,.23)');
      c.restore();
    }
    if(wants('gleam')){
      const light=x-sign*(12+2.7*p.yaw+2*p.gazeX);
      c.save();
      c.globalAlpha=ease(open/.49);
      c.translate(light,y-15-2*p.pitch);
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
      c.beginPath();c.moveTo(43,inner);lower();
      c.strokeStyle='rgba(126,70,65,'+(.48*clamp(open*2))+')';
      c.lineWidth=1.45;
      c.stroke();
    }
  }
  if(wants('upper')){
    c.fillStyle='#412429';
    c.beginPath();upper();
    c.bezierCurveTo(32,top-13,-33,top-17+2*shut,-57,outer-10);
    c.quadraticCurveTo(-68,outer-2,-78,outer-6);
    c.quadraticCurveTo(-67,outer+2,-55,outer+4);
    c.closePath();c.fill();
    c.strokeStyle='#633739';c.lineWidth=1.55;c.lineCap='round';
    const root=.64*top+.36*outer;
    for(const d of [0,8]){
      c.beginPath();
      c.moveTo(-39+d,root-7-d*.46);
      c.quadraticCurveTo(-46+d,root-10-d*.5,-52+d,root-18-d*.5);
      c.stroke();
    }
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
  const w=lerp(21+smile*12+ease(jaw/.7)*(19-4*(p.joy||0)),15+7*jaw,round);
  const h=jaw*(26+42*jaw+9*round);
  const arc=grin*(7+4*jaw+2*(p.joy||0));
  c.save();
  c.translate(250,429+jaw*7);
  const blend=ease(jaw/.12);
  if(blend<1&&grin>0){
    c.globalAlpha=(1-blend)*ease(grin/.5);
    c.drawImage(parts.lip,-w,-4,2*w,15);
  }
  c.globalAlpha=1-(1-blend)*ease(grin/.5);
  const rim=-arc*(.6+.25*(p.joy||0));
  c.beginPath();c.moveTo(-w,rim);
  const span=w*(.54+round*.63);
  c.bezierCurveTo(-span,arc*.75-h*.59,span,arc*.75-h*.59,w,rim);
  c.bezierCurveTo(span,arc*.75+h*.78,-span,arc*.75+h*.78,-w,rim);
  const shadow=c.createLinearGradient(0,-h*.45,0,h*.64+1);
  shadow.addColorStop(0,'#592433');
  shadow.addColorStop(.8,'#b74d5b');
  shadow.addColorStop(1,'#fd9e96');
  c.fillStyle=shadow;c.fill();
  c.strokeStyle='#87413f';c.lineWidth=1.9;c.stroke();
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
}
