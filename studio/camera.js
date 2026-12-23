import {FPS} from './clock.js';
import {rest, clamp, ease} from './physics.js';

export function normalize(raw, center) {
  const relative = (key, factor) => clamp((raw[key]-center[key])*factor,-1,1);
  const blink = key => ease((raw[key]-Math.min(.2,center[key])-.035)/.51);
  return {
    hands:raw.hands,
    yaw:relative('yaw',1.95), pitch:relative('pitch',2.48), roll:relative('roll',2.65),
    x:relative('x',3.55), y:relative('y',3.2),
    gazeX:relative('gazeX',1.8), gazeY:relative('gazeY',1.35),
    closedL:blink('closedL'), closedR:blink('closedR'),
    jaw:clamp((raw.jaw-Math.min(center.jaw,.065)-.012)*2.15),
    round:clamp((raw.round-.07)*1.55), smile:clamp((raw.smile-.05)*1.45),
    frown:clamp(raw.frown*1.5), wide:clamp(raw.wide*2.2),
    browL:relative('browL',1.7), browR:relative('browR',1.7)
  };
}

export function createCamera(video, update) {
  let current = null;
  function stop(message) {
    const session = current;
    current = null;
    if (session) {
      session.stream?.getTracks().forEach(track=>track.stop());
      session.worker?.terminate();
      session.detector?.release();
      video.srcObject = null;
    }
    update('off',message);
  }

  async function fallback(session) {
    if (session !== current || session.local) return;
    session.local = true;
    session.worker?.terminate();
    session.worker = null;
    session.busy = false;
    try {
      // A separate module instance keeps rapidly restarted sessions independent.
      const detector = await import('./detector.js?session=' + Date.now());
      await detector.prepare();
      if (session !== current) return detector.release();
      session.detector = detector;
      session.ready = true;
    } catch (error) {
      console.error(error);
      if (session === current) stop('추적 모델을 열지 못했어요. 최신 Chrome에서 다시 연결해 주세요.');
    }
  }

  function accept(session, pose) {
    if (current !== session) return;
    session.busy = false;
    if (pose?.occluded && session.center) {
      session.pose={...session.pose,hands:pose.hands};
      session.lastFace=performance.now();
    } else if (pose && !pose.occluded) {
      if (!session.center) session.center = pose;
      session.raw = pose;
      session.lastFace = performance.now();
      session.pose = normalize(pose,session.center);
    }
    const found = performance.now()-session.lastFace < 480;
    if (!found) session.pose = rest;
    const mode = found ? 'live' : 'looking';
    if (session.mode !== mode) {
      session.mode = mode;
      update(mode);
    }
  }

  async function start() {
    if (current) return;
    if (!navigator.mediaDevices?.getUserMedia) return stop('로컬 실행 파일로 열고 브라우저의 웹캠 지원을 확인해 주세요.');
    const session = {pose:rest, lastFace:-Infinity, frameTime:-1, lastSent:-100, mode:'starting'};
    current = session;
    update('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video:{width:{ideal:640},height:{ideal:480},facingMode:'user',frameRate:{ideal:FPS,max:FPS}},audio:false
      });
      if (current !== session) {
        stream.getTracks().forEach(track=>track.stop());
        return;
      }
      session.stream = stream;
      const disconnected = () => { if (session === current) stop('웹캠 연결이 끊겼어요. 다시 연결해 주세요.'); };
      stream.getVideoTracks()[0].addEventListener('ended',disconnected);
      video.srcObject = stream;
      await video.play();
      if (session !== current) return;
      update('loading');
      if (!window.OffscreenCanvas || !window.createImageBitmap || !window.Worker) return fallback(session);
      try {
        const worker = new Worker(new URL('tracking-worker.js',import.meta.url));
        session.worker = worker;
        worker.onerror = () => fallback(session);
        worker.onmessage = ({data}) => {
          if (session !== current || session.worker !== worker) return;
          if (data.type === 'ready') session.ready = true;
          if (data.type === 'pose') accept(session,data.pose);
          if (data.type === 'error') fallback(session);
        };
        worker.postMessage({type:'load'});
      } catch { fallback(session); }
    } catch (error) {
      if (current !== session) return;
      const messages = {
        NotAllowedError:'카메라 접근이 차단됐어요. 브라우저와 운영체제에서 카메라를 허용한 뒤 다시 연결해 주세요.',
        NotFoundError:'연결된 카메라를 찾지 못했어요.',
        NotReadableError:'카메라를 열 수 없어요. 다른 앱의 카메라 사용을 확인해 주세요.'
      };
      stop(messages[error.name] || '웹캠 연결에 실패했어요. 다시 시도해 주세요.');
    }
  }

  function read(time) {
    const s = current;
    if (!s?.ready) return null;
    if (!s.busy && video.readyState>=2 && s.frameTime!==video.currentTime) {
      s.frameTime = video.currentTime;
      s.lastSent = time;
      s.busy = true;
      if (s.worker) {
        createImageBitmap(video).then(frame=>{
          if (current!==s || !s.worker) return frame.close();
          s.worker.postMessage({frame,time},[frame]);
        }).catch(()=>fallback(s));
      } else if (s.detector) {
        try { accept(s,s.detector.infer(video,time)); }
        catch { stop('얼굴 추적이 중단됐어요. 다시 연결해 주세요.'); }
      }
    }
    return s.mode === 'live' ? s.pose : null;
  }

  function calibrate() {
    if (current?.mode !== 'live') return false;
    current.center = current.raw;
    return true;
  }
  return {start,stop,read,calibrate, get active() {return Boolean(current);}};
}
