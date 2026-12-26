# 말티즈를 기준으로 새 아바타 추가하기

프로젝트 루트에서 Node.js 22.13 이상으로 실행합니다. 도구는 로컬 파일만 읽습니다. 아래 명령에서 `spitz`는 새 ID 예시입니다. 첫 명령은 터미널 출력을 파일에 쓰므로 같은 이름의 파일이 없는지 먼저 확인하세요.

```sh
node tools/verify-avatar.mjs --template spitz > spitz.json
node tools/verify-avatar.mjs --metadata-only spitz.json
node tools/verify-avatar.mjs spitz.json
```

두 번째 명령은 공개 저장소에서도 실행할 수 있습니다. 세 번째 명령은 비공개 작업 폴더에서 준비한 MOC3와 PNG를 확인합니다. JSON 파일명을 생략하면 스튜디오에 등록된 모든 아바타를 검사합니다. 오류가 있으면 종료 코드 1과 수정할 항목이 출력됩니다.

## 원화와 연결점 맞추기

- `profile`에 새 이름과 중복되지 않는 ID 및 숫자 인덱스를 지정합니다. 예시의 좌표는 말티즈용이므로 새 원화에 맞게 다시 측정합니다. 좌우는 화면을 보는 사람 기준이고, 원점은 각 그림의 왼쪽 위입니다.
- 머리 좌표는 1378 × 1142입니다. 눈썹, 눈, 코, 입, 턱 순서와 앞머리 뿌리, 귀, 핀 위치를 확인합니다. 몸통 좌표는 1086 × 1448입니다. 어깨와 장식 위치를 맞추고 팔꿈치와 손목은 팔 파츠 기준의 위치를 사용합니다.
- `grid`는 머리 메시의 가로·세로 칸 수입니다. `Head`의 꼭짓점 수는 두 값에 각각 1을 더한 뒤 곱한 값과 같아야 합니다. `studio/lunaria.js`가 읽는 `EyeLOpen`, `EyeLHalf`, `EyeROpen`, `EyeRHalf`, `MouthOpen`, `MouthHalf`도 모델에서 확인합니다.
- `textures`는 말티즈 렌더러의 파츠 목록입니다. `spitz/fringe`는 `parts/spitz/fringe.png`에 해당합니다. 공용 손은 `hands/` 경로를 유지합니다. 새 옷이나 귀 구조에 맞춰 파츠 구성을 바꿀 때는 렌더러와 검사 목록도 함께 맞춥니다. BOOTH와 아트머그는 공개 시연에서 표정과 움직임을 비교하는 참고처입니다.

## 스튜디오에 연결하기

현재 배포판은 말티즈만 사용합니다. 루나리아의 기존 리깅과 원화는 작업용으로 보관합니다. 새 아바타를 활성화할 때는 빌드와 로컬 서버가 허용하는 모델 목록도 확인하세요.

이 JSON은 작업용 초안입니다. 검사 결과는 좌표 범위, 경로, 파일 크기와 헤더까지만 다룹니다. 새 모델은 다음 단계를 거쳐야 선택하고 움직일 수 있습니다.

1. `studio/avatars.js`에 프로필을 넣고 `auth.mjs`의 `mocPaths`에 보호 경로를 등록합니다. 원화, PNG, MOC3, 백업 ZIP은 공개 저장소에서 제외합니다.
2. `studio/render.js`의 `pathsFor`, 전체 `paths`, 모델 선택과 그리기에 새 파츠를 연결합니다. `studio/physics.js`와 `studio/cubism-params.js`에서 새 프로필과 관절이 사용되는지 확인합니다.
3. `index.html`의 아바타 선택, `studio/app.js`의 표정·보정값 저장과 `studio/presets.js`의 이전 설정 호환을 확인합니다. `output.mjs`와 `studio/overlay.js`에서도 같은 ID를 전달해야 방송 화면에 다른 아바타가 나오지 않습니다.
4. `node tools/verify-avatar.mjs`와 `npm test`를 실행합니다. 실제 스튜디오와 OBS용 출력에서 정면, 좌우 회전, 반쯤 감긴 눈, 웃음, 손과 얼굴의 접촉, 아바타 전환을 확인합니다. 720p와 1080p에서 화면 오른쪽 아래에 놓고 같은 비율이 유지되는지 비교합니다.
