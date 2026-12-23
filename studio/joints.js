// This view lives in the control panel. Never paint camera pixels or
// diagnostic landmarks into the avatar, the recording or the output stream.
const colors=['#65ebd6','#c2a2ff'];
const fingers=[[0,1,2,3,4],[0,5,6,7,8],[9,10,11,12],[13,14,15,16],[17,18,19,20],[5,9,13,17,0]];
const visible=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;

function side(nodes,index){
  const arm=nodes?.arms?.[index];
  const hand=nodes?.hands?.[index];
  const wrist=visible(hand?.[0])?hand[0]:arm?.wrist;
  const armFound=visible(arm?.shoulder)&&visible(arm?.elbow)&&visible(wrist);
  const count=hand?.filter(visible).length??0;
  const label=count===21?(armFound?'팔과 손':'손만'):
    count?'손 일부':armFound?'팔만':visible(wrist)?'손목':'대기';
  return {arm,hand,wrist,armFound,count,label};
}

function hint(nodes,sides){
  if(!nodes)return '카메라를 정면으로 보고 두 손을 들어 보세요.';
  if(nodes.mount==='lap' && sides.some(s=>!s.armFound))
    return '화면을 약간 뒤로 기울이고 손을 화면 안으로 올려 주세요. 팔꿈치가 가려지면 손목으로 팔 방향을 추정해요.';
  if(nodes.poseAvailable===false)return '팔 추적을 사용할 수 없어 손 위치로 팔꿈치를 추정해요.';
  if(!sides.some(s=>s.armFound||s.count))return '한 걸음 물러서서 어깨와 팔꿈치까지 보여 주세요.';
  if(sides.some(s=>s.count>0&&s.count<21))return '손끝이 화면 안에 들어오도록 손을 조금 내려 보세요.';
  if(sides.some(s=>s.armFound&&!s.count))return '손이 가려지지 않게 손바닥을 카메라 쪽으로 펴 보세요.';
  if(sides.some(s=>s.count&&!s.armFound))return '팔꿈치도 보이도록 카메라에서 조금 떨어져 보세요.';
  if(sides.some(s=>!s.count))return '반대쪽 손도 들어서 양쪽 관절이 잡히는지 확인하세요.';
  return '양팔과 양손의 관절을 모두 찾았어요.';
}

function paint(ctx,canvas,video,nodes,sides,showVideo){
  const {width,height}=canvas;
  const ratio=nodes?.aspect??video.videoWidth/video.videoHeight;
  const aspect=Number.isFinite(ratio)&&ratio>0?ratio:width/height;
  const w=Math.min(width,height*aspect),h=w/aspect;
  const x=(width-w)/2,y=(height-h)/2;
  // Fit both the feed and its landmarks into the same rectangle. In
  // particular, keep the fingertips visible for wide or portrait cameras.
  if(showVideo&&video.readyState>=2&&video.videoWidth&&video.videoHeight){
    ctx.save();
    ctx.translate(x+w,y);
    ctx.scale(-1,1);
    ctx.globalAlpha=.68;
    try {ctx.drawImage(video,0,0,w,h);}
    catch { /* The camera may have disconnected since the last sample. */ }
    finally {ctx.restore();}
  }
  if(!nodes)return;
  const px=p=>x+(1-p.x)*w,py=p=>y+p.y*h;
  const ink='#101325';
  ctx.lineCap=ctx.lineJoin='round';
  function stroke(color,size){
    ctx.strokeStyle=ink;
    ctx.lineWidth=size+3;
    ctx.stroke();
    ctx.strokeStyle=color;
    ctx.lineWidth=size;
    ctx.stroke();
  }
  function chain(points,indices){
    let connected=false;
    for(const i of indices){
      const p=points[i];
      if(!visible(p)){connected=false;continue;}
      if(connected)ctx.lineTo(px(p),py(p));
      else ctx.moveTo(px(p),py(p));
      connected=true;
    }
  }
  function dot(p,size,color){
    if(!visible(p))return;
    ctx.beginPath();
    ctx.arc(px(p),py(p),size,0,2*Math.PI);
    ctx.fillStyle=color;
    ctx.fill();
    ctx.strokeStyle=ink;
    ctx.lineWidth=1.8;
    ctx.stroke();
  }
  if(visible(nodes.face)){
    const cx=px(nodes.face),cy=py(nodes.face);
    ctx.beginPath();
    ctx.moveTo(cx-9,cy);ctx.lineTo(cx+9,cy);
    ctx.moveTo(cx,cy-9);ctx.lineTo(cx,cy+9);
    stroke('#fff',2);
  }
  ctx.beginPath();
  chain(sides.map(s=>s.arm?.shoulder),[0,1]);
  stroke('#9297b4',2);
  sides.forEach(({arm,wrist},i)=>{
    ctx.beginPath();
    chain([arm?.shoulder,arm?.elbow,wrist],[0,1,2]);
    stroke(colors[i],5);
    dot(arm?.shoulder,7,colors[i]);
    dot(arm?.elbow,7,colors[i]);
  });
  sides.forEach(({hand,wrist},i)=>{
    if(hand){
      ctx.beginPath();
      for(const indices of fingers)chain(hand,indices);
      stroke(colors[i],3);
      for(let n=1;n<21;n++)dot(hand[n],n%4?3.6:4.5,n%4?colors[i]:'#fff');
    }
    dot(wrist,6,colors[i]);
  });
}

export function createJointMonitor($,video){
  const panel=$('jointMonitor'),canvas=$('jointMap'),toggle=$('jointImage');
  const ctx=canvas.getContext('2d');
  if(!ctx)return ()=>{};
  const doc=canvas.ownerDocument;
  const setText=(element,value)=>{if(element.textContent!==value)element.textContent=value;};
  let showVideo=false,drawn=false;
  function clear(){
    if(drawn)ctx.clearRect(0,0,canvas.width,canvas.height);
    drawn=false;
  }
  function hideVideo(){
    clear();
    if(!showVideo)return;
    showVideo=false;
    toggle.setAttribute('aria-pressed','false');
    setText(toggle.querySelector('span'),'내 영상 보기');
  }
  toggle.addEventListener('click',()=>{
    if(showVideo)return hideVideo();
    showVideo=true;
    toggle.setAttribute('aria-pressed','true');
    setText(toggle.querySelector('span'),'내 영상 숨기기');
  });
  for(const id of ['reset','tabs','panel','only','logout'])$(id).addEventListener('click',hideVideo);
  video.addEventListener('emptied',hideVideo);
  doc.addEventListener('visibilitychange',hideVideo);
  doc.addEventListener('fullscreenchange',hideVideo);
  return function update(nodes,active){
    if(panel.hidden!==!active)panel.hidden=!active;
    if(!active||$('motion').hidden||doc.hidden||doc.fullscreenElement||
       doc.body.classList.contains('only')||doc.body.classList.contains('clean')){
      hideVideo();
      return;
    }
    const sides=[side(nodes,0),side(nodes,1)];
    setText($('jointLeft'),sides[0].label);
    setText($('jointRight'),sides[1].label);
    setText($('jointHint'),hint(nodes,sides));
    clear();
    paint(ctx,canvas,video,nodes,sides,showVideo);
    drawn=true;
  };
}
