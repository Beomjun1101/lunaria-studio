import {Rig} from './physics.js';
import {createModel} from './render.js';
import {FrameClock,PoseStream} from './clock.js';

import {prepareAvatar} from './refresh.js';
let canvas=document.querySelector('canvas');
const maltese=canvas.dataset.avatar==='maltese';
let model=await createModel(canvas,maltese?'maltese':'lunaria');
await model.select(maltese?'maltese':'lunaria');
let rig=new Rig();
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
  const ratio=Math.min(current.settings.eco?.67:1,model.budget?.scale??1)*Math.min(devicePixelRatio,current.settings.eco?1:2,2160/Math.max(innerWidth,innerHeight));
  const w=Math.round(innerWidth*ratio),h=Math.round(innerHeight*ratio);
  if(!w||!h)return;
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  const {goal,time,settings,hands}=current;
  rig.step(goal,clock.seconds,time,{...settings,avatar:maltese?1:0},hands);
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
  // A staged avatar refresh can replace the original physics module.
  rig=new rig.constructor();
  canvas.hidden=true;
  canvas.style.visibility='hidden';
}
const feed=new EventSource('frames');
let currentRelease='',ticket=0;
feed.addEventListener('refresh',async event=>{
  if(event.data===currentRelease)return;
  const serial=++ticket;
  let next;
  try{
    next=await prepareAvatar(canvas,maltese?'maltese':'lunaria',event.data);
    if(serial!==ticket||feed.readyState===EventSource.CLOSED){next.model.dispose();return;}
    const previous=model;
    rig=next.commit(rig,view);
    canvas=next.canvas;
    model=next.model;
    currentRelease=event.data;
    previous.dispose();
  }catch{if(next?.model!==model)next?.model.dispose();}
});
feed.onmessage=event=>{
  if(feed.readyState===EventSource.CLOSED)return;
  let data;
  try{data=JSON.parse(event.data);}catch{return;}
  frame(data);
};
feed.addEventListener('end',()=>{feed.close();clear();});
// CONNECTING uses the server's one-second retry. Keep drawing the
// relaxed pose through it. CLOSED (including revocation) is terminal.
feed.onerror=()=>{if(feed.readyState===EventSource.CLOSED)clear();};
