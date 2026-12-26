import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {PassThrough} from 'node:stream';
import {request} from 'node:http';
import {crc32,deflateSync} from 'node:zlib';
import {createBridge} from '../desktop/bridge.mjs';
import {createObsPreview} from '../desktop/obs-preview.mjs';

const site='https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site';
const chunk=(type,data)=>{
  const bytes=Buffer.alloc(data.length+12);
  bytes.writeUInt32BE(data.length);
  bytes.write(type,4);
  data.copy(bytes,8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),bytes.length-4);
  return bytes;
};
const png=(red=0,width=1,height=1)=>{
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);
  header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.from([0,red,32,100,192]))),chunk('IEND',Buffer.alloc(0))]);
};

async function fixture(t,options={}){
  const children=[];
  const bridge=createBridge({port:0,command:[process.execPath,[]],
    spawn(file){
      const child=new EventEmitter();
      child.stdin=new PassThrough();
      if(file==='mockkeys'){
        child.stdout=new PassThrough();
        process.nextTick(()=>child.stdout.write('ready Z\n'));
      }
      child.kill=()=>{child.killed=true;child.emit('exit');};
      children.push(child);
      process.nextTick(()=>child.emit('spawn'));
      return child;
    },...options});
  bridge.listen();
  await once(bridge.server,'listening');
  t.after(()=>{
    bridge.end();
    bridge.server.close();
    bridge.server.closeAllConnections();
  });
  const address=bridge.server.address();
  assert.equal(address.address,'127.0.0.1');
  const base='http://127.0.0.1:'+address.port;
  const post=(action,token='start',body,headers={})=>fetch(base+'/overlay/'+action,{
    method:'POST',headers:{origin:site,'X-Lunaria-Overlay':token,'Content-Type':'image/png',...headers},body});
  async function open(){
    const res=await post('open');
    assert.equal(res.status,200);
    const {token,layout,resumeMs}=await res.json();
    assert.equal(layout,1);
    const child=children.at(-1);
    const url=child.stdin.read().toString().trim();
    assert.match(token,/^[0-9a-f]{64}$/);
    assert.match(url.slice(base.length),/^\/output\/[0-9a-f]{64}\/$/);
    assert.ok(url.startsWith(base)&&!url.includes(token));
    return {token,url,child,resumeMs};
  }
  return {base,post,open,children};
}

test('OBS can read a separate validated portrait without claiming desktop frames, sound or the writer key',async t=>{
  const preview=createObsPreview();
  const {base,open,post}=await fixture(t,{preview});
  const source=base+preview.path;
  const page=await fetch(source);
  assert.match(page.headers.get('permissions-policy'),/camera=\(\), microphone=\(\)/);
  assert.equal(page.headers.get('access-control-allow-origin'),null);
  const {token,url}=await open();
  assert.ok(!source.includes(token)&&source!==url);
  assert.equal((await fetch(source+'frame',{headers:{origin:site}})).status,404);
  assert.equal((await fetch(source+'frame',{method:'POST'})).status,404);
  const layout={x:.73,y:.54,w:.27,h:.46,aspect:1.64};
  const send=data=>post('frame',token,data,{'x-lunaria-layout':JSON.stringify(layout)});
  assert.equal((await send(Buffer.from('not an avatar'))).status,400);
  assert.equal(preview.stats.received,0);
  await send(png(1));
  await send(png(2));
  for(const address of [source,url]){
    const res=await fetch(address+'frame');
    if(address===source)assert.deepEqual(JSON.parse(res.headers.get('x-layout')),layout);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),png(2));
  }
  const pending=fetch(source+'frame',{headers:{'X-Last-Frame':'2'}});
  await post('stop',token);
  assert.equal((await pending).status,204);
  assert.equal(preview.stats.delivered,1);
});

test('OBS timing counts each delivered draw once, ignoring repeated and invented sequence numbers',async t=>{
  const preview=createObsPreview();
  const {base}=await fixture(t,{preview});
  const read=async id=>{
    const res=await fetch(base+preview.path+'frame',{headers:{'X-Last-Frame':String(id)}});
    await res.arrayBuffer();
  };
  const send=()=>preview.publish(png(3),'{}');
  send();await read(77);
  assert.equal(preview.timing(),null);
  assert.deepEqual(preview.display(),{fps:0,age:Infinity});
  send();await read(1);
  assert.ok(Number.isFinite(preview.timing()));
  send();await read(1);
  assert.equal(preview.timing(),null);
  assert.equal(preview.stats.painted,1);
  assert.equal(preview.display().fps,1);
  const stalled=preview.display(performance.now()+2000);
  assert.equal(stalled.fps,0);
  assert.ok(stalled.age>=2000);
  preview.clear();
  assert.deepEqual(preview.display(),{fps:0,age:Infinity});
});

