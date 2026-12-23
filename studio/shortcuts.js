
const fields='input,textarea,select,dialog,[role="dialog"],[role="alertdialog"],[role="textbox"],[role="searchbox"],[role="combobox"]';
function editing(node){
  // Native sliders and checkboxes don't accept text. Keep the expression
  // keys usable immediately after the operator adjusts those controls.
  if(node?.matches?.('input[type="checkbox"],input[type="range"],input[type="radio"]'))return false;
  return node?.isContentEditable || node?.closest?.(fields);
}

export function expressionKeys(onSmile){
  let held=[],smileDown=false,composing=false,pending='';
  let styles=new Map([['KeyZ','laugh'],['KeyC','wave'],['KeyV','tongue']]),smile='KeyX';
  function bind(list){
    if(!Array.isArray(list)||![3,4].includes(list.length)||new Set(list).size!==list.length||
       !list.every(code=>typeof code==='string'&&/^Key[A-Z]$/.test(code)))return false;
    clear();
    styles=new Map([[list[0],'laugh'],[list[2],'wave']]);
    if(list[3])styles.set(list[3],'tongue');
    smile=list[1];
    return true;
  }
  function clear(){
    held=[];
    pending='';
    smileDown=false;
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
    if(code!==smile&&!styles.has(code))return;
    if(e.defaultPrevented||e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||
       e.getModifierState?.('AltGraph')||composing||e.isComposing||e.keyCode===229||
       e.key==='Dead'||blocked(e))return;
    e.preventDefault();
    if(code===smile){
      if(smileDown)return;
      held=[];
      pending='';
      smileDown=true;
      onSmile();
    }else if(!held.includes(code)){
      held.push(code);
      pending=styles.get(code);
    }
  });
  // Release keys even if focus, modifiers or the input language changed.
  window.addEventListener('keyup',e=>{
    if(e.code===smile)smileDown=false;
    else if(styles.has(e.code))held=held.filter(code=>code!==e.code);
  },true);
  document.addEventListener('compositionstart',()=>{composing=true;clear();});
  document.addEventListener('compositionend',()=>{composing=false;});
  document.addEventListener('focusin',e=>{if(blocked(e))clear();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leave();});
  window.addEventListener('blur',leave);
  window.addEventListener('pagehide',leave);
  return {
    bind,
    get active(){return styles.get(held.at(-1))??'';},
    // A quick tap can begin and end between two 32 fps frames.
    sample(){
      const action=pending||this.active;
      pending='';
      return action;
    },
    clear
  };
}
