import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {connectOutput} from '../studio/output-control.js';
import {avatarWindow} from '../studio/avatar-window.js';

test('The stage has a single browser shortcut and retains the full broadcast dialog',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const dialog=html.match(/<dialog id="broadcast"[^>]*>[\s\S]*?<\/dialog>/)[0];
  const outside=html.replace(dialog,'');
  assert.equal(outside.split('id="onair"').length,2);
  assert.equal(outside.split('id="quickWindow"').length,2);
  assert.match(outside,/id="quickOnly"[\s\S]*id="quickWindow"[\s\S]*화면에 띄우기[\s\S]*id="panel"/);
  assert.doesNotMatch(outside,/다른 화면에 띄우기|id="popAvatar"/);
  assert.match(dialog,/id="obsGuide"[\s\S]*OBS로 방송하는 방법/);
  assert.match(dialog,/id="webOutput"[\s\S]*창 캡처[\s\S]*크로마 키/);
  assert.match(dialog,/OBS 브라우저 주소 복사[\s\S]*1920[\s\S]*1080[\s\S]*32fps/);
  for(const id of ['gameStart','floating','topAvatar','separateAvatar','closeAvatarWindow','obs','only']){
    assert.equal(dialog.split('id="'+id+'"').length,2);
    assert.equal(outside.includes('id="'+id+'"'),false);
  }
});

function setup(floats,blocked=false){
  const ui={},log=[],events={},nodes=[];
  const $=id=>ui[id]??={setAttribute(k,v){this[k]=v;},close(){}};
  const settings={placeSize:1};
  const slider={};
  $('placeSize').addEventListener=(type,listener)=>{slider[type]=listener;};
  const win={
    innerWidth:300,innerHeight:400,closed:false,
    document:{documentElement:{},head:{append(){}},body:{replaceChildren(...els){nodes.push(...els);}},
      createElement:tag=>({tag,style:{},setAttribute(k,v){this[k]=v;}})},
    addEventListener(type,listener){events[type]=listener;},
    close(){this.closed=true;events.pagehide?.();}
  };
  const host={open(){log.push('popup');return blocked?null:win;}};
  host.top=host;
  if(floats)host.documentPictureInPicture={requestWindow:async options=>{
    log.push('float');win.requested=options;return win;
  }};
  const view=avatarWindow($,text=>log.push(text),()=>{},host,null,()=>({settings}));
  return {ui,view,win,log,nodes,slider,settings,events,host};
}

for(const pip of [true,false])test('Stage shortcut toggles a browser-only mirror with PiP '+pip,async()=>{
  const {ui,view,win,log,nodes,settings}=setup(pip);
  const layout={...settings};
  const button=ui.quickWindow;
  assert.equal(button.hidden,false);
  assert.equal(button['aria-pressed'],'false');
  await button.onclick();
  assert.equal(log[0],pip?'float':'popup');
  assert.equal(button['aria-pressed'],'true');
  assert.equal(ui.quickWindowLabel.textContent,'아바타 창 닫기');
  assert.equal(view.target({}),nodes[0]);
  assert.deepEqual(nodes.map(n=>n.tag),['canvas']);
  assert.equal(ui.closeAvatarWindow.hidden,false);
  await button.onclick();
  assert.ok(win.closed&&!view.active);
  assert.equal(button['aria-pressed'],'false');
  assert.equal(ui.quickWindowLabel.textContent,'화면에 띄우기');
  assert.deepEqual(settings,layout);
});

test('Closing the browser window outside the studio releases the shortcut',async()=>{
  const {ui,view,win}=setup(true);
  ui.avatarPicker.disabled=true;
  view.update(false);
  assert.equal(ui.quickWindow.disabled,true);
  ui.avatarPicker.disabled=false;
  view.update(false);
  await ui.quickWindow.onclick();
  win.close();
  assert.equal(view.active,false);
  assert.equal(ui.quickWindow['aria-pressed'],'false');
  assert.equal(ui.quickWindow.disabled,false);
});

