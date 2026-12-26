import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createHash,randomBytes} from 'node:crypto';
import {createPortrait} from '../desktop/portrait.mjs';
import {outputService} from '../output.mjs';
import {validFrame} from '../studio/clock.js';
import {avatars} from '../studio/avatars.js';

const origin='http://127.0.0.1:8765';
const owner='lunaria='+'a'.repeat(64),other='lunaria='+'b'.repeat(64);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgVEg5AAAB8QFGsSdYAgAAAABJRU5ErkJggg==','base64');
const layout={x:.1,y:.25,w:.2,h:.55,aspect:16/9};
const pose={goal:{},time:1,hands:[],settings:{}};

// Isolate the process, clock and model storage. Exercise the same service
// and stream reader in both the bundled and the remote-model distribution.
async function fixture({preview=false}={}){
  const windows=[];
  let tick,now=0;
  const service=runInNewContext('('+outputService.toString().replaceAll('import.meta.url',"'file:///mock/output.mjs'")+')',{
    URL,Response,createHash,randomBytes,createPortrait,validFrame,avatars,process:{platform:'test'},
    Date:{now:()=>now},setInterval(fn){tick=fn;return {unref(){}};},
    Buffer,files:new Set(['overlay.html']),types:{html:'text/html'},mocPaths:[],
    async readFile(path){
      if(!preview||path.pathname!=='/mock/overlay.html')assert.fail('receiver requested a model');
      return Buffer.from('<canvas id="scene"></canvas>');
    },
    desktopAvailable:()=>true,desktopCommand:()=>['mock',[]],
    spawn(){
      const child=new EventEmitter();
      child.stdin=new PassThrough();
      child.kill=()=>{child.killed=true;queueMicrotask(()=>child.emit('exit'));};
      windows.push(child);
      queueMicrotask(()=>child.emit('spawn'));
      return child;
    }
  })(origin);
  function post(action,body={},extra={},status=204){
    const headers={cookie:owner,origin,'content-type':'application/json',...extra};
    const request=new Request(origin+'/broadcast/'+action,{method:'POST',headers});
    return service.control(request,{status},body,null,headers.cookie);
  }
  const send=(extra={},status=204,chunks=[png])=>post('portrait',chunks,{
    'content-type':'image/png','x-lunaria-layout':JSON.stringify(layout),...extra
  },status);
  async function get(url,headers={}){
    const res=Object.assign(new EventEmitter(),{
      headers:{},setHeader(k,v){this.headers[k]=v;},
      writeHead(status,values){this.status=status;Object.assign(this.headers,values);return this;},
      write(data){this.data=data;},end(data){this.data=data;}
    });
    await service.output({method:'GET',url:new URL(url).pathname,headers},res);
    return res;
  }
  const desktop={desktop:true,mirror:true,avatar:'maltese'};
  const {url,mirror}=await (await post('start',desktop)).json();
  assert.equal(mirror,true);
  const child=windows[0],viewer=child.stdin.read().toString().trim();
  assert.match(viewer,/^http:\/\/127\.0\.0\.1:8765\/output\/[a-f0-9]{64}\/$/);
  assert.notEqual(viewer,url);
  return {service,windows,child,viewer,url,get,post,send,desktop,
    advance(ms){now+=ms;tick();},expire(){now+=13000;tick();}};
}

test('Returning receivers wait for a fresh expression or PNG after a source stall',async t=>{
  t.mock.timers.enable({apis:['Date']});
  const {viewer,url,get,post,send,advance}=await fixture();
  await post('frame',{...pose,goal:{closedL:1}});
  assert.match((await get(url+'frames')).data,/closedL/);
  await send();
  advance(3000);t.mock.timers.tick(3000);
  const obs=await get(url+'frames'),desktop=await get(viewer+'frame');
  assert.doesNotMatch(obs.data,/closedL/);
  assert.equal(desktop.status,undefined);
  await post('frame',{...pose,goal:{closedL:0}});
  await send();
  assert.match(obs.data,/"closedL":0/);
  assert.equal(desktop.status,200);
  await post('stop');
});

