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

export class Arm {
  raise = 0;
  angle = 0;
  spread = .75;
  fingers = [1,1,1,1,1];
  style = 'palm';
  pending = '';
  hold = 0;
  missing = 1;

  constructor(side) {
    this.side = side;
    this.x = 552+side*392;
    this.y = 792;
  }

  step(found,dt,settings,origin) {
    this.missing = found ? 0 : this.missing+dt;
    const raised = settings.hands && this.missing < .18;
    const speed = 1-Math.exp(-(this.raise<.15 ? 60:21)*dt);
    this.raise = lerp(this.raise,+raised,1-Math.exp(-(raised?12:8)*dt));
    if (!found || !raised) return;
    const unit = 354*(found.confidence==null?1:(settings.reach??70)/70);
    const x = found.worldX ?? origin.x + clamp(found.x*unit,-890,890);
    const y = found.worldY ?? origin.y-77+found.y*unit;
    this.x = lerp(this.x,x,speed);
    this.y = lerp(this.y,clamp(y,-95,1640),speed);
    const delta = found.angle-this.angle;
    this.angle += Math.atan2(Math.sin(delta),Math.cos(delta))*speed;
    this.spread = lerp(this.spread,found.spread,speed);
    this.fingers = this.fingers.map((v,i)=>lerp(v,found.extended[i],speed));
    this.depth = lerp(this.depth ?? .47,found.size ?? .47,speed);
    const facing = found.facing*this.side;
    if (Math.abs(facing)>.21) this.back = facing<0;
    const style = this.back && ['palm','together'].includes(found.style) ? 'back' : found.style;
    if (style !== this.pending) {
      this.pending = style;
      this.hold = 0;
    }
    this.hold += dt;
    if (this.hold>.065 || this.raise<.3) this.style=style;
  }

  joints(shoulder) {
    const lift = ease(this.raise);
    const wristX = lerp(shoulder.x + this.side*55,this.x,lift);
    const wristY = lerp(1850,this.y,lift);
    const dx = wristX-shoulder.x, dy = wristY-shoulder.y;
    // Two-bone IK. Shorten the projected links when the wrist points at
    // the lens. Blend toward a bent, low elbow near the shoulder singularity.
    const length = Math.max(.1,Math.hypot(dx,dy));
    const upper = 410, lower = 498;
    const reach = Math.min(length,upper+lower-1);
    const along = clamp((reach*reach + upper*upper - lower*lower)/(2*reach),-upper,upper);
    const normal = Math.sqrt(Math.max(0,upper*upper-along*along));
    const high = ease((175-dy)/485);
    const arc = ease((length-110)/330);
    const outward = (along*dx*this.side - normal*dy)/length;
    const down = (along*dy + normal*dx*this.side)/length;
    const poleX = clamp(68+dx*this.side*.6,-110,345);
    const poleY = Math.sqrt(upper*upper-poleX*poleX);
    const overhead = ease((-dy-275)/245);
    const blend = arc*high*Math.max(overhead,ease((dx*this.side+125)/260));
    const elbowX = lerp(poleX,outward,blend);
    const elbowY = lerp(poleY,down,blend);
    // Avoid overextending a foreshortened forearm near the chin.
    const excess = Math.max(1,Math.hypot(elbowX-dx*this.side,elbowY-dy)/lower);
    this.shoulder = shoulder;
    this.elbow = {
      x:shoulder.x+this.side*lerp(20,dx*this.side+(elbowX-dx*this.side)/excess,lift),
      y:shoulder.y+lerp(385,dy+(elbowY-dy)/excess,lift)
    };
    // At rest the wrist and all fingertips must be below the crop.
    const ratio=lerp(1,reach/length,ease(lift/.38));
    this.wrist = {x:shoulder.x+dx*ratio,y:shoulder.y+dy*ratio};
    this.tilt = lift*clamp(Math.atan2(elbowX,elbowY),-.4,1.62);
  }

  attach(x,y,body) {
    if (this.raise < .001 || y<728) return body;
    const edge = 246 - 45*ease((y-940)/190);
    const ruffle = ease((Math.abs(x-552)-edge)/74) * ease((y-728)/166)*ease((1140-y)/86);
    const theta = -this.side*this.tilt*ruffle*.52;
    const dx=body.x-this.shoulder.x, dy=body.y-this.shoulder.y;
    return {
      x:this.shoulder.x + dx*Math.cos(theta)-dy*Math.sin(theta),
      y:this.shoulder.y + dy*Math.cos(theta)+dx*Math.sin(theta)-Math.abs(theta)*56
    };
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

  draw(draw) {
    const {side,elbow,wrist,style} = this;
    const [width,height,cx,cy,scale] = poses[style];
    const mirror = style === 'back' ? -side : side;
    const toward = Math.atan2(wrist.x-elbow.x,elbow.y-wrist.y);
    const open = style==='palm' || style==='back';
    const dx = elbow.x-wrist.x, dy = elbow.y-wrist.y;
    const length = Math.max(1,Math.hypot(dx,dy));
    const nx=dy/length, ny=-dx/length;
    const delta=this.angle-toward;
    const bend=clamp(Math.atan2(Math.sin(delta),Math.cos(delta)),-1.85,1.85);
    const angle=toward+bend;
    const cos=Math.cos(angle),sin=Math.sin(angle);
    const zoom = clamp(1+((this.depth??.47)-.47)*.72,.88,1.21);
    if(this.raise>.001) draw(style,open?28:8,24,(u,v)=>{
      let x = (u*width-cx)*scale*zoom;
      let y = (v*height-cy)*scale*zoom;
      if (open) {
        const column = clamp((u-.23-.13*v)*5.75,0,4);
        const a = Math.floor(column), b = Math.min(a+1,4);
        const extension = lerp(this.fingers[a],this.fingers[b],ease(column-a));
        const weight = ease((.48-v)/.37);
        y += weight*(1-extension)*89;
        x *= 1 - (.84-this.spread)*weight*.48;
      }
      x *= mirror;
      const fold = ease((v-.695)/.14);
      return {
        x:wrist.x + lerp(cos*x - sin*y,nx*x-ny*y*.72,fold),
        y:wrist.y + lerp(sin*x + cos*y,ny*x+nx*y*.72,fold)
      };
    });
    draw('sleeve',6,20,(u,v)=>{
      const w = (u-.5)*side*lerp(182*zoom,173,v);
      const t = .99*v + (10+42*v)/length;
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
