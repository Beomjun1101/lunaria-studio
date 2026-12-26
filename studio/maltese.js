import {clamp,ease,express,rest} from './physics.js';
import {puppyEye,puppyMouth,socketX,socketY} from './puppy-face.js';
import {paintFeature,proportions} from './proportions.js';

// Share the ear placement across the animated mesh, contact shadow and preview.
const earInset=136,earWidth=208,earTop=-45,earHeight=295;
// Rotate around the tuft on the crown so the ear hangs closer to the bob.
const rootX=earInset+26,rootV=.125;
const earFrames=[-1,1].map(side=>{
  const angle=side*.145,cos=Math.cos(angle),sin=Math.sin(angle);
  const dx=side<0?26-earWidth:-26,dy=-rootV*earHeight;
  return {cos,sin,x:side*rootX+cos*dx-sin*dy,y:earTop+sin*dx+(cos-1)*dy};
});
function paintEar(ctx,image,index,offsetX=0,offsetY=0){
  const {cos,sin,x,y}=earFrames[index];
  ctx.save();
  ctx.transform(cos,sin,-sin,cos,x+offsetX,y+offsetY);
  ctx.drawImage(image,0,0,earWidth,earHeight);
  ctx.restore();
}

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

// The undercut has its own curved outline. Paint it once, behind the
// collar and cheeks, so that only reflected light shows below the bob.
function bobDepth(parts,context){
  const layer=(width,height)=>{
    const c=document.createElement('canvas');
    c.width=width;c.height=height;
    return c.getContext('2d',context);
  };
  const c=layer(520,380);
  c.translate(260,220);
  const cut=new Path2D(
    'M-211 -211 Q0 -222 211 -211 C246 -160 261 -31 214 47 '+
    'Q200 70 170 88 Q191 65 193 46 Q164 109 108 122 Q133 103 139 90 '+
    'Q107 130 64 140 Q81 128 86 120 Q0 147 -86 121 Q-78 133 -64 138 '+
    'Q-110 131 -149 82 Q-137 104 -113 122 Q-168 108 -193 52 Q-188 74 -169 88 '+
    'C-251 42 -271 -96 -211 -211Z');
  const shade=c.createLinearGradient(-244,0,244,0);
  // Continue the warm ivory of the painted fringe into the side panels.
  // Only the interior under the jaw receives the deeper contact shadow.
  for(const [t,color] of [[0,'#f8f4f1'],[.08,'#f2ebe7'],[.23,'#e4d7d2'],[.5,'#c6b2ad'],
    [.77,'#e4d7d2'],[.92,'#f2ebe7'],[1,'#f8f4f1']])shade.addColorStop(t,color);
  c.fillStyle=shade;c.fill(cut);
  c.save();c.clip(cut);
  const rim=c.createLinearGradient(0,46,0,147);
  rim.addColorStop(0,'rgba(111,78,74,.126)');
  rim.addColorStop(.48,'rgba(228,211,203,.09)');
  rim.addColorStop(1,'rgba(255,248,243,.68)');
  c.fillStyle=rim;c.fillRect(-260,-220,520,380);
  for(const side of [-1,1]){
    c.save();c.scale(side,1);
    const strand=(path,color)=>{c.fillStyle=color;c.fill(new Path2D(path));};
    strand('M234 -130 Q273 22 129 126 Q240 25 234 -130','#fff8f1aa');
    strand('M212 -81 Q232 56 139 105 Q201 49 212 -81','#fcf0e98f');
    strand('M204 -48 Q203 73 102 133 Q178 78 204 -48','#916f694c');
    strand('M176 9 Q161 100 77 143 Q144 92 176 9','#fff1e954');
    strand('M119 33 Q109 110 64 145 Q97 105 119 33','#906e6840');
    strand('M151 17 Q150 101 77 140 Q126 97 151 17','#fcf0e963');
    strand('M235 -46 Q231 36 164 90 Q222 36 235 -46','#87615c56');
    c.restore();
  }
  c.restore();
  c.strokeStyle='#926f73';c.lineWidth=2.5;c.lineJoin='round';c.stroke(cut);
  parts.nape=c.canvas;

  // Cast contact shadows onto hair only, feathering them out before the
  // moving ear tips. The roots remain fixed in the same fringe coordinates.
  const hair=layer(560,598),contact=layer(560,598);
  hair.drawImage(parts.fringe,0,0,560,598);
  // The source has two matching dark folds at the parting. Blend the
  // right fold into the ivory crown, tapering into the outer strand.
  const crown=hair.createLinearGradient(297,0,417,0);
  crown.addColorStop(0,'#f3eee9');
  crown.addColorStop(.27,'#f5f1ed');
  crown.addColorStop(.65,'#f4efea');
  crown.addColorStop(1,'rgba(244,239,234,0)');
  hair.fillStyle=crown;
  hair.fill(new Path2D('M297 46 C318 10 373 23 422 140 C375 63 335 49 297 46Z'));
  // Lift the ivory midtones just once, before the renderer caches the
  // material. Keep the chestnut lock, outlines and specular glints intact.
  const texture=hair.getImageData(0,0,560,398);
  const pixels=texture.data;
  for(let y=0;y<398;y++){
    const vertical=ease((398-y)/96);
    for(let x=63;x<497;x++){
      const j=(y*560+x)*4;
      if(!pixels[j+3])continue;
      const r=pixels[j],g=pixels[j+1],b=pixels[j+2];
      const weight=.58*vertical*ease((217-Math.abs(x-280))/96)
        *ease((g-134)/66)*ease((47-Math.abs(r-b))/25);
      pixels[j]+=weight*(255-r);
      pixels[j+1]+=weight*Math.max(0,252-g);
      pixels[j+2]+=weight*Math.max(0,246-b);
    }
  }
  hair.putImageData(texture,0,0);
  contact.filter='blur(8px)';
  const shadeTop=earTop+79+14;
  for(const [i,key] of ['left','right'].entries()){
    const ear=parts[key];
    paintEar(contact,ear,i,280+(i?-9:9),shadeTop-earTop);
    // This inner edge is on the ear's surface, so it travels with the fold.
    const fur=layer(earWidth,earHeight);
    fur.drawImage(ear,0,0,earWidth,earHeight);
    const light=fur.createLinearGradient(i?0:earWidth,114,i?earWidth:0,42);
    light.addColorStop(0,'rgba(132,89,79,.26)');
    light.addColorStop(.37,'rgba(157,117,102,.085)');
    light.addColorStop(.66,'rgba(255,252,234,.16)');
    light.addColorStop(1,'rgba(255,252,234,0)');
    fur.globalCompositeOperation='source-atop';
    fur.fillStyle=light;fur.fillRect(0,0,earWidth,earHeight);
    parts[key]=fur.canvas;
  }
  contact.filter='none';
  const shadow=contact.createLinearGradient(0,shadeTop,0,shadeTop+267);
  shadow.addColorStop(0,'rgba(114,80,72,.16)');
  // Keep only the pinned contact on the hair. The darker free edge
  // lives on the turning ear itself so it cannot leave a ghost behind.
  shadow.addColorStop(.21,'rgba(114,80,72,.27)');
  shadow.addColorStop(.53,'rgba(114,80,72,0)');
  contact.globalCompositeOperation='source-in';
  contact.fillStyle=shadow;contact.fillRect(0,0,560,598);
  hair.globalCompositeOperation='source-atop';
  hair.drawImage(contact.canvas,0,0);
  parts.fringe=hair.canvas;
}

