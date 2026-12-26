// Local counters only. No device access, landmarks, frame history or URLs.
function outputReport(obs){
  if(!obs)return 'OBS 표시 정보 없음';
  if(!Number.isFinite(obs.age))return 'OBS 소스 표시 대기 중';
  if(obs.age>=1500)return 'OBS 소스 응답 없음 · 장면의 아바타 소스를 확인하세요';
  return 'OBS 소스 '+obs.fps+' FPS · 마지막 표시 '+Math.round(obs.age)+' ms 전';
}
function diagnosis(rate,peak,info){
  if(rate<26||peak>=150)return '스튜디오 프레임 간격이 길어요. 게임의 FPS 제한을 확인하세요.';
  if(info?.camera&&(info.faceRate<10||info.processingMs>120))
    return '얼굴 입력이 느려요. 조명을 확인하고 얼굴 우선 모드로 비교해 보세요.';
  if(Number.isFinite(info?.sent)&&info.sent<24)return '아바타 전송이 느려요. 중복 출력을 확인하세요.';
  if(Number.isFinite(info?.obs?.age)&&info.obs.fps<24)
    return 'OBS 표시 간격이 길어요. 소스의 프레임 설정과 표시 상태를 확인하세요.';
  return '';
}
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
  function sample(now,faceStamp,nodes,speech,hasFaceInput,info){
    if(!panel.open)return;
    const s=stats??={start:now,last:now,paint:-Infinity,ticks:0,peak:0,
      since:now,current:0,maxGap:0,slow:0,note:'',
      face:0,total:0,hand:0,hadAudio:false,utterance:false};
    if(now<s.last)return clear();
    const elapsed=now-s.start,delta=now-s.last;
    s.peak=Math.max(s.peak,delta);
    s.maxGap=Math.max(s.maxGap,delta);
    if(delta>62.5)s.slow++;
    if(delta>0)s.current++;
    s.last=now;
    if(hasFaceInput){
      s.total++;
      if(Number.isFinite(faceStamp)&&now>=faceStamp&&now-faceStamp<250)s.face++;
    }
    const fullHand=hand=>hand?.length===21&&hand.every(p=>p&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1);
    if(fullHand(nodes?.hands?.[0])&&fullHand(nodes?.hands?.[1]))s.hand++;
    if(speech){s.hadAudio=true;if(speech.speaking)s.utterance=true;}
    if(now-s.since>=2000){
      s.note=diagnosis(s.current*1000/(now-s.since),s.maxGap,info);
      s.current=s.maxGap=0;
      s.since=now;
    }
    if(now-s.paint>=500){
      s.paint=now;
      const hz=elapsed?Math.round(s.ticks*1000/elapsed):0;
      const face=s.total?Math.round(s.face*100/s.total)+'%':'입력 없음';
      const audio=s.hadAudio?(s.utterance?'감지됨':'대기'):'입력 없음';
      summary.textContent=[
        Math.floor(elapsed/1000)+'초 · 평균 '+hz+' FPS · 최장 간격 '+Math.round(s.peak)+' ms · 2프레임 초과 '+s.slow+'회',
        '얼굴 추적 '+face+' · 양손 동시 인식 '+s.hand+'프레임',
        info?.camera?'얼굴 인식 '+info.faceRate+'회/초'+
          (Number.isFinite(info.processingMs)?' · 처리 '+Math.round(info.processingMs)+' ms':''):'',
        '말소리 '+audio+(speech&&Number.isFinite(info?.lip)?' · 입 모양 지연 '+Math.round(info.lip)+' ms':''),
        (Number.isFinite(info?.sent)?'전송 '+info.sent+' FPS · ':'')+outputReport(info?.obs),s.note
      ].filter(Boolean).join('\n');
    }
    s.ticks++;
  }
  return {sample,clear};
}
