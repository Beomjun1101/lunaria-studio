import test from 'node:test';
import assert from 'node:assert/strict';
import {avatarWindow} from '../studio/avatar-window.js';

function setup(floats,blocked=false){
  const ui={},log=[],events={},nodes=[];
  const $=id=>ui[id]??={setAttribute(k,v){this[k]=v;},close(){}};
  const win={
    innerWidth:300,innerHeight:400,closed:false,
    document:{documentElement:{},head:{append(){}},body:{replaceChildren(...els){nodes.push(...els);}},
      createElement:tag=>({tag,style:{},setAttribute(k,v){this[k]=v;}})},
    addEventListener(type,listener){events[type]=listener;},
    close(){this.closed=true;events.pagehide?.();}
  };
  const host={open(){log.push('popup');return blocked?null:win;}};
  host.top=host;
  if(floats)host.documentPictureInPicture={requestWindow:async()=>{log.push('float');return win;}};
  const view=avatarWindow($,text=>log.push(text),()=>{},host);
  return {ui,view,win,log,nodes};
}

for(const floating of [false,true])test('One explicit click opens an avatar-only '+(floating?'floating window':'popup')+' and a second closes it',async()=>{
  const {ui,view,win,log,nodes}=setup(floating);
  assert.equal(ui.popAvatar.hidden,false);
  assert.equal(ui.popAvatarLabel.textContent,'다른 화면에 띄우기');
  assert.equal(view.target({}),null);
  assert.deepEqual(log,[]);
  await ui.popAvatar.onclick();
  assert.deepEqual(log,[floating?'float':'popup']);
  assert.equal(view.active,true);
  assert.equal(ui.popAvatarLabel.textContent,'아바타 창 닫기');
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
  ui.popAvatar.onclick();
  assert.ok(win.closed&&!view.active);
  assert.equal(ui.popAvatarLabel.textContent,'다른 화면에 띄우기');
});

test('A denied popup restores the button without retrying or touching camera or microphone',async()=>{
  const {ui,view,log}=setup(false,true);
  await ui.popAvatar.onclick();
  assert.equal(view.active,false);
  assert.equal(ui.popAvatar.disabled,false);
  assert.equal(ui.popAvatar['aria-pressed'],'false');
  assert.equal(log.length,2);
  assert.match(log[1],/팝업/);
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
  const view=avatarWindow($,note=>notes.push(note),()=>events.push(view.active),host,null,()=>({settings}));
  return {ui,calls,view,notes,events,encodes,settings,layouts,resume:()=>resume()};
}

test('The production button sends only a separate alpha mirror, bounds pending work and drops stale frames',async()=>{
  const {ui,calls,view,events,encodes}=companion();
  assert.deepEqual(calls,[]);
  await ui.popAvatar.onclick();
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
  await ui.popAvatar.onclick();
  await encodes.shift()(png);
  assert.deepEqual(calls,['open','frame','stop']);
  assert.equal(view.target(model),null);
  assert.deepEqual(events,[true,false]);
});

test('A stopped session cannot be reopened by a late native start response',async()=>{
  const {ui,calls,view,resume}=companion({hold:true});
  const opening=ui.popAvatar.onclick();
  assert.equal(ui.popAvatar.disabled,true);
  view.close();
  resume();
  await opening;
  assert.deepEqual(calls,['open','stop']);
  assert.equal(view.active,false);
});

test('No helper shows setup and browser alternatives without claiming a transparent window',async()=>{
  const {ui,calls,view}=companion({missing:true});
  await ui.popAvatar.onclick();
  assert.equal(view.active,false);
  assert.equal(ui.broadcast.open,true);
  assert.equal(ui.gameStatus.hidden,false);
  assert.equal(ui.separateAvatar.hidden,false);
  assert.equal(ui.popAvatar.disabled,false);
  assert.deepEqual(calls,['open']);
});

test('Local button toggles the native desktop and follows manual close without creating a browser mirror',async()=>{
  const ui={};
  const $=id=>ui[id]??={setAttribute(k,v){this[k]=v;},close(){}};
  const output={native:true,desktopActive:false,async toggleDesktop(){this.desktopActive=!this.desktopActive;return true;}};
  const view=avatarWindow($,()=>{},()=>{},{},output);
  await ui.popAvatar.onclick();
  assert.equal(ui.popAvatar['aria-pressed'],'true');
  assert.equal(view.target({}),null);
  await ui.popAvatar.onclick();
  assert.equal(ui.popAvatar['aria-pressed'],'false');
  await ui.popAvatar.onclick();
  output.desktopActive=false;
  view.update();
  assert.equal(ui.popAvatarLabel.textContent,'다른 화면에 띄우기');
});

test('Pending pixels retain their own placement and the next frame picks up the latest slider values',async()=>{
  const {ui,view,encodes,settings,layouts}=companion();
  await ui.popAvatar.onclick();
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
  await ui.popAvatar.onclick();
  assert.equal(view.active,false);
  assert.deepEqual(calls,['open','stop']);
  assert.equal(ui.gameStatus.hidden,false);
  assert.match(ui.gameStatus.textContent,/최신 버전/);
});

test('Local desktop reuses the same rendering path and deactivates on external close',async()=>{
  const ui={},posts=[],calls=[];
  const $=id=>ui[id]??={setAttribute(k,v){this[k]=v;},close(){}};
  const host={
    document:{createElement:()=>({toBlob(fn){calls.push(fn);}})},
    async fetch(url,init){posts.push([url,init]);return new Response(null,{status:204});}
  };
  const local={native:true,async toggleDesktop(){
    this.desktopActive=this.mirrorActive=!this.desktopActive;
    view.update();
    return true;
  }};
  const view=avatarWindow($,()=>{},()=>{},host,local);
  await ui.popAvatar.onclick();
  const canvas=view.target({});
  assert.ok(canvas.width>0&&view.viewport.scale>0);
  view.present();
  await calls.shift()(new Blob(['synthetic frame'],{type:'image/png'}));
  assert.equal(posts.length,1);
  assert.equal(posts[0][0],'/broadcast/portrait');
  assert.equal(posts[0][1].credentials,'same-origin');
  assert.ok(JSON.parse(posts[0][1].headers['X-Lunaria-Layout']).w>0);
  await ui.popAvatar.onclick();
  assert.equal(view.active,false);
  assert.equal(local.desktopActive,false);
  await ui.popAvatar.onclick();
  local.desktopActive=local.mirrorActive=false;
  view.update();
  assert.equal(view.active,false);
});
