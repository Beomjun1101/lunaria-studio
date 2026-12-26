import {liveCheck} from '../studio/live-check.js';
import {setupVtsFace} from '../studio/vts-face.js';
import {avatarFor} from '../studio/avatars.js';
import {projection} from '../studio/render.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {FPS,FrameClock,interval} from '../studio/clock.js';
import {Greeting,HeadShake} from '../studio/greeting.js';
import {avatarWindow} from '../studio/avatar-window.js';
import {createShareWindow} from '../studio/share-window.js';
import {mirrorFrame,studioOrigin} from '../studio/game-overlay.js';
import {Rig,ExpressionMixer,demo,rest,clamp,BlinkGate,HeadContinuity} from '../studio/physics.js';

// Run startup and the animation loop with no capture devices, HTTP or GPU.
const source=readFileSync(new URL('../studio/app.js',import.meta.url),'utf8')
  .replace(/^import .*;$/gm,'').replaceAll('import.meta.url','"file:///studio/app.js"');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const shortcuts=readFileSync(new URL('../studio/shortcuts.js',import.meta.url),'utf8')
  .replaceAll('export function ','function ');
function field(ui,row,column=0){return ui.keyRows.children[row].children[column];}
function edit(ui,row,column,value){
  const select=field(ui,row,column);
  select.value=value;select.onchange();
}
async function studio(missing=[],storage=new Map(),host={}){
  const ui={},state={cameraEvents:[],mediaRequests:0,requested:[]},supports=key=>!missing.includes(key);
  function element(id){
    return {id,children:[],parentElement:{},previousElementSibling:{},dataset:{},
      append(...nodes){this.children.push(...nodes);},
      replaceChildren(...nodes){this.children=nodes;},
      removeAttribute(k){delete this[k];},
      classList:{toggle(){}},style:{setProperty(){}},setAttribute(k,v){this[k]=v;},
      addEventListener(){},querySelector:()=>({}),querySelectorAll:()=>[]};
  }
  for(const [,id] of html.matchAll(/ id="([^"]+)"/g))ui[id]=element(id);
  const avatarTab=element('avatarTab');
  avatarTab.dataset.tab='character';
  const tab=element('voiceTab');
  tab.dataset.tab='voice';
  const buttons=Array.from(html.matchAll(/data-pose="(\w+)"[^>]*><canvas><\/canvas>([^<]+)/g),([,pose,name])=>{
    const b=element(pose);
    b.dataset.pose=pose;b.textContent=name;
    return b;
  });
  const [natural,happy]=buttons;
  ui.expressions.querySelectorAll=()=>buttons.slice(0,4);
  ui.extraPoses.querySelectorAll=()=>buttons.slice(4);
  ui.tabs.children=[avatarTab,tab];
  ui.tabs.querySelector=selector=>ui.tabs.children.find(b=>selector==='[data-tab="'+b.dataset.tab+'"]');
  avatarTab.click=()=>avatarTab.onclick();
  ui.panel.click=()=>ui.panel.onclick();
  ui.avatar.addEventListener=type=>{(state.avatarListeners??=[]).push(type);};
  ui.emotion.defaultValue=ui.emotion.value=80;
  ui.reach.defaultValue=ui.reach.value=70;
  ui.frontMount['aria-pressed']='true';
  ui.lapMount['aria-pressed']='false';
  ui.stage.clientWidth=960;
  ui.stage.clientHeight=540;
  ui.avatar.toBlob=()=>{};
  if(supports('stream'))ui.avatar.captureStream=()=>{};
  ui.broadcast.close=ui.broadcast.showModal=ui.alignDialog.showModal=()=>{};
  ui.stage.requestFullscreen=()=>{};
  const documentEvents={};
  const document={
    createElement:element,
    querySelector:()=>null,
    getElementById:id=>ui[id],querySelectorAll:s=>s.startsWith('input')?[ui.emotion,ui.reach]:[],
    addEventListener(type,fn){(documentEvents[type]??=[]).push(fn);},
    exitFullscreen(){},fullscreenEnabled:supports('fullscreen'),
    body:{classList:{contains:name=>state[name],toggle:name=>state[name]=!state[name]}}
  };
  state.setHidden=hidden=>{
    document.hidden=hidden;
    for(const fn of documentEvents.visibilitychange)fn();
  };
  class Context {get audioWorklet(){throw Error('Unexpected AudioContext');}}
  const events={};
  const navigator={platform:host.platform,userAgent:host.userAgent,mediaDevices:supports('media')?{getUserMedia(){state.mediaRequests++;throw Error('Unexpected camera request');}}:null};
  const window={...host,navigator,localStorage:{getItem:key=>storage.get(key),setItem:(k,v)=>storage.set(k,v)},addEventListener(type,fn){(events[type]??=[]).push(fn);},AudioContext:Context,Audio:class {},
    AudioWorkletNode:supports('worklet')?class {}:undefined,
    MediaRecorder:supports('recorder')?class {}:undefined};
  const nodes={privateCameraData:true};
  const context={
    createShareWindow,FPS,performance:host.performance,Worker:host.Worker,
    studioOrigin,liveCheck,setupVtsFace,BlinkGate,HeadContinuity,avatarWindow,projection,avatarFor,document,window,navigator,devicePixelRatio:1,URL,Image:class {},setInterval(fn){state.checkVersion=fn;},setTimeout(){},clearTimeout(){},
    location:{reload(){state.reloaded=true;}},
    fetch:async()=>({ok:true,headers:{get:()=>state.remoteBuild}}),
    requestAnimationFrame:fn=>{state.next=fn;},FrameClock,Rig,Greeting,HeadShake,ExpressionMixer,demo,rest,clamp,
    setupPresets(){},
    setupBackgrounds(){return {reset(){},selection:()=>'sky',restore:async()=>''};},
    setupVoice(){state.voice=true;return {get active(){return state.micActive;},stop(){},reset(){},speech(){return state.speech??null;}};},
    connectOutput(){return {send(goal,time,settings,hands){state.packet={goal,settings,hands};}};},
    createJointMonitor:()=>()=>{},
    createCamera:(_,update)=>({
      setFaceOnly(enabled){state.faceOnly=enabled;},
      start(){state.cameraEvents.push('start');this.active=true;update('live');
        state.loseCamera=()=>{this.active=false;update('off','복구 실패');};},
      stop(){state.cameraEvents.push('stop');this.active=false;update('off');},
      setMount(mount){state.mount=mount;},
      setCalibrationAvatar(id){state.calibrationId=id;},
      captureCalibration(){return state.fit;},
      restoreCalibration(data){state.restored=data;return !!data;},
      beginGuide(){state.guide={step:'front',progress:0};},
      get guide(){return state.guide;},
      cancelGuide(){state.guide=null;},
      read:()=>({...rest,...state.live,nodes,hands:state.live?.hands??[]}),nodes:()=>nodes
    }),
    createAlignment:(_,start)=>{
      state.align=()=>{state.active=true;start();};
      return {close(){state.active=false;},get active(){return state.active;},
        correct:(live,reach)=>({...live,x:reach/100}),
        draw(data){assert.equal(data,nodes);state.preview=true;}};
    },
    createModel:async(_,preferred)=>{
      state.requested.push(preferred);
      return {
        async select(id){state.requested.push(id);state.avatar=id;},thumbnail(){},
        render(rig,view,target,viewport){
          if(view)state.previews=(state.previews??0)+1;
          state.view={...view};
          state.render={rig,target,viewport};
        },
        releaseMirror(){state.released=true;}
      };
    }
  };
  host.prepare?.(context,ui);
  Object.assign(context,runInNewContext('(()=>{'+shortcuts+';return {expressionKeys,shortcutEditor};})()',context));
  await runInNewContext('(async()=>{'+source+'})()',context);
  const key=(type,code)=>events[type].forEach(fn=>fn({code,preventDefault(){}}));
  let now=0;
  const tick=()=>state.next(now+=interval);
  return {state,ui,tab,happy,natural,tick,key};
}

