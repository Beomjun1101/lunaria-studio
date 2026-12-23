import test from 'node:test';
import assert from 'node:assert/strict';
import {avatarWindow} from '../studio/avatar-window.js';

function setup(floats,blocked=false){
  const ui={},log=[],events={},nodes=[];
  const $=id=>ui[id]??={setAttribute(k,v){this[k]=v;},close(){}};
  const win={
    innerWidth:300,innerHeight:400,closed:false,
    document:{documentElement:{},head:{append(){}},body:{replaceChildren(...els){nodes.push(...els);}},
      createElement:tag=>({tag,setAttribute(k,v){this[k]=v;}})},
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
  assert.equal(view.target({}),nodes[0]);
  assert.equal(nodes[0].width,300);
  assert.equal(nodes[0].height,400);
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
