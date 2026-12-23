export const FPS=32;
export const interval=1000/FPS;

// Keep the fractional remainder on displays whose refresh rate isn't a
// multiple of 32. Skip stale deadlines instead of running a burst of frames.
export class FrameClock {
  next=0;
  due(now){
    if(now+.02<this.next)return false;
    const elapsed=Math.max(0,now-this.next);
    this.next+=interval*(1+Math.floor((elapsed+.02)/interval));
    return true;
  }
}
