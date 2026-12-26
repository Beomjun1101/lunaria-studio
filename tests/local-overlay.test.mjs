import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import {createHash,randomBytes} from 'node:crypto';
import {createPortrait} from '../desktop/portrait.mjs';
import {outputService} from '../output.mjs';
import {connectOutput} from '../studio/output-control.js';
import {validFrame} from '../studio/clock.js';
import {avatars} from '../studio/avatars.js';

// Exercise the real controller and local session lifecycle without the
// ability to launch a process, read an avatar asset, or open a socket.
function fixture({hostname='127.0.0.1',available=true}={}){
  const origin='http://127.0.0.1:8765',owner='lunaria='+'a'.repeat(64);
  const windows=[],requests=[],changes=[],nodes={};
  const service=runInNewContext('('+outputService.toString().replaceAll('import.meta.url','null')+')',{
    URL,Response,createHash,randomBytes,createPortrait,validFrame,avatars,process:{platform:'test'},
    setInterval:()=>({unref(){}}),readFile:()=>assert.fail('unexpected asset'),
    desktopAvailable:()=>available,desktopCommand:()=>['mock',[]],
    spawn(){
      const child=new EventEmitter();
      child.stdin=new EventEmitter();
      child.stdin.write=line=>{child.url??=line.trim();return true;};
      child.kill=()=>{child.killed=true;queueMicrotask(()=>child.emit('exit'));};
      windows.push(child);
      queueMicrotask(()=>child.emit('spawn'));
      return child;
    }
  })(origin);
  function post(path,body={},cookie=owner){
    const request=new Request(origin+path,{method:'POST',headers:{cookie,origin,'Content-Type':'application/json'}});
    return service.control(request,{status:204},body,null,cookie);
  }
  const $=id=>nodes[id]??={classList:{toggle(){}},close(){},select(){},addEventListener(){}};
  $('avatarPicker').value='maltese';
  const connect=runInNewContext('('+connectOutput.toString()+')',{
    location:{hostname},performance,window:$('window'),
    fetch(path,{body}){requests.push(path);return post(path,JSON.parse(body));}
  });
  const output=connect($,()=>{},()=>changes.push([output.desktopActive,output.active]));
  const frame=async()=>{output.send({},0,{},[],0);await new Promise(setImmediate);};
  return {output,windows,changes,requests,$,post,frame};
}

test('The local button opens and closes only the session owner’s native window',async()=>{
  const {output,windows,changes,post,frame,requests}=fixture();
  assert.equal(output.native,true);
  const opening=output.toggleDesktop();
  assert.equal(output.locksAvatar,true);
  assert.equal(await opening,true);
  assert.equal(output.mirrorActive,true);
  assert.equal(output.locksAvatar,false);
  assert.equal(windows.length,1);
  assert.match(windows[0].url,/^http:\/\/127\.0\.0\.1:8765\/output\/[a-f0-9]{64}\/$/);
  assert.equal((await post('/broadcast/close-desktop',{},'lunaria='+'b'.repeat(64))).status,410);
  assert.ok(!windows[0].killed);
  assert.equal(await output.toggleDesktop(),true);
  assert.ok(windows[0].killed);
  assert.deepEqual(changes,[[true,true],[false,false]]);
  await frame();
  assert.deepEqual(requests,['/broadcast/start','/broadcast/close-desktop']);
  assert.equal((await post('/broadcast/frame')).status,410);
});

test('A manual quit updates the button and a later launch has its own output URL',async()=>{
  const {output,windows,changes,frame,$}=fixture();
  await $('floating').onclick();
  windows[0].emit('exit');
  await frame();
  assert.deepEqual(changes,[[true,true],[false,false]]);
  assert.equal(await output.toggleDesktop(),true);
  assert.notEqual(windows[1].url,windows[0].url);
  output.stop();
  assert.equal(windows[1].killed,true);
});

test('OBS keeps receiving frames at its original URL after either kind of window close',async()=>{
  for(const manual of [false,true]){
    const {output,windows,frame,$,post}=fixture();
    if(manual)await output.toggleDesktop();
    await $('obs').onclick();
    const url=$('obsURL').value;
    if(!manual)await output.toggleDesktop();
    assert.notEqual(windows[0].url,url);
    assert.equal(output.locksAvatar,true);
    assert.equal(output.mirrorActive,true);
    if(manual)windows[0].emit('exit');
    else await output.toggleDesktop();
    await frame();
    assert.equal(output.active,true);
    assert.equal(output.desktopActive,false);
    assert.equal(output.mirrorActive,false);
    assert.equal(output.locksAvatar,true);
    assert.equal($('obsURL').value,url);
    const response=await post('/broadcast/frame',{goal:{},time:1,hands:[],settings:{}});
    assert.equal(response.status,204);
    assert.equal(response.headers.get('X-Desktop-Active'),'0');
    output.stop();
    assert.equal((await post('/broadcast/frame')).status,410);
  }
});

test('Missing runtimes and non-local pages leave native output inactive',async()=>{
  for(const hostname of ['127.0.0.1','studio.example']){
    const {output,windows,requests}=fixture({hostname,available:false});
    assert.equal(await output.toggleDesktop(),false);
    assert.ok(!output.active&&!output.desktopActive);
    assert.equal(windows.length,0);
    assert.equal(output.native,hostname==='127.0.0.1');
    if(!output.native)assert.equal(requests.length,0);
  }
});
