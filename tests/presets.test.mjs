import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {capturePreset,decodePreset,restorePreset,setupPresets} from '../studio/presets.js';

function memory(entries=[]){
  const data=new Map(entries);
  return {
    data,getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value)),
    removeItem:key=>data.delete(key)
  };
}
function sample(storage=memory(),voice={mode:'vcclient',pitch:3,robot:false}){
  return capturePreset('말티즈 방송', {
    avatar:'maltese',pose:'shy',mount:'lap',scene:'alpha',attention:true,closeup:false,
    voice,deviceId:'never-copy',nodes:{x:123},
    profile:{
      defaultPose:'happy',layout:{placeX:.911,placeY:.98,placeSize:1.25},
      motion:{emotion:86,turn:70,sway:60,jewels:70,dress:70,elastic:58,front:80,rear:70,
        earrings:75,hairpin:65,damping:48,breath:60,reach:70,lipDelay:120,wardrobe:2,
        accessory:2,wideArms:true,eyeCorrection:1},
      shortcuts:[{code:'KeyG',pose:'shy',hold:true},{code:'Digit1',pose:'wink',hold:false}],
      joints:{'0eye':{x:10.5,y:0},'1elbow':{x:-73,y:104}}
    }
  },storage);
}

test('Retired resolution flags are ignored without changing either avatar or other saved settings',async()=>{
  const current=sample(memory([['lunaria.motion',JSON.stringify({turn:41})]]));
  for(const eco of [true,false,1,0]){
    const old=sample(memory([['lunaria.motion',JSON.stringify({turn:41,eco})]]));
    assert.deepEqual(old,current);
    for(const profile of Object.values(old.profiles))profile.motion.eco=eco;
    const clean=decodePreset(JSON.stringify(old));
    assert.deepEqual(clean,current);
    const storage=memory([['lunaria.motion',JSON.stringify({turn:41})]]);
    await restorePreset(storage,clean,value=>assert.deepEqual(value,current));
    for(const key of ['lunaria.motion','lunaria.motion.maltese']){
      assert.equal(Object.hasOwn(JSON.parse(storage.getItem(key)),'eco'),false);
    }
    assert.deepEqual(sample(storage),current);
  }
});

test('Older v1 imports lose retired controls without resetting unrelated keys or expressions',async()=>{
  const p=sample();
  p.pose='tongue';
  p.profiles.lunaria.defaultPose='tongue';
  p.profiles.lunaria.shortcuts[1].pose='tongue';
  p.profiles.maltese.shortcuts.push({code:'KeyA',pose:'mixTongue',hold:true});
  p.mix={closedL:.4,closedR:0,puff:.7,tongue:1};
  const migrated=decodePreset(JSON.stringify(p));
  assert.equal(migrated.pose,'happy');
  assert.equal(migrated.profiles.lunaria.defaultPose,'happy');
  assert.deepEqual(migrated.profiles.lunaria.shortcuts.map(b=>b.code),['KeyZ','KeyC']);
  assert.deepEqual(migrated.profiles.maltese.shortcuts,sample().profiles.maltese.shortcuts);
  assert.deepEqual(migrated.mix,{closedL:.4,closedR:0,puff:.7});
  const storage=memory();
  await restorePreset(storage,migrated,applied=>assert.deepEqual(applied,migrated));
  assert.doesNotMatch(JSON.stringify([...storage.data]),/tongue/i);
  p.mix.tongue=-1;
  assert.throws(()=>decodePreset(JSON.stringify(p)));
  p.mix.tongue=1;
  p.profiles.maltese.shortcuts.at(-1).code='Escape';
  assert.throws(()=>decodePreset(JSON.stringify(p)));
});

