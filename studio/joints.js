import {drawNodeView,nodeStatus} from './node-view.js';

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

// This view only consumes the local detector's measurements. Its canvas is
// never shared with the avatar, the alignment editor or the recording.
export function createJointMonitor($){
  const panel=$('jointMonitor'),canvas=$('jointMap');
  const ctx=canvas.getContext('2d');
  if(!ctx)return ()=>{};
  const doc=canvas.ownerDocument;
  const setText=(element,value)=>{if(element.textContent!==value)element.textContent=value;};
  let drawn=false;
  function clear(){
    if(!drawn)return;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    for(const id of ['jointFace','jointHint','jointLeft','jointRight'])setText($(id),'');
    drawn=false;
  }
  for(const id of ['reset','tabs','panel','only','logout'])$(id).addEventListener('click',clear);
  doc.addEventListener('visibilitychange',clear);
  doc.addEventListener('fullscreenchange',clear);
  return function update(nodes,active){
    if(panel.hidden!==!active)panel.hidden=!active;
    if(!active||$('motion').hidden||doc.hidden||doc.fullscreenElement||
       doc.body.classList.contains('only')||doc.body.classList.contains('clean'))return clear();
    const sides=[side(nodes,0),side(nodes,1)];
    const face=nodeStatus(nodes);
    setText($('jointFace'),face.tracked?
      '왼눈 '+face.left+' · 오른눈 '+face.right+' · 입 '+face.mouth:'얼굴 인식 대기 중');
    setText($('jointLeft'),sides[0].label);
    setText($('jointRight'),sides[1].label);
    setText($('jointHint'),hint(nodes,sides));
    drawNodeView(ctx,nodes,{labels:false,width:canvas.width,height:canvas.height});
    drawn=true;
  };
}
