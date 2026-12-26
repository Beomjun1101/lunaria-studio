// Local companion for the hosted studio. Only the rendered transparent
// canvas crosses this boundary. The native viewer never gets a login cookie.
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {spawn as launch} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {createPortrait,receiverHeaders} from './portrait.mjs';
import {desktopAvailable,desktopCommand} from './runtime.mjs';

const studio='https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site';
const random=()=>randomBytes(32).toString('hex');
const routes=new Set(['/overlay/open','/overlay/frame','/overlay/stop','/overlay/status','/overlay/ticks','/overlay/keys']);

// The hidden studio may lose both requestAnimationFrame and timer callbacks.
// A pulse has no payload besides a newline. It never renews the session:
// only accepted PNGs can keep a window alive.
function streamTicks(session,res){
  session.ticks?.end();
  session.ticks=res;
  res.socket.setNoDelay(true);
  res.writeHead(200,{'Content-Type':'application/octet-stream'});
  const period=1000/32;
  let timer,next=performance.now();
  function pulse(){
    if(res.destroyed||res.writableEnded||session.ticks!==res)return;
    const now=performance.now();
    if(now>=next){
      if(!res.writableNeedDrain)res.write('\n');
      next+=(1+Math.floor((now-next)/period))*period;
    }
    timer=setTimeout(pulse,Math.max(1,Math.ceil(next-performance.now()))).unref();
  }
  res.once('close',()=>{
    clearTimeout(timer);
    if(session.ticks===res)session.ticks=null;
  });
  pulse();
}

