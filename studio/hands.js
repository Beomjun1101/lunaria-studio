import {clamp, ease, lerp} from './physics.js';

export function measureHand(points, face, aspect) {
  const wrist = points[0];
  const length = (a,b)=>Math.hypot((a.x-b.x)*aspect, a.y-b.y);
  const axis = Math.atan2((wrist.x-points[9].x)*aspect, wrist.y-points[9].y);
  const palm = Math.max(.001,length(wrist,points[9]));
  const extended = [4,8,12,16,20].map((tip,i) => {
    const a = points[tip-3], b = points[tip-2], c = points[tip-1], d = points[tip];
    const reach = length(d,a) / Math.max(.001,length(a,b)+length(b,c)+length(c,d));
    if (i === 0) return ease((length(d,points[5])/palm-.45)/.52);
    return ease((reach-.54)/.38) * ease((length(d,wrist)/palm-.98)/.42);
  });
  const [thumb,index,middle,ring,pinky] = extended;
  const spread = clamp((length(points[8],points[20])/palm-.5)/.9);
  const dx = (points[5].x-points[17].x)*aspect;
  const dy = points[5].y-points[17].y;
  const facing = (dx*Math.cos(axis)+dy*Math.sin(axis))/palm;
  let style = 'palm';
  if (index+middle+ring+pinky < 1.1) style = thumb>.55 ? 'thumb':'fist';
  else if (index>.56 && middle<.4 && ring+pinky<.8) style = 'point';
  else if (index>.55 && middle>.55 && ring+pinky<.79) style = 'peace';
  else if (spread<.18 && ring+pinky>1.4) style = 'together';
  return {
    x:(face.x-wrist.x)/face.width,
    y:(wrist.y-face.y)/(face.width*aspect),
    angle:axis, style, spread, extended, facing, size:palm/(face.width*aspect)
  };
}

const poses = {
  palm:[598,776,311,613,.47], back:[595,776,317,613,.47],
  fist:[274,471,137,370,.81], peace:[274,471,137,370,.81],
  point:[274,480,137,374,.81], thumb:[274,480,137,374,.81], together:[274,480,137,374,.81]
};

const wrap = angle => Math.atan2(Math.sin(angle),Math.cos(angle));
const moveAngle = (angle,target,limit) => angle+clamp(wrap(target-angle),-limit,limit);

export class Arm {
  raise = 0;
  angle = 0;
  spread = .75;
  fingers = [1,1,1,1,1];
  style = 'palm';
  pending = '';
  hold = 0;
  missing = 1;
  transition = 1;
  depth = .47;
  dt = 1/32;
  liftRate = 2.7;
  upperAngle = 0;
  upperLength = 385;
  radius = 650;

  constructor(side) {
    this.side = side;
    this.x = 552+side*392;
    this.y = 792;
    this.forearm = side*Math.PI;
    this.handAngle = this.forearm;
  }

