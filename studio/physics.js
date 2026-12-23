import {Arm} from './hands.js';
export const clamp = (value, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, value));
export const lerp = (from, to, weight) => from + (to - from) * weight;
export const ease = x => clamp(x) ** 2 * (3 - 2 * clamp(x));

export const rest = {
  yaw:0, pitch:0, roll:0, x:0, y:0, gazeX:0, gazeY:0, closedL:0, closedR:0,
  jaw:0, smile:0, round:0, browL:0, browR:0, wide:0, frown:0
};

export function demo(time, cursor) {
  const pulse = (period, origin, width) => {
    const phase = (time + period - origin) % period;
    return phase < width ? Math.sin(Math.PI * phase / width) ** 1.5 : 0;
  };
  const blink = clamp(1.32 * (pulse(3.93, 2.11, .2) + pulse(7.86, 2.45, .16)));
  const talk = pulse(9.8, 3.4, 3.6);
  const sway = .67*Math.sin(time*.82) + .24*Math.sin(time*1.35);
  return {
    ...rest,
    yaw: .29 * sway + .065 * Math.sin(time * 1.82) + cursor.x * .64,
    pitch: .12 * Math.sin(time * 1.26) + cursor.y * .42 + talk * .09 * Math.sin(time * 5),
    roll: .17 * Math.sin(time * .91) - cursor.x * .24,
    x: .15 * sway, y: .06 * Math.cos(time * 1.15),
    gazeX:cursor.x * .82 - sway * .15, gazeY:cursor.y * .7,
    closedL:blink, closedR:blink, smile:.18 + .32 * pulse(6.2, 1.5, 3.1),
    jaw: talk * (.34 + .27 * Math.sin(time * 14) + .10 * Math.sin(time * 23)),
    round:talk * pulse(1.1, .4, .68), browL:.17 * sway, browR:.14 * sway
  };
}

export function express(pose, style) {
  switch (style) {
    case 'happy':
      return {...pose, smile:1, jaw:.32 + pose.jaw * .56, round:0, closedL:.25 + .75 * pose.closedL,
        closedR:.25 + .75 * pose.closedR, browR:.4, browL:.4, frown:0};
    case 'wink':
      return {...pose, closedL:1, smile:.88, roll:pose.roll * .62 - .5, browR:.48, frown:0};
    case 'surprise':
      return {...pose, jaw:.64 + pose.jaw * .3, wide:1, round:1, smile:0, browL:1, browR:1, frown:0};
    default: return pose;
  }
}

// A pinned chain of particles. Integrate inertia in world space, then restore
// each link's rest length. The root follows the exact mesh attachment point.
class Strand {
  constructor(count, length, gravity, drag, bend) {
    this.length = length;
    this.link = length / count;
    this.gravity = gravity;
    this.drag = drag;
    this.bend = bend;
    this.points = Array.from({length:count + 1}, () => ({x:0, y:0, vx:0, vy:0}));
    this.ready = false;
  }

  solve(root, dt, damping, lean, wind) {
    const points = this.points;
    if (!this.ready) {
      points.forEach((p,i) => { p.x = root.x; p.y = root.y + i * this.link; });
      this.ready = true;
    }
    const startX = points[0].x, startY = points[0].y;
    const steps = Math.max(1, Math.ceil(dt * 120));
    const step = dt / steps;
    const friction = Math.exp(-this.drag * damping * step);
    for (let iteration = 1; iteration <= steps; iteration++) {
      const anchor = points[0];
      anchor.x = lerp(startX, root.x, iteration / steps);
      anchor.y = lerp(startY, root.y, iteration / steps);
      for (let i = 1; i < points.length; i++) {
        const point = points[i], parent = points[i - 1];
        const distance = i * this.link;
        const targetX = anchor.x + lean * distance * (1 - .71 * distance / this.length);
        const ax = this.bend * (targetX - point.x) + wind * distance / this.length;
        const dx = point.x + point.vx * friction * step + ax * step * step - parent.x;
        const dy = point.y + point.vy * friction * step + this.gravity * step * step - parent.y;
        const angle = clamp(Math.atan2(dx, Math.max(dy, .1)), -.78, .78);
        const x = parent.x + this.link * Math.sin(angle);
        const y = parent.y + this.link * Math.cos(angle);
        point.vx = (x - point.x) / step;
        point.vy = (y - point.y) / step;
        point.x = x;
        point.y = y;
      }
    }
  }

