import {accessSync,constants,lstatSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

function localHelper(){
  if(process.platform!=='darwin')return null;
  const dir=new URL('../.local/',import.meta.url);
  const file=new URL('Hotkeys',dir);
  try{
    if(!lstatSync(dir).isDirectory()||!lstatSync(file).isFile())return null;
    accessSync(file,constants.X_OK);
    return fileURLToPath(file);
  }catch{return null;}
}

// The helper reports only its successfully registered hotkey IDs. Do not
// forward unrecognized lines or grant a reader a superset of its request.
function unique(keys){
  return new Set(keys).size===keys.length;
}
export function streamHotkeys(session,res,request,spawn,program=localHelper()){
  const match=/^(chord|plain):([A-Z0-9]{1,36})$/.exec(request);
  if(!match||!unique(match[2])||(match[1]==='plain'&&match[2].length>12))
    return res.writeHead(400).end();
  if(!program)return res.writeHead(503).end();
  const [,mode,keys]=match;
  session.stopKeys?.();
  let child,registered,buffer='';
  const held=new Set();
  const timeout=setTimeout(stop,5000).unref();
  session.stopKeys=stop;
  function stop(){
    if(session.stopKeys!==stop)return;
    session.stopKeys=null;
    clearTimeout(timeout);
    child?.stdin?.end();
    child?.kill();
    if(!res.destroyed&&!res.writableEnded){
      if(!res.headersSent)res.writeHead(503);
      res.end();
    }
  }
  function line(value){
    if(!registered){
      const ready=/^ready(?: ([A-Z0-9]{0,36}))?$/.exec(value);
      const actual=ready?.[1]??'';
      if(!ready||!unique(actual)||[...actual].some(k=>!keys.includes(k)))return stop();
      registered=new Set(actual);
      clearTimeout(timeout);
      res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});
      res.write('ready '+actual+'\n');
      if(!actual)stop();
      return;
    }
    const key=value[1];
    if(!/^[+-][A-Z0-9]$/.test(value)||!registered.has(key))return;
    const down=value[0]==='+';
    if(held.has(key)===down)return;
    if(down)held.add(key);else held.delete(key);
    // If the reader stalls, release the registrations rather than queueing
    // stale commands or silently dropping the release of a held gesture.
    if(!res.write(value+'\n'))stop();
  }
  res.once('close',stop);
  res.socket.setNoDelay(true);
  try{
    // Keep stdin open so the helper can also release its registrations
    // when the bridge itself terminates unexpectedly.
    child=spawn(program,[keys,mode],{stdio:['pipe','pipe','ignore']});
    child.once('error',stop);
    child.once('close',stop);
    child.stdin.once('error',stop);
    child.stdout.once('error',stop);
    child.stdout.once('end',stop);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      if(session.stopKeys!==stop)return;
      buffer+=chunk;
      let n;
      while(session.stopKeys===stop&&(n=buffer.indexOf('\n'))!==-1){
        line(buffer.slice(0,n));
        buffer=buffer.slice(n+1);
      }
      if(buffer.length>42)stop();
    });
  }catch{stop();}
}
