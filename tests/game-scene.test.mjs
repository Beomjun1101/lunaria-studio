import test from 'node:test';
import assert from 'node:assert/strict';
import {fitGame,gamePixels,gameRecorder} from '../studio/game-scene.js';
import {avatarWindow} from '../studio/avatar-window.js';
import {studioOrigin} from '../studio/game-overlay.js';

function fixture(allowed=true){
  const elements={},classes=new Set(),messages=[],calls=[],preferences=new Map();
  const $=id=>elements[id]??=Object.assign(new EventTarget(),{
    style:{setProperty(k,v){this[k]=v;},removeProperty(k){delete this[k];}},
    setAttribute(k,v){this[k]=v;},close(){},pause(){},play:async()=>{}
  });
  const state={surface:'window',recording:false,stops:0,previews:0};
  const stage=$('stage'),video=$('gameVideo');
  Object.assign(stage,{clientWidth:1280,clientHeight:800});
  stage.closest=()=>null;
  Object.assign(video,{videoWidth:1920,videoHeight:1080,readyState:4});
  const host=Object.assign(new EventTarget(),{
    location:{origin:studioOrigin},navigator:{mediaDevices:{
      async getDisplayMedia(options){
        calls.push(options);
        if(state.reject)throw new DOMException('cancel','NotAllowedError');
        const track=state.track=Object.assign(new EventTarget(),{
          getSettings(){return {displaySurface:state.surface,...state.settings};},
          getCapabilities(){return state.caps;},
          applyConstraints:state.apply,
          contentHint:'',readyState:'live',stop(){this.readyState='ended';}
        });
        if(state.wait)await state.wait;
        return {getVideoTracks:()=>[track],getTracks:()=>[track]};
      }
    }},
    document:{
      title:'스튜디오',
      querySelector:()=>null,permissionsPolicy:{allowsFeature:()=>allowed},
      body:{classList:{
        add:s=>classes.add(s),remove:s=>classes.delete(s),toggle:(s,value)=>value?classes.add(s):classes.delete(s)
      }}
    },
    localStorage:{getItem:k=>preferences.get(k),setItem:(k,v)=>preferences.set(k,v)},
    fetch(){calls.push('network');throw Error('Unexpected network');},
    open(){calls.push('popup');throw Error('Unexpected popup');}
  });
  const view=avatarWindow($,m=>messages.push(m),()=>{},host,null,undefined,{
    recording:()=>state.recording,
    stopRecording(){if(state.recording)state.stops++;state.recording=false;},
    hidePreviews(){state.previews++;}
  });
  const click=()=>$('gameStart').onclick();
  return {state,stage,video,host,classes,calls,messages,view,$,click,preferences};
}

test('No setup, probe or popup before the single studio action, only video from a selected game',async()=>{
  const {state,video,classes,calls,view,$,click}=fixture();
  assert.equal($('displayMode').value,'scene');
  assert.equal($('sceneBadge').hidden,true);
  assert.equal(calls.length,0);
  const clicked=click();
  assert.equal(calls.length,1);
  assert.equal(view.opening,true);
  assert.equal(calls[0].audio,false);
  assert.equal(calls[0].selfBrowserSurface,'exclude');
  assert.equal(calls[0].monitorTypeSurfaces,'exclude');
  assert.equal(calls[0].surfaceSwitching,'exclude');
  assert.equal(calls[0].video.frameRate.max,32);
  assert.deepEqual(calls[0].video.resizeMode,{ideal:'none'});
  assert.deepEqual(calls[0].video.width,{ideal:3840});
  assert.deepEqual(calls[0].video.height,{ideal:2160});
  await clicked;
  assert.equal(state.track.contentHint,'detail');
  assert.equal(view.opening,false);
  assert.equal(view.scene.active,true);
  assert.equal(view.active,false);
  assert.equal(view.target({}),null);
  assert.equal(state.previews,1);
  assert.ok(classes.has('game-clean')&&classes.has('game-active'));
  assert.equal($('quickWindow')['aria-pressed'],'true');
  assert.equal($('topAvatar').disabled,true);
  assert.equal($('displayMode').disabled,true);
  await click();
  assert.equal(state.track.readyState,'ended');
  assert.equal(video.srcObject,null);
  assert.deepEqual([...classes],['game-safe']);
  await click();
  assert.equal(view.scene.safe,true);
  assert.equal(calls.length,1);
});

