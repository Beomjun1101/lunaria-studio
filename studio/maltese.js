import {clamp,ease,express,rest} from './physics.js';
import {drawMouth} from './face.js';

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

  const face=document.createElement('canvas');
  face.width=500;
  face.height=540;
  const ctx=face.getContext('2d');
  const lips=document.createElement('canvas');
  lips.width=240;
  lips.height=220;
  const layer=lips.getContext('2d');
  layer.translate(120-703,110-941);
  const mouths={...parts,neutral:parts.lip};
  function paint(p){
    ctx.clearRect(0,0,500,540);
    ctx.drawImage(parts.skin,35,20,430,505);
    for(const [i,side] of ['L','R'].entries()){
      const shut=clamp(p['closed'+side]),mix=ease((shut-.59)/.36);
      const x=250+(i?1:-1)*88;
      const y=294+7*shut;
      const height=(94+12*p.wide-6*p.smile)*(1-.79*shut);
      const half=(img,alpha,h,offset)=>{
        ctx.globalAlpha=alpha;
        ctx.drawImage(img,i*img.width/2,0,img.width/2,img.height,
          x-88+offset,y-h/2,176,h);
      };
      ctx.save();
      ctx.strokeStyle='#997369';
      ctx.lineWidth=2.7;
      ctx.lineCap='round';
      const brow=232-p['brow'+side]*18;
      ctx.beginPath();
      ctx.moveTo(x-38,brow+(i?0:7));
      ctx.quadraticCurveTo(x,brow-13,x+38,brow+(i?7:0));
      ctx.stroke();
      half(parts.eyes,1-mix,height,p.gazeX*3);
      half(parts.blink,mix,46,0);
      ctx.restore();
    }
    layer.clearRect(583,831,240,220);
    drawMouth(layer,mouths,p);
    ctx.drawImage(lips,164,354,172,154);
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

export function drawMaltese(draw,rig,head,front){
  if(!front){
    // Preserve the crown and the curls. Shorten the straight middle
    // section gradually, keeping the ends just below the shoulders.
    draw('long',32,48,(u,v)=>{
      const ramp=t=>t<=0?0:t<.12?t*t/.24:t-.06;
      const drop=510*(ramp(v-.19)-ramp(v-.82));
      const width=1020-207*ease((v-.30)/.46);
      return rig.rear(552+(u-.5)*width,24+1190*v-drop);
    });
    return;
  }
  draw('knit',36,56,(u,v)=>rig.torso(167+770*u,535+1330*v));
  draw('lace',12,8,(u,v)=>{
    const swing=rig.pin[0].angle()*rig.settings.jewels/72;
    return rig.frame(444+216*u+Math.sin(swing)*22*v*v,615+88*v);
  });
  const project=(x,y)=>{
    const v=925+(y-427)/.526;
    const pt=head(702+x/.526,Math.max(0,v));
    const dy=Math.min(0,v)*.526;
    return {x:pt.x-rig.sin*dy,y:pt.y+rig.cos*dy};
  };
  draw('dogFace',28,32,(u,v)=>project(500*u-250,540*v));
  draw('fringe',28,32,(u,v)=>{
    const x=560*u-280,y=598*v-79;
    return rig.fringePoint(x,y,project(x,y));
  });
  for(const [i,key] of ['left','right'].entries()){
    const swing=rig.pin[i].angle()*rig.settings.earrings/75;
    draw(key,10,16,(u,v)=>{
      const x=earX(i)+earWidth*u;
      const pt=project(clamp(x,-340,340),295*v-33);
      const extra=x-clamp(x,-340,340);
      return {x:pt.x+extra*rig.cos+Math.sin(swing)*50*v*v,
        y:pt.y+extra*rig.sin-15*(1-Math.cos(swing))*v};
    });
  }
}