// Coordinates are local to the face. Both eyelid halves follow the
// same projection as the cheeks, even at maximum yaw.
export function makeMaltese(parts,software=false){
  const context={willReadFrequently:software};
  bobDepth(parts,context);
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
  const live=face.getContext('2d',context);
  let preview;
  function paint(p,rig,ctx=live,shape=proportions(rig?.settings)){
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
      // As the bridge turns into profile, catch light at the tip and
      // cast a narrow shadow back onto the cheek beneath the near eye.
      const side=Math.sign(yaw);
      glow(ctx,250-19*yaw,369+4*nod,30,16,'176,82,59',.23*turn);
      glow(ctx,250+7*yaw,359+2*nod,11,15,'255,248,226',.62*turn);
      glow(ctx,250+136*side,306,105,122,'152,64,63',.22*turn);
      glow(ctx,250-114*side,374-7*nod,96,59,'255,241,215',.34*turn);
      glow(ctx,250+78*side,454-6*nod,120,60,'159,77,62',.20*turn);
    }
    // Give the bridge and both cheekbones a continuous light falloff.
    glow(ctx,251-13*yaw,346+nod*5,21,37,'172,68,52',.075+turn*.09);
    glow(ctx,244+7*yaw,334-nod*4,17,39,'255,250,228',.36);
    for(const side of [-1,1]){
      glow(ctx,250+side*93-18*yaw,342-9*nod,58,29,'255,249,235',.24-.14*side*yaw);
    }
    if(shape){
      const offset=socketX*(shape.gap-1);
      paintFeature(ctx,250-socketX,socketY,shape.eyeX,shape.eyeY,-offset,()=>puppyEye(ctx,parts,p,0,'',yaw));
      paintFeature(ctx,250+socketX,socketY,shape.eyeX,shape.eyeY,offset,()=>puppyEye(ctx,parts,p,1,'',yaw));
    }else{
      puppyEye(ctx,parts,p,0,'',yaw);
      puppyEye(ctx,parts,p,1,'',yaw);
    }
    // The inflated lower cheek catches a small highlight above a diffuse
    // reflected shadow. Paint both on the skin before the face mesh bends.
    const puff=ease(p.puff||0);
    if(puff)for(const side of [-1,1]){
      const x=250+side*(110+8*puff)-9*yaw;
      glow(ctx,x+side*12,426,68,35,'189,79,71',.19*puff);
      glow(ctx,x,383-5*nod,46,20,'255,246,222',(.63-.12*side*yaw)*puff);
    }
    if(shape)paintFeature(ctx,250,429,shape.mouthX,shape.mouthY,0,()=>puppyMouth(ctx,parts,p));
    else puppyMouth(ctx,parts,p);
    ctx.restore();
  }
  function thumbnail(target,style,shape=null){
    target.width=target.height=200;
    const c=target.getContext('2d');
    // Previewing a pose must never replace the texture already in use by
    // the studio, a shared canvas or a paused broadcast.
    if(!preview){
      const scratch=document.createElement('canvas');
      scratch.width=face.width;scratch.height=face.height;
      preview=scratch.getContext('2d',context);
    }
    const pose=style&&typeof style==='object'?{...rest,...style}:express(rest,style);
    paint(pose,null,preview,shape);
    if(shape){
      const aspect=shape.width/shape.height;
      c.translate(100,100);
      c.scale(Math.min(aspect,1),Math.min(1/aspect,1));
      c.translate(-100,-100);
    }
    c.scale(.31,.31);
    c.translate(322,85);
    c.drawImage(parts.nape,-260,207);
    c.drawImage(preview.canvas,-250,0);
    c.drawImage(shadow,-280,-73,560,598);
    c.drawImage(parts.fringe,-280,-79,560,598);
    paintEar(c,parts.left,0);
    paintEar(c,parts.right,1);
  }
  // Scratch for the two matching 28 × 32 hair passes. This belongs to
  // one avatar, never to a global or to the serializable rig.
  const fringeMesh=new Float64Array(29*33*4);
  return {face,paint,thumbnail,fringeMesh};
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

