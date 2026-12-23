import {Rig} from './physics.js';
import {createModel} from './render.js';
import {FrameClock,PoseStream} from './clock.js';

const canvas=document.querySelector('canvas');
const model=await createModel(canvas);
if(canvas.dataset.avatar==='maltese')await model.select('maltese');
const rig=new Rig();
const desktop=location.hash==='#desktop';
const view={x:0,y:0,zoom:1,desktop,broadcast:!desktop};
let reported=false,pending;
const stream=new PoseStream();
const clock=new FrameClock();
function draw(now){
  if(!stream.queue.length)return;
  pending=requestAnimationFrame(draw);
  if(!clock.due(now))return;
  const current=stream.sample(clock.stamp);
  if(!current)return clear();
  model.budget?.update(clock.seconds);
  const ratio=(model.budget?.scale??1)*Math.min(devicePixelRatio,2160/Math.max(innerWidth,innerHeight));
  const w=Math.round(innerWidth*ratio),h=Math.round(innerHeight*ratio);
  if(!w||!h)return;
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  const {goal,time,settings,hands}=current;
  rig.step(goal,clock.seconds,time,settings,hands);
  model.render(rig,view);
  if(!reported){
    reported=true;
    fetch('ready',{cache:'no-store'}).catch(()=>{});
  }
  canvas.hidden=false;
  canvas.style.visibility='visible';
}
function frame(data){
  const start=!stream.queue.length;
  stream.push(data,performance.now());
  if(start&&stream.queue.length)pending=requestAnimationFrame(draw);
}
function clear(){
  cancelAnimationFrame(pending);
  stream.clear();
  clock.next=null;
  canvas.style.visibility='hidden';
}
const feed=new EventSource('frames');
feed.onmessage=event=>frame(JSON.parse(event.data));
feed.addEventListener('end',()=>{clear();feed.close();});
feed.onerror=()=>{if(feed.readyState===EventSource.CLOSED)clear();};
