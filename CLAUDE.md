# 우리 반 투표 (class-vote)

**무엇**: 반 투표 웹앱. 선생님마다 숫자 4자리 방을 만들어 쓴다(다른 선생님께 배포 가능). 아이들은 is.gd/vote63(첫 화면)에서 방 번호 → 내 번호, 또는 선생님 화면 QR(…/4827)로 바로. 선생님은 `/teacher`에서 방 만들기·내 방 목록·다른 컴에서 열기(방 번호+비밀번호), 라운드(제외/선택/양자택일) 진행.

**지금 상태** (2026-11-30): 방 나누기판 배포·실서버 시험 통과 (https://class-vote.class-soccer.workers.dev).
- 남은 일: 사용자가 새 방 만들어 실제로 써 보기, 다른 선생님께 안내 문구 보내기 (초안은 11/30 대화에서 씀, 보내는 건 사용자).
- 실서버 시험 방 6727("배포 확인용")은 30일 뒤 자동 삭제된다. 옛 "main" 방(반티 데이터)은 더는 닿는 길이 없다(라우팅 없음).

**주의**
- 배포는 `npx wrangler deploy` (Cloudflare Workers + Durable Object). GitHub push만으로는 배포 안 됨. 이 컴은 class-soccer의 wrangler로 돌림: `node ..\class-soccer\node_modules\wrangler\bin\wrangler.js deploy`. 로컬 시험은 같은 wrangler로 `dev --port 8799`.
- 구조: 방 = DO `idFromName("room:"+코드)`. `/api/new`가 빈 코드를 뽑아 만듦, 방 API는 `/api/r/<코드>/state|vote|admin|admin-state|img/<id>`. 아이 주소 `/<코드>`는 워커가 index.html을 내줌.
- 저장할 때마다 DO alarm을 30일 뒤로 밂 → 30일 안 쓰면 deleteAll(사진 포함). 이름은 안 받음. 번호는 1~인원(방 만들 때 정함, 선생님 화면 아래에서 고침, 최대 40).
- 비밀번호 8번 틀리면 1분 잠금(메모리). 비밀번호는 서버에 평문 저장(학교 안 용도라 이 정도).
- 이 브라우저가 아는 방 목록은 localStorage `vote-rooms`(코드+비번). 아이 기기는 `vote-room`, `vote-num:<코드>`.
- Cloudflare 무료 한도(하루 10만 요청)는 class-soccer와 같은 계정이라 나눠 씀. 아이 화면은 투표할 차례 2초·대기 4초·화면 꺼지면 멈춤으로 줄여 둠 (한 반 30분 ≈ 1만 요청). 여러 반이 매일 쓰게 되면 WebSocket(hibernation)이나 유료($5/월) 고려.
- 사진은 Ctrl+V → 480px jpeg로 줄여 DO에 `img:<id>`. 항목 40개까지. QR은 `public/qrcode.js`(qrcode-generator 1.4.4, MIT)를 앱 안에 넣음(학교망 CDN 막힘 대비).
- `src/items.js`는 이제 안 씀.