for(const activation of [true,false])test('Denied PiP falls back to a popup with remaining activation '+activation,async()=>{
  const {ui,view,log,host}=setup(true);
  let requests=0;
  host.documentPictureInPicture.requestWindow=async()=>{requests++;throw Error('denied');};
  host.navigator={userActivation:{isActive:activation}};
  await ui.quickWindow.onclick();
  if(!activation){
    assert.equal(view.active,false);
    assert.equal(ui.windowHelp.hidden,false);
    assert.match(ui.windowIssue.textContent,/한 번 더/);
    assert.equal(ui.quickWindowLabel.textContent,'별도 창 열기');
    await ui.quickWindow.onclick();
  }
  assert.equal(requests,1);
  assert.equal(log.filter(x=>x==='popup').length,1);
  assert.ok(view.active);
  assert.equal(ui.windowHelp.hidden,true);
  view.close();
});

test('Hosted shortcut never contacts the companion even if popups are blocked',async()=>{
  const {ui,view,calls}=companion();
  await ui.quickWindow.onclick();
  assert.equal(view.active,false);
  assert.deepEqual(calls,[]);
  assert.equal(ui.windowHelp.hidden,false);
  assert.match(ui.windowIssue.textContent,/팝업/);
  ui.dismissWindowHelp.onclick();
  assert.equal(ui.windowHelp.hidden,true);
  assert.equal(ui.quickWindow.disabled,false);
});

test('An embedded browser can close a zero-sized PiP before its first frame',async()=>{
  const {ui,view,host,log,win}=setup(true);
  const phantom={closed:false,innerWidth:0,innerHeight:0,close(){this.closed=true;}};
  const stored=new Map();
  host.sessionStorage={setItem:(k,v)=>stored.set(k,v),getItem:k=>stored.get(k)};
  host.navigator={userActivation:{isActive:false}};
  let requests=0;
  host.documentPictureInPicture.requestWindow=async()=>{requests++;return phantom;};
  const opening=ui.quickWindow.onclick();
  setTimeout(()=>phantom.close(),2);
  await opening;
  assert.ok(!view.active&&!view.opening&&!ui.quickWindow.disabled);
  assert.equal(ui.windowHelp.hidden,false);
  assert.deepEqual(log,[]);
  await ui.quickWindow.onclick();
  assert.equal(view.target({}).tag,'canvas');
  assert.equal(ui.quickWindow['aria-pressed'],'true');
  assert.equal(requests,1);
  win.close();
  assert.equal(ui.quickWindowLabel.textContent,'별도 창 열기');
  assert.deepEqual([...stored.values()],['1']);
});

for(const state of [null,{closed:true}])test('Invalid PiP result falls back without a phantom active state '+String(state),async()=>{
  const {host,ui,log,view}=setup(true);
  host.documentPictureInPicture.requestWindow=async()=>state;
  await ui.quickWindow.onclick();
  assert.equal(log[0],'popup');
  assert.equal(view.active,true);
  view.close();
});

test('A temporarily zero-sized real window can finish layout without a second window',async()=>{
  const {ui,win,view,log}=setup(true);
  win.innerWidth=win.innerHeight=0;
  const starting=ui.quickWindow.onclick();
  setTimeout(()=>Object.assign(win,{innerWidth:314,innerHeight:277}),3);
  await starting;
  assert.equal(view.active,true);
  assert.deepEqual(log,['float']);
  view.close();
});

test('A timed-out PiP cannot take over the fallback or lock the controls',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {ui,view,host,win}=setup(true);
  let resolve;
  host.documentPictureInPicture.requestWindow=()=>new Promise(r=>{resolve=r;});
  const opening=ui.quickWindow.onclick();
  t.mock.timers.tick(2400);
  await opening;
  assert.ok(!view.opening&&!ui.quickWindow.disabled&&view.active);
  const late={close(){this.closed=true;}};
  resolve(late);await Promise.resolve();
  assert.ok(late.closed&&!win.closed&&view.active);
  view.close();
});