  step(found,dt,settings,origin) {
    this.dt=dt;
    this.transition=Math.min(1,this.transition+dt/.115);
    this.missing = found ? 0 : this.missing+dt;
    const raised = settings.hands && this.missing < .185;
    // A constant phase eased in joints() keeps the acceleration bounded both
    // when an arm enters the crop and when it falls back after tracking loss.
    const entering = this.raise === 0;
    if (!found || !raised) {
      if(!raised){
        const distance = Math.hypot(this.x-origin.x-this.side*363,this.y-1850);
        this.raise=clamp(this.raise-dt*clamp(3050/distance,1.85,3.45));
      }
      return;
    }
    const unit = 354*(found.confidence==null?1:(settings.reach??70)/70);
    const x = found.worldX ?? origin.x + clamp(found.x*unit,-890,890);
    const y = clamp(found.worldY ?? origin.y-77+found.y*unit,-95,1640);
    if(entering){
      const outward=(x-origin.x)*this.side-308;
      this.liftRate=clamp(3050/Math.hypot(outward-55,1850-y),1.95,3.45);
      this.swing=outward>-45 || y<300
        ? 145+115*ease((310-Math.abs(outward))/230)
        : -80;
    }
    this.raise=clamp(this.raise+dt*this.liftRate);
    const distance = Math.hypot(x-this.x,y-this.y);
    const speed=entering?1:1-Math.exp(-22*dt);
    const travel=entering?1:Math.min(speed,3600*dt/Math.max(1,distance));
    this.x = lerp(this.x,x,travel);
    this.y = lerp(this.y,y,travel);
    this.angle += wrap(found.angle-this.angle)*speed;
    this.spread = lerp(this.spread,found.spread,speed);
    for(let i=0;i<5;i++) this.fingers[i]=lerp(this.fingers[i],found.extended[i],speed);
    this.depth = lerp(this.depth,clamp(found.size ?? .47,.25,.85),speed);
    const facing = found.facing*this.side;
    if (Math.abs(facing)>.21) this.back = facing<0;
    const style = this.back && ['palm','together'].includes(found.style) ? 'back' : found.style;
    if (style !== this.pending) {
      this.pending = style;
      this.hold = 0;
    }
    this.hold += dt;
    if (entering) {
      this.style=style;
      this.transition=1;
    } else if(this.hold>=.06 && this.style!==style && this.transition===1) {
      this.previousStyle=this.style;
      this.style=style;
      this.transition=0;
    }
  }

  joints(shoulder) {
    const lift = ease(this.raise);
    // Bring the wrist in front of the body on the way up. A straight lift
    // through the elbow made the projected forearm flip in a single frame.
    const swing = 4*lift*(1-lift)*ease((1640-this.y)/490)*(this.swing??0);
    const wristX = lerp(shoulder.x + this.side*55,this.x,lift)+this.side*swing;
    const wristY = lerp(1850,this.y,lift);
    const rawX = wristX-shoulder.x, rawY = wristY-shoulder.y;
    // Two-bone IK. Shorten the projected links when the wrist points at
    // the lens. Blend toward a bent, low elbow near the shoulder singularity.
    const length = Math.max(.1,Math.hypot(rawX,rawY));
    const upper = 410, lower = 498;
    const reach = Math.min(length,upper+lower-1);
    const ratio=lerp(1,reach/length,ease(lift/.38));
    const dx=rawX*ratio, dy=rawY*ratio;
    const along = clamp((reach*reach + upper*upper - lower*lower)/(2*reach),-upper,upper);
    const arc = ease((length-110)/330);
    const poleX = clamp(68+dx*this.side*.6,-110,345);
    // Interpolate upper-arm angles on the outward arc. Mixing opposite
    // Cartesian endpoints used to collapse the shoulder during head pats.
    const overhead = ease((-dy-130)/415);
    const blend = arc*Math.max(overhead,ease((175-dy)/485)*ease(dx*this.side/240));
    const lifted = Math.PI-Math.atan2(dx*this.side,-dy)-Math.acos(along/upper);
    const theta = lerp(Math.asin(poleX/upper),lifted,blend);
    const elbowX = upper*Math.sin(theta);
    const elbowY = upper*Math.cos(theta);
    // Avoid overextending a foreshortened forearm near the chin.
    const excess = Math.max(1,Math.hypot(elbowX-dx*this.side,elbowY-dy)/lower);
    this.shoulder = shoulder;
    // Limit the upper arm in shoulder space so the sleeve never shrinks
    // to a point or flips as the wrist crosses overhead.
    const dt=this.dt;
    const ex=lerp(20,dx*this.side+(elbowX-dx*this.side)/excess,lift);
    const ey=lerp(385,dy+(elbowY-dy)/excess,lift);
    const target=Math.atan2(ex,ey);
    const lengthUpper=clamp(Math.hypot(ex,ey),170,upper);
    const upperAngle=moveAngle(this.upperAngle,target,dt*9);
    const upperLength=lerp(this.upperLength,lengthUpper,1-Math.exp(-24*dt));
    const sx=this.side*Math.sin(upperAngle)*upperLength;
    const sy=Math.cos(upperAngle)*upperLength;
    // Near the lens the projected forearm has no reliable direction.
    // Keep the previous bend plane and enough sleeve to carry the cuff.
    const fx=dx-sx, fy=sy-dy;
    const projected=Math.hypot(fx,fy);
    const toward=Math.atan2(fx,fy);
    const forearm=moveAngle(this.forearm,toward,dt*16*ease((projected-20)/90));
    const radius=clamp(projected*Math.max(.4,Math.cos(toward-forearm)),110,lower+166*(1-lift));
    // Rate-limit the two links together. Clamping the wrist separately
    // would leave the cuff behind or stretch the sleeve after a dropout.
    const wx=shoulder.x+sx+Math.sin(forearm)*radius, wy=shoulder.y+sy-Math.cos(forearm)*radius;
    const distance=this.wrist?Math.hypot(wx-this.wrist.x,wy-this.wrist.y):0;
    const travel=Math.min(1,dt*5150/Math.max(distance,1));
    this.upperAngle=lerp(this.upperAngle,upperAngle,travel);
    this.upperLength=lerp(this.upperLength,upperLength,travel);
    this.forearm=lerp(this.forearm,forearm,travel);
    this.radius=lerp(this.radius,radius,travel);
    this.elbow={
      x:shoulder.x+this.side*Math.sin(this.upperAngle)*this.upperLength,
      y:shoulder.y+Math.cos(this.upperAngle)*this.upperLength
    };
    this.wrist={x:this.elbow.x+Math.sin(this.forearm)*this.radius,y:this.elbow.y-Math.cos(this.forearm)*this.radius};
    // Derive lace lift from the actual sleeve direction, including when
    // circling the hand through the angle wrap at the top of the frame.
    const tilt=lift*clamp(Math.sin(this.upperAngle)+.75*(1-Math.cos(this.upperAngle)),-.4,1.62);
    this.tilt=this.raise===0?0:moveAngle(this.tilt??0,tilt,dt*8);
    let bend=wrap(this.angle-this.forearm);
    if(Math.abs(bend)>2.5) bend=Math.abs(bend)*(Math.sign(wrap(this.handAngle-this.forearm))||this.side);
    const hand=this.forearm+clamp(bend,-1.65,1.65)*ease(lift/.58);
    const goal=moveAngle(this.handAngle,hand,dt*12);
    this.bend=clamp(wrap(goal-this.forearm),-1.7,1.7);
    this.handAngle=this.forearm+this.bend;
  }

