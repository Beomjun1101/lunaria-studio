import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {connectOutput} from '../studio/output-control.js';
import {interval,PoseStream} from '../studio/clock.js';
import {rest} from '../studio/physics.js';

const next=()=>new Promise(setImmediate);
async function studio(){
  const ui={},requests=[];
  const $=id=>ui[id]??={addEventListener(){},classList:{toggle(){}},close(){}};
  const connect=runInNewContext('('+connectOutput.toString()+')',{
    location:{hostname:'127.0.0.1'},window:{addEventListener(){}},performance,AbortSignal,
    fetch:async(path,{body,signal})=>{
      if(!path.endsWith('/frame'))return Response.json({url:'local'});
      return new Promise((resolve,reject)=>requests.push({
        data:JSON.parse(body),signal,resolve:()=>resolve(new Response(null,{status:204})),reject
      }));
    }
  });
  const output=connect($,()=>{});
  await $('floating').onclick();
  const send=(n,left=0,right=0)=>{
    const goal=Object.freeze({...rest,yaw:n/20,closedL:left,closedR:right});
    output.send(goal,n/32,{avatar:1},[],n*interval);
  };
  return {requests,send,output};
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
