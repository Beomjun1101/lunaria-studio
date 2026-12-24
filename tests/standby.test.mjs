import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import {standbyCheck,studioOrigin} from '../studio/game-overlay.js';

function fixture(saved=new Map()){
  const autoConnect={},connectState={},calls=[];
  const host=Object.assign(new EventTarget(),{
    location:{origin:studioOrigin},
    localStorage:{getItem:key=>saved.get(key),setItem:(key,value)=>saved.set(key,value)},
    async fetch(url,options){
      calls.push({url,options});
      return new Response(null,{status:204,headers:{'X-Lunaria-Standby':'1'}});
    }
  });
  return {host,calls,autoConnect,connectState,init:()=>standbyCheck(id=>({autoConnect,connectState})[id],host)};
}

test('Entry is silent by default. A remembered opt-in checks just the authenticated studio bridge once',async()=>{
  const saved=new Map(),first=fixture(saved);
  first.init();
  assert.equal(first.autoConnect.checked,false);
  assert.deepEqual(first.calls,[]);
  first.autoConnect.checked=true;
  await first.autoConnect.onchange();
  assert.match(first.connectState.textContent,/준비 완료/);
  const next=fixture(saved);
  next.init();
  assert.equal(next.autoConnect.checked,true);
  assert.equal(next.calls.length,1);
  const [{url,options}]=next.calls;
  assert.equal(url,'http://127.0.0.1:18765/overlay/status');
  assert.equal(options.method,'POST');
  assert.equal(options.credentials,'omit');
  assert.equal(options.redirect,'error');
  assert.equal(options.referrerPolicy,'no-referrer');
  assert.deepEqual(options.headers,{'X-Lunaria-Overlay':'check'});
  assert.equal(options.body,undefined);
  const other=fixture(saved);
  other.host.location.origin+='-copy';
  other.init();
  assert.deepEqual(other.calls,[]);
  next.autoConnect.checked=false;
  await next.autoConnect.onchange();
  const last=fixture(saved);
  last.init();
  assert.equal(last.autoConnect.checked,false);
  assert.deepEqual(last.calls,[]);
});

test('Cancelling or leaving a pending readiness check ignores late results',async()=>{
  for(const leave of [true,false]){
    const f=fixture();
    f.init();
    let resolve,signal;
    f.host.fetch=(_,opts)=>{signal=opts.signal;return new Promise(done=>{resolve=done;});};
    f.autoConnect.checked=true;
    const waiting=f.autoConnect.onchange();
    if(leave)f.host.dispatchEvent(new Event('pagehide'));
    else{f.autoConnect.checked=false;await f.autoConnect.onchange();}
    assert.ok(signal.aborted);
    resolve(new Response(null,{status:204,headers:{'X-Lunaria-Standby':'1'}}));
    await waiting;
    assert.doesNotMatch(f.connectState.textContent,/준비 완료/);
  }
});

test('Old or unavailable services and denied storage do not falsely indicate readiness',async()=>{
  const f=fixture();
  f.init();
  f.host.fetch=async()=>new Response(null,{status:204});
  f.autoConnect.checked=true;
  await f.autoConnect.onchange();
  assert.match(f.connectState.textContent,/확인할 수 없어요/);
  f.host.localStorage.setItem=()=>{throw Error();};
  await f.autoConnect.onchange();
  assert.equal(f.autoConnect.checked,false);
});

const source=readFileSync(new URL('../desktop/standby.cjs',import.meta.url),'utf8')
  .replace("import('./bridge.mjs')",'Promise.resolve(bridgeModule)');
const tick=()=>new Promise(done=>setImmediate(done));
function native({manual=false,first=true}={}){
  const calls=[],app=Object.assign(new EventEmitter(),{
    setName(){},enableSandbox(){},requestSingleInstanceLock:()=>first,whenReady:()=>Promise.resolve(),
    quit(){calls.push('quit');}
  });
  const bridgeModule={createBridge:()=>({
    server:new EventEmitter(),listen(cb){calls.push('waiting');cb();}
  })};
  const tray=class extends EventEmitter {isDestroyed(){return false;}setToolTip(){}setContextMenu(){}};
  let enabled=false,answer=0;
  const api={
    app,Tray:tray,Menu:{buildFromTemplate:x=>x},nativeImage:{createFromBitmap:()=>({})},
    dialog:{showErrorBox:()=>calls.push('error'),async showMessageBox(options){
      if(!options.buttons)return {};
      assert.equal(options.defaultId,0);assert.equal(options.cancelId,0);
      calls.push('dialog');return {response:answer};
    }}
  };
  runInNewContext(source,{
    require:name=>name==='electron'?api:{loginItem:()=>({
      enabled:()=>enabled,setEnabled(value){enabled=value;calls.push(value);}
    })},
    bridgeModule,process:{argv:manual?['electron','standby.cjs','--settings']:['electron','standby.cjs']},
    __filename:'standby.cjs',Buffer
  });
  return {calls,show:async value=>{answer=value;app.emit('second-instance',{},['--settings']);await tick();}};
}
test('Login only starts standby. Only the settings dialog can change the preference',async()=>{
  const f=native();await tick();
  assert.deepEqual(f.calls,['waiting']);
  await f.show(0);await f.show(1);await f.show(1);
  assert.deepEqual(f.calls,['waiting','dialog','dialog',true,'dialog',false]);
  const manual=native({manual:true});await tick();
  assert.deepEqual(manual.calls,['waiting','dialog']);
  const second=native({first:false});await tick();
  assert.deepEqual(second.calls,['quit']);
});