test('An OBS draw alone confirms the current studio session without a native webview response',async t=>{
  const preview=createObsPreview();
  const {base,open,post}=await fixture(t,{preview});
  const headers={'X-Lunaria-Layout':JSON.stringify({x:0,y:0,w:1,h:1,aspect:1})};
  const write=async(token,id)=>{
    const res=await post('frame',token,png(id),headers);
    assert.equal(res.status,204);
    assert.match(res.headers.get('Access-Control-Expose-Headers'),/X-Lunaria-OBS/);
    if(id===5||id===8)assert.match(res.headers.get('X-Lunaria-OBS'),/^1,\d+$/);
    else assert.equal(res.headers.get('X-Lunaria-OBS'),'0,-1');
    return res.headers.get('X-Overlay-Ready');
  };
  const read=async(id,seen='0',painted='0')=>{
    const res=await fetch(base+preview.path+'frame',{headers:{
      'X-Lunaria-Poll':'1','X-Read-Frame':seen,'X-Last-Frame':painted
    }});
    assert.equal(res.status,200);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),png(id));
    return res.headers.get('X-Frame');
  };

  const first=await open();
  assert.equal(await write(first.token,1),'0');
  const one=await read(1);
  assert.equal(await write(first.token,2),'0'); // delivery alone
  const two=await read(2,one);
  assert.equal(await write(first.token,3),'0'); // discarded before paint
  const three=await read(3,two,'9999');
  assert.equal(await write(first.token,4),'0'); // no such delivery
  const four=await read(4,three,three);
  assert.equal(await write(first.token,5),'1');
  assert.equal(preview.stats.painted,1);
  await post('stop',first.token);

  const next=await open();
  assert.equal(await write(next.token,6),'0');
  const six=await read(6,four,four); // late response from the previous session
  assert.equal(await write(next.token,7),'0');
  await read(7,six,six);
  assert.equal(await write(next.token,8),'1');
  assert.equal(preview.stats.painted,2);
});

test('Idle polls hold a live source without frame replay or acknowledgement inflation',async t=>{
  const preview=createObsPreview();
  const {base,open,post}=await fixture(t,{preview});
  const {url,token}=await open();
  const obs=base+preview.path+'frame';
  const write=data=>post('frame',token,data,{'X-Lunaria-Layout':JSON.stringify({x:0,y:0,w:1,h:1,aspect:1})});
  const headers={'X-Lunaria-Poll':'1'};
  const last={'X-Read-Frame':'1','X-Last-Frame':'1',...headers};
  const read=async(address,h)=>Buffer.from(await (await fetch(address,{headers:h})).arrayBuffer());
  await write(png(1));
  assert.deepEqual(await read(obs,headers),png(1));
  assert.deepEqual(await read(url+'frame',headers),png(1));
  const idle=await Promise.all([fetch(obs,{headers:last}),fetch(url+'frame',{headers})]);
  for(const response of idle){
    assert.equal(response.status,204);
    assert.equal(response.headers.get('X-Lunaria-Idle'),'1');
  }
  assert.deepEqual(preview.stats,{received:1,delivered:1,painted:1});
  await write(png(2));
  await write(png(3));
  assert.deepEqual(await read(obs,last),png(3));
  assert.deepEqual(await read(url+'frame',headers),png(3));
  // A slow bitmap was discarded without painting. Don't send it again.
  const after=read(obs,{...last,'X-Read-Frame':'3'});
  await write(png(4));
  assert.deepEqual(await after,png(4));
  assert.deepEqual(preview.stats,{received:4,delivered:3,painted:1});
  await post('stop',token);
  const stopped=await fetch(obs,{headers:{...last,'X-Read-Frame':'4'}});
  assert.equal(stopped.status,204);
  assert.equal(stopped.headers.get('X-Lunaria-Idle'),null);
});

test('The first upload can confirm a real draw without requiring another PNG',async t=>{
  const {open,post}=await fixture(t);
  const {url,token}=await open();
  const read=fetch(url+'frame');
  const write=post('frame',token,png(42));
  assert.deepEqual(Buffer.from(await (await read).arrayBuffer()),png(42));
  const pending=fetch(url+'frame',{headers:{'X-Lunaria-Painted':'1'}});
  assert.equal((await write).headers.get('X-Overlay-Ready'),'1');
  await post('stop',token);
  assert.equal((await pending).status,410);
});

