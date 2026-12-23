import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';

// Run the desktop entry point with display geometry only. No actual window,
// frame stream or installed Electron runtime is needed for these tests.
const desktop=readFileSync(new URL('../desktop/overlay.cjs',import.meta.url),'utf8');
const require=createRequire(import.meta.url);
const source='http://127.0.0.1:8765/output/'+'a'.repeat(64)+'/';
async function launch(workArea,url=source){
  const input=new EventEmitter(),result={workArea};
  const web=new EventEmitter();
  web.setWindowOpenHandler=()=>{};
  input.close=()=>{};
  const session={
    setPermissionCheckHandler(){},setPermissionRequestHandler(){},
    webRequest:{onBeforeRequest(handler){result.check=handler;}}
  };
  const electron={
    app:{enableSandbox(){},whenReady(){},exit(code){result.exitCode=code;}},
    session:{fromPartition:()=>session},
    BrowserWindow:class extends EventEmitter {
      constructor(options){
        super();
        result.window=this;
        this.webContents=web;
        this.setBounds(options);
      }
      setBounds({x,y,width,height}){this.frame={x,y,width,height};}
      getBounds(){return this.frame;}
      loadURL(value){result.url=value;}
    },
    screen:{getPrimaryDisplay:()=>result,getDisplayMatching:()=>result},
    Menu:{buildFromTemplate(entries){result.menu=entries;}}
  };
  runInNewContext(desktop,{process:{stdin:input},require:name=>
    name==='electron'?electron:name==='node:readline'?{createInterface:()=>input}:require(name)});
  input.emit('line',url);
  await new Promise(setImmediate);
  return result;
}

test('Native overlay opens bottom right, keeps the portrait ratio and resets on the current monitor',async()=>{
  const result=await launch({x:0,y:0,width:1920,height:1080});
  const win=result.window;
  assert.deepEqual(win.getBounds(),{x:1630,y:699,width:271,height:381});
  const area=result.workArea={x:-1440,y:28,width:1440,height:848};
  win.setBounds({x:-1440,y:28,width:271,height:381});
  for(let i=0;i<18;i++)win.webContents.emit('input-event',{}, {type:'mouseWheel',deltaY:1});
  const {x,y,width,height}=win.getBounds();
  assert.equal(height,848);
  assert.equal(width,Math.round(height*.71));
  assert.ok(x>=area.x&&x+width<=area.x+area.width&&y===area.y);
  result.menu.find(item=>item.label==='위치와 크기 초기화').click();
  assert.deepEqual(win.getBounds(),{x:-226,y:577,width:212,height:299});
});

test('Desktop marker is added after validation without changing the session asset scope',async()=>{
  const result=await launch({x:0,y:0,width:1280,height:720});
  assert.equal(result.url,source+'#desktop');
  const blocked=url=>{let stopped;result.check({url},({cancel})=>{stopped=cancel;});return stopped;};
  assert.equal(blocked(source+'studio/overlay.js'),false);
  assert.equal(blocked(source.replace('a'.repeat(64),'b'.repeat(64))),true);
  assert.equal((await launch(result.workArea,source+'#desktop')).exitCode,1);
});
