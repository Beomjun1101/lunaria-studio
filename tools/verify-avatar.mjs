// Local, read-only preflight. Candidate files are JSON data, never imported code.
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {avatars} from '../studio/avatars.js';
import {paths,pathsFor} from '../studio/render.js';
import {mocPaths,validMoc} from '../auth.mjs';

const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const slug=id=>typeof id==='string' && /^[a-z][a-z0-9_-]{0,63}$/.test(id);
const within=(n,max)=>Number.isFinite(n) && n>=0 && n<=max;
const pair=p=>Array.isArray(p) && p.length===2;
const point=(p,w=1378,h=1142)=>pair(p) && within(p[0],w) && within(p[1],h);
const body=p=>point(p,1086,1448);
const ordered=(p,check)=>pair(p) && p.every(check) && p[0][0]<p[1][0];

export function draft(id){
  if(!slug(id)||Object.hasOwn(avatars,id))throw Error('새 영문 소문자 ID가 필요합니다.');
  const index=Math.max(...Object.values(avatars).map(p=>p.index))+1;
  const profile={...structuredClone(avatars.maltese),id,index,name:id,moc:'parts/'+id+'.moc3'};
  const textures=pathsFor('maltese');
  for(const key in textures)textures[key]=textures[key].replace(/^maltese\//,id+'/');
  return {profile,textures};
}

function asset(path){
  const file=join(root,path);
  if(realpathSync(file)!==file)return false;
  const info=statSync(file);
  if(!info.isFile()||info.size>8*1024*1024)return false;
  const bytes=readFileSync(file);
  if(path.endsWith('.moc3'))return validMoc(bytes);
  return bytes.length>44 && bytes.subarray(0,16).toString('hex')==='89504e470d0a1a0a0000000d49484452' &&
    bytes.readUInt32BE(16)>0 && bytes.readUInt32BE(20)>0 && bytes.subarray(-8,-4).toString('ascii')==='IEND';
}

export function verify(entry,{registered,metadataOnly=false}={}){
  const {profile:p,textures}=entry??{};
  const errors=[];
  const check=(ok,field)=>{if(!ok)errors.push(field);};
  if(!slug(p?.id))return ['profile.id'];
  const {id,eyes:e,face:f,roots,arms,grid}=p;
  check(typeof p.name==='string' && p.name.trim(),'name');
  check(Number.isSafeInteger(p.index) && p.index>=0,'index');
  const shared=registered==='pingttuk'&&id===registered;
  check(p.moc===(shared?avatars.maltese.moc:'parts/'+id+'.moc3'),'moc');
  if(shared)check(p.grid?.[0]===avatars.maltese.grid[0]&&p.grid?.[1]===avatars.maltese.grid[1],'grid');
  for(const [key,other] of Object.entries(avatars))if(key!==registered){
    check(other.id!==id && other.index!==p.index,'id/index 중복 · '+key);
  }
  check(pair(grid) && grid.every(n=>Number.isInteger(n)&&n>0&&n<1000) &&
    (grid[0]+1)*(grid[1]+1)<=65536,'grid');
  check(within(e?.left,1378)&&within(e?.right,1378)&&e.left<e.right&&within(e.y,1142),'eyes');
  for(const key of ['nose','mouth','chin','browL','browR'])check(point(f?.[key]),'face.'+key);
  check(f?.browL?.[0]<f?.browR?.[0] && Math.max(f?.browL?.[1],f?.browR?.[1])<e?.y &&
    e?.y<f?.nose?.[1] && f.nose[1]<f?.mouth?.[1] && f.mouth[1]<f?.chin?.[1],'눈썹·눈·코·입·턱 순서');
  for(const key of ['left','right','backL','backR','front'])check(point(roots?.[key]),'roots.'+key);
  if(roots?.extension!=null)check(point(roots.extension),'roots.extension');
  for(const key of ['pins','ears',...(p.tips?['tips']:[])])check(ordered(p[key],v=>point(v)),key);
  check(ordered(p.bodice,body),'bodice');
  for(const key of ['pendant','waist'])check(body(p[key]),key);
  for(const key of ['left','right','elbow','wrist'])check(body(arms?.[key]),'arms.'+key);
  check(arms?.left?.[0]<arms?.right?.[0] && arms?.elbow?.[1]<arms?.wrist?.[1],'arms 순서');
  for(const key of ['shoulder','shoulderY','handUnit','wristOrigin','upper','lower','fall','torso','breath'])
    check(Number.isFinite(p[key]) && p[key]>0,key);
  check(Number.isFinite(arms?.palmScale) && arms.palmScale>0,'arms.palmScale');
  if(registered){
    check(registered===id && mocPaths.includes('/'+p.moc),'auth.mjs · mocPaths');
    check(Object.values(textures).every(value=>Object.values(paths).includes(value)),'render.js · paths');
  }
  // New drafts target the Maltese drawing adapter and its shared hand keys.
  for(const key of Object.keys(pathsFor(registered??'maltese')))
    check(typeof textures?.[key]==='string','textures.'+key);
  const files=new Set([p.moc]);
  for(const [key,path] of Object.entries(textures??{})){
    check(typeof path==='string' && /^[a-z0-9_-]+\/[a-z0-9_-]+$/.test(path),'textures.'+key);
    if(typeof path==='string')files.add('parts/'+path+'.png');
  }
  if(!metadataOnly && !errors.length)for(const file of files){
    try{check(asset(file),'파일 형식·크기·경로 확인 · '+file);}
    catch{errors.push('파일을 읽을 수 없음 · '+file);}
  }
  return errors;
}

function main(args){
  if(args[0]==='--template' && args.length===2)return console.log(JSON.stringify(draft(args[1]),null,2));
  const metadataOnly=args[0]==='--metadata-only';
  if(metadataOnly)args.shift();
  if(args.length>1 || (args.length && !args[0].endsWith('.json')))
    throw Error('node tools/verify-avatar.mjs [--metadata-only] [profile.json] 또는 --template 새ID');
  const entries=args.length ? [[null,JSON.parse(readFileSync(args[0],'utf8'))]] :
    Object.entries(avatars).map(([id,profile])=>[id,{profile,textures:pathsFor(id)}]);
  for(const [registered,entry] of entries){
    const errors=verify(entry,{registered,metadataOnly});
    const tag=registered??'새 프로필';
    if(errors.length){
      process.exitCode=1;
      console.error(tag+' · 확인 필요\n  '+errors.join('\n  '));
    }else console.log(tag+' · '+(metadataOnly?'메타데이터 확인, 파일 검사 생략':
      '메타데이터 및 MOC3 1개, PNG '+new Set(Object.values(entry.textures)).size+'개 헤더 확인'));
  }
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  try{main(process.argv.slice(2));}catch(error){console.error(error.message);process.exitCode=1;}
}
