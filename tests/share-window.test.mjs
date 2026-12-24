import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createShareWindow} from '../studio/share-window.js';

function fixture(){
  const controls={},windows=[],painted=[],text=[];
  const $=key=>controls[key]??={close(){this.open=false;},showModal(){this.open=true;}};
  const field=()=>({style:{},setAttribute(){},addEventListener(k,fn){this[k]=fn;}});
  const host={document:{},open(url,name){
    assert.equal(name,'_blank');
    const win={...field(),opener:host,close(){this.closed=true;this.pagehide?.();}};
    win.document={URL:url,documentElement:field(),head:{append(policy){assert.match(policy.content,/default-src 'none'/);}},
      body:{...field(),replaceChildren(c){this.firstChild=c;this.childNodes=[c];}},
      createElement(tag){
        assert.ok(tag==='meta'||tag==='canvas');
        const canvas=field();
        const context=new Proxy({canvas,drawImage(){assert.fail('Unexpected media input');},
          fillText(label){text.push(label);}}, {get:(t,k)=>t[k]??(()=>{})});
        canvas.getContext=()=>context;
        return canvas;
      }};
    windows.push(win);
    return win;
  }};
  const app=createShareWindow($,host,()=>{});
  const model={renderShared(...args){painted.push(args);},releaseShared(){this.dropped=true;}};
  return {app,$,windows,painted,model,host,text};
}
test('Dedicated avatar window has no opener, streams, arbitrary source images or node mode transition',()=>{
  const {app,$,windows,painted,model,text}=fixture();
  $('shareLayout').checked=true;
  $('shareAvatar').onclick();
  const [w]=windows, canvas=w.document.body.firstChild;
  assert.equal(w.opener,null);
  assert.equal(w.document.title,'Lunaria · 아바타 전용');
  assert.ok(canvas.hidden);
  $('shareNodes').onclick();
  $('testNodes').onclick();
  assert.equal(windows.length,1);
  app.drawNodes({rawCamera:true});
  assert.equal(text.length,0);
  const rig={pose:{}};
  app.drawAvatar(model,rig,false,false);
  assert.equal(painted.length,1);
  assert.deepEqual(painted[0],[rig,canvas,true]);
  assert.equal(canvas.hidden,false);
  w.keydown({key:'Escape'});
  assert.ok(w.closed&&canvas.hidden&&model.dropped&&!app.active);
  $('shareNodes').onclick();
  assert.equal(windows.length,2);
  assert.ok(app.active&&!app.avatar);
  assert.notEqual(windows[1].document.body.firstChild,canvas);
  w.pagehide();
  assert.ok(app.active);
});
test('Live input failures blank the canvas, never switch to demo, and recover on measured input only',()=>{
  const {app,$,windows,painted,model}=fixture();
  $('shareAvatar').onclick();
  const canvas=windows[0].document.body.firstChild;
  app.drawAvatar(model,{},true,true);
  assert.equal(canvas.hidden,false);
  app.drawAvatar(model,{},true,false);
  assert.equal(canvas.hidden,true);
  app.drawAvatar(model,{},false,false);
  assert.equal(painted.length,1);
  app.drawAvatar(model,{},true,true);
  assert.equal(canvas.hidden,false);
  app.interrupt();
  assert.equal(canvas.hidden,true);
  model.renderShared=()=>{throw Error('lost renderer')};
  app.drawAvatar(model,{},true,true);
  assert.equal(painted.length,2);
  assert.ok(canvas.hidden&&windows[0].closed&&!app.active);
});
test('Node window clears on loss, ignores all avatar frames and releases its own surface',()=>{
  const {app,$,windows,painted,model,text}=fixture();
  $('testNodes').onclick();
  const [w]=windows;
  assert.equal(w.document.title,'Lunaria · 노드 테스트');
  app.drawAvatar(model,{},true,true);
  assert.equal(painted.length,0);
  app.drawNodes({face:{x:.5,y:.4},eyes:[{x:.6,y:.33},{x:.4,y:.33}],blink:{closedL:1,closedR:0}});
  assert.match(text.join(' '),/왼눈\s+감음/);
  assert.match(text.join(' '),/오른눈\s+뜸/);
  text.length=0;
  app.interrupt();
  assert.match(text.join(' '),/미인식/);
  assert.doesNotMatch(text.join(' '),/감음/);
  $('stopShare').onclick();
  assert.ok(w.closed&&w.document.body.firstChild.hidden&&!app.active);
});
test('Blocked popup, reused parent, navigation, context loss and manual shutdown fail closed',()=>{
  for(const code of ['blocked','same','navigated','contextlost','shutdown']){
    const {app,$,windows,model,host}=fixture();
    if(code==='blocked')host.open=()=>null;
    if(code==='same')host.open=()=>host;
    $('shareAvatar').onclick();
    if(!windows.length){
      assert.ok(!app.active&&!host.closed&&$('broadcast').open);
      continue;
    }
    const w=windows[0],c=w.document.body.firstChild;
    app.drawAvatar(model,{},false,false);
    if(code==='navigated')w.document={};
    if(code==='contextlost')c.webglcontextlost();
    if(code==='shutdown')app.close();
    app.drawAvatar(model,{},false,false);
    assert.ok(c.hidden&&w.closed&&!app.active);
  }
});
test('Diagnostics and output have no media decoder, screen capture, recorder or upload fallback',()=>{
  for(const path of ['share-window','node-view','alignment','joints']){
    const source=readFileSync(new URL('../studio/'+path+'.js',import.meta.url),'utf8');
    assert.doesNotMatch(source,/getUserMedia|getDisplayMedia|srcObject|captureStream|MediaRecorder|new WebSocket|fetch\(|paintShot|createImageBitmap|\bdecoder\b/);
  }
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/id="input"|jointImage|내 영상 보기/);
  assert.equal(html.match(/<video\b/g)?.length,1);
  assert.match(html,/<video id="gameVideo"/);
});