  attach(x,y,body) {
    if (this.raise < .001 || y<728) return body;
    // Lift the lace from the shoulder seam outward. Rotating patches by
    // different amounts used to turn the outer pleats inside out.
    const sideWeight=ease((Math.abs(x-552)-208)/122);
    const weight=sideWeight*ease((y-728)/230)*ease((1162-y)/112);
    const lift=Math.sin(this.tilt*.8)*weight;
    return {x:body.x+this.side*74*lift,y:body.y-100*lift};
  }

  drawUpper(draw) {
    const {side,shoulder,elbow}=this;
    const dx=shoulder.x-elbow.x, dy=shoulder.y-elbow.y;
    const length=Math.max(.1,Math.hypot(dx,dy));
    draw('sleeve',3,10,(u,v)=>{
      const w=(u-.5)*side*172;
      const t=1.04-v*1.17;
      return {x:elbow.x+dx*t+w*dy/length,y:elbow.y+dy*t-w*dx/length};
    });
  }

  drawHand(draw,style,opacity,zoom,nx,ny) {
    const {side,wrist} = this;
    const [width,height,cx,cy,scale] = poses[style];
    const mirror = style === 'back' ? -side : side;
    const open = style==='palm' || style==='back';
    const bend=this.bend;
    const half=66*zoom;
    const curved=Math.abs(bend)>.001;
    const radius=curved?half/Math.tan(.5*bend):0;
    const cos=Math.cos(bend),sin=Math.sin(bend);
    draw(style,open?28:8,24,(u,v)=>{
      let x = (u*width-cx)*scale*zoom;
      let y = (v*height-cy)*scale*zoom;
      if (open) {
        const column = clamp((u-.23-.13*v)*5.75,0,4);
        const a = Math.floor(column), b = Math.min(a+1,4);
        const extension = lerp(this.fingers[a],this.fingers[b],ease(column-a));
        const weight = ease((.5-v)/.43);
        y += weight*(1-extension)*60*zoom;
        x *= 1 - (.84-this.spread)*weight*.31;
      }
      x *= mirror;
      // In a tight bend, compress the inside of the wrist before its edge
      // can cross the circle's centre or overlap the opposing tangent.
      if (curved && x*bend>0) {
        const limit = Math.abs(radius)*Math.max(1,Math.abs(y)/half);
        const excess = Math.max(0,Math.abs(x)-limit*.53);
        x -= Math.sign(x)*excess*excess/(excess+limit*.42);
      }
      // Wrap the wrist around a circular arc tangent to both palm and cuff.
      // Both ends meet their straight sections at full width. Interpolating
      // their rotated coordinates instead used to pinch a bent wrist shut.
      let sx=x,sy=y;
      if(y<=-half){
        sx=x*cos-y*sin;
        sy=x*sin+y*cos;
      }else if(curved&&y<half){
        const turn=(half-y)*bend/(2*half);
        sx=radius+(x-radius)*Math.cos(turn);
        sy=half+(x-radius)*Math.sin(turn);
      }
      return {x:wrist.x+nx*sx-ny*sy,y:wrist.y+ny*sx+nx*sy};
    },opacity);
  }