test('Game and avatar share device pixel edges and re-fit at a new display scale',async()=>{
  const {host,stage,view,$,click}=fixture();
  stage.clientWidth=1536;stage.clientHeight=865;
  await click();
  for(const dpr of [1,1.25,1.5,2]){
    host.devicePixelRatio=dpr;
    view.scene.fit();
    const pixel=k=>parseFloat(stage.style['--game-'+k])*dpr;
    for(const name of ['left','top','width','height'])assert.ok(Number.isInteger(pixel(name)));
    assert.ok(pixel('left')+pixel('width')<=Math.round(1536*dpr));
    assert.ok(pixel('top')+pixel('height')<=Math.round(865*dpr));
    if(dpr===1.25){
      assert.deepEqual([pixel('top'),pixel('width'),pixel('height')],[0,1920,1080]);
      assert.match($('gameResolution').textContent,/1920 × 1080/);
    }
  }
  view.close();
  assert.equal($('gameResolution').hidden,true);
  for(const key of ['top','left','width','height'])assert.equal(stage.style['--game-'+key],undefined);
});

test('Retina preview preserves native or integer HUD pixels, including after reopening controls',async()=>{
  const {host,stage,view,video,$,click}=fixture();
  host.devicePixelRatio=2;
  host.innerWidth=1512;host.innerHeight=982;
  stage.clientWidth=1512;stage.clientHeight=982;
  $('gameSharp').checked=true;
  await click();
  const pixels=()=>{
    const {clientWidth,clientHeight}=view.scene.fit();
    return [clientWidth*2,clientHeight*2];
  };
  assert.deepEqual(pixels(),[1920,1080]);
  assert.match($('gameResolution').textContent,/현재 표시 1920 × 1080/);
  video.videoWidth=1280;video.videoHeight=720;
  assert.deepEqual(pixels(),[2560,1440]);
  assert.equal(video.style['image-rendering'],'pixelated');
  $('gameSharp').checked=false;
  $('gameSharp').onchange();
  assert.deepEqual(pixels(),[3024,1701]);
  assert.equal(video.style['image-rendering'],'auto');
  $('gameSharp').checked=true;
  stage.clientWidth=524;
  assert.deepEqual(pixels(),[1048,590]);
  assert.deepEqual(view.scene.pixels(true),{width:1280,height:720});
  view.close();
});

test('Downscaled tracks get one native retry without a new picker, only after validation',async()=>{
  for(const scenario of ['success','reject','native','unknown','unsupported','monitor','cancel']){
    const {click,view,calls,state,video}=fixture();
    const attempts=[];
    let release;
    state.settings={width:1440,height:900,resizeMode:scenario==='native'?'none':'crop-and-scale'};
    if(scenario==='unknown')delete state.settings.resizeMode;
    if(scenario!=='unsupported')state.caps={width:{max:2880},height:{max:1800},resizeMode:['none','crop-and-scale']};
    if(scenario==='monitor')state.surface='monitor';
    state.apply=async constraints=>{
      attempts.push(constraints);
      if(scenario==='reject')throw Error('unsupported');
      if(scenario==='cancel')await new Promise(resolve=>{release=resolve;});
    };
    const opening=click();
    if(scenario==='cancel'){
      await new Promise(setImmediate);
      view.close();
      release();
    }
    await opening;
    assert.equal(calls.length,1);
    assert.equal(attempts.length,['native','monitor','unsupported'].includes(scenario)?0:1);
    if(attempts.length)assert.deepEqual(attempts[0],{resizeMode:{exact:'none'},frameRate:{ideal:32,max:32}});
    assert.equal(view.scene.active,!['monitor','cancel'].includes(scenario));
    assert.equal(!!video.srcObject,view.scene.active);
    view.close();
  }
});

test('Combined output keeps game pixels when the sidebar shrinks and reboxes a resized source once',async()=>{
  const {stage,view,video,click,calls,ops}=combined();
  await click();
  const still=view.scene.pixels(false);
  assert.deepEqual(still,{width:1920,height:1080});
  stage.dispatchEvent(new Event('dblclick'));
  stage.clientWidth=800;stage.clientHeight=500;
  assert.equal(view.scene.fit().clientHeight,450);
  const movie=view.scene.pixels(true);
  assert.deepEqual(movie,still);
  const avatar={width:800,height:450},layers=[];
  const ctx={fillRect(){layers.push('black');},drawImage(...layer){layers.push(layer);}};
  view.scene.paint(ctx,avatar,movie.width,movie.height);
  assert.deepEqual(layers.splice(0),[[video,0,0,1920,1080],[avatar,0,0,1920,1080]]);
  video.videoWidth=0;video.videoHeight=0;
  assert.deepEqual(view.scene.pixels(true),movie);
  view.scene.paint(ctx,avatar,movie.width,movie.height);
  assert.deepEqual(layers.splice(0),['black',[avatar,0,0,1920,1080]]);
  video.videoWidth=1080;video.videoHeight=1440;
  video.dispatchEvent(new Event('resize'));
  view.scene.paint(ctx,avatar,movie.width,movie.height);
  assert.deepEqual(layers,['black',[video,555,0,810,1080],[avatar,555,0,810,1080]]);
  assert.equal(ctx.imageSmoothingQuality,'high');
  assert.equal(calls.length,1);
  assert.deepEqual(ops,['open']);
  view.close();
});

