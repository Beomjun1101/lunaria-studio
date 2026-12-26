import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopCommand,desktopAvailable,outputService} from '../output.mjs';

const origin='http://127.0.0.1:8765';
test('Select the correct desktop runtime without disabling sandboxing',()=>{
  for (const [os,filename] of [['darwin','LunariaOverlay'],['win32','electron.exe'],['linux','electron']]){
    const [cmd,args]=desktopCommand(os);
    assert.ok(cmd.endsWith(filename));
    assert.ok(!args.includes('--no-sandbox'));
  }
  assert.equal(desktopCommand('unsupported'),null);
});
test('Desktop support requires a real executable and a readable overlay entry point',()=>{
  const missing=process.execPath+'.missing';
  assert.equal(desktopAvailable(null),false);
  assert.equal(desktopAvailable([missing,[]]),false);
  assert.equal(desktopAvailable([process.execPath,[missing]]),false);
  assert.equal(desktopAvailable([process.execPath,[new URL(import.meta.url)]]),true);
});
test('Checking native window support requires a studio session and leaves OBS available',async()=>{
  const service=outputService(origin);
  const control=(action,status=204,from=origin,cookie='studio')=>{
    const req=new Request(origin+'/broadcast/'+action,{method:'POST',headers:{cookie,origin:from,'content-type':'application/json'}});
    return service.control(req,{status},{desktop:action==='start'},null,cookie);
  };
  assert.equal((await control('capabilities',401)).status,401);
  assert.equal((await control('capabilities',204,'https://other.example')).status,403);
  const info=await control('capabilities');
  assert.equal(info.headers.get('cache-control'),'no-store');
  assert.deepEqual(await info.json(),{desktop:desktopAvailable()});
  if(!desktopAvailable())assert.equal((await control('start')).status,501);
  assert.equal((await control('stop')).status,410);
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

test('Compiled model output is scoped to the live route and blocked after stop',async()=>{
  let data=Buffer.from('MOC3');
  const asset=async path=>{
    assert.ok(String(path).endsWith('/parts/maltese.moc3'));
    return data;
  };
  const service=outputService(origin);
  const headers={origin,cookie:'studio','content-type':'application/json'};
  const control=action=>service.control(new Request(origin+'/broadcast/'+action,
    {method:'POST',headers}),{status:204},{},asset,'studio');
  const {url}=await (await control('start')).json();
  const get=async file=>{
    const result={writeHead(status,headers){this.status=status;this.headers=headers;return this;},end(){}};
    await service.output({method:'GET',headers:{},url:new URL(url).pathname+'parts/'+file},result);
    return result;
  };
  const result=await get('maltese.moc3');
  assert.equal(result.status,200);
  assert.equal(result.headers['Content-Type'],'application/octet-stream');
  assert.ok(result.headers['Content-Security-Policy'].includes("'sha384-MeKqhuhBpq1ZqqshjOzqDOQJ/00BuDVdnNeYgPKul9hmgROzmT17WkmUeFJ9Jlrb'"));
  assert.equal((await get('other.moc3')).status,404);
  assert.equal((await get('lunaria.moc3')).status,404);
  assert.equal((await get('sapphire/head-base.png')).status,404);
  data=Buffer.from('text');
  assert.equal((await get('maltese.moc3')).status,404);
  data=Buffer.from('MOC3');
  await control('stop');
  assert.equal((await get('maltese.moc3')).status,404);
});
