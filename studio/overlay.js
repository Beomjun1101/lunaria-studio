import {Rig} from './physics.js';
import {createModel} from './render.js';
import {interval} from './clock.js';

const canvas=document.querySelector('canvas');
const model=await createModel(canvas);
const rig=new Rig();
let reported=false;
let current, last=0, received=0, pending=false;
function draw(now){
  pending=false;
  if(!current)return;
  const ratio=Math.min(devicePixelRatio,2160/Math.max(innerWidth,innerHeight));
  const w=Math.round(innerWidth*ratio),h=Math.round(innerHeight*ratio);
  if(!w||!h)return;
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  const {goal,time,settings,hands}=current;
  const elapsed=last?Math.max(.005,Math.min(.05,(now-last)/1000)):interval/1000;
  last=now;
  rig.step(goal,elapsed,time,settings,hands);
  model.render(rig,{x:0,y:0,zoom:1});
  if(!reported){
    reported=true;
    fetch('ready',{cache:'no-store'}).catch(()=>{});
  }
  canvas.hidden=false;
  canvas.style.visibility='visible';
}
function frame(data){
  current=data;
  received=performance.now();
  if(!pending){pending=true;requestAnimationFrame(draw);}
}
function clear(){current=null;canvas.style.visibility='hidden';}
const feed=new EventSource('frames');
feed.onmessage=event=>frame(JSON.parse(event.data));
feed.addEventListener('end',()=>{clear();feed.close();});
setInterval(()=>{if(performance.now()-received>2700)clear();},500);
