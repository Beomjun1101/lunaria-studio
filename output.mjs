import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {accessSync,constants,statSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {pathsFor} from './studio/render.js';
import {avatars} from './studio/avatars.js';
import {validFrame} from './studio/clock.js';
import {mocPaths,validMoc} from './auth.mjs';

const files=new Set(['overlay.html','studio/overlay.js','studio/refresh.js','studio/overlay.css','studio/clock.js',
  'studio/physics.js','studio/hands.js','studio/face.js','studio/render.js','studio/maltese.js',
  'studio/cubism-params.js','studio/lunaria.js','studio/avatars.js','studio/puppy-face.js','studio/wardrobe.js']);
const allowed=new Map(Object.values(avatars).map(({id,moc})=>[id,new Set([
  moc,...Object.values(pathsFor(id)).map(key=>'parts/'+key+'.png')
])]));
const types={js:'text/javascript',html:'text/html',css:'text/css',png:'image/png',moc3:'application/octet-stream'};

export function desktopCommand(platform) {
  const absolute=path=>fileURLToPath(new URL(path,import.meta.url));
  if(platform==='darwin')return [absolute('./.local/LunariaOverlay'),[]];
  if(!['win32','linux'].includes(platform))return null;
  const exe=platform==='win32'?'electron.exe':'electron';
  return [absolute('./desktop/node_modules/electron/dist/'+exe),[absolute('./desktop/overlay.cjs')]];
}

// A bare npm start may serve OBS without a native window runtime installed.
export function desktopAvailable(command=desktopCommand(process.platform)){
  if(!command)return false;
  const [executable,args]=command;
  try{
    if(!statSync(executable).isFile())return false;
    accessSync(executable,constants.X_OK);
    for(const file of args){
      if(!statSync(file).isFile())return false;
      accessSync(file,constants.R_OK);
    }
    return true;
  }catch{return false;}
}

export function outputService(origin){
  let live;
  const end=()=>{
    if(!live)return;
    for(const c of live.clients)c.end('event: end\ndata: stop\n\n');
    live.child?.kill();
    live=null;
  };
  setInterval(()=>{
    if(live && Date.now()-live.last>12000)end();
  },2000).unref();

  async function control(request,session,body,model,owner){
    if(session.status!==204 || !owner)return new Response(null,{status:401});
    if(request.headers.get('origin')!==origin || request.method!=='POST' ||
       request.headers.get('content-type')!=='application/json')return new Response(null,{status:403});
    const action=new URL(request.url).pathname;
    if(action==='/broadcast/capabilities'){
      return Response.json({desktop:desktopAvailable()},{headers:{'Cache-Control':'no-store'}});
    }
    if(action==='/broadcast/start'){
      if(live && live.owner!==owner) return new Response(null,{status:409});
      const command=body.desktop&&!live?.child?desktopCommand(process.platform):null;
      if(body.desktop&&!live?.child&&!desktopAvailable(command))return new Response(null,{status:501});
      if(!live){
        const id=randomBytes(32).toString('hex');
        live={owner,id,avatar:body.avatar==='maltese'?'maltese':'lunaria',model,clients:new Set(),last:Date.now()};
      }
      const url=origin+'/output/'+live.id+'/';
      if(command){
        const started=live;
        const child=spawn(...command,
          {stdio:['pipe','ignore','ignore']});
        child.once('exit',()=>{if(live?.child===child)live.child=null;});
        child.stdin.on('error',()=>{});
        const ok=await new Promise(resolve=>{
          child.once('error',()=>resolve(false));
          child.once('spawn',()=>resolve(true));
        });
        if(!ok||live!==started||live.child){child.kill();return new Response(null,{status:503});}
        live.child=child;
        child.stdin.end(url+'\n');
      }
      return Response.json({url},{headers:{'Cache-Control':'no-store'}});
    }
    if(!live || live.owner!==owner) return new Response(null,{status:410});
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
    live.last=Date.now();
    live.frame='data: '+JSON.stringify(body)+'\n\n';
    for(const c of live.clients)if(!c.writableNeedDrain)c.write(live.frame);
    return new Response(null,{status:204,headers:{"X-Overlay-Ready":live.ready?"1":"0"}});
  }
  async function output(req,res){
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
      if(live.frame)res.write(live.frame);
      if(live.refresh)res.write(live.refresh);
      live.clients.add(res);
      res.on('close',()=>live?.clients.delete(res));
      return;
    }
    if(!files.has(path)&&!allowed.get(live.avatar)?.has(path))return res.writeHead(404,headers).end();
    const channel=live;
    const data=path.startsWith('parts/')?await channel.model?.('/'+path,version?.[1]):await readFile(new URL('./'+path,import.meta.url));
    if(!data || channel!==live || (mocPaths.includes('/'+path)&&!validMoc(data)))return res.writeHead(404,headers).end();
    const result=path==='overlay.html'&&channel.avatar==='maltese'
      ?Buffer.from(data).toString('utf8').replace('<canvas ','<canvas data-avatar="maltese" ')
      :data;
    res.writeHead(200,{...headers,'Content-Type':types[path.split('.').pop()]}).end(result);
  }
  return {control,output,end,logout:owner=>{if(live && live.owner===owner)end();}};
}
