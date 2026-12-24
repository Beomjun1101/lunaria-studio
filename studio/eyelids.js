// In the unmirrored image both corner vectors point screen-right. MediaPipe's
// anatomical left eye is already the performer's left. Mirror only on display.
const left=[362,263,[385,380],[386,374],[387,373]];
const right=[33,133,[160,144],[159,145],[158,153]];
const clamp=x=>Math.max(0,Math.min(1,x));
const follow=(a,b,dt,tau)=>a+(b-a)*(1-Math.exp(-dt/tau));

// The bundled face model leaves visibility at its protobuf default of zero.
const valid=p=>Number.isFinite(p?.x) && Number.isFinite(p.y) && p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1 &&
  Number.isFinite(p.z??0) && (p.presence??1)>=.4;

function aperture(points,aspect,[first,last,...pairs]){
  const a=points[first],b=points[last];
  if(!valid(a)||!valid(b))return null;
  // Convert normalized camera coordinates to units of image width. In a
  // profile the projected corners can overlap even with nonzero 3D span.
  const x=b.x-a.x,y=(b.y-a.y)/aspect,z=(b.z??0)-(a.z??0);
  const projected=Math.hypot(x,y),width=Math.hypot(projected,z);
  if(projected<.006||projected<width*.45)return null;

  const gaps=[];
  for(const [upper,lower] of pairs){
    const u=points[upper],v=points[lower];
    if(!valid(u)||!valid(v))continue;
    const dx=v.x-u.x,dy=(v.y-u.y)/aspect,dz=(v.z??0)-(u.z??0);
    const along=((u.x+v.x-2*a.x)*x+(u.y+v.y-2*a.y)*y/aspect)/(2*projected**2);
    if(along<.06||along>.94)continue;
    // Perpendicular distance between lids rejects lateral drift under roll.
    // Bound depth noise so nearly touching lids can still close completely.
    const visible=(x*dy-y*dx)/projected;
    if(visible<-.07*width)continue;
    const space=Math.hypot(y*dz-z*dy,z*dx-x*dz,x*dy-y*dx)/width;
    const gap=Math.max(0,Math.min(space,visible*1.3))/width;
    if(gap<.65)gaps.push(gap);
  }
  // Require two consistent pairs before a gap can teach a resting width.
  // A single remaining pair may be the one that drifted off the eyelid.
  gaps.sort((a,b)=>a-b);
  const gap=gaps.length===3?gaps[1]:
    gaps.length===2&&gaps[1]-gaps[0]<.12?(gaps[0]+gaps[1])/2:undefined;
  return {gap,projected,width};
}

function usable(eye,other){
  return eye&&(!other||eye.width>=other.width*.45&&eye.projected>=other.projected*.38);
}

function closure(state,eye,score,dt){
  if(!eye)return 0;
  const {gap}=eye;
  const blend=Number.isFinite(score)?clamp(score):null;
  // Learn each resting aperture and blendshape floor separately. Never
  // absorb a held wink or a slow half-blink into the neutral expression.
  if(gap>=.14 && (blend??0)<.32){
    state.open??=Math.min(gap,.46);
    if(gap>=state.open*.86){
      state.open=follow(state.open,Math.min(gap,.46),dt,gap>state.open?440:3600);
      if(blend!==null){
        state.floor??=Math.min(blend,.24);
        state.floor=follow(state.floor,Math.min(blend,.24),dt,blend<state.floor?200:2600);
      }
    }
  }
  const floor=state.floor??0;
  const blink=blend===null?null:clamp((blend-floor-.035)/(.64-floor*.45));
  if(gap===undefined)return blink??0;
  const ratio=gap/(state.open??.29);
  const lids=clamp((.91-ratio)/.71);
  if(blink===null)return lids;
  // Let the model refine ambiguous midrange gaps. Preserve the endpoints
  // even with a weak model response during a genuine one-frame blink.
  const delta=blink-lids;
  const ambiguity=4*lids*(1-lids);
  return clamp(lids+delta*ambiguity*(delta>0 ? .48 : .18));
}

// Distinguish a raised opposite cheek from actual contact. Both contours
// must be visible and the muscle signal must agree with their direction.
function unilateral(gap,other,score,opposite){
  if(!Number.isFinite(gap+other+score+opposite))return false;
  const travel=other-gap,lead=score-opposite;
  return gap<.60 && other>.49 && travel>.18 && score>.25 &&
    (lead>.075 || (travel>.30 && score>.34 && lead>-.035));
}

export class Eyelids {
  constructor(){this.reset();}
  reset(){
    this.left={};
    this.right={};
    this.wink=null;
    this.last=-Infinity;
  }

