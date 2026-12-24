// A transient mouth patch in lip coordinates. Only a scalar leaves the
// detector. The canvas is never attached to the page or a display stream.
const width=40,height=36,span=32,top=6;
const unit=x=>Math.min(1,Math.max(0,x));
const visible=p=>p?.x>0&&p.x<1&&p.y>0&&p.y<1&&(p.presence??1)>=.4;

function score(data,inner,rim){
  // Compare chroma against the skin immediately beside the mouth, under
  // the same lighting. Normalizing by intensity also reduces exposure bias.
  let light=0,pink=0,count=0;
  for(let y=top+4;y<height-4;y++)for(const x of [1,2,3,36,37,38]){
    const i=(y*width+x)*4;
    const r=data[i],g=data[i+1],b=data[i+2],sum=r+g+b;
    if(!data[i+3]||sum<75||sum>744)continue;
    light+=sum;
    pink+=(r+b-2*g)/sum;
    count++;
  }
  if(count<60)return;
  const reference=pink/count,minimum=Math.max(84,.40*light/count);
  // A protrusion crosses the lower lip. A red band on that lip, teeth,
  // or a tongue visible only inside the mouth must not be enough.
  let start,rows=0,quality=0,best=0,band,run=0;
  for(let y=top;y<height;y++){
    let ink=0,centre=0,left=0,right=0;
    for(let x=6;x<34;x++){
      const i=(y*width+x)*4;
      const r=data[i],g=data[i+1],b=data[i+2],sum=r+g+b;
      if(sum<minimum||!data[i+3]||r-g<sum*.045)continue;
      const weight=unit(((r+b-2*g)/sum-reference-.038)/.083);
      if(x>=9&&x<31)ink+=weight;
      if(x>=16&&x<24)centre+=weight;
      if(x<10)left+=weight;
      if(x>=30)right+=weight;
    }
    if(ink<4||centre<2.5){
      // Tolerate a single row of specular highlights at the lip.
      if(rows&&y-start>rows){
        best=Math.max(best,run);
        rows=quality=run=0;
        band=undefined;
      }
      continue;
    }
    if(!rows)start=y;
    rows++;
    if(Math.min(left,right)>=1.5)band=y;
    quality+=unit(ink/10)*unit(centre/5);
    if(start>inner+1||rows<5)continue;
    const extent=y+1-rim;
    const bridge=unit((inner-start+.5)/2.5);
    // A speaking mouth can show pink in its lower half. If the rim
    // estimate drifts upward, that band alone can appear to cross the lip.
    // Discount it unless the tip extends well clear of the estimated rim.
    const depth=inner-start-.54*(inner-top);
    const lowBand=unit(-depth/3)*(1-unit((extent-5)/2));
    const reach=unit((extent+.5)/5)*(.18+.82*bridge)*(1-.8*lowBand);
    // The face mesh sometimes follows the tip instead of the obscured
    // lower lip. Only a deep, connected region reaching that rim should
    // be able to cross the normal onset threshold even without calibration.
    const covered=.78*unit((extent+2.5)/2)*unit(depth/3)*unit((rows-6)/5);
    const shape=unit((rows-3)/5)*Math.sqrt(quality/rows);
    // The coloured lower lip spans both flanks. Even if landmark 17
    // slipped upwards, a tongue inside the mouth ends at that band. Allow
    // for the curved bottom of the lip before counting a narrower tip.
    // At the sampled flanks (about 11/16 of the lip radius), the arc of
    // an elliptical lip leaves ~17% of its height and one or two rows.
    const overhang=band===undefined?0:y-band-(1.5+.17*(band-top));
    // When the lower-lip landmark settles on the moving tongue, the
    // narrow tip still extends beyond the two visible sides of the lip.
    // Require a connected, deep patch before trusting those sides.
    const flankTip=.80*unit((overhang-1.5)/3)*unit((rows-6)/4)*unit(depth/2)*unit((extent+6)/2);
    const tip=Math.max(flankTip,unit((overhang-1)/3)*unit((extent-1)/4));
    const evidence=band===undefined?
      1-.85*unit((start-top-3)/2)*unit((5-extent)/2):unit(overhang);
    // Judge a connected patch at its bottom, after both flanks are known.
    run=Math.max(reach,covered,tip)*shape*evidence;
  }
  return Math.max(best,run);
}

export class TongueSensor {
  #ctx;
  unavailable=false;
  constructor(){
    try{
      const canvas=new OffscreenCanvas(width,height);
      this.#ctx=canvas.getContext('2d',{willReadFrequently:true});
      this.unavailable=!this.#ctx?.getImageData;
    }catch{this.unavailable=true;}
  }
  sample(frame,points,pose){
    if(this.unavailable||pose.mouthCovered||Math.abs(pose.yaw)>.61||Math.abs(pose.pitch)>.60)return;
    const a=points[61],b=points[291],upper=points[13],lower=points[14],lip=points[17];
    if(![a,b,upper,lower,lip].every(visible))return;
    const w=frame.videoWidth||frame.width,h=frame.videoHeight||frame.height;
    const dx=(b.x-a.x)*w,dy=(b.y-a.y)*h,length=Math.hypot(dx,dy);
    if(!(length>=20&&dx>.64*length))return;
    const cos=dx/length,sin=dy/length,k=span/length;
    const along=p=>((p.x-a.x)*w*cos+(p.y-a.y)*h*sin)*k;
    const down=p=>((p.y-upper.y)*h*cos-(p.x-upper.x)*w*sin)*k;
    const gap=down(lower),edge=down(lip);
    if(Math.abs(along(upper)-span/2)>6||Math.abs(along(lower)-span/2)>6||
      gap<-.75||edge<gap||edge>height-top-2)return;
    if(gap<.85)return 0;
    const cx=upper.x*w,cy=upper.y*h;
    // Translate and de-roll about the upper lip. Reject patches clipped by
    // a frame edge rather than reading a partial mouth against black.
    const midX=cx-sin*(height/2-top)/k,midY=cy+cos*(height/2-top)/k;
    const halfW=(width*cos+height*Math.abs(sin))/(2*k);
    const halfH=(height*cos+width*Math.abs(sin))/(2*k);
    const x=midX-halfW,y=midY-halfH;
    if(x<0||y<0||midX+halfW>w||midY+halfH>h)return;
    const ctx=this.#ctx;
    let pixels;
    try{
      ctx.setTransform(k*cos,-k*sin,k*sin,k*cos,width/2-k*(cx*cos+cy*sin),top-k*(cy*cos-cx*sin));
      ctx.drawImage(frame,x,y,2*halfW,2*halfH,x,y,2*halfW,2*halfH);
      try{pixels=ctx.getImageData(0,0,width,height).data;}
      catch{this.unavailable=true;return;}
      return score(pixels,top+gap,top+edge);
    }catch{
      // A closed video frame must not interrupt normal face tracking.
      return;
    }finally{
      pixels?.fill(0);
      try{
        ctx.setTransform(1,0,0,1,0,0);
        ctx.clearRect(0,0,width,height);
      }catch{
        this.#ctx=null;
        this.unavailable=true;
      }
    }
  }
}