test('Earlier selections use the saved Maltese controls and leave all other profiles alone',async()=>{
  for(const avatar of ['maltese','pingttuk','lunaria']){
    const old=sample();
    old.avatar=avatar;
    old.profiles.pingttuk=structuredClone(old.profiles.maltese);
    old.profiles.pingttuk.motion.emotion=32;
    old.profiles.pingttuk.layout.placeX=.1;
    old.profiles.pingttuk.shortcuts=[{code:'KeyX',pose:'mixPuff',hold:true}];
    if(avatar!=='lunaria')old.mix={closedL:.1,closedR:.8,puff:.4};
    const preset=decodePreset(JSON.stringify(old));
    assert.deepEqual(preset.profiles,sample().profiles);
    assert.equal(preset.avatar,'maltese');
    assert.equal(preset.pose,avatar==='maltese'?'shy':'happy');
    assert.deepEqual(preset.mix,avatar==='maltese'?old.mix:undefined);
    const target=memory([['lunaria.motion','original'],['lunaria.fit.front.maltese','calibration']]);
    await restorePreset(target,preset,()=>{});
    assert.equal(target.getItem('lunaria.avatar'),'maltese');
    assert.equal(target.getItem('lunaria.motion'),'original');
    assert.equal(target.getItem('lunaria.fit.front.maltese'),'calibration');
    assert.equal(target.getItem('lunaria.keys.pingttuk'),null);
    assert.equal(JSON.parse(target.getItem('lunaria.motion.maltese')).emotion,86);
    assert.equal(JSON.parse(target.getItem('lunaria.broadcastLayout.maltese')).placeX,.911);
    assert.equal(JSON.parse(target.getItem('lunaria.keys.maltese'))[0].code,'KeyG');
    old.profiles.unknown={};
    assert.throws(()=>decodePreset(JSON.stringify(old)));
  }
  const old=sample();
  old.avatar='lunaria';
  assert.equal(decodePreset(JSON.stringify(old)).avatar,'maltese');
  old.avatar='pingttuk';
  assert.throws(()=>decodePreset(JSON.stringify(old)));
});

test('Head shake bindings travel per avatar without becoming a default expression',()=>{
  const p=sample();
  for(const profile of Object.values(p.profiles))profile.shortcuts.push({code:'KeyS',pose:'shake',hold:true});
  assert.deepEqual(decodePreset(JSON.stringify(p)),p);
  p.profiles.maltese.defaultPose='shake';
  assert.throws(()=>decodePreset(JSON.stringify(p)));
});

test('A portable v1 snapshot applies Maltese joints, expressions, keymap and voice without activating dormant controls',async()=>{
  const source=memory([
    ['lunaria.motion',JSON.stringify({emotion:33,wideArms:true,device:'never-copy'})],
    ['lunaria.keys',JSON.stringify(['KeyG','KeyH','KeyJ','KeyV'])],
    ['lunaria.defaultPose','wink'],
    ['lunaria.joints.lunaria',JSON.stringify({'0shoulder':{x:31,y:5}})],
    ['unrelated','never-copy'],['lunaria.credentials','never-copy']
  ]);
  const encoded=JSON.stringify(sample(source));
  assert.doesNotMatch(encoded,/never-copy|nodes|credentials|monitor|deviceId|permission|paired/);
  const preset=decodePreset(encoded);
  assert.equal(preset.profiles.lunaria.motion.emotion,33);
  assert.equal(preset.profiles.lunaria.defaultPose,'wink');
  assert.equal(preset.profiles.lunaria.joints['0shoulder'].x,31);
  assert.deepEqual(preset.profiles.lunaria.shortcuts.map(b=>b.code),['KeyG','KeyH','KeyJ']);
  assert.equal(preset.pose,'shy');
  assert.equal(preset.voice.mode,'vcclient');
  const target=memory([['unrelated','unchanged'],['lunaria.presets.v1','[]']]);
  await restorePreset(target,preset,async data=>{
    assert.equal(target.getItem('lunaria.avatar'),'maltese');
    assert.deepEqual(data,preset);
  });
  assert.equal(target.getItem('unrelated'),'unchanged');
  assert.equal(target.getItem('lunaria.presets.v1'),'[]');
  assert.equal(target.getItem('lunaria.defaultPose.v2.maltese'),'happy');
  assert.deepEqual(JSON.parse(target.getItem('lunaria.keys.maltese')),preset.profiles.maltese.shortcuts);
  assert.deepEqual(JSON.parse(target.getItem('lunaria.broadcastLayout.maltese')),preset.profiles.maltese.layout);
  assert.equal(JSON.parse(target.getItem('lunaria.joints.maltese'))['0eye'].x,10.5);
  assert.deepEqual(sample(target).profiles.maltese,preset.profiles.maltese);
  assert.equal(target.getItem('lunaria.keys'),null);
  assert.equal(target.getItem('lunaria.motion'),null);
  assert.equal(target.getItem('lunaria.joints.lunaria'),null);
});

