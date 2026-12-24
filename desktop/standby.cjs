'use strict';
// The only writer of the login preference is an explicit native dialog
// action. This process hosts the receiver but creates no browser window.
const {app,Tray,Menu,nativeImage,dialog}=require('electron');
const {loginItem}=require('./login-item.cjs');
const title='루나리아 투명 출력';
app.setName('Lunaria Overlay');
app.enableSandbox();
let tray,bridge,pref,showing=false,active=false,ready=false;
function moon(){
  const size=32,buf=Buffer.alloc(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const edge=Math.min(14-Math.hypot(x-15,y-16),Math.hypot(x-21,y-11)-11);
    if(edge<=0)continue;
    const offset=(y*size+x)*4;
    buf.set([255,190,195,Math.round(255*Math.min(edge,1))],offset);
  }
  return nativeImage.createFromBitmap(buf,{width:size,height:size});
}
function menu(){
  if(!tray||tray.isDestroyed())return;
  const state=active?'아바타 표시 중':'대기 중';
  tray.setToolTip(title+' · '+state);
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:title+' · '+state,enabled:false},
    {label:'로그인 시 자동 시작 설정…',click:settings},
    {type:'separator'},
    {label:'투명 출력 종료',click:()=>app.quit()}
  ]));
}
async function settings(){
  if(!ready||showing)return;
  showing=true;
  try{
    const enabled=pref.enabled();
    const {response}=await dialog.showMessageBox({
      title,type:'question',message:'로그인 시 자동 시작 · '+(enabled?'켜짐':'꺼짐'),
      detail:'자동 시작을 켜면 이 계정으로 로그인할 때 투명 출력이 대기합니다. 카메라와 마이크는 켜지지 않아요. 아바타는 스튜디오에서 직접 띄울 때만 보여요.',
      buttons:['닫기',enabled?'자동 시작 끄기':'자동 시작 켜기','투명 출력 종료'],
      defaultId:0,cancelId:0,noLink:true
    });
    if(response===1){
      pref.setEnabled(!enabled);
      await dialog.showMessageBox({title,type:'info',message:enabled?
        '다음 로그인부터 자동으로 시작하지 않아요.':'다음 로그인부터 투명 출력이 자동으로 대기합니다.'});
    }else if(response===2)app.quit();
  }catch(error){
    dialog.showErrorBox(title,'자동 시작 설정을 확인하지 못했어요.\n'+error.message);
  }finally{showing=false;}
}

const manual=process.argv.includes('--settings');
function failure(){
  if(manual)dialog.showErrorBox(title,'투명 출력을 준비하지 못했어요. 이미 실행 중인지 확인하세요.');
  app.quit();
}
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',(_event,args)=>{if(args.includes('--settings'))void settings();});
  app.on('will-quit',()=>{
    ready=false;
    bridge?.end();
    bridge?.server.close();
    tray?.destroy();
  });
  app.whenReady().then(async()=>{
    const {createBridge}=await import('./bridge.mjs');
    pref=loginItem({app,entry:__filename});
    bridge=createBridge({onWindow:open=>{active=open;menu();}});
    bridge.server.on('error',failure);
    bridge.listen(()=>{
      try{
        tray=new Tray(moon());
        tray.on('click',settings);
        menu();
        ready=true;
        if(manual)void settings();
      }catch{failure();}
    });
  }).catch(failure);
}
