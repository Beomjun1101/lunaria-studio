// Assign detections globally. A wrist may cross the face centre or be
// occluded for a few frames, so screen order alone is not an identity.
export class HandTracker {
  tracks = [null,null];
  match(hands,now) {
    const cost = (hand,i) => {
      const side=i?1:-1, t=this.tracks[i];
      const label = hand.side===side || !Number.isFinite(hand.confidence) ? 0 : Math.max(0,(hand.confidence-.5)*2);
      // Starting a new track has a cost. A brief handedness flip while
      // a single hand rotates shouldn't transfer it to the idle arm.
      if (!t || now-t.time>410) return .55+.25*Math.min(2,Math.max(0,-hand.x*side))+1.15*label;
      const dt=Math.min(90,now-t.time);
      const distance=Math.hypot(hand.x-t.x-t.vx*dt,hand.y-t.y-t.vy*dt);
      // During a crossing the classifier can reverse both labels at once.
      // Prefer the predicted wrist while it is close and recently observed.
      const weight=Math.min(.29,.025+distance);
      return Math.min(2.2,distance) + weight*label + .08*(1-Math.cos(t.angle-hand.angle));
    };
    const [a,b]=hands.filter(h=>h && [h.x,h.y,h.angle].every(Number.isFinite));
    let pair=[null,null];
    if (a && b) pair=cost(a,0)+cost(b,1)<=cost(a,1)+cost(b,0)?[a,b]:[b,a];
    else if(a) pair[cost(a,0)<cost(a,1)?0:1]=a;
    pair.forEach((h,i)=>{
      if (!h) return;
      const t=this.tracks[i];
      const dt=t?now-t.time:Infinity;
      const decay=Math.exp(-dt/36);
      const velocity=key=>dt>0&&dt<200 ?
        decay*t['v'+key]+(1-decay)*Math.max(-.012,Math.min(.012,(h[key]-t[key])/dt)) : 0;
      this.tracks[i]={...h,vx:velocity('x'),vy:velocity('y'),time:now};
    });
    return pair;
  }
}
