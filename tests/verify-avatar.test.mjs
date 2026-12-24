import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {draft,verify} from '../tools/verify-avatar.mjs';
import {avatars} from '../studio/avatars.js';

const tool=fileURLToPath(new URL('../tools/verify-avatar.mjs',import.meta.url));
const run=(...args)=>execFileSync(process.execPath,[tool,...args],{encoding:'utf8'});

test('Registry verification also works in the public checkout without protected files',()=>{
  const result=run('--metadata-only');
  for(const key in avatars)assert.ok(result.includes(key+' · 메타데이터 확인, 파일 검사 생략'));
  if(existsSync(new URL('../parts/maltese.moc3',import.meta.url)))
    assert.match(run(),/maltese · .*MOC3 1개, PNG \d+개/);
});

test('A new Maltese-style draft preserves shared hands, never modifies the registry and needs its own assets',()=>{
  const entry=JSON.parse(run('--template','spitz'));
  assert.deepEqual(verify(entry,{metadataOnly:true}),[]);
  assert.equal(entry.textures.palm,'hands/palm');
  assert.equal(entry.textures.fringe,'spitz/fringe');
  assert.equal(entry.profile.moc,'parts/spitz.moc3');
  assert.ok(verify(entry).some(message=>message.endsWith('parts/spitz.moc3')));
  assert.throws(()=>draft('maltese'));
  assert.throws(()=>draft('../../x'));
  assert.equal(avatars.spitz,undefined);
});

test('Onboarding rejects duplicate IDs, grid overflow, swapped eyes, missing hands and unsafe paths',()=>{
  const entry=draft('spitz');
  const {profile:p,textures}=entry;
  p.index=avatars.lunaria.index;
  p.grid=[300,300];
  p.face.mouth[1]=p.face.chin[1]+1;
  p.eyes.right=p.eyes.left-1;
  p.roots.left[0]=1379;
  p.waist[1]=NaN;
  p.moc='parts/../spitz.moc3';
  delete textures.thumb;
  textures.lip='../../x';
  textures.eyes='https://example.invalid/a';
  const errors=verify(entry,{metadataOnly:true});
  for(const key of ['id/index 중복 · lunaria','grid','eyes','눈썹·눈·코·입·턱 순서','roots.left','waist','moc',
    'textures.thumb','textures.lip','textures.eyes'])assert.ok(errors.includes(key),key);
  assert.deepEqual(verify(null),['profile.id']);
});