test('Files keep native detail up to their budgets without inflating small or odd captures',()=>{
  assert.deepEqual(gamePixels(3840,2160,false),{width:3840,height:2160});
  assert.deepEqual(gamePixels(3840,2160,true),{width:2560,height:1440});
  assert.deepEqual(gamePixels(1800,2880,true),{width:1440,height:2304});
  assert.deepEqual(gamePixels(1281,721,false),{width:1281,height:721});
  assert.deepEqual(gamePixels(1281,721,true),{width:1280,height:720});
  for(const w of [320,959,1279,1920,1999,2560,3440,4096,5120,7680]){
    for(const h of [360,721,1080,1440,1600,2160,4096]){
      const {width,height}=gamePixels(w,h,true);
      assert.ok(width%2===0&&height%2===0&&width<=w&&height<=h);
      assert.ok(Math.max(width,height)<=2560&&Math.min(width,height)<=1440);
      assert.ok(Math.abs(width*h-height*w)<2*Math.max(w,h));
    }
  }
});

test('Recorder requests detail and a pixel-dependent bitrate, with a browser default fallback',()=>{
  const track={contentHint:''},options=[];
  const stream={getVideoTracks:()=>[track]};
  class Recorder {
    constructor(source,opts){
      assert.equal(source,stream);
      options.push(opts?.videoBitsPerSecond);
      if(opts&&options.length===4)throw Error('unsupported');
    }
  }
  for(const w of [1280,1920,2560,1920]){
    assert.ok(gameRecorder(stream,{width:w,height:w*9/16},Recorder) instanceof Recorder);
    assert.equal(track.contentHint,'detail');
    Object.freeze(track);
  }
  assert.deepEqual(options,[5300000,11900000,21200000,11900000,undefined]);
});

test('MP4 preference accounts for audio and preserves the bitrate if the encoder refuses the codec',()=>{
  class Recorder{
    static isTypeSupported(){return true;}
    constructor(stream,options){
      if(stream.block&&options.mimeType)throw Error('codec unavailable');
      this.options=options;
    }
  }
  for(const audio of [false,true]){
    const stream={getVideoTracks:()=>[{}],getAudioTracks:()=>audio?[{}]:[]};
    const record=()=>gameRecorder(stream,{width:1920,height:1080},Recorder);
    const {mimeType}=record().options;
    assert.ok(mimeType.startsWith('video/mp4')&&mimeType.includes('avc1'));
    assert.equal(mimeType.includes('mp4a'),audio);
    stream.block=true;
    assert.deepEqual(record().options,{videoBitsPerSecond:11900000});
  }
});

test('Clean fullscreen uses Enter only in the active game tab, without a second picker',async()=>{
  const {host,stage,view,$,click,calls,classes}=fixture();
  let count=0;
  $('expand').click=()=>count++;
  const enter=props=>host.dispatchEvent(Object.assign(new Event('keydown'),{key:'Enter',...props}));
  await click();
  enter();
  assert.equal(count,1);
  assert.ok(classes.has('game-clean'));
  enter({repeat:true});enter({ctrlKey:true});enter({isComposing:true});
  host.document.querySelector=()=>({});
  enter();
  host.document.querySelector=()=>null;
  stage.dispatchEvent(new Event('dblclick'));
  enter();
  stage.dispatchEvent(new Event('dblclick'));
  $('expand').hidden=true;
  enter();
  $('expand').hidden=false;
  view.close();
  enter();
  assert.equal(count,1);
  assert.equal(calls.length,1);
});

test('Game bounds preserve the whole picture and a matching avatar layer on resize and recording',async()=>{
  const {view,video,stage,click}=fixture();
  await click();
  assert.equal(view.scene.fit().clientHeight,720);
  assert.equal(stage.style['--game-width'],'1280px');
  assert.deepEqual(fitGame(1280,800,0,0),{x:0,y:0,width:1280,height:800});
  video.videoWidth=480;video.videoHeight=600;
  assert.equal(view.scene.fit().clientWidth,640);
  const layers=[],ctx={fillRect(){},drawImage(...args){layers.push(args);}};
  const avatar={width:640,height:800};
  view.scene.paint(ctx,avatar,1280,720);
  assert.deepEqual(layers,[[video,352,0,576,720],[avatar,352,0,576,720]]);
  view.close();
  assert.equal(stage.style['--game-width'],undefined);
  assert.equal(view.scene.fit(),stage);
});

