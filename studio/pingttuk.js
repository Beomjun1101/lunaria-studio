import {clamp,ease,express,rest} from './physics.js';
import {paintPingFace} from './ping-face.js';

// All coordinates in the portrait are measured in the 1378 × 1142 head
// space. Each sheet was unpacked only once, before packaging the model.
export const pingPaths={
  pinkBase:'pingttuk/base',pinkFront:'pingttuk/front',pinkBack:'pingttuk/back',
  pinkSideL:'pingttuk/side-l',pinkSideR:'pingttuk/side-r',pinkBraid:'pingttuk/braid',
  pinkBowL:'pingttuk/bow-l',pinkBowR:'pingttuk/bow-r',pinkTieBow:'pingttuk/tie-bow',
  pinkSkin:'pingttuk/skin',pinkTop:'pingttuk/shirt',pinkSleeve:'pingttuk/sleeve'
};

function layer(w,h){
  const c=document.createElement('canvas');
  c.width=w;c.height=h;
  return c.getContext('2d');
}
function collar(){
  const c=layer(268,106);
  const silk=c.createLinearGradient(6,0,262,0);
  for(const [at,color] of [[0,'#2f1d34'],[.23,'#4e3c50'],[.57,'#634b60'],[.88,'#452f48'],[1,'#2f1d34']])
    silk.addColorStop(at,color);
  c.fillStyle=silk;c.strokeStyle='#3e1f37';c.lineWidth=3;
  const strip=new Path2D('M9 7 Q134 41 259 7 L260 62 Q134 95 8 62Z');
  c.fill(strip);c.stroke(strip);
  c.fillStyle='#fbb2c7';c.strokeStyle='#864969';
  const heart=new Path2D('M134 52 C120 30 94 59 134 81 C174 59 148 30 134 52Z');
  c.fill(heart);c.stroke(heart);
  return c.canvas;
}

function armSkin(upper){
  const c=layer(172,512);
  const path=new Path2D(upper?
    'M18 85 Q10 4 86 4 Q162 4 154 85 L139 440 C135 508 37 508 33 440Z':
    'M57 -8 C54 107 27 269 30 373 C31 450 39 499 86 499 C133 499 141 450 142 373 C145 269 118 107 115 -8');
  const g=c.createLinearGradient(25,0,147,0);
  for(const [at,color]of [[0,'#efbcc8'],[.14,'#fedde0'],[.52,'#ffebea'],[.83,'#ffe3e3'],[1,'#e8b3c4']])
    g.addColorStop(at,color);
  c.fillStyle=g;c.lineWidth=3;c.fill(path);
  const rim=c.createLinearGradient(0,0,0,512);
  rim.addColorStop(0,'#955466');rim.addColorStop(upper?.84:.75,'#955466');
  rim.addColorStop(upper?.96:.855,'#95546600');
  c.strokeStyle=rim;c.stroke(path);
  c.globalCompositeOperation='destination-in';
  const blend=c.createLinearGradient(0,0,0,512);
  blend.addColorStop(0,upper?'#fff':'#fff0');blend.addColorStop(.047,'#fff');
  if(upper){blend.addColorStop(.81,'#fff');blend.addColorStop(.94,'#fff0');}
  c.fillStyle=blend;c.fillRect(0,0,172,512);
  return c.canvas;
}

// Sheet 002 shows the openings as if the shirt were empty. The neck,
// waist and arms must pass through them on a dressed character.
function tailor(parts){
  const shirt=parts.pinkTop;
  const rear=layer(454,340),front=layer(454,340),tie=layer(88,162);
  const panel=new Path2D('M84 0H373L372 53Q338 110 345 222L356 316H92L110 225Q122 102 84 48Z');
  const hem='M101 300 C125 279 150 281 180 284 C211 285 245 282 278 281 S333 282 354 300';
  const neckline='M190 55 Q229 46 268 55';
  // Keep both the inside of the collar and the turned-up hem behind
  // the skin. Use the same UV frame as the front, even during a turn.
  rear.clip(panel);
  rear.clip(new Path2D('M160 0H297V68H160Z M90 265H360V308H90Z'));
  rear.drawImage(shirt,0,0);
  parts.pinkLining=rear.canvas;

  front.clip(panel);
  front.clip(new Path2D(hem+' L393 0 H279 Q278 21 268 55 Q229 46 190 55 Q181 23 179 0 H65Z'));
  front.drawImage(shirt,0,0);
  // Fill the small section of linen behind the independently moving tie.
  const fold=front.createLinearGradient(185,0,270,0);
  fold.addColorStop(0,'#faf6ff');fold.addColorStop(.54,'#e8dff5');fold.addColorStop(1,'#fbf6fe');
  front.fillStyle=fold;
  front.fill(new Path2D('M212 184 Q229 178 247 184 C270 215 277 251 261 287H193 C179 250 187 218 212 184Z'));
  front.strokeStyle='#755273';front.lineWidth=1.8;
  front.stroke(new Path2D(hem));front.stroke(new Path2D(neckline));
  parts.pinkTop=front.canvas;
  tie.translate(-184,-178);
  tie.clip(new Path2D('M214 183 Q229 176 245 183 C259 201 271 237 267 258 Q263 282 225 340 Q189 280 187 257 C185 236 195 207 214 183Z'));
  tie.drawImage(shirt,0,0);
  parts.pinkTie=tie.canvas;

  const body=layer(327,436);
  body.clip(new Path2D('M119 0H207L207 38Q209 48 237 65L249 76L290 436H38L77 76L90 65Q117 48 119 38Z'));
  body.drawImage(parts.pinkSkin,0,0);
  body.globalCompositeOperation='source-atop';
  const cast=body.createLinearGradient(0,255,0,287);
  cast.addColorStop(0,'#ab536124');cast.addColorStop(.26,'#a44b644d');cast.addColorStop(1,'#b46a7300');
  body.fillStyle=cast;body.fillRect(0,255,327,32);
  parts.pinkSkin=body.canvas;
}

