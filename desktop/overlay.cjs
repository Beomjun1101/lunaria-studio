const {app,BrowserWindow,Menu,session,screen,globalShortcut,dialog}=require('electron');
const {createInterface}=require('node:readline');
const {once}=require('node:events');

const aspect=.71;
function initialBounds(area){
  const margin=Math.round(area.width*.026);
  const height=Math.round(Math.min(area.height*.44,(area.width-margin)/aspect));
  const width=Math.min(area.width-margin,Math.round(height*aspect));
  return {x:area.x+area.width-margin-width,y:area.y+area.height-height,width,height};
}

const coreURL='https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js';
const input=createInterface({input:process.stdin,terminal:false});
const source=once(input,'line').then(([url])=>{
  input.close();
  if(!/^http:\/\/127\.0\.0\.1:\d{1,5}\/output\/[a-f0-9]{64}\/$/.test(url))throw Error('Invalid address');
  return url;
});
let floating;
app.enableSandbox();
Promise.all([source,app.whenReady()]).then(([url])=>{
  const ses=session.fromPartition('lunaria-overlay',{cache:false});
  ses.setPermissionRequestHandler((_web,_permission,callback)=>callback(false));
  ses.setPermissionCheckHandler(()=>false);
  ses.webRequest.onBeforeRequest((details,callback)=>{
    const core=details.resourceType==='script'&&details.url===coreURL;
    callback({cancel:!core&&!details.url.startsWith(url)&&!details.url.startsWith('data:')});
  });
  floating=new BrowserWindow({...initialBounds(screen.getPrimaryDisplay().workArea),backgroundColor:'#00000000',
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
  const reset=()=>floating.setBounds(initialBounds(screen.getDisplayMatching(floating.getBounds()).workArea));
  const resize=change=>{
    // Preserve the bottom centre while zooming and keep the entire window
    // inside the work area of the monitor it has been dragged to.
    const current=floating.getBounds(),area=screen.getDisplayMatching(current).workArea;
    const height=Math.min(area.height,Math.floor(area.width/aspect),Math.max(160,current.height+change));
    const width=Math.round(height*aspect);
    const x=Math.round(current.x+(current.width-width)/2),y=current.y+current.height-height;
    floating.setBounds({
      x:Math.max(area.x,Math.min(area.x+area.width-width,x)),
      y:Math.max(area.y,Math.min(area.y+area.height-height,y)),width,height
    });
  };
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
    {label:'크게',click:()=>resize(60)},{label:'작게',click:()=>resize(-60)},
    {label:'위치와 크기 초기화',click:reset},
    ...(windows||x11?[{label:'마우스 클릭 통과 · '+unlockKey+'로 해제',click:passClicks}]:[]),
    {type:'separator'},{label:'아바타 창 닫기',click:()=>app.quit()}]);
  floating.on('system-context-menu',event=>{event.preventDefault();menu.popup({window:floating});});
  floating.webContents.on('context-menu',()=>menu.popup({window:floating}));
  floating.webContents.on('before-input-event',(_e,key)=>{
    if(key.type!=='keyDown')return;
    if(key.key==='Escape')app.quit();
    if(key.key==='+'||key.key==='=')resize(40);
    if(key.key==='-')resize(-40);
    if(key.key==='0')reset();
  });
  floating.webContents.on('input-event',(_e,event)=>{
    if(event.type==='mouseWheel')resize(Math.sign(event.deltaY)*28);
  });
  floating.once('ready-to-show',()=>floating.showInactive());
  floating.on('closed',()=>{
    if(locked)globalShortcut.unregister(unlockKey);
    app.quit();
  });
  // Keep the session allowlist and shared OBS URL fragment-free.
  return floating.loadURL(url+'#desktop');
}).catch(()=>app.exit(1));
