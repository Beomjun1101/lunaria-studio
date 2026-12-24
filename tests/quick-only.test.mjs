import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {connectOutput} from '../studio/output-control.js';

function setup(hostname,capabilities){
  const nodes={},calls=[],classes=new Set();
  const $=id=>nodes[id]??={
    dataset:{},classList:{toggle(){}},close(){},
    addEventListener(type,fn){this[type]=fn;}
  };
  const classList={
    add:name=>classes.add(name),remove:name=>classes.delete(name),
    contains:name=>classes.has(name),
    toggle:(name,on)=>on?classes.add(name):classes.delete(name)
  };
  $('stage').dataset.scene='twilight';
  const connect=runInNewContext('('+connectOutput.toString()+')',{
    location:{hostname},window:$('window'),document:{body:{classList}},performance,
    fetch:async(path,{method,body})=>{
      calls.push([path,method,JSON.parse(body)]);
      if(path==='/broadcast/capabilities')return capabilities();
      return Response.json({url:'local',mirror:true});
    }
  });
  const output=connect($,()=>{});
  return {$,classes,calls,output};
}

test('Web avatar-only view stays local and both exits restore the scene and controls',async()=>{
  const {$,classes,calls,output}=setup('example.org');
  for(const clean of [false,true]){
    if(clean)classes.add('clean');
    await $('quickOnly').onclick();
    assert.ok(classes.has('only'));
    assert.equal($('stage').dataset.scene,'night');
    $('window').keydown({key:'x'});
    assert.ok(classes.has('only'));
    if(clean)classes.delete('clean');
    else classes.add('clean');
    await $('quickOnly').onclick();
    if(clean)$('stage').dblclick();
    else $('window').keydown({key:'Escape'});
    assert.equal(classes.has('only'),false);
    assert.equal(classes.has('clean'),clean);
    assert.equal($('stage').dataset.scene,'twilight');
  }
  assert.deepEqual(calls,[]);
  assert.equal(output.active,false);
});

test('Local avatar-only view falls back when desktop support is missing or unreachable',async()=>{
  for(const capabilities of [
    ()=>Response.json({desktop:false}),
    ()=>new Response(null,{status:503}),
    ()=>{throw Error('offline');}
  ]){
    const {$,classes,calls,output}=setup('127.0.0.1',capabilities);
    await $('quickOnly').onclick();
    assert.deepEqual(calls,[['/broadcast/capabilities','POST',{}]]);
    assert.equal(output.active,false);
    assert.equal($('quickOnly').disabled,false);
    assert.ok(classes.has('only'));
    assert.equal($('stage').dataset.scene,'night');
  }
});

test('Quick desktop launch starts one transparent output and leaves the studio intact',async()=>{
  const {$,classes,calls,output}=setup('127.0.0.1',()=>Response.json({desktop:true}));
  const launch=$('quickOnly').onclick();
  assert.equal($('quickOnly').disabled,true);
  await Promise.all([launch,$('quickOnly').onclick()]);
  assert.deepEqual(calls,[
    ['/broadcast/capabilities','POST',{}],
    ['/broadcast/start','POST',{desktop:true,mirror:true}]
  ]);
  assert.equal(output.active,true);
  assert.equal($('quickOnly').disabled,false);
  assert.equal(classes.has('only'),false);
  assert.equal($('stage').dataset.scene,'twilight');
});
