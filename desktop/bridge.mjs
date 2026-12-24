// Local companion for the hosted studio. Only the rendered transparent
// canvas crosses this boundary. The native viewer never gets a login cookie.
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {spawn as launch} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {crc32} from 'node:zlib';
import {desktopAvailable,desktopCommand} from './runtime.mjs';

const studio='https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site';
const random=()=>randomBytes(32).toString('hex');
const routes=new Set(['/overlay/open','/overlay/frame','/overlay/stop']);
const assets=new Map([['','html','text/html'],['receiver.css','css','text/css'],['receiver.js','js','text/javascript']]
  .map(([key,ext,type])=>[key,[type,readFileSync(new URL('receiver.'+ext,import.meta.url))]]));
const security={
  'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',
  'X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), display-capture=()',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
};

// Only single-frame, 8-bit RGBA canvas PNGs of the agreed dimensions.
// No files, model parts, arbitrary URLs or user-provided scripts are served.
function validPNG(data){
  if(data.length<57 || data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a' ||
    data.readUInt32BE(8)!==13 || data.toString('latin1',12,16)!=='IHDR')return false;
  const width=data.readUInt32BE(16),height=data.readUInt32BE(20);
  if(!width||width>620||!height||height>880||data[24]!==8||data[25]!==6||data[26]||data[27]||data[28])return false;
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

export function createBridge({port=18765,spawn=launch,command=desktopCommand(process.platform),idleMs=12000,startupMs=45000}={}){
  let active;
  function end(session=active){
    if(!session||session!==active)return;
    active=null;
    clearTimeout(session.startup);
    clearTimeout(session.timer);
    session.waiting?.writeHead(410).end();
    session.child?.kill();
  }
  function keepAlive(session){
    if(session.timer)session.timer.refresh();
    else{
      clearTimeout(session.startup);
      session.timer=setTimeout(()=>end(session),idleMs).unref();
    }
  }
  // A slow reader receives the newest image only. No queue or image history.
  function deliver(session){
    if(!session.waiting||!session.image)return;
    session.waiting.writeHead(200,{'Content-Type':'image/png'}).end(session.image);
    session.waiting=session.image=null;
  }
  async function open(origin,res){
    if(active)return res.writeHead(409).end();
    if(!desktopAvailable(command))return res.writeHead(503).end();
    const session=active={token:random(),prefix:'/output/'+random()+'/'};
    try{
      const child=session.child=spawn(...command,{stdio:['pipe','ignore','ignore']});
      child.once('exit',()=>{session.child=null;end(session);});
      child.stdin.on('error',()=>end(session));
      const started=await new Promise(resolve=>{
        child.once('error',()=>{end(session);resolve(false);});
        child.once('spawn',()=>resolve(true));
      });
      if(!started||active!==session||res.destroyed)throw Error();
      // The browser may still be uploading textures to its second GPU
      // context. Start the shorter idle watchdog only after the first PNG.
      session.startup=setTimeout(()=>end(session),startupMs).unref();
      child.stdin.end(origin+session.prefix+'\n');
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({token:session.token}));
    }catch{
      end(session);
      res.writeHead(503).end();
    }
  }
  function receive(req,res,origin){
    if(req.method!=='GET'||!active||!req.url.startsWith(active.prefix)||
      (req.headers.origin&&req.headers.origin!==origin))return res.writeHead(404).end();
    const key=req.url.slice(active.prefix.length);
    if(key==='frame'){
      const session=active;
      session.waiting?.writeHead(409).end();
      session.waiting=res;
      res.on('close',()=>{if(session.waiting===res)session.waiting=null;});
      return deliver(session);
    }
    const asset=assets.get(key);
    if(!asset)return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':asset[0]+'; charset=utf-8'}).end(asset[1]);
  }
  const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000},async(req,res)=>{
    for(const [key,value] of Object.entries(security))res.setHeader(key,value);
    const host='127.0.0.1:'+req.socket.localPort;
    const h=req.headers;
    if(h.host!==host||h.authorization||h.cookie)return res.writeHead(403).end();
    const origin='http://'+host;
    if(!routes.has(req.url))return receive(req,res,origin);
    if(h.origin!==studio)return res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin',studio);
    res.setHeader('Vary','Origin');
    if(req.method==='OPTIONS'){
      const keys=(h['access-control-request-headers']||'').toLowerCase().split(',').map(s=>s.trim());
      if(h['access-control-request-method']!=='POST'||!keys.includes('x-lunaria-overlay')||
          keys.some(k=>k!=='x-lunaria-overlay'&&k!=='content-type'))return res.writeHead(403).end();
      return res.writeHead(204,{'Access-Control-Allow-Methods':'POST',
        'Access-Control-Allow-Headers':'X-Lunaria-Overlay, Content-Type',
        'Access-Control-Allow-Private-Network':'true','Access-Control-Max-Age':'600'}).end();
    }
    if(req.method!=='POST')return res.writeHead(405).end();
    const token=h['x-lunaria-overlay'];
    if(!token)return res.writeHead(403).end();
    if(req.url!=='/overlay/frame'&&(h['transfer-encoding']||Number(h['content-length']||0)!==0))
      return res.writeHead(400).end();
    if(req.url==='/overlay/open')return token==='start'?open(origin,res):res.writeHead(403).end();
    const session=active;
    if(!session||token!==session.token)return res.writeHead(410).end();
    if(req.url==='/overlay/stop'){end(session);return res.writeHead(204).end();}
    if(h['content-type']!=='image/png'||h['content-encoding'])return res.writeHead(415).end();
    const max=3*1024*1024;
    if(Number(h['content-length'])>max)return res.writeHead(413).end();
    const chunks=[];
    let size=0;
    try{
      for await(const chunk of req){
        size+=chunk.length;
        if(size>max)return res.writeHead(413).end();
        chunks.push(chunk);
      }
    }catch{return res.writeHead(400).end();}
    if(active!==session)return res.writeHead(410).end();
    const image=Buffer.concat(chunks,size);
    if(!validPNG(image))return res.writeHead(400).end();
    keepAlive(session);
    session.image=image;
    deliver(session);
    res.writeHead(204).end();
  });
  server.on('close',()=>end());
  return {server,listen:callback=>server.listen(port,'127.0.0.1',callback),end};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const bridge=createBridge();
  process.once('exit',()=>bridge.end());
  for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.once(signal,()=>process.exit(0));
  bridge.server.on('error',()=>{
    console.error('투명 창 연결을 시작할 수 없어요. 이미 실행 중인지 확인하세요.');
    process.exitCode=1;
  });
  bridge.listen(()=>console.log('루나리아 투명 창 준비 완료 · 스튜디오에서 “다른 화면에 띄우기”를 누르세요. 종료하려면 Control+C를 누르세요.'));
}