  offset(t, amount) {
    const top = this.points[0];
    const position = clamp(t) * (this.points.length - 1);
    const index = Math.min(Math.floor(position), this.points.length - 2);
    const a = this.points[index], b = this.points[index + 1];
    return {
      x:(lerp(a.x, b.x, position - index) - top.x) * amount,
      y:(lerp(a.y, b.y, position - index) - top.y - t * this.length) * amount
    };
  }

  angle(t = 1) {
    const index = Math.max(1, Math.ceil(t * (this.points.length - 1)));
    const a = this.points[index - 1], b = this.points[index];
    return Math.atan2(b.x - a.x, b.y - a.y);
  }
}

// The fitted bodice follows the ribcage through a pair of damped springs.
// Attachment points for embroidery and jewelry share this displacement field.
class Bodice {
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  update(anchor, dt, damping, gain) {
    if (!this.last) {
      this.last = anchor;
      this.x = anchor.x;
      this.y = anchor.y;
    }
    const steps = Math.ceil(dt*120);
    const h = dt/steps;
    for (let i=1;i<=steps;i++) {
      const x = lerp(this.last.x,anchor.x,i/steps);
      const y = lerp(this.last.y,anchor.y,i/steps);
      this.vx += ((x-this.x)*274 - this.vx*14*damping)*h;
      this.vy += ((y-this.y)*312 - this.vy*15*damping)*h;
      this.x += this.vx*h;
      this.y += this.vy*h;
    }
    this.last = anchor;
    this.dx = gain * 19 * Math.tanh((this.x-anchor.x)/30);
    this.dy = gain * 14 * Math.tanh((this.y-anchor.y)/16);
  }
}

export class Rig {
  pose = {...rest};
  chestYaw = 0;
  chestLean = 0;
  hair = [new Strand(6, 610, 4100, 6, 31), new Strand(6, 600, 4400, 6.4, 33)];
  back = [new Strand(7, 1120, 6500, 5.6, 23), new Strand(7, 1120, 6250, 5.3, 25)];
  earrings = [new Strand(3, 89, 8900, 4.2, 2), new Strand(3, 89, 9150, 4.3, 2)];
  pin = [new Strand(2, 48, 6400, 4.6, 1), new Strand(2, 33, 6200, 4.2, 1)];
  pearls = [new Strand(2, 86, 8400, 5, 18), new Strand(2, 86, 8700, 5.1, 18)];
  pendant = new Strand(1, 91, 9900, 5.6, 12);
  waist = new Strand(1, 34, 6500, 5.1, 10);
  fringe = new Strand(2, 220, 4200, 8, 67);
  arms = [new Arm(-1),new Arm(1)];
  bodice = [new Bodice(),new Bodice()];

  // Coordinates are expressed in the original 1086 x 1448 illustration.
  step(goal, dt, time, settings, hands = []) {
    settings = {elastic:58,hands:true,...settings};
    this.settings = settings;
    this.time = time;
    const pose = this.pose;
    const turn = settings.turn / 70;
    for (const key of Object.keys(rest)) {
      const eyelid = key.startsWith("closed");
      const speed = eyelid ? 54 : key.startsWith('gaze') ? 27 : key === 'jaw' ? 31 : 12;
      pose[key] = lerp(pose[key], goal[key], 1 - Math.exp(-speed * dt));
    }
    this.yaw = clamp(pose.yaw * turn, -1, 1);
    this.nod = clamp(pose.pitch * turn, -1, 1);
    this.roll = clamp(pose.roll * turn, -1, 1) * .265;
    this.chestYaw = lerp(this.chestYaw, this.yaw, 1 - Math.exp(-7 * dt));
    this.chestLean = lerp(this.chestLean, this.roll, 1 - Math.exp(-6 * dt));
    this.shift = pose.x * 72 * turn;
    this.lift = pose.y * 42 * turn;
    this.breath = (Math.sin(time * 1.69) * 6 + Math.sin(time * 3.38 - .35) * 1.3) * settings.breath / 60;
    this.origin = {
      x:552 + this.shift + 33 * this.yaw + 125 * this.chestLean,
      y:466 + this.lift + 16 * this.nod - this.breath
    };
    const damping = .53 + settings.damping * .012;
    for (let i=0;i<2;i++) {
      this.arms[i].step(hands[i],dt,settings,this.origin);
      this.arms[i].joints(this.frame(i?860:247,812));
      this.bodice[i].update(this.frame(i?675:429,908),dt,damping,settings.elastic/62);
    }
    // Commit front/back ordering only while both hands and sleeves are
    // separated. Lock for the entire overlap, even if palm size jitters.
    const [a,b]=this.arms;
    const separate=(a.wrist.x+630<b.wrist.x || a.raise<.02 || b.raise<.02);
    if (separate && Math.abs(a.depth-b.depth)>.08) this.nearest=a.depth>b.depth?a:b;
    const wind = 230 * Math.sin(time * 1.72) + 120 * Math.sin(time * 2.55);
    this.fringe.solve(this.crown(700, 320), dt, damping, -this.roll, wind);
    this.locks = [this.crown(275, 660), this.crown(1120, 660)];
    this.ear = [this.crown(419, 838), this.crown(976, 838)];
    this.pins = [this.crown(1094, 493), this.crown(1142, 479)];
    for (let i = 0; i < 2; i++) {
      const stream = wind + 250 * Math.sin(1.93 * time + i * 2.65);
      this.hair[i].solve(this.locks[i], dt, damping, -this.roll * .91, stream);
      this.back[i].solve(this.crown(i ? 1090 : 290, 580), dt, damping, -this.roll * .68, stream * 1.45);
      this.earrings[i].solve(this.ear[i], dt, damping, 0, 0);
      this.pin[i].solve(this.pins[i], dt, damping, 0, 0);
      this.pearls[i].solve(this.torso(i ? 860 : 247, 812), dt, damping, 0, 0);
    }
    this.pendant.solve(this.torso(552, 928), dt, damping, 0, 0);
    this.waist.solve(this.torso(552, 1343), dt, damping, 0, 0);
  }

