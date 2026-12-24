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
async function launch(workArea,url=source,{platform='win32',env={},keyAvailable=true,initialLayout}={}){
  const input=new EventEmitter(),result={workArea,shortcuts:new Map(),ignored:false};
  const web=new EventEmitter();
  web.setWindowOpenHandler=()=>{};
  input.close=()=>{result.inputClosed=true;};
  result.send=data=>input.emit('line',typeof data==='string'?data:JSON.stringify(data));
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
  if(initialLayout)result.send(initialLayout);
  await new Promise(setImmediate);
  return result;
}

const area={x:0,y:0,width:1920,height:1080};
const restore=result=>result.menu.find(item=>item.label==='스튜디오 위치로 복원').click();

test('Legacy URL-only overlay stays transparent and the studio alone controls size',async()=>{
  const result=await launch(area),win=result.window;
  const initial={x:1533,y:605,width:337,height:475};
  assert.deepEqual(win.getBounds(),initial);
  assert.equal(result.level,'status');
  assert.equal(result.options.transparent,true);
  assert.equal(result.options.backgroundColor,'#00000000');
  assert.equal(result.options.frame,false);
  assert.equal(result.options.resizable,false);
  assert.equal(result.options.hasShadow,false);
  assert.ok(!result.menu.some(item=>['크게','작게'].includes(item.label)));
  for(const key of ['-','=','+','0'])win.webContents.emit('before-input-event',{}, {type:'keyDown',key});
  win.webContents.emit('input-event',{}, {type:'mouseWheel',deltaY:1});
  assert.deepEqual(win.getBounds(),initial);
  win.setBounds({...initial,x:32,y:110});
  restore(result);
  assert.deepEqual(win.getBounds(),initial);
});

test('Layout in the first pipe write and later studio edits use the crop centre and exact scale',async()=>{
  const first={x:.25,y:.3,w:.15,h:.25,aspect:16/9};
  const result=await launch(area,source,{initialLayout:first}),win=result.window;
  assert.ok(!result.inputClosed);
  assert.deepEqual(win.getBounds(),{x:480,y:324,width:288,height:270});
  // A small crop remains below the old 160-pixel minimum.
  const next={x:.6,y:.8,w:.05,h:.1,aspect:16/9};
  result.send(next);
  const expected={x:1152,y:864,width:96,height:108};
  assert.deepEqual(win.getBounds(),expected);
  const dragged={...expected,x:54,y:282};
  win.setBounds(dragged);
  win.emit('move');
  result.send({...next});
  win.webContents.emit('input-event',{}, {type:'mouseWheel',deltaY:-1});
  win.webContents.emit('before-input-event',{}, {type:'keyDown',key:'+'});
  assert.deepEqual(win.getBounds(),dragged);
  restore(result);
  assert.deepEqual(win.getBounds(),expected);
  win.setBounds(dragged);
  result.send({...next,x:.15,y:.1,h:.25,w:.125});
  assert.deepEqual(win.getBounds(),{x:288,y:108,width:240,height:270});
});

test('Dragging to a different monitor retains the centre and fits without distorting a wide crop',async()=>{
  const result=await launch(area),win=result.window;
  result.send({x:.25,y:.25,w:.25,h:.25,aspect:1.6});
  result.workArea={x:-1200,y:-100,width:1200,height:900};
  win.setBounds({x:-960,y:220,width:432,height:270});
  win.emit('move');
  assert.deepEqual(win.getBounds(),{x:-924,y:243,width:360,height:225});
  restore(result);
  assert.deepEqual(win.getBounds(),{x:-930,y:125,width:360,height:225});
  // Source 16:9 on a portrait display: fit width, then clamp bottom.
  result.workArea={x:-900,y:-200,width:900,height:1600};
  result.send({x:.25,y:.25,w:.75,h:.75,aspect:16/9});
  assert.deepEqual(win.getBounds(),{x:-900,y:547,width:900,height:506});
  result.send({x:.8,y:.9,w:.2,h:.1,aspect:1.75});
  assert.deepEqual(win.getBounds(),{x:-560,y:1240,width:560,height:160});
});

test('Only a strict normalized layout can follow the single launch URL',async()=>{
  const result=await launch(area),win=result.window;
  const good={x:.25,y:.25,w:.25,h:.25,aspect:16/9};
  result.send(good);
  const before=win.getBounds();
  for(const patch of [{x:true},{y:'0.1'},{w:-1},{h:0},{x:.78},{y:.78},{aspect:0},
    {aspect:10.01},{x:null},{y:1.000002},{extra:1},{aspect:undefined}]){
    result.send({...good,...patch});
  }
  for(const line of ['{',source.replace('8765','9704'),'null','[1,2,3,4,5]',' '.repeat(520)+JSON.stringify({...good,x:.1})]){
    result.send(line);
  }
  assert.deepEqual(win.getBounds(),before);
  assert.equal(result.url,source+'#desktop');
  result.send({...good,x:.5});
  assert.equal(win.getBounds().x,960);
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
