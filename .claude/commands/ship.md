---
description: 캐시 버전 확인, npm run verify 검증, HANDOFF.md 갱신, 커밋 및 origin/main 푸시를 수행합니다.
---

현재 작업을 안전하게 마무리하고 Antigravity 및 GitHub Pages에 동기화해 주세요:

1. `git status --short`로 변경된 파일을 확인합니다.
2. 게임 코드(`index.html`, `style.css`, `js/*.js`, `assets/*`)가 수정되었다면:
   - `index.html`의 `style.css?v=`, `js/game.js?v=`, `kws_sw_ver`와 `sw.js`의 `CACHE_NAME`이 모두 직전 버전보다 +1 올라가 서로 일치하는지 확인하고, 아직 올리지 않았다면 함께 갱신합니다.
3. `npm run verify`를 실행해 JS 문법, CSS 중괄호 균형, 캐시 버전 일치, 유니코드 이모지 0건을 모두 통과하는지 확인합니다. 실패하면 먼저 수정합니다.
4. `HANDOFF.md`의 `Current Live State`와 하단 세션 로그에 이번 작업 요약, 새 캐시 버전, 에이전트명(`Claude Code`)을 간결하게 기록합니다.
5. 모든 변경 파일을 스테이징하고 영문 또는 한글 명확한 메시지로 커밋한 뒤 `git push origin main`으로 푸시합니다. (커밋 메시지에도 유니코드 이모지 사용 금지)
6. 마지막으로 커밋 해시, 캐시 버전, 변경 파일 요약을 한국어로 간결하게 보고합니다.