const faceRect=[222,20,960,1080];
const back=[100,38,1204,1188],front=[64,5,1252,1115];
const sides=[[46,143,435,991],[923,143,435,991]];
const bows=[[161,97,284,276],[953,97,284,276]];

export function makePingttuk(parts){
  // Trim the separate neck from the labeled face. The neck under the
  // jaw moves with the shirt instead and never enters the facial texture.
  const base=layer(390,446);
  base.beginPath();base.moveTo(0,0);base.lineTo(390,0);base.lineTo(390,392);
  base.lineTo(257,415);base.bezierCurveTo(228,429,206,444,195,444);
  base.bezierCurveTo(181,444,155,428,132,415);base.lineTo(0,392);
  base.closePath();base.clip();base.drawImage(parts.pinkBase,0,0);
  const cast=layer(525,405);
  cast.drawImage(parts.pinkFront,0,0);
  cast.globalCompositeOperation='source-in';
  const tone=cast.createRadialGradient(264,242,53,264,242,200);
  tone.addColorStop(0,'#ab416947');tone.addColorStop(.58,'#bd486740');tone.addColorStop(1,'#ae416500');
  cast.fillStyle=tone;cast.fillRect(0,0,525,405);
  parts.pinkShadow=cast.canvas;
  parts.pinkCollar=collar();
  parts.pinkUpper=armSkin(true);
  parts.pinkLower=armSkin(false);
  // Cover the sleeve seam when the elbow is lifted. The lower arm is a
  // separate articulated piece and does not inherit the cuff's rotation.
  const cap=layer(122,143);
  cap.clip(new Path2D('M0 0H122V143L102 138 Q60 113 0 93Z'));
  cap.drawImage(parts.pinkSleeve,0,0);
  parts.pinkCap=cap.canvas;
  tailor(parts);
  const [x,y,w,h]=faceRect;
  function face(c,p,rig,shape){
    c.save();c.clearRect(0,0,c.canvas.width,c.canvas.height);
    c.scale(c.canvas.width/w,c.canvas.height/h);c.translate(-x,-y);
    c.drawImage(base.canvas,254,52,896,1038);
    c.globalCompositeOperation='source-atop';
    paintPingFace(c,p,rig,shape);
    c.restore();
    return c.canvas;
  }
  const skin=layer(640,720);
  parts.pinkFace=skin.canvas;
  let preview;
  function thumbnail(target,style,shape,settings={}){
    target.width=target.height=200;
    const ctx=target.getContext('2d');
    ctx.translate(100,104);
    ctx.scale(.162*(shape?.width||1),.162*(shape?.height||1));
    ctx.translate(-702,-583);
    ctx.drawImage(parts.pinkBraid,887,783,460,1660);
    ctx.drawImage(parts.pinkBack,...back);
    ctx.drawImage(parts.pinkSideL,...sides[0]);ctx.drawImage(parts.pinkSideR,...sides[1]);
    preview??=layer(416,468);
    const p=typeof style==='string'?express(rest,style):{...rest,...style};
    ctx.drawImage(face(preview,p,null,shape),...faceRect);
    ctx.drawImage(parts.pinkShadow,front[0],front[1]+16,front[2],front[3]);
    ctx.drawImage(parts.pinkFront,...front);
    if(settings.accessory!==0&&settings.accessory!==2){
      ctx.drawImage(parts.pinkBowL,...bows[0]);ctx.drawImage(parts.pinkBowR,...bows[1]);
    }
  }
  return {paint:(p,rig,shape)=>face(skin,p,rig,shape),thumbnail};
}

