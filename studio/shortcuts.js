
const fields='input,textarea,select,dialog,[role="dialog"],[role="alertdialog"],[role="textbox"],[role="searchbox"],[role="combobox"]';
function editing(node){
  // Native sliders and checkboxes don't accept text. Keep the expression
  // keys usable immediately after the operator adjusts those controls.
  if(node?.matches?.('input[type="checkbox"],input[type="range"],input[type="radio"]'))return false;
  return node?.isContentEditable || node?.closest?.(fields);
}

const defaults=[
  {code:'KeyZ',pose:'laugh',hold:true},
  {code:'KeyX',pose:'happy',hold:false},
  {code:'KeyC',pose:'wave',hold:true}
];
const codes=Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890',c=>(c>='A'?'Key':'Digit')+c);
const mixes=new Map([
  ['mixLeft',['closedL','왼눈 윙크']],
  ['mixRight',['closedR','오른눈 윙크']],
  ['mixPuff',['puff','볼 빵빵']]
]);
export function mixIds(){return [...mixes.keys()];}
const motion=pose=>pose==='laugh'||pose==='wave'||pose==='shake'||mixes.has(pose);

export function validBindings(list,allowed){
  if(!Array.isArray(list)||list.length>codes.length||
       !list.every(b=>b&&Object.keys(b).length===3&&codes.includes(b.code)&&allowed.has(b.pose)&&
         typeof b.hold==='boolean'&&(!motion(b.pose)||b.hold))||
       new Set(list.map(b=>b.code)).size!==list.length)return false;
  return true;
}

export function savedBindings(saved){
  // Retire the old fourth V slot, but retain explicit four-key maps.
  if(Array.isArray(saved)&&[3,4].includes(saved.length)&&saved.every(k=>typeof k==='string')){
    return defaults.map((b,i)=>({...b,code:saved[i]}));
  }
  // Discard only discontinued bindings. Keep the other keys and hold modes.
  if(Array.isArray(saved)){
    const active=saved.filter(b=>b?.pose!=='tongue'&&b?.pose!=='mixTongue');
    if(active.length!==saved.length)return active;
  }
  return saved??defaults;
}

export function expressionKeys(onSelect,poseIds=['happy'],onShake=()=>{}){
  const allowed=new Set([...poseIds,'laugh','wave','shake']);
  const pressed=new Set();
  const tapped=new Set();
  let held=[],composing=false,pending='',bindings,onBindings;
  function bind(list){
    if(!validBindings(list,allowed))return false;
    clear();
    bindings=new Map(list.map(b=>[b.code,b]));
    onBindings?.();
    return true;
  }
  bind(defaults);
  function clear(){
    held=[];
    tapped.clear();
    pending='';
    pressed.clear();
  }
  function leave(){
    composing=false;
    clear();
  }
  function blocked(e){
    return document.hidden||document.querySelector('dialog[open]')||
      editing(document.activeElement)||(e.composedPath?.()??[e.target]).some(editing);
  }
  window.addEventListener('keydown',e=>{
    // Physical codes stay the same when the keyboard switches to Hangul.
    const {code}=e;
    const binding=bindings.get(code);
    if(!binding)return;
    if(e.defaultPrevented||e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||
       e.getModifierState?.('AltGraph')||composing||e.isComposing||e.keyCode===229||
       e.key==='Dead'||blocked(e))return;
    e.preventDefault();
    press(code);
  });
  function press(code){
    const binding=bindings.get(code);
    if(!binding||pressed.has(code))return;
    pressed.add(code);
    if(binding.pose==='shake'){
      // Independent one-shot. Do not interrupt a held face or wave.
      onShake();
    }else if(mixes.has(binding.pose)){
      tapped.add(binding.pose);
    }else if(!binding.hold){
      held=[];
      pending='';
      tapped.clear();
      for(const key of pressed)if(mixes.has(bindings.get(key)?.pose))pressed.delete(key);
      onSelect(binding.pose);
    }else{
      held.push(code);
      pending=binding.pose;
    }
  }
  function release(code){
    if(pressed.delete(code))held=held.filter(k=>k!==code);
  }
  // Always release, even if focus or the input language changed.
  window.addEventListener('keyup',e=>release(e.code),true);
  document.addEventListener('compositionstart',()=>{composing=true;clear();});
  document.addEventListener('compositionend',()=>{composing=false;});
  document.addEventListener('focusin',e=>{if(blocked(e))clear();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leave();});
  window.addEventListener('blur',leave);
  window.addEventListener('pagehide',leave);
  return {
    bind,
    watch(callback){onBindings=callback;},
    get letters(){return [...bindings.keys()].map(code=>code.at(-1)).join('');},
    remote(letter,down){
      const code=codes.find(c=>c.at(-1)===letter);
      if(!down)return release(code);
      if(document.hasFocus?.()&&(editing(document.activeElement)||document.querySelector('dialog[open]')||composing))return;
      press(code);
    },
    enableMixes(enabled){
      clear();
      for(const id of mixes.keys())if(enabled)allowed.add(id);else allowed.delete(id);
    },
    // Multiple independent hold keys may be down alongside a preset or
    // greeting. Never send key codes, labels or shortcuts to the output.
    sampleMixes(){
      const levels={};
      for(const code of pressed){
        const id=bindings.get(code)?.pose;
        if(mixes.has(id))tapped.add(id);
      }
      for(const id of tapped)levels[mixes.get(id)[0]]=1;
      tapped.clear();
      return levels;
    },
    get active(){return bindings.get(held.at(-1))?.pose??'';},
    // A quick tap can begin and end between two 32 fps frames.
    sample(){
      const action=pending||this.active;
      pending='';
      return action;
    },
    clear
  };
}

