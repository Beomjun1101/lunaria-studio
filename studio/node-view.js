// This part also runs in the detector worker. Copy only the 2D contours we
// draw: no source frames, depth, transformation matrices or detector objects.
const outline=[10,297,284,389,454,361,397,379,400,152,176,150,172,132,234,162,54,67];
const lips=[61,40,37,0,267,270,291,321,314,17,84,91];
const opening=[78,81,13,311,308,402,14,178];
const eyesBySide=[
  {brow:[336,296,334,293,300],lid:[362,385,386,387,263,373,374,380],iris:473},
  {brow:[70,63,105,66,107],lid:[33,160,159,158,133,153,145,144],iris:468}
];
const visible=p=>Number.isFinite(p?.x)&&Number.isFinite(p.y)&&
  p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1&&(p.presence??1)>=.4;
const level=v=>Number.isFinite(v)?Math.min(1,Math.max(0,v)):null;

export function collectFaceNodes(points,eyes,pose){
  const at=i=>{
    const p=points?.[i];
    return visible(p)?{x:p.x,y:p.y}:null;
  };
  const mouth=pose?.mouthCovered?{}:{lips:lips.map(at),opening:opening.map(at),
    ...(Number.isFinite(pose?.puff)?{puff:level(pose.puff)}:{}),
    ...(Number.isFinite(pose?.tongue)?{tongue:level(pose.tongue)}:{}),
    jaw:level(pose?.jaw),smile:level(pose?.smile),round:level(pose?.round)};
  return {
    outline:outline.map(at),...mouth,
    eyes:eyesBySide.map(({brow,lid,iris},i)=>visible(eyes?.[i])?
      {brow:brow.map(at),lid:lid.map(at),iris:at(iris)}:null)
  };
}

export function nodeStatus(nodes){
  // A detector can briefly hold an occluded lid to keep the avatar still.
  // Its diagnostic readout must reflect missing evidence instead.
  const tracked=visible(nodes?.face)&&Boolean(nodes.eyes?.some(visible));
  const eye=(i,closed)=>!tracked||!visible(nodes.eyes[i])||!Number.isFinite(closed)?'미인식':
    closed>=.8?'감음':closed>.32?'반쯤':'뜸';
  const d=nodes?.detail;
  const mouth=!tracked||!visible(nodes.features?.mouth)||!Number.isFinite(d?.jaw)?'미인식':
    d.tongue>.42?'메롱':d.puff>.45?'볼 빵빵':
    d.round>.38?'오므림':d.jaw>.34?'크게 벌림':d.jaw>.10?'벌림':d.smile>.34?'미소':'다묾';
  return {tracked,left:eye(0,nodes?.blink?.closedL),right:eye(1,nodes?.blink?.closedR),mouth};
}

const fingers=[[0,1,2,3,4],[0,5,6,7,8],[9,10,11,12],[13,14,15,16],[17,18,19,20],[5,9,13,17,0]];
const sides=['#65ebd6','#c2a2ff'],lipColor='#ffaac3',neutral='#b2c4ed',ink='#0e1324';
const font=' "Apple SD Gothic Neo","Malgun Gothic",sans-serif';

function readouts(ctx,status,width,height,scale){
  const y=height-64*scale;
  ctx.fillStyle='#191f36';
  ctx.fillRect(0,y,width,height-y);
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  ctx.font='600 '+22*scale+'px'+font;
  for(const [i,title,value,color] of [[0,'왼눈',status.left,sides[0]],
    [1,'오른눈',status.right,sides[1]],[2,'입',status.mouth,lipColor]]){
    const center=width*(i+.5)/3;
    ctx.fillStyle=value==='미인식'?'#9faac2':color;
    ctx.fillRect(center-24*scale,y,48*scale,3*scale);
    ctx.fillText(title+'  '+value,center,y+34*scale,width/3-12*scale);
  }
}