test('Held expressions reach normal avatar output, X restores smile and reset clears holds',async()=>{
  const {ui,state,natural,happy,tick,key}=await studio();
  const frames=()=>{for(let i=0;i<20;i++)tick();};
  const hands=[null,null];
  ui.webcam.onclick();
  natural.onclick();
  state.live={jaw:.19,yaw:.42,hands};
  key('keydown','KeyZ');
  frames();
  assert.equal(state.packet.goal.joy,1);
  assert.equal(state.packet.goal.yaw,.42);
  assert.equal(state.packet.hands,hands);
  assert.equal(ui.shortcuts.dataset.active,'laugh');
  assert.match(ui.shortcutStatus.textContent,/웃는 중/);
  key('keydown','KeyC');
  frames();
  assert.equal(ui.shortcuts.dataset.active,'wave');
  assert.match(ui.shortcutStatus.textContent,/인사/);
  assert.ok(!state.packet.goal.joy);
  assert.ok(!JSON.stringify(state.packet).match(/privateCameraData|Key[ZCX]|wave|laugh/));
  const jaw=state.packet.goal.jaw;
  const hand=JSON.stringify(state.packet.hands[1]);
  tick();
  assert.equal(state.packet.goal.jaw,jaw);
  assert.ok(state.packet.hands[1]&&!state.packet.hands[0]);
  assert.notEqual(JSON.stringify(state.packet.hands[1]),hand);
  key('keyup','KeyC');
  frames();
  assert.equal(state.packet.goal.joy,1);
  key('keydown','KeyX');
  key('keyup','KeyX');
  frames();
  assert.equal(happy['aria-pressed'],true);
  assert.equal(ui.shortcuts.dataset.active,'happy');
  assert.equal(state.packet.goal.smile,.72);
  assert.equal(state.packet.goal.jaw,.19);
  key('keyup','KeyZ');
  key('keydown','KeyC');
  frames();
  ui.reset.onclick();
  frames();
  assert.equal(state.packet.goal.jaw,.19);
  assert.equal(ui.shortcuts.dataset.active,'happy');
});

