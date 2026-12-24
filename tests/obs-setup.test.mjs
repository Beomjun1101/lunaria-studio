import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setupObs} from '../desktop/obs-setup.mjs';

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'lunaria obs '));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const local=join(root,'.local'),basic=join(root,'obs-studio','basic');
  return {basic,local,setup:()=>setupObs(local,basic),
    key:join(local,'obs.key'),ini:join(basic,'profiles/Lunaria/basic.ini'),
    scene:join(basic,'scenes/Lunaria.json')};
}

test('Local OBS setup creates a 32 fps profile and a muted avatar-only scene',t=>{
  const {setup,scene,ini,key}=fixture(t);
  const secret=setup();
  assert.match(secret,/^[a-f\d]{64}$/);
  assert.equal(readFileSync(key,'utf8'),secret);
  if(process.platform!=='win32'){
    for(const path of [key,ini,scene])assert.equal(statSync(path).mode&0o777,0o600);
  }
  assert.match(readFileSync(ini,'utf8'),/FPSType=1\nFPSInt=32/);
  const collection=JSON.parse(readFileSync(scene,'utf8'));
  assert.equal(collection.name,'Lunaria');
  assert.equal(collection.current_scene,'말티즈');
  assert.deepEqual(collection.sources.map(s=>s.id),['browser_source','scene']);
  const [avatar,canvas]=collection.sources;
  assert.equal(canvas.settings.items[0].source_uuid,avatar.uuid);
  assert.equal(avatar.settings.url,'http://127.0.0.1:18765/obs/'+secret+'/');
  assert.deepEqual([avatar.muted,avatar.mixers,avatar.volume],[true,0,0]);
  assert.deepEqual([avatar.settings.width,avatar.settings.height,avatar.settings.fps],[1920,1080,32]);
  assert.ok(!Object.keys(collection).some(k=>k.includes('AudioDevice')));
});

test('OBS restarts reuse the original key, UUIDs and user profile changes',t=>{
  const {setup,scene,ini}=fixture(t);
  const secret=setup(),original=readFileSync(scene,'utf8');
  const changed=readFileSync(ini,'utf8')+'[Output]\nMode=Simple\n';
  writeFileSync(ini,changed);
  assert.equal(setup(),secret);
  assert.equal(readFileSync(scene,'utf8'),original);
  assert.equal(readFileSync(ini,'utf8'),changed);
});

test('Conflicting or unrelated OBS configurations are never adopted or overwritten',t=>{
  const {setup,scene,basic,key,ini}=fixture(t);
  mkdirSync(join(basic,'scenes'),{recursive:true});
  writeFileSync(scene,'{}');
  assert.throws(setup,/기존 Lunaria/);
  assert.equal(readFileSync(scene,'utf8'),'{}');
  assert.ok(!existsSync(key));
  assert.ok(!existsSync(ini));
});

test('A different key, added capture source or audio device blocks automatic opening',t=>{
  const {setup,scene,key}=fixture(t);
  const secret=setup();
  const collection=JSON.parse(readFileSync(scene,'utf8'));
  writeFileSync(key,'bad');
  assert.throws(setup,/기존 Lunaria/);
  assert.equal(readFileSync(key,'utf8'),'bad');
  writeFileSync(key,secret);
  for(const data of [
    {...collection,AuxAudioDevice1:{id:'coreaudio_input_capture'}},
    {...collection,sources:[...collection.sources,{id:'display_capture'}]}
  ]){
    writeFileSync(scene,JSON.stringify(data));
    assert.throws(setup,/기존 Lunaria/);
    assert.equal(readFileSync(scene,'utf8'),JSON.stringify(data));
  }
});
