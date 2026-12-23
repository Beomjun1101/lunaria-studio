const {app,BrowserWindow,Menu,session}=require('electron');
const {createInterface}=require('node:readline');
const {once}=require('node:events');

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
    callback({cancel:!details.url.startsWith(url)&&!details.url.startsWith('data:')});
  });
  floating=new BrowserWindow({width:560,height:500,backgroundColor:'#00000000',
    alwaysOnTop:true,hasShadow:false,frame:false,transparent:true,show:false,
    resizable:false,autoHideMenuBar:true,
    webPreferences:{session:ses,sandbox:true,nodeIntegration:false,contextIsolation:true,
      webSecurity:true,devTools:false,backgroundThrottling:false}});
  floating.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  floating.webContents.on('will-navigate',event=>event.preventDefault());
  floating.webContents.on('will-attach-webview',event=>event.preventDefault());
  const resize=change=>{
    const [w,h]=floating.getSize();
    const next=Math.min(1800,Math.max(180,h+change));
    const [x,y]=floating.getPosition();
    const width=Math.round(next*1.12);
    floating.setBounds({x:x+Math.round((w-width)/2),y:y+h-next,width,height:next});
  };
  const menu=Menu.buildFromTemplate([
    {label:'크게',click:()=>resize(60)},{label:'작게',click:()=>resize(-60)},
    {type:'separator'},{label:'아바타 창 닫기',click:()=>app.quit()}]);
  floating.on('system-context-menu',event=>{event.preventDefault();menu.popup({window:floating});});
  floating.webContents.on('context-menu',()=>menu.popup({window:floating}));
  floating.webContents.on('before-input-event',(_e,key)=>{
    if(key.type!=='keyDown')return;
    if(key.key==='Escape')app.quit();
    if(key.key==='+'||key.key==='=')resize(40);
    if(key.key==='-')resize(-40);
  });
  floating.webContents.on('input-event',(_e,event)=>{
    if(event.type==='mouseWheel')resize(Math.sign(event.deltaY)*28);
  });
  floating.once('ready-to-show',()=>floating.showInactive());
  floating.on('closed',()=>app.quit());
  return floating.loadURL(url);
}).catch(()=>app.exit(1));
