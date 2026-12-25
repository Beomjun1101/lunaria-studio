// Installed macOS app. Use the user's existing OBS scene key in place.
// No login secrets, avatar files or OBS addresses are bundled with the app.
import {readFileSync,lstatSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createBridge} from './bridge.mjs';
import {createObsPreview} from './obs-preview.mjs';
const path=process.argv[2];
const info=lstatSync(path);
if(!info.isFile()||info.size>128||info.uid!==process.getuid())process.exit(2);
const preview=createObsPreview(readFileSync(path,'utf8').trim());
const helper=name=>fileURLToPath(new URL('../../Helpers/'+name,import.meta.url));
const bridge=createBridge({preview,command:[helper('LunariaOverlay'),[]],hotkeyProgram:helper('Hotkeys')});
process.on('exit',()=>bridge.end());
for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.once(signal,()=>process.exit(0));
process.stdin.once('end',()=>process.exit(0));
process.stdin.resume();
bridge.server.on('error',e=>process.exit(e.code==='EADDRINUSE'?0:1));
bridge.listen(()=>{});