test('Portable ratios and committed face levels are scoped, bounded and backward compatible',()=>{
  const src=memory([['lunaria.motion',JSON.stringify({headSize:113,faceWidth:91,eyeGap:130})]]);
  const p=sample(src);
  assert.equal(p.profiles.lunaria.motion.headSize,113);
  assert.equal(p.profiles.lunaria.motion.faceWidth,91);
  assert.equal(p.profiles.lunaria.motion.eyeGap,100);
  assert.equal(p.profiles.maltese.motion.headSize,undefined);
  p.profiles.maltese.shortcuts.push({code:'KeyA',pose:'mixPuff',hold:true});
  p.mix={closedL:.7,closedR:0,puff:1};
  const encoded=JSON.stringify(p);
  assert.deepEqual(decodePreset(encoded),p);
  for(const change of [
    p=>p.profiles.lunaria.motion.eyeSize=111,
    p=>p.profiles.lunaria.motion.headSize=79,
    p=>p.profiles.lunaria.motion.faceWidth='101',
    p=>p.profiles.maltese.shortcuts[2].hold=false,
    p=>p.profiles.lunaria.shortcuts.push({code:'KeyA',pose:'mixLeft',hold:true}),
    p=>p.mix.puff=1.01,p=>p.mix.tongueSignal=.6,p=>p.avatar='lunaria'
  ]){
    const bad=JSON.parse(encoded);
    change(bad);
    assert.throws(()=>decodePreset(JSON.stringify(bad)));
  }
});

test('v1 voice settings preserve both noise reduction choices and accept older files without a flag',async()=>{
  for(const mode of ['local','vcclient','virtual']){
    for(const option of [{},{noiseReduction:true},{noiseReduction:false}]){
      const voice={mode,pitch:3,robot:false,...option};
      const p=decodePreset(JSON.stringify(sample(memory(),voice)));
      assert.equal(p.version,1);
      assert.deepEqual(p.voice,voice);
      assert.deepEqual(await restorePreset(memory(),p,data=>data.voice),voice);
    }
  }
});

test('Default portable motion controls match the actual studio range and toggle defaults',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const motion=sample().profiles.lunaria.motion;
  assert.doesNotMatch(html,/id="eco"|저사양 모드/);
  for(const id of Object.keys(motion).filter(k=>!['wardrobe','accessory','eyeCorrection','wideArms'].includes(k))){
    const field=html.match(new RegExp('<input [^>]*id="'+id+'"[^>]*>'))[0];
    assert.equal(Number(field.match(/value="([0-9.]+)"/)[1]),motion[id],id);
  }
});

test('Image presets reference only an imported picture and its fit, not a URL or inline data',()=>{
  const id='01af'.repeat(16),preset=sample();
  for(const fit of ['cover','contain']){
    preset.scene={id,fit};
    assert.deepEqual(decodePreset(JSON.stringify(preset)).scene,{id,fit});
  }
  for(const scene of [{id,fit:'auto'},{id,fit:'cover',path:'/file.jpg'},{id:'blob:invalid',fit:'cover'},
      {id:id.slice(1),fit:'contain'},{id:[id],fit:'contain'},'custom',null]){
    assert.throws(()=>decodePreset(JSON.stringify({...preset,scene})));
  }
});

test('Unknown versions, oversized data, unsupported controls and unsafe payloads never reach apply',async()=>{
  const target=memory([['lunaria.avatar','lunaria']]);
  assert.throws(()=>decodePreset('not json'));
  assert.throws(()=>decodePreset(' '.repeat(65537)));
  assert.throws(()=>decodePreset(JSON.stringify(sample()).replace('{"format"', '{"__proto__":{},"format"')));
  const motion=p=>p.profiles.maltese.motion;
  for(const invalid of [
    p=>p.format='other',p=>p.version=2,p=>p.name=' ',p=>p.name='a'.repeat(41),
    p=>p.avatar='../outside',p=>p.mount='webcam',p=>p.scene='url',p=>p.pose='laugh',
    p=>p.voice.mode='remote',p=>p.voice.url='https://untrusted',p=>p.voice.monitor=true,
    p=>p.voice.noiseReduction=0,p=>p.voice.noiseReduction='false',p=>p.voice.noiseReduction=null,
    p=>p.voice.noiseReduction={},p=>Object.assign(p.voice,{noiseReduction:true,deviceId:'private'}),
    p=>{delete p.voice.robot;p.voice.noiseReduction=false;},
    p=>p.voice.robot=1,p=>p.voice.pitch=13,p=>p.unknown='x',
    p=>p.profiles.lunaria.url='//',p=>p.profiles.maltese.joints['0wrist']={x:0,y:0},
    p=>p.profiles.maltese.joints['1elbow'].x=-201,
    p=>p.profiles.maltese.joints['1elbow'].z=1,p=>p.profiles.maltese.layout.placeY=1.3,
    p=>p.profiles.maltese.layout.placeX='0.3',p=>p.profiles.lunaria.layout.placeSize=0,
    p=>p.profiles.maltese.shortcuts.push(p.profiles.maltese.shortcuts[0]),
    p=>p.profiles.lunaria.shortcuts[0].pose='javascript:',
    p=>p.profiles.lunaria.shortcuts[0].device='id',p=>p.profiles.maltese.shortcuts[0].code='Escape',
    p=>motion(p).wideArms=1,p=>motion(p).eco=2,p=>motion(p).lipDelay=111,
    p=>motion(p).reach=0,p=>motion(p).front=101,p=>delete motion(p).turn,
    p=>motion(p).persistCamera=true
  ]){
    const data=sample();
    invalid(data);
    assert.throws(()=>decodePreset(JSON.stringify(data)),String(invalid));
    let called=false;
    await assert.rejects(restorePreset(target,data,()=>{called=true;}));
    assert.equal(called,false);
    assert.deepEqual([...target.data],[['lunaria.avatar','lunaria']]);
  }
  assert.equal(Object.prototype.persistCamera,undefined);
});