test('Closing during launch cancels a pending request and never starts a popup',async()=>{
  const {ui,view,host,log,win}=setup(true);
  let resolve;
  host.documentPictureInPicture.requestWindow=()=>new Promise(r=>{resolve=r;});
  const opening=ui.quickWindow.onclick();
  view.close();
  await opening;
  resolve(win);await Promise.resolve();
  assert.ok(win.closed&&!view.active&&!ui.quickWindow.disabled);
  assert.deepEqual(log,[]);
});

test('Copy studio never shares the signed-in path, query or fragments',async()=>{
  const {ui,host}=setup(true);
  const copied=[];
  host.location=new URL('https://studio.example/any/?t=test#hash');
  host.navigator={clipboard:{writeText:value=>copied.push(value)}};
  await ui.copyStudio.onclick();
  assert.deepEqual(copied,['https://studio.example/']);
});

for(const floating of [false,true])test('The broadcast dialog opens an avatar-only '+(floating?'floating window':'popup')+' and exposes its close button',async()=>{
  const {ui,view,win,log,nodes}=setup(floating);
  const control=floating?ui.topAvatar:ui.separateAvatar;
  assert.equal(control.hidden,false);
  assert.equal(ui.onair['data-window'],'off');
  assert.equal(ui.closeAvatarWindow.hidden,true);
  assert.equal(view.target({}),null);
  assert.deepEqual(log,[]);
  await control.onclick();
  assert.deepEqual(log,[floating?'float':'popup']);
  assert.equal(view.active,true);
  assert.equal(ui.onair['data-window'],'active');
  assert.equal(ui.closeAvatarWindow.hidden,false);
  assert.deepEqual(nodes.map(n=>n.tag),['canvas']);
  const model={};
  assert.equal(view.target(model),nodes[0]);
  const {style,width,height}=nodes[0],viewport={...view.viewport};
  assert.ok(width>0&&height>0&&parseFloat(style.width)>0&&parseFloat(style.height)>0);
  const before={...style};
  win.innerWidth=900;win.innerHeight=900;
  assert.equal(view.target(model),nodes[0]);
  assert.deepEqual(nodes[0].style,before);
  assert.deepEqual(view.viewport,viewport);
  assert.deepEqual([nodes[0].width,nodes[0].height],[width,height]);
  ui.closeAvatarWindow.onclick();
  assert.ok(win.closed&&!view.active);
  assert.equal(ui.onair['data-window'],'off');
  assert.equal(ui.closeAvatarWindow.hidden,true);
});

test('A denied popup restores the button without retrying or touching camera or microphone',async()=>{
  const {ui,view,log}=setup(false,true);
  await ui.separateAvatar.onclick();
  assert.equal(view.active,false);
  assert.equal(ui.separateAvatar.disabled,false);
  assert.equal(ui.onair['data-window'],'off');
  assert.equal(log.length,2);
  assert.match(log[1],/팝업/);
});

test('PiP fits the actual opening viewport and only a studio size commit requests a resize',async()=>{
  const {ui,view,win,slider,settings,events}=setup(true);
  const model={},calls=[];
  win.innerWidth=240;
  win.innerHeight=165;
  win.resizeBy=(dx,dy)=>{calls.push([dx,dy]);win.innerWidth+=dx;win.innerHeight+=dy;};
  win.moveTo=win.focus=()=>assert.fail('PiP cannot be moved or focused by a slider');
  await ui.topAvatar.onclick();
  const canvas=view.target(model);
  const width=()=>parseFloat(canvas.style.width),height=()=>parseFloat(canvas.style.height);
  assert.ok(width()<=240&&height()<=165);
  assert.ok(Math.abs(width()/height()-win.requested.width/win.requested.height)<1e-6);
  settings.placeSize=1.5;
  view.target(model);
  assert.equal(calls.length,0);
  assert.ok(width()<=240&&height()<=165);
  slider.change();
  view.target(model);
  assert.equal(calls.length,1);
  assert.ok(width()>240&&height()>165);
  assert.equal(width(),win.innerWidth);
  assert.equal(height(),win.innerHeight);
  const style={...canvas.style};
  win.innerWidth+=100;win.innerHeight+=50;
  events.resize?.();view.target(model);
  assert.deepEqual(canvas.style,style);
  assert.equal(calls.length,1);
  view.close();
  slider.change();
  assert.equal(calls.length,1);
});

