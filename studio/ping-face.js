import {avatars} from './avatars.js';
import {cubic} from './face.js';
import {clamp,ease,lerp} from './physics.js';
import {paintFeature} from './proportions.js';

function oval(c,x,y,w,h,color){
  c.beginPath();
  c.ellipse(x,y,w,h,0,0,Math.PI*2);
  c.fillStyle=color;
  c.fill();
}

function glow(c,x,y,w,h,color,alpha){
  c.save();
  c.translate(x,y);c.scale(w,h);
  c.globalAlpha*=alpha;
  const shade=c.createRadialGradient(0,0,0,0,0,1);
  shade.addColorStop(0,color);
  shade.addColorStop(1,color+'00');
  c.fillStyle=shade;c.fillRect(-1,-1,2,2);
  c.restore();
}

// The cornea travels as one piece behind the eyelids. Its reflections face
// the same light source on both sides of the mirror.
function iris(c,p,sign,yaw,wide,open){
  const gaze=Math.tanh(p.gazeX*1.32);
  const dx=sign*(16*gaze+2*yaw*(1-Math.abs(gaze)));
  const dy=9*Math.tanh(p.gazeY*1.24)*(1-.25*gaze*gaze);
  c.save();
  c.translate(3+dx,-1+dy);
  c.scale(sign*(1-.13*wide),1-.13*wide);
  const jewel=c.createLinearGradient(0,-59,0,59);
  jewel.addColorStop(0,'#271335');
  jewel.addColorStop(.28,'#5c2a76');
  jewel.addColorStop(.54,'#9548a3');
  jewel.addColorStop(.8,'#dd86dc');
  jewel.addColorStop(1,'#ffdcf3');
  oval(c,0,0,57,62,jewel);
  c.lineWidth=4.5;c.strokeStyle='#502444';c.stroke();
  c.clip();
  glow(c,0,49,48,43,'#ffe3fa',.84);
  oval(c,0,41,26,17,'#ffe8ff56');
  for(const side of [-1,1]){
    oval(c,side*38,23,4.8,8,'#ffe5fc45');
    oval(c,side*28,32,2.9,5.5,'#fff0ff70');
  }
  // Narrow violet pupil with a translucent pink core, independent of the
  // lashes, expression and the silhouette of the underlying face.
  const pupil=c.createLinearGradient(0,-24,0,19);
  pupil.addColorStop(0,'#300e46');pupil.addColorStop(.7,'#713073');pupil.addColorStop(1,'#b151a1');
  oval(c,0,-3,12,22,pupil);
  oval(c,1,-2,8.4,18,'#d877d15e');
  c.globalAlpha*=ease(open/.55);
  c.translate(-21-.2*dx,-21-.3*dy);
  glow(c,0,0,18,17,'#ffc7fc',.42);
  c.beginPath();c.moveTo(0,-9);
  c.quadraticCurveTo(2,-2,10,0);c.quadraticCurveTo(2,2,0,9);
  c.quadraticCurveTo(-2,2,-10,0);c.quadraticCurveTo(-2,-2,0,-9);
  c.fillStyle='#fff8ff';c.fill();
  oval(c,14,-3,3.5,3.2,'#fffafa');
  oval(c,53,11,4.5,5,'#ffd4ffa0');
  c.restore();
}

