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
async function launch(workArea,url=source,{platform='win32',env={},keyAvailable=true}={}){
  const input=new EventEmitter(),result={workArea,shortcuts:new Map(),ignored:false};
  const web=new EventEmitter();
  web.setWindowOpenHandler=()=>{};
  input.close=()=>{};
  const session={
    setPermissionCheckHandler(){},setPermissionRequestHandler(){},
    webRequest:{onBeforeRequest(handler){result.check=handler;}}
  };
  const electron={
    app:{enableSandbox(){},whenReady(){},exit(code){result.exitCode=code;},quit(){result.closed=true;}},
    globalShortcut:{
      register(key,listener){
        if(keyAvailable)result.shortcuts.set(key,listener);
        return keyAvailable;
      },
      unregister(key){result.shortcuts.delete(key);}
    },
    dialog:{showMessageBox(_win,options){result.warning=options;}},
    session:{fromPartition:()=>session},
    BrowserWindow:class extends EventEmitter {
      constructor(options){
        super();
        result.window=this;
        result.options=options;
        this.webContents=web;
        this.setBounds(options);
      }
      setBounds({x,y,width,height}){this.frame={x,y,width,height};}
      setAlwaysOnTop(flag,level){result.level=flag&&level;}
      setVisibleOnAllWorkspaces(flag){result.allWorkspaces=flag;}
      setIgnoreMouseEvents(flag){result.ignored=flag;}
      getBounds(){return this.frame;}
      loadURL(value){result.url=value;}
    },
    screen:{getPrimaryDisplay:()=>result,getDisplayMatching:()=>result},
    Menu:{buildFromTemplate(entries){result.menu=entries;}}
  };
  runInNewContext(desktop,{process:{stdin:input,platform,env},require:name=>
    name==='electron'?electron:name==='node:readline'?{createInterface:()=>input}:require(name)});
  input.emit('line',url);
  await new Promise(setImmediate);
  return result;
}

test('Native overlay opens bottom right, keeps the portrait ratio and resets on the current monitor',async()=>{
  const result=await launch({x:0,y:0,width:1920,height:1080});
  const win=result.window;
  assert.deepEqual(win.getBounds(),{x:1533,y:605,width:337,height:475});
  assert.equal(result.level,'status');
  assert.equal(result.options.transparent,true);
  assert.equal(result.options.backgroundColor,'#00000000');
  assert.equal(result.options.frame,false);
  assert.equal(result.options.hasShadow,false);
  const area=result.workArea={x:-1440,y:28,width:1440,height:848};
  win.setBounds({x:-1440,y:28,width:271,height:381});
  for(let i=0;i<18;i++)win.webContents.emit('input-event',{}, {type:'mouseWheel',deltaY:1});
  const {x,y,width,height}=win.getBounds();
  assert.equal(height,848);
  assert.equal(width,Math.round(height*.71));
  assert.ok(x>=area.x&&x+width<=area.x+area.width&&y===area.y);
  result.menu.find(item=>item.label==='위치와 크기 초기화').click();
  assert.deepEqual(win.getBounds(),{x:-302,y:503,width:265,height:373});
});

test('Click-through requires a working recovery key and releases it on unlock or close',async()=>{
  const area={x:0,y:0,width:1280,height:720};
  const lock=result=>result.menu.find(item=>item.label?.startsWith('마우스 클릭 통과'));
  for(const platform of ['win32','linux']){
    const result=await launch(area,source,{platform});
    if(platform==='linux')assert.equal(result.allWorkspaces,true);
    assert.equal(result.ignored,false);
    assert.equal(result.shortcuts.size,0);
    lock(result).click();
    assert.equal(result.ignored,true);
    result.shortcuts.get('Ctrl+Shift+F8')();
    assert.equal(result.ignored,false);
    assert.equal(result.shortcuts.size,0);
    lock(result).click();
    result.window.emit('closed');
    assert.equal(result.shortcuts.size,0);
    assert.equal(result.closed,true);
  }
  const occupied=await launch(area,source,{keyAvailable:false});
  lock(occupied).click();
  assert.equal(occupied.ignored,false);
  assert.equal(occupied.warning.type,'warning');
  const wayland=await launch(area,source,{platform:'linux',env:{WAYLAND_DISPLAY:'wayland-0'}});
  assert.equal(lock(wayland),undefined);
});

test('Desktop marker is added after validation without changing the session asset scope',async()=>{
  const result=await launch({x:0,y:0,width:1280,height:720});
  assert.equal(result.url,source+'#desktop');
  const blocked=url=>{let stopped;result.check({url},({cancel})=>{stopped=cancel;});return stopped;};
  assert.equal(blocked(source+'studio/overlay.js'),false);
  assert.equal(blocked(source.replace('a'.repeat(64),'b'.repeat(64))),true);
  assert.equal((await launch(result.workArea,source+'#desktop')).exitCode,1);
});
