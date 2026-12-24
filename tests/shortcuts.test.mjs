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
  let smiles=0,shakes=0;
  const keys=expressionKeys(()=>smiles++,['happy'],()=>shakes++);
  const key=(type,code,options={})=>{
    let prevented=false;
    win.emit(type,{code,preventDefault(){prevented=true;},...options});
    return prevented;
  };
  return {win,doc,keys,get smiles(){return smiles;},get shakes(){return shakes;},
    down:(code,opts)=>key('keydown',code,opts),up:(code,opts)=>key('keyup',code,opts)};
}

test('Head shake starts once per press without interrupting a held greeting',t=>{
  const k=keyboard(t);
  assert.equal(k.down('KeyA'),false);
  assert.ok(k.keys.bind([{code:'KeyC',pose:'wave',hold:true},{code:'KeyA',pose:'shake',hold:true}]));
  k.down('KeyC');
  k.down('KeyA');k.down('KeyA',{repeat:true});k.down('KeyA');
  assert.equal(k.shakes,1);
  assert.equal(k.keys.sample(),'wave');
  k.up('KeyA');k.down('KeyA');k.up('KeyA');
  assert.equal(k.shakes,2);
  assert.equal(k.keys.sample(),'wave');
  k.up('KeyC');
  assert.equal(k.keys.sample(),'');
  assert.equal(k.smiles,0);
});

test('Physical keys work with Korean characters and focused buttons, with newest held pose winning',t=>{
  const {down,up,keys,doc}=keyboard(t);
  doc.activeElement={closest:selector=>selector.includes('button')};
  assert.equal(keys.active,'');
  assert.ok(down('KeyZ',{key:'ㅋ'}));
  assert.equal(keys.active,'laugh');
  assert.ok(down('KeyC',{key:'ㅊ'}));
  down('KeyZ',{repeat:true});
  assert.equal(keys.active,'wave');
  up('KeyC',{metaKey:true,isComposing:true});
  assert.equal(keys.active,'laugh');
  down('KeyC');
  up('KeyZ');
  assert.equal(keys.active,'wave');
  up('KeyC');
  assert.equal(keys.active,'');
});

test('Changing a slider or checking the close-up option does not block a shortcut',t=>{
  const k=keyboard(t);
  for(const type of ['range','checkbox','radio']){
    const input={closest:()=>true,matches:s=>s.includes('input[type="'+type+'"]')};
    k.doc.activeElement=input;
    assert.ok(k.down('KeyZ',{target:input}));
    assert.equal(k.keys.sample(),'laugh');
    k.up('KeyZ');
  }
});

test('A tap shorter than a frame still reaches the animation exactly once',t=>{
  const k=keyboard(t);
  for(const [code,action] of [['KeyZ','laugh'],['KeyC','wave']]){
    k.down(code);k.up(code);
    assert.equal(k.keys.sample(),action);
    assert.equal(k.keys.sample(),'');
    k.down(code);k.win.emit('blur');
    assert.equal(k.keys.sample(),'');
  }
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
    assert.equal(keys.active,'wave');
    cancel();
    down('KeyC',{repeat:true});
    assert.equal(keys.active,'');
  }
});

test('Changing avatar shortcuts clears held keys and rejects duplicates, unknown poses and unsafe bindings',t=>{
  const k=keyboard(t);
  k.down('KeyZ');
  assert.equal(k.keys.active,'laugh');
  assert.equal(k.down('KeyV'),false);
  const map=[{code:'KeyG',pose:'laugh',hold:true},{code:'KeyC',pose:'happy',hold:false},
    {code:'KeyX',pose:'wave',hold:true}];
  assert.ok(k.keys.bind(map));
  assert.equal(k.keys.sample(),'');
  for(const bad of [null,[null],[map[1],map[1]],[{...map[1],code:'KeyZZ'}],
    [{...map[1],code:'Escape'}],[{...map[0],hold:false}],[{...map[1],pose:'missing'}]]){
    assert.equal(k.keys.bind(bad),false);
  }
  assert.equal(k.down('KeyZ'),false);
  k.down('KeyG');assert.equal(k.keys.sample(),'laugh');
  k.up('KeyG');k.down('KeyX');assert.equal(k.keys.sample(),'wave');
  k.down('KeyC');assert.equal(k.smiles,1);
  assert.equal(k.keys.sample(),'');
});
