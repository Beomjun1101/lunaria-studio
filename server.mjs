import {studioEdition} from './revision.mjs';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {outputService} from './output.mjs';
import {createGate} from './auth.mjs';
const port=Number(process.env.PORT||8765);
const host='127.0.0.1:'+port;
const url='http://'+host;
const gate=createGate(url);
const broadcast=outputService(url);
process.on('exit',broadcast.end);
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{broadcast.end();process.exit(0);});
const assets=/^\/(?:index\.html|entry\.css|studio\/[a-z-]+\.(?:js|css|png)|runtime\/(?:wasm\/)?[a-z_]+\.(?:js|mjs|wasm|task))$/;
async function load(path){
  if(path==='/index.html')return (await studioEdition()).page;
  if(!assets.test(path))return null;
  return readFile(new URL('.'+path,import.meta.url)).catch(()=>null);
}
const server=createServer({maxHeaderSize:16384,requestTimeout:12000,headersTimeout:8000},async(req,res)=>{
  if(req.headers.host!==host || !req.url.startsWith('/') || req.url.startsWith('//')){
    res.writeHead(403).end();return;
  }
  try{
    if(req.url.startsWith('/output/'))return await broadcast.output(req,res);
    const control=req.url.startsWith('/broadcast/');
    const init={method:req.method,headers:req.headers};
    // Authenticate the portrait writer before reading any PNG bytes. Keep
    // the much smaller limits on pose, login and other JSON requests.
    const portrait=req.url==='/broadcast/portrait';
    if(req.method==='POST'&&!portrait){
      const chunks=[];
      let total=0;
      for await(const piece of req){
        if((total+=piece.length)>(control?12288:2048)){res.writeHead(413).end();return;}
        chunks.push(piece);
      }
      init.body=Buffer.concat(chunks);
    }
    const request=new Request(url+req.url,init);
    const owner=gate.keyOf(request);
    let reply;
    if(control){
      const session=gate.sessionOf(request);
      reply=await broadcast.control(request,{status:session?204:401},portrait?req:JSON.parse(init.body?.toString()||'{}'),session?.model,owner);
    }else {
      reply=await gate.handle(request,load);
      if(owner && (reply.status===303 || (new URL(request.url).pathname==='/logout'&&reply.status===204)))broadcast.logout(owner);
    }
    if(req.url==='/session'&&reply.status===204)res.setHeader('X-Studio-Version',(await studioEdition()).version);
    res.writeHead(reply.status,Object.fromEntries(reply.headers));
    res.end(Buffer.from(await reply.arrayBuffer()));
  }catch{res.writeHead(400).end();}
});
server.on('error',()=>{console.error('로컬 주소를 열 수 없어요. 이미 켜진 스튜디오가 있는지 확인하세요.');process.exitCode=1;});
server.listen(port,'127.0.0.1',()=>{
  console.log('Lunaria  '+url+'/  ·  종료하려면 Control+C');
  if(process.argv.includes('--open')){
    const opener=process.platform==='darwin'?'open':process.platform==='win32'?'explorer.exe':'xdg-open';
    spawn(opener,[url+'/'],{stdio:'ignore'}).on('error',()=>console.log(url+'/'));
  }
});