test('Only Maltese loads and renders even after a retired or unknown selection',async()=>{
  const picker=html.match(/<select [^>]*id="avatarPicker"[^>]*>[\s\S]*?<\/select>/)?.[0];
  assert.match(picker,/^<select [^>]*\bhidden\b/);
  assert.deepEqual([...picker.matchAll(/<option value="([^"]+)"/g)].map(m=>m[1]),['maltese']);
  for(const id of [null,'maltese','lunaria','pingttuk','unknown']){
    const store=new Map([
      ['lunaria.motion.maltese',JSON.stringify({wardrobe:1,emotion:72})],
      ['lunaria.motion',JSON.stringify({wardrobe:2,emotion:40})],
      ['lunaria.motion.pingttuk',JSON.stringify({wardrobe:0,emotion:30})],
      ['lunaria.broadcastLayout.maltese',JSON.stringify({placeX:.71,placeSize:1.18})]
    ]);
    if(id)store.set('lunaria.avatar',id);
    const {ui,state,tick}=await studio([],store);
    tick();
    assert.deepEqual(state.requested,['maltese','maltese']);
    assert.equal(store.get('lunaria.avatar'),'maltese');
    assert.equal(ui.avatarPicker.value,'maltese');
    assert.equal(state.calibrationId,'maltese');
    assert.equal(state.render.rig.profile.id,'maltese');
    const {avatar,wardrobe,emotion,placeX,placeSize}=state.packet.settings;
    assert.deepEqual([avatar,wardrobe,emotion,placeX,placeSize],[1,1,72,.71,1.18]);
    assert.deepEqual(state.cameraEvents,[]);
    assert.equal(state.mediaRequests,0);
  }
});

test('Head shake button and assigned key layer one motion over the live face and output',async()=>{
  for(const id of ['lunaria','maltese']){
    const store=new Map([['lunaria.avatar',id]]);
    const {state,ui,tick,key,natural}=await studio([],store);
    ui.webcam.onclick();
    natural.onclick();
    state.live={yaw:.1,closedL:1,jaw:.21};
    tick();
    assert.equal(ui.headShake['aria-keyshortcuts'],undefined);
    ui.addShortcut.onclick();
    edit(ui,3,1,'shake');
    assert.equal(ui.headShake['aria-keyshortcuts'],'A');
    assert.equal(field(ui,3,2).disabled,true);
    assert.equal(field(ui,3,2).children[0].textContent,'한 번 재생');
    for(const play of [()=>ui.headShake.onclick(),()=>key('keydown','KeyA')]){
      play();
      const yaws=[];
      for(let n=0;n<55;n++){
        tick();
        const {goal}=state.packet;
        yaws.push(goal.yaw);
        assert.equal(goal.jaw,.21);
        assert.equal(goal.closedL,1);
        assert.equal(natural['aria-pressed'],true);
        assert.doesNotMatch(JSON.stringify(state.packet),/KeyA|shake/);
        if(n===5){
          assert.equal(ui.headShake.disabled,true);
          assert.equal(ui.shortcuts.dataset.active,'shake');
        }
      }
      assert.ok(Math.min(...yaws)<-.3&&Math.max(...yaws)>.45);
      assert.equal(yaws.at(-1),.1);
      assert.equal(ui.headShake.disabled,false);
      assert.equal(ui.shortcuts.dataset.active,'natural');
    }
    key('keyup','KeyA');
    assert.deepEqual(state.cameraEvents,['start']);
    const reloaded=await studio([],store);
    assert.equal(field(reloaded.ui,3,1).value,'shake');
  }
});

test('Maltese webcam runs the expression guide inline and closes it without stopping the webcam',async()=>{
  const {state,ui,tick}=await studio([],new Map([['lunaria.avatar','maltese']]));
  ui.webcam.onclick();
  const sequence=['front','left','right','eyes','winkL','winkR','closed','puff','open','smile'];
  for(const [i,step] of sequence.entries()){
    state.guide={step,progress:0,index:i+1,count:sequence.length};
    for(let j=0;j<50;j++)tick();
    assert.equal(ui.faceGuide.hidden,false);
    assert.equal(ui.guideProgress.value,0);
    assert.ok(ui.guideCount.textContent.startsWith((i+1)+' / 10'));
    assert.ok(ui.guideTitle.textContent.length>4);
    assert.equal(ui.retryReference.hidden,step!=='puff');
    if(step==='puff'){
      state.guide.retryCheeks=true;
      tick();
      assert.equal(ui.retryReference.hidden,true);
      assert.equal(ui.guideTitle.textContent,'볼에 힘을 빼 주세요');
      assert.ok(ui.guideCount.textContent.startsWith((i+1)+' / 10'));
    }
  }
  state.guide={step:'done',progress:1,count:10,index:10};
  tick();
  assert.equal(ui.guideCount.textContent,'10 / 10');
  for(let j=0;j<65;j++)tick();
  assert.equal(ui.faceGuide.hidden,true);
  assert.equal(ui.restartGuide.hidden,false);
  assert.deepEqual(state.cameraEvents,['start']);
});

test('Maltese opens on a smile and settles back after laughing and waving',async()=>{
  const store=new Map([['lunaria.avatar','maltese'],['lunaria.defaultPose.maltese','natural'],
    ['lunaria.defaultPose','natural']]);
  const {state,ui,tick,key}=await studio([],store);
  assert.equal(ui.defaultPose.value,'happy');
  ui.webcam.onclick();
  state.live={frown:.8};
  const checkSmile=()=>{
    const {goal}=state.packet;
    assert.ok(goal.smile>=.72);
    assert.equal(goal.frown,0);
    for(const field of ['closedL','closedR','jaw'])assert.equal(goal[field],0);
  };
  tick();checkSmile();
  for(const code of ['KeyZ','KeyC']){
    key('keydown',code);
    for(let i=0;i<28;i++)tick();
    if(code==='KeyZ')assert.equal(state.packet.goal.closedL,1);
    else assert.ok(state.packet.goal.smile>.8);
    key('keyup',code);
    for(let i=0;i<44;i++)tick();
    checkSmile();
  }
  assert.equal(store.get('lunaria.defaultPose'),'natural');
});

test('Saved default survives reload and remains independent of X',async()=>{
  const storage=new Map([['lunaria.defaultPose.v2.maltese','bogus']]);
  const {ui,key,happy}=await studio([],storage);
  assert.equal(ui.defaultPose.value,'happy');
  ui.defaultPose.value='natural';
  ui.defaultPose.onchange();
  key('keydown','KeyX');
  assert.equal(happy['aria-pressed'],true);
  assert.equal(ui.defaultPose.value,'natural');
  const again=await studio([],storage);
  assert.equal(again.natural['aria-pressed'],true);
});

test('Speech drives the mouth without a camera and a silent mic never overrides visible lips',async()=>{
  const {state,ui,tick}=await studio();
  const frames=()=>{for(let i=0;i<18;i++)tick();};
  state.speech={jaw:.64,round:.33,speaking:true};
  frames();
  assert.equal(state.packet.goal.jaw,.64);
  assert.equal(ui.speechStatus.dataset.active,'true');
  state.speech={jaw:0,round:0,speaking:false};
  frames();
  assert.equal(ui.speechStatus.dataset.active,'false');
  assert.equal(state.packet.goal.jaw,0);
  ui.webcam.onclick();
  state.live={jaw:.42,round:.37};
  frames();
  assert.equal(state.packet.goal.jaw,.42);
  assert.equal(state.packet.goal.round,.37);
  state.live={jaw:0,round:0};
  frames();
  assert.equal(state.packet.goal.jaw,0);
  state.live={jaw:.42};
  assert.doesNotMatch(JSON.stringify(state.packet),/speaking|speech|privateCameraData/);
  state.speech=null;
  frames();
  assert.equal(state.packet.goal.jaw,.42);
  assert.equal(ui.speechStatus.hidden,true);
});

test('Maltese live lips open, close and keep the same maximum with or without microphone input',async()=>{
  const {state,ui,tick}=await studio([],new Map([['lunaria.avatar','maltese']]));
  ui.webcam.onclick();
  for(const speech of [null,{jaw:0,round:0,speaking:false},{jaw:.08,round:.1,speaking:true}]){
    state.speech=speech;
    for(const jaw of [0,.15,.48,1,.18,0]){
      state.live={jaw};
      for(let i=0;i<14;i++)tick();
      const rendered=state.render.rig.pose.jaw;
      assert.ok(rendered<=.87001);
      if(jaw>0)assert.ok(rendered>=Math.min(.86,jaw)-.002);
      else if(!speech?.speaking)assert.ok(rendered<.002);
    }
  }
});

test('Unsupported APIs hide only their own controls while the attention pose still works',async()=>{
  const {ui,tab,state,tick}=await studio(['media','fullscreen','recorder']);
  for(const item of [ui.webcam,ui.microphone,ui.record,ui.expand,ui.cameraMount,ui.reach.parentElement,
    ui.alignOpen,ui.status,tab])assert.ok(item.hidden,item.id);
  assert.ok(!state.voice && !ui.capture.hidden);
  tick();
  assert.equal(state.view.broadcast,true);
  ui.attention.onclick();
  tick();
  assert.equal(state.view.broadcast,true);
  assert.equal(state.packet.settings.attention,true);
  assert.equal(state.packet.hands.length,0);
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
  ui.attention.onclick();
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
  ui.placeSize.value='110';
  ui.placeSize.oninput();
  ui.studioCloseup.checked=true;
  ui.studioCloseup.onchange();
  tick();
  assert.equal(state.view.zoom,1);
  assert.equal(state.packet.settings.placeSize,1.1);
  assert.equal(state.view.broadcast,false);
  state.only=true;
  tick();
  assert.equal(state.view.broadcast,true);
});

test('Hosted pop-out shares the live camera rig and follows broadcast sliders independently of close-up',async()=>{
  const calls=[],token='a'.repeat(64);
  const canvas={toBlob(done,type){done({type});}};
  const host={
    location:{origin:studioOrigin},screen:{availWidth:1920,availHeight:1200},
    document:{createElement(tag){assert.equal(tag,'canvas');return canvas;}},
    async fetch(url,{headers,body}){
      calls.push({action:url.split('/').pop(),headers,body});
      return {ok:true,status:200,json:async()=>({token,layout:1})};
    }
  };
  const {ui,state,tick}=await studio([],new Map(),host);
  ui.wardrobe.value='1';ui.wardrobe.onchange();
  ui.webcam.onclick();
  state.live={gazeX:.3};
  ui.placeX.value='42';ui.placeX.oninput();
  ui.placeY.value='97';ui.placeY.oninput();
  tick();
  const {rig}=state.render;
  assert.equal(state.packet.goal.gazeX,.3);
  assert.equal(calls.length,0);

  await ui.gameStart.onclick();
  assert.equal(ui.onair['data-window'],'active');
  async function checkFrame(size,closeup){
    await tick();
    assert.equal(state.render.rig,rig);
    assert.equal(state.render.target,canvas);
    assert.equal(state.view.broadcast,!closeup);
    assert.equal(rig.settings.avatar,1);
    assert.equal(rig.settings.wardrobe,1);
    const {placeSize,placeX,placeY}=rig.settings;
    assert.deepEqual([placeSize,placeX,placeY],[size,.42,.97]);
    const expected=mirrorFrame(ui.stage.clientWidth,ui.stage.clientHeight,host.screen,rig.settings,projection);
    assert.deepEqual(state.render.viewport,expected.viewport);
    const {action,headers,body}=calls.at(-1);
    assert.equal(action,'frame');
    assert.equal(headers['X-Lunaria-Overlay'],token);
    assert.deepEqual(JSON.parse(headers['X-Lunaria-Layout']),expected.layout);
    assert.deepEqual(body,{type:'image/png'});
    return expected.layout;
  }
  const initial=await checkFrame(1,false);
  ui.studioCloseup.checked=true;ui.studioCloseup.onchange();
  assert.deepEqual(await checkFrame(1,true),initial);
  state.live.gazeX=-.45;
  ui.placeSize.value='135';ui.placeSize.oninput();
  assert.notDeepEqual(await checkFrame(1.35,false),initial);
  assert.equal(state.packet.goal.gazeX,-.45);

  await ui.gameStart.onclick();
  state.live.gazeX=.1;
  tick();
  assert.equal(ui.onair['data-window'],'off');
  assert.ok(state.released && !state.render.target);
  assert.equal(state.render.rig,rig);
  assert.equal(state.packet.goal.gazeX,.1);
  assert.deepEqual(calls.map(call=>call.action),['open','frame','frame','frame','stop']);
  assert.deepEqual(state.cameraEvents,['start']);
  assert.equal(state.mediaRequests,0);
});

test('Front and smile start selected, guided setup can be skipped or restarted and attention does not stop the face',async()=>{
  const {ui,state,happy,tick}=await studio();
  assert.match(html,/id="frontMount" aria-pressed="true"/);
  assert.match(html,/data-pose="happy" aria-pressed="true"/);
  assert.doesNotMatch(html,/data-hand=|id="(?:manual|gestures|shake)"|양손 직접 움직이기/);
  ui.lapMount.onclick();
  assert.equal(state.mount,'lap');
  ui.webcam.onclick();
  ui.restartGuide.onclick();
  for(const [i,step] of ['front','left','right','eyes','closed','open','smile','done'].entries()){
    state.guide={step,progress:.7,hint:'테스트'};
    tick();
    assert.equal(ui.faceGuide.hidden,false);
    assert.match(ui.guideCount.textContent,new RegExp('^'+Math.min(7,i+1)+' / 7'));
    assert.equal(ui.guideProgress.value,.7);
    assert.ok(!('guide' in state.packet.goal));
  }
  ui.skipGuide.onclick();
  assert.equal(ui.faceGuide.hidden,true);
  state.live={jaw:.52,closedL:1,yaw:.33};
  ui.attention.onclick();
  for(let i=0;i<18;i++)tick();
  assert.equal(state.packet.settings.attention,true);
  assert.equal(state.packet.goal.closedL,1);
  assert.equal(state.packet.goal.jaw,.52);
  assert.equal(state.packet.goal.yaw,.33);
  assert.ok(state.packet.goal.smile>.6);
  ui.reset.onclick();
  assert.equal(happy['aria-pressed'],true);
  assert.equal(ui.attention['aria-pressed'],'false');
  assert.equal(state.mount,'front');
});

test('Broadcast layout persists through reload, close-up and reset',async()=>{
  const storage=new Map();
  const a=await studio([],storage);
  for(const [id,value] of Object.entries({placeX:38,placeY:76,placeSize:150})){
    a.ui[id].value=value;
    a.ui[id].oninput();
  }
  const {ui,tick,state}=await studio([],storage);
  ui.studioCloseup.checked=true;
  ui.studioCloseup.onchange();
  tick();
  const s=state.packet.settings;
  assert.deepEqual([s.placeX,s.placeY,s.placeSize],[.38,.76,1.5]);
  ui.resetLayout.onclick();
  tick();
  assert.deepEqual([s.placeX,s.placeY,s.placeSize],[.922,1,1.5]);
  assert.equal(ui.percent.textContent,'150%');
  ui.reset.onclick();
  tick();
  assert.deepEqual([s.placeX,s.placeY,s.placeSize],[.922,1,1]);
});

test('Only the studio size slider resizes the avatar and the toolbar reveals that slider',async()=>{
  const {ui,state,tick,tab}=await studio();
  for(const id of ['minus','plus','fit','zoom'])assert.equal(ui[id],undefined);
  assert.equal(ui.avatar.ondblclick,undefined);
  assert.ok(!state.avatarListeners?.includes('wheel'));
  ui.placeSize.value='111.8';
  ui.placeSize.oninput();
  assert.equal(ui.percent.textContent,'111.8%');
  assert.equal(ui.placeSize.previousElementSibling.value,'111.8%');

  tab.onclick();
  ui.panel.click();
  assert.ok(state.clean && ui.character.hidden);
  let focused=false,scrolled=false;
  ui.placeSize.focus=()=>{focused=true;};
  ui.placeSize.scrollIntoView=()=>{scrolled=true;};
  ui.sizeShortcut.onclick();
  assert.ok(focused && scrolled && !state.clean && !ui.character.hidden);

  ui.avatar.setPointerCapture=()=>{};
  ui.avatar.getBoundingClientRect=()=>({width:800,height:600});
  ui.avatar.onpointerdown({pointerId:1,clientX:200,clientY:150});
  ui.avatar.onpointermove({pointerId:1,clientX:240,clientY:180});
  ui.avatar.onlostpointercapture();
  tick();
  assert.equal(state.packet.settings.placeSize,111.8/100);
  assert.ok(Number.isFinite(state.packet.settings.placeX));
  assert.notEqual(state.packet.settings.placeX,.922);
});

test('Hover leaves the face alone while dragging pans the preview and camera gaze remains live',async()=>{
  const {ui,state,tick}=await studio(),control=await studio();
  const {avatar}=ui;
  avatar.getBoundingClientRect=()=>({left:0,top:0,width:800,height:600});
  avatar.setPointerCapture=()=>{};
  const at=(clientX,clientY)=>({clientX,clientY,pointerId:1});
  for(const closeup of [false,true]){
    ui.studioCloseup.checked=closeup;
    ui.studioCloseup.onchange();
    for(let i=0;i<24;i++){
      avatar.onpointermove(at(i%2?800:0,i%3?600:0));
      tick();control.tick();
      for(const k of ['yaw','pitch','roll','gazeX','gazeY']){
        assert.equal(state.packet.goal[k],control.state.packet.goal[k],k);
      }
    }
  }
  avatar.onpointerdown(at(400,300));
  avatar.onpointermove(at(480,180));
  avatar.onlostpointercapture();
  avatar.onpointermove(at(0,0));
  tick();
  assert.deepEqual([state.view.x,state.view.y],[.1,-.2]);
  ui.webcam.onclick();
  state.live={gazeX:.54,gazeY:-.27};
  for(let i=0;i<24;i++){
    avatar.onpointermove(at(0,600));
    tick();
  }
  assert.deepEqual([state.packet.goal.gazeX,state.packet.goal.gazeY],[.54,-.27]);
});

test('Reload from a retired selection preserves Maltese outfit, shortcuts, expression and placement',async()=>{
  const archived=[
    ['lunaria.motion',JSON.stringify({wardrobe:2})],
    ['lunaria.defaultPose','shy'],
    ['lunaria.broadcastLayout',JSON.stringify({placeX:.12})],
    ['lunaria.keys',JSON.stringify(['KeyV','KeyX','KeyC'])]
  ];
  const store=new Map(archived);
  const {ui,tick,state}=await studio([],store);
  tick();
  ui.wardrobe.value='1';ui.wardrobe.onchange();
  ui.placeX.value='44';ui.placeX.oninput();
  ui.defaultPose.value='natural';ui.defaultPose.onchange();
  edit(ui,0,0,'KeyC');
  assert.equal(field(ui,2).value,'KeyZ');
  assert.equal(state.packet.settings.avatar,1);
  store.set('lunaria.avatar','lunaria');
  const again=await studio([],store);
  again.tick();
  assert.equal(again.ui.wardrobe.value,'1');
  assert.equal(again.ui.defaultPose.value,'natural');
  assert.equal(field(again.ui,0).value,'KeyC');
  assert.equal(again.state.packet.settings.placeX,.44);
  assert.equal(again.state.packet.settings.avatar,1);
  for(const [key,value] of archived)assert.equal(store.get(key),value,key);
});

test('Maltese rehearsal is private until apply, and simultaneous keys release independently',async()=>{
  const storage=new Map([['lunaria.avatar','maltese']]);
  const {ui,state,tick,key}=await studio([],storage);
  const advance=()=>{for(let i=0;i<32;i++)tick();return state.packet.goal;};
  ui.webcam.onclick();
  state.live={jaw:.01};
  ui.faceMix.open=true;
  ui.mixLeft.value='100';ui.mixLeft.oninput();
  ui.mixPuff.value='80';ui.mixPuff.oninput();
  assert.equal(advance().closedL,0);
  assert.ok(!state.packet.goal.puff);
  assert.equal(ui.mixBadge.textContent,'미적용 변경');
  ui.mixApply.onclick();
  assert.equal(advance().closedL,1);
  assert.equal(state.packet.goal.closedR,0);
  assert.equal(state.packet.goal.puff,.8);
  ui.mixClear.onclick();
  assert.equal(advance().closedL,0);
  assert.ok(!state.packet.goal.puff);
  for(const [i,name] of ['mixRight','mixPuff'].entries()){
    ui.addShortcut.onclick();edit(ui,3+i,1,name);
    assert.equal(field(ui,3+i,2).disabled,true);
  }
  const codes=[3,4].map(i=>field(ui,i).value);
  for(const code of codes)key('keydown',code);
  assert.equal(advance().closedR,1);
  assert.equal(state.packet.goal.closedL,0);
  assert.equal(state.packet.goal.puff,1);
  assert.doesNotMatch(JSON.stringify(state.packet),/mixRight|mixPuff|tongue/i);
  key('keyup',codes[1]);
  assert.ok(!advance().puff);
  assert.equal(state.packet.goal.closedR,1);
  key('keyup',codes[0]);
  assert.equal(advance().closedR,0);
  assert.ok(!state.packet.goal.puff);
  assert.equal(ui.faceMix.hidden,false);
  assert.ok(field(ui,0,1).children.some(o=>o.value==='mixPuff'));
});

test('Retired defaults and key assignments fall back to smile without reassigning a key',async()=>{
  const retained={code:'KeyX',pose:'happy',hold:false};
  const storage=new Map([['lunaria.avatar','maltese'],['lunaria.defaultPose.v2.maltese','tongue'],
    ['lunaria.keys.maltese',JSON.stringify([{code:'KeyV',pose:'tongue',hold:false},retained,
      {code:'KeyB',pose:'mixTongue',hold:true}])]]);
  const {ui,tick,state,key}=await studio([],storage);
  const advance=()=>{for(let i=0;i<24;i++)tick();};
  assert.doesNotMatch(html,/메롱|tongue/i);
  assert.doesNotMatch(JSON.stringify(field(ui,0,1).children.map(o=>o.value)),/tongue/i);
  assert.equal(storage.get('lunaria.defaultPose.v2.maltese'),'happy');
  assert.deepEqual(JSON.parse(storage.get('lunaria.keys.maltese')),[retained]);
  assert.equal(ui.defaultPose.value,'happy');
  ui.extraPoses.querySelectorAll()[0].onclick();
  key('keydown','KeyV');key('keyup','KeyV');
  advance();
  assert.equal(ui.shortcuts.dataset.active,'shy');
  key('keydown','KeyX');key('keyup','KeyX');
  advance();
  assert.ok(!('tongue' in state.packet.goal));
  assert.equal(ui.shortcuts.dataset.active,'happy');
});

test('Maltese migrates its first three bindings without altering inactive avatar preferences',async()=>{
  const store=new Map([['lunaria.keys',JSON.stringify(['KeyV','KeyX','KeyC'])],
    ['lunaria.keys.maltese',JSON.stringify(['KeyG','KeyH','KeyJ','KeyB'])]]);
  const {ui}=await studio([],store);
  assert.equal(field(ui,0).value,'KeyG');
  assert.deepEqual(JSON.parse(store.get('lunaria.keys.maltese')).map(b=>b.code),['KeyG','KeyH','KeyJ']);
  ui.defaultPose.value='shy';ui.defaultPose.onchange();
  const again=await studio([],store);
  for(let i=0;i<24;i++)again.tick();
  assert.equal(again.ui.defaultPose.value,'shy');
  assert.equal(again.state.packet.goal.blush,1);
  assert.equal(field(again.ui,0).value,'KeyG');
  assert.equal(field(again.ui,1).value,'KeyH');
  assert.equal(field(again.ui,2).value,'KeyJ');
  assert.deepEqual(JSON.parse(store.get('lunaria.keys')),['KeyV','KeyX','KeyC']);
  assert.equal(store.has('lunaria.defaultPose'),false);
});

test('Each slot can select any expression without changing the launch default or sending keyboard data',async()=>{
  const {ui,key,state,tick}=await studio();
  const options=[...ui.expressions.querySelectorAll(),...ui.extraPoses.querySelectorAll()];
  assert.equal(options.length,10);
  for(const [i,code] of ['KeyZ','KeyX','KeyC'].entries()){
    const offered=field(ui,i,1).children.map(o=>o.value);
    for(const b of options){
      const pose=b.dataset.pose;
      assert.ok(offered.includes(pose));
      edit(ui,i,1,pose);
      assert.equal(field(ui,i,2).value,'select');
      key('keydown',code);key('keyup',code);
      for(let n=0;n<20;n++)tick();
      assert.equal(b['aria-pressed'],true);
      assert.ok(b['aria-keyshortcuts'].split(' ').includes(code.at(-1)));
      assert.equal(ui.shortcuts.dataset.active,pose);
      assert.equal(ui.defaultPose.value,'happy');
      assert.ok(!JSON.stringify(state.packet).includes(code));
    }
  }
});

test('An extra shortcut persists, works while held, and deleting it restores the original pose',async()=>{
  const store=new Map();
  const {ui}=await studio([],store);
  ui.addShortcut.onclick();
  edit(ui,3,0,'Digit2');
  edit(ui,3,1,'shy');
  edit(ui,3,2,'hold');
  const again=await studio([],store);
  const advance=()=>{for(let i=0;i<26;i++)again.tick();};
  assert.equal(field(again.ui,3).value,'Digit2');
  again.key('keydown','Digit2');
  advance();
  assert.equal(again.state.packet.goal.blush,1);
  assert.equal(again.happy['aria-pressed'],true);
  again.key('keyup','Digit2');advance();
  assert.ok(!again.state.packet.goal.blush);
  again.key('keydown','Digit2');advance();
  field(again.ui,3,3).onclick();advance();
  assert.ok(!again.state.packet.goal.blush);
  assert.equal(again.ui.keyRows.children.length,3);
  assert.ok(!again.ui.extraPoses.querySelectorAll()[0]['aria-keyshortcuts']);
});

test('A keyboard wink uses more intermediate frames in both modes and a click restores menu timing',async()=>{
  for(const mode of ['hold','select']){
    const {ui,tick,key,state,happy}=await studio();
    ui.webcam.onclick();
    const sample=n=>{
      for(let i=0;i<n;i++)tick();
      return state.packet.goal.closedL;
    };
    const wink=ui.expressions.querySelectorAll().find(b=>b.dataset.pose==='wink');
    edit(ui,1,1,'wink');
    edit(ui,1,2,mode);
    sample(20);
    key('keydown','KeyX');
    if(mode==='select')key('keyup','KeyX');
    const closing=sample(15);
    assert.ok(closing>.9&&closing<1);
    assert.equal(sample(5),1);
    assert.equal(wink['aria-pressed'],mode==='select');
    if(mode==='hold'){
      key('keyup','KeyX');
      const opening=sample(15);
      assert.ok(opening>0&&opening<.1);
      assert.equal(sample(5),0);
    }else{
      assert.equal(sample(20),1);
      happy.onclick();
      assert.equal(sample(15),0);
    }
    wink.onclick();
    assert.equal(sample(15),1);
  }
});

test('Maltese pose assignments, removing all keys, and resetting just its keymap survive reload',async()=>{
  const archived=JSON.stringify([{code:'KeyX',pose:'sad',hold:false}]);
  const store=new Map([['lunaria.keys',archived]]);
  const {ui}=await studio([],store);
  assert.equal(field(ui,1,1).value,'happy');
  edit(ui,1,1,'shy');
  const other=await studio([],store);
  assert.equal(field(other.ui,1,1).value,'shy');
  while(other.ui.keyRows.children.length)field(other.ui,0,3).onclick();
  const empty=await studio([],store);
  assert.equal(empty.ui.keyRows.children.length,0);
  empty.natural.onclick();empty.key('keydown','KeyX');
  assert.equal(empty.natural['aria-pressed'],true);
  empty.ui.resetShortcuts.onclick();
  assert.equal(empty.natural['aria-pressed'],true);
  assert.equal(field(empty.ui,1,1).value,'happy');
  assert.equal(store.get('lunaria.keys'),archived);
});

test('Corrupt mappings fall back safely and no retired fourth shortcut is inferred',async()=>{
  for(const entries of [[{code:'KeyA',pose:'unknown',hold:false}],
    [{code:'KeyA',pose:'wave',hold:false}],['KeyZ',{}],{key:'V'}]){
    const {ui}=await studio([],new Map([['lunaria.keys.maltese',JSON.stringify(entries)]]));
    assert.equal(field(ui,0).value,'KeyZ');
    assert.equal(ui.keyRows.children.length,3);
  }
});

test('VTube Studio only overrides face input on Maltese and releases stale or disconnected tracking',async t=>{
  t.mock.timers.enable({apis:['setInterval','setTimeout']});
  let socket,now=0;
  class Socket {
    constructor(url){assert.equal(url,'ws://localhost:8001');socket=this;}
    pending={};
    send(raw){const msg=JSON.parse(raw);this.pending[msg.messageType]=msg.requestID;}
    reply(kind,data){
      const requestID=this.pending[kind+'Request'];
      assert.ok(requestID);
      delete this.pending[kind+'Request'];
      this.onmessage({data:JSON.stringify({apiName:'VTubeStudioPublicAPI',apiVersion:'1.0',
        messageType:kind+'Response',requestID,data})});
    }
    close(){this.closed=true;}
  }
  const storage=new Map();
  const {ui,state,tick,natural}=await studio([],storage,{WebSocket:Socket,performance:{now:()=>now}});
  const next=()=>{now+=interval;tick();};
  assert.equal(ui.vtsPanel.hidden,false);
  assert.equal(socket,undefined);
  natural.onclick();
  ui.vtsToggle.onclick();
  socket.onopen();
  socket.reply('AuthenticationToken',{authenticationToken:'temporary-example'});
  socket.reply('Authentication',{authenticated:true});
  socket.reply('FaceFound',{found:true});
  const frame=()=>socket.reply('InputParameterList',{defaultParameters:[
    {name:'FaceAngleX',value:15},{name:'EyeOpenLeft',value:0},
    {name:'EyeOpenRight',value:1},{name:'MouthOpen',value:.34}]});
  frame();next();
  assert.equal(state.packet.goal.yaw,.5);
  assert.equal(state.packet.goal.closedL,1);
  assert.equal(state.packet.goal.closedR,0);
  assert.equal(state.mediaRequests,0);
  assert.deepEqual(state.cameraEvents,[]);
  const hands=[null,null];
  ui.webcam.onclick();
  state.live={yaw:-.32,hands,shoulderTilt:.18};
  next();
  assert.equal(state.packet.hands,hands);
  assert.equal(state.packet.goal.shoulderTilt,.18);
  assert.equal(state.packet.goal.yaw,.5);
  for(let i=0;i<10;i++)next();
  assert.equal(state.packet.goal.yaw,-.32);
  assert.match(ui.vtsStatus.textContent,/기다리고/);
  t.mock.timers.tick(32);frame();next();
  assert.match(ui.vtsStatus.textContent,/반영/);
  assert.equal(state.packet.goal.yaw,.5);
  assert.ok(!JSON.stringify([...storage]).includes('temporary-example'));
  assert.ok(!JSON.stringify(state.packet).includes('temporary-example'));
  // Losing the socket must leave the active camera and the OBS sender
  // intact. Both viewports receive the same handoff over four clock ticks.
  socket.onclose();
  next();
  assert.equal(state.packet.goal.yaw,.5);
  for(let n=0;n<3;n++){
    const yaw=state.packet.goal.yaw;
    next();
    assert.ok(state.packet.goal.yaw<yaw&&state.packet.goal.yaw>-.32);
    assert.equal(state.packet.hands,hands);
  }
  next();
  assert.equal(state.packet.goal.yaw,-.32);
  ui.vtsToggle.onclick();
  socket.onopen();
  socket.reply('Authentication',{authenticated:true});
  socket.reply('FaceFound',{found:true});
  frame();next();
  assert.equal(state.packet.goal.yaw,.5);
  ui.vtsToggle.onclick();next();
  assert.equal(socket.closed,true);
  assert.equal(ui.vtsPanel.hidden,false);
  assert.equal(state.packet.goal.yaw,-.32);
  assert.deepEqual(state.cameraEvents,['start']);
  // With no webcam to take over, a socket drop must not trigger the demo.
  ui.webcam.onclick();
  ui.vtsToggle.onclick();socket.onopen();
  socket.reply('Authentication',{authenticated:true});
  socket.reply('FaceFound',{found:true});frame();next();
  assert.equal(state.packet.goal.yaw,.5);
  socket.onclose();
  for(let i=0;i<32;i++){
    next();
    if(i>5)assert.equal(state.packet.goal.yaw,0);
  }
  assert.match(ui.mode.innerHTML,/추적 중단/);
});

test('Maltese stays at rest after a failed camera until deliberate demo or tracking restart',async()=>{
  const {ui,state,tick,natural}=await studio([],new Map([['lunaria.avatar','maltese']]));
  natural.onclick();
  ui.webcam.onclick();
  state.live={yaw:.56};
  tick();
  state.loseCamera();
  for(let i=0;i<160;i++){
    tick();
    assert.equal(state.packet.goal.yaw,0);
    assert.equal(state.packet.goal.closedL,0);
  }
  assert.match(ui.mode.innerHTML,/추적 중단/);
  ui.mode.onclick();tick();
  assert.notEqual(state.packet.goal.yaw,0);
  ui.webcam.onclick();tick();
  assert.equal(state.packet.goal.yaw,.56);
  ui.webcam.onclick();tick();
  assert.notEqual(state.packet.goal.yaw,0);
});

test('Lip-delay interpolation resolves 10 ms changes and drops pre-stall syllables',()=>{
  const code=source.match(/function speechAt\([\s\S]*?\n\}/)[0];
  const settings={},syllables=[];
  const read=runInNewContext('('+code+')',{settings,syllables});
  const voiced={speaking:true,jaw:.7,round:.45},silent={speaking:false,jaw:0,round:0};
  for(const delay of [10,20,30]){
    settings.lipDelay=delay/1000;
    assert.equal(read(0,silent).jaw,0);
    const value=read(interval,voiced);
    assert.ok(Math.abs(value.jaw-.7*(1-delay/interval))<1e-6);
    assert.ok(Math.abs(value.round-.45*(1-delay/interval))<1e-6);
    assert.equal(read(2*interval,voiced).speaking,true);
    assert.equal(read(3*interval,null),null);
    assert.equal(syllables.length,0);
  }
  settings.lipDelay=.24;
  for(let n=0;n<100;n++)read(n*interval,voiced);
  assert.ok(syllables.length<=14);
  assert.equal(read(100*interval,voiced).jaw,.7);
  for(let i=0;i<10;i++){
    const {jaw,round,speaking}=read(5200+i*interval,silent);
    assert.ok(!jaw&&!round&&!speaking);
  }
  settings.lipDelay=0;
  assert.equal(read(5600,voiced),voiced);
  assert.equal(syllables.length,0);
});

test('Studio records game pixels independently of the preview and ignores a late encoder start',async()=>{
  const layers=[],recorders=[];
  let file;
  const host={location:{origin:studioOrigin},fetch(){throw Error('No desktop calls');},
    prepare(context,ui){
      const {document,window,navigator}=context;
      window.document=document;
      const videoTrack={getSettings:()=>({displaySurface:'window'}),readyState:'live',addEventListener(){},stop(){}};
      navigator.mediaDevices.getDisplayMedia=async()=>({getTracks:()=>[videoTrack],getVideoTracks:()=>[videoTrack]});
      Object.assign(document.body.classList,{add(){},remove(){}});
      Object.assign(ui.gameVideo,{videoWidth:1920,videoHeight:1080,readyState:4,play(){},pause(){}});
      ui.stage.style.removeProperty=()=>{};
      ui.record.classList.add=ui.record.classList.remove=()=>{};
      const create=document.createElement;
      const ctx={fillRect(){},drawImage(...args){layers.push(args);}};
      const captured={getTracks:()=>[],getVideoTracks:()=>[{}]};
      document.createElement=tag=>tag==='canvas'?file={
        getContext:()=>ctx,captureStream:()=>captured
      }:create(tag);
      context.MediaRecorder=window.MediaRecorder=class {
        constructor(stream,options){this.options=options;recorders.push(this);}
        start(){this.state='recording';}
        stop(){this.state='inactive';}
      };
    }
  };
  const {ui,tick,state}=await studio(['worklet'],new Map(),host);
  await ui.gameStart.onclick();
  tick();
  assert.equal(ui.avatar.width,960);
  ui.record.onclick();
  assert.equal(recorders[0].options.videoBitsPerSecond,11900000);
  assert.equal(ui.record.textContent,'■ 준비 중');
  ui.record.onclick();
  ui.record.onclick();
  recorders[0].onstart();
  assert.equal(ui.record.textContent,'■ 준비 중');
  recorders[1].onstart();
  assert.equal(ui.record.textContent,'■ 저장');
  ui.stage.clientWidth=640;ui.stage.clientHeight=360;
  tick();
  assert.deepEqual([file.width,file.height],[1920,1080]);
  assert.deepEqual([ui.avatar.width,ui.avatar.height],[1920,1080]);
  assert.deepEqual(layers.slice(-2),[[ui.gameVideo,0,0,1920,1080],[ui.avatar,0,0,1920,1080]]);
  assert.equal(state.mediaRequests,0);
  await ui.gameStart.onclick();
  assert.equal(recorders[1].state,'inactive');
  assert.equal(ui.avatar.width,640);
});

test('Retina game preview renders on device pixels and a still uses the original 4K source with controls open',async()=>{
  const layers=[];
  let shot;
  const host={location:{origin:studioOrigin},fetch(){throw Error('No desktop calls');},
    prepare(context,ui){
      const {document,window,navigator}=context;
      context.devicePixelRatio=window.devicePixelRatio=2;
      window.document=document;
      const track={getSettings:()=>({displaySurface:'window'}),readyState:'live',addEventListener(){},stop(){}};
      navigator.mediaDevices.getDisplayMedia=async()=>({getTracks:()=>[track],getVideoTracks:()=>[track]});
      Object.assign(document.body.classList,{add(){},remove(){}});
      Object.assign(ui.stage,{clientWidth:1512,clientHeight:982});
      Object.assign(ui.gameVideo,{videoWidth:3840,videoHeight:2160,readyState:4,play(){},pause(){}});
      ui.stage.style.removeProperty=()=>{};
      ui.gameSharp.checked=true;
      const create=document.createElement;
      const ctx={fillRect(){},drawImage(...args){layers.push(args);}};
      document.createElement=tag=>tag==='canvas'?shot={getContext:()=>ctx,toBlob:done=>done(null)}:create(tag);
    }
  };
  const {ui,tick,state}=await studio([],new Map(),host);
  await ui.gameStart.onclick();
  tick();
  assert.deepEqual([ui.avatar.width,ui.avatar.height],[3024,1701]);
  ui.stage.clientWidth=1152;
  tick();
  assert.deepEqual([ui.avatar.width,ui.avatar.height],[2304,1296]);
  ui.capture.onclick();
  assert.deepEqual([shot.width,shot.height,ui.avatar.width,ui.avatar.height],[3840,2160,3840,2160]);
  assert.deepEqual(layers,[[ui.gameVideo,0,0,3840,2160],[ui.avatar,0,0,3840,2160]]);
  tick();
  assert.deepEqual([ui.avatar.width,ui.avatar.height],[2304,1296]);
  assert.equal(state.mediaRequests,0);
  await ui.gameStart.onclick();
});

test('Desktop mirroring keeps Retina pixels while the studio distinguishes OBS stalled, waiting and recovered',async()=>{
  let now=0,obs='0,-1';
  const host={location:{origin:studioOrigin},performance:{now:()=>now},
    document:{createElement:()=>({toBlob:done=>done({type:'image/png'})})},
    async fetch(url){
      if(url.endsWith('/open'))return Response.json({token:'a'.repeat(64),layout:1});
      return new Response(null,{status:204,headers:{'X-Overlay-Ready':'1','X-Lunaria-OBS':obs}});
    },
    prepare(context,ui){
      context.devicePixelRatio=context.window.devicePixelRatio=2;
      Object.assign(ui.stage,{clientWidth:1512,clientHeight:982});
    }
  };
  const {ui,tick,state}=await studio([],new Map(),host);
  await ui.quickWindow.onclick();
  const run=async()=>{
    for(let i=0;i<=FPS;i++){now+=interval;tick();await new Promise(setImmediate);}
    assert.deepEqual([ui.avatar.width,ui.avatar.height],[3024,1964]);
    return ui.performance.textContent;
  };
  assert.match(await run(),/OBS 소스 표시 대기 중/);
  obs='0,2000';
  assert.match(await run(),/투명 창 전송 32 FPS.+OBS 소스 응답 없음/);
  obs='28,10';
  assert.match(await run(),/투명 창 전송 32 FPS.+OBS 소스 표시 28 FPS/);
  assert.equal(state.mediaRequests,0);
  await ui.quickWindow.onclick();
});

async function clockStudio(){
  let now=0,stream;
  const uploads=[],workers=[];
  const host={location:{origin:studioOrigin},performance:{now:()=>now,timeOrigin:10000},
    document:{createElement:()=>({toBlob:done=>done({type:'image/png'})})},
    Worker:class{
      constructor(url){
        assert.match(url.pathname,/frame-worker\.js$/);
        workers.push(this);
      }
      postMessage({fps}){this.fps=fps;}
      terminate(){this.closed=true;}
    },
    async fetch(url,{signal}){
      if(url.endsWith('/open'))return Response.json({token:'a'.repeat(64),layout:1,ticks:1});
      if(url.endsWith('/ticks'))return new Response(new ReadableStream({start(controller){
        stream=controller;
        signal.addEventListener('abort',()=>controller.close());
      }}));
      if(url.endsWith('/frame'))uploads.push(now);
      return new Response(null,{status:204});
    }
  };
  const {ui,state,key}=await studio([],new Map(),host);
  const raf=time=>state.next(now=time);
  const pulse=async time=>{
    now=time;
    stream.enqueue(Uint8Array.of(10));
    await new Promise(setImmediate);
  };
  const backup=time=>{now=time;workers.at(-1).onmessage();};
  return {ui,state,key,uploads,workers,raf,pulse,backup};
}

test('OBS pulses fill missed slots during a slow visible rAF without double rendering',async()=>{
  const {ui,workers,uploads,raf,pulse}=await clockStudio();
  await ui.gameStart.onclick();
  let start=0;
  for(const hz of [60,30,24,15,10,0,60]){
    const events=[...Array.from({length:hz},(_,i)=>[1000*i/hz,raf]),
      ...Array.from({length:FPS},(_,i)=>[i*interval+5,pulse])];
    for(const [offset,send] of events.sort(([a],[b])=>a-b))await send(start+offset);
    start+=1000;
    assert.equal(uploads.length,start/interval,`rAF at ${hz} Hz`);
  }
  assert.deepEqual(uploads.map(t=>Math.floor(t/interval)),uploads.map((_,i)=>i));
  assert.equal(workers.length,0);
  await ui.gameStart.onclick();
});

test('Spaces changes use one backup clock only for live output and discard late ticks after focus or stop',async()=>{
  const {ui,state,key,workers,uploads,raf,pulse,backup}=await clockStudio();
  ui.webcam.onclick();
  key('blur');
  state.setHidden(true);
  assert.equal(workers.length,0);
  await ui.gameStart.onclick();
  assert.equal(workers.length,1);
  assert.equal(workers[0].fps,FPS);
  for(let i=0;i<FPS;i++){
    backup(i*interval);
    await pulse(i*interval+1);
  }
  assert.equal(uploads.length,FPS);
  assert.equal(state.previews??0,0);
  // The window reappears behind the game while the relay pulse stream stalls.
  state.setHidden(false);
  assert.equal(workers.length,1);
  for(let i=FPS;i<2*FPS;i++){
    backup(i*interval);
    await Promise.resolve();
  }
  assert.equal(uploads.length,2*FPS);
  assert.equal(state.previews,4);
  key('focus');
  assert.ok(workers[0].closed);
  backup(2000);
  assert.equal(uploads.length,2*FPS);
  raf(2000);
  await pulse(2001);
  assert.equal(uploads.length,2*FPS+1);
  assert.equal(state.previews,5);
  key('blur');
  assert.equal(workers.length,2);
  await ui.gameStart.onclick();
  assert.ok(workers[1].closed);
  const lastPacket=state.packet;
  backup(2100);
  assert.equal(state.packet,lastPacket);
  assert.deepEqual(state.cameraEvents,['start']);
});

test('Slow overlay delivery preserves full resolution while the live rig stays at 32 FPS',async()=>{
  let encode;
  const canvas={toBlob(done){encode=done;}};
  const host={location:{origin:studioOrigin},document:{createElement:()=>canvas},
    async fetch(){return {ok:true,status:204,json:async()=>({token:'a'.repeat(64),layout:1})};}};
  const {ui,tick,state}=await studio([],new Map(),host);
  ui.webcam.onclick();
  await ui.gameStart.onclick();
  tick();
  const initial=canvas.width,height=canvas.height;
  assert.ok(initial>0&&height>0);
  async function run(frames,stride){
    for(let i=0;i<frames;i++){
      if(i%stride===0)await encode({type:'image/png'});
      tick();
      assert.equal(canvas.width,initial);
      assert.equal(canvas.height,height);
    }
  }
  await run(32*3,2);
  assert.equal(ui.renderRate.textContent,'32 FPS');
  assert.match(ui.performance.textContent,/투명 창 전송 16 FPS/);
  assert.equal(canvas.width,initial);
  await run(32*10,1);
  assert.equal(canvas.width,initial);
  assert.match(ui.performance.textContent,/투명 창 전송 32 FPS/);
  assert.deepEqual(state.cameraEvents,['start']);
  assert.equal(state.mediaRequests,0);
  await ui.gameStart.onclick();
});
test('Severe transfer pressure retains full resolution and keeps the studio rig current',async()=>{
  let finish;
  const canvas={toBlob(done){finish=done;}};
  const host={location:{origin:studioOrigin},document:{createElement:()=>canvas},
    async fetch(){return {ok:true,status:204,json:async()=>({token:'b'.repeat(64),layout:1})};}};
  const {ui,tick,state}=await studio([],new Map(),host);
  ui.webcam.onclick();
  await ui.gameStart.onclick();
  tick();
  const initial=canvas.width,rig=state.render.rig;
  for(let i=0;i<32;i++){
    if(i%8===0)await finish({type:'image/png'});
    tick();
  }
  assert.ok(initial>0);
  assert.equal(canvas.width,initial);
  assert.match(ui.performance.textContent,/투명 창 전송 4 FPS/);
  assert.equal(ui.renderRate.textContent,'32 FPS');
  state.live={yaw:.35};
  tick();
  assert.equal(state.packet.goal.yaw,.35);
  assert.equal(state.render.rig,rig);
  assert.equal(state.render.target,canvas);
  assert.deepEqual(state.cameraEvents,['start']);
  await ui.gameStart.onclick();
});
test('Studio displays live timing, deferring the code update until capture has ended',async()=>{
  const {state,ui,tick}=await studio();
  const second=()=>{for(let i=0;i<33;i++)tick();};
  ui.edition.dataset.build='one';state.remoteBuild='one';
  await state.checkVersion();
  assert.ok(ui.edition.hidden);
  state.remoteBuild='two';
  ui.webcam.onclick();await state.checkVersion();second();
  assert.equal(ui.renderRate.textContent,'32 FPS');
  assert.ok(!ui.edition.hidden&&ui.reloadStudio.disabled);
  await ui.reloadStudio.onclick();
  assert.ok(!state.reloaded);
  ui.webcam.onclick();state.micActive=true;second();
  assert.ok(ui.reloadStudio.disabled);
  await ui.reloadStudio.onclick();
  assert.ok(!state.reloaded);
  state.micActive=false;second();
  assert.equal(ui.reloadStudio.disabled,false);
  await ui.reloadStudio.onclick();
  assert.equal(state.reloaded,true);
});
test('Saving a Maltese fit never overwrites another avatar or mount',async()=>{
  const archived=JSON.stringify({avatar:'lunaria',mount:'front',jawGain:1.2});
  const store=new Map([['lunaria.avatar','lunaria'],['lunaria.fit.front',archived]]);
  const {state,ui,tick}=await studio([],store);
  ui.webcam.onclick();
  state.fit={avatar:'maltese',mount:'front',jawGain:1.8};tick();
  assert.equal(state.calibrationId,'maltese');
  assert.ok(!ui.saveFace.hidden&&ui.loadFace.hidden);
  ui.saveFace.onclick();
  const saved=store.get('lunaria.fit.front.maltese');
  assert.deepEqual(JSON.parse(saved),state.fit);
  state.fit=null;ui.lapMount.onclick();tick();
  assert.ok(ui.faceLibrary.hidden);
  ui.frontMount.onclick();tick();ui.loadFace.onclick();
  assert.equal(JSON.stringify(state.restored),saved);
  assert.equal(state.calibrationId,'maltese');
  assert.equal(store.get('lunaria.fit.front'),archived);
  assert.equal(store.has('lunaria.fit.lap.maltese'),false);
  assert.equal(state.cameraEvents.length,1);
});

test('The optional preflight check only counts fresh input and forgets it when closed',async()=>{
  const {ui,tick,state}=await studio();
  ui.liveCheck.open=true;ui.liveCheck.ontoggle();
  for(let i=0;i<70;i++)tick();
  assert.equal(state.mediaRequests,0);
  assert.match(ui.liveSummary.textContent,/평균 32 FPS/);
  assert.match(ui.liveSummary.textContent,/얼굴 추적 입력 없음/);
  const {sample}=liveCheck(id=>ui[id]);
  const hand=Array.from({length:21},()=>({x:.2,y:.4}));
  sample(0,0,{hands:[hand,hand]},{speaking:true},true);
  sample(500,0,{hands:[hand,[]]},null,true);
  assert.match(ui.liveSummary.textContent,/얼굴 추적 50% · 양손 동시 인식 1프레임/);
  assert.match(ui.liveSummary.textContent,/말소리 감지됨/);
  ui.liveCheck.open=false;ui.liveCheck.ontoggle();
  assert.doesNotMatch(ui.liveSummary.textContent,/50%|감지됨/);
});

test('Native studio starts face-only without changing the normal web default and honors a saved choice',async()=>{
  const storage=new Map(),mac={userAgent:'Safari LunariaStudioMac/1.0'};
  const {ui,state}=await studio([],storage,mac);
  assert.equal(ui.faceOnly.checked,true);
  assert.equal(state.cameraEvents.length,0);
  ui.webcam.onclick();
  assert.equal(state.faceOnly,true);
  assert.equal(ui.faceOnly.disabled,true);
  ui.webcam.onclick();
  assert.equal(ui.faceOnly.disabled,false);
  ui.faceOnly.checked=false;
  ui.faceOnly.onchange();
  assert.equal((await studio([],storage,mac)).ui.faceOnly.checked,false);
  assert.equal((await studio()).ui.faceOnly.checked,false);
});
