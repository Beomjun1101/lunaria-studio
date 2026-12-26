import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {desktopCommand,desktopAvailable} from './desktop/runtime.mjs';
import {createPortrait} from './desktop/portrait.mjs';
import {readFile} from 'node:fs/promises';
import {pathsFor} from './studio/render.js';
import {avatars} from './studio/avatars.js';
import {validFrame} from './studio/clock.js';
import {mocPaths,validMoc} from './auth.mjs';

const files=new Set(['overlay.html','studio/overlay.js','studio/refresh.js','studio/overlay.css','studio/clock.js',
  'studio/physics.js','studio/hands.js','studio/face.js','studio/render.js','studio/maltese.js','studio/proportions.js',
  'studio/pingttuk.js','studio/ping-face.js',
  'studio/cubism-params.js','studio/lunaria.js','studio/avatars.js','studio/puppy-face.js','studio/wardrobe.js']);
const allowed=new Map(Object.values(avatars).map(({id,moc})=>[id,new Set([
  moc,...Object.values(pathsFor(id)).map(key=>'parts/'+key+'.png')
])]));
const types={js:'text/javascript',html:'text/html',css:'text/css',png:'image/png',moc3:'application/octet-stream'};

export {desktopCommand,desktopAvailable};

export function outputService(origin){
  let live;
  const detach=()=>{
    live.portrait?.close();
    live.portrait=null;
    live.child=null;
  };
  const end=()=>{
    if(!live)return;
    for(const c of live.clients)c.end('event: end\ndata: stop\n\n');
    const child=live.child;
    detach();
    child?.kill();
    live=null;
  };
  setInterval(()=>{
    if(live && Date.now()-live.last>12000)end();
  },2000).unref();

  async function control(request,session,body,model,owner){
    if(session.status!==204 || !owner)return new Response(null,{status:401});
    if(request.headers.get('origin')!==origin || request.method!=='POST')return new Response(null,{status:403});
    const action=new URL(request.url).pathname;
    if(action==='/broadcast/portrait'){
      if(!live?.portrait || live.owner!==owner)return new Response(null,{status:410});
      const portrait=live.portrait;
      const status=await portrait.accept(Object.fromEntries(request.headers),body);
      if(live?.portrait!==portrait)return new Response(null,{status:410});
      if(status===204)live.last=Date.now();
      return new Response(null,{status});
    }
    if(request.headers.get('content-type')!=='application/json')return new Response(null,{status:403});
    if(action==='/broadcast/capabilities'){
      return Response.json({desktop:desktopAvailable()},{headers:{'Cache-Control':'no-store'}});
    }
    if(action==='/broadcast/start'){
      const requested=typeof body.avatar==='string'&&Object.hasOwn(avatars,body.avatar)?body.avatar:null;
      if(live && live.owner!==owner) return new Response(null,{status:409});
      if(body.desktop&&live?.child&&!!live.portrait!==(body.mirror===true))return new Response(null,{status:409});
      const command=body.desktop&&!live?.child?desktopCommand(process.platform):null;
      if(body.desktop&&!live?.child&&!desktopAvailable(command))return new Response(null,{status:501});
      if(!live){
        const id=randomBytes(32).toString('hex');
        live={owner,id,avatar:requested??'lunaria',model,clients:new Set(),last:Date.now()};
      }
      const url=origin+'/output/'+live.id+'/';
      // The desktop and OBS may share a stream. Revoke the URL with the
      // window only if the owner has not requested an OBS output as well.
      if(!body.desktop){
        // A mirror can switch models without restarting. Freeze the current
        // selection the first time the studio actually requests its OBS URL.
        if(live.portrait&&!live.obs&&requested)live.avatar=requested;
        live.obs=true;
      }
      if(command){
        const started=live;
        const child=spawn(...command,
          {stdio:['pipe','ignore','ignore']});
        child.once('exit',()=>{
          if(live?.child!==child)return;
          detach();
          if(!live.obs)end();
        });
        child.stdin.on('error',()=>{if(live?.child===child)child.kill();});
        const ok=await new Promise(resolve=>{
          child.once('error',()=>resolve(false));
          child.once('spawn',()=>resolve(true));
        });
        if(!ok||live!==started||live.child){
          child.kill();
          if(live===started&&!live.obs&&!live.child)end();
          return new Response(null,{status:503});
        }
        live.ready=false;
        live.child=child;
        if(body.mirror===true)live.portrait=createPortrait(origin,child);
        else child.stdin.end(url+'\n');
      }
      return Response.json(live.portrait&&body.desktop?{url,mirror:true}:{url},{headers:{'Cache-Control':'no-store'}});
    }
    if(!live || live.owner!==owner) return new Response(null,{status:410});
    if(action==='/broadcast/close-desktop'){
      const keepOBS=!!live.obs;
      if(!keepOBS)end();
      else if(live.child){
        const child=live.child;
        detach();
        child.kill();
      }
      return new Response(null,{status:204,headers:{'X-OBS-Active':keepOBS?'1':'0'}});
    }
    if(action==='/broadcast/stop'){end();return new Response(null,{status:204});}
    if(action==='/broadcast/refresh'){
      if(typeof body?.release!=='string'||!(/^[0-9a-f]{32}$/).test(body.release))
        return new Response(null,{status:400});
      live.refresh='event: refresh\ndata: '+body.release+'\n\n';
      for(const client of live.clients)client.write(live.refresh);
      return new Response(null,{status:204});
    }
    if(action!=='/broadcast/frame'||!validFrame(body))
      return new Response(null,{status:400});
    live.frameAt=live.last=Date.now();
    live.frame='data: '+JSON.stringify(body)+'\n\n';
    for(const c of live.clients)if(!c.writableNeedDrain)c.write(live.frame);
    return new Response(null,{status:204,headers:{
      'X-Overlay-Ready':(live.portrait?.ready??live.ready)?'1':'0','X-Desktop-Active':live.child?'1':'0'
    }});
  }
  async function output(req,res){
    if(live?.portrait&&req.url.startsWith(live.portrait.prefix)){
      return live.portrait.receive(req,res);
    }
    const headers={'Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha384-MeKqhuhBpq1ZqqshjOzqDOQJ/00BuDVdnNeYgPKul9hmgROzmT17WkmUeFJ9Jlrb'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
      'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',
      'Permissions-Policy':'camera=(), microphone=(), display-capture=()'};
    const prefix='/output/'+live?.id+'/';
    if(!live || req.method!=='GET'||!req.url.startsWith(prefix)||
       (req.headers.origin && req.headers.origin!==origin))return res.writeHead(404,headers).end();
    const raw=req.url.slice(prefix.length)||'overlay.html';
    const version=/^r([0-9a-f]{32})\/(?=(?:studio|parts)\/)/.exec(raw);
    const path=version?raw.slice(version[0].length):raw;
    if(path==='ready'){
      live.ready=true;
      return res.writeHead(204,headers).end();
    }
    if(path==='frames'){
      if(live.clients.size>=6)return res.writeHead(429,headers).end();
      res.writeHead(200,{...headers,'Content-Type':'text/event-stream','Connection':'keep-alive'});
      res.write('retry: 1000\n\n');
      // A new viewer cannot tell how old a cached expression is. Wait
      // for the next live frame if the producer has already stalled.
      if(live.frame&&Date.now()-live.frameAt<=160)res.write(live.frame);
      if(live.refresh)res.write(live.refresh);
      live.clients.add(res);
      res.on('close',()=>live?.clients.delete(res));
      return;
    }
    if(!files.has(path)&&!allowed.get(live.avatar)?.has(path))return res.writeHead(404,headers).end();
    const channel=live;
    const data=path.startsWith('parts/')?await channel.model?.('/'+path,version?.[1]):await readFile(new URL('./'+path,import.meta.url));
    if(!data || channel!==live || (mocPaths.includes('/'+path)&&!validMoc(data)))return res.writeHead(404,headers).end();
    const profile=avatars[channel.avatar];
    const result=path==='overlay.html'
      ?Buffer.from(data).toString('utf8').replace('<canvas ',
        '<canvas data-avatar="'+profile.id+'" data-avatar-index="'+profile.index+'" ')
      :data;
    res.writeHead(200,{...headers,'Content-Type':types[path.split('.').pop()]}).end(result);
  }
  return {control,output,end,logout:owner=>{if(live && live.owner===owner)end();}};
}
