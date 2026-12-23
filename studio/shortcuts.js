const styles=new Map([['KeyZ','laugh'],['KeyC','talk']]);
const fields='input,textarea,select,dialog,[role="dialog"],[role="alertdialog"],[role="textbox"],[role="searchbox"],[role="combobox"]';
function editing(node){
  return node?.isContentEditable || node?.closest?.(fields);
}

export function expressionKeys(onSmile){
  let held=[],smileDown=false,composing=false;
  function clear(){
    held=[];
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
    if(code!=='KeyX'&&!styles.has(code))return;
    if(e.defaultPrevented||e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||
       e.getModifierState?.('AltGraph')||composing||e.isComposing||e.keyCode===229||
       e.key==='Dead'||blocked(e))return;
    e.preventDefault();
    if(code==='KeyX'){
      if(smileDown)return;
      held=[];
      smileDown=true;
      onSmile();
    }else if(!held.includes(code))held.push(code);
  });
  // Release keys even if focus, modifiers or the input language changed.
  window.addEventListener('keyup',e=>{
    if(e.code==='KeyX')smileDown=false;
    else if(styles.has(e.code))held=held.filter(code=>code!==e.code);
  },true);
  document.addEventListener('compositionstart',()=>{composing=true;clear();});
  document.addEventListener('compositionend',()=>{composing=false;});
  document.addEventListener('focusin',e=>{if(blocked(e))clear();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leave();});
  window.addEventListener('blur',leave);
  window.addEventListener('pagehide',leave);
  return {get active(){return styles.get(held.at(-1))??'';},clear};
}
