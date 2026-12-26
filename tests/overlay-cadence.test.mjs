import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {PassThrough} from 'node:stream';
import {createBridge} from '../desktop/bridge.mjs';
import {gameOverlay,studioOrigin} from '../studio/game-overlay.js';

async function bridgeSession(t,options={}){
  const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),kill(){this.killed=true;}});
  const bridge=createBridge({port:0,command:[process.execPath,[]],spawn(){
    process.nextTick(()=>child.emit('spawn'));
    return child;
  },...options});
  bridge.listen();
  await once(bridge.server,'listening');
  t.after(()=>{bridge.end();bridge.server.close();bridge.server.closeAllConnections();});
  const base='http://127.0.0.1:'+bridge.server.address().port+'/overlay/';
  const post=(path,token,headers={},body)=>fetch(base+path,{
    method:'POST',headers:{origin:studioOrigin,'X-Lunaria-Overlay':token,...headers},body
  });
  const {ticks,token}=await (await post('open','start')).json();
  assert.equal(ticks,1);
  return {post,token,child};
}

test('Only the active studio writer can receive pulses and a second stream replaces the first',{timeout:10000},async t=>{
  const {post,token}=await bridgeSession(t);
  assert.equal((await post('ticks','check')).status,410);
  assert.equal((await post('ticks',token,{origin:'https://example.com'})).status,403);
  assert.equal((await post('ticks',token,{cookie:'foo=bar'})).status,403);
  assert.equal((await post('ticks',token,{},'unexpected')).status,400);
  const first=await post('ticks',token);
  assert.equal(first.headers.get('access-control-allow-origin'),studioOrigin);
  assert.match(first.headers.get('cache-control'),/no-store/);
  const next=await post('ticks',token);
  assert.match(await first.text(),/^\n+$/);
  assert.equal(next.status,200);
  const reader=next.body.getReader();
  for(let i=0;i<3;i++){
    const {done,value}=await reader.read();
    assert.equal(done,false);
    assert.match(Buffer.from(value).toString(),/^\n+$/);
  }
  await post('stop',token);
  while(!(await reader.read()).done){}
  assert.equal((await post('ticks',token)).status,410);
});

test('A pulse connection cannot extend the startup grace period or the last accepted frame',{timeout:10000},async t=>{
  for(const sent of [false,true]){
    const {post,token,child}=await bridgeSession(t,{startupMs:sent?5000:600,idleMs:600});
    const ticks=await post('ticks',token);
    if(sent){
      const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=','base64');
      assert.equal((await post('frame',token,{'content-type':'image/png'},png)).status,204);
    }
    const pulses=await ticks.text();
    assert.match(pulses,/^\n+$/);
    assert.ok(child.killed);
  }
});

const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('Mac relay carries just the portrait and its placement, with one native wakeup pending',async()=>{
  const calls=[],ticks=[];
  const token='c'.repeat(64);
  const port={async postMessage(m){
    if(m.action==='tick')return new Promise(resolve=>ticks.push(resolve));
    calls.push(m);
    if(m.action==='open')return {status:200,body:JSON.stringify({token,layout:1,ticks:1,confirmPaint:true})};
    return {status:204,painted:true,obs:'31,18'};
  }};
  const host={location:{origin:studioOrigin},performance:{now:()=>500},webkit:{messageHandlers:{lunariaOBS:port}},
    document:{hidden:true,createElement:()=>({toBlob(cb){cb(new Blob(['portrait'],{type:'image/png'}));}})},
    fetch(){assert.fail('no network fallback from native');}};
  let pulses=0;
  const viewer=gameOverlay(host,()=>assert.fail('disconnected'));
  assert.ok(await viewer.start());
  viewer.syncTicks(()=>pulses++,true);
  viewer.syncTicks(()=>pulses++,true);
  assert.equal(ticks.length,1);
  ticks.shift()();
  const layout={x:.7,y:.6,w:.3,h:.4,aspect:1.6};
  viewer.present(layout);
  await turn();
  assert.equal(pulses,1);
  assert.equal(ticks.length,1);
  assert.equal(viewer.waiting,false);
  assert.deepEqual(viewer.obsStatus(),{fps:31,age:18});
  viewer.close();
  ticks.shift()();
  await turn();
  assert.equal(pulses,1);
  assert.deepEqual(calls,[{action:'open',token:'start'},
    {action:'frame',token,layout:JSON.stringify(layout),png:Buffer.from('portrait').toString('base64')},
    {action:'stop',token}]);
  host.location.origin='https://example.org';
  assert.equal(await gameOverlay(host,()=>{}).start(),false);
  assert.equal(calls.length,3);
});

async function studio(ticks){
  const streams=[];
  const host={document:{hidden:false,createElement:()=>({toBlob(){}})},location:{origin:studioOrigin},
    async fetch(url,options){
      if(url.endsWith('/open'))return Response.json({token:'c'.repeat(64),ticks,layout:1});
      if(url.endsWith('/stop'))return new Response(null,{status:204});
      const body=new ReadableStream({start(controller){streams.push({controller,url,options});}});
      return new Response(body);
    }};
  const viewer=gameOverlay(host,()=>assert.fail('disconnected'));
  await viewer.start();
  return {viewer,document:host.document,streams};
}

test('Hidden studio coalesces pulses and ignores all reads after cancellation, replacement or close',async()=>{
  const {viewer,document,streams}=await studio(1);
  const draws=[];
  viewer.syncTicks(()=>draws.push(0));
  assert.equal(streams.length,0);
  document.hidden=true;
  viewer.syncTicks(()=>draws.push(1));
  viewer.syncTicks(()=>draws.push(2));
  assert.equal(streams.length,1);
  const {controller,url,options}=streams[0];
  assert.equal(url,'http://127.0.0.1:18765/overlay/ticks');
  assert.equal(options.headers['X-Lunaria-Overlay'],'c'.repeat(64));
  assert.equal(options.method,'POST');
  assert.equal(options.keepalive,false);
  assert.equal(options.redirect,'error');
  assert.equal(options.credentials,'omit');
  assert.equal(options.body,undefined);
  controller.enqueue(Uint8Array.of(10,10,10));
  await turn();
  assert.deepEqual(draws,[2]);
  document.hidden=false;
  viewer.syncTicks(null);
  assert.ok(options.signal.aborted);
  document.hidden=true;
  viewer.syncTicks(()=>draws.push(3));
  controller.enqueue(Uint8Array.of(10));
  streams[1].controller.enqueue(Uint8Array.of(10));
  await turn();
  assert.deepEqual(draws,[2,3]);
  viewer.close();
  assert.ok(streams[1].options.signal.aborted);
  streams[1].controller.enqueue(Uint8Array.of(10));
  await turn();
  assert.deepEqual(draws,[2,3]);
});

test('Legacy desktop helpers and local mirrors stay on the existing timer',async()=>{
  const {viewer,document,streams}=await studio(undefined);
  document.hidden=true;
  viewer.syncTicks(()=>assert.fail('legacy'));
  viewer.close();
  viewer.syncLocal(true);
  viewer.syncTicks(()=>assert.fail('local'));
  assert.equal(streams.length,0);
  viewer.close();
});
