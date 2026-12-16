# CLAUDE.md - Korean Weather Survival (한국 날씨에서 살아남기)

This repository is developed collaboratively by **Antigravity** and **Claude Code** on the same `main` branch (`https://github.com/gunhe7/korean-weather-survival`).
Always follow the rules below so both agents keep the codebase, design language, and live GitHub Pages deployment consistent.

## 1. Quick Start & Cross-Agent Handoff Protocol

1. **Before starting work**:
   - Run `git pull --rebase origin main` (or use `/sync`).
   - Read `HANDOFF.md` and `git log -n 8 --oneline` to see what Antigravity or a prior session just changed.
2. **Before finishing work**:
   - Bump the cache version tag (`v20261121hdXXX` -> increment the number by 1) in BOTH `index.html` (`style.css?v=...`, `js/game.js?v=...`, and `kws_sw_ver`) AND `sw.js` (`CACHE_NAME`).
   - Run `npm run verify` and make sure all checks pass (`JS syntax`, `style.css braces`, `cache version sync`, `zero emojis`).
   - Update `HANDOFF.md` with your commit hash, new cache version, summary of edits, and any open follow-ups.
   - Commit cleanly and run `git push origin main` (or use `/ship`).

## 2. Project Architecture

Static HTML5/CSS3/Vanilla JS landscape 2D survival runner mobile web app + Capacitor wrapper, deployed directly from `main` to GitHub Pages (`https://gunhe7.github.io/korean-weather-survival/`).

- `index.html` — Full DOM layout for studio intro, home lobby, mode dock, shop, characters, character showcase, missions, ranking, in-game HUD, and modals.
- `style.css` — Master stylesheet (~59,000+ lines). New UI redesigns are appended as numbered sections at the bottom of `style.css` with high-specificity selectors (`#mobile-app ...`) so legacy rules do not regress other tabs.
- `js/data.js` — Characters, skins, chests, gacha pools, competitive tiers, seasons, weather hazards, missions, season pass, and ranking frames.
- `js/game.js` — Main game loop, UI rendering, save persistence, 120fps Apple Liquid-Glass dynamic menu bar (`#bottom-nav`) and `1대1 / 2대2` toggle physics, gacha podium reveals, competitive matchmaking, and online ranking.
- `js/renderer.js` — Canvas 2D runner world renderer, parallax weather/season backgrounds, sprites, and weather FX.
- `js/audio.js` — Web Audio BGM (including dedicated competitive lobby music) and SFX engine.
- `js/studio-intro.js` — Non-skippable YAGUN studio logo intro with sound (`#studio-splash-overlay`).
- `js/ui-icons.js` — Unified icon registry (`UIIcons` / `uiIcon()`). All mileage icons use `assets/gacha/ico_gacha_mileage.png`.
- `js/weather-live.js` — Live KMA/Open-Meteo weather snapshot & gameplay modifier engine.
- `js/online.js` — Firebase Auth / Realtime Database / Firestore leaderboard, friends, and competitive matchmaking client.
- `sw.js` — Service worker with network-first for code/HTML/CSS and cache-first for versioned assets.
- `assets/` — Organized by domain (`abilities/`, `chars/`, `chests/`, `design/`, `gacha/`, `icons/`, `nav/`, `shop/`, `studio/`, `tiers/`, `ui/`, `weather/`, `world/`).

## 3. Non-Negotiable Product & Design Rules

