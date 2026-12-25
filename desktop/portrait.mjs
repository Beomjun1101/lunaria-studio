// A separate, read-only URL serves just the latest composited avatar. Never
// give this receiver the OBS stream, source model, login cookie or writer key.
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {crc32} from 'node:zlib';

const assets=new Map([['','html','text/html'],['receiver.css','css','text/css'],['receiver.js','js','text/javascript']]
  .map(([key,ext,type])=>[key,[type,readFileSync(new URL('receiver.'+ext,import.meta.url))]]));
export const receiverHeaders={
  'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',
  'X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), display-capture=()',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
};

const maxBytes=5*1024*1024;
// Only single-frame, 8-bit RGBA canvas PNGs of the agreed dimensions.
function validPNG(data){
  if(data.length<57 || data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a' ||
    data.readUInt32BE(8)!==13 || data.toString('latin1',12,16)!=='IHDR')return false;
  const width=data.readUInt32BE(16),height=data.readUInt32BE(20);
  if(!width||width>1280||!height||height>1280||width*height>1048576||
     data[24]!==8||data[25]!==6||data[26]||data[27]||data[28])return false;
  let pixels=false;
  for(let i=8;i+12<=data.length;){
    const size=data.readUInt32BE(i),end=i+8+size;
    if(end+4>data.length||crc32(data.subarray(i+4,end))!==data.readUInt32BE(end))return false;
    const chunk=data.toString('latin1',i+4,i+8);
    if(chunk==='IEND')return pixels&&size===0&&end+4===data.length;
    if(chunk==='IDAT'&&size)pixels=true;
    if(chunk==='acTL'||(chunk==='IHDR'&&i!==8))return false;
    i=end+4;
  }
  return false;
}

// Rebuild the line from validated numbers only. The native process expects
// one trusted URL followed by zero or more changes in studio coordinates.
function layoutLine(raw){
  if(raw===undefined)return '';
  if(typeof raw!=='string'||raw.length>512)return null;
  let rect;
  try{rect=JSON.parse(raw);}catch{return null;}
  if(!rect||typeof rect!=='object'||Array.isArray(rect)||Object.keys(rect).length!==5)return null;
  const {x,y,w,h,aspect}=rect;
  if(![x,y,w,h,aspect].every(Number.isFinite)||
      x<0||x>1||y<0||y>1||w<=0||w>1||h<=0||h>1||aspect<.1||aspect>10||
      x+w>1.00001||y+h>1.00001)return null;
  return JSON.stringify({x,y,w,h,aspect})+'\n';
}

export function createPortrait(origin,child,onFrame){
  const prefix='/output/'+randomBytes(32).toString('hex')+'/';
  const pipe=child.stdin;
  let image,imageAt,waiting,closed=false,ready=false,painted=false,last='',pending='',blocked=false;
  let heartbeat,finishPaint,paused=false,generation=0;
  function waitForPaint(ms){
    if(closed||painted)return;
    return new Promise(resolve=>{
      const timer=setTimeout(()=>finishPaint(),ms).unref();
      finishPaint=()=>{clearTimeout(timer);finishPaint=null;resolve();};
    });
  }
  function write(line){
    if(closed||pipe.destroyed||pipe.writableEnded)return;
    if(blocked){pending=line;return;}
    if(last===line)return;
    last=line;
    if(!pipe.write(line)){
      blocked=true;
      pipe.once('drain',()=>{
        blocked=false;
        if(pending){const next=pending;pending='';write(next);}
      });
    }
  }
  write(origin+prefix+'\n');
  function close(){
    closed=true;
    finishPaint?.();
    clearTimeout(heartbeat);
    waiting?.writeHead(410).end();
    waiting=image=null;
  }
  function idle(){
    if(!waiting)return;
    const headers={'X-Lunaria-Idle':'1'};
    if(paused)headers['X-Lunaria-Clear']='1';
    waiting.writeHead(204,headers).end();
    waiting=null;
  }
  function pause(){
    generation++;
    paused=true;
    image=null;
    ready=painted=false;
    clearTimeout(heartbeat);
    idle();
  }
  function deliver(){
    if(!waiting||!image)return;
    // After decoder backoff the pending reader must wait for fresh
    // pixels instead of reviving a frame its stale timer just cleared.
    // Legacy one-shot readers cannot issue an idle poll for the next
    // frame. Keep their original startup allowance.
    const maxAge=waiting.req?.headers['x-lunaria-poll']==='1'?250:1200;
    if(Date.now()-imageAt>=maxAge){image=null;return;}
    clearTimeout(heartbeat);
    ready=true;
    waiting.writeHead(200,{'Content-Type':'image/png'}).end(image);
    waiting=image=null;
  }
  function receive(req,res){
    for(const [key,value] of Object.entries(receiverHeaders))res.setHeader(key,value);
    if(closed||req.method!=='GET'||!req.url.startsWith(prefix)||req.headers.authorization||
       req.headers.cookie||(req.headers.origin&&req.headers.origin!==origin))return res.writeHead(404).end();
    const key=req.url.slice(prefix.length);
    if(key==='frame'){
      if(ready&&req.headers['x-lunaria-painted']==='1'){
        painted=true;
        finishPaint?.();
      }
      clearTimeout(heartbeat);
      waiting?.writeHead(409).end();
      waiting=res;
      res.on('close',()=>{if(waiting===res){waiting=null;clearTimeout(heartbeat);}});
      deliver();
      // Only newer readers understand an empty, still-live poll. No image
      // is replayed and a read never renews the writer's idle lease.
      if(waiting&&req.headers['x-lunaria-poll']==='1'){
        heartbeat=setTimeout(()=>{
          if(waiting!==res)return;
          idle();
        },1000).unref();
      }
      return;
    }
    const asset=assets.get(key);
    if(!asset)return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':asset[0]+'; charset=utf-8'}).end(asset[1]);
  }
  async function accept(headers,source){
    if(closed)return 410;
    const started=generation;
    if(headers['content-type']!=='image/png'||headers['content-encoding'])return 415;
    const layout=layoutLine(headers['x-lunaria-layout']);
    if(layout===null)return 400;
    if(Number(headers['content-length'])>maxBytes)return 413;
    const chunks=[];
    let size=0;
    try{
      for await(const chunk of source){
        if(!Buffer.isBuffer(chunk))return 400;
        size+=chunk.length;
        if(size>maxBytes)return 413;
        chunks.push(chunk);
      }
    }catch{return 400;}
    if(closed||pipe.destroyed||pipe.writableEnded)return 410;
    // A body already in flight when the writer went idle is stale.
    if(started!==generation)return 408;
    const data=chunks.length===1?chunks[0]:Buffer.concat(chunks,size);
    if(!validPNG(data))return 400;
    paused=false;
    if(layout)write(layout);
    image=data;
    imageAt=Date.now();
    deliver();
    // Optional local preview is read-only and never shares the desktop
    // receiver's queue. Only a validated canvas and layout can reach it.
    if(onFrame&&layout)onFrame(data,layout.trim());
    return 204;
  }
  return {prefix,accept,receive,close,pause,waitForPaint,get ready(){return ready;},get painted(){return painted;}};
}
