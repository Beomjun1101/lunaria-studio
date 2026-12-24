// Passive, local counters. This panel cannot open a device and never holds
// an image, an audio buffer, a landmark array or an OBS address.
export function liveCheck($){
  const panel=$('liveCheck'),summary=$('liveSummary');
  let stats;
  function clear(){
    stats=null;
    summary.textContent='연결한 입력으로 점검해요. 기록은 이 패널을 닫으면 사라집니다.';
  }
  panel.ontoggle=clear;
  $('restartCheck').onclick=clear;
  clear();
  function sample(now,faceStamp,nodes,speech,hasFaceInput){
    if(!panel.open)return;
    const s=stats??={start:now,last:now,paint:-Infinity,ticks:0,peak:0,
      face:0,total:0,hand:0,hadAudio:false,utterance:false};
    if(now<s.last)return clear();
    const elapsed=now-s.start;
    s.peak=Math.max(s.peak,now-s.last);
    s.last=now;
    if(hasFaceInput){
      s.total++;
      if(Number.isFinite(faceStamp)&&now-faceStamp<250)s.face++;
    }
    const fullHand=hand=>hand?.length===21&&hand.every(p=>p&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1);
    if(fullHand(nodes?.hands?.[0])&&fullHand(nodes?.hands?.[1]))s.hand++;
    if(speech){s.hadAudio=true;if(speech.speaking)s.utterance=true;}
    if(now-s.paint>=500){
      s.paint=now;
      const hz=elapsed?Math.round(s.ticks*1000/elapsed):0;
      const face=s.total?Math.round(s.face*100/s.total)+'%':'입력 없음';
      const audio=s.hadAudio?(s.utterance?'감지됨':'대기'):'입력 없음';
      summary.textContent=Math.floor(elapsed/1000)+'초 · 평균 '+hz+' FPS · 최장 간격 '+Math.round(s.peak)+' ms\n'+
        '얼굴 추적 '+face+' · 양손 동시 인식 '+s.hand+'프레임\n말소리 '+audio;
    }
    s.ticks++;
  }
  return {sample,clear};
}
