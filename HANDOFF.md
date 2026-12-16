# HANDOFF.md - Antigravity <-> Claude Code Shared Log

Keep this file concise and up to date at the end of every work session so either agent can seamlessly continue from the other.

## Current Live State
- **Branch**: `main` (`origin`: `https://github.com/gunhe7/korean-weather-survival.git`)
- **Live URL**: `https://gunhe7.github.io/korean-weather-survival/`
- **Latest Cache Version**: `v20261121hd319` (`index.html` + `sw.js`)
- **Last Verified Commit**: `71a0b34` (`Fix ranking summary card and podium flex-shrink clipping (v20261121hd319)`)
- **Last Active Agent**: Antigravity (2026-12-16 KST)

## Recently Completed UI & Feature Upgrades
- **Home Mode Dock** (`87b2b35`, `44688e2`): Unified `#home-play-dock-bg` upward-stretching 120fps shell behind `플레이` + `일반 모드`; centered mode pill cleanly.
- **Shop Skin Gacha & Mileage** (`60b15ba`, `47bc1ae`): Dreamy cosmic violet gacha stage (`assets/gacha/gacha_stage_bg.jpg` + custom icons), unified mileage icon across all screens (`assets/gacha/ico_gacha_mileage.png`).
- **Character Detail Showcase** (`31c1d9e`, `2b66c21`): Royal-violet spotlight backdrop (`assets/ui/char_showcase_bg.jpg`), 9 transparent ability icons (`assets/abilities/ability_*.png`), AI crown/laurel sprites (`cd_ai_crown.png`, `cd_ai_laurel.png`), fixed unlocked `300 보석 해금` visibility bug, removed spotlight vertical seam lines.
- **Home Competitive Tier Panel** (`73173ea`): Royal-sapphire glossy frame (`#home-comp-panel`), preserved original tier emblems & 120fps `1대1/2대2` toggle, rotating starburst, diagonal orange-gold gauge bar.
- **Home Today's Weather Panel** (`88af7ab`, `87d4005`): Cerulean glossy frame (`#home-weather-panel`), custom high-res weather icons (`assets/weather/w_hero_*.png`, `w_search_cloud.png`, `w_live_cloud.png`, `w_best_crown.png`, `w_best_laurel.png`), fixed temperature top clipping.
- **Bottom Dynamic Menu Bar** (`06bb2f7`, `d68868a`): Midnight-sapphire capsule track with real-time `--dnav-glow-x` light spill, 5 custom PNG nav icons (`assets/nav/nav_ico_*.png`), restored rich Color-Liquid sky-blue jelly texture on active orb.
- **Chest Shop V2** (`c3cf537`): 4-column tiered wood/silver/gold/diamond glossy cards, custom ribbon PNGs (`assets/shop/chest_ribbon_*.png`), rotating starbursts, golden/emerald Color-Liquid CTA pills.
- **Ranking Tab V2** (`3b0593e`, `71a0b34`): Custom stadium podium backdrop (`assets/ui/rank_stage_bg.jpg`), 3-pill gold/cobalt mode tabs, sapphire summary super-card with 4 icon stat tiles, clean cream/white leaderboard rows, fixed flex-shrink clipping inside `#rank-scroll-body`.

## Open / Optional Follow-Up Items
- Character detail showcase (`#char-detail-overlay`): The center hero translucent glowing crown+laurel halo behind the character was temporarily removed because the prior SVG looked crude and image-gen quota was cooling down. If the user asks to restore it, use a high-detail AI-generated transparent PNG halo rather than hand-coded geometric SVGs.

---

## Session Handoff Template (Prepend new entries below)

### [2026-12-16 11:28 KST] Agent: Antigravity
- **Commit / Cache**: single-chat Claude Code bridge setup / `v20261121hd319` (unchanged; tooling-only)
- **Changes**:
  - Installed global `@anthropic-ai/claude-code` (`2.1.348`) on local Windows machine.
  - Added `scripts/ask-claude.mjs` single-chat UTF-8 bridge (`--check`, `--mode review`, `--mode edit`, `--prompt-file`, `--resume`).
  - Added `.agents/skills/claude-code-collab/SKILL.md` workspace skill so Antigravity can invoke Claude Code directly from one chat.
  - Added `npm run claude:check`, `npm run claude:ask`, `npm run claude:edit` scripts in `package.json`, ignored bridge temp files in `.gitignore`, and updated `AGENTS.md`, `CLAUDE.md`, and `클로드_작업시작.bat`.
- **Verification**: `npm run verify` + `npm run claude:check` PASSED (`claude.exe 2.1.348` detected).
- **Next / Notes**: User needs one-time Claude Code login (`클로드_작업시작.bat` -> `/login`), after which Antigravity can invoke Claude Code directly inside this chat.

### [YYYY-MM-DD HH:MM KST] Agent: <Antigravity | Claude Code>
- **Commit / Cache**: `<hash>` / `v20261121hdXXX`
- **Changes**:
  - ...
- **Verification**: `npm run verify` PASSED
- **Next / Notes**: ...