function eye(c,p,index,yaw,sign){
  const key=index?'R':'L';
  const shut=clamp(p['closed'+key]);
  const wink=ease((shut-p[index?'closedL':'closedR']-.12)/.82);
  const joy=clamp(p.joy||0);
  const smile=clamp(p.smile),wide=clamp(p.wide);
  const brow=p['brow'+key];
  const bend=p.frown*clamp(brow*2,-1,1);
  const {eyes,face}=avatars.pingttuk;
  const x=index?eyes.right:eyes.left;
  c.save();
  c.translate(x,eyes.y);
  c.scale(sign,1);
  c.save();
  c.translate(0,face['brow'+key][1]-eyes.y-24*brow+7*wink);
  c.rotate(-.24*bend-.05*brow+.03*smile);
  c.beginPath();c.moveTo(-90,10);
  c.bezierCurveTo(-42,-19,21,-18,74,-1);
  c.quadraticCurveTo(80,4,72,5);
  c.bezierCurveTo(14,-7,-40,-9,-90,10);
  c.fillStyle='#af506e';c.fill();
  c.restore();

  // Both edges of the aperture meet at a common cubic. A deliberate wink
  // lifts only the closed side. A normal blink settles below the eye centre.
  const open=1-shut;
  const squeeze=1-(1-wink)*(1-joy);
  const fold=27-57*squeeze;
  const outer=lerp(-23+5*p.frown,7-10*squeeze,shut)-6*wide*open;
  const inner=lerp(-3+4*p.frown,12-4*squeeze,shut);
  const a=lerp(-53-39*wide+6*smile,fold,shut);
  const b=lerp(-55-31*wide+4*smile,fold-4,shut);
  const d=lerp(85+13*wide-10*smile,fold,shut);
  const e=lerp(64+19*wide-7*smile,fold-4,shut);
  const ox=-78+24*shut,ix=72-29*shut;
  function upper(){
    c.moveTo(-100,outer);c.bezierCurveTo(-54,a,43,b,96,inner);
  }
  function lower(){c.bezierCurveTo(ix,e,ox,d,-100,outer);}
  c.lineJoin='round';
  const shadow=c.createLinearGradient(-110,0,102,0);
  shadow.addColorStop(0,'#c53b6800');shadow.addColorStop(.23,'#c53b6828');
  shadow.addColorStop(.7,'#c53b681e');shadow.addColorStop(1,'#c53b6800');
  c.beginPath();upper();
  c.strokeStyle=shadow;c.lineWidth=40-15*shut;c.stroke();
  if(open>.002){
    c.save();
    c.beginPath();upper();lower();c.closePath();c.clip();
    const sclera=c.createRadialGradient(0,15,23,0,5,110);
    sclera.addColorStop(0,'#fffdfd');sclera.addColorStop(.57,'#fff8fd');sclera.addColorStop(1,'#d3b1cd');
    c.fillStyle=sclera;c.fillRect(-103,-89,205,185);
    iris(c,p,sign,yaw,wide,open);
    c.lineCap='round';
    c.beginPath();upper();c.lineWidth=35;c.strokeStyle='#37083420';c.stroke();
    c.lineWidth=16;c.strokeStyle='#320d2c3f';c.stroke();
    c.restore();
    c.save();
    c.globalAlpha*=ease(open/.39);
    c.beginPath();c.moveTo(96,inner);lower();
    c.lineWidth=3;c.strokeStyle='#ae527696';c.stroke();
    for(const t of [.13,.22]){
      const x=cubic(t,-100,ox,ix,96),y=cubic(t,outer,d,e,inner);
      c.beginPath();c.moveTo(x-3,y-2);c.quadraticCurveTo(x-3,y+3,x-13,y+6);
      c.quadraticCurveTo(x-3,y+7,x+4,y+2);c.fillStyle='#984069bd';c.fill();
    }
    c.restore();
  }
  // The broad brush stroke tapers towards the nose and splits into two
  // short points at the temple. All roots follow the same moving lid.
  const thickness=19-5*shut+3*squeeze;
  const edge=outer-thickness;
  c.beginPath();c.moveTo(-78,edge-10);
  c.bezierCurveTo(-47,a-36,18,b-30,64,inner-30);
  c.lineWidth=2.5;c.strokeStyle='rgba(181,73,107,'+(.22+.34*open)+')';c.stroke();
  const line=c.createLinearGradient(-130,0,96,0);
  line.addColorStop(0,'#7d3455');line.addColorStop(.24,'#321127');
  line.addColorStop(.68,'#240d26');line.addColorStop(1,'#7c3759');
  c.beginPath();upper();
  c.bezierCurveTo(40,b-thickness*.68,-53,a-thickness*1.38,-105,edge);
  c.quadraticCurveTo(-115,edge+3,-130,edge-2);
  c.quadraticCurveTo(-120,edge+11,-104,outer+3);
  c.quadraticCurveTo(-104,outer+10,-109,outer+18);
  c.quadraticCurveTo(-96,outer+11,-91,outer-4*open);
  c.closePath();c.fillStyle=line;c.fill();
  const root=cubic(.13,edge,a-thickness*1.38,b-thickness*.68,inner);
  c.beginPath();c.moveTo(-89,root+6);
  c.quadraticCurveTo(-97,root,-106,root-13);
  c.quadraticCurveTo(-87,root,-69,root+1);
  c.fill();
  c.restore();
}