  // Project the convex face using a separate depth for the nose and cheeks.
  crown(u, v) {
    const x = (u - 702) * .526, y = (v - 925) * .526;
    const depth = Math.max(0, 1 - (x/238)**2 - ((y + 123)/255)**2);
    const nose = Math.exp(-((x*x + (y+49)**2)/2700));
    const dx = x * (1 - .052 * this.yaw**2) + this.yaw * (depth*37 + nose*9 - 9);
    const jaw = 10 * this.pose.jaw * ease((v - 874)/195);
    const dy = y + jaw + this.nod * (depth*22 + nose*6 - 5) + x * this.nod * this.yaw * .03;
    const cos = Math.cos(this.roll), sin = Math.sin(this.roll);
    return {x:this.origin.x + cos * dx - sin * dy, y:this.origin.y + sin * dx + cos * dy};
  }

  head(u, v) {
    const p = this.crown(u,v);
    const bangs = ease((v - 208)/530) * ease((780-v)/80) * ease((785-u)/112) * ease((u-385)/145);
    p.x += bangs * this.fringe.offset(.94, this.settings.sway / 85).x * .31;
    return p;
  }

  frame(x,y) {
    const weight = ease((1450 - y) / 774);
    const dy = this.breath * weight;
    const neck = ease((651-y)/109);
    const arm = ease((Math.abs(x-552)-184)/180);
    const dx = weight * (this.shift * .83 + this.chestYaw*37 + this.chestLean * 125);
    const roll = this.chestLean * .33;
    const stretch = 1 + this.breath * .0015 * weight - .014 * this.chestYaw**2 * weight;
    const shoulder = 1.9 * arm * Math.sin(this.time*1.92) * this.settings.breath/60;
    return {
      x:552 + (x - 552) * stretch + dx + neck * (this.origin.x - 552 - dx),
      y:y - dy + (x - 552) * roll * weight + this.lift * weight * .73 - neck * 129 + shoulder + Math.abs(this.chestYaw)*12*weight
    };
  }

  torso(x,y) {
    const side = x < 552 ? 0 : 1;
    const point = this.frame(x,y);
    const factor = ease((y-670)/213)*ease((1152-y)/153)*ease((285-Math.abs(x-552))/85);
    if (factor > 0) {
      const mix = ease((x-436)/232);
      const [left,right] = this.bodice;
      const dx = lerp(left.dx,right.dx,mix);
      point.x += factor*dx;
      point.y += factor*(lerp(left.dy,right.dy,mix)+Math.abs(dx)*.23);
    }
    return this.arms[side].attach(x,y,point);
  }

  rear(x,y) {
    const p = this.crown((x - 552) / .526 + 702, (y - 466) / .526 + 925);
    const t = clamp((y-274)/1160);
    const root = 1 - ease((y-225)/630);
    const tail = this.back[x < 552 ? 0 : 1].offset(t, this.settings.sway / 76 * this.settings.rear / 70);
    const follow = ease(t) * ease(Math.abs(x - 552)/280);
    const top = 1 - ease(y/415);
    return {
      x:lerp(x + this.shift * .46, p.x, root) + tail.x * follow - (x-552) * .13 * top,
      y:lerp(y - this.breath, p.y, root) + 52 * top + tail.y * follow
    };
  }
}
