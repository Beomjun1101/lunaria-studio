import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';

// This receiver is opt-in from the local process only. An OBS scene
// gets a separate read-only address, never the studio or desktop keys.
const player=readFileSync(new URL('./obs-player.js',import.meta.url));
const page='<!doctype html><html lang="ko"><meta charset="utf-8">'+
  '<title>Lunaria · 아바타 전용</title><link rel="stylesheet" href="view.css">'+
  '<body><canvas width="1920" height="1080"></canvas><script src="view.js"></script></body></html>';
const styles='html,body,canvas{display:block;width:100%;height:100%;margin:0;overflow:hidden;background:transparent}';

export function createObsPreview(key=randomBytes(32).toString('hex')){
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('Invalid OBS preview address');
  const path='/obs/'+key+'/';
  let latest,waiting,seq=0,expiry,lastPainted=0,deliveredSeq=0,deliveredAt=0;
  const stats={received:0,delivered:0,painted:0};
  // One second of draw acknowledgements only, bounded even if the
  // producer misbehaves. Delivery, polling and decoding are not paints.
  const paints=[];
  function display(now=performance.now()){
    const last=paints.at(-1);
    let fps=0;
    for(let i=paints.length-1;i>=0&&now-paints[i]<1000;i--)fps++;
    return {fps,age:last===undefined?Infinity:Math.max(0,Math.round(now-last))};
  }
  // The player's next read acknowledges its previous draw. Keep only
  // aggregate timings, never historical frames or a client identifier.
  let samples=0,totalMs=0;
  function timing(){
    const mean=samples?totalMs/samples:null;
    samples=totalMs=0;
    return mean;
  }
  function send(status,idle=false){
    if(!waiting)return;
    const res=waiting;
    waiting=null;
    clearTimeout(expiry);
    if(status!==200)return res.writeHead(status,idle?{'X-Lunaria-Idle':'1'}:{}).end();
    stats.delivered++;
    deliveredSeq=seq;
    deliveredAt=latest.time;
    res.writeHead(200,{'Content-Type':'image/png','X-Frame':String(seq),
      'X-Layout':latest.layout}).end(latest.data);
  }
  function publish(data,layout){
    latest={data,layout,time:performance.now()};
    seq++;stats.received++;
    send(200);
  }
  function clear(){
    latest=null;
    paints.length=0;
    deliveredSeq=0;
    seq++;
    send(204);
  }
  function receive(req,res,origin){
    const h=req.headers;
    if(req.method!=='GET'||!req.url.startsWith(path)||h.cookie||h.authorization||
       (h.origin&&h.origin!==origin))return res.writeHead(404).end();
    switch(req.url.slice(path.length)){
      case '':return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(page);
      case 'view.css':return res.writeHead(200,{'Content-Type':'text/css'}).end(styles);
      case 'view.js':return res.writeHead(200,{'Content-Type':'text/javascript'}).end(player);
      case 'frame':{
        if(waiting)return res.writeHead(409).end();
        waiting=res;
        res.on('close',()=>{if(waiting===res){waiting=null;clearTimeout(expiry);}});
        const prev=Number(h['x-last-frame']);
        const poll=h['x-lunaria-poll']==='1';
        // A frame can have been received but discarded by the decoder.
        // Avoid resending it, without reporting it as a successful draw.
        const seen=poll?Number(h['x-read-frame']):prev;
        if(prev>lastPainted&&prev===deliveredSeq){
          stats.painted++;
          lastPainted=prev;
          const now=performance.now();
          paints.push(now);
          if(paints.length>64)paints.shift();
          samples++;
          totalMs+=now-deliveredAt;
        }
        // Match the encoder freshness budget on a reader restart. Keep a
        // good draw visible but don't send an expired pose to a new reader.
        if(latest&&seq!==prev&&seq!==seen&&performance.now()-latest.time<(poll?250:650))return send(200);
        // Stop may have landed during a decode, with no pending reader.
        if(!latest&&poll&&(seen>0||prev>0))return send(204);
        expiry=setTimeout(()=>send(204,poll&&!!latest),1150);
        return;
      }
      default:return res.writeHead(404).end();
    }
  }
  return {path,publish,receive,clear,stats,timing,display};
}