for(const mode of ['unsupported','denied','clamped','ignored','asynchronous']){
  test('PiP resize ('+mode+') keeps the portrait within the available space without retries',async()=>{
    const {ui,view,win,settings,slider,events}=setup(true);
    settings.placeX=.5;
    const model={};
    let calls=0;
    if(mode!=='unsupported')win.resizeBy=()=>{
      calls++;
      if(mode==='denied')throw new DOMException('Blocked','NotAllowedError');
      if(mode==='clamped'){win.innerWidth=370;win.innerHeight=200;}
    };
    await ui.topAvatar.onclick();
    const canvas=view.target(model);
    settings.placeSize=1.7;
    slider.change();
    if(mode==='asynchronous'){
      win.innerWidth=480;win.innerHeight=225;events.resize();
    }
    for(let i=0;i<12;i++)view.target(model);
    const width=parseFloat(canvas.style.width),height=parseFloat(canvas.style.height);
    assert.ok(width>0&&height>0&&width<=win.innerWidth&&height<=win.innerHeight);
    assert.ok(width===win.innerWidth||height===win.innerHeight);
    assert.ok(Math.abs(width/height-canvas.width/canvas.height)<.01);
    assert.equal(settings.placeSize,1.7);
    assert.equal(calls,mode==='unsupported'?0:1);
    const style={...canvas.style};
    win.innerWidth=200;win.innerHeight=200;events.resize?.();view.target(model);
    assert.deepEqual(canvas.style,style);
    view.close();
  });
}

test('A deferred PiP viewport and resizeTo-only browser account for the title bar',async()=>{
  const {ui,view,win,slider,settings,events}=setup(true);
  const model={};
  win.innerWidth=win.innerHeight=0;
  await ui.topAvatar.onclick();
  const canvas=view.target(model);
  Object.assign(win,{innerWidth:240,innerHeight:160,outerWidth:248,outerHeight:192});
  events.resize();
  view.target(model);
  assert.ok(parseFloat(canvas.style.width)<=240&&parseFloat(canvas.style.height)<=160);
  let requested;
  win.resizeTo=(w,h)=>{
    requested=[w,h];
    win.innerWidth=w-8;
    win.innerHeight=h-32;
  };
  settings.placeSize=1.3;
  slider.change();
  view.target(model);
  assert.deepEqual(requested,[parseFloat(canvas.style.width)+8,parseFloat(canvas.style.height)+32]);
  view.close();
  events.resize();
});

function companion({missing=false,hold=false,legacy=false}={}){
  const settings={placeX:.5,placeY:.9,placeSize:1},layouts=[];
  const ui={},calls=[],notes=[],events=[],encodes=[];
  let resume;
  const $=id=>ui[id]??={
    setAttribute(k,v){this[k]=v;},open:false,
    showModal(){this.open=true;},close(){this.open=false;}
  };
  const canvas=()=>({cloneNode:canvas,toBlob(callback){encodes.push(callback);}});
  const host={
    location:{origin:'https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site'},
    document:{createElement:tag=>{assert.equal(tag,'canvas');return canvas();}},
    open(){throw Error('Unexpected popup');},
    async fetch(url,init){
      const action=url.split('/').at(-1);
      assert.equal(url,'http://127.0.0.1:18765/overlay/'+action);
      assert.equal(init.method,'POST');
      assert.equal(init.redirect,'error');
      assert.equal(init.credentials,'omit');
      assert.equal(init.referrerPolicy,'no-referrer');
      assert.equal(init.headers['X-Lunaria-Overlay'],action==='open'?'start':'b'.repeat(64));
      calls.push(action);
      if(action==='open'){
        if(missing)throw Error('Connection refused');
        if(hold)await new Promise(done=>{resume=done;});
        return Response.json({token:'b'.repeat(64),layout:legacy?undefined:1});
      }
      if(action==='frame'){
        assert.equal(init.headers['Content-Type'],'image/png');
        assert.equal(init.body.type,'image/png');
        layouts.push(JSON.parse(init.headers['X-Lunaria-Layout']));
      }
      return new Response(null,{status:204});
    }
  };
  $('broadcast').showModal();
  const view=avatarWindow($,note=>notes.push(note),()=>events.push(view.active),host,null,()=>({settings}));
  return {ui,calls,view,notes,events,encodes,settings,layouts,resume:()=>resume()};
}