// Supplied nodes are measurements only. Never sample anything from another
// canvas or media element. Alignment uses the same centered fit as jointFrame.
export function drawNodeView(ctx,nodes,{overlay=false,mirror=true,labels=!overlay,
  width=ctx.canvas.width,height=ctx.canvas.height}={}){
  const scale=Math.min(width/640,height/480);
  const area=height-(labels?64*scale:0);
  const aspect=Number.isFinite(nodes?.aspect)&&nodes.aspect>0?nodes.aspect:width/area;
  const w=Math.min(width,area*aspect),h=w/aspect;
  const px=p=>(width-w)/2+(mirror?1-p.x:p.x)*w;
  const py=p=>(area-h)/2+p.y*h;
  ctx.save();
  try{
    ctx.setTransform(1,0,0,1,0,0);
    ctx.globalAlpha=1;
    ctx.globalCompositeOperation='source-over';
    ctx.clearRect(0,0,width,height);
    ctx.fillStyle=ink;
    ctx.fillRect(0,0,width,height);
    if(!(scale>0))return;
    const status=nodeStatus(nodes);
    if(!overlay){
      const step=Math.max(16,48*scale);
      ctx.fillStyle='#191f34';
      for(let x=width/2%step;x<width;x+=step)ctx.fillRect(x,0,1,area);
      for(let y=area/2%step;y<area;y+=step)ctx.fillRect(0,y,width,1);
    }
    ctx.lineCap=ctx.lineJoin='round';
    const stroke=(color,size)=>{
      ctx.strokeStyle=color;
      ctx.lineWidth=size*scale;
      ctx.stroke();
    };
    function chain(points,indices=points.keys(),loop=false){
      let connected=false,complete=true;
      for(const i of indices){
        const p=points[i];
        if(!visible(p)){connected=false;complete=false;continue;}
        if(connected)ctx.lineTo(px(p),py(p));
        else ctx.moveTo(px(p),py(p));
        connected=true;
      }
      if(connected&&complete&&loop)ctx.closePath();
      return connected&&complete;
    }
    function dot(p,size,color){
      if(!visible(p))return;
      ctx.beginPath();
      ctx.arc(px(p),py(p),size*scale,0,2*Math.PI);
      ctx.fillStyle=color;
      ctx.fill();
      if(size>=3)stroke(ink,1.6);
    }
    function curve(line,color,size,loop=false){
      if(!line?.length)return;
      ctx.beginPath();
      const complete=chain(line,undefined,loop);
      stroke(color,size);
      return complete;
    }

    if(status.tracked){
      const d=nodes.detail;
      curve(d?.outline,'#8799c9',2,true);
      dot(nodes.features?.nose,2.8,neutral);
      dot(nodes.features?.chin,2.8,neutral);
      for(let i=0;i<2;i++){
        if(!visible(nodes.eyes[i]))continue;
        const eye=d?.eyes?.[i],color=sides[i];
        curve(eye?.brow,color,2.2);
        if(!eye?.lid?.some(visible)){
          dot(nodes.eyes[i],3.8,color);
          continue;
        }
        // Clip the iris to the actual lid opening. Never draw a held iris
        // through a closed lid or join across a missing contour point.
        const complete=curve(eye.lid,color,1.9,true);
        if(complete&&visible(eye.iris)&&(i?status.right:status.left)!=='감음'){
          const a=eye.lid[0],b=eye.lid[4];
          ctx.save();
          ctx.clip();
          dot(eye.iris,Math.max(1.8,.14*Math.hypot(px(a)-px(b),py(a)-py(b))/scale),color);
          ctx.restore();
        }
      }
      if(status.mouth!=='미인식'){
        curve(d.lips,lipColor,1.9,true);
        curve(d.opening,'#ffe7ea',1.4,true);
      }
    }
    const arms=nodes?.arms;
    const a=arms?.[0]?.shoulder,b=arms?.[1]?.shoulder;
    curve([a,b],'#8799c9',2.5);
    const chin=nodes?.features?.chin;
    if(status.tracked&&visible(a)&&visible(b)&&visible(chin)){
      const middle={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
      if(middle.y>chin.y)curve([chin,middle],'#8799c9',2);
    }
    for(let i=0;i<2;i++){
      const arm=arms?.[i],hand=nodes?.hands?.[i];
      const wrist=visible(hand?.[0])?hand[0]:arm?.wrist;
      curve([arm?.shoulder,arm?.elbow,wrist],sides[i],4.6);
      dot(arm?.shoulder,7,sides[i]);
      dot(arm?.elbow,7,sides[i]);
    }
    for(let i=0;i<2;i++){
      const hand=nodes?.hands?.[i];
      if(hand){
        ctx.beginPath();
        for(const indices of fingers)chain(hand,indices);
        stroke(sides[i],2.6);
        for(let k=1;k<=20;k++)dot(hand[k],k%4?3.6:4.6,k%4?sides[i]:'#fff');
      }
      dot(visible(hand?.[0])?hand[0]:arms?.[i]?.wrist,6,sides[i]);
    }
    if(labels){
      if(!status.tracked&&!arms?.some(Boolean)&&!nodes?.hands?.some(Boolean)){
        ctx.font='600 '+25*scale+'px'+font;
        ctx.textAlign='center';
        ctx.textBaseline='middle';
        ctx.fillStyle=neutral;
        ctx.fillText('얼굴 인식 대기 중',width/2,area/2);
      }
      readouts(ctx,status,width,height,scale);
    }
    return status;
  }finally{ctx.restore();}
}