test('A signed-in studio can mirror its own exact transparent image and geometry independently of OBS',async()=>{
  const {windows,child,viewer,url,get,post,send,desktop}=await fixture();
  assert.equal((await (await post('start',desktop)).json()).url,url);
  assert.equal(windows.length,1);
  const html=await get(viewer);
  assert.equal(html.status,200);
  assert.match(html.headers['Permissions-Policy'],/camera=\(\), microphone=\(\)/);
  assert.equal(html.data.includes(url),false);
  for(const path of ['frames','overlay.html','studio/app.js','parts/lunaria.moc3'])
    assert.equal((await get(viewer+path)).status,404);
  for(const headers of [{origin:'https://other.example'},{cookie:owner},{authorization:'x'}])
    assert.equal((await get(viewer,headers)).status,404);
  const obs=await get(url+'frames');
  assert.equal(obs.status,200);
  const reader=await get(viewer+'frame');
  assert.equal((await post('frame',pose)).headers.get('X-Overlay-Ready'),'0');
  assert.equal((await send({},204,[png.subarray(0,38),png.subarray(38)])).status,204);
  assert.equal(child.stdin.read().toString(),JSON.stringify(layout)+'\n');
  assert.equal(reader.headers['Content-Type'],'image/png');
  assert.deepEqual(reader.data,png);
  assert.equal((await send()).status,204);
  assert.equal(child.stdin.read(),null);
  const result=await post('frame',pose);
  assert.equal(result.headers.get('X-Overlay-Ready'),'1');
  assert.equal(result.headers.get('X-Desktop-Active'),'1');
  assert.match(obs.data,/^data: /);
  await post('stop');
  assert.equal(child.killed,true);
  assert.match(obs.data,/^event: end/);
  assert.equal((await get(viewer)).status,404);
});

test('Only an authenticated same-origin owner can send PNGs or update the layout',async()=>{
  const {child,send,post}=await fixture();
  assert.equal((await send({},401)).status,401);
  assert.equal((await send({cookie:other})).status,410);
  assert.equal((await send({origin:'https://other.example'})).status,403);
  assert.equal((await send({'content-type':'application/json'})).status,415);
  assert.equal((await send({'x-lunaria-layout':'{}'})).status,400);
  assert.equal((await send({'content-length':'5242881'})).status,413);
  assert.equal((await send({},204,[Buffer.from('not a png')])).status,400);
  assert.equal(child.stdin.read(),null);
  await post('stop');
});

test('Logout, expiry and a manual close revoke buffered frames and terminate pending reads',async()=>{
  for(const reason of ['logout','expiry','exit','close-desktop']){
    const {service,child,viewer,get,send,expire,post}=await fixture();
    const pending=await get(viewer+'frame');
    service.logout(other);
    assert.equal(pending.status,undefined);
    if(reason==='logout')service.logout(owner);
    else if(reason==='expiry')expire();
    else if(reason==='exit')child.emit('exit');
    else await post('close-desktop');
    assert.equal(pending.status,410);
    if(reason!=='exit')assert.equal(child.killed,true);
    assert.equal((await get(viewer)).status,404);
    assert.equal((await send()).status,410);
  }
});

test('OBS starts with the current studio avatar after a mirror-only switch, then keeps that model',async()=>{
  const {url,get,post,send,windows}=await fixture({preview:true});
  assert.equal((await send()).status,204);
  const obs=avatar=>post('start',{desktop:false,avatar}).then(reply=>reply.json());
  assert.equal((await obs('lunaria')).url,url);
  const original='<canvas data-avatar="lunaria" data-avatar-index="0" id="scene"></canvas>';
  assert.equal((await get(url)).data.toString(),original);
  assert.equal((await obs('maltese')).url,url);
  assert.equal((await obs('pingttuk')).url,url);
  assert.equal((await get(url)).data.toString(),original);
  assert.equal(windows.length,1);
  assert.equal((await send()).status,204);
  await post('stop');
});