test('The production button sends only a separate alpha mirror, bounds pending work and drops stale frames',async()=>{
  const {ui,calls,view,events,encodes}=companion();
  assert.deepEqual(calls,[]);
  await ui.gameStart.onclick();
  assert.deepEqual(calls,['open']);
  assert.equal(ui.onair['data-window'],'active');
  assert.equal(ui.gameStart.textContent,'투명 창 닫기');
  assert.equal(ui.closeAvatarWindow.hidden,true);
  assert.equal(ui.separateAvatar.disabled,true);
  assert.equal(ui.quickWindow.disabled,true);
  await ui.quickWindow.onclick();
  assert.deepEqual(calls,['open']);
  const model={},first=view.target(model);
  assert.ok(first.width>0&&first.height>0&&first.width*first.height<=1048576);
  assert.equal(view.target(model),first);
  assert.notEqual(view.target({}),first);
  const png=new Blob(['synthetic frame'],{type:'image/png'});
  view.present();view.present();
  assert.equal(encodes.length,1);
  await encodes.shift()(png);
  view.present();
  await ui.gameStart.onclick();
  await encodes.shift()(png);
  assert.deepEqual(calls,['open','frame','stop']);
  assert.equal(view.target(model),null);
  assert.deepEqual(events,[true,false]);
  assert.equal(ui.onair['data-window'],'off');
  assert.equal(ui.gameStart.textContent,'게임 위에 투명 창 띄우기');
  assert.equal(ui.separateAvatar.disabled,false);
  assert.equal(ui.quickWindow.disabled,false);
});

test('A stopped session cannot be reopened by a late native start response',async()=>{
  const {ui,calls,view,resume}=companion({hold:true});
  const opening=ui.gameStart.onclick();
  assert.equal(ui.gameStart.disabled,true);
  view.close();
  resume();
  await opening;
  assert.deepEqual(calls,['open','stop']);
  assert.equal(view.active,false);
});

test('No helper shows setup and browser alternatives without claiming a transparent window',async()=>{
  const {ui,calls,view}=companion({missing:true});
  await ui.gameStart.onclick();
  assert.equal(view.active,false);
  assert.equal(ui.broadcast.open,true);
  assert.equal(ui.gameStatus.hidden,false);
  assert.equal(ui.separateAvatar.hidden,false);
  assert.equal(ui.gameGuide.open,true);
  assert.equal(ui.gameStart.disabled,false);
  assert.deepEqual(calls,['open']);
});

test('The local desktop indicator follows externally managed windows and leaves browser close hidden',()=>{
  const ui={};
  const $=id=>ui[id]??={setAttribute(k,v){this[k]=v;},close(){}};
  const output={native:true,desktopActive:false};
  const view=avatarWindow($,()=>{},()=>{},{},output);
  assert.equal(ui.gameSetup.hidden,true);
  output.desktopActive=true;
  view.update();
  assert.equal(ui.onair['data-window'],'active');
  assert.equal(ui.closeAvatarWindow.hidden,true);
  assert.equal(view.target({}),null);
  output.desktopActive=false;
  view.update();
  assert.equal(ui.onair['data-window'],'off');
});

test('Pending pixels retain their own placement and the next frame picks up the latest slider values',async()=>{
  const {ui,view,encodes,settings,layouts}=companion();
  await ui.gameStart.onclick();
  const model={},png=new Blob(['synthetic frame'],{type:'image/png'});
  view.target(model);view.present();
  Object.assign(settings,{placeX:.32,placeY:.81,placeSize:1.21});
  view.target(model);view.present();
  await encodes.shift()(png);
  view.target(model);view.present();
  await encodes.shift()(png);
  assert.equal(layouts.length,2);
  const [a,b]=layouts;
  assert.equal(a.x+a.w/2,.5);
  assert.equal(a.y+a.h,.9);
  assert.ok(Math.abs(b.x+b.w/2-.32)<1e-12);
  assert.equal(b.y+b.h,.81);
  assert.ok(Math.abs(b.h/a.h-1.21)<1e-12);
  view.close();
});