export function drawMaltese(draw,rig,head,front,garment,shape=proportions(rig.settings),fringeMesh){
  if(!front){
    // Use skull space here. The nose's positive parallax and the jaw's
    // speech motion must never reach the back of the head.
    draw('nape',16,14,(u,v)=>{
      const d=rig.napeHair?.offset(u,v);
      const base=rig.napeRoot(u,v);
      return {x:base.x+(d?.x??0),y:base.y+(d?.y??0)};
    });
    return;
  }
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
  const project=(x,y,includeJaw=true)=>{
    const v=925+(y-427)/.526;
    // Skin, sockets and fringe roots share the same skull pose. The
    // independent strand solver is applied once, in fringe() below.
    const pt=head(702+x/.526,Math.max(0,v),false,includeJaw);
    const dy=Math.min(0,v)*.526;
    return {x:pt.x-rig.sin*dy,y:pt.y+rig.cos*dy};
  };
  // Sample the projected cheek on the same mesh as the eye, in the
  // head's local horizontal direction. A turn foreshortens the far side.
  // Keep the iris round by scaling both axes together. The lid corners
  // and lashes follow the curved surface, including pitch and roll.
  const eyeX=socketX*(shape?.gap??1);
  const sockets=[-1,1].map(side=>{
    const x=side*eyeX;
    const center=project(x,socketY);
    const temple=project(x+side*64,socketY);
    const span=side*((temple.x-center.x)*rig.cos+(temple.y-center.y)*rig.sin)/64;
    return {...center,scale:clamp(1+(span-1)*.62,.82,1.025)};
  });
  const puff=ease(rig.pose.puff||0);
  draw('dogFace',40,40,(u,v)=>{
    const x=500*u-250,y=540*v;
    const cheek=ease((y-291)/68)*ease((465-y)/54)*ease(Math.abs(x)/124);
    const smile=rig.pose.smile+rig.pose.joy*.45;
    // Inflate only the lower cheek, fading before the chin, the eye
    // sockets and the lips. Both software and Cubism project this surface.
    const pressure=puff*ease((Math.abs(x)-46)/95)*ease((y-314)/105)*ease((519-y)/84);
    const pt=project(x+cheek*smile*x*.018+Math.sign(x)*20*pressure,
      y-cheek*smile*6+7*pressure);
    const dx=x-(x<0?-eyeX:eyeX),dy=y-socketY;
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
  // Preserve the lash clearance when a wider gap or larger eyes extend
  // toward the temples. Taper the shift before the parting and jaw.
  const clearance=shape?Math.max(0,eyeX-socketX+82*(shape.eyeX-1)):0;
  function fringe(u,v){
    const x=560*u-280,y=598*v-79;
    // Curl the existing side tips toward the jaw. Leave the bangs,
    // parting, coloured lock and ear roots in their original positions.
    const tip=ease((v-.64)/.35);
    const tuck=tip*(1-ease((Math.abs(x)-114)/153));
    const room=clearance*ease((Math.abs(x)-94)/78)*ease((145-Math.abs(y-socketY))/70);
    // A full cheek displaces only the loose lock resting against it.
    const contact=puff*ease((Math.abs(x)-80)/88)*ease((y-322)/90)*ease((514-y)/88);
    const sideX=x*(1-.46*tuck-.059*tip)+Math.sign(x)*(room+8*contact);
    const sideY=y+tip*(11-24*ease((Math.abs(x)-156)/113))-12*ease((v-.92)/.08);
    // Speech moves the jaw beneath the bob, never the cut or its shadow.
    const base=project(sideX,sideY,false);
    const pt=rig.fringePoint(x,y,base);
    // Keep the side strands out of the eye opening during a fast reversal.
    // Only damp inward swing at the temple; the eye never chases the hair.
    const temple=ease((Math.abs(x)-104)/63)*ease((100-Math.abs(y-socketY))/60);
    // At eye level the short section by the temple is held close to
    // the skull. The lower ends can still settle after a reversal.
    const brow=ease((150-Math.abs(x))/64)*ease((110-Math.abs(y-socketY))/68);
    pt.x=base.x+(pt.x-base.x)*(1-.47*temple-.34*brow);
    pt.y=base.y+(pt.y-base.y)*(1-.35*temple-.23*brow);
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
  let saved=0,cursor=0;
  draw('fringeShadow',28,32,(u,v)=>{
    const pt=fringe(u,v);
    if(fringeMesh&&saved<fringeMesh.length){
      fringeMesh[saved++]=u;fringeMesh[saved++]=v;
      fringeMesh[saved++]=pt.x;fringeMesh[saved++]=pt.y;
    }
    return {x:pt.x+dx,y:pt.y+dy};
  });
  // Reuse only points evaluated during this paint. The software renderer
  // may traverse a different grid, so check both coordinates before reuse.
  draw('fringe',28,32,(u,v)=>{
    const j=cursor;cursor+=4;
    return j<saved&&fringeMesh[j]===u&&fringeMesh[j+1]===v?
      {x:fringeMesh[j+2],y:fringeMesh[j+3]}:fringe(u,v);
  });
  for(const [i,key] of ['left','right'].entries()){
    const side=i?1:-1;
    const amount=rig.settings.earrings/75;
    const ear=.42*Math.tanh(rig.ears[i]*amount/.42);
    const swing=rig.earSwing[i]*amount+ear*side*.48;
    const drag=(rig.earTips[i]-rig.earSwing[i])*amount;
    const fold=clamp((rig.earDepth?.[i]??0)*amount,-.48,.48);
    const far=ease(side*rig.yaw);
    const base=earFrames[i];
    // Only sample the scalp at the hinge and along the hanging axis.
    // Extending the facial grid across a loose tip can fold its triangles
    // when the far temple recedes and the ear lifts at the same time.
    const rootY=earTop+rootV*earHeight;
    const hinge=project(side*rootX,rootY,false);
    const end=project(side*(rootX+100),rootY+250,false);
    const dx=end.x-hinge.x,dy=end.y-hinge.y;
    const length=clamp((dy*rig.cos-dx*rig.sin)/250,.82,1.08);
    const width=1-.06*rig.yaw**2-.17*far;
    const sweep=clamp((dx*rig.cos+dy*rig.sin-side*(width+.17*far)*100)/250,-.14,.14);
    draw(key,10,16,(u,v)=>{
      const x=base.x+base.cos*earWidth*u-base.sin*earHeight*v;
      const y=base.y+base.sin*earWidth*u+base.cos*earHeight*v;
      const extra=width*(x-side*rootX)+sweep*(y-rootY);
      const bend=swing+drag*ease((v-.28)/.67)*.78;
      const free=clamp((v-rootV)/(1-rootV));
      // Bend around the ear's diagonal midline. Twist and shorten the
      // tilted surface instead of sliding a flat cutout over the hair.
      const radius=earWidth*((i?u:1-u)-rootV-.60*free);
      const arc=95*Math.sin(bend)*free*(.55+.45*free);
      const across=extra+arc+side*fold*free*(16-.16*radius);
      const drop=(y-rootY)*length-.29*side*arc*free-21*(1-Math.cos(bend))*free
        -(ear*78+fold*20+fold*fold*14)*free*(.62+.38*free)+radius*.11*fold*free;
      return {x:hinge.x+across*rig.cos-drop*rig.sin,
        y:hinge.y+across*rig.sin+drop*rig.cos};
    });
  }
}
