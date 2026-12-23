import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {FrameClock,interval} from '../studio/clock.js';
import {Rig,ExpressionMixer,demo,rest,clamp} from '../studio/physics.js';
import {gestureDemo} from '../studio/hands.js';

// Run startup and the animation loop with no capture devices, HTTP or GPU.
const source=readFileSync(new URL('../studio/app.js',import.meta.url),'utf8')
  .replace(/^import .*;$/gm,'').replaceAll('import.meta.url','"file:///studio/app.js"');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
async function studio(missing=[]){
  const ui={},state={},supports=key=>!missing.includes(key);
  function element(id){
    return {id,children:[],parentElement:{},previousElementSibling:{},dataset:{},
      classList:{toggle(){}},style:{setProperty(){}},setAttribute(k,v){this[k]=v;},
      addEventListener(){},querySelector:()=>({}),querySelectorAll:()=>[]};
  }
  for(const [,id] of html.matchAll(/ id="([^"]+)"/g))ui[id]=element(id);
  const tab=element('voiceTab'),happy=element('happy');
  tab.dataset.tab='voice';
  happy.dataset.pose='happy';
  ui.expressions.querySelectorAll=()=>[happy];
  ui.tabs.querySelector=()=>tab;
  ui.tabs.children=[tab];
  ui.emotion.value=80;
  ui.reach.value=70;
  ui.hands.checked=true;
  ui.stage.clientWidth=960;
  ui.stage.clientHeight=540;
  ui.avatar.toBlob=()=>{};
  if(supports('stream'))ui.avatar.captureStream=()=>{};
  ui.broadcast.showModal=ui.alignDialog.showModal=()=>{};
  ui.stage.requestFullscreen=()=>{};
  const document={
    getElementById:id=>ui[id],querySelectorAll:s=>s.startsWith('input')?[ui.emotion,ui.reach]:[],
    addEventListener(){},exitFullscreen(){},fullscreenEnabled:supports('fullscreen'),
    body:{classList:{contains:name=>name==='only'&&state.only}}
  };
  class Context {get audioWorklet(){throw Error('Unexpected AudioContext');}}
  const window={addEventListener(){},AudioContext:Context,Audio:class {},
    AudioWorkletNode:supports('worklet')?class {}:undefined,
    MediaRecorder:supports('recorder')?class {}:undefined};
  const navigator={mediaDevices:supports('media')?{getUserMedia(){throw Error('Unexpected camera request');}}:null};
  const nodes={privateCameraData:true};
  const context={
    document,window,navigator,devicePixelRatio:1,URL,Image:class {},setInterval(){},
    requestAnimationFrame:fn=>{state.next=fn;},FrameClock,Rig,ExpressionMixer,demo,rest,clamp,gestureDemo,
    setupVoice(){state.voice=true;return {stop(){}};},
    connectOutput(){return {send(goal,time,settings,hands){state.packet={goal,settings,hands};}};},
    createJointMonitor:()=>()=>{},
    createCamera:(_,update)=>({
      start(){this.active=true;update('live');},stop(){this.active=false;update('off');},
      read:()=>({...rest,nodes,hands:[]}),nodes:()=>nodes
    }),
    createAlignment:(_,start)=>{
      state.align=()=>{state.active=true;start();};
      return {close(){state.active=false;},get active(){return state.active;},
        correct:(live,reach)=>({...live,x:reach/100}),
        draw(data){assert.equal(data,nodes);state.preview=true;}};
    },
    createModel:async()=>({thumbnail(){},render(_,view){state.view={...view};}})
  };
  await runInNewContext('(async()=>{'+source+'})()',context);
  let now=0;
  const tick=()=>state.next(now+=interval);
  return {state,ui,tab,happy,tick};
}

test('Unsupported APIs hide only their own controls while demo and manual gestures still work',async()=>{
  const {ui,tab,state,tick}=await studio(['media','fullscreen','recorder']);
  for(const item of [ui.webcam,ui.microphone,ui.record,ui.expand,ui.hands.parentElement,ui.reach.parentElement,
    ui.gestureHint,ui.alignOpen,ui.status,tab])assert.ok(item.hidden,item.id);
  assert.ok(!state.voice && !ui.capture.hidden);
  tick();
  assert.equal(state.view.broadcast,true);
  ui.manual.onclick();
  tick();
  assert.equal(state.view.broadcast,false);
  assert.equal(state.packet.hands.length,2);
});

test('Camera, voice, recording and fullscreen capability checks are independent',async()=>{
  for(const key of ['recorder','stream','worklet']){
    const {ui,tab}=await studio([key]);
    assert.equal(ui.webcam.hidden,false);
    assert.equal(ui.expand.hidden,false);
    assert.equal(ui.record.hidden,key!=='worklet');
    assert.equal(tab.hidden,key==='worklet');
  }
});

test('Alignment restores tracking and keeps raw landmarks out of broadcast packets',async()=>{
  const {ui,tab,happy,state,tick}=await studio();
  assert.ok(!tab.hidden && state.voice && !ui.record.hidden);
  ui.webcam.onclick();
  ui.hands.checked=false;
  ui.hands.onchange();
  ui.manual.onclick();
  state.align();
  happy.onclick();
  tick();
  assert.ok(state.preview && state.active && state.packet.settings.hands);
  assert.equal(state.packet.hands.length,0);
  assert.equal(state.packet.goal.x,.7);
  assert.ok(state.packet.goal.smile>0 && state.packet.goal.smile<1);
  assert.equal(state.view.broadcast,false);
  assert.ok(!JSON.stringify(state.packet).includes('privateCameraData'));
  ui.webcam.onclick();
  tick();
  assert.equal(state.active,false);
  assert.equal(state.view.broadcast,true);
  ui.plus.onclick();
  ui.studioCloseup.checked=true;
  ui.studioCloseup.onchange();
  tick();
  assert.equal(state.view.zoom,1);
  assert.equal(state.view.broadcast,false);
  state.only=true;
  tick();
  assert.equal(state.view.broadcast,true);
});
