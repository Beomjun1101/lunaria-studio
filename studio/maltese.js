import {clamp,ease,express,rest} from './physics.js';
import {puppyEye,puppyMouth,socketX,socketY} from './puppy-face.js';

// Horizontal distance from the face centre to the inner ear edge.
const earInset=150,earWidth=208;
const earX=side=>side?earInset:-earInset-earWidth;

export const maltesePaths=Object.fromEntries(
  'lip knit lace pad cuff skin eyes chestnut ruby fringe left right blink'.split(' ').map(k=>[k,'maltese/'+k])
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
export function makeMaltese(parts,software=false){
  const context={willReadFrequently:software};
  // The lace, bow and bell share an image. Anchor the ribbon at its
  // knot, keeping the rigid metal on its own pendulum.
  const lace=parts.lace;
  for(const [key,region] of [['collar',[0,0,320,97]],['bow',[114,71,92,75]],['bell',[139,97,42,50]]]){
    const [x,y,w,h]=region;
    const part=document.createElement('canvas');
    part.width=w;part.height=h;
    const c=part.getContext('2d',context);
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
  const light=lit.getContext('2d',context);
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
  const glow=(light,x,y,w,h,rgb,alpha)=>{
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
    glow(light,215+side*socketX,244,101,68,'153,63,70',.23);
    glow(light,215+side*157,297,70,110,'172,76,76',.12);
    glow(light,215+side*104,321,60,29,'255,250,231',.40);
  }
  glow(light,223,347,19,36,'199,98,68',.16);
  glow(light,215,359,19,10,'177,88,71',.20);
  glow(light,210,321,13,36,'255,249,230',.38);
  glow(light,215,424,28,8,'180,79,65',.16);
  glow(light,215,452,58,24,'255,244,222',.35);
  // Bake the penumbra once in the fringe's own UVs. Inset the skin
  // mask so the shadow cannot leave the cheeks when the tips swing.
  const shadow=document.createElement('canvas');
  shadow.width=280;shadow.height=299;
  const shade=shadow.getContext('2d',context);
  shade.filter='blur(2.6px)';
  shade.drawImage(parts.fringe,0,0,280,299);
  shade.filter='none';
  shade.globalCompositeOperation='source-in';
  shade.fillStyle='rgba(110,46,46,.205)';
  shade.fillRect(0,0,280,299);
  shade.globalCompositeOperation='destination-in';
  shade.drawImage(lit,43,51,194,239);
  parts.fringeShadow=shadow;
  parts.litSkin=lit;
  const face=document.createElement('canvas');
  face.width=500;
  face.height=540;
  const ctx=face.getContext('2d',context);
  function paint(p,rig){
    ctx.clearRect(0,0,500,540);
    ctx.drawImage(parts.litSkin,35,20);
    // All face paint, including blush and the tips of the lashes, stays on
    // the original skin alpha. The fringe itself still passes in front.
    ctx.save();
    ctx.globalCompositeOperation='source-atop';
    const yaw=rig?.yaw??p.yaw,nod=rig?.nod??p.pitch;
    const turn=Math.abs(yaw);
    if(turn>.001){
      const cast=ctx.createLinearGradient(yaw>0?40:460,0,yaw>0?460:40,0);
      cast.addColorStop(0,'rgba(255,239,207,.17)');
      cast.addColorStop(.54,'rgba(239,156,126,0)');
      cast.addColorStop(1,'rgba(140,55,59,.28)');
      ctx.globalAlpha=turn;
      ctx.fillStyle=cast;ctx.fillRect(0,0,500,540);
      ctx.globalAlpha=1;
    }
    // Give the bridge and both cheekbones a continuous light falloff.
    glow(ctx,251-13*yaw,346+nod*5,21,37,'172,68,52',.075+turn*.09);
    glow(ctx,244+7*yaw,334-nod*4,17,39,'255,250,228',.36);
    for(const side of [-1,1]){
      glow(ctx,250+side*93-18*yaw,342-9*nod,58,29,'255,249,235',.24-.14*side*yaw);
    }
    puppyEye(ctx,parts,p,0);
    puppyEye(ctx,parts,p,1);
    puppyMouth(ctx,parts,p);
    ctx.restore();
  }
  function thumbnail(target,style){
    target.width=target.height=200;
    const c=target.getContext('2d');
    paint(express(rest,style));
    c.scale(.31,.31);
    c.translate(322,85);
    c.drawImage(face,-250,0);
    c.drawImage(shadow,-280,-73,560,598);
    c.drawImage(parts.fringe,-280,-79,560,598);
    c.drawImage(parts.left,earX(0),-33,earWidth,295);
    c.drawImage(parts.right,earX(1),-33,earWidth,295);
  }
  return {face,paint,thumbnail};
}

// The artwork already curves in below the lace, then flares at the hem.
// Relax the side seams independently of the vertical ribs and bow. Let the
// extra length hang below the fold and take it up again below the crop.
export function knitPoint(rig,u,v){
  const across=2*u-1, distance=Math.abs(across);
  const width=770+24*ease((v-.13)/.07)-52*ease((v-.265)/.14);
  const rib=ease((v-.205)/.14)*ease((.57-v)/.21);
  const drape=ease((v-.22)/.13)*ease((.505-v)/.12)*ease((.95-distance)/.3);
  const curve=drape*Math.sin(across*Math.PI)*(10-5*ease((v-.31)/.11));
  const seam=-6*ease((v-.31)/.047)+23*ease((v-.365)/.081)
    +4*ease((v-.46)/.037)-34*ease((v-.505)/.086)-19*ease((v-.58)/.085);
  const side=Math.sign(across)*ease((distance-.34)/.37);
  const drop=86*ease((v-.34)/.30)*ease((1-v)/.31);
  return rig.torso(552+(u-.5)*width+curve+drape*rig.chestYaw*12+side*seam,
    535+1330*v+22*rib+drape*10*across**2+drop);
}

export function drawMaltese(draw,rig,head,front,garment){
  if(!front)return;
  draw('knit',36,56,(u,v)=>knitPoint(rig,u,v));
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
  // Sample the projected cheek on the same mesh as the eye, in the
  // head's local horizontal direction. A turn foreshortens the far side.
  // Keep the iris round by scaling both axes together. The lid corners
  // and lashes follow the curved surface, including pitch and roll.
  const sockets=[-1,1].map(side=>{
    const x=side*socketX;
    const center=project(x,socketY);
    const temple=project(x+side*64,socketY);
    const span=side*((temple.x-center.x)*rig.cos+(temple.y-center.y)*rig.sin)/64;
    return {...center,scale:clamp(1+(span-1)*.62,.82,1.025)};
  });
  draw('dogFace',40,40,(u,v)=>{
    const x=500*u-250,y=540*v;
    const cheek=ease((y-291)/68)*ease((465-y)/54)*ease(Math.abs(x)/124);
    const smile=rig.pose.smile+rig.pose.joy*.45;
    const pt=project(x+cheek*smile*x*.018,y-cheek*smile*6);
    const dx=x-(x<0?-socketX:socketX),dy=y-socketY;
    // The nasal side must taper to zero before the bridge. On the
    // outside spread the transition across the lid and the temple.
    const radial=x<0?-dx:dx;
    const socket=radial>0?ease((95-radial)/59):ease((84+radial)/43);
    // At full pitch keep the bridge outside the rigid iris region.
    // Fade earlier on the inner corner so the narrow nose cells cannot invert.
    const fade=ease((-radial-28)/37);
    const weight=socket*ease((110-18*fade-Math.abs(dy))/(63-8*fade));
    if(weight){
      const center=sockets[x<0?0:1];
      pt.x+=weight*(center.x+center.scale*(dx*rig.cos-dy*rig.sin)-pt.x);
      pt.y+=weight*(center.y+center.scale*(dy*rig.cos+dx*rig.sin)-pt.y);
    }
    return pt;
  });
  const gain=Math.tanh(rig.settings.front*rig.settings.sway/5900);
  function fringe(u,v){
    const x=560*u-280,y=598*v-79;
    // Curl the existing side tips toward the jaw. Leave the bangs,
    // parting, coloured lock and ear roots in their original positions.
    const tip=ease((v-.64)/.35);
    const tuck=tip*(1-ease((Math.abs(x)-114)/153));
    const sideX=x*(1-.46*tuck-.059*tip);
    const sideY=y+tip*(11-24*ease((Math.abs(x)-156)/113))-12*ease((v-.92)/.08);
    const base=project(sideX,sideY);
    const pt=rig.fringePoint(x,y,base);
    // Keep the side strands out of the eye opening during a fast reversal.
    // Only damp inward swing at the temple; the eye never chases the hair.
    const temple=ease((Math.abs(x)-104)/63)*ease((100-Math.abs(y-socketY))/60);
    const inward=Math.min(0,Math.sign(x)*((pt.x-base.x)*rig.cos+(pt.y-base.y)*rig.sin));
    const push=-.83*temple*inward*Math.sign(x);
    pt.x+=push*rig.cos;
    pt.y+=push*rig.sin;
    const weight=lockWeight(u,v);
    if(!weight)return pt;
    const tail=rig.extension.offset(clamp((v-.085)/.47),gain);
    return {x:pt.x+weight*4*Math.tanh(tail.x/40),y:pt.y+weight*1.5*Math.tanh(tail.y/23)};
  }
  // Apply the same bend, lock and temple constraints to both passes.
  // A small light offset is fixed in head space, not screen space.
  const sx=-4*rig.yaw,sy=6-3*rig.nod;
  const dx=sx*rig.cos-sy*rig.sin,dy=sx*rig.sin+sy*rig.cos;
  draw('fringeShadow',28,32,(u,v)=>{
    const pt=fringe(u,v);
    return {x:pt.x+dx,y:pt.y+dy};
  });
  draw('fringe',28,32,fringe);
  for(const [i,key] of ['left','right'].entries()){
    const side=i?1:-1;
    const ear=rig.ears[i]*rig.settings.earrings/75;
    const swing=(rig.earSwing?.[i]??0)*rig.settings.earrings/75+ear*side;
    draw(key,10,16,(u,v)=>{
      const x=earX(i)+earWidth*u;
      const pt=project(clamp(x,-340,340),295*v-33);
      // The far ear turns behind the temple. Keep its root attached and
      // reduce the projected width towards the outside edge.
      const far=ease(side*rig.yaw);
      const extra=x-clamp(x,-340,340)-far*(x-side*earInset)*.23;
      const drag=((rig.earTips?.[i]??0)-(rig.earSwing?.[i]??0))*rig.settings.earrings/75;
      const bend=swing+drag*ease((v-.28)/.67)*.78;
      const drop=-15*(1-Math.cos(bend))*v-ear*108*v*v;
      const across=extra+Math.sin(bend)*68*v*v+side*ear*v*12;
      return {x:pt.x+across*rig.cos-drop*rig.sin,
        y:pt.y+across*rig.sin+drop*rig.cos};
    });
  }
}
