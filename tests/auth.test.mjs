import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createGate} from '../auth.mjs';
const origin='http://127.0.0.1:8765';
const studio='https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site';
const password=crypto.randomUUID();
const remoteCookie='__Host-lunaria='+randomBytes(32).toString('hex');
const png=Buffer.from('89504e470d0a1a0a','hex');
function fixture(transport){
  const gate=createGate(origin,transport);
  const get=(path,cookie='')=>gate.handle(new Request(origin+path,{headers:{cookie}}),async()=>null);
  const post=(path,cookie='',from=origin)=>gate.handle(new Request(origin+path,{
    method:'POST',headers:{cookie,origin:from},body:new URLSearchParams({password})
  }),async()=>null);
  return {get,post,gate};
}
test('Protect model files and reject cross-origin credentials before any network call',async()=>{
  let calls=0;
  const {get,post}=fixture(async()=>{calls++;throw Error();});
  assert.match(await (await get('/')).text(),/비밀번호/);
  for(const path of ['/index.html','/session','/parts/hands/palm.png','/studio/app.js'])
    assert.equal((await get(path)).status,401);
  assert.equal((await post('/login','','https://other.example')).status,403);
  assert.equal(calls,0);
});
test('Never follow redirects, trust failed logins or expose an upstream cookie',async()=>{
  for(const status of [301,303,401,429,500]){
    const {post}=fixture(async(url,init)=>{
      assert.equal(url,studio+'/login');
      assert.equal(init.redirect,'manual');
      return new Response(null,{status,headers:{Location:'https://other.example/'}});
    });
    const response=await post('/login');
    assert.ok([401,429,503].includes(response.status));
    assert.equal(response.headers.get('set-cookie'),null);
  }
});
test('Cache only authorized PNGs within one session and revoke output access immediately',async()=>{
  const requests=[];
  const {get,post,gate}=fixture(async(url,init)=>{
    requests.push(url);
    assert.equal(init.redirect,'manual');
    if(url===studio+'/login')return new Response(null,{status:303,headers:{'Set-Cookie':remoteCookie+'; Secure; HttpOnly; Path=/'}});
    assert.equal(init.headers.cookie,remoteCookie);
    if(url===studio+'/logout')return new Response(null,{status:204});
    assert.equal(url,studio+'/parts/hands/palm.png');
    return new Response(png,{headers:{'Content-Type':'image/png'}});
  });
  const login=await post('/login');
  assert.equal(login.status,303);
  const header=login.headers.get('set-cookie');
  assert.ok(!header.includes(remoteCookie));
  assert.match(header,/HttpOnly; SameSite=Strict/);
  const cookie=header.split(';')[0];
  const session=gate.sessionOf(new Request(origin,{headers:{cookie}}));
  assert.equal((await get('/session',cookie)).status,204);
  assert.ok(!(await get('/')).headers.get('content-security-policy').includes('18888'));
  assert.ok(!(await get('/')).headers.get('content-security-policy').includes('8001'));
  assert.equal((await get('/studio/vts.js')).status,401);
  const home=await gate.handle(new Request(origin,{headers:{cookie}}),async()=>'studio');
  assert.ok(home.headers.get('content-security-policy').includes("connect-src 'self' http://127.0.0.1:18888/api/v1/ ws://localhost:18888/ws/audio ws://localhost:8001;"));
  assert.equal((await get('/parts/unknown.png',cookie)).status,404);
  assert.equal((await get('/parts/hands/palm.png',cookie)).status,200);
  assert.deepEqual(await session.model('/parts/hands/palm.png'),png);
  assert.equal(requests.length,2);
  assert.equal((await post('/logout',cookie)).status,204);
  assert.equal((await get('/session',cookie)).status,401);
  assert.equal(await session.model('/parts/hands/palm.png'),null);
  assert.equal(requests.at(-1),studio+'/logout');
});

test('Only the authorized Maltese model is fetched and cached',async()=>{
  const path='/parts/maltese.moc3',type='application/octet-stream';
  const oversized=Buffer.alloc(8*1024*1024+1);
  oversized.write('MOC3');
  const replies=[[Buffer.from('MOC3'),'image/png'],[png,type],[oversized,type],[Buffer.from('MOC3'),type]];
  const {post,get,gate}=fixture(async(url,init)=>{
    if(url===studio+'/login')return new Response(null,{status:303,headers:{'Set-Cookie':remoteCookie}});
    if(url===studio+'/logout')return new Response(null,{status:204});
    assert.equal(url,studio+path);
    assert.equal(init.headers.cookie,remoteCookie);
    const [body,mime]=replies.shift();
    return new Response(body,{headers:{'Content-Type':mime}});
  });
  assert.equal((await get(path)).status,401);
  const cookie=(await post('/login')).headers.get('set-cookie').split(';')[0];
  const session=gate.sessionOf(new Request(origin,{headers:{cookie}}));
  for(const old of ['other.moc3','lunaria.moc3','sapphire/head-base.png','pingttuk/skin.png'])
    assert.equal((await get('/parts/'+old,cookie)).status,404);
  for(let i=0;i<3;i++)assert.equal((await get(path,cookie)).status,503);
  const file=await get(path,cookie);
  assert.equal(file.status,200);
  assert.equal(file.headers.get('content-type'),type);
  assert.match(file.headers.get('cache-control'),/no-store/);
  assert.ok(file.headers.get('content-security-policy').includes("'sha384-MeKqhuhBpq1ZqqshjOzqDOQJ/00BuDVdnNeYgPKul9hmgROzmT17WkmUeFJ9Jlrb'"));
  assert.equal(await file.text(),'MOC3');
  assert.equal((await session.model(path)).toString(),'MOC3');
  await post('/logout',cookie);
  assert.equal(await session.model(path),null);
  assert.equal((await get(path,cookie)).status,401);
});
