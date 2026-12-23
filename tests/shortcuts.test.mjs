import test from 'node:test';
import assert from 'node:assert/strict';
import {expressionKeys} from '../studio/shortcuts.js';

function keyboard(t){
  function target(){
    const listeners={};
    return {addEventListener(type,fn){listeners[type]=fn;},emit(type,event={}){listeners[type](event);}};
  }
  const win=target(),doc={...target(),querySelector:name=>name==='dialog[open]'&&doc.modal};
  for(const [name,value] of Object.entries({window:win,document:doc})){
    const previous=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>previous?Object.defineProperty(globalThis,name,previous):delete globalThis[name]);
  }
  let smiles=0;
  const keys=expressionKeys(()=>smiles++);
  const key=(type,code,options={})=>{
    let prevented=false;
    win.emit(type,{code,preventDefault(){prevented=true;},...options});
    return prevented;
  };
  return {win,doc,keys,get smiles(){return smiles;},
    down:(code,opts)=>key('keydown',code,opts),up:(code,opts)=>key('keyup',code,opts)};
}

test('Physical keys work with Korean characters and focused buttons, with newest held pose winning',t=>{
  const {down,up,keys,doc}=keyboard(t);
  doc.activeElement={closest:selector=>selector.includes('button')};
  assert.equal(keys.active,'');
  assert.ok(down('KeyZ',{key:'ㅋ'}));
  assert.equal(keys.active,'laugh');
  assert.ok(down('KeyC',{key:'ㅊ'}));
  down('KeyZ',{repeat:true});
  assert.equal(keys.active,'talk');
  up('KeyC',{metaKey:true,isComposing:true});
  assert.equal(keys.active,'laugh');
  down('KeyC');
  up('KeyZ');
  assert.equal(keys.active,'talk');
  up('KeyC');
  assert.equal(keys.active,'');
});

test('X clears all holds and requests a smile once per press',t=>{
  const k=keyboard(t);
  k.down('KeyC');
  k.down('KeyZ');
  k.down('KeyX',{key:'ㅌ'});
  k.down('KeyX',{repeat:true});
  k.down('KeyX');
  k.down('KeyZ',{repeat:true});
  k.up('KeyC');
  assert.equal(k.smiles,1);
  assert.equal(k.keys.active,'');
  k.up('KeyX');
  k.down('KeyX');
  assert.equal(k.smiles,2);
});

test('Leave typing, composition, modified keys, open dialogs and unrelated keys alone',t=>{
  const k=keyboard(t);
  const skip=options=>{
    for(const code of ['KeyZ','KeyX','KeyC'])assert.equal(k.down(code,options),false);
    assert.equal(k.keys.active,'');
    assert.equal(k.smiles,0);
  };
  assert.equal(k.down('KeyA',{key:'z'}),false);
  for(const modifier of ['ctrlKey','metaKey','altKey','shiftKey','defaultPrevented','isComposing','repeat']){
    skip({[modifier]:true});
  }
  skip({getModifierState:key=>key==='AltGraph'});
  skip({keyCode:229});
  skip({key:'Dead'});
  for(const field of ['input','textarea','select','[role="textbox"]','dialog']){
    const input={closest:selector=>selector.split(',').includes(field)};
    skip({target:input});
    skip({composedPath:()=>[input]});
  }
  k.doc.activeElement={isContentEditable:true};
  skip();
  k.doc.activeElement=null;
  k.doc.modal=true;
  skip();
  k.doc.modal=false;
  k.doc.emit('compositionstart');
  skip();
  k.doc.emit('compositionend');
  assert.ok(k.down('KeyC'));
});

test('Blur, composition, editor focus, tab hiding and explicit clear release held keys',t=>{
  const {win,doc,keys,down}=keyboard(t);
  for(const cancel of [keys.clear,()=>win.emit('blur'),()=>win.emit('pagehide'),
    ()=>doc.emit('focusin',{target:{isContentEditable:true}}),
    ()=>{doc.emit('compositionstart');doc.emit('compositionend');},
    ()=>{doc.hidden=true;doc.emit('visibilitychange');assert.equal(down('KeyX'),false);doc.hidden=false;}]){
    down('KeyC');
    assert.equal(keys.active,'talk');
    cancel();
    down('KeyC',{repeat:true});
    assert.equal(keys.active,'');
  }
});
