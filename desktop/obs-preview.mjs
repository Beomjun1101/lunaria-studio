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
  let latest,waiting,seq=0,expiry,lastPainted=0;
  const stats={received:0,delivered:0,painted:0};
  function send(status){
    if(!waiting)return;
    const res=waiting;
    waiting=null;
    clearTimeout(expiry);
    if(status!==200)return res.writeHead(status).end();
    stats.delivered++;
    res.writeHead(200,{'Content-Type':'image/png','X-Frame':String(seq),
      'X-Layout':latest.layout}).end(latest.data);
  }
  function publish(data,layout){
    latest={data,layout,time:Date.now()};
    seq++;stats.received++;
    send(200);
  }
  function clear(){
    latest=null;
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
        if(prev>lastPainted&&prev<=seq){stats.painted++;lastPainted=prev;}
        if(latest&&seq!==prev&&Date.now()-latest.time<650)return send(200);
        expiry=setTimeout(()=>send(204),1150);
        return;
      }
      default:return res.writeHead(404).end();
    }
  }
  return {path,publish,receive,clear,stats};
}
