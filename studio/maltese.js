import {clamp,ease,express,rest} from './physics.js';
import {puppyEye,puppyMouth} from './puppy-face.js';

// Horizontal distance from the face centre to the inner ear edge.
const earInset=150,earWidth=208;
const earX=side=>side?earInset:-earInset-earWidth;

export const maltesePaths=Object.fromEntries(
  'long lip knit lace pad cuff skin eyes chestnut ruby fringe left right blink'.split(' ').map(k=>[k,'maltese/'+k])
);

// One tapered streak in the screen-left bangs. The tint and
// specular band move with one lock, never with the whole white fringe.
function chestnutLock(){
  const canvas=document.createElement('canvas');
  canvas.width=88;canvas.height=1024;
  const c=canvas.getContext('2d');
  const paint=(d,fill,edge)=>{
    const p=new Path2D(d);
    c.fillStyle=fill;c.fill(p);
    if(edge){c.strokeStyle=edge;c.lineWidth=2;c.stroke(p);}
  };
  const color=c.createLinearGradient(0,0,0,1024);
  for(const [t,value] of [[0,'#775343'],[.29,'#926047'],[.49,'#bd8660'],[.6,'#a06d52'],[.81,'#93614d'],[1,'#cca184']])color.addColorStop(t,value);
  paint('M44 3 C26 145 11 327 15 495 C16 684 8 795 43 1019 C39 858 83 692 74 482 C70 255 59 114 44 3Z',color,'#754b3d');
  paint('M25 237 Q15 540 39 905 Q8 655 25 237Z','#e5b48b');
  paint('M60 230 Q70 575 46 949 Q82 510 60 230Z','#81513e');
  paint('M29 384 Q40 355 46 391 L53 376 Q59 403 58 458 L49 437 L46 462 L37 426 L31 455Z','rgba(255,222,183,.47)');
  paint('M39 36 Q45 270 31 663 Q46 522 39 36Z','rgba(244,197,151,.38)');
  paint('M57 485 Q60 679 43 922 Q56 645 57 485Z','#d99773');
  paint('M39 607 Q44 775 41 838 L45 723Z','#e9b298');
  return canvas;
}
function lockPoint(u,v){
  const x=-54-166*v+92*v*v;
  return {x:x+32*(u-.5),y:-39+290*v};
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

  parts.extension=chestnutLock();
  // Reflected peach light from the shoulders. At the centre of the
  // face the base is (248,234,228) and the sweater's skin is (251,224,208).
  // Match those midtones before adding live blush, eyes or mouth.
  const lit=document.createElement('canvas');
  lit.width=430;lit.height=505;
  const light=lit.getContext('2d');
  light.drawImage(parts.skin,0,0,430,505);
  light.globalCompositeOperation='source-atop';
  const bounce=light.createLinearGradient(0,0,0,505);
  bounce.addColorStop(0,'rgba(255,194,150,.19)');
  bounce.addColorStop(.6,'rgba(255,194,150,.25)');
  bounce.addColorStop(1,'rgba(255,194,150,.26)');
  light.fillStyle=bounce;
  light.fillRect(0,0,430,505);
  parts.litSkin=lit;
  const face=document.createElement('canvas');
  face.width=500;
  face.height=540;
  const ctx=face.getContext('2d');
  function paint(p){
    ctx.clearRect(0,0,500,540);
    ctx.drawImage(parts.litSkin,35,20);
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
    const lock=parts.extension;
    for(let j=0;j<64;j++){
      const {x,y}=lockPoint(0,j/64);
      c.drawImage(lock,0,16*j,88,16,x,y,32,5);
    }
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
    return rig.torso(552+(u-.5)*width,535+1330*v+22*rib);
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
  draw('dogFace',28,32,(u,v)=>{
    const x=500*u-250,y=540*v;
    const cheek=ease((y-291)/68)*ease((465-y)/54)*ease(Math.abs(x)/124);
    const smile=rig.pose.smile+rig.pose.joy*.45;
    return project(x+cheek*smile*x*.018,y-cheek*smile*6);
  });
  draw('fringe',28,32,(u,v)=>{
    const x=560*u-280,y=598*v-79;
    return rig.fringePoint(x,y,project(x,y));
  });
  const gain=Math.tanh(rig.settings.front*rig.settings.sway/5900);
  draw('extension',4,32,(u,v)=>{
    const {x,y}=lockPoint(u,v),pt=rig.fringePoint(x,y,project(x,y));
    const tail=rig.extension.offset(v,gain);
    const free=ease((v-.22)/.78);
    return {x:pt.x+free*8*Math.tanh(tail.x/40),y:pt.y+free*3*Math.tanh(tail.y/23)};
  });
  for(const [i,key] of ['left','right'].entries()){
    const side=i?1:-1;
    const ear=rig.ears[i]*rig.settings.earrings/75;
    const swing=rig.pin[i].angle()*rig.settings.earrings/75+ear*side;
    draw(key,10,16,(u,v)=>{
      const x=earX(i)+earWidth*u;
      const pt=project(clamp(x,-340,340),295*v-33);
      const extra=x-clamp(x,-340,340);
      return {x:pt.x+extra*rig.cos+Math.sin(swing)*68*v*v+side*ear*v*12,
        y:pt.y+extra*rig.sin-15*(1-Math.cos(swing))*v-ear*108*v*v};
    });
  }
}
