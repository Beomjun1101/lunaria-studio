import {fileURLToPath} from 'node:url';
import {accessSync,constants,statSync} from 'node:fs';

export function desktopCommand(platform) {
  const absolute=path=>fileURLToPath(new URL(path,import.meta.url));
  if(platform==='darwin'){
    const bundled=import.meta.url.endsWith('.app/Contents/Resources/desktop/runtime.mjs');
    return [absolute(bundled?'../../Helpers/LunariaOverlay':'../.local/LunariaOverlay'),[]];
  }
  if(!['win32','linux'].includes(platform))return null;
  const exe=platform==='win32'?'electron.exe':'electron';
  return [absolute('./node_modules/electron/dist/'+exe),[absolute('./overlay.cjs')]];
}

// A bare npm start may serve OBS without a native window runtime installed.
export function desktopAvailable(command=desktopCommand(process.platform)){
  if(!command)return false;
  const [executable,args]=command;
  try{
    if(!statSync(executable).isFile())return false;
    accessSync(executable,constants.X_OK);
    for(const file of args){
      if(!statSync(file).isFile())return false;
      accessSync(file,constants.R_OK);
    }
    return true;
  }catch{return false;}
}
