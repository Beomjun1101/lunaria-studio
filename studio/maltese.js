import {clamp,ease,express,rest} from './physics.js';
import {puppyEye,puppyMouth} from './puppy-face.js';

// Horizontal distance from the face centre to the inner ear edge.
const earInset=150,earWidth=208;
const earX=side=>side?earInset:-earInset-earWidth;

export const maltesePaths=Object.fromEntries(
  'long lip knit lace pad cuff skin eyes chestnut ruby fringe left right blink'.split(' ').map(k=>[k,'maltese/'+k])
);

// The chestnut lock is dyed into the fringe. A small region of that same
// mesh can bend, with zero influence at the parting and on the face frame.
export function lockWeight(u,v){
  const tip=ease((v-.14)/.4)*ease((.70-v)/.13);
  const centre=.27+.16*(1-ease((v-.085)/.35));
  return tip*ease(1-Math.abs(u-centre)/.105);
}

// Coordinates are local to the face. Both eyelid halves follow the
// same projection as the cheeks, even at maximum yaw.
export function makeMaltese(parts){
  // The long-hair sheet has a face cutout for the original head pose.
  // Carry the shaded inner strands across that opening on the same mesh
  // so the lining cannot drift away from the hair as the neck turns.
  const back=document.createElement('canvas');
  const source=parts.long;
  back.width=source.width;
  back.height=source.height;
  const hair=back.getContext('2d');
  hair.save();
  hair.scale(back.width/760,back.height/1004);
  hair.beginPath();
  hair.ellipse(380,327,178,192,0,0,2*Math.PI);
  hair.clip();
  hair.drawImage(source,310*back.width/760,498*back.height/1004,
    140*back.width/760,318*back.height/1004,202,135,356,384);
  const shade=hair.createLinearGradient(0,270,0,494);
  shade.addColorStop(0,'rgba(77,48,68,.32)');
  shade.addColorStop(1,'rgba(77,48,68,.12)');
  hair.fillStyle=shade;
  hair.fillRect(202,135,356,384);
  hair.restore();
  hair.drawImage(source,0,0);
  hair.globalCompositeOperation='source-atop';
  const ends=hair.createLinearGradient(0,back.height*.52,0,back.height);
  ends.addColorStop(0,'rgba(243,197,190,0)');
  ends.addColorStop(.65,'rgba(244,172,167,.10)');
  ends.addColorStop(1,'rgba(187,150,212,.18)');
  hair.fillStyle=ends;
  hair.fillRect(0,0,back.width,back.height);
  parts.long=back;

  // The lace, bow and bell share an image. Anchor the ribbon at its
  // knot, keeping the rigid metal on its own pendulum.
  const lace=parts.lace;
  for(const [key,region] of [['collar',[0,0,320,97]],['bow',[114,71,92,75]],['bell',[139,97,42,50]]]){
    const [x,y,w,h]=region;
    const part=document.createElement('canvas');
    part.width=w;part.height=h;
    const c=part.getContext('2d');
    c.translate(-x,-y);
    if(key==='bell'){
      c.beginPath();c.ellipse(160,131,18.8,18.6,0,0,2*Math.PI);
      c.rect(152,98,16,22);c.clip();
    }
    c.drawImage(lace,0,0);
    if(key==='bow'){
      c.clearRect(0,0,320,96);
      c.globalCompositeOperation='destination-out';
      c.beginPath();c.ellipse(160,131,18.6,18.6,0,0,2*Math.PI);
      c.rect(152,98,16,22);c.fill();
    }
    parts[key]=part;
  }

  // Reflected peach light from the shoulders. At the centre of the
  // face the base is (248,234,228) and the sweater's skin is (251,222,206).
  // Match those midtones before adding live blush, eyes or mouth.
  const lit=document.createElement('canvas');
  lit.width=430;lit.height=505;
  const light=lit.getContext('2d');
  light.drawImage(parts.skin,0,0,430,505);
  light.globalCompositeOperation='source-atop';
  const bounce=light.createLinearGradient(0,0,0,505);
  bounce.addColorStop(0,'rgba(255,194,150,.19)');
  bounce.addColorStop(.6,'rgba(255,192,150,.27)');
  bounce.addColorStop(1,'rgba(255,192,150,.28)');
  light.fillStyle=bounce;
  light.fillRect(0,0,430,505);
  // Bake soft form shadows into the skin once. Source-atop preserves the
  // existing antialiasing at the jaw and the original skin midtones.
  const glow=(x,y,w,h,rgb,alpha)=>{
    light.save();
    light.translate(x,y);light.scale(w,h);
    const g=light.createRadialGradient(0,0,0,0,0,1);
    g.addColorStop(0,'rgba('+rgb+','+alpha+')');
    g.addColorStop(.5,'rgba('+rgb+','+alpha*.37+')');
    g.addColorStop(1,'rgba('+rgb+',0)');
    light.fillStyle=g;light.fillRect(-1,-1,2,2);
    light.restore();
  };
  const edge=light.createRadialGradient(215,315,90,215,276,228);
  edge.addColorStop(0,'rgba(170,75,62,0)');
  edge.addColorStop(.68,'rgba(172,78,67,.04)');
  edge.addColorStop(1,'rgba(149,65,56,.20)');
  light.fillStyle=edge;light.fillRect(0,0,430,505);
  for(const side of [-1,1]){
    glow(215+side*99,228,105,66,'162,77,74',.15);
    glow(215+side*104,321,56,25,'255,250,231',.32);
  }
  glow(223,347,19,36,'199,98,68',.16);
  glow(215,359,19,10,'177,88,71',.20);
  glow(210,321,13,36,'255,249,230',.38);
  glow(215,424,28,8,'180,79,65',.16);
  glow(215,452,58,24,'255,244,222',.35);
  parts.litSkin=lit;
  const face=document.createElement('canvas');
  face.width=500;
  face.height=540;
  const ctx=face.getContext('2d');
  function paint(p){
    ctx.clearRect(0,0,500,540);
    ctx.drawImage(parts.litSkin,35,20);
    // Turn the light across the cheeks without recolouring the eyes.
    if(Math.abs(p.yaw)>.01){
      ctx.save();
      ctx.globalCompositeOperation='source-atop';
      ctx.globalAlpha=Math.min(1,Math.abs(p.yaw));
      const cast=ctx.createLinearGradient(p.yaw>0?40:460,0,p.yaw>0?460:40,0);
      cast.addColorStop(0,'rgba(149,62,54,.16)');
      cast.addColorStop(.6,'rgba(206,105,86,0)');
      cast.addColorStop(1,'rgba(255,243,219,.13)');
      ctx.fillStyle=cast;ctx.fillRect(0,0,500,540);
      ctx.restore();
    }
    puppyEye(ctx,parts,p,0);
    puppyEye(ctx,parts,p,1);
    puppyMouth(ctx,parts,p);
  }
  function thumbnail(target,style){
    target.width=target.height=200;
    const c=target.getContext('2d');
    paint(express(rest,style));
    c.scale(.31,.31);
    c.translate(322,85);
    c.drawImage(parts.long,-510,-96,1020,1190);
    c.drawImage(face,-250,0);
    c.drawImage(parts.fringe,-280,-79,560,598);
    c.drawImage(parts.left,earX(0),-33,earWidth,295);
    c.drawImage(parts.right,earX(1),-33,earWidth,295);
  }
  return {face,paint,thumbnail};
}

