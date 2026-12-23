import test from 'node:test';
import assert from 'node:assert/strict';
import {backgroundStore} from '../studio/background-store.js';

const id='a'.repeat(64),other='b'.repeat(64);
const image=new Blob(['full'],{type:'image/jpeg'});
const thumb=new Blob(['small'],{type:'image/webp'});

// Node has no IndexedDB. Drive request and commit events separately so
// failures after a successful write request can be tested deterministically.
function fixture(t){
  const previous=Object.getOwnPropertyDescriptor(globalThis,'indexedDB');
  const opens=[];
  const indexedDB={open(){
    const request={};
    opens.push(request);
    return request;
  }};
  Object.defineProperty(globalThis,'indexedDB',{value:indexedDB,configurable:true});
  t.after(()=>{
    if(previous)Object.defineProperty(globalThis,'indexedDB',previous);
    else delete globalThis.indexedDB;
  });
  function connect(result,deleteError){
    const request=opens.shift(),lookup={},calls=[];
    const tx={
      abort(){this.aborted=true;},
      objectStore(name){
        assert.ok(this.names.includes(name));
        return {
          get(key){calls.push([name,'get',key]);return {result};},
          getAll(){calls.push([name,'getAll']);return {result};},
          put(blob,key){calls.push([name,'put',blob,key]);},
          delete(key){
            if(name==='thumbnails'&&deleteError)throw deleteError;
            calls.push([name,'delete',key]);
          },
          index(field){return {getKey(key){calls.push([name,field,key]);return lookup;}};},
          add(row){calls.push([name,'add',row]);}
        };
      }
    };
    const db=request.result={
      close(){this.closed=true;},
      transaction(names,mode){return Object.assign(tx,{names,mode});}
    };
    request.onsuccess();
    return {db,tx,lookup,calls};
  }
  return {opens,connect,store:backgroundStore()};
}

test('Listing reads only thumbnails, newest first, and missing full images return null',async t=>{
  const {connect,store}=fixture(t);
  const list=store.list();
  const read=connect([{id,thumb},{id:other,thumb}]);
  assert.deepEqual(read.tx.names,['thumbnails']);
  assert.equal(read.tx.mode,'readonly');
  read.tx.oncomplete();
  assert.deepEqual(await list,[{id:other,thumb},{id,thumb}]);
  assert.ok(read.db.closed);
  for(const value of [undefined,image]){
    const get=store.get(id);
    const one=connect(value);
    assert.deepEqual(one.tx.names,['images']);
    assert.deepEqual(one.calls,[['images','get',id]]);
    one.tx.oncomplete();
    assert.equal(await get,value??null);
    assert.ok(one.db.closed);
  }
});

test('Replacing and removing a background change both stores in a single committed transaction',async t=>{
  const {connect,store}=fixture(t);
  for(const remove of [false,true]){
    const write=remove?store.remove(id):store.put({id,image,thumb});
    const {tx,db,lookup,calls}=connect();
    assert.equal(tx.mode,'readwrite');
    assert.deepEqual(tx.names,['images','thumbnails']);
    lookup.result=7;
    lookup.onsuccess();
    assert.deepEqual(calls,[
      remove?['images','delete',id]:['images','put',image,id],
      ['thumbnails','id',id],['thumbnails','delete',7],
      ...(remove?[]:[['thumbnails','add',{id,thumb}]])
    ]);
    assert.ok(!db.closed);
    tx.oncomplete();
    assert.equal(await write,undefined);
    assert.ok(db.closed);
  }
});

test('Late quota failure and a synchronous second-store error reject the write',async t=>{
  const {connect,store}=fixture(t);
  const put=store.put({id,image,thumb});
  const {tx,lookup,db}=connect();
  lookup.onsuccess();
  tx.error=new DOMException('Disk full','QuotaExceededError');
  tx.onabort();
  await assert.rejects(put,{name:'QuotaExceededError'});
  assert.ok(db.closed);
  const remove=store.remove(id);
  const next=connect(undefined,new Error('Failed deletion'));
  next.lookup.result=1;
  next.lookup.onsuccess();
  await assert.rejects(remove,/Failed deletion/);
  assert.ok(next.tx.aborted&&next.db.closed);
});

test('Invalid IDs or unsupported image types never open local storage',async t=>{
  const {opens,store}=fixture(t);
  for(const bad of ['ABC',id.toUpperCase(),id+'f',id.slice(1),[id]]){
    await assert.rejects(store.get(bad),TypeError);
    await assert.rejects(store.remove(bad),TypeError);
    await assert.rejects(store.put({id:bad,image,thumb}),TypeError);
  }
  for(const bad of [null,{},new Blob([],{type:'image/png'}),new Blob(['x'],{type:'image/svg+xml'})]){
    await assert.rejects(store.put({id,image:bad,thumb}),TypeError);
    await assert.rejects(store.put({id,image,thumb:bad}),TypeError);
  }
  assert.equal(opens.length,0);
});

test('Blocked and stalled opens are bounded and late success cannot perform a write',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {opens,connect,store}=fixture(t);
  const blocked=store.put({id,image,thumb});
  opens[0].onblocked();
  await assert.rejects(blocked,/blocked/);
  const late=connect();
  assert.ok(late.db.closed);
  assert.deepEqual(late.calls,[]);
  const stalled=store.list();
  t.mock.timers.tick(10000);
  await assert.rejects(stalled,/timed out/);
  assert.ok(connect().db.closed);
  const pending=store.remove(id);
  const {tx,db}=connect();
  t.mock.timers.tick(10000);
  await assert.rejects(pending,/timed out/);
  assert.ok(tx.aborted&&db.closed);
});
