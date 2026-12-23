import {clamp, ease, lerp} from './physics.js';

function drawEye(ctx, iris, lash, side, pose) {
  const blink = side < 0 ? pose.closedL : pose.closedR;
  const open = (1 - blink) * (1 + pose.wide * .29 - pose.smile * .11);
  const center = side < 0 ? 545 : 856;
  const eyebrow = side < 0 ? pose.browL : pose.browR;
  ctx.save();
  ctx.translate(center,714);
  ctx.scale(side,1);
  ctx.save();
  ctx.translate(0, -103 - eyebrow*24 + 6*blink);
  ctx.rotate(-pose.frown*.2 + eyebrow*.06);
  ctx.fillStyle='#393455';
  ctx.beginPath();
  ctx.moveTo(-94,9);
  ctx.bezierCurveTo(-61,-21,18,-22,102,0);
  ctx.bezierCurveTo(12,-9,-36,2,-94,9);
  ctx.fill();
  ctx.restore();

  const corner = 9 - 16 * open;
  const inner = 19 - 8 * open;
  const top = 36 - 75 * open;
  const low = 36 + 10 * open;
  const opening = ease(open/.32);
  const lid = () => {
    ctx.moveTo(-82, inner);
    ctx.bezierCurveTo(-45,top, 17,top-7, 88,corner);
  };
  if (open > .014) {
    ctx.save();
    ctx.beginPath();
    lid();
    ctx.bezierCurveTo(64,low+4, 13,low, -82,inner);
    ctx.closePath();
    ctx.clip();
    const white = ctx.createLinearGradient(0,top,0,40);
    white.addColorStop(0,'#705161');
    white.addColorStop(.55,'#f7efee');
    white.addColorStop(1,'#fff9f5');
    ctx.fillStyle = white;
    ctx.fillRect(-100,-95,200,160);
    const eyeX = pose.gazeX * side * 24 - 1;
    const eyeY = pose.gazeY * 13 - 5;
    const s = 1 - pose.wide * .12;
    ctx.translate(eyeX,eyeY);
    ctx.scale(s*side,s);
    ctx.drawImage(iris,-65,-62,130,124);
    ctx.fillStyle = '#15112e';
    ctx.beginPath();
    ctx.ellipse(0,0,11,18,0,0,Math.PI*2);
    ctx.fill();
    ctx.fillStyle='#fff';
    for (const [x,y,r] of [[-4,-13,7],[11,-8,2],[-21,11,2.5]]) {
      ctx.beginPath();
      ctx.arc(x,y,r,0,Math.PI*2);
      ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle='rgba(125,59,52,.75)';
    ctx.lineWidth=2.3;
    ctx.beginPath();
    ctx.moveTo(-68,inner+6);
    ctx.bezierCurveTo(16,low,65,low+4,88,corner);
    ctx.stroke();
    ctx.fillStyle='#673437';
    for (let i=0;i<4;i++) {
      const x = 16 + i*14;
      const y = lerp(30,38-((x-10)**2)*.006,open);
      ctx.beginPath();
      ctx.moveTo(x-2,y-2);
      ctx.quadraticCurveTo(x+2,y+1,x+6,y+6);
      ctx.lineTo(x+2,y-2);
      ctx.fill();
    }
  }
  ctx.globalAlpha=opening;
  const ink = ctx.createLinearGradient(-80,0,100,0);
  ink.addColorStop(0,'#643030');
  ink.addColorStop(.52,'#170f1c');
  ink.addColorStop(1,'#3e2228');
  ctx.fillStyle=ink;
  ctx.beginPath();
  lid();
  ctx.quadraticCurveTo(105,corner-4,118,corner-24);
  ctx.quadraticCurveTo(101,corner-15,79,corner-23);
  ctx.bezierCurveTo(14,top-31,-51,top-24,-82,inner);
  ctx.fill();
  for (const [x,y,l] of [[-26,top-3,8],[16,top-2,11],[43,top+6,15],[65,corner-18,17],[83,corner-11,13]]) {
    ctx.beginPath();
    ctx.moveTo(x-7,y);
    ctx.quadraticCurveTo(x+4,y-4,x+11,y-l-4);
    ctx.quadraticCurveTo(x+8,y-3,x+3,y+3);
    ctx.fill();
  }
  ctx.globalAlpha = 1-opening;
  ctx.drawImage(lash,-98,-9,222,66);
  ctx.globalAlpha = 1;
  ctx.lineWidth=2;
  ctx.strokeStyle='rgba(158,72,61,.55)';
  ctx.beginPath();
  ctx.moveTo(-64,inner-28);
  ctx.bezierCurveTo(-28,top-38,25,top-45,68,corner-35);
  ctx.stroke();
  ctx.restore();
}

function drawMouth(ctx, parts, pose) {
  const jaw = clamp(pose.jaw);
  const round = clamp(pose.round * 1.5);
  const smile = clamp(pose.smile);
  const width = lerp(137 + smile * 53,93,round * .91) * (1-pose.frown*.13);
  const height = 22 + 109 * jaw + round*jaw*18;
  ctx.save();
  ctx.translate(703,927 + jaw * 13);
  ctx.globalCompositeOperation='lighter';
  const shapes = [
    [0,'neutral'],[.09,'barely-open'],[.22,'parted'],
    [.48,'ah-medium'], [.75,'smile'], [1,'ah']
  ];
  const next = shapes.findIndex(([value]) => value >= jaw);
  const [a, first] = shapes[Math.max(0,next-1)];
  const [b, last] = shapes[next];
  const t = b > a ? (jaw-a)/(b-a) : 0;
  const paint = (name, alpha) => {
    if (alpha <= 0) return;
    ctx.globalAlpha=alpha;
    const h = name === 'neutral' ? 54 : name === 'barely-open' ? 47 : height * 1.24;
    const w = name === 'o' || name === 'o-medium' ? width*1.42 : width;
    ctx.drawImage(parts[name],-w/2,-h*.46,w,h);
  };
  const blend=(name,amount)=>{
    if (!['smile','ah','ah-medium'].includes(name)) return paint(name,amount);
    const rounded=ease((round-.25)/.55);
    const grin=name==='smile'?ease((smile-.24)/.56):0;
    paint(name==='ah-medium'?'o-medium':'o',rounded*amount);
    paint('smile',amount*(1-rounded)*grin);
    paint(name==='ah-medium'?name:'ah',amount*(1-rounded)*(1-grin));
  };
  blend(first,1-t);
  blend(last,t);
  ctx.restore();
}

// A small moving facial texture is projected onto the same mesh as the skin.
// The mask keeps the eyebrows behind individual wisps of fringe.
export function makeFace(parts) {
  const canvas = document.createElement('canvas');
  canvas.width = 644;
  canvas.height = 544;
  const ctx = canvas.getContext('2d');
  const mask = document.createElement('canvas');
  mask.width = canvas.width;
  mask.height = canvas.height;
  const m = mask.getContext('2d');
  m.drawImage(parts.head, -380, -490);
  const pixels = m.getImageData(0,0,mask.width,mask.height);
  for (let i=0; i<pixels.data.length; i+=4) {
    const red = pixels.data[i], blue = pixels.data[i+2];
    pixels.data[i+3] = 255*clamp((red-blue+15)/34)*clamp((red-145)/45);
  }
  m.putImageData(pixels,0,0);
  function paint(pose) {
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.save();
    ctx.translate(-380,-490);
    drawEye(ctx,parts.irisL,parts.blink,-1,pose);
    drawEye(ctx,parts.irisR,parts.blink,1,pose);
    drawMouth(ctx,parts,pose);
    ctx.restore();
    ctx.globalCompositeOperation='destination-in';
    ctx.drawImage(mask,0,0);
    ctx.globalCompositeOperation='source-over';
    return canvas;
  }
  return {canvas,paint};
}
