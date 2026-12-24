import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {drawBackground} from '../studio/backgrounds.js';
import {validScene} from '../studio/presets.js';

test('Saved photos and video respect centered cover and contain for either orientation',()=>{
  for(const [iw,ih,fit,expected] of [
    [100,200,'cover',[0,-150,200,400]],
    [100,200,'contain',[75,0,50,100]],
    [400,100,'cover',[-100,0,400,100]],
    [400,100,'contain',[0,25,200,50]],
    [400,200,'cover',[0,0,200,100]],
    [400,200,'contain',[0,0,200,100]]
  ]){
    const image={naturalWidth:iw,naturalHeight:ih},calls=[];
    const ctx={
      fillRect(...bounds){calls.push([this.fillStyle,...bounds]);},
      drawImage(...args){calls.push(args);}
    };
    drawBackground(ctx,image,200,100,fit);
    assert.deepEqual(calls,[['#10142b',0,0,200,100],[image,...expected]]);
  }
});

const source=readFileSync(new URL('../studio/backgrounds.js',import.meta.url),'utf8')
  .replace(/^import .*;$/gm,'').replaceAll('export ','');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const a='a'.repeat(64),b='b'.repeat(64);
const photo=id=>({id,fit:'cover'});
const row=id=>({id,image:id,thumb:'thumb-'+id});

// Hold image decoding and database commits separately. No real browser
// storage, files, image decoding or timers are needed for the UI tests.
function studio({saved,rows=[],library={},decode=async()=>{},prepare=async x=>x}={}){
  const ui={},revoked=[];
  const node=()=>({
    children:[],dataset:{},classList:{toggle(){}},
    setAttribute(k,v){this[k]=v;},replaceChildren(...items){this.children=items;},
    append(child){this.children.push(child);},
    prepend(child){this.children=[child,...this.children.filter(item=>item!==child)];},
    remove(){const list=ui.backgroundList;list.children=list.children.filter(item=>item!==this);}
  });
  const $=id=>ui[id]??=node();
  $('scenes').children=[{dataset:{scene:'night'},setAttribute(){}}];
  $('backgroundFit').children=[{dataset:{fit:'contain'},setAttribute(){}}];
  const api=runInNewContext(source+';setupBackgrounds($)',{
    $,validScene,window:{confirm:()=>true},
    document:{body:{classList:{contains:()=>false}},createElement:node},
    URL:{createObjectURL:value=>value,revokeObjectURL:value=>revoked.push(value)},
    Image:class{decode(){return decode(this.src);}},
    localStorage:{getItem:()=>JSON.stringify(saved),setItem:(_,v)=>saved=JSON.parse(v),removeItem:()=>saved=null},
    backgroundStore:()=>({list:async()=>rows.map(row),get:async id=>id,put:async()=>{},...library}),
    prepareBackground:prepare
  });
  const upload=(...ids)=>{
    ui.backgroundFile.files=ids.map(row);
    return ui.backgroundFile.onchange();
  };
  return {ui,api,upload,revoked,saved:()=>saved,tiles:()=>ui.backgroundList.children};
}

test('A preset supersedes a pending startup decode and an older restore cannot replace it',async()=>{
  const slow=Promise.withResolvers();
  const {api,ui,revoked,saved}=studio({saved:photo(a),rows:[a,b],decode:id=>id===a?slow.promise:Promise.resolve()});
  await flush();
  const first=api.restore(photo(a));
  await flush();
  const second=api.restore(photo(b));
  await flush();
  assert.equal(api.selection().id,b);
  assert.equal(ui.backgroundLayer.children[0].src,b);
  slow.resolve();
  assert.deepEqual(await Promise.all([first,second]),['','']);
  assert.deepEqual(saved(),photo(b));
  assert.deepEqual(revoked,[a,a]);
});

test('A newer fit and scene choice survive delayed decode and import completion',async()=>{
  const slow=Promise.withResolvers(),write=Promise.withResolvers();
  const {api,ui,upload,saved}=studio({rows:[a,b],decode:id=>id===b?slow.promise:Promise.resolve(),
    library:{put:()=>write.promise}});
  await api.restore(photo(a));
  const selected=api.restore(photo(b));
  await flush();
  ui.backgroundFit.children[0].onclick();
  slow.resolve();
  await selected;
  assert.deepEqual(saved(),{id:b,fit:'contain'});
  const adding=upload(a,b);
  await flush();
  ui.scenes.children[0].onclick();
  write.resolve();
  await adding;
  assert.equal(saved(),'night');
  assert.equal(ui.backgroundStatus.textContent,'');
  assert.equal(ui.addBackground.disabled,false);
});

test('Storage quota fallback distinguishes a committed duplicate from a tab-only photo',async()=>{
  const deleted=[];
  const {api,ui,upload,tiles,saved}=studio({rows:[a],library:{
    put:async()=>{throw new DOMException('Full','QuotaExceededError');},
    remove:async id=>deleted.push(id)
  }});
  await flush();
  await upload(a);
  assert.deepEqual(saved(),photo(a));
  await ui.removeBackground.onclick();
  assert.deepEqual(deleted,[a]);
  await upload(b);
  assert.equal(api.selection().id,b);
  assert.equal(saved(),null);
  assert.match(await api.restore(photo(b)),/현재 탭/);
  await ui.removeBackground.onclick();
  assert.deepEqual(deleted,[a]);
  assert.equal(tiles().length,0);
  assert.equal(saved(),'sky');
});

test('A successful retry in the same batch persists the active photo and clears the quota warning',async()=>{
  let writes=0;
  const {ui,upload,tiles,saved}=studio({library:{
    put:async()=>{if(++writes===1)throw new DOMException('Full','QuotaExceededError');}
  }});
  await flush();
  await upload(a,a);
  assert.equal(tiles().length,1);
  assert.deepEqual(saved(),photo(a));
  assert.doesNotMatch(ui.backgroundStatus.textContent,/현재 탭/);
});

test('A delayed unavailable photo store still permits the saved built-in background',async()=>{
  const list=Promise.withResolvers();
  const {ui,api}=studio({saved:'night',library:{list:()=>list.promise}});
  assert.equal(ui.addBackground.disabled,true);
  list.reject(new Error('unavailable'));
  await flush();
  assert.equal(ui.addBackground.disabled,false);
  assert.equal(api.selection(),'night');
  assert.match(ui.backgroundStatus.textContent,/저장 공간/);
});

test('A pending deletion cannot reopen its tile or overwrite the latest missing-photo warning',async()=>{
  const deletion=Promise.withResolvers();
  const {api,ui,tiles}=studio({rows:[a],library:{remove:()=>deletion.promise,get:async id=>id===a?a:null}});
  await api.restore(photo(a));
  const removing=ui.removeBackground.onclick();
  const old=tiles()[0].onclick();
  const warning=await api.restore(photo(b));
  assert.match(warning,/기본 배경/);
  deletion.resolve();
  await Promise.all([old,removing]);
  assert.equal(api.selection(),'sky');
  assert.equal(ui.backgroundStatus.textContent,warning);
  assert.equal(tiles().length,0);
});