function mouth(c,p){
  const jaw=clamp(p.jaw),smile=clamp(p.smile),round=ease(p.round);
  const puff=ease(p.puff||0)*(1-ease(jaw/.36)),joy=clamp(p.joy||0);
  const speech=ease(jaw/.47);
  const w=lerp(lerp(40+23*smile+17*speech,30+26*jaw,round),31,puff);
  const h=jaw*(171-48*jaw)+29*joy*ease(jaw/.32)*(1-ease((jaw-.4)/.42));
  const curve=(smile*11-10*p.frown)*(1-round*.85)*(1-puff);
  const rim=-curve-h*.18*(1-round);
  const span=w*lerp(.65+.23*ease(jaw/.28),1,round);
  const top=(curve*.55-h*.42-rim*.25)/.75;
  const bottom=top+h/.75;
  c.save();
  c.translate(...avatars.pingttuk.face.mouth);
  c.translate(0,6*jaw-4*joy-4*puff);
  glow(c,0,curve*.55+h*.58+4,w*.68,9,'#ec658b',.21);
  function edge(y,dir){
    if(!puff)return c.bezierCurveTo(dir*span,y,-dir*span,y,-dir*w,rim);
    // Split at the midpoint so both lips share the same small peak as the
    // cheeks fill. The two arcs rejoin the unsplit curve at zero pressure.
    const dx=dir*(w+span)/2,mid=.25*rim+.75*y;
    const edgeY=(rim+y)/2+9*puff,inside=mid+8*puff;
    c.bezierCurveTo(dx,edgeY,dx/2,inside,0,mid-5*puff);
    c.bezierCurveTo(-dx/2,inside,-dx,edgeY,-dir*w,rim);
  }
  function lips(){
    c.beginPath();c.moveTo(-w,rim);
    edge(top,-1);edge(bottom,1);
    c.closePath();
  }
  lips();
  const inside=c.createLinearGradient(0,-h*.42-1,0,h*.54+1);
  inside.addColorStop(0,'#852240');inside.addColorStop(.34,'#c74469');
  inside.addColorStop(1,'#ff91a2');
  c.fillStyle=inside;c.fill();
  c.save();c.clip();
  if(jaw>0){
    oval(c,0,h*.54,w*.92,h*.69,'#ff889f');
    glow(c,0,h*.45,w*.88,h*.42,'#ffcfcc',.52);
    // One upper canine on her own left (viewer's right). Follow the lip
    // at a positive x and clip the whole tooth inside the moving opening.
    const root=cubic(.735,-w,-span,span,w);
    const y=cubic(.735,rim,top,top,rim)+puff*cubic(.47,-5,8,9,0);
    const size=Math.min(1,h/30);
    c.save();c.translate(root,y);c.scale(size,size);
    c.beginPath();c.moveTo(-14,-9);
    c.quadraticCurveTo(-10,10,2,24);
    c.quadraticCurveTo(6,12,14,-9);
    c.closePath();c.fillStyle='#fff9fc';c.fill();
    c.lineWidth=2.8;c.strokeStyle='#883852';c.stroke();
    c.restore();
  }
  c.restore();
  c.lineWidth=4.2-.95*jaw;c.lineJoin='round';
  c.strokeStyle='#92344e';
  lips();c.stroke();
  c.restore();
}

// Feature coordinates live on the 1378 × 1142 head mesh. The caller owns
// its skin and occlusion mask, and applies yaw and roll once to the mesh.
export function paintPingFace(c,p,rig=null,shape=null){
  const {eyes,face}=avatars.pingttuk;
  const yaw=rig?.yaw??p.yaw;
  const puff=ease(p.puff||0),blush=clamp(p.blush||0);
  for(let i=0;i<2;i++){
    const sign=i?-1:1;
    const x=i?eyes.right:eyes.left;
    const lift=11*(p.joy||0)+6*p.smile;
    const cheekY=eyes.y+93-lift+22*puff;
    glow(c,x-15*sign,cheekY,124+10*puff,71+18*puff,'#ff6185',.23+.27*blush+.10*puff);
    if(blush>.02){
      c.save();c.globalAlpha*=blush*.53;
      c.lineWidth=2.3;c.strokeStyle='#e75c78';
      c.beginPath();
      for(let j=-2;j<=2;j++){
        const left=x-15*sign+j*17;
        c.moveTo(left-8,cheekY+11);c.lineTo(left+7,cheekY-9);
      }
      c.stroke();c.restore();
    }
    if(puff)glow(c,x,cheekY+17,64,23,'#fffafb',.46*puff);
    if(shape)paintFeature(c,x,eyes.y,shape.eyeX,shape.eyeY,
      -sign*(eyes.right-eyes.left)*.5*(shape.gap-1),()=>eye(c,p,i,yaw,sign));
    else eye(c,p,i,yaw,sign);
  }
  const [x,y]=face.nose;
  glow(c,x-10*yaw,y+5,21,17,'#d27280',.22+.14*Math.abs(yaw));
  oval(c,x,y+3,2.9,6,'#ae5466a3');
  oval(c,x-4,y-6,4.2,4.6,'#fff9f8cf');
  if(shape)paintFeature(c,...face.mouth,shape.mouthX,shape.mouthY,0,()=>mouth(c,p));
  else mouth(c,p);
}
