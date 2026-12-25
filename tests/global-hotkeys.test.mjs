import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {PassThrough} from 'node:stream';
import {createBridge} from '../desktop/bridge.mjs';
import {createObsPreview} from '../desktop/obs-preview.mjs';

const origin='https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site';
const program='/mock/Hotkeys';
async function fixture(t,{preview=createObsPreview(),hotkeyProgram=program,reply,startupMs}={}){
  const children=[];
  const bridge=createBridge({port:0,preview,command:[process.execPath,[]],hotkeyProgram,startupMs,
    spawn(file,args,options){
      const child=Object.assign(new EventEmitter(),{args,options,stdin:new PassThrough(),stdout:new PassThrough(),
        kill(){this.killed=true;this.emit('exit');this.emit('close');}});
      if(file===program){
        children.push(child);
        process.nextTick(()=>reply?reply(child):child.stdout.write('ready '+args[0]+'\n'));
      }else assert.equal(file,process.execPath);
      process.nextTick(()=>child.emit('spawn'));
      return child;
    }});
  bridge.listen();
  await once(bridge.server,'listening');
  t.after(()=>{bridge.end();bridge.server.close();bridge.server.closeAllConnections();});
  const base='http://127.0.0.1:'+bridge.server.address().port+'/overlay/';
  const post=(path,token,headers={},body)=>fetch(base+path,{
    method:'POST',headers:{origin,'X-Lunaria-Overlay':token,...headers},body});
  const {token}=await (await post('open','start')).json();
  const keys=(value,extra={},body)=>post('keys',token,{'X-Lunaria-Keys':value,...extra},body);
  const stop=()=>post('stop',token);
  return {base,post,keys,stop,token,children};
}

test('Only the OBS session writer may request hotkeys and the preflight is route scoped',async t=>{
  const {base,keys,post,stop,token,children}=await fixture(t);
  const preflight=(route,extra={})=>fetch(base+route,{method:'OPTIONS',headers:{
    origin,'Access-Control-Request-Method':'POST',
    'Access-Control-Request-Headers':'x-lunaria-overlay, x-lunaria-keys',...extra}});
  const ok=await preflight('keys');
  assert.equal(ok.status,204);
  assert.equal(ok.headers.get('access-control-allow-origin'),origin);
  assert.match(ok.headers.get('access-control-allow-headers'),/X-Lunaria-Keys/);
  for(const route of ['ticks','open','status','frame','stop']){
    assert.equal((await preflight(route)).status,403);
    assert.equal((await post(route,token,{'X-Lunaria-Keys':'plain:Z'})).status,400);
  }
  assert.equal((await preflight('keys',{origin:origin+'.example.org'})).status,403);
  assert.equal((await post('keys','check',{'X-Lunaria-Keys':'plain:Z'})).status,410);
  for(const header of [{origin:'null'},{cookie:'x=y'},{authorization:'x'}]){
    assert.equal((await keys('chord:ZXC',header)).status,403);
  }
  assert.equal((await keys('plain:Z',{},'x')).status,400);
  assert.equal((await post('keys',token)).status,400);
  for(const invalid of ['plain:','plain:ABCDEFGHIJKLM','plain:ZXX','chord:AA','chord:a',
      'chord:Z X','chord:ABC;','other:C','chord:X,C','chord:--','plain:Z:1']){
    assert.equal((await keys(invalid)).status,400,invalid);
  }
  await stop();
  assert.equal((await keys('plain:Z')).status,410);
  assert.equal(children.length,0);
});

test('Only successful registrations emit matching press and release lines, including split pipe reads',async t=>{
  const {keys,stop,children}=await fixture(t,{reply:child=>{
    child.stdout.write('rea');
    child.stdout.write('dy ZC\n+');
    child.stdout.write('Z\n+Z\n+X\n-C\ninvalid\n+?\n+CZ\n-Z\n+C\n-C\n');
  }});
  const response=await keys('chord:ZXC');
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.deepEqual(children[0].args,['ZXC','chord']);
  assert.deepEqual(children[0].options.stdio,['pipe','pipe','ignore']);
  await stop();
  assert.equal(await response.text(),'ready ZC\n+Z\n-Z\n+C\n-C\n');
  assert.equal(children[0].killed,true);
});

test('A new registration replaces the previous stream and cancellation releases only that child',async t=>{
  const {keys,children,stop}=await fixture(t);
  const first=await keys('plain:ABCDEFGHIJ12');
  assert.deepEqual(children[0].args,['ABCDEFGHIJ12','plain']);
  const all='ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const second=await keys('chord:'+all);
  assert.equal(await first.text(),'ready ABCDEFGHIJ12\n');
  assert.equal(children[0].killed,true);
  assert.equal(children[1].killed,undefined);
  assert.deepEqual(children[1].args,[all,'chord']);
  const closed=once(children[1],'close',{signal:AbortSignal.timeout(3000)});
  await second.body.cancel();
  await closed;
  assert.equal(children[1].killed,true);
  assert.equal((await stop()).status,204);
});

test('A key stream alone cannot keep the overlay alive',async t=>{
  const {keys,children}=await fixture(t,{startupMs:600});
  const stream=await keys('chord:Z');
  assert.equal(await stream.text(),'ready Z\n');
  assert.equal(children[0].killed,true);
  assert.equal((await keys('plain:X')).status,410);
});

test('Unsupported helpers and failed registrations close safely without exposing helper output',async t=>{
  for(const options of [{preview:null},{hotkeyProgram:null}]){
    const {keys,children}=await fixture(t,options);
    assert.equal((await keys('chord:ZX')).status,503);
    assert.equal(children.length,0);
  }
  for(const invalid of ['ready ZQ\n','ready ZZ\n','unexpected line\n','x'.repeat(43)]){
    const {keys,children}=await fixture(t,{reply:c=>c.stdout.write(invalid)});
    const res=await keys('chord:ZX');
    assert.equal(res.status,503);
    assert.equal(await res.text(),'');
    assert.equal(children[0].killed,true);
  }
  for(const empty of ['ready','ready ']){
    const {keys}=await fixture(t,{reply:c=>c.stdout.end(empty+'\n')});
    const res=await keys('plain:X');
    assert.equal(res.status,200);
    assert.equal(await res.text(),'ready \n');
  }
});