test('Only the exact hosted origin can preflight or open an overlay on loopback',async t=>{
  const {base,post,children}=await fixture(t);
  const preflight=(extra={})=>fetch(base+'/overlay/open',{method:'OPTIONS',headers:{
    origin:site,'Access-Control-Request-Private-Network':'true','Access-Control-Request-Method':'POST',
    'Access-Control-Request-Headers':'content-type, x-lunaria-overlay, x-lunaria-layout',...extra}});
  const res=await preflight();
  assert.equal(res.status,204);
  assert.equal(res.headers.get('access-control-allow-origin'),site);
  assert.match(res.headers.get('access-control-allow-headers'),/x-lunaria-layout/i);
  assert.equal(res.headers.get('access-control-allow-private-network'),'true');
  assert.equal(res.headers.get('access-control-allow-credentials'),null);
  assert.equal((await preflight({'Access-Control-Request-Headers':'Authorization'})).status,403);
  assert.equal((await preflight({'Access-Control-Request-Method':'GET'})).status,403);
  for(const origin of [site+'.example.org','null','http://localhost']){
    const denied=await preflight({origin});
    assert.equal(denied.status,403);
    assert.equal(denied.headers.get('access-control-allow-origin'),null);
    assert.equal((await post('open','start',null,{origin})).status,403);
  }
  const badHost=request(base+'/overlay/open',{method:'POST',headers:{
    origin:site,host:'localhost','X-Lunaria-Overlay':'start'}});
  badHost.end();
  const [bad]=await once(badHost,'response');
  bad.resume();
  assert.equal(bad.statusCode,403);
  assert.equal((await post('open','')).status,403);
  assert.equal((await post('open','start',null,{cookie:'a=b'})).status,403);
  assert.equal((await post('open','start','data')).status,400);
  assert.equal(children.length,0);
});

test('The receiver can read only its own latest PNG, never a model, camera or control token',async t=>{
  const {post,open}=await fixture(t);
  const {url,token,child}=await open();
  assert.equal((await post('open')).status,409);
  const page=await fetch(url);
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(page.headers.get('permissions-policy'),/camera=\(\)/);
  assert.match(page.headers.get('cache-control'),/no-store/);
  assert.ok(!(await page.text()).includes(token));
  for(const path of ['receiver.css','receiver.js'])assert.equal((await fetch(url+path)).status,200);
  assert.equal((await fetch(url,{headers:{origin:site}})).status,404);
  assert.equal((await fetch(url+'parts/maltese.moc3')).status,404);
  assert.equal((await fetch(url.replace(/[a-f0-9]{64}/,token))).status,404);
  const image=png(32);
  assert.equal((await post('frame',token,png(12))).status,204);
  assert.equal((await post('frame',token,image)).status,204);
  const latest=await fetch(url+'frame');
  assert.equal(latest.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await latest.arrayBuffer()),image);
  const next=fetch(url+'frame');
  assert.equal((await post('frame',token,png(97))).status,204);
  assert.deepEqual(Buffer.from(await (await next).arrayBuffer()),png(97));
  assert.equal((await post('stop',token)).status,204);
  assert.equal(child.killed,true);
  assert.equal((await fetch(url)).status,404);
  assert.equal((await post('frame',token,image)).status,410);
});

test('Invalid formats, stale sessions and oversize frames cannot replace a good image',async t=>{
  const {post,open}=await fixture(t);
  const first=await open();
  first.child.emit('exit');
  const {url,token}=await open();
  assert.notEqual(first.token,token);
  assert.equal((await fetch(first.url)).status,404);
  assert.equal((await post('stop',first.token)).status,410);
  assert.equal((await post('frame',first.token,png())).status,410);
  assert.equal((await post('frame',token,png())).status,204);
  assert.equal((await post('frame',token,png(),{'Content-Type':'text/html'})).status,415);
  assert.equal((await post('frame',token,Buffer.alloc(5*1024*1024+1))).status,413);
  const broken=png();broken[29]^=1;
  for(const body of [broken,png(0,0),png(0,1281),png(0,1,1281),png(0,1024,1025),png().subarray(0,-1),'<svg/>'])
    assert.equal((await post('frame',token,body)).status,400);
  assert.deepEqual(Buffer.from(await (await fetch(url+'frame')).arrayBuffer()),png());
});