test('Controls, Escape, browser stop and reopening leave no stale video, callbacks or recorder',async()=>{
  const {view,stage,host,state,classes,click}=fixture();
  state.surface='browser';
  for(const stop of ['escape','ended','close']){
    await click();
    stage.dispatchEvent(new Event('dblclick'));
    assert.equal(classes.has('game-clean'),false);
    assert.ok(classes.has('game-active'));
    stage.dispatchEvent(new Event('dblclick'));
    assert.ok(classes.has('game-clean'));
    state.recording=true;
    if(stop==='escape')host.dispatchEvent(Object.assign(new Event('keydown'),{key:'Escape'}));
    if(stop==='ended')state.track.dispatchEvent(new Event('ended'));
    if(stop==='close')view.close();
    assert.equal(view.scene.active,false);
    assert.equal(view.scene.safe,true);
    assert.deepEqual([...classes],['game-safe']);
    assert.match(host.document.title,/Shift\+Enter/);
    host.dispatchEvent(Object.assign(new Event('keydown'),{key:'Enter'}));
    view.close();
    assert.equal(view.scene.safe,true);
    if(stop==='escape')stage.dispatchEvent(new Event('dblclick'));
    else host.dispatchEvent(Object.assign(new Event('keydown'),{key:'Enter',shiftKey:true}));
    assert.equal(view.scene.safe,false);
    assert.equal(host.document.title,'스튜디오');
    assert.equal(classes.size,0);
    assert.equal(state.track.readyState,'ended');
  }
  assert.equal(state.stops,3);
});

test('A switch away from the selected surface closes dialogs and hides settings even with controls open',async()=>{
  const {state,video,host,stage,classes,view,click}=fixture();
  let closed=0;
  host.document.querySelectorAll=()=>[{close(){closed++;}}];
  await click();
  stage.dispatchEvent(new Event('dblclick'));
  assert.ok(!classes.has('game-clean'));
  state.surface='monitor';
  video.dispatchEvent(new Event('resize'));
  assert.equal(video.srcObject,null);
  assert.equal(state.track.readyState,'ended');
  assert.equal(closed,1);
  assert.ok(view.scene.safe);
  view.close();
});

test('A muted window cannot leak a stale bitmap and resumes in the same layout without a second picker',async()=>{
  const {state,view,video,click,calls}=fixture();
  await click();
  const layers=[],avatar={width:1920,height:1080};
  const ctx={fillRect(){layers.push('black');},drawImage(src){layers.push(src);}};
  for(const muted of [true,false]){
    state.track.muted=muted;
    state.track.dispatchEvent(new Event(muted?'mute':'unmute'));
    assert.equal(video.style.visibility,muted?'hidden':'visible');
    view.scene.paint(ctx,avatar,1920,1080);
    assert.deepEqual(layers.splice(0),[muted?'black':video,avatar]);
    assert.equal(view.scene.active,true);
  }
  assert.equal(calls.length,1);
  view.close();
});

test('Deny monitors, unknown surfaces, capture errors and an existing recording without native fallback',async()=>{
  for(const options of [{surface:'monitor'},{surface:undefined},{reject:true},{recording:true}]){
    const {state,video,view,calls,messages,click}=fixture();
    Object.assign(state,options);
    await click();
    assert.equal(view.scene.active,false);
    assert.equal(view.opening,false);
    assert.equal(calls.length,options.recording?0:1);
    if(state.track)assert.equal(state.track.readyState,'ended');
    assert.ok(!video.srcObject);
    assert.equal(messages.length,1);
  }
});

test('Page close during a chooser or video start releases even a late stream and never reopens',async()=>{
  for(const duringPlay of [false,true]){
    const {state,view,click,video,classes}=fixture();
    let release;
    const promise=new Promise(resolve=>{release=resolve;});
    if(duringPlay)video.play=()=>promise;
    else state.wait=promise;
    const opening=click();
    await Promise.resolve();
    view.close();
    release();
    await opening;
    assert.equal(state.track.readyState,'ended');
    assert.equal(video.srcObject,null);
    assert.equal(classes.size,0);
    assert.equal(view.opening,false);
    assert.equal(view.scene.active,false);
  }
});

