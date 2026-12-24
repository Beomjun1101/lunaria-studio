import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {connectOutput} from '../studio/output-control.js';
import {interval,PoseStream} from '../studio/clock.js';
import {rest} from '../studio/physics.js';

const next=()=>new Promise(setImmediate);
async function studio(){
  const ui={},requests=[],notes=[];
  let now=0;
  const $=id=>ui[id]??={addEventListener(){},classList:{toggle(){}},close(){}};
  const connect=runInNewContext('('+connectOutput.toString()+')',{
    location:{hostname:'127.0.0.1'},window:{addEventListener(){}},performance:{now:()=>now},AbortSignal,
    fetch:async(path,{body,signal})=>{
      if(!path.endsWith('/frame'))return Response.json({url:'local'});
      return new Promise((resolve,reject)=>requests.push({
        data:JSON.parse(body),signal,resolve:(status=204)=>resolve(new Response(null,{status})),reject
      }));
    }
  });
  const output=connect($,msg=>notes.push(msg));
  await $('floating').onclick();
  const send=(n,left=0,right=0)=>{
    const goal=Object.freeze({...rest,yaw:n/20,closedL:left,closedR:right});
    output.send(goal,n/32,{avatar:1},[],n*interval);
  };
  return {requests,send,output,notes,tick:dt=>{now+=dt;}};
}

test('A busy OBS sender retains one recent wink and uses only the newest position',async()=>{
  const {requests,send,output}=await studio();
  send(0);send(1,1);send(2,.35);send(3,0,.5);
  assert.equal(requests.length,1);
  requests[0].resolve();await next();
  const stream=new PoseStream();
  for(const {data} of requests)stream.push(data,data.stamp);
  const shown=stream.sample(5*interval);
  assert.equal(shown.goal.closedL,1);
  assert.equal(shown.goal.closedR,.5);
  assert.equal(shown.goal.yaw,3/20);
  send(4);
  requests[1].resolve();await next();
  assert.equal(requests[2].data.goal.closedL,0);
  output.stop();
});

test('A held closure, stale blink and stopped session cannot replay a closed eye',async()=>{
  const {requests,send,output}=await studio();
  send(0,1,1);send(1,1,1);send(2);
  requests[0].resolve();await next();
  assert.equal(requests[1].data.goal.closedL,0);
  send(3,1,1);send(8);
  requests[1].resolve();await next();
  assert.equal(requests[2].data.goal.closedR,0);
  send(9,1,0);output.stop();
  requests[2].resolve();await next();
  assert.equal(requests.length,3);
});

test('A timed out POST releases the queue for the freshest frame',async()=>{
  const {requests,send,output}=await studio();
  send(0);send(1);send(2);
  assert.ok(requests[0].signal instanceof AbortSignal);
  requests[0].reject(new DOMException('expired','TimeoutError'));await next();
  assert.equal(requests[1].data.stamp,2*interval);
  assert.ok(output.active);
  output.stop();
});

test('Repeated POST failures keep only the newest pose and resume within the same lease',async()=>{
  const {requests,send,output,notes,tick}=await studio();
  for(let n=0;n<9;n++){
    tick(850);send(n*30);
    assert.equal(requests.length,n+1);
    requests[n].resolve(n%2?503:429);await next();
    assert.equal(output.active,true);
    if(n>=1){send(n*30+1,1,1);assert.equal(requests.length,n+1);}
  }
  tick(850);send(300);
  assert.equal(requests[9].data.stamp,300*interval);
  assert.equal(requests[9].data.goal.closedL,0);
  requests[9].resolve();await next();
  assert.equal(notes.filter(s=>s.includes('다시 연결')).length,2);
  send(301);assert.equal(requests.length,11);
  requests[10].resolve(401);await next();
  assert.equal(output.active,false);
  tick(1500);send(302);
  assert.equal(requests.length,11);
});

test('Retries expire with the original session, and explicit stop cancels pending recovery',async()=>{
  for(const manual of [false,true]){
    const {requests,send,output,tick}=await studio();
    send(0);requests[0].reject();await next();
    tick(50);send(1);requests[1].reject();await next();
    if(manual)output.stop();
    tick(10500);send(320);
    if(!manual){requests[2].reject();await next();}
    assert.equal(output.active,false);
    tick(1000);send(352);
    assert.equal(requests.length,manual?2:3);
  }
});
