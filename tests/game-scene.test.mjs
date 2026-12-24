import test from 'node:test';
import assert from 'node:assert/strict';
import {fitGame} from '../studio/game-scene.js';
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
          getSettings(){return {displaySurface:state.surface};},
          readyState:'live',stop(){this.readyState='ended';}
        });
        if(state.wait)await state.wait;
        return {getVideoTracks:()=>[track],getTracks:()=>[track]};
      }
    }},
    document:{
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
  await clicked;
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
  assert.equal(classes.size,0);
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
    assert.equal(classes.size,0);
    assert.equal(state.track.readyState,'ended');
  }
  assert.equal(state.stops,3);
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