  measure(points,aspect,scores,timeMs,covered){
    if(!points||!Number.isFinite(aspect)||aspect<=0){this.wink=null;return {closedL:0,closedR:0};}
    if(timeMs-this.last>1500)this.reset();
    if(timeMs-this.last>240)this.wink=null;
    const dt=Number.isFinite(timeMs)?Math.max(0,Math.min(120,timeMs-this.last)):0;
    if(Number.isFinite(timeMs))this.last=Math.max(timeMs,this.last);
    const a=covered?.[0]?null:aperture(points,aspect,left);
    const b=covered?.[1]?null:aperture(points,aspect,right);
    // A narrow but finite far eye can fail the same checks as a lost
    // contour. Exclude it from training and use the profile path below.
    const l=usable(a,b)?a:null,r=usable(b,a)?b:null;
    let closedL=closure(this.left,l,scores?.closedL,dt);
    let closedR=closure(this.right,r,scores?.closedR,dt);
    // Blendshapes for a hand-covered lid cannot corroborate a blink or
    // establish a new resting aperture on either side.
    if(covered?.[0]||covered?.[1]){this.wink=null;return {closedL,closedR};}
    // A fast blink often reaches only the closing edge between two
    // captures. Use bilateral muscle evidence even when the landmarks
    // lag by one sample. Never turn a one-sided wink into a blink.
    const leftScore=scores?.closedL-(this.left.floor??0);
    const rightScore=scores?.closedR-(this.right.floor??0);
    // A strong wink can also lift the cheek under the open eye. Protect
    // the open side when the two contours clearly disagree, even if the
    // blendshapes have cross-talk. A partial, fast wink needs *both* the
    // muscle signal and some actual movement on that side.
    if(l&&r&&Math.abs(scores?.yaw??0)<.98){
      const gapL=l.gap/(this.left.open??.29),gapR=r.gap/(this.right.open??.29);
      const left=gapL<gapR;
      const gap=left?gapL:gapR,other=left?gapR:gapL;
      const score=left?leftScore:rightScore,opposite=left?rightScore:leftScore;
      if(unilateral(gap,other,score,opposite)){
        if(this.wink?.left!==left)this.wink={left,since:timeMs};
        const age=Number.isFinite(timeMs-this.wink.since)?Math.max(0,timeMs-this.wink.since):0;
        // Protect the open eye *before* the binocular fast-blink path.
        // A soft squeeze needs more than one capture. Strong one-frame
        // winks still survive a slow camera. No hold across a true blink.
        const contact=(gap<.40&&score>.38)||(gap<.56&&score>.30&&age>=42);
        const shut=contact?1:Math.max(left?closedL:closedR,clamp((score-.47)/.28));
        const open=Math.min(left?closedR:closedL,clamp((.91-other)/.71))*
          (.16+.20*Math.exp(-age/95));
        return left?{closedL:shut,closedR:open}:{closedL:open,closedR:shut};
      }
      this.wink=null;
      // Compare the measured gaps directly. Cheek lift can make the
      // blended closures look equal even when one lid is still open.
      // A leading muscle signal can veto a paired blink before contact,
      // but only separated contours can amplify a short wink.
      const protect=(gap,other,score,opposite)=>other>.69&&score>.60&&
        score-opposite+.25*clamp((other-gap)/.33)>.19;
      const wink=(value,gap,other,score)=>gap<.73&&other-gap>.15?
        Math.max(value,clamp((score-.47)/.28)):value;
      if(protect(gapL,gapR,leftScore,rightScore))return {
        closedL:wink(closedL,gapL,gapR,leftScore),
        closedR:Math.min(closedR,clamp((.91-gapR)/.71))
      };
      if(protect(gapR,gapL,rightScore,leftScore))return {
        closedL:Math.min(closedL,clamp((.91-gapL)/.71)),
        closedR:wink(closedR,gapR,gapL,rightScore)
      };
    }else this.wink=null;
    const asymmetry=Math.abs(closedL-closedR);
    if(l&&r&&asymmetry<.62&&Math.min(leftScore,rightScore)>.32&&Math.abs(scores.yaw??0)<.95){
      const strength=clamp((Math.min(leftScore,rightScore)-.32)/.30);
      const measured=Math.min(closedL,closedR);
      const both=strength*clamp((measured+.12)/.32+strength*.62);
      closedL=Math.max(closedL,both);
      closedR=Math.max(closedR,both);
    }
    // Near profile, the far eye may be edge-on. Keep it paired with
    // the visible eye only with independent evidence of closure.
    if(Math.abs(scores?.yaw)>.47&&Math.min(leftScore,rightScore)>.28){
      if(!l&&r&&closedR>.7)closedL=closedR;
      if(!r&&l&&closedL>.7)closedR=closedL;
    }
    return {closedL,closedR};
  }
}
