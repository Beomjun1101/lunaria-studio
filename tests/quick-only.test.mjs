import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {connectOutput} from '../studio/output-control.js';

function setup(hostname){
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
      if(path==='/broadcast/capabilities')return Response.json({desktop:true});
      return Response.json({url:'local',mirror:true});
    }
  });
  const output=connect($,()=>{});
  return {$,classes,calls,output};
}

for(const host of ['example.org','127.0.0.1']){
  test(host+' avatar-only view stays in the same tab and both exits restore the scene and controls',async()=>{
    const {$,classes,calls,output}=setup(host);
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

  test(host+' broadcast chroma key is distinct from the night preview and opens no windows',()=>{
    const {$,classes,calls,output}=setup(host);
    $('only').onclick();
    assert.ok(classes.has('only'));
    assert.equal($('stage').dataset.scene,'green');
    assert.equal(output.active,false);
    $('window').keydown({key:'Escape'});
    assert.equal(classes.has('only'),false);
    assert.equal($('stage').dataset.scene,'twilight');
    assert.deepEqual(calls,[]);
  });
}