// The pose buttons are the source of truth for names and available styles.
// Only resolved motion parameters go to the renderer and broadcast output.
export function shortcutEditor($,poses,keys,readJSON,writeSetting){
  const labels=new Map([['laugh','웃기'],['wave','인사'],['shake','도리도리'],
    ...poses.map(b=>[b.dataset.pose,b.textContent.trim()])]);
  const list=$('keyRows'),strip=$('shortcuts'),add=$('addShortcut');
  let rows=[],chips=[],last='';
  const node=(tag,text)=>{
    const el=document.createElement(tag);
    if(text!=null)el.textContent=text;
    return el;
  };
  function menu(label,options,value,change){
    const select=node('select');
    select.setAttribute('aria-label',label);
    for(const [id,name] of options){
      const opt=node('option',name);
      opt.value=id;select.append(opt);
    }
    select.value=value;
    select.onchange=()=>change(select.value);
    return select;
  }
  const letters=codes.map(code=>[code,code.at(-1)]);
  function rowFor({code,pose,hold},i){
    const row=node('div');
    row.className='key-row';
    const key=code.at(-1);
    const letter=menu((i+1)+'번째 단축키',letters,code,value=>{
      const other=rows.findIndex(b=>b.code===value);
      const next=rows.slice();
      if(other>=0)next[other]={...next[other],code};
      next[i]={...next[i],code:value};
      apply(next,true);
    });
    const target=menu(key+' 키 표정 또는 동작',labels,pose,value=>{
      const next=rows.slice();
      next[i]={code,pose:value,hold:motion(value)||(!motion(pose)&&hold)};
      apply(next,true);
    });
    const modes=pose==='shake'?[['hold','한 번 재생']]:[['select','유지'],['hold','누를 때만']];
    const behavior=menu(key+' 키 적용 방식',modes,hold?'hold':'select',value=>{
      const next=rows.slice();
      next[i]={code,pose,hold:value==='hold'};
      apply(next,true);
    });
    behavior.disabled=motion(pose);
    const remove=node('button','×');
    remove.type='button';
    remove.setAttribute('aria-label',key+' 키 삭제');
    remove.onclick=()=>apply(rows.filter((_,n)=>n!==i),true);
    row.append(letter,target,behavior,remove);
    return row;
  }
  function apply(next,save=false){
    if(!keys.bind(next)){
      next=defaults;keys.bind(next);
    }
    rows=next;
    if(save)writeSetting('lunaria.keys',JSON.stringify(rows));
    list.replaceChildren(...rows.map(rowFor));
    chips=rows.map(({code,pose,hold})=>{
      const chip=node('span');
      chip.append(node('kbd',code.at(-1)),node('span',labels.get(pose)));
      chip.title=pose==='shake'?'누르면 한 번 재생':hold?'누르는 동안만 적용':'다른 표정을 선택할 때까지 유지';
      return chip;
    });
    strip.replaceChildren(...chips);
    strip.hidden=!rows.length;
    last='';
    add.disabled=rows.length===codes.length;
    for(const button of [...poses,$('headShake')]){
      const map=rows.filter(b=>b.pose===(button.dataset.pose??'shake')).map(b=>b.code.at(-1));
      if(map.length)button.setAttribute('aria-keyshortcuts',map.join(' '));
      else button.removeAttribute('aria-keyshortcuts');
    }
  }
  function restore(enableMixes=false){
    keys.enableMixes(enableMixes);
    for(const [id,[,name]] of mixes)if(enableMixes)labels.set(id,'조합 · '+name.replace(' 윙크',''));else labels.delete(id);
    const saved=readJSON('lunaria.keys');
    const normalized=savedBindings(saved);
    apply(normalized,saved!=null&&normalized!==saved);
  }
  function reset(){apply(defaults,true);}
  add.onclick=()=>{
    const code=codes.find(c=>!rows.some(b=>b.code===c));
    if(!code)return;
    const pose=poses.find(p=>!rows.some(b=>b.pose===p.dataset.pose))?.dataset.pose??'happy';
    apply([...rows,{code,pose,hold:false}],true);
    list.lastElementChild?.firstElementChild?.focus();
  };
  $('resetShortcuts').onclick=reset;
  function show(selected,temporary,held={}){
    const active=temporary||selected;
    const state=(temporary?'hold:':'select:')+active+Object.keys(held).join(',');
    if(last===state)return;
    last=state;
    strip.dataset.active=active;
    chips.forEach((chip,i)=>{
      const mix=mixes.get(rows[i].pose);
      chip.dataset.active=String(mix?!!held[mix[0]]:rows[i].pose===active&&rows[i].hold===!!temporary);
    });
    $('shortcutStatus').textContent=temporary==='shake'?'고개를 좌우로 흔드는 중이에요.':
      !rows.length?'단축키를 추가해 표정을 지정하세요.':
      temporary==='laugh'?'웃는 중이에요.':temporary==='wave'?'오른손으로 인사하는 중이에요.':
      temporary?labels.get(active)+' · 키를 놓으면 원래 표정으로 돌아와요.':
      '현재 표정 · '+labels.get(selected);
  }
  return {restore,reset,show,bindings:()=>rows};
}