test('No display picker under disabled policy and native display remains selectable on prepared devices',()=>{
  const a=fixture(false);
  assert.equal(a.$('displayMode').value,'desktop');
  assert.ok(a.$('displayMode').hidden);
  assert.deepEqual(a.calls,[]);
  const b=fixture();
  b.$('displayMode').value='desktop';
  b.$('displayMode').onchange();
  assert.equal(b.$('gameStart').textContent,'게임 위에 투명 창 띄우기');
  assert.equal(b.preferences.get('lunaria.quickDisplay.v1'),'desktop');
  assert.equal(b.$('sceneBadge').hidden,true);
  assert.deepEqual(b.calls,[]);
});

function combined(){
  const f=fixture(),ops=[];
  const {host,state,$}=f;
  host.document.createElement=tag=>{
    assert.equal(tag,'canvas');
    return {toBlob:callback=>callback(new Blob(['avatar'],{type:'image/png'}))};
  };
  host.fetch=async(url,init)=>{
    const action=url.split('/').at(-1);
    ops.push(action);
    assert.equal(init.credentials,'omit');
    if(action==='open'){
      if(state.busy)return new Response(null,{status:409});
      if(state.waitBridge)await state.waitBridge;
      return Response.json({token:'1'.repeat(64),layout:1,receiver:2});
    }
    if(action==='frame'){
      assert.equal(init.body.type,'image/png');
      return new Response(null,{status:state.closed?410:204});
    }
    return new Response(null,{status:204});
  };
  $('displayMode').value='both';
  $('displayMode').onchange();
  return {...f,ops};
}

test('Combined mode starts the mirror only after a valid selection and stops both on browser end',async()=>{
  const {view,state,ops,calls,click,$,preferences}=combined();
  assert.equal(preferences.get('lunaria.quickDisplay.v1'),'both');
  assert.equal($('sceneBadge').hidden,true);
  state.reject=true;
  await click();
  assert.deepEqual(ops,[]);
  state.reject=false;
  await click();
  assert.equal(calls.length,2);
  assert.deepEqual(ops,['open']);
  assert.ok(view.active&&view.scene.active);
  assert.equal($('quickWindowLabel').textContent,'두 출력 종료');
  assert.notEqual(view.target({}),$('gameVideo'));
  view.present();
  await Promise.resolve();
  assert.deepEqual(ops,['open','frame']);
  state.track.dispatchEvent(new Event('ended'));
  assert.deepEqual(ops,['open','frame','stop']);
  assert.ok(!view.active&&!view.scene.active);
  assert.equal($('displayMode').disabled,false);
});

test('Desktop refusal or manual close leaves broadcast running and allows retry without another share',async()=>{
  const {view,state,ops,calls,click,$}=combined();
  state.busy=true;
  await click();
  assert.ok(view.scene.active&&!view.active);
  assert.equal($('retryDesktop').hidden,false);
  assert.equal($('sceneBadge').textContent,'방송만');
  state.busy=false;
  await $('retryDesktop').onclick();
  assert.ok(view.scene.active&&view.active);
  assert.deepEqual(ops,['open','open']);
  assert.equal(calls.length,1);
  state.closed=true;
  view.target({});view.present();
  await Promise.resolve();
  assert.ok(view.scene.active&&!view.active);
  assert.equal($('retryDesktop').hidden,false);
  await click();
  assert.equal(state.track.readyState,'ended');
  assert.equal(view.scene.active,false);
});

test('Ending game share during native startup retires a late desktop connection',async()=>{
  const {view,state,ops,click}=combined();
  let release;
  state.waitBridge=new Promise(resolve=>{release=resolve;});
  const opening=click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(ops,['open']);
  state.track.dispatchEvent(new Event('ended'));
  release();
  await opening;
  assert.deepEqual(ops,['open','stop']);
  assert.ok(!view.active&&!view.scene.active&&!view.opening);
});

test('Desktop shortcut never opens a picker or PiP, even after selecting a broadcast mode',async()=>{
  for(const pref of ['both','scene','desktop']){
    const {ops,state,view,calls,$}=combined();
    $('displayMode').value=pref;
    $('displayMode').onchange();
    assert.equal($('quickWindowLabel').textContent,'화면에 띄우기');
    assert.equal($('sceneBadge').hidden,true);
    await $('quickWindow').onclick();
    assert.ok(view.active&&!view.scene.active);
    assert.equal($('gameStart').textContent,'투명 창 닫기');
    await $('quickWindow').onclick();
    assert.deepEqual(ops,['open','stop']);
    assert.deepEqual(calls,[]);
    assert.ok(!view.active&&!view.scene.active);
    state.busy=true;
    await $('quickWindow').onclick();
    assert.deepEqual(ops,['open','stop','open']);
    assert.deepEqual(calls,[]);
  }
});
