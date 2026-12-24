import {prepareBackground} from './background-images.js';
import {backgroundStore} from './background-store.js';
import {validScene} from './presets.js';

const preference='lunaria.background.v1';
const missing='이 브라우저에 해당 사진이 없어 기본 배경을 적용했어요. 같은 사진을 다시 추가하세요.';
const tabOnly='이 사진은 현재 탭에서만 사용할 수 있어요.';

export function drawBackground(ctx,image,width,height,fit){
  const xScale=width/image.naturalWidth,yScale=height/image.naturalHeight;
  const scale=fit==='contain'?Math.min(xScale,yScale):Math.max(xScale,yScale);
  const w=image.naturalWidth*scale,h=image.naturalHeight*scale;
  ctx.fillStyle='#10142b';
  ctx.fillRect(0,0,width,height);
  ctx.drawImage(image,(width-w)/2,(height-h)/2,w,h);
}

export function setupBackgrounds($){
  const stage=$('stage'),layer=$('backgroundLayer'),list=$('backgroundList');
  const file=$('backgroundFile'),add=$('addBackground'),remove=$('removeBackground');
  const options=$('backgroundOptions'),status=$('backgroundStatus');
  const library=backgroundStore(),temporary=new Map(),tiles=new Map();
  const choices=$('scenes').children,fitButtons=$('backgroundFit').children;
  let active='sky',fit='cover',photo=null,revision=0,busy=false,number=0;
  let fitRevision=0,removing=null;
  const current=token=>token===revision&&!document.body.classList.contains('only');
  function note(message='',error=false){
    status.textContent=message;
    status.classList.toggle('error',error);
  }
  function lock(value){
    busy=add.disabled=remove.disabled=value;
  }
  function remember(){
    try{
      if(temporary.has(active.id))localStorage.removeItem(preference);
      else localStorage.setItem(preference,JSON.stringify(active));
    }catch{}
  }
  function render(){
    const custom=typeof active==='object';
    stage.dataset.scene=custom?'custom':active;
    layer.dataset.fit=fit;
    options.hidden=!custom;
    for(const item of choices)item.setAttribute('aria-pressed',item.dataset.scene===active);
    for(const button of fitButtons)button.setAttribute('aria-pressed',button.dataset.fit===fit);
    for(const [id,tile] of tiles)tile.setAttribute('aria-pressed',id===active.id);
    remember();
  }
  function replace(next,image=null){
    if(photo)URL.revokeObjectURL(photo.src);
    photo=image;
    layer.replaceChildren(...(image?[image]:[]));
    active=next;
    if(image)fit=next.fit;
    render();
  }
  // A later click always wins over an older asynchronous decode. Keep the
  // previous image live until the new one can be drawn in a recording.
  async function select(next,token,restore=false){
    if(!current(token)||next.id===removing)return '';
    if(typeof next==='string'){
      replace(next);
      return '';
    }
    const image=new Image();
    const fitAtStart=fitRevision;
    image.alt='';
    let applied=false;
    try{
      const blob=temporary.get(next.id)??await library.get(next.id);
      if(!current(token))return '';
      if(!blob)throw Error();
      image.src=URL.createObjectURL(blob);
      await image.decode();
      if(!current(token))return '';
      replace(fitAtStart===fitRevision?next:{...next,fit},image);
      applied=true;
      return restore&&temporary.has(next.id)?tabOnly:'';
    }catch{
      if(!current(token))return '';
      if(restore)replace('sky');
      return restore?missing:'선택한 사진을 열지 못했어요. 파일을 다시 추가하세요.';
    }finally{if(!applied&&image.src)URL.revokeObjectURL(image.src);}
  }
  function tileFor({id,thumb},prepend=false){
    const existing=tiles.get(id);
    if(existing){if(prepend)list.prepend(existing);return;}
    const button=document.createElement('button');
    button.type='button';
    button.setAttribute('aria-label','내 배경 '+(++number));
    button.setAttribute('aria-pressed',active.id===id);
    const img=new Image();
    img.alt='';
    const src=URL.createObjectURL(thumb);
    img.onload=img.onerror=()=>URL.revokeObjectURL(src);
    img.src=src;
    button.append(img);
    button.onclick=async()=>{
      if(removing===id)return;
      const token=++revision;
      note();
      const message=await select({id,fit},token);
      if(!current(token))return;
      if(message)note(message,true);
      else if(active.id===id&&temporary.has(id))note(tabOnly,true);
    };
    tiles.set(id,button);
    if(prepend)list.prepend(button);else list.append(button);
    list.hidden=false;
  }
  for(const item of choices)item.onclick=()=>{
    note();
    select(item.dataset.scene,++revision);
  };
  for(const button of fitButtons)button.onclick=()=>{
    if(!photo)return;
    ++fitRevision;
    active={id:active.id,fit:button.dataset.fit};
    fit=active.fit;
    render();
  };

  // A preset needs the shelf, not an older photo's pending decode.
  lock(true);
  const ready=(async()=>{
    try{
      const rows=await library.list();
      for(const row of rows)tileFor(row);
    }catch{
      if(current(0))note('저장 공간을 사용할 수 없어요. 이 탭에서는 사진을 추가할 수 있어요.',true);
    }
    finally{lock(false);}
  })();
  ready.then(async()=>{
    let saved;
    try{saved=JSON.parse(localStorage.getItem(preference));}catch{return;}
    if(!current(0)||!validScene(saved))return;
    const message=await select(saved,0,true);
    if(current(0)&&message)note(message,true);
  });

  add.onclick=()=>file.click();
  file.onchange=async()=>{
    const files=Array.from(file.files);
    file.value='';
    if(busy||!files.length)return;
    const token=++revision;
    lock(true);
    let added=0,skipped=0,error='',duplicate=false;
    const transient=new Set();
    try{
      // Process one full image at a time, even for multiple selections.
      for(const source of files){
        if(current(token))note('사진을 준비하고 있어요. '+(added+skipped+1)+' / '+files.length);
        try{
          const row=await prepareBackground(source);
          duplicate=files.length===1&&tiles.has(row.id);
          try{
            await library.put(row);
            transient.delete(row.id);
            if(temporary.delete(row.id)&&active.id===row.id)remember();
          }catch{
            // A failed overwrite leaves a previously committed photo in
            // IndexedDB. Do not shadow it or skip its later deletion.
            if(!tiles.has(row.id)||temporary.has(row.id)){
              temporary.set(row.id,row.image);
              transient.add(row.id);
            }
          }
          tileFor(row,true);
          if(!added&&token===revision){
            const message=await select({id:row.id,fit},token);
            if(message)error=message;
          }
          added++;
        }catch(e){
          skipped++;
          error=e.message||'사진 파일을 확인해 주세요.';
        }
      }
      const messages=[];
      if(duplicate&&!error)messages.push('이미 등록된 사진을 선택했어요.');
      else if(added)messages.push(added===1?'사진을 배경 목록에 추가했어요.':added+'장을 배경 목록에 추가했어요.');
      if(skipped)messages.push(skipped+'장을 열지 못했어요.');
      if(error)messages.push(error);
      if(transient.size)messages.push('브라우저에 저장하지 못한 사진은 현재 탭에서만 사용할 수 있어요.');
      if(current(token))note(messages.join(' '),!!error||transient.size>0);
    }finally{lock(false);}
  };
  remove.onclick=async()=>{
    if(!photo||busy||!window.confirm('선택한 배경을 이 브라우저에서 삭제할까요? 원본 파일은 그대로 남아요.'))return;
    const id=active.id;
    const token=++revision;
    removing=id;
    lock(true);
    try{
      if(!temporary.has(id))await library.remove(id);
      temporary.delete(id);
      tiles.get(id)?.remove();
      tiles.delete(id);
      list.hidden=!tiles.size;
      if(active.id===id)replace('sky');
      if(current(token))note('배경 목록에서 삭제했어요.');
    }catch{if(current(token))note('배경을 삭제하지 못했어요. 브라우저 저장 공간을 확인하세요.',true);}
    finally{removing=null;lock(false);}
  };

  return {
    selection:()=>active,
    reset(){
      ++revision;
      fit='cover';
      note();
      replace('sky');
    },
    async restore(next){
      const token=++revision;
      await ready;
      if(!current(token))return '';
      note();
      const message=await select(next,token,true);
      if(!current(token))return '';
      if(message)note(message,true);
      return message;
    },
    paint(ctx,w,h){if(photo)drawBackground(ctx,photo,w,h,fit);}
  };
}
