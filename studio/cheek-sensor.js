// Two short scans along the sides of the face. Nothing is written to a
// visible canvas. Only a width in units of the upper face leaves sample().
const span=128,width=48,height=24,inner=32,top=30;
const visible=p=>p?.x>0&&p.x<1&&p.y>0&&p.y<1&&(p.presence??1)>=.4;

// Find the skin boundary on a three-row strip, from cheek towards background.
// Relative brightness and chromaticity differences use the same frame for
// both samples. The reference is local, with no assumed skin or room colour.
function boundary(pixels,y){
  let best=.071,position;
  let red=0,blue=0,light=0;
  const start=y*width*4,stride=width*4;
  for(let i=start;i<start+6*4;i+=4){
    red+=pixels[i];
    blue+=pixels[i+2];
    light+=pixels[i]+pixels[i+1]+pixels[i+2];
  }
  if(light<6*72||light>6*744)return;
  const r0=red/light,b0=blue/light;
  // Two columns on either side of a candidate edge, averaged vertically.
  for(let x=10;x<=42;x++){
    let r=0,g=0,b=0,R=0,G=0,B=0;
    const mid=start+4*x;
    for(let row=mid-stride;row<=mid+stride;row+=stride){
      r+=pixels[row-8]+pixels[row-4];
      g+=pixels[row-7]+pixels[row-3];
      b+=pixels[row-6]+pixels[row-2];
      R+=pixels[row]+pixels[row+4];
      G+=pixels[row+1]+pixels[row+5];
      B+=pixels[row+2]+pixels[row+6];
    }
    const a=r+g+b,c=R+G+B;
    if(a<.34*light||a>1.65*light)continue;
    const deviation=Math.abs(r/a-r0)+Math.abs(b/a-b0);
    if(deviation>.095)continue;
    const intensity=Math.abs(a-c)/(a+c);
    const chroma=c>180?Math.abs(r/a-R/c)+Math.abs(b/a-B/c):0;
    const contrast=(intensity+1.65*chroma)*(1-5*deviation);
    if(contrast>best){best=contrast;position=x;}
  }
  return position;
}

function radius(pixels){
  // Require consistent edges both above and below the cheek centre. Using
  // opposing rows avoids reporting a wider cheek if its lower edge is lost.
  const rows=[];
  for(let y=1;y<height/2;y+=2){
    const a=boundary(pixels,y),b=boundary(pixels,height-1-y);
    if(a!==undefined&&b!==undefined)rows.push((a+b)/2);
  }
  if(rows.length<4)return;
  rows.sort((a,b)=>a-b);
  const middle=rows.slice(1,-1);
  if(middle.at(-1)-middle[0]>3.5)return;
  return (inner+middle.reduce((sum,x)=>sum+x,0)/middle.length)/span;
}

export class CheekSensor {
  #ctx;
  unavailable=false;
  constructor(){
    try{
      this.#ctx=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
      this.unavailable=!this.#ctx?.getImageData;
    }catch{this.unavailable=true;}
  }

  // Radius is typically around .44 with a relaxed mouth. A 3% outward
  // shift on each side adds .03. Calibrate against the user's neutral and
  // held puff, rejecting separation below ~.012 (1.5 sampled pixels).
  sample(frame,points,pose){
    if(this.unavailable||pose.mouthCovered||pose.eyeCovered||pose.occluded||
      Math.abs(pose.yaw)>.30||Math.abs(pose.pitch)>.55||pose.jaw>.10||pose.smile>.40)return;
    const [a,b,c,d,u,v]=[127,356,234,454,13,14].map(i=>points?.[i]);
    if(![a,b,c,d,u,v].every(visible))return;
    const w=frame.videoWidth||frame.width,h=frame.videoHeight||frame.height;
    const dx=(b.x-a.x+d.x-c.x)*w/2,dy=(b.y-a.y+d.y-c.y)*h/2;
    const length=Math.hypot(dx,dy);
    if(!(length>=80&&dx>.82*length))return;
    const cos=dx/length,sin=dy/length,k=span/length;
    const gap=((v.y-u.y)*h*cos-(v.x-u.x)*w*sin)/length;
    if(Math.abs(gap)>.029)return;
    const cx=(a.x+b.x+c.x+d.x)*w/4,cy=(a.y+b.y+c.y+d.y)*h/4;
    const halfW=(width*cos+height*Math.abs(sin))/(2*k);
    const halfH=(height*cos+width*Math.abs(sin))/(2*k);
    const ctx=this.#ctx;
    const measure=side=>{
      const offset=side*(inner+width/2),down=top+height/2;
      const x=cx+(cos*offset-sin*down)/k-halfW;
      const y=cy+(sin*offset+cos*down)/k-halfH;
      if(x<0||y<0||x+2*halfW>w||y+2*halfH>h)return;
      let pixels;
      try{
        ctx.setTransform(side*k*cos,-k*sin,side*k*sin,k*cos,
          -inner-side*k*(cx*cos+cy*sin),-top-k*(cy*cos-cx*sin));
        ctx.drawImage(frame,x,y,2*halfW,2*halfH,x,y,2*halfW,2*halfH);
        try{pixels=ctx.getImageData(0,0,width,height).data;}
        catch{this.unavailable=true;return;}
        return radius(pixels);
      }catch{return;}
      finally{
        pixels?.fill(0);
        try{
          ctx.setTransform(1,0,0,1,0,0);
          ctx.clearRect(0,0,width,height);
        }catch{this.dispose();}
      }
    };
    const left=measure(-1);
    if(left===undefined||this.unavailable)return;
    const right=measure(1);
    if(right===undefined||this.unavailable||Math.abs(left-right)>.065)return;
    // A one-sided contour change (a hand, hair or a turn) is insufficient.
    return Math.min(left,right);
  }
  dispose(){
    this.#ctx=null;
    this.unavailable=true;
  }
}