export function createBridge({port=18765,spawn=launch,command=desktopCommand(process.platform),idleMs=12000,startupMs=45000,onWindow=()=>{},preview,hotkeyProgram,resumeMs=preview?90000:0}={}){
  let active;
  function end(session=active){
    if(!session||session!==active)return;
    active=null;
    clearTimeout(session.startup);
    clearTimeout(session.timer);
    clearTimeout(session.grace);
    session.ticks?.end();
    session.stopKeys?.();
    session.portrait?.close();
    preview?.clear();
    session.child?.kill();
    if(session.portrait)onWindow(false);
  }
  // Backgrounding the studio during a game can stall the writer. Clear
  // both displays and release shortcuts on the original idle deadline.
  // Only a freshly validated upload can resume the same live window.
  function idle(session){
    if(active!==session)return;
    if(!preview||!resumeMs)return end(session);
    session.timer=null;
    session.grace=setTimeout(()=>end(session),resumeMs).unref();
    session.stopKeys?.();
    session.portrait.pause();
    preview.clear();
    session.obsAtOpen=preview.stats?.painted;
  }
  function keepAlive(session){
    if(session.timer)session.timer.refresh();
    else{
      clearTimeout(session.startup);
      clearTimeout(session.grace);
      session.grace=null;
      session.timer=setTimeout(()=>idle(session),idleMs).unref();
    }
  }
  async function open(origin,res){
    // A freshly opened studio takes priority over a suspended tab.
    if(active?.grace)end();
    if(active)return res.writeHead(409).end();
    if(!desktopAvailable(command))return res.writeHead(503).end();
    // OBS is an independent sink. Record the count at open so that a
    // previous session's successful draw cannot confirm this new one.
    const session=active={token:random(),obsAtOpen:preview?.stats?.painted};
    try{
      // The Mac OBS companion can decode the transparent portrait directly
      // into a layer, avoiding a second browser and per-frame canvas copies.
      const [program,args]=command;
      const native=preview&&process.platform==='darwin'&&program.endsWith('/LunariaOverlay');
      const child=session.child=spawn(program,native?[...args,'--native-frames']:args,
        {stdio:['pipe','ignore','ignore']});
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
      session.portrait=createPortrait(origin,child,preview?.publish);
      onWindow(true);
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({
        token:session.token,layout:1,receiver:2,confirmPaint:true,ticks:1,resumeMs:preview?resumeMs:0
      }));
    }catch{
      end(session);
      res.writeHead(503).end();
    }
  }
  const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000},async(req,res)=>{
    for(const [key,value] of Object.entries(receiverHeaders))res.setHeader(key,value);
    const host='127.0.0.1:'+req.socket.localPort;
    const h=req.headers;
    if(h.host!==host||h.authorization||h.cookie)return res.writeHead(403).end();
    const origin='http://'+host;
    if(!routes.has(req.url)){
      if(preview&&req.url.startsWith(preview.path))return preview.receive(req,res,origin);
      if(!active?.portrait)return res.writeHead(404).end();
      return active.portrait.receive(req,res);
    }
    if(h.origin!==studio)return res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin',studio);
    res.setHeader('Vary','Origin');
    const keysRoute=req.url==='/overlay/keys';
    if(req.method==='OPTIONS'){
      const keys=(h['access-control-request-headers']||'').toLowerCase().split(',').map(s=>s.trim());
      const allowed=keysRoute?'X-Lunaria-Overlay, Content-Type, X-Lunaria-Keys':'X-Lunaria-Overlay, Content-Type, X-Lunaria-Layout';
      const names=allowed.toLowerCase().split(', ');
      if(h['access-control-request-method']!=='POST'||!keys.includes('x-lunaria-overlay')||
          keys.some(k=>!names.includes(k)))return res.writeHead(403).end();
      return res.writeHead(204,{'Access-Control-Allow-Methods':'POST',
        'Access-Control-Allow-Headers':allowed,
        'Access-Control-Allow-Private-Network':'true','Access-Control-Max-Age':'600'}).end();
    }
    if(req.method!=='POST')return res.writeHead(405).end();
    if(!keysRoute&&h['x-lunaria-keys']!==undefined)return res.writeHead(400).end();
    const token=h['x-lunaria-overlay'];
    if(!token)return res.writeHead(403).end();
    if(req.url!=='/overlay/frame'&&(h['transfer-encoding']||Number(h['content-length']||0)!==0))
      return res.writeHead(400).end();
    // Read-only probe for opted-in studios. It never launches a window or
    // modifies login items, creates tokens or keeps a session alive.
    if(req.url==='/overlay/status'){
      if(token!=='check')return res.writeHead(403).end();
      res.setHeader('Access-Control-Expose-Headers','X-Lunaria-Standby');
      res.setHeader('X-Lunaria-Standby','1');
      return res.writeHead(active&&!active.grace?409:desktopAvailable(command)?204:503).end();
    }
    if(req.url==='/overlay/open')return token==='start'?open(origin,res):res.writeHead(403).end();
    const session=active;
    if(!session||token!==session.token)return res.writeHead(410).end();
    if(req.url==='/overlay/stop'){end(session);return res.writeHead(204).end();}
    if(req.url==='/overlay/ticks')return streamTicks(session,res);
    if(keysRoute){
      // Only the active OBS studio writer can opt in. A key stream cannot
      // open or renew a session and never goes to the OBS reader.
      if(!preview)return res.writeHead(503).end();
      try{
        const {streamHotkeys}=await import('./hotkeys.mjs');
        if(active!==session||res.destroyed)return res.writeHead(410).end();
        if(session.grace)return res.writeHead(503).end();
        return streamHotkeys(session,res,h['x-lunaria-keys'],spawn,hotkeyProgram);
      }catch{return res.writeHead(503).end();}
    }
    const status=await session.portrait.accept(h,req);
    if(status===204&&active===session){
      const resumed=!!session.grace;
      const first=!session.timer&&!resumed;
      keepAlive(session);
      // The reader acknowledges its actual draw on the next GET. Give
      // that GET a chance to confirm even a one-frame start. Never gate
      // later uploads on the renderer, including during a slow boot.
      if(first)await session.portrait.waitForPaint(Math.min(80,idleMs/2));
      if(active!==session)return res.writeHead(410).end();
      const expose=['X-Overlay-Ready'];
      if(resumed)expose.push('X-Overlay-Resumed');
      if(preview?.display){
        const {fps,age}=preview.display();
        res.setHeader('X-Lunaria-OBS',fps+','+(Number.isFinite(age)?age:-1));
        expose.push('X-Lunaria-OBS');
      }
      res.setHeader('Access-Control-Expose-Headers',expose.join(', '));
      if(resumed)res.setHeader('X-Overlay-Resumed','1');
      // The browser cancels an unconfirmed output after 12 seconds.
      // Keep it alive if either sink has acknowledged an actual paint.
      // The OBS player only advances this counter for a delivered frame.
      const obsPainted=preview?.stats?.painted>session.obsAtOpen;
      res.setHeader('X-Overlay-Ready',session.portrait.painted||obsPainted?'1':'0');
    }
    res.writeHead(status).end();
  });
  server.on('close',()=>end());
  return {server,listen:callback=>server.listen(port,'127.0.0.1',callback),end};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let preview;
  if(process.argv.includes('--obs')){
    const {createObsPreview}=await import('./obs-preview.mjs');
    const {readFileSync}=await import('node:fs');
    preview=createObsPreview(readFileSync(new URL('../.local/obs.key',import.meta.url),'utf8').trim());
    if(process.argv.includes('--stats')){
      let before={...preview.stats},last=Date.now();
      setInterval(()=>{
        const now=Date.now(),dt=(now-last)/1000;
        console.log('FPS',...Object.keys(before).map(k=>((preview.stats[k]-before[k])/dt).toFixed(1)),
          'mean relay to OBS draw ack ms',preview.timing()?.toFixed(1)??'-');
        before={...preview.stats};last=now;
      },3000).unref();
    }
  }
  const bridge=createBridge({preview,onWindow:open=>{
    if(process.env.LUNARIA_STANDBY==='1')console.log(open?'LUNARIA_OVERLAY_OPEN':'LUNARIA_OVERLAY_CLOSED');
  }});
  process.once('exit',()=>bridge.end());
  for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.once(signal,()=>process.exit(0));
  if(process.env.LUNARIA_STANDBY==='1'){
    // The menu process owns this pipe. Never outlive it after a crash.
    process.stdin.once('end',()=>process.exit(0));
    process.stdin.resume();
  }
  bridge.server.on('error',()=>{
    console.error('투명 창 연결을 시작할 수 없어요. 이미 실행 중인지 확인하세요.');
    process.stdin.pause();
    process.exitCode=1;
  });
  bridge.listen(()=>console.log('루나리아 투명 창 준비 완료 · 스튜디오 하단에서 “화면에 띄우기”를 누르세요. 종료하려면 Control+C를 누르세요.'));
}
