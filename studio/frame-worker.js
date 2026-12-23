// Browsers suspend requestAnimationFrame when a different tab is selected.
self.onmessage=({data})=>{
  const interval=1000/data;
  let next=performance.now()+interval;
  function tick(){
    const now=performance.now();
    if(now>=next){
      self.postMessage(null);
      next+=Math.max(1,Math.floor((now-next)/interval)+1)*interval;
    }
    setTimeout(tick,Math.max(1,next-performance.now()));
  }
  tick();
};
