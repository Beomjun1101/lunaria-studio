import {FPS, interval} from './clock.js';
import {rest, clamp, ease, lerp} from './physics.js';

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

const channels = Object.keys(rest);
const head = new Set(['x','y','yaw','pitch','roll']);
const fast = new Set(['closedL','closedR','jaw']);
const emptyHands = [null,null];

// The camera, detector and renderer run at different rates. Store measurements
// at capture time, and sample them at render time, even if the feed stalls.
export class TrackingFilter {
  lastFace = -Infinity;
  lastSample = -Infinity;
  pose = {...rest};
  velocity = {};
  hands = emptyHands;
  handVelocity = [];

  push(raw, time) {
    if (!Number.isFinite(time) || time<=this.lastSample) return;
    const dt=time-this.lastSample;
    const hands=raw?.hands || emptyHands;
    this.handVelocity=hands.map((hand,i)=>{
      const prev=this.hands[i];
      if (!hand || !prev || dt>110) return null;
      const dx=hand.x-prev.x, dy=hand.y-prev.y;
      const distance=Math.hypot(dx,dy);
      // Extrapolate a continuing gesture, never a new wrist, jitter or a jump.
      if (distance<.015 || distance>.56) return null;
      const scale=Math.min(1/dt,.0035/distance);
      return {x:dx*scale,y:dy*scale};
    });
    this.hands=hands;
    this.lastSample=time;
    if (!raw || raw.occluded || !channels.every(k=>Number.isFinite(raw[k]))) return;

    const first=!this.center;
    if (first) this.center=raw;
    const target=normalize(raw,this.center);
    const elapsed=time-this.lastFace;
    const recovering=!first && elapsed>135;
    const previous=recovering ? this.read(time) || rest : this.pose;
    const seconds=(first || recovering ? interval : elapsed)/1000;
    for (const key of channels) {
      if (first) {
        this.pose[key]=target[key];
        continue;
      }
      const offset=target[key]-previous[key];
      const movement=ease(Math.abs(offset)/.16);
      // Filter small deviations more heavily, but keep blinks and speech fast.
      const rate=fast.has(key) ? lerp(37,130,movement) : lerp(16,84,movement);
      const speedLimit=head.has(key) ? 8 : (fast.has(key) && !recovering ? 60 : 22);
      const limit=speedLimit*seconds;
      const change=clamp(offset*(1-Math.exp(-rate*seconds)),-limit,limit);
      this.pose[key]=previous[key]+change;
      if (head.has(key)) {
        const speed=clamp(change/seconds,-3.5,3.5);
        this.velocity[key]=recovering ? 0 : lerp(this.velocity[key]||0,speed,1-Math.exp(-seconds*39));
      }
    }
    this.lastFace=time;
    this.raw=raw;
  }

  read(time) {
    const age=Math.max(0,time-this.lastFace);
    const sampleAge=Math.max(0,time-this.lastSample);
    // Relax the face while a hand covers it. Keep following visible wrists
    // until the detector's face reference expires.
    if (age>=480 && !(age<850 && sampleAge<145 && this.hands.some(Boolean))) return null;
    const lead=.024*(1-Math.exp(-age/24));
    const result={};
    for (const key of channels) {
      const fade=fast.has(key) ? ease((age-90)/168) : ease((age-140)/340);
      const prediction=head.has(key) ? (this.velocity[key]||0)*lead : 0;
      result[key]=lerp(clamp(this.pose[key]+prediction,-1,1),rest[key],fade);
    }
    const handLead=24*(1-Math.exp(-sampleAge/24));
    result.hands=sampleAge>145 ? emptyHands : this.hands.map((h,i)=>{
      const v=this.handVelocity[i];
      return h && v ? {...h,x:h.x+v.x*handLead,y:h.y+v.y*handLead}:h;
    });
    return result;
  }

  calibrate(time) {
    if (!this.raw || time-this.lastFace>135) return false;
    this.center=this.raw;
    this.velocity={};
    return true;
  }
}

export function createCamera(video, update) {
  let current = null;
  function stop(message) {
    const session = current;
    current = null;
    if (session) {
      if (session.callback!=null) video.cancelVideoFrameCallback?.(session.callback);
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
    session.ready = false;
    if (session.callback!=null) video.cancelVideoFrameCallback?.(session.callback);
    session.callback=null;
    session.worker?.terminate();
    session.worker = null;
    session.busy = false;
    try {
      const {prepare} = await import('./detector.js');
      if (session !== current) return;
      const detector = await prepare();
      if (session !== current) return detector.release();
      session.detector = detector;
      session.ready = true;
    } catch (error) {
      console.error(error);
      if (session === current) stop('추적 모델을 열지 못했어요. 최신 Chrome에서 다시 연결해 주세요.');
    }
  }

  function accept(session, pose, time) {
    if (current !== session || !session.busy || time!==session.lastSent) return;
    session.busy = false;
    session.filter.push(pose,time);
  }

  async function start() {
    if (current) return;
    if (!navigator.mediaDevices?.getUserMedia) return stop('로컬 실행 파일로 열고 브라우저의 웹캠 지원을 확인해 주세요.');
    const session = {filter:new TrackingFilter(), frameTime:-1, lastSent:-Infinity, mode:'starting'};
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
        session.loadStarted = performance.now();
        worker.onerror = () => fallback(session);
        worker.onmessageerror = () => fallback(session);
        worker.onmessage = ({data}) => {
          if (session !== current || session.worker !== worker || !data) return;
          if (data.type === 'ready' && !session.ready) {
            session.ready = true;
            // On supported browsers start inference as soon as a fresh frame
            // arrives, without waiting for the next 32 Hz render deadline.
            if (video.requestVideoFrameCallback) {
              const next=time=>{
                if (current!==session || session.worker!==worker) return;
                session.lastVideo=time;
                session.callback=video.requestVideoFrameCallback(next);
                capture(session,time);
              };
              session.callback=video.requestVideoFrameCallback(next);
            }
          }
          if (data.type === 'pose') accept(session,data.pose,data.time);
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

  function capture(s,time) {
    if (!s.busy && time>s.lastSent && video.readyState>=2 && s.frameTime!==video.currentTime) {
      s.frameTime = video.currentTime;
      s.lastSent = time;
      s.busy = true;
      if (s.worker) {
        createImageBitmap(video).then(frame=>{
          if (current!==s || !s.worker) return frame.close();
          try { s.worker.postMessage({frame,time},[frame]); }
          catch { frame.close();fallback(s); }
        }).catch(()=>fallback(s));
      } else if (s.detector) {
        try { accept(s,s.detector.infer(video,time),time); }
        catch { stop('얼굴 추적이 중단됐어요. 다시 연결해 주세요.'); }
      }
    }
  }

  function read(time) {
    const s = current;
    if (!s) return null;
    if (s.worker && ((!s.ready && time-s.loadStarted>20000) || (s.busy && time-s.lastSent>2500))) fallback(s);
    // A hidden or background video may stop receiving frame callbacks.
    if (s.ready && (s.local || s.lastVideo==null || time-s.lastVideo>140)) capture(s,time);
    if (s!==current || (!s.ready && s.mode==='starting')) return null;
    const pose=s.filter.read(time);
    const mode=pose ? 'live':'looking';
    if (s.mode!==mode) {
      s.mode=mode;
      update(mode);
    }
    return pose;
  }

  function calibrate() {
    return current?.mode==='live' && current.filter.calibrate(performance.now());
  }
  return {start,stop,read,calibrate, get active() {return Boolean(current);}};
}
