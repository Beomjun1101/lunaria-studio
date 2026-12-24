const {app,BrowserWindow,Menu,session,screen,globalShortcut,dialog}=require('electron');
const {createInterface}=require('node:readline');

const aspect=.71;
function initialBounds(area){
  const margin=Math.round(area.width*.026);
  const height=Math.round(Math.min(area.height*.44,(area.width-margin)/aspect));
  const width=Math.min(area.width-margin,Math.round(height*aspect));
  return {x:area.x+area.width-margin-width,y:area.y+area.height-height,width,height};
}

// Geometry uses the centre of the studio crop in normalized, top-left
// coordinates. Its physical aspect comes from the source stage, even if
// the destination screen is a different shape.
function readLayout(line){
  if(line.length>512)return;
  let rect;
  try{rect=JSON.parse(line);}catch{return;}
  if(!rect||typeof rect!=='object'||Object.keys(rect).length!==5)return;
  const {x,y,w,h,aspect}=rect;
  if(![x,y,w,h,aspect].every(Number.isFinite)||x<0||x>1||y<0||y>1||
      w<=0||w>1||h<=0||h>1||x+w>1.00001||y+h>1.00001||aspect<.1||aspect>10)return;
  return {x,y,w,h,aspect};
}
function boundsFor(area,rect){
  if(!rect)return initialBounds(area);
  const unit=Math.min(area.height,area.width/(rect.w*rect.aspect));
  const width=Math.max(1,Math.round(rect.w*rect.aspect*unit));
  const height=Math.max(1,Math.round(rect.h*unit));
  const x=Math.round((rect.x+rect.w/2)*area.width-width/2);
  const y=Math.round((rect.y+rect.h/2)*area.height-height/2);
  return {x:area.x+Math.max(0,Math.min(area.width-width,x)),
    y:area.y+Math.max(0,Math.min(area.height-height,y)),width,height};
}

const coreURL='https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js';
const input=createInterface({input:process.stdin,terminal:false});
let floating,layout,workSize;
function applyLayout(screenChange=false){
  if(!floating)return;
  const current=floating.getBounds();
  const area=screen.getDisplayMatching(current).workArea;
  if(screenChange&&area.width===workSize.width&&area.height===workSize.height)return;
  workSize={width:area.width,height:area.height};
  const bounds=boundsFor(area,layout);
  if(screenChange){
    // A drag across monitors should not snap the window back to the old
    // position. Only the studio controls its size on the destination.
    const x=Math.round(current.x+(current.width-bounds.width)/2);
    const y=Math.round(current.y+(current.height-bounds.height)/2);
    bounds.x=Math.max(area.x,Math.min(area.x+area.width-bounds.width,x));
    bounds.y=Math.max(area.y,Math.min(area.y+area.height-bounds.height,y));
  }
  floating.setBounds(bounds);
}
// Register one listener before waiting for Electron. A layout sent in the
// same pipe write as the URL must be remembered for the initial frame.
const source=new Promise((resolve,reject)=>{
  let first=true;
  input.on('line',line=>{
    if(first){
      first=false;
      if(!/^http:\/\/127\.0\.0\.1:\d{1,5}\/output\/[a-f0-9]{64}\/$/.test(line))return reject(Error('Invalid address'));
      return resolve(line);
    }
    const next=readLayout(line);
    if(!next||(layout&&Object.keys(next).every(k=>next[k]===layout[k])))return;
    layout=next;
    applyLayout();
  });
  input.once('close',()=>{if(first)reject(Error('Missing address'));});
});
app.enableSandbox();
Promise.all([source,app.whenReady()]).then(([url])=>{
  const ses=session.fromPartition('lunaria-overlay',{cache:false});
  ses.setPermissionRequestHandler((_web,_permission,callback)=>callback(false));
  ses.setPermissionCheckHandler(()=>false);
  ses.webRequest.onBeforeRequest((details,callback)=>{
    const core=details.resourceType==='script'&&details.url===coreURL;
    callback({cancel:!core&&!details.url.startsWith(url)&&!details.url.startsWith('data:')});
  });
  const area=screen.getPrimaryDisplay().workArea;
  workSize={width:area.width,height:area.height};
  floating=new BrowserWindow({...boundsFor(area,layout),backgroundColor:'#00000000',
    alwaysOnTop:true,hasShadow:false,frame:false,transparent:true,show:false,
    resizable:false,autoHideMenuBar:true,
    webPreferences:{session:ses,sandbox:true,nodeIntegration:false,contextIsolation:true,
      webSecurity:true,devTools:false,backgroundThrottling:false}});
  // Keep a borderless game behind the avatar, leaving the taskbar available.
  const windows=process.platform==='win32';
  const x11=process.platform==='linux'&&process.env.XDG_SESSION_TYPE!=='wayland'&&!process.env.WAYLAND_DISPLAY;
  if(windows)floating.setAlwaysOnTop(true,'status');
  if(x11)floating.setVisibleOnAllWorkspaces(true);
  floating.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  floating.webContents.on('will-navigate',event=>event.preventDefault());
  floating.webContents.on('will-attach-webview',event=>event.preventDefault());
  floating.on('move',()=>applyLayout(true));
  screen.on?.('display-metrics-changed',()=>applyLayout(true));
  // A click-through window cannot open its own context menu. Reserve the
  // escape shortcut only on explicit request, and only while locked. Do
  // not attempt this on Wayland, where registration can be deferred.
  const unlockKey='Ctrl+Shift+F8';
  let locked=false;
  function unlock(){
    if(!locked)return;
    floating.setIgnoreMouseEvents(false);
    locked=false;
    globalShortcut.unregister(unlockKey);
  }
  function passClicks(){
    if(locked)return;
    let registered=false;
    try{registered=globalShortcut.register(unlockKey,unlock);}catch{}
    if(!registered){
      dialog.showMessageBox(floating,{type:'warning',message:'마우스 클릭 통과를 켜지 못했어요.',
        detail:unlockKey+' 키를 해제 단축키로 등록할 수 없어요.'});
      return;
    }
    locked=true;
    floating.setIgnoreMouseEvents(true);
  }
  const menu=Menu.buildFromTemplate([
    {label:'스튜디오 위치로 복원',click:()=>applyLayout()},
    ...(windows||x11?[{label:'마우스 클릭 통과 · '+unlockKey+'로 해제',click:passClicks}]:[]),
    {type:'separator'},{label:'아바타 창 닫기',click:()=>app.quit()}]);
  floating.on('system-context-menu',event=>{event.preventDefault();menu.popup({window:floating});});
  floating.webContents.on('context-menu',()=>menu.popup({window:floating}));
  floating.webContents.on('before-input-event',(_e,key)=>{
    if(key.type!=='keyDown')return;
    if(key.key==='Escape')app.quit();
  });
  floating.once('ready-to-show',()=>floating.showInactive());
  floating.on('closed',()=>{
    floating=null;
    input.close();
    if(locked)globalShortcut.unregister(unlockKey);
    app.quit();
  });
  // Keep the session allowlist and shared OBS URL fragment-free.
  return floating.loadURL(url+'#desktop');
}).catch(()=>app.exit(1));