  draw(draw) {
    const {side,elbow,wrist,style} = this;
    const dx = elbow.x-wrist.x, dy = elbow.y-wrist.y;
    const length = Math.max(1,Math.hypot(dx,dy));
    const nx=dy/length, ny=-dx/length;
    const zoom = clamp(1+(this.depth-.47)*.72,.88,1.21);
    if(this.raise>.001) {
      const mix=ease(this.transition);
      if(mix<1)this.drawHand(draw,this.previousStyle,Math.sqrt(1-mix),zoom,nx,ny);
      if(mix>0)this.drawHand(draw,style,Math.sqrt(mix),zoom,nx,ny);
    }
    draw('sleeve',6,20,(u,v)=>{
      const w = (u-.5)*side*lerp(182*zoom,173,v);
      const t = .99*v + (5+47*v)/length;
      return {x:wrist.x+dx*t+w*nx, y:wrist.y+dy*t+w*ny};
    });
  }
}

export const handSprites = [...Object.keys(poses),'sleeve'];

const fingers = {
  palm:[1,1,1,1,1], peace:[0,1,1,0,0], point:[0,1,0,0,0],
  thumb:[1,0,0,0,0], fist:[0,0,0,0,0], together:[1,1,1,1,1]
};
export function gestureDemo(style,t) {
  if (!style) return [];
  const wave = Math.sin(t*7.2), slow = Math.sin(t*2.6);
  const hand = (side,pose,x,y,angle,back=false)=>({
    style:pose, extended:fingers[pose], facing:back ? -side:side, spread:pose==='together'?0:.9,
    x:side*x, y, angle:side*angle
  });
  const pair = (...args)=>[-1,1].map(side=>hand(side,...args));
  switch(style) {
    case 'flower':return pair('together',.135,.633+.016*slow,.91+.04*slow);
    case 'pat':return [null,hand(1,'together',.57+.19*slow,-.97+.041*Math.cos(t*5.2),-1.56+.11*slow,true)];
    case 'cross':return pair('together',-.29-.23*slow,1.56+.14*slow,-1.03,true);
    case 'heart':return [hand(-1,'together',.49,1.63+.06*slow,-1.12,true),null];
    case 'stretch':return pair('palm',1.87+.25*slow,.38-.88*slow,.44+.34*slow);
    case 'both':return pair('palm',1.18+wave*.12,.8+.12*slow,.49*Math.sin(t*7.2-.6));
    default:return [null,hand(1,style,1.18+(style==='palm'?wave*.18:0),.78+.065*slow,
      .06+(style==='palm'?.53*Math.sin(t*7.2-.6):.09*slow))];
  }
}
