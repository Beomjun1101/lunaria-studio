// Browsers suspend requestAnimationFrame when a different tab is selected.
self.onmessage=({data})=>{
  const interval=1000/data.fps;
  // Match the preview's deadline even though the worker has its own time
  // origin. Starting a second, unsynchronized timer can skip every other tick.
  let next=data.deadline-performance.timeOrigin;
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