export function drawMaltese(draw,rig,head,front,garment){
  if(!front){
    draw('long',32,48,(u,v)=>rig.shortHair(u,v));
    return;
  }
  // Preserve the fitted collar at the shoulder roots. Ease the heavier
  // cable knit outwards underneath the fold, away from the waist.
  draw('knit',36,56,(u,v)=>{
    const width=770+24*ease((v-.13)/.07)-52*ease((v-.265)/.14);
    const rib=ease((v-.205)/.14)*ease((.57-v)/.21);
    // Carry the cable pattern over the rounded fold. Leave the upper
    // lace, centre bow and sleeve overlap fixed to the torso.
    const across=2*u-1;
    const drape=ease((v-.22)/.13)*ease((.505-v)/.12)
      *ease((.95-Math.abs(across))/.3);
    const curve=drape*Math.sin(across*Math.PI);
    return rig.torso(552+(u-.5)*width+curve*10+drape*rig.chestYaw*12,
      535+1330*v+22*rib+drape*10*across**2);
  });
  garment?.(rig);
  if(rig.settings.accessory!==0){
    const swing=rig.pendant.angle()*rig.settings.jewels/72;
    draw('collar',12,6,(u,v)=>rig.frame(444+216*u,615+58*v));
    draw('bow',8,8,(u,v)=>rig.frame(521+62*u+Math.sin(swing)*5*v*v,657.5+45*v));
    if(rig.settings.accessory!==2){
      const root=rig.frame(...rig.profile.pendant);
      const a=clamp(swing*1.6,-.52,.52)*rig.settings.hairpin/65;
      draw('bell',2,3,(u,v)=>({
        x:root.x+(u-.5)*28*Math.cos(a)+30*v*Math.sin(a),
        y:root.y+30*v*Math.cos(a)-(u-.5)*28*Math.sin(a)
      }));
    }
  }
  const project=(x,y)=>{
    const v=925+(y-427)/.526;
    const pt=head(702+x/.526,Math.max(0,v));
    const dy=Math.min(0,v)*.526;
    return {x:pt.x-rig.sin*dy,y:pt.y+rig.cos*dy};
  };
  // Move each eye with its socket, but keep the iris circular. Blend
  // out the local rigid transform before the nose, cheek and brow.
  const sockets=[project(-92,296),project(92,296)];
  draw('dogFace',40,40,(u,v)=>{
    const x=500*u-250,y=540*v;
    const cheek=ease((y-291)/68)*ease((465-y)/54)*ease(Math.abs(x)/124);
    const smile=rig.pose.smile+rig.pose.joy*.45;
    const pt=project(x+cheek*smile*x*.018,y-cheek*smile*6);
    const dx=x-(x<0?-92:92),dy=y-296;
    const width=Math.abs(x)>92?158:91;
    const weight=ease((width-Math.abs(dx))/(width-50))*ease((148-Math.abs(dy))/96);
    if(weight){
      const center=sockets[x<0?0:1];
      pt.x+=weight*(center.x+dx*rig.cos-dy*rig.sin-pt.x);
      pt.y+=weight*(center.y+dy*rig.cos+dx*rig.sin-pt.y);
    }
    return pt;
  });
  const gain=Math.tanh(rig.settings.front*rig.settings.sway/5900);
  draw('fringe',28,32,(u,v)=>{
    const x=560*u-280,y=598*v-79;
    const pt=rig.fringePoint(x,y,project(x,y));
    const weight=lockWeight(u,v);
    if(!weight)return pt;
    const tail=rig.extension.offset(clamp((v-.085)/.47),gain);
    return {x:pt.x+weight*4*Math.tanh(tail.x/40),y:pt.y+weight*1.5*Math.tanh(tail.y/23)};
  });
  for(const [i,key] of ['left','right'].entries()){
    const side=i?1:-1;
    const ear=rig.ears[i]*rig.settings.earrings/75;
    const swing=(rig.earSwing?.[i]??0)*rig.settings.earrings/75+ear*side;
    draw(key,10,16,(u,v)=>{
      const x=earX(i)+earWidth*u;
      const pt=project(clamp(x,-340,340),295*v-33);
      const extra=x-clamp(x,-340,340);
      return {x:pt.x+extra*rig.cos+Math.sin(swing)*68*v*v+side*ear*v*12,
        y:pt.y+extra*rig.sin-15*(1-Math.cos(swing))*v-ear*108*v*v};
    });
  }
}