1. **Zero Unicode Emojis**: Never write Unicode emojis anywhere in code, HTML, CSS, SVG, comments, commit messages, or user-facing UI text. Always use raster PNG or clean SVG icon assets.
2. **"Color Liquid — Pixel-Calibrated Cartoon Jelly Capsule (컬러리퀴드)" Button & Visual System**:
   - **Mandatory Reference Spec**: Always read and follow `.claude/rules/button-design.md` (pixel-measured directly from the user's official reference button).
   - Every button across the entire game uses plump rounded stadium pills (`border-radius: 999px`) or orbs (`50%`) built with the exact 8-layer cartoon jelly recipe:
     - Crisp thick midnight-ink outer border (`#000116`, ~2.8px) + grounded contact shadow (`0 3px 0 #000116`).
     - Bright luminous top & side inner bevel rim (`#8ef8fc` on Sky Blue) + deeply saturated silky convex body gradient (`#57ddfd -> #32b3fa -> #006df3 -> #003eeb -> #014af6`) + crisp bright inner bottom bounce rim (`#14a8fd`) directly above a thick deep-saturated 3D bottom lip (`#0018b0`). NO mesh/diamond patterns and NO 4-point star sparkles.
     - Dual-anchored crisp pure-white specular SVGs: `cl_candy_gloss_left.svg` (3-piece upper-left trio: big tilted white oval + tiny upper-right satellite dot + medium lower-left droplet), `cl_candy_gloss_right.svg` (sleek bottom-right curved inner-bevel crescent glint), and `cl_candy_orb.svg` for circular orbs.
     - Pure white bold text (`#ffffff`) with **thick, deep dark analogous-hue vector outline** (`paint-order: stroke fill; -webkit-text-stroke: 3.6px var(--cl-txt-stroke)`, e.g. `#011862` on Sky Blue, `#541c00` on Gold, `#023d18` on Green) + crisp downward 3D text shadow (except Pearl Ice light buttons using `#0a245e` fill + `#ffffff` stroke).
     - Exception: Keep `#bottom-nav .dyn-nav-thumb` in its original `hd317` Color-Liquid sky-blue jelly orb style (`Section 33`).
   - Do not use skewed buttons (`skewX`) or flat dull boxes anywhere.
   - Watch out for the global `#mobile-app button:not(...)` rule in `style.css` (~L48190) that forces `border-radius: 999px !important` — exclude non-pill custom containers or override explicitly with `#mobile-app ...`.
3. **Every New Character MUST Ship With 3 Rare Color-Variant Skins**:
   - Whenever adding a new playable character, also add 3 rare color-variant skins + recolor mode + portraits so the roster/skin system stays complete.
4. **Company Intro Must Remain Unskippable**:
   - Never add skip buttons, tap-to-skip, or key-to-skip to `#studio-splash-overlay` (`js/studio-intro.js`). It must play through to completion before entering the game.
5. **Preserve 120fps Dynamic Interactions**:
   - Keep `#home-comp-mode-toggle` (`1대1 / 2대2`) and `#bottom-nav` (`.dyn-nav-bar`, `.dyn-nav-thumb`) 120fps spring/drag-scrubbing physics intact.
   - Remember `#bottom-nav` folds to a single floating Color-Liquid orb on Home and folds on downward scroll in other tabs.
6. **CSS Pitfalls to Avoid**:
   - Inside scrollable `display: flex; flex-direction: column` containers (like `#rank-scroll-body`), any direct child with `overflow: hidden` MUST also set `flex: 0 0 auto` so flexbox never squishes it vertically.
   - When using high-specificity `#mobile-app ... { display: inline-flex !important }` on elements toggled via `.hidden`, always add a matching `.hidden { display: none !important }` rule at equal or higher specificity.
   - Avoid hand-drawing crude geometric/oval-dot SVG illustrations for ornate crowns, laurels, or emblems; reuse high-res studio PNG assets or user-provided/AI-generated art.
7. **Responsive Mobile Landscape First**:
   - Primary play viewport is mobile landscape (`~667-932px x 360-430px`) as well as desktop/tablet. Always include `@media (max-height: 540px)` scaling rules for new overlays, panels, and cards.

## 4. Verification, Single-Chat Bridge & Windows Notes

- Verify everything before committing:
  ```powershell
  npm run verify
  ```
- Single-chat Antigravity -> Claude Code bridge (`scripts/ask-claude.mjs`):
  - Check local CLI readiness: `npm run claude:check`
  - Read-only review/analysis from Antigravity: `node scripts/ask-claude.mjs --mode review --prompt-file .claude/bridge-prompt.txt`
  - Delegated edit mode from Antigravity: `node scripts/ask-claude.mjs --mode edit --prompt-file .claude/bridge-prompt.txt`
  - Add `--resume` to continue the previous Claude Code session saved in `.claude/bridge-session.json` (gitignored).
- On this Windows machine, Git is installed via WinGet MinGit (`%LOCALAPPDATA%\Microsoft\WinGet\Packages\Git.MinGit_Microsoft.Winget.Source_8wekyb3d8bbwe\cmd\git.exe`) if `git` is not on the default PATH. Launching via `클로드_작업시작.bat` automatically adds Git, Node.js, and npm globals to `PATH`.
- Never commit secrets (`*.keystore`, `*.jks`, `.env`, `*service-account*.json`, `google-services.json`, `GoogleService-Info.plist`).
