import {clamp,ease,express,rest} from './physics.js';
import {puppyEye,puppyMouth} from './puppy-face.js';

// Horizontal distance from the face centre to the inner ear edge.
const earInset=150,earWidth=208;
const earX=side=>side?earInset:-earInset-earWidth;

export const maltesePaths=Object.fromEntries(
  'long lip knit lace pad cuff skin eyes fringe left right blink'.split(' ').map(k=>[k,'maltese/'+k])
);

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

  const face=document.createElement('canvas');
  face.width=500;
  face.height=540;
  const ctx=face.getContext('2d');
  function paint(p){
    ctx.clearRect(0,0,500,540);
    ctx.drawImage(parts.skin,35,20,430,505);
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
