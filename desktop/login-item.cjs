'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

// Desktop entries parse string escapes before tokenizing Exec arguments.
// No shell is involved. A literal % must not become a field code such as %U.
function quote(value){
  const arg=value.replace(/(["\\$`])/g,'\\$1').replaceAll('\\','\\\\').replaceAll('%','%%');
  return '"'+arg+'"';
}

function loginItem({platform=process.platform,app,exe=process.execPath,entry,env=process.env,home=os.homedir()}){
  const paths=platform==='win32'?path.win32:path.posix;
  if(![exe,entry].every(s=>typeof s==='string'&&paths.isAbsolute(s)&&!/[\x00-\x1f]/.test(s)))
    throw Error('루나리아 실행 경로를 확인하세요.');
  function setEnabled(value){
    if(typeof value!=='boolean')throw TypeError('Expected a boolean');
    write(value);
    if(enabled()!==value)throw Error('운영체제에서 자동 시작 설정을 확인하세요.');
  }
  let enabled,write;
  if(platform==='win32'){
    // Electron quotes each argv element. Its openAtLogin flag only checks
    // the default app ID, so inspect our named item and Task Manager status.
    const name='Lunaria Overlay',options={path:exe,args:[entry]};
    const same=(a,b)=>a.toLowerCase()===b.toLowerCase();
    enabled=()=>app.getLoginItemSettings(options).launchItems.some(item=>
      item.scope==='user'&&item.name===name&&item.enabled&&same(item.path,exe)&&
      item.args.length===1&&same(item.args[0],entry));
    write=value=>app.setLoginItemSettings({...options,name,openAtLogin:value,enabled:value});
  }else if(platform==='linux'){
    const root=env.XDG_CONFIG_HOME&&path.isAbsolute(env.XDG_CONFIG_HOME)?
      env.XDG_CONFIG_HOME:path.join(home,'.config');
    const dir=path.join(root,'autostart'),file=path.join(dir,'lunaria-overlay.desktop');
    const marker='X-Lunaria-Overlay=true';
    const cmd='Exec='+quote(exe)+' '+quote(entry);
    const content=['[Desktop Entry]','Type=Application','Name=Lunaria Overlay',
      marker,cmd,'Terminal=false',''].join('\n');
    function read(){
      const folder=fs.lstatSync(dir,{throwIfNoEntry:false});
      if(!folder)return null;
      if(!folder.isDirectory())return false;
      const stat=fs.lstatSync(file,{throwIfNoEntry:false});
      if(!stat)return null;
      if(!stat.isFile()||stat.nlink!==1||stat.size>65536)return false;
      const body=fs.readFileSync(file,'utf8').split(/\r?\n/);
      return body.includes(marker)?body:false;
    }
    enabled=()=>{
      const lines=read();
      return !!lines&&lines.includes(cmd)&&!lines.some(line=>
        /^(Hidden\s*=\s*true|X-GNOME-Autostart-enabled\s*=\s*false)\s*$/i.test(line));
    };
    write=value=>{
      const prior=read();
      if(prior===false)throw Error('같은 이름의 다른 자동 시작 파일이 있어 변경하지 않았어요.');
      if(prior&&value&&prior.join('\n')===content)return;
      if(prior)fs.unlinkSync(file);
      if(!value)return;
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      fs.writeFileSync(file,content,{flag:'wx',mode:0o600});
    };
  }else throw Error('지원되지 않는 운영체제입니다.');
  return {enabled,setEnabled};
}

module.exports={loginItem};
