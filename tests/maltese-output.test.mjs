import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {avatars} from '../studio/avatars.js';
import {outputService} from '../output.mjs';

test('OBS pins the Maltese rig despite an obsolete request, allows its render graph and isolates other portraits',async t=>{
  const origin='http://127.0.0.1:8765';
  const service=outputService(origin,async url=>url.pathname.endsWith('.moc3')?Buffer.from('MOC3'):readFile(url));
  t.after(service.end);
  const request=new Request(origin+'/broadcast/start',{method:'POST',
    headers:{origin,cookie:'lunaria='+'b'.repeat(64),'content-type':'application/json'}});
  const remoteModel=async path=>path==='/'+avatars.maltese.moc?Buffer.from('MOC3'):null;
  const response=await service.control(request,{status:204},{avatar:'pingttuk'},remoteModel,'owner');
  const {url}=await response.json();
  const get=async file=>{
    const result={writeHead(status){this.status=status;return this;},end(body){this.body=body?.toString();}};
    await service.output({method:'GET',headers:{},url:new URL(url).pathname+file},result);
    return result;
  };
  assert.match((await get('')).body,/data-avatar="maltese" data-avatar-index="1"/);
  assert.equal((await get(avatars.maltese.moc)).status,200);
  const graph=new Set(['studio/overlay.js']);
  for(const file of graph){
    const script=await get(file);
    assert.equal(script.status,200,file);
    for(const [,name] of script.body.matchAll(/^import .*?from ['"]\.\/([\w-]+\.js)['"]/gm))
      graph.add('studio/'+name);
  }
  assert.ok(graph.has('studio/proportions.js'));
  for(const path of ['parts/lunaria.moc3','parts/pingttuk/skin.png','studio/pingttuk.js','parts/sapphire/head-base.png','studio/app.js','studio/camera.js'])
    assert.equal((await get(path)).status,404);
  service.end();
  assert.equal((await get('')).status,404);
});