test('Standby follows the viewer lifecycle and confirms only the first painted frame',async t=>{
  const events=[];
  const {open,post}=await fixture(t,{onWindow:value=>events.push(value)});
  const {url,token}=await open();
  assert.deepEqual(events,[true]);
  const write=async()=> {
    const result=await post('frame',token,png(100));
    assert.equal(result.headers.get('Access-Control-Expose-Headers'),'X-Overlay-Ready');
    return result.headers.get('X-Overlay-Ready');
  };
  assert.equal(await write(),'0');
  await (await fetch(url+'frame')).arrayBuffer();
  assert.equal(await write(),'0');
  await (await fetch(url+'frame',{headers:{'X-Lunaria-Painted':'1'}})).arrayBuffer();
  assert.equal(await write(),'1');
  await post('stop',token);
  assert.deepEqual(events,[true,false]);
  const next=await open();
  assert.equal((await post('frame',next.token,png(12))).headers.get('X-Overlay-Ready'),'0');
  next.child.emit('exit');
  assert.deepEqual(events,[true,false,true,false]);
});

test('A missing or failed desktop runtime never returns a writer token',async t=>{
  const unavailable=await fixture(t,{command:null});
  assert.equal((await unavailable.post('open')).status,503);
  const failed=await fixture(t,{spawn:()=>{
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),kill(){}});
    process.nextTick(()=>child.emit('error',Error('cannot spawn')));
    return child;
  }});
  for(let i=0;i<2;i++)assert.equal((await failed.post('open')).status,503);
});

test('Startup timeout releases both the waiting reader and native process',async t=>{
  const {open,post}=await fixture(t,{startupMs:250});
  const {url,child,token}=await open();
  assert.equal((await fetch(url+'frame')).status,410);
  assert.equal(child.killed,true);
  assert.equal((await post('frame',token,png())).status,410);
});

test('A cold renderer gets a separate startup grace period, then idle sessions expire promptly',async t=>{
  const {open,post}=await fixture(t,{startupMs:3000,idleMs:150});
  const {url,child,token}=await open();
  await new Promise(done=>setTimeout(done,260));
  assert.ok(!child.killed);
  const received=fetch(url+'frame');
  assert.equal((await post('frame',token,png())).status,204);
  assert.equal((await received).status,200);
  assert.equal((await fetch(url+'frame')).status,410);
  assert.equal(child.killed,true);
  assert.equal((await post('frame',token,png())).status,410);
});

test('Returning readers skip a 300 ms old pose and both receive the next live frame',async t=>{
  const preview=createObsPreview();
  const {base,open,post}=await fixture(t,{preview});
  const {url,token}=await open();
  const send=red=>post('frame',token,png(red),{
    'X-Lunaria-Layout':JSON.stringify({x:0,y:0,w:1,h:1,aspect:1})});
  assert.equal((await send(10)).status,204);
  await new Promise(resolve=>setTimeout(resolve,300));
  const readers=[url+'frame',base+preview.path+'frame'].map(async path=>{
    const response=await fetch(path,{headers:{'X-Lunaria-Poll':'1'}});
    assert.equal(response.status,200);
    return Buffer.from(await response.arrayBuffer());
  });
  await new Promise(resolve=>setTimeout(resolve,40));
  assert.equal((await send(20)).status,204);
  for(const data of await Promise.all(readers))assert.deepEqual(data,png(20));
});

test('A game stall clears both displays and shortcuts, then a fresh PNG resumes the same OBS window',async t=>{
  const preview=createObsPreview();
  const {base,open,post,children}=await fixture(t,{preview,idleMs:650,hotkeyProgram:'mockkeys'});
  const {url,token,child,resumeMs}=await open();
  assert.equal(resumeMs,90000);
  const obs=base+preview.path+'frame',native=url+'frame';
  const send=(data,writer=token)=>post('frame',writer,data,{
    'X-Lunaria-Layout':JSON.stringify({x:0,y:0,w:1,h:1,aspect:1})});
  const register=()=>post('keys',token,null,{'X-Lunaria-Keys':'chord:Z'});
  const stream=await register();
  const headers={'X-Lunaria-Poll':'1'};
  const first=await send(png(11));
  assert.equal(first.headers.get('X-Overlay-Resumed'),null);
  for(const path of [native,obs])assert.deepEqual(Buffer.from(await (await fetch(path,{headers})).arrayBuffer()),png(11));
  const [cleared,empty]=await Promise.all([
    fetch(native,{headers:{...headers,'X-Lunaria-Painted':'1'}}),
    fetch(obs,{headers:{...headers,'X-Last-Frame':'1','X-Read-Frame':'1'}})
  ]);
  assert.equal(cleared.status,204);
  assert.equal(cleared.headers.get('X-Lunaria-Clear'),'1');
  assert.equal(empty.status,204);
  assert.equal(empty.headers.get('X-Lunaria-Idle'),null);
  assert.equal(await stream.text(),'ready Z\n');
  assert.equal(children[1].killed,true);
  assert.equal((await register()).status,503);
  assert.equal((await send(png(1),'bad')).status,410);
  assert.equal((await send(Buffer.from('not a frame'))).status,400);
  assert.equal(preview.stats.received,1);
  assert.ok(!child.killed);
  const read=Promise.all([native,obs].map(path=>fetch(path,{headers})));
  const resumed=await send(png(22));
  assert.equal(resumed.status,204);
  assert.equal(resumed.headers.get('X-Overlay-Resumed'),'1');
  assert.match(resumed.headers.get('access-control-expose-headers'),/X-Overlay-Resumed/);
  assert.equal(resumed.headers.get('X-Overlay-Ready'),'0');
  for(const current of await read)assert.deepEqual(Buffer.from(await current.arrayBuffer()),png(22));
  assert.equal(children.length,2);
  assert.equal((await send(png(33))).headers.get('X-Overlay-Resumed'),null);
  assert.equal((await register()).status,200);
  assert.equal((await post('stop',token)).status,204);
  assert.equal(child.killed,true);
});