// Head mesh input outside its authored range is extended along the skull's
// tangent. This keeps the tapered hair tips continuous on a deep nod.
function projectHead(head,rig,x,y,jaw=false){
  const u=clamp(x,0,1378),v=clamp(y,0,1142);
  const p=head(u,v,false,jaw);
  if(x!==u||y!==v){
    p.x+=.526*(rig.cos*(x-u)-rig.sin*(y-v));
    p.y+=.526*(rig.sin*(x-u)+rig.cos*(y-v));
  }
  return p;
}

export function drawPingttuk(draw,rig,head,foreground){
  const {settings:s}=rig;
  const accessories=s.accessory!==0&&s.accessory!==2;
  function hair(key,[x,y,w,h],motion,shadow=0){
    draw(key,20,24,(u,v)=>{
      const p=projectHead(head,rig,x+w*u,y+h*v+shadow);
      const d=motion.offset(u,v);
      return {x:p.x+d.x,y:p.y+d.y};
    });
  }
  if(!foreground){
    drawRearBraid(draw,rig,head,accessories);
    hair('pinkBack',back,rig.pingBack);
    hair('pinkSideL',sides[0],rig.pingSide[0]);
    hair('pinkSideR',sides[1],rig.pingSide[1]);
    return;
  }
  const shirt=(u,v)=>rig.torso(552+(u-.502)*861,633+646*v);
  draw('pinkLining',24,18,shirt);
  draw('pinkSkin',20,30,(u,v)=>{
    const neck=1-ease((v-.09)/.095);
    return rig.frame(552+(u-.498)*(672-94*neck),549+v*1036+13*neck);
  });
  draw('shadow',8,6,(u,v)=>rig.frame(552+(u-.5)*135,564+v*90));
  draw('pinkTop',36,36,shirt);
  const tieSwing=clamp(rig.waist.angle(),-.4,.4)*s.dress/70;
  draw('pinkTie',8,16,(u,v)=>{
    const p=shirt((184+88*u)/454,(178+162*v)/340);
    p.x+=tieSwing*128*ease(v);
    return p;
  });
  if(s.accessory!==0){
    draw('pinkCollar',12,5,(u,v)=>rig.frame(552+(u-.5)*144,607+v*29));
  }

  draw('pinkFace',36,36,(u,v)=>projectHead(head,rig,faceRect[0]+u*faceRect[2],faceRect[1]+v*faceRect[3],true));
  hair('pinkShadow',front,rig.pingHair,16);
  hair('pinkFront',front,rig.pingHair);
  if(accessories)for(const [i,key] of ['pinkBowL','pinkBowR'].entries()){
    const [x,y,w,h]=bows[i];
    const a=rig.pin[i].angle()*(s.jewels/72)*(s.hairpin/65)*.38;
    draw(key,8,10,(u,v)=>{
      const p=projectHead(head,rig,x+w*u,y+h*v);
      p.x+=a*77*(v-.28);
      p.y-=a*38*(u-.5);
      return p;
    });
  }
}

function drawRearBraid(draw,rig,head,accessories){
  // Start at the nape, pass behind the left shoulder and let the
  // free end swing just outside the arm. Never change depth on a turn.
  const s=rig.settings;
  const root=projectHead(head,rig,...rig.profile.roots.braid);
  const shoulder=rig.frame(...rig.profile.arms.right);
  function braid(v){
    const d=rig.braidOffset(v);
    const t=ease(v/.62);
    return {x:root.x+(shoulder.x+85-root.x)*t-60*ease((v-.66)/.34)+d.x,
      y:root.y+990*v+d.y};
  }
  draw('pinkBraid',10,34,(u,v)=>{
    const p=braid(v);
    return {x:p.x+(u-.409)*287,y:p.y};
  });
  if(accessories){
    const pivot=braid(.70);
    const lean=clamp((braid(.76).x-braid(.64).x)/116,-.64,.64);
    const a=lean+rig.pendant.angle()*.26*(s.jewels/72)*(s.earrings/75);
    const sin=Math.sin(a),cos=Math.cos(a);
    draw('pinkTieBow',6,8,(u,v)=>{
      const x=(u-.51)*228,y=(v-.235)*242;
      return {x:pivot.x+cos*x+sin*y,y:pivot.y+cos*y-sin*x};
    });
  }
}

export function pingArm(draw,key,cols,rows,project,alpha){
  if(key!=='sleeve')return draw(key,cols,rows,project,alpha);
  if(rows===10){
    draw('pinkUpper',5,12,(u,v)=>project(u,.36+.63*v),alpha);
    draw('pinkCap',6,9,(u,v)=>project(.5+(u-.38)*1.55,.84*v-.031),alpha);
  }else draw('pinkLower',6,16,(u,v)=>project(u,v*1.03-.03),alpha);
}
