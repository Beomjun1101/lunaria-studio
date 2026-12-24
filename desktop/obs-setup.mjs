import {randomBytes} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createBridge} from './bridge.mjs';
import {createObsPreview} from './obs-preview.mjs';
import {obsScene} from './obs-scene.mjs';

const base='http://127.0.0.1:18765/obs/';
const video='[General]\nName=Lunaria\n\n[Video]\nBaseCX=1920\nBaseCY=1080\nOutputCX=1920\nOutputCY=1080\nFPSType=1\nFPSInt=32\n';
const exclusive={flag:'wx',mode:0o600};
const conflict='기존 Lunaria 설정과 일치하지 않아 변경하지 않았어요. 처음 설정한 폴더에서 실행하세요.';
class SetupError extends Error {}

function regular(path,directory=false){
  const entry=lstatSync(path,{throwIfNoEntry:false});
  if(!entry)return false;
  if(directory?!entry.isDirectory():!entry.isFile())throw new SetupError(conflict);
  return true;
}

// The scene contains a read-only secret. Never print it, copy it to the
// clipboard, or adopt another installation's existing collection.
export function setupObs(local,basic){
  const scenes=join(basic,'scenes'),profiles=join(basic,'profiles');
  const profile=join(profiles,'Lunaria'),ini=join(profile,'basic.ini');
  const scene=join(scenes,'Lunaria.json'),keyFile=join(local,'obs.key');
  for(const directory of [local,basic,scenes,profiles,profile])regular(directory,true);
  const hasKey=regular(keyFile),hasScene=regular(scene),hasProfile=regular(ini);
  if(hasScene||hasProfile||existsSync(profile)||existsSync(scene+'.bak')){
    if(!hasKey||!hasScene||!hasProfile)throw new SetupError(conflict);
    const key=readFileSync(keyFile,'utf8').trim();
    const collection=JSON.parse(readFileSync(scene,'utf8'));
    const sources=collection.sources;
    if(!/^[a-f0-9]{64}$/.test(key)||collection.name!=='Lunaria'||
        !Array.isArray(sources)||sources.length!==2||
        !sources.some(s=>s.id==='scene'&&s.name==='말티즈')||
        !sources.some(s=>s.id==='browser_source'&&s.settings?.url===base+key+'/')||
        Object.keys(collection).some(k=>/^(Aux|Desktop)AudioDevice/.test(k))||
        !/^Name=Lunaria\s*$/m.test(readFileSync(ini,'utf8')))throw new SetupError(conflict);
    return key;
  }
  if(hasKey)throw new SetupError(conflict);
  const key=randomBytes(32).toString('hex');
  for(const directory of [local,scenes,profiles])mkdirSync(directory,{recursive:true,mode:0o700});
  mkdirSync(profile,{mode:0o700});
  writeFileSync(keyFile,key,exclusive);
  writeFileSync(ini,video,exclusive);
  writeFileSync(scene,JSON.stringify(obsScene(base+key+'/'),null,2),exclusive);
  return key;
}

// An unrelated process or the normal standby app may occupy the port.
// Never probe that listener with the secret, kill it or replace its session.
function sameBridge(){
  const read=(exe,...args)=>execFileSync(exe,args,{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  try{
    const pid=read('/usr/sbin/lsof','-nP','-a','-iTCP@127.0.0.1:18765','-sTCP:LISTEN','-t');
    if(!/^\d+$/.test(pid))return false;
    const cwd=read('/usr/sbin/lsof','-a','-p',pid,'-d','cwd','-Fn');
    const cmd=read('/bin/ps','-p',pid,'-o','command=');
    return cwd.split('\n').includes('n'+realpathSync(process.cwd()))&&
      /(?: |\/)desktop\/(?:obs-setup\.mjs(?: |$)|bridge\.mjs --obs(?: |$))/.test(cmd);
  }catch{return false;}
}

async function run(){
  if(process.platform!=='darwin')throw new SetupError('macOS에서 실행하세요.');
  const app=[join(homedir(),'Applications/OBS.app'),'/Applications/OBS.app'].find(existsSync);
  if(!app)throw new SetupError('OBS Studio를 응용 프로그램 폴더에 설치하세요.');
  const key=setupObs(fileURLToPath(new URL('../.local',import.meta.url)),
    join(homedir(),'Library/Application Support/obs-studio/basic'));
  const bridge=createBridge({preview:createObsPreview(key)});
  try{
    await new Promise((resolve,reject)=>{
      bridge.server.once('error',reject);
      bridge.listen(resolve);
    });
    process.once('exit',()=>bridge.end());
    for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.once(signal,()=>process.exit(0));
    console.log('아바타 연결 준비 완료. 이 창을 열어 두세요. 종료는 Control+C입니다.');
  }catch(error){
    if(error.code!=='EADDRINUSE'||!sameBridge())
      throw new SetupError('다른 투명 창 도우미가 열려 있다면 종료 후 다시 시도하세요.');
    console.log('기존 루나리아 OBS 연결을 유지합니다.');
  }
  if(spawnSync('/usr/bin/pgrep',['-x','OBS']).status===0){
    console.log('OBS에서 프로필과 장면 모음을 Lunaria로 선택하고 말티즈 장면을 확인하세요.');
  }else{
    execFileSync('/usr/bin/open',[app,'--args','--profile','Lunaria','--collection','Lunaria','--scene','말티즈']);
  }
  console.log('루나리아 스튜디오 하단의 “화면에 띄우기”를 누르세요. 방송이나 녹화는 시작되지 않습니다.');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  run().catch(error=>{
    console.error(error instanceof SetupError
      ?error.message:'OBS 설정을 읽거나 실행할 수 없어요. 설치 위치와 설정 파일을 확인하세요.');
    process.exit(1);
  });
}
