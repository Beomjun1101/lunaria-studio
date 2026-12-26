import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {avatars} from '../studio/avatars.js';
import {capturePreset,decodePreset,restorePreset} from '../studio/presets.js';
import {outputService} from '../output.mjs';

function snapshot(){
  return capturePreset('핑뚝이', {
    avatar:'pingttuk',pose:'happy',mount:'lap',scene:'alpha',attention:false,closeup:false,
    voice:{mode:'local',pitch:0,robot:false},mix:{closedL:.5,closedR:0,puff:.7},
    profile:{
      defaultPose:'happy',layout:{placeX:.86,placeY:1,placeSize:1.2},
      motion:{emotion:80,turn:70,sway:56,jewels:70,dress:70,elastic:58,front:80,rear:70,
        earrings:75,hairpin:65,damping:48,breath:60,reach:70,lipDelay:0,wardrobe:0,
        accessory:2,wideArms:false,eyeCorrection:1},
      shortcuts:[{code:'KeyB',pose:'mixPuff',hold:true}],joints:{'0eye':{x:8,y:2}}
    }
  });
}

test('Pingttuk settings round-trip separately and survive importing an earlier two-avatar preset',async()=>{
  const data=new Map();
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const preset=decodePreset(JSON.stringify(snapshot()));
  await restorePreset(storage,preset,value=>assert.deepEqual(value,snapshot()));
  assert.equal(data.get('lunaria.avatar'),'pingttuk');
  assert.equal(data.get('lunaria.defaultPose.v2.pingttuk'),'happy');
  assert.equal(JSON.parse(data.get('lunaria.keys.pingttuk'))[0].pose,'mixPuff');
  assert.equal(JSON.parse(data.get('lunaria.joints.pingttuk'))['0eye'].x,8);
  assert.equal(JSON.parse(data.get('lunaria.motion.pingttuk')).sway,56);
  assert.equal(JSON.parse(data.get('lunaria.motion.maltese')).sway,60);
  delete preset.profiles.pingttuk;
  assert.throws(()=>decodePreset(JSON.stringify(preset)));
  preset.avatar='maltese';
  await restorePreset(storage,decodePreset(JSON.stringify(preset)),()=>{});
  assert.equal(data.get('lunaria.avatar'),'maltese');
  assert.equal(JSON.parse(data.get('lunaria.motion.pingttuk')).sway,56);
  assert.equal(JSON.parse(data.get('lunaria.broadcastLayout.pingttuk')).placeX,.86);
});

test('OBS selects the registered Pingttuk rig, allows its render graph and isolates other portraits',async t=>{
  const origin='http://127.0.0.1:8765';
  const service=outputService(origin,async url=>url.pathname.endsWith('.moc3')?Buffer.from('MOC3'):readFile(url));
  t.after(service.end);
  const request=new Request(origin+'/broadcast/start',{method:'POST',
    headers:{origin,cookie:'lunaria='+'b'.repeat(64),'content-type':'application/json'}});
  const remoteModel=async path=>path==='/'+avatars.pingttuk.moc?Buffer.from('MOC3'):null;
  const response=await service.control(request,{status:204},{avatar:'pingttuk'},remoteModel,'owner');
  const {url}=await response.json();
  const get=async file=>{
    const result={writeHead(status){this.status=status;return this;},end(body){this.body=body?.toString();}};
    await service.output({method:'GET',headers:{},url:new URL(url).pathname+file},result);
    return result;
  };
  assert.match((await get('')).body,/data-avatar="pingttuk" data-avatar-index="2"/);
  assert.equal((await get(avatars.pingttuk.moc)).status,200);
  const graph=new Set(['studio/overlay.js']);
  for(const file of graph){
    const script=await get(file);
    assert.equal(script.status,200,file);
    for(const [,name] of script.body.matchAll(/^import .*?from ['"]\.\/([\w-]+\.js)['"]/gm))
      graph.add('studio/'+name);
  }
  assert.ok(graph.has('studio/proportions.js'));
  for(const path of ['parts/lunaria.moc3','parts/maltese/skin.png','studio/app.js','studio/camera.js'])
    assert.equal((await get(path)).status,404);
  service.end();
  assert.equal((await get('')).status,404);
});