test('Stopping, quitting, replacing or timing out an idle OBS writer prevents any later resurrection',async t=>{
  for(const reason of ['stop','quit','replace','expire']){
    const preview=createObsPreview();
    const {open,post,children}=await fixture(t,{preview,idleMs:240,resumeMs:reason==='expire'?220:5000});
    const {token,url,child}=await open();
    const send=()=>post('frame',token,png(42));
    const read=()=>fetch(url+'frame');
    const waiting=read();
    assert.equal((await send()).status,204);
    assert.equal((await waiting).status,200);
    assert.equal((await read()).headers.get('X-Lunaria-Clear'),'1');
    if(reason==='stop')assert.equal((await post('stop',token)).status,204);
    if(reason==='quit')child.emit('exit');
    if(reason==='replace')assert.notEqual((await open()).token,token);
    if(reason==='expire')assert.equal((await read()).status,410);
    assert.equal((await send()).status,410);
    assert.equal(children.length,reason==='replace'?2:1);
  }
});

test('Validated changes in studio geometry reach the same window only once, after its URL',async t=>{
  const {post,open,children}=await fixture(t);
  const {url,token,child}=await open();
  const image=png(1);
  const send=(value,body=image)=>post('frame',token,body,{
    'X-Lunaria-Layout':typeof value==='string'?value:JSON.stringify(value)
  });
  const layout={x:.75,y:.55,w:.25,h:.45,aspect:16/9};
  assert.equal(child.stdin.writableEnded,false);
  assert.equal((await send(layout)).status,204);
  assert.equal(child.stdin.read().toString(),JSON.stringify(layout)+'\n');
  assert.equal((await send({aspect:layout.aspect,...layout})).status,204);
  assert.equal(child.stdin.read(),null);
  const next={...layout,w:.125};
  assert.equal((await send(next,Buffer.from('invalid PNG'))).status,400);
  for(const input of ['null','[1,2]','{}','invalid',{...layout,command:'x'},
    {...layout,x:'0'},{...layout,y:null},{...layout,h:0},{...layout,w:-1},
    {...layout,aspect:.09},{...layout,aspect:11},{...layout,x:.76},{...layout,y:.56},
    JSON.stringify(layout).replace('0.75','1e999')])
    assert.equal((await send(input,png(2))).status,400);
  assert.equal(child.stdin.read(),null);
  assert.deepEqual(Buffer.from(await (await fetch(url+'frame')).arrayBuffer()),image);
  assert.equal((await send(next)).status,204);
  assert.equal(child.stdin.read().toString(),JSON.stringify(next)+'\n');
  assert.equal(children.length,1);
});

test('Standby checks cannot open or close a window, change login settings or expose a token',async t=>{
  const {post,children,open}=await fixture(t);
  for(const action of ['enable-login','autostart','login','settings']){
    assert.equal((await post(action,'check')).status,404);
  }
  assert.equal((await post('status','start')).status,403);
  assert.equal((await post('status','check','x')).status,400);
  assert.equal((await post('status','check',null,{cookie:'a=b'})).status,403);
  assert.equal((await post('status','check',null,{origin:'https://not-the-studio.example'})).status,403);
  const ready=await post('status','check');
  assert.equal(ready.status,204);
  assert.equal(ready.headers.get('X-Lunaria-Standby'),'1');
  assert.equal(await ready.text(),'');
  assert.equal(children.length,0);
  const {child,token}=await open();
  assert.equal((await post('status','check')).status,409);
  assert.equal(child.killed,undefined);
  assert.equal((await post('stop',token)).status,204);
  assert.equal((await post('status','check')).status,204);
  assert.equal(children.length,1);
});
