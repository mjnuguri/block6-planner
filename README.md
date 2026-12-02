# Block 6

하루를 6개의 큰 행동 덩어리(오전 1·2 / 오후 1·2 / 저녁 1·2)로 나누는 개인용 하이브리드 플래너 PWA.
아이폰·아이패드(애플펜슬)·맥에서 같은 계정으로 실시간 동기화돼요.

- 배포: https://mjnuguri.github.io/block6-planner/
- 데이터: Supabase `planner_days`, `planner_blocks`, `planner_goals` (RLS: `auth.uid() = user_id`) — [`supabase/planner.sql`](supabase/planner.sql)
- AI 코치: 공유 Edge Function `ai`의 `planner_coach` 모드 — [`supabase/functions/ai`](supabase/functions/ai) (이 폴더가 `ai` 함수의 최신 소스예요)

## 필기 엔진 (`ink.js`)
- 블럭·오늘의 한 줄·자유 노트마다 텍스트 입력 위에 투명 SVG 레이어를 겹쳐요.
- 애플펜슬(`pointerType === "pen"`)은 항상 필기, 손가락은 스크롤(펜 사용 중 손바닥 터치 무시). 마우스·손가락은 ✍︎ 필기 모드에서만.
- `perfect-freehand`로 필압에 따라 선 굵기가 바뀌어요.
- 좌표는 필기면 기준 0~1 상대 좌표 `[x, y, pressure]`로 저장. 필기면은 가로:세로 비율을 고정하고 글자도 폭에 비례(`cqw`)해서, 어느 기기에서든 손글씨와 글자 위치가 맞아요.

## 배포
파일을 바꾸면 `index.html`의 `?v=`와 `sw.js`의 `VERSION`을 올리고 push 하세요.
