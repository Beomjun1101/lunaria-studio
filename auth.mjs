import {randomBytes,createHash} from 'node:crypto';
import {pathsFor} from './studio/render.js';

// This origin is fixed. Request headers, query strings and redirects must
// never determine the destination of a password or an upstream cookie.
const studio='https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site';
const modelFiles=new Set(Object.values(pathsFor('maltese')).map(path=>'/parts/'+path+'.png'));
const digest=s=>createHash('sha256').update(s).digest('hex');
const ttl=7200;
async function readPart(response,isMoc) {
  const chunks=[];
  let size=0;
  for await(const chunk of response.body) {
    size+=chunk.byteLength;
    if(size>maxPart)throw Error('Model part too large');
    chunks.push(chunk);
  }
  const data=Buffer.concat(chunks,size);
  if(isMoc ? !validMoc(data) : data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('Unexpected model format');
  return data;
}
export const mocPath='/parts/lunaria.moc3';
export const mocPaths=[mocPath,'/parts/maltese.moc3'];
const maxPart=8*1024*1024;
export function validMoc(data){
  return data instanceof Uint8Array && data.byteLength>=4 && data.byteLength<=maxPart &&
    data[0]===77 && data[1]===79 && data[2]===67 && data[3]===51;
}
const policy={
  'Cache-Control':'private, no-store, max-age=0',
  'Content-Security-Policy':"default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'sha384-MeKqhuhBpq1ZqqshjOzqDOQJ/00BuDVdnNeYgPKul9hmgROzmT17WkmUeFJ9Jlrb'; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'Permissions-Policy':'camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), display-capture=()',
  'Cross-Origin-Resource-Policy':'same-origin',
  'Cross-Origin-Opener-Policy':'same-origin',
  'X-Frame-Options':'DENY',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'same-origin',
  'Vary':'Cookie'
};

// Local VCClient and VTube Studio endpoints are limited to authenticated pages.
const studioHeaders={'Content-Security-Policy':policy['Content-Security-Policy'].replace(
  "connect-src 'self';","connect-src 'self' http://127.0.0.1:18888/api/v1/ ws://localhost:18888/ws/audio ws://localhost:8001;")};

const types={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',png:'image/png',moc3:'application/octet-stream',task:'application/octet-stream',wasm:'application/wasm'};

const page = error=>`<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lunaria · 스튜디오 입장</title><link rel="icon" href="data:,">
<link rel="stylesheet" href="/entry.css"></head>
<body><main>
<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M29 5A27 27 0 1 0 58 38 25 25 0 0 1 29 5"/><path d="M44 3q2 14 13 15-11 2-13 15-2-13-13-15Q42 17 44 3"/></svg>
<h1>Lunaria</h1><p>버튜버 스튜디오</p>
<form method="post" action="/login">
<label for="password">비밀번호</label>
<input id="password" name="password" type="password" autocomplete="current-password" maxlength="128" required placeholder="비밀번호를 입력하세요" autofocus>
${error?'<p role="alert">'+error+'</p>':''}
<button type="submit">스튜디오 입장 <span>→</span></button></form>
<small>입력한 비밀번호는 Lunaria 공식 사이트에서 확인합니다. 카메라와 마이크는 입장 후 직접 켤 수 있어요.</small>
</main></body></html>`;

async function boundedPassword(req){
  if(req.headers.get('content-type')?.split(';')[0]!=='application/x-www-form-urlencoded')return null;
  if(Number(req.headers.get('content-length'))>2048 || !req.body)return null;
  const reader=req.body.getReader();
  const buf=new Uint8Array(2048);
  let n=0;
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    if(value.length+n>buf.length){await reader.cancel();return null;}
    buf.set(value,n);
    n+=value.length;
  }
  const form=new URLSearchParams(new TextDecoder().decode(buf.subarray(0,n)));
  return form.getAll('password').length===1 ? form.get('password'):null;
}


export function createGate(origin,transport=fetch) {
  const sessions=new Map();
  const cookieKey='lunaria_'+new URL(origin).port;
  const cookie=(value,seconds)=>cookieKey+'='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+seconds;
  const keyOf=request=>{
    const pair=request.headers.get('cookie')?.split(/;\s*/).find(s=>s.startsWith(cookieKey+'='));
    return pair && digest(pair.slice(cookieKey.length+1));
  };
  const remote=(path,method,body,secret)=>transport(studio+path,{
    method,body,redirect:'manual',signal:AbortSignal.timeout(20000),cache:'no-store',
    headers:{origin:studio,...(secret?{cookie:secret}:{})}
  });
  function revoke(id) {
    const session=sessions.get(id);
    if(!session)return;
    sessions.delete(id);
    session.buffers.clear();
    clearTimeout(session.timer);
    remote('/logout','POST',null,session.upstream).then(r=>r.body?.cancel()).catch(()=>{});
  }
  function sessionOf(request) {
    const id=keyOf(request);
    const session=sessions.get(id);
    if(!session || session.expires<=Date.now()){revoke(id);return null;}
    return session;
  }
  function createSession(secret) {
    const token=randomBytes(32).toString('hex');
    const id=digest(token);
    const buffers=new Map();
    const session={upstream:secret,expires:Date.now()+ttl*1000,buffers,
      timer:setTimeout(()=>revoke(id),ttl*1000).unref()};
    session.model=async (path,release='')=>{
      const isMoc=path==='/parts/maltese.moc3';
      if((!isMoc&&!modelFiles.has(path))||!sessions.has(id)||session.expires<=Date.now())return null;
      if(!buffers.has(path)||(release&&buffers.get(path).release!==release)){
        const promise=remote(path,'GET',null,secret).then(async r=>{
          if(r.status===401)revoke(id);
          if(r.status!==200 || r.headers.get('content-type')?.split(';')[0]!==(isMoc?types.moc3:types.png) ||
             Number(r.headers.get('content-length'))>maxPart){
            await r.body?.cancel();
            throw Error('Model unavailable');
          }
          return readPart(r,isMoc);
        }).catch(error=>{
          if(buffers.get(path)?.promise===promise)buffers.delete(path);
          throw error;
        });
        buffers.set(path,{promise,release});
      }
      const data=await buffers.get(path).promise;
      return sessions.has(id)?data:null;
    };
    sessions.set(id,session);
    return token;
  }
  async function handle(request,load) {
    const {method,headers}=request;
    const {pathname:path,origin:target}=new URL(request.url);
    const respond=(status,body=null,type='text/plain; charset=utf-8',more={})=>
      new Response(method==='HEAD'?null:body,{status,headers:{...policy,'Content-Type':type,...more}});
    try{
      if(target!==origin)return respond(403);
      if(method==='POST'){
        if(headers.get('origin')!==origin||!['same-origin',null].includes(headers.get('sec-fetch-site')))return respond(403);
        if(path==='/logout'){
          revoke(keyOf(request));
          return respond(204,null,types.html,{'Set-Cookie':cookie('',0)});
        }
        if(path!=='/login')return respond(404);
        const password=await boundedPassword(request);
        if(!password||password.length>128)return respond(400,page('입력한 내용을 확인해 주세요.'),types.html);
        const response=await remote('/login','POST',new URLSearchParams({password}));
        await response.body?.cancel();
        if(response.status===429)return respond(429,page('시도 횟수가 너무 많아요. 잠시 후 다시 시도하세요.'),types.html);
        if(response.status===401)return respond(401,page('비밀번호를 확인해 주세요.'),types.html);
        const secret=response.headers.getSetCookie().map(h=>h.split(';')[0])
          .find(v=>/^__Host-lunaria=[a-f0-9]{64}$/.test(v));
        if(response.status!==303||!secret)throw Error('Unexpected login response');
        revoke(keyOf(request));
        return respond(303,null,types.html,{'Set-Cookie':cookie(createSession(secret),ttl),Location:'/'});
      }
      if(!['GET','HEAD'].includes(method))return respond(405);
      const session=sessionOf(request);
      const publicFile=path==='/entry.css'||path==='/studio/twilight.png';
      if(!session&&!publicFile)return path==='/'?respond(200,page(''),types.html):respond(401);
      if(path==='/session')return respond(204);
      const version=/^\/r([0-9a-f]{32})\/(?=(?:studio|parts)\/)/.exec(path);
      const asset=path==='/'?'/index.html':version?path.slice(34):path;
      if(asset.endsWith('.moc3')&&!mocPaths.includes(asset))return respond(404);
      const data=asset.startsWith('/parts/')?await session.model(asset,version?.[1]):await load(asset);
      return data==null?respond(404):respond(200,data,types[asset.split('.').pop()],asset==='/index.html'?studioHeaders:{});
    }catch{
      return respond(503,page('스튜디오 연결을 확인하고 다시 시도해 주세요.'),types.html);
    }
  }
  return {handle,sessionOf,keyOf};
}
