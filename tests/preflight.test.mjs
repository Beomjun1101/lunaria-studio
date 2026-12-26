import test from 'node:test';
import assert from 'node:assert/strict';
import {liveCheck} from '../studio/live-check.js';

test('Preflight separates camera, renderer, relay and OBS draws, clears stale warnings and retains no session history',()=>{
  const ui={liveCheck:{open:true},liveSummary:{},restartCheck:{}};
  const {sample}=liveCheck(id=>ui[id]);
  let now=0;
  const run=(patch={},step=31.25)=>{
    const info={camera:true,faceRate:24,processingMs:35,sent:32,obs:{age:31,fps:32},lip:25,...patch};
    for(let n=0;n<66;n++){
      sample(now,now,undefined,{speaking:true},true,info);
      now+=step;
    }
    return ui.liveSummary.textContent;
  };
  assert.match(run({obs:null}),/OBS 표시 정보 없음/);
  assert.match(run({obs:{age:Infinity}}),/OBS 소스 표시 대기/);
  assert.match(run({faceRate:7}),/얼굴 입력이 느려요/);
  assert.match(run({sent:16}),/아바타 전송이 느려요/);
  assert.match(run({obs:{age:38,fps:12}}),/OBS 표시 간격/);
  assert.match(run({obs:{age:1950,fps:0}}),/OBS 소스 응답 없음/);
  assert.match(run({},83),/스튜디오 프레임 간격/);
  run(); // Drain the last partially slow 2 s bucket.
  const fresh=run();
  assert.doesNotMatch(fresh,/응답 없음|길어요|느려요/);
  assert.match(fresh,/전송 32 FPS · OBS 소스 32 FPS/);
  assert.match(fresh,/말소리 감지됨 · 입 모양 지연 25 ms/);
  ui.liveCheck.open=false;
  ui.liveCheck.ontoggle();
  assert.doesNotMatch(run(),/OBS|FPS|감지됨/);
});
