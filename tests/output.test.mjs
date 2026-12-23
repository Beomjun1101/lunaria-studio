import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopCommand,outputService} from '../output.mjs';

const origin='http://127.0.0.1:8765';
test('Select the correct desktop runtime without disabling sandboxing',()=>{
  for (const [os,filename] of [['darwin','LunariaOverlay'],['win32','electron.exe'],['linux','electron']]){
    const [cmd,args]=desktopCommand(os);
    assert.ok(cmd.endsWith(filename));
    assert.ok(!args.includes('--no-sandbox'));
  }
  assert.equal(desktopCommand('unsupported'),null);
});
test('Restrict overlays to read-only assets, valid same-origin control and a live output',async()=>{
  const service=outputService(origin);
  const control=(action,status=204,from=origin,cookie='studio')=>{
    const req=new Request(origin+'/broadcast/'+action,{method:'POST',headers:{cookie,origin:from,'content-type':'application/json'}});
    return service.control(req,{status},{},null,cookie);
  };
  const get=async path=>{
    const result={writeHead(status){this.status=status;return this;},end(){}};
    await service.output({method:'GET',headers:{},url:path},result);
    return result.status;
  };
  assert.equal((await control('start',401)).status,401);
  assert.equal((await control('start',204,'https://other.example')).status,403);
  const {url}=await (await control('start')).json();
  const path=new URL(url).pathname;
  assert.match(path,/^\/output\/[a-f0-9]{64}\/$/);
  assert.equal(await get(path),200);
  assert.equal(await get(path+'studio/overlay.js'),200);
  assert.equal(await get(path+'studio/app.js'),404);
  assert.equal(await get(path+'../auth.mjs'),404);
  assert.equal((await control('stop',204,origin,'other')).status,410);
  service.logout('studio');
  assert.equal(await get(path),404);
  const next=await (await control('start')).json();
  assert.notEqual(url,next.url);
  await control('stop');
  assert.equal(await get(new URL(next.url).pathname),404);
});
