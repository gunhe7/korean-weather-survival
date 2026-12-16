---
description: Antigravity와 최신 작업 상태를 동기화하고 HANDOFF.md를 요약합니다.
---

다음 순서대로 동기화해 주세요:

1. `git status --short`를 확인합니다. 커밋되지 않은 변경이 없다면 `git pull --rebase origin main`으로 원격 최신 커밋을 가져옵니다. (커밋되지 않은 변경이 있으면 덮어쓰지 말고 먼저 사용자에게 안내합니다.)
2. `git log -n 8 --oneline`과 `HANDOFF.md`를 읽습니다.
3. 현재 최신 커밋, 캐시 버전(`v20261121hd...`), 직전에 Antigravity 또는 이전 세션이 완료한 작업, 남아 있는 선택 작업 항목을 한국어로 4~6줄 이내로 간결하게 요약해 주세요.
