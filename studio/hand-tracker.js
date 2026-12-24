const clamp=x=>Math.min(1,Math.max(0,x));

// Wrist estimates can trail a fast hand, especially when the pose detector
// runs less often. A distant or hidden wrist provides no identity evidence.
function visible(wrist) {
  return wrist && [wrist.x,wrist.y,wrist.confidence].every(Number.isFinite) && wrist.confidence>.3 &&
    (wrist.age==null||wrist.age<=165);
}

function support(hand,wrist) {
  if(!visible(wrist))return 0;
  const d=Math.hypot(hand.x-wrist.x,hand.y-wrist.y);
  // Broad tolerance for lag plus a narrow peak for two wrists under the chin.
  const broad=clamp(1-(d/.86)**2)**2;
  const close=clamp(1-(d/.25)**2)**2;
  return clamp((wrist.confidence-.3)/.5)*(broad+.5*close);
}

// Assign detections globally. A wrist may cross the face centre or be
// occluded for a few frames, so screen order alone is not an identity.
export class HandTracker {
  tracks = [null,null];
  match(hands,now,wrists=[]) {
    const tracks=this.tracks.map(t=>t && now-t.time<=410 ? t:null);
    const [a,b]=hands.filter(h=>h && [h.x,h.y,h.angle].every(Number.isFinite));
    if(!a)return [null,null];
    const singleUnguided=!b&&!wrists?.some(visible);
    // The pose model runs independently and can still describe the previous
    // frame. During a crossing those old wrists may coincide with the wrong
    // palms. Prefer motion and handedness until fresh joints arrive.
    const lagged=tracks.some((t,i)=>{
      const w=wrists?.[i];
      if(!t || !visible(w) || now-t.time>155)return false;
      const dt=now-t.time;
      // A long interval may contain a complete crossing before we have a
      // velocity estimate. The last body frame cannot break this tie.
      if(dt>0 && w.age>=dt*.75 && Math.hypot(w.x-t.x,w.y-t.y)<.08 &&
          (dt>65||!b&&Math.hypot(a.x-t.x,a.y-t.y)>.15))return true;
      return Math.hypot(t.vx,t.vy)*dt>.15 &&
        (w.age>=dt*.75 || Math.hypot(w.x-t.x,w.y-t.y)<.065);
    });
    const profile=hand=>{
      const hints=lagged?[0,0]:[support(hand,wrists?.[0]),support(hand,wrists?.[1])];
      const distance=tracks.map(t=>{
        if(!t)return Infinity;
        const dt=Math.min(130,now-t.time);
        return Math.hypot(hand.x-t.x-t.vx*dt,hand.y-t.y-t.vy*dt);
      });
      // Keep the motion prediction through a brief pose swap. A wrist that
      // repeatedly disagrees can correct a bad initial hand label, though.
      const fit=tracks.map((t,i)=>!t || t.conflicts>=2 ? 0 :
        clamp((230-(now-t.time))/120)*clamp((.45-distance[i])/.36));
      return {hand,hints,distance,fit:Math.max(...fit)};
    };
    const rows=b?[profile(a),profile(b)]:[profile(a)];
    // A good prediction for either hand also identifies the other, even
    // when one of the two just came back from an occlusion.
    const mismatch=1-Math.max(...rows.map(row=>row.fit));
    const guide=.075+2.9*mismatch;
    // Two wrists can occupy the same point under the chin. At that instant
    // labels may reverse while the two palm normals are still distinct.
    // Use this cue only while both hands remain broadside and close, never
    // while either wrist turns edge-on or is returning from an occlusion.
    const opposed=(a,b)=>Math.abs(a.facing)>.35&&Math.abs(b.facing)>.35&&
      a.facing*b.facing<0&&(a.orientation??1)>.5&&(b.orientation??1)>.5;
    const touching=b&&tracks.every(t=>t&&now-t.time<160)&&
      Math.hypot(a.x-b.x,a.y-b.y)<.21&&opposed(a,b)&&opposed(...tracks);
    const [first,second]=rows.map(({hand,hints,distance})=>{
      const cost=tracks.map((t,i)=>{
        const side=i?1:-1;
        const label=hand.side===-side && Number.isFinite(hand.confidence) ? clamp((hand.confidence-.5)*2) : 0;
        if(!t){
          // A single fast-moving hand can pass the other wrist. Confirm
          // that association across samples before activating the idle arm.
          const active=tracks[1-i];
          if(!b && active && now-active.time<145 && active.conflicts<2){
            const jump=Math.hypot(hand.x-active.x,hand.y-active.y);
            if(!singleUnguided || jump<1.75 || hand.side!==side || hand.confidence<.85)return Infinity;
          }
          return .55+.25*Math.min(2,Math.max(0,-hand.x*side))+1.15*label-guide*hints[i];
        }
        if(singleUnguided && !tracks[1-i] && t.conflicts>=2 && label>.7)return Infinity;
        // A single palm stopping over the last position of its hidden
        // partner should stay on the moving arm. Compare the stop and
        // velocity predictions, and discount a stale rival. Drop the
        // preference when the other palm returns or pose evidence wins.
        const other=tracks[1-i];
        const stale=!b && other && t.time<other.time && now-other.time<145 && other.conflicts<2;
        const stopped=!b && other && t.time>other.time ? Math.hypot(hand.x-t.x,hand.y-t.y)+.08:Infinity;
        // Trust a consistent trajectory even when a label flips. Across
        // a long gap with no good match, soften the extrapolated distance.
        // At very low capture rates two hands can exchange positions
        // between consecutive frames. If their apparent sizes are
        // distinct, use disparity only to support a matching label.
        const disparity=other && label>.7 && [t.size,other.size,hand.size].every(Number.isFinite)
          ? clamp((Math.abs(hand.size-t.size)-Math.abs(hand.size-other.size)-.025)/.05):0;
        const gap=clamp((now-t.time-70)/60)*Math.max(clamp(2*mismatch),disparity);
        const weight=Math.max(Math.min(.29,.025+distance[i]),Math.min(.68,t.uncertainty*1.4),
          stale?.65:0,(.63+.62*disparity)*gap);
        const motion=Math.min(2.2,distance[i],stopped)*(1-.56*gap);
        const identity=touching
          ? .32*weight*label+(t.facing*hand.facing<0 ? .35:0)
          : weight*label;
        return motion+identity+(stale?.11:0)+.08*(1-Math.cos(t.angle-hand.angle))-guide*hints[i];
      });
      return {hand,hints,delta:cost[0]-cost[1]};
    });
    // Comparing both differences minimizes the cost over both permutations.
    const pair=first.delta<=(second?.delta??0)?[first,second]:[second,first];
    return pair.map((match,i)=>{
      if(!match){
        // Do not keep a duplicate prediction on the abandoned arm after
        // sustained wrist evidence corrected an initial misassignment.
        if(tracks[i]?.conflicts>=2)this.tracks[i]=null;
        return null;
      }
      const {hand:h,hints}=match;
      const t=tracks[i];
      const dt=t?now-t.time:Infinity;
      const decay=Math.exp(-dt/36);
      const velocity=key=>dt>0&&dt<200 ?
        decay*t['v'+key]+(1-decay)*Math.max(-.012,Math.min(.012,(h[key]-t[key])/dt)) : 0;
      // An actual change of hands with no pose estimate needs repeated
      // evidence after a jump, not one flipped label during a wave.
      const opposite=i?-1:1;
      const replacement=singleUnguided && t && h.side===opposite && h.confidence>.85 &&
        (t.conflicts || (h.x*opposite>.2 && Math.hypot(h.x-t.x,h.y-t.y)>.55));
      const conflicts=hints[1-i]-hints[i]>.48 || replacement ? (t?.conflicts??0)+1 : 0;
      const vx=velocity('x'),vy=velocity('y');
      // A fast reversal makes a linear forecast less trustworthy, even if
      // it happens to land exactly on the other hand.
      const uncertainty=dt>0&&dt<200 ? Math.hypot(vx-t.vx,vy-t.vy)*dt : 0;
      this.tracks[i]={x:h.x,y:h.y,angle:h.angle,size:h.size,facing:h.facing,
        orientation:h.orientation,vx,vy,time:now,conflicts,uncertainty};
      return h;
    });
  }
}
