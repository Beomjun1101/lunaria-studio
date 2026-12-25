import test from 'node:test';
import assert from 'node:assert/strict';
import {gameOverlay,studioOrigin} from '../studio/game-overlay.js';
import {expressionKeys} from '../studio/shortcuts.js';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
const token='d'.repeat(64);

function fixture(t,{missing=false}={}){
  const requests=[],reports=[],selections=[];
  const doc={hidden:true,hasFocus:()=>!doc.hidden,querySelector:()=>null,
    addEventListener(){},createElement:()=>({toBlob(){}})};
  const host={document:doc,location:{origin:studioOrigin},addEventListener(){},
    async fetch(url,options){
      if(url.endsWith('/open'))return Response.json({token,layout:1,receiver:2});
      if(url.endsWith('/stop'))return new Response(null,{status:204});
      const request={url,options};
      requests.push(request);
      if(missing)return new Response(null,{status:503});
      // Leave the mocked reader alive after abort to simulate late packets.
      return new Response(new ReadableStream({start(controller){
        request.send=data=>controller.enqueue(new TextEncoder().encode(data));
        request.end=()=>controller.close();
      }}));
    }};
  for(const [name,value] of Object.entries({window:host,document:doc})){
    const original=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>original?Object.defineProperty(globalThis,name,original):delete globalThis[name]);
  }
  const keys=expressionKeys(pose=>selections.push(pose));
  const overlay=gameOverlay(host,()=>assert.fail('lost the paired avatar'));
  t.after(()=>overlay.close());
  const sync=(request='chord:ZXC')=>overlay.syncKeys(request,keys.remote,keys.clear,s=>reports.push(s));
  return {doc,keys,overlay,sync,requests,reports,selections};
}

test('Only an authenticated overlay can drive expressions while the studio is hidden',async t=>{
  const {overlay,sync,requests,reports,keys,selections}=fixture(t);
  assert.equal(sync(),false);
  overlay.syncLocal(true);
  assert.equal(sync(),false);
  overlay.syncLocal(false);
  await overlay.start();
  assert.equal(requests.length,0);
  assert.ok(sync());
  assert.ok(sync());
  assert.equal(requests.length,1);
  const {url,options,send}=requests[0];
  assert.equal(url,'http://127.0.0.1:18765/overlay/keys');
  assert.equal(options.method,'POST');
  assert.equal(options.credentials,'omit');
  assert.equal(options.redirect,'error');
  assert.equal(options.body??null,null);
  assert.deepEqual(options.headers,{'X-Lunaria-Overlay':token,'X-Lunaria-Keys':'chord:ZXC'});
  send('ready ZX');
  send('C\n+Z');
  await turn();
  assert.deepEqual(reports,['ZXC']);
  assert.equal(keys.active,'');
  send('\n');
  await turn();
  assert.equal(keys.sample(),'laugh');
  send('-Z\n+X\n+X\n-X\n');
  await turn();
  assert.equal(keys.sample(),'');
  assert.deepEqual(selections,['happy']);
});

test('A partial registration accepts only its confirmed subset and drops a conflicted key',async t=>{
  const {overlay,sync,requests,reports,keys,selections}=fixture(t);
  await overlay.start();
  sync();
  const {send,options}=requests[0];
  send('ready ZC\n+C\n');
  await turn();
  assert.deepEqual(reports,['ZC']);
  assert.equal(keys.active,'wave');
  send('+X\n');
  await turn();
  assert.deepEqual(selections,[]);
  assert.ok(options.signal.aborted);
  assert.equal(keys.sample(),'');
  assert.ok(overlay.active);
});

test('If every key conflicts the empty registration is reported and no commands run',async t=>{
  const {overlay,sync,requests,reports,selections}=fixture(t);
  await overlay.start();
  sync();
  requests[0].send('ready \n+X\n');
  await turn();
  assert.equal(reports[0],'');
  assert.deepEqual(selections,[]);
  assert.ok(requests[0].options.signal.aborted);
  assert.ok(overlay.active);
});

test('Rekey, disable and close clear held and pending poses and ignore stale packets',async t=>{
  const {overlay,sync,requests,reports,keys,selections}=fixture(t);
  await overlay.start();
  sync();
  requests[0].send('ready ZXC\n+Z\n');
  await turn();
  assert.equal(keys.active,'laugh');
  sync('plain:C');
  assert.ok(requests[0].options.signal.aborted);
  assert.equal(keys.sample(),'');
  assert.equal(requests[1].options.headers['X-Lunaria-Keys'],'plain:C');
  requests[1].send('ready C\n+C\n');
  requests[0].send('+X\n');
  await turn();
  assert.equal(keys.active,'wave');
  assert.deepEqual(reports,['ZXC','C']);
  assert.equal(sync(null),false);
  assert.ok(requests[1].options.signal.aborted);
  assert.equal(keys.sample(),'');
  sync();
  requests[2].send('ready ZXC\n+C\n');
  await turn();
  assert.equal(keys.active,'wave');
  overlay.close();
  assert.ok(requests[2].options.signal.aborted);
  requests[2].send('+X\n');
  await turn();
  assert.equal(keys.sample(),'');
  assert.deepEqual(selections,[]);
});

for(const missing of [true,false]){
  test((missing?'Missing helper':'Stream EOF')+' leaves the avatar connected and no key stuck',async t=>{
    const {overlay,sync,requests,reports,keys}=fixture(t,{missing});
    await overlay.start();
    sync();
    if(!missing){
      requests[0].send('ready Z\n+Z\n');
      await turn();
      assert.equal(keys.active,'laugh');
      requests[0].end();
    }
    await turn();
    assert.equal(reports.at(-1),null);
    assert.equal(keys.sample(),'');
    assert.ok(overlay.active);
  });
}

test('Remote key presses respect focused editors, and releases always clear held keys',t=>{
  const {doc,keys}=fixture(t);
  doc.activeElement={isContentEditable:true};
  doc.hidden=false;
  keys.remote('Z',true);
  assert.equal(keys.sample(),'');
  doc.hidden=true;
  keys.remote('Z',true);
  assert.equal(keys.sample(),'laugh');
  doc.hidden=false;
  keys.remote('Z',false);
  assert.equal(keys.sample(),'');
});