test('Quota exhaustion and model failures roll back prior slots, including keys absent on the destination',async()=>{
  const initial=[['lunaria.motion','{}'],['lunaria.defaultPose','shy'],['lunaria.avatar','lunaria']];
  const target=memory(initial);
  target.setItem=(key,value)=>{
    if(key==='lunaria.keys.maltese')throw Error('Quota');
    target.data.set(key,value);
  };
  await assert.rejects(restorePreset(target,sample(),()=>assert.fail('must not switch')),/Quota/);
  assert.deepEqual([...target.data],initial);
  const offline=memory(initial);
  await assert.rejects(restorePreset(offline,sample(),async()=>{throw Error('No model');}),/No model/);
  assert.deepEqual([...offline.data],initial);
});

test('Named local save, reload and deletion stay separate from portable loading and respect active recording',async t=>{
  const saved=memory();
  const elements={};
  const $=id=>elements[id]??={value:'',classList:{toggle(){}},replaceChildren(...options){this.value=options[0]?.value??'';},
    add(o){this.value=o.value;},click(){this.onclick?.();}};
  const globals={window:{localStorage:saved,confirm:()=>true},Option:class{constructor(name,value){this.value=value;}}};
  for(const [k,v] of Object.entries(globals)){
    const prev=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(()=>prev?Object.defineProperty(globalThis,k,prev):delete globalThis[k]);
  }
  let loaded=[],recording=false;
  setupPresets($,{capture:()=>{
    const p=sample();
    return {...p,profile:p.profiles.maltese};
  },apply:p=>loaded.push(p.name),blocked:()=>recording?'녹화 중':''});
  assert.equal($('loadPreset').disabled,true);
  for(const name of ['A','B']){
    $('presetName').value=name;$('savePreset').onclick();
  }
  $('presetList').value='A';recording=true;
  await $('loadPreset').onclick();
  assert.equal(loaded.length,0);
  recording=false;
  await $('loadPreset').onclick();
  assert.deepEqual(loaded,['A']);
  $('deletePreset').onclick();
  assert.equal($('presetList').value,'B');
  $('presetFile').files=[{size:65537,text(){assert.fail('oversized');}}];
  await $('presetFile').onchange();assert.deepEqual(loaded,['A']);
  $('presetFile').files=[{size:24,text:async()=>'{"version":8}'}];
  await $('presetFile').onchange();assert.deepEqual(loaded,['A']);
  $('presetFile').files=[{size:3000,text:async()=>JSON.stringify(sample())}];
  await $('presetFile').onchange();assert.deepEqual(loaded,['A','말티즈 방송']);
  assert.equal($('presetList').value,'B');
});

test('Voice auto-alignment survives portable settings without clobbering a manual delay',()=>{
  const data=sample();
  for(const automatic of [false,true]){
    data.profiles.maltese.motion.autoLip=automatic;
    assert.deepEqual(decodePreset(JSON.stringify(data)),data);
  }
  data.profiles.maltese.motion.autoLip='on';
  assert.throws(()=>decodePreset(JSON.stringify(data)));
});