test('A previous helper with independent zoom is stopped and the update notice remains visible',async()=>{
  const {ui,view,calls}=companion({legacy:true});
  await ui.gameStart.onclick();
  assert.equal(view.active,false);
  assert.deepEqual(calls,['open','stop']);
  assert.equal(ui.gameStatus.hidden,false);
  assert.match(ui.gameStatus.textContent,/최신 버전/);
});

test('The desktop toggle in broadcast controls preserves the OBS address and follows external close',async()=>{
  const ui={},posts=[],calls=[],actions=[];
  const $=id=>ui[id]??={setAttribute(k,v){this[k]=v;},close(){this.open=false;},showModal(){this.open=true;},
    classList:{toggle(){}},select(){},addEventListener(){}};
  const host={
    document:{createElement:()=>({toBlob(fn){calls.push(fn);}})},
    async fetch(url,init){posts.push([url,init]);return new Response(null,{status:204});},
    addEventListener(){}
  };
  let available=true;
  const connect=runInNewContext('('+connectOutput.toString()+')',{
    location:{hostname:'127.0.0.1'},performance,window:host,
    async fetch(path,{body}){
      const action=path.split('/').at(-1);
      actions.push(action);
      if(action==='capabilities')return Response.json({desktop:available});
      if(action==='start')return Response.json({url:'local',mirror:JSON.parse(body).desktop});
      if(action==='frame')return new Response(null,{headers:{'X-Desktop-Active':'0'}});
      if(action==='close-desktop')return new Response(null,{headers:{'X-OBS-Active':'1'}});
      return new Response(null,{status:204});
    }
  });
  const local=connect($,()=>{},()=>view.update());
  const view=avatarWindow($,()=>{},()=>{},host,local);
  await ui.onair.onclick();
  assert.equal(ui.broadcast.open,true);
  assert.equal(ui.floating.hidden,false);
  await ui.obs.onclick();
  assert.equal(ui.onair['data-window'],'off');
  assert.equal(ui.obsURL.value,'local');
  await ui.floating.onclick();
  assert.equal(ui.broadcast.open,false);
  assert.equal(ui.onair['data-window'],'active');
  assert.equal(ui.floating.textContent,'데스크톱 투명 창 닫기');
  const canvas=view.target({});
  assert.ok(canvas.width>0&&view.viewport.scale>0);
  view.present();
  await calls.shift()(new Blob(['synthetic frame'],{type:'image/png'}));
  assert.equal(posts.length,1);
  assert.equal(posts[0][0],'/broadcast/portrait');
  assert.equal(posts[0][1].credentials,'same-origin');
  assert.ok(JSON.parse(posts[0][1].headers['X-Lunaria-Layout']).w>0);
  available=false;
  await ui.onair.onclick();
  assert.equal(ui.floating.hidden,false);
  await ui.floating.onclick();
  assert.equal(view.active,false);
  assert.equal(local.desktopActive,false);
  assert.equal(local.active,true);
  assert.equal(ui.obsURL.value,'local');
  assert.equal(ui.onair['data-window'],'off');
  assert.equal(ui.floating.textContent,'데스크톱 투명 창 열기');
  assert.deepEqual(actions,['capabilities','start','start','capabilities','close-desktop']);
  available=true;
  await ui.onair.onclick();
  await ui.floating.onclick();
  local.send({},0,{},[],0);
  await new Promise(setImmediate);
  assert.equal(view.active,false);
  assert.equal(ui.onair['data-window'],'off');
  assert.equal(ui.floating.textContent,'데스크톱 투명 창 열기');
  assert.equal(local.active,true);
  local.stop();
});
