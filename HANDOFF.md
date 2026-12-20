# HANDOFF.md - Antigravity <-> Claude Code Shared Log

Keep this file concise and up to date at the end of every work session so either agent can seamlessly continue from the other.

## Current Live State
- **Branch**: `main` (`origin`: `https://github.com/gunhe7/korean-weather-survival.git`)
- **Live URL**: `https://gunhe7.github.io/korean-weather-survival/`
- **Latest Cache Version**: `v20261121hd339` (`index.html` + `sw.js`)
- **Last Verified Commit**: Remove Character Effects (`char_effect`) and Exclusive Titles (`title`) completely across Character Detail, Clan Shop, Level/War rewards, Profile/Header, Renderer & Functions (`v20261121hd339`)
- **Last Active Agent**: Antigravity (2026-12-20 KST)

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

### [2026-12-20 22:05 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd339` (Remove Character Effects & Exclusive Titles across Character Selection, Clan Shop, Profile & In-Game Renderer)
- **Changes**:
  - Removed Character Effect picker button (`#btn-detail-effects`) and modal (`#char-effects-overlay`) from `index.html` and `js/game.js`, removed DOM home/detail FX overlays (`.clan-home-fx`), and removed `drawClanEffect` / `CLAN_FX_IDS` from `js/renderer.js`.
  - Removed `char_effect` and `title` categories/items from `js/clan-data.js`, `js/clan-ui.js`, `js/clan-service.js`, and `functions/index.js` (Clan Shop now cleanly features 4 categories: `클랜 스킨`, `프로필 테두리`, `닉네임 색상`, `클랜 엠블럼`; Clan Level rewards and Clan War rewards preserve borders, backgrounds, points, gems, and special luxury emblems without titles).
  - Actively strips any stale `#hdr-clan-title`, `#prof-clan-title`, and `.clan-home-fx` nodes in `js/game.js` so existing saves immediately stop showing removed badges/effects, deleted unused `assets/clan/fx_{petal,spark,aurora}.png`, and cleaned dead CSS rules from `style.css`.
- **Verification**: `npm run verify` + `node --check functions/index.js` + Stages 1-4 Clan integration tests PASSED (`v20261121hd339`).

### [2026-12-20 21:45 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd338` (Dynamic Liquid-Jelly Segmented Switchers for Shop, Missions, Clan Subtabs & Clan Shop Categories)
- **Changes**:
  - Built reusable 120fps `window.LiquidSegSwitch` spring-squish sliding pill controller in `js/game.js` (same spring constants, viscous horizontal stretch, `--lg-sheen-x` specular shift, `--seg-glow-x` real-time cyan track light bleed, finger-drag lens scrubbing, and cross-rerender position continuity as `#bottom-nav` & the 1v1/2v2 toggle).
  - Upgraded all 4 tab switcher bars (`index.html`, `js/game.js`, `js/clan-ui.js`, `style.css` Section 39) — Shop categories (`.bs-shop-tabs`), Mission tabs (`.bs-quest-tabs`), Clan sub-navigation (`.clan-subtabs`), and Clan Shop categories (`.clan-shop-chips`) — into midnight-sapphire glowing capsule tracks with sliding electric sky-blue Color-Liquid jelly pill thumbs.
- **Verification**: `npm run verify` + Stages 1-4 Clan integration tests PASSED (`v20261121hd338`).

### [2026-12-20 18:08 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd337` (Profile Customizer Tabs Fix + 16 Custom Clan Emblem Medallions + Shop Luxury Emblems)
- **Changes**:
  - Fixed `.prof-custom-tabs` collapsing to 0px inside `.bs-profile-modal-body` (`style.css`: added `flex-shrink: 0` on modal body children and restored non-shrinking 5-column `.prof-custom-tabs` grid so all 5 buttons — 아이콘 / 프로필 테두리 / 닉네임 색상 / 닉네임 장식 / 게임 배경 — render cleanly).
  - Sliced all 16 custom transparent 256x256 circular medallions (`assets/clan/em_crown..em_dragon.png` and `em_lux_crown..em_lux_diamond.png`) from the user's two 4x2 sheets with valley-gap & connected-component extraction.
  - Replaced all 16 Clan Emblems (`js/clan-data.js`) and upgraded the 4 Clan Shop purchasable emblems (`클랜 엠블럼` tab: `황제 왕관`, `빙결 눈꽃`, `화염 드래곤`, `천상의 다이아`) to render full-bleed luxury golden-laurel medallions with holographic prism glow (`js/clan-ui.js`, `style.css`), preserving all server-compatible IDs.
- **Verification**: `npm run verify` + Stages 1-4 Clan integration tests PASSED (`v20261121hd337`).

### [2026-12-20 18:00 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd336` (Unified Sleek Custom Scrollbars)
- **Changes**:
  - Removed bare `scrollbar-width: thin` overrides that caused Chrome 121+ on Windows to fall back to default bright-white arrow scrollbars on `.clan-scroll-body`, `.clan-reward-track`, and `.comp-skin-chips`.
  - Added Section `38-19` in `style.css` styling all WebKit/Blink scrollbars inside `#mobile-app` as slim 6px rounded translucent dark-navy tracks with sky-blue/indigo capsule thumbs (zero arrow buttons, zero white bars, preserving hidden-scrollbar strips), with a clean `@supports not selector(::-webkit-scrollbar)` Firefox fallback.
- **Verification**: `npm run verify` PASSED (`v20261121hd336`).

### [2026-12-20 17:55 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd335` (Clan Weekly Missions -> Mission Tab `.bsq-view` Design Match)
- **Changes**:
  - Rebuilt `renderMissionsPanel` in `js/clan-ui.js` and added Section `38-18` in `style.css` so Clan Weekly Missions use the exact Mission Tab layout and styling: royal-purple clipboard-watermark stage (`.bsq-view`), skewed sky-blue Brawl Stars quest cards (`.bsq-card.has-ribbon`) with protruding personal-contribution comic ribbon, 52px floating mission emblem, docked dark progress bar, angled white `XP` + custom Clan Point coin reward badges, tap-anywhere-on-card claiming (`ready` glow + pulsing `받기!` / `완료` chips), and a `모두 받기` batch-claim CTA when 2+ missions are ready.
- **Verification**: `npm run verify` + Stages 1-4 Clan integration tests PASSED (`v20261121hd335`).

### [2026-12-20 17:50 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd334` (Prism Glow Visuals, High-Res Effect PNGs, Profile Border Tab, Home-Unified Clan Profiles & Character Effect Picker)
- **Changes**:
  - Generated 3 transparent luminous AI effect PNGs (`assets/clan/fx_petal.png`, `assets/clan/fx_spark.png`, `assets/clan/fx_aurora.png`) and replaced all remaining hand-drawn Clan decorative SVGs (`FX_ICON`, `PERSON_SVG`, `MISSION_ICON`, `ICON.trophy/star/gift/people/gear`, `GEM_SVG`, `medalSvg`) with high-res PNG assets.
  - Upgraded Clan Shop cards (`profile_border`, `name_color`, `char_effect`) and global `.clan-pf-ring` with rotating holographic prism sheen, sweeping light glints, vibrant locked previews, and luminous aurora nickname text.
  - Added `프로필 테두리` tab to `#profile-edit-overlay` (`index.html`, `js/game.js`, `style.css`) for direct border equipping, and unified Clan member/request/donor/war/banner profiles with the exact Home profile avatar orb, tier badge, and nickname color via `ClanGameBridge.getMyProfileVisual` / `getMemberProfileVisual`.
  - Added `#btn-detail-effects` right beside `#btn-detail-skins` in `#char-detail-overlay` plus `#char-effects-overlay` picker modal and live showcase aura (`renderDetailClanFx`).
- **Verification**: `npm run verify` + Stages 1-4 integration tests PASSED (`v20261121hd334`).

### [2026-12-20 17:30 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd333` (Clan UI & Real-User Polish: Clan Point Header Pill + Custom Point Coin + Existing PNG Emblems + Zero AI Clans)
- **Changes**:
  - Replaced topbar Gold pill in `#view-clan` (`index.html`, `js/clan-ui.js`, `style.css`) with Clan Points pill (`#clan-point-amt`) displaying the user's custom transparent coin icon (`assets/clan/ico_clan_point.png`, 256x256), and updated `ICON.cpoint` across missions, shop, donations, and clan war rewards to use `ico_clan_point.png`.
  - Removed all pre-seeded AI clans, NPC auto-join/auto-contribution simulation, and fake AI war rivals from `js/clan-service.js`, with automatic legacy cleanup (`purgeLegacyNpcData`) so only real player-created clans exist.
  - Replaced all 16 hand-drawn SVG clan emblems in `js/clan-data.js` with glossy color-medallion badges framing existing high-res game PNG icons (`assets/weather/w_hero_*.png`, `w_spring/summer/autumn/wind_swirl/shield.png`, `typhoon_vortex_0.png`, `abilities/ability_umbrella_master.png`, `tiers/tier_champion/grandmaster.png`).
- **Verification**: `npm run verify` + updated Stages 1-4 integration tests PASSED (`v20261121hd333`).

### [2026-12-20 KST] Agent: Claude Code + Antigravity (Clan Phase 4 Complete & Full Push)
- **Commit / Cache**: `v20261121hd332` (Clan System Phase 4: Weekly Clan War, Rankings, Rewards, Special Emblems & Titles)
- **Changes**:
  - `js/clan-data.js`: Extended `WAR_REWARDS` with exclusive war titles (`ct_war_1` 대항전 챔피언, `ct_war_2` 대항전 준우승, `ct_war_3` 대항전 3위, `ct_war_top10` 대항전 정예) and special emblems (`em_typhoon`, `em_star`, `em_shield`), registered war titles in `getItem`, and added `getPrevWeekKey` & `getWarRewardForRank`.
  - `functions/index.js`: Synced `/clan_wars/$weekKey/$clanId` atomically on `reportRun`, `donateGold`, and clan metadata updates; added `getClanWar` and `claimWarReward` (one-time `/clan_war_claims/$uid/$weekKey` transaction, points + gems + war title + clan `warEmblems` + `warHistory` recording); cleaned `clan_war_claims/$uid` in `deleteUserAccountData`.
  - `database.rules.json` & `database.rules.strict.json`: Secured `clan_war_claims` and `clan_wars`.
  - `js/clan-service.js`: Mirrored `getClanWar` and `claimWarReward` in local store fallback with AI rival clans, previous-week claiming, duplicate-claim rejection, and full `ClanGameBridge` gem/item/points sync.
  - `js/clan-ui.js` & `style.css`: Built full interactive Clan War tab (hero rank card, countdown, previous-week reward claim card, Top 50 clan leaderboard with medals, clan member weekly contribution list, 6-week war history, reward guide).
- **Verification**: `npm run verify` PASSED (`v20261121hd332`), `node --check functions/index.js` PASSED, and all 4 automated functional integration suites (Stages 1-4) PASSED.
- **Note**: Deploy server Cloud Functions & RTDB rules via `firebase deploy --only functions:clanAction,functions:deleteUserAccountData,database` to activate server-authoritative mode for Google/Apple logins (until deployed, client seamlessly persists via local store fallback).

### [2026-12-20 KST] Agent: Claude Code (Clan Phase 3)
- **Commit / Cache**: not committed yet / `v20261121hd331` (Clan System Phase 3: clan points, gold donations, clan shop + equip)
- **Changes**:
  - `js/clan-data.js`: 6 shop categories (skin / profile_border / name_color / char_effect / title / emblem_deco) + `clan_bg` equip slot, `SHOP_ITEMS` + `LEVEL_ITEMS` (from `LEVEL_REWARDS`, free), `DONATION_TIERS` (500G 40XP/15P/20, 2000G 180/65/85, 5000G 480/175/220), daily cap 10,000G (KST), Lv10+ +5% / Lv21+ +10% donation XP, `applyDonation`, `buildDonationView`, `buildShopView`, `buildCosmetics`.
  - `functions/index.js` `clanAction`: `donateGold` (idempotent `/clan_donate_receipts/$uid/$requestId` + `_daily` cap tx, `user_saves` gold tx with rollback/refund, clan tx, donations log latest 30, wallet points), `getClanDonations`, `getClanShop`, `buyClanShopItem`, `equipClanItem` (member `cosmetics`, leader/co-leader emblem deco). Account deletion clears donate receipts.
  - `database.rules*.json`: `clan_donate_receipts` fully blocked (nameColor rules untouched).
  - `js/clan-service.js`: local backend mirrors all 5 actions with identical rules (`walletOwned` / `walletEquipped` / `donateReceipts`); pendingDonate requestId reuse for safe retry; bridge hooks.
  - `js/data.js`: clan-exclusive skins `cs_skin_storm_knight`, `cs_skin_aurora_guard` (`clanExclusive: true`, excluded from gacha / chests / exchange in `game.js`).
  - `js/game.js`: clan cosmetics on header avatar, home avatar box, profile modal (`data-clan-border` ring, title badge, aurora nickname class), home preview FX overlay, `run.clanEffect` -> renderer, clan name colors in profile color tab, `ClanGameBridge` shop/equip hooks.
  - `js/renderer.js`: `drawClanEffect` (petal / spark / aurora back+front layers) in `drawCharacter`.
  - `js/clan-ui.js`: live 클랜 상점 tab (points, chips, buy / equip / unequip / Lv lock) and 기부 tab (totals, my contribution, daily progress, bonus badge, 3 tiers, TOP donors, recent log); `ClanUI.openSubTab(sub, shopCat)`.
  - `style.css` Section 38-15 (responsive + `@media (max-height: 540px)` + reduced-motion).
- **Verification**: `node` / `npm run verify` NOT run in this session (permission blocked). Manual consistency review done. Please run `npm run verify` before committing.
- **Follow-ups**: `firebase deploy --only functions:clanAction,database`. Clan war mount (`#clan-mount-war`) remains for Phase 4.

### [2026-12-20 KST] Agent: Claude Code
- **Commit / Cache**: not committed yet / `v20261121hd330` (Clan System Phase 2: clan level / XP / weekly shared missions)
- **Changes**:
  - `functions/index.js` `clanAction`: new actions `reportRun` (idempotent `/clan_run_receipts/$uid/$runId` transaction + `_lastAt` 15s gap -> `run_rate_limited` 429, receipts pruned after 8 days, server-side `clanSanitizeRun` caps vs time since last report, clan transaction applying weekly progress + member contribution + run base XP + activity score + one-time mission XP, capped at `CLAN_MAX_TOTAL_XP` / Lv.30), `claimMissionReward` (current-week completed mission + member check + `/clan_reward_claims/$uid/$weekKey_$missionId` one-time tx + `/clan_wallets/$uid/points` add), `getClanMissions` (weekly view + clan). `getMyClan` returns `weekly`. Account deletion also clears receipts / claims / wallet.
  - `js/clan-service.js`: `reportRun`, `claimMissionReward`, `getClanMissions(force)`, `getCachedWeekly`, `startMissionPolling` / `stopMissionPolling` (12-15s clamp, skipped while hidden or during a run). Local backend (`kr_weather_clans_v1`) gained `runReceipts` / `claims` / `wallets` with identical rules; AI members add a small deterministic weekly contribution per 10-minute slice (~30% of targets per week). Wallet is mirrored into `save.clan.clanPoints`. Rate-limited/offline reports auto-retry from an in-memory queue.
  - `js/game.js`: `run.runId` (`CLAN_DATA.createRunId`, matches `/^r[0-9a-z]{10,40}$/`), `run.weatherDisastersSurvived`; read-only per-frame observer `trackClanWeatherSurvival()` (disaster weather transitions + finished hail volleys; weather logic untouched); `reportClanRun()` at the end of `commitRunMissionProgress()` (non-tutorial, clan members only, fire-and-forget, toasts on mission completion / level up). `ClanGameBridge.isRunActive`, `ClanUI.onTabLeave()` from `switchTab`.
  - `js/clan-ui.js`: live "주간 미션" tab (week label, reset countdown, Lv + XP bar, clan points, 5 SVG-icon mission cards with progress / my contribution / rewards / 진행 중 - 보상 받기 - 수령 완료), live info level/track + member weekly contribution, signature-based re-render.
  - `style.css` Section 38-14 (weekly missions, responsive + `@media (max-height: 540px)`).
- **Verification**: `node` / `npm run verify` needed approval in this session and were NOT run. Manual review + emoji scan of edited files done (only pre-existing `style.css:9502` match). Please run `npm run verify` before committing.
- **Follow-ups**: `firebase deploy --only functions:clanAction,database`. Phase 3/4 mounts remain (`#clan-mount-war|shop|donate`).

### [2026-12-18 KST] Agent: Claude Code
- **Commit / Cache**: not committed yet / `v20261121hd329` (Clan System Phase 1: create / join / leave / member management)
- **Changes**:
  - Bottom menu slot 5 (`data-nav-idx="4"`) is now `data-tab="clan"` with `assets/nav/nav_ico_clan.png`; `DYN_NAV_TABS = ['shop','missions','home','chars','clan']`.
  - Ranking moved to Home right dock: new gold `#btn-home-rank` (`cl-dock-pill cl-gold rank-dock-btn`, sub `#home-rank-btn-sub` = trophies). `#view-rank` unchanged except compact `#btn-rank-back-home` in `.rank-live-title-row`.
  - New modules (loaded before `game.js`): `js/clan-data.js` (`window.CLAN_DATA`: constants, roles/permissions, 16 SVG emblems + `renderEmblemSvg`, Lv1-30 curve + rewards, weekly missions / shop / donation / war rewards), `js/clan-service.js` (`window.ClanService`: server `clanAction` for Google/Apple, persistent local fallback `kr_weather_clans_v1` + BroadcastChannel, AI clans, 60s heartbeat), `js/clan-ui.js` (`window.ClanUI`).
  - `js/game.js`: `normalizeClanSave()` merged into `hydrateSaveData` as `save.clan` (backward compatible), `window.ClanGameBridge`, `is-clan-tab` toggle + `ClanUI.onTabEnter()` in `switchTab`, `ClanUI.onMenusRefresh()` in `refreshAllMenus`.
  - `js/online.js`: exported existing `callSecurityFunction` (used by clan service).
  - `functions/index.js`: `exports.clanAction` (13 actions, RTDB transactions, server gold charge on `/user_saves/$uid/gold`, one-clan lock `/clan_memberships/$uid`, unique names `/clan_names`, public `/clan_directory`, leader auto-succession, dissolve on last member). `deleteUserAccountData` now leaves the clan first.
  - `database.rules.json` / `.strict.json`: `/clans` (members-only read), `/clan_directory` (auth read), `/clan_names`, `/clan_memberships/$uid` (owner read), `/clan_wars` (auth read); all client writes blocked.
  - `style.css` Section 38 (clan jelly buttons `.clan-btn.cl-f-*`, clan tab, modals, `@media (max-height: 540px)`).
- **Verification**: Node execution required approval in this session, so `node --check` / `npm run verify` could NOT be run by Claude. Emoji scan of all new/edited lines done via ripgrep (none added). Please run `npm run verify` before committing.
- **Follow-ups**: Deploy `firebase deploy --only functions:clanAction,database` so logged-in users use the server backend (until then they fall back to the local store). Phase 2-4 mount containers: `#clan-mount-missions|war|shop|donate`.

### [2026-12-17 23:24 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd328` (Separate Gust vs Summer/Autumn Typhoon + 8-Frame GIF Tornado + Jump Fast Suction + Control Key Fixes)
- **Changes**:
  - Separated `gust` (강풍: umbrella fold & headwind, Spring/Autumn/Winter) from dedicated `typhoon` (태풍: 3-phase suction/eject/vertical dodge, Summer & Autumn ONLY in `js/data.js` `SEASON_WEATHER_POOL`).
  - Added dedicated `typhoon` weather alert metadata/logo orb (`WEATHER_ALERT_META.typhoon`), deep storm sky & wind streaks (`js/renderer.js`), distinct vortex ambient/cue audio (`js/audio.js`), and sapphire-cyan `.ev-typhoon` styles (`style.css`).
  - Extracted all 8 frames (`373x412` shared union crop, 0.1s cadence) from user's `회전하는 토네이도 애니메이션 스프라이트-1.gif` into `assets/weather/typhoon_vortex_0.png`..`typhoon_vortex_7.png`, preloaded in `js/renderer.js` (`CORE_BOOT_KEYS`) & `sw.js`, and animated live at 10 FPS (14 FPS on eject).
  - Enabled jumping during Typhoon suction with 4x stronger airborne suction pull (`275 px/s` + updraft lift + vortex touch knockback penalty) while Slide anchors back to `basePlayerX`.
  - Fixed control button/key issues: removed `#btn-jump.typhoon-jump-locked` lock/dimming, moved slide pulse animation onto `.ctrl-img-wrap` so `custom-layout` button transforms never shift, fixed `updateControlKeyBadges()` restore typo in `syncTyphoonControlUI()`, and called `releaseAllControlButtons()` on Phase 3 enter/exit + Sunny Boy clear-sky cancel.
- **Verification**: `npm run verify` PASSED (`v20261121hd328`).

### [2026-12-17 23:12 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd327` (Fluid Typhoon Gimmick Polish + Custom Tornado Sprite + Ground Impact Audio)
- **Changes**:
  - Trimmed & installed user's custom transparent cartoon tornado sprite at `assets/weather/typhoon_vortex.png` (`348x384`), registered in `js/renderer.js` (`sp_typhoon_vortex`, `CORE_BOOT_KEYS`) and `sw.js` `CORE_ASSETS`.
  - Upgraded `js/renderer.js` `drawTyphoonGimmick`: replaced stacked ellipses with animated custom tornado sprite (smooth cubic glide-in, multi-frequency sway, volume-conserving squash-stretch breathing, tilt rock, orbiting foreground wind arcs, eject wind-up compression + launch stretch + smooth dissolve lift-off) and persistent ground shockwave + gravel impact FX (`run.typhoonImpacts`).
  - Upgraded `js/game.js`: fixed `DATA.OBSTACLE_PRESETS` -> `DATA.OBSTACLES_BY_SEASON`, preserved live running velocity of existing on-screen obstacles (`ob.suckVx`, `ob.suckVy`) for zero-snap inertial spiral suction with smoothstep scale & alpha fade into the vortex mouth (plus brief completion grace so visible obstacles finish spiraling cleanly), and skipped `!` warn badges on sucked obstacles.
  - Added analytical critically-damped spring X physics (`springPlayerToX`, `run.playerVx`, `run.playerLean`, `run.typhoonReturning`) so Left/Right dodging and post-typhoon return back to `run.basePlayerX` are 100% C1-continuous with zero snapping or jitter.
  - Added Web Audio SFX in `js/audio.js`: `typhoonDropImpact` (punchy ground crash thud + debris crunch), `typhoonEject` (rising updraft burst), and `typhoonSuctionSwallow` (soft vortex swallow whoosh).
- **Verification**: `npm run verify` PASSED (`v20261121hd327`).

### [2026-12-17 22:48 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd326` (3-Phase Typhoon Gimmick + 6 Glass-Bubble HUD Buttons)
- **Changes**:
  - Extracted 6 transparent glass-bubble HUD buttons (`up`/`down` pairs -> 12 PNGs in `assets/ctrl/`: `btn_jump`, `btn_slide`, `btn_left`, `btn_right`, `btn_umbrella`, `btn_mask`) from user uploads and wired into `#mobile-controls`, `#ctrl-editor-overlay`, and `sw.js`.
  - Implemented 3-phase Typhoon weather gimmick (`run.typhoonGimmick` in `js/game.js`) triggered on `gust` weather:
    1. **Suction (`suction`)**: Tornado funnel pulls all obstacles in with ZERO damage collision; Jump locked and Slide highlighted so player holds Slide to brace.
    2. **Eject (`eject`)**: Funnel launches captured obstacles straight upward off screen.
    3. **Vertical Fall & Left/Right Dodge (`fall`)**: Jump/Slide buttons swap instantaneously to Left (`←`) / Right (`→`) glass-bubble buttons (plus `ArrowLeft`/`ArrowRight`/`A`/`D` support); pre-drop crimson danger columns + ground target rings telegraph each vertical drop; falling obstacles vanish immediately upon ground impact.
  - Added `drawTyphoonGimmick` in `js/renderer.js` for swirling tornado funnel, wind trails, pre-drop beams/reticles, and spinning vertical drops.
- **Verification**: `npm run verify` PASSED (`v20261121hd326`).

### [2026-12-17 03:52 KST] Agent: Antigravity + Claude Code
- **Commit / Cache**: `v20261121hd325` (Pixel-Calibrated Cartoon Jelly Capsule Button System)
- **Changes**:
  - Pixel-measured user's reference button (`#000116` ink border, `#6cf6fb->#a2f9fc` top rim, `#57ddfd->#32b3fa->#006df3->#003eeb->#014af6` convex body, `#14a8fd` bottom bounce rim, `#0018b0` 3D lip, `#011862` thick deep-navy text outline) and documented permanently in `.claude/rules/button-design.md` and `CLAUDE.md`.
  - Replaced `cl_candy_gloss_left.svg`, `cl_candy_gloss_right.svg`, and `cl_candy_orb.svg` with crisp pure-white 3-piece upper-left specular trio + sleek bottom-right cyan-white crescent (zero blur fog, zero 4-point stars).
  - Updated `style.css` Section 11 (`:root` tokens across all 9 families + hero/sm variants), Section 36 (all screens + thick deep-hue text outlines), and Section 37 (Vault V3 buttons). Preserved `#bottom-nav .dyn-nav-thumb` (Section 33) and `.home-mode-pick-btn` artwork.
- **Verification**: `npm run verify` PASSED (`v20261121hd325`).

### [2026-12-17 03:27 KST] Agent: Antigravity + Claude Code
- **Commit / Cache**: `v20261121hd322` (Luminous Sapphire 4-Column Chest Vault V3)
- **Changes**:
  - Generated & cut out 9 bespoke transparent vault sprites (`assets/vault/vault_hdr_emblem.png`, `vault_ico_hanger.png`, `vault_ico_gem_purple.png`, `vault_laurel_green.png`, `vault_laurel_silver.png`, `vault_multi_{wood,silver,gold,diamond}.png`).
  - `index.html`: `#vault-overlay` rebuilt as `cr-modal vault-modal vault-v3` + `.vault-hdr` (emblem, title, dark-text gold/green status pills | divider | sky `전체 열기 (N)`, gold `스킨 뽑기` w/ hanger, red X orb).
  - `js/game.js` `renderVaultModal()`: arched tier plaques + symmetrical flanking laurels/diamonds (+ gold crown), bright gold `xN` count pill, phase-continuous rotating sunburst stage + diamond 4-point sparkles, icon reward strip, aligned 3-row Candy-Gloss button stack (gold 1개 열기 / 상점에서 얻기, sky N개 열기, green ticket exchange). `전체 열기` disabled (not hidden) when total < 2.
  - `style.css`: added Section 37 (`LUMINOUS SAPPHIRE 4-COLUMN CHEST VAULT V3`, `max-height: 540px` & `max-width: 760px` no-scroll fit), flipped left laurel `scaleX(-1)` + symmetric diamond angles + exact `translateX(-50%)` gold crown centering + grid top overhang clearance; updated 36-3 and 36-15.
  - `sw.js`: bumped `CACHE_NAME` to `v20261121hd322` and registered `assets/vault/*.png` in `CORE_ASSETS`.
- **Verification**: `npm run verify` PASSED (`10 JS files valid`, `style.css 8702 brace pairs balanced`, `v20261121hd322 synced`, `zero Unicode emojis`). Removed temporary `.claude/vault-ref.jpg`.

### [2026-12-17 03:10 KST] Agent: Antigravity
- **Commit / Cache**: `v20261121hd321`
- **Changes**:
  - Removed `--cl-candy-facet` diamond/mesh pattern from all 9 `--cl-candy-*` stacks in `style.css`.
  - Deepened body gradients, rims, radial cores, top gloss domes, and SVG white specular pools (`cl_candy_gloss_left.svg`, `cl_candy_gloss_right.svg`, `cl_candy_orb.svg`) for richer, less glaring saturation across all 9 families.
  - Restored `#bottom-nav .dyn-nav-thumb` to its exact original `hd317` sky-blue Color-Liquid jelly orb (removed Section 36-9 override and locked Section 33 gradient).
  - Updated `.claude/rules/button-design.md` and `CLAUDE.md` so Claude Code permanently follows these preferences.
- **Verification**: `npm run verify` PASSED (`v20261121hd321`).

### [2026-12-17 KST] Agent: Claude Code + Antigravity
- **Commit / Cache**: `v20261121hd320` (David Raskin 9-Layer Luminous Candy-Gloss Button System)
- **Changes**:
  - Permanent rule learned: `.claude/rules/button-design.md` (and referenced from `CLAUDE.md` + `AGENTS.md`).
  - New vector speculars: `assets/ui/cl_candy_gloss_left.svg` (pool + tilted oval w/ halo + droplet + 4-point star), `cl_candy_gloss_right.svg` (warm cream bottom-right bevel crescent + mini glint), `cl_candy_orb.svg` (balanced orb version). Added to `index.html` preloads and `sw.js` CORE_ASSETS.
  - `style.css` Section 11 rewritten to Color Liquid V2 Luminous Candy-Gloss tokens: per-family `--cl-rim/top-rim/bot-rim/crease/lip/drop/glow/txt-stroke-*`, 9-layer `--cl-candy-*` stacks (padding-box top/bottom rim gleams + feathered gloss dome + diamond facets + radial core + body), colored `--cl-sh-*` (no muddy black). Dual-anchored `::before` left/right SVGs (orbs use `cl_candy_orb.svg`), `::after` 120fps touch bloom untouched.
  - New Section 36 master layer at end of `style.css`: global white text + analogous outline layer (with `.rmt-sub` dark sub-chips exempted from inherited stroke), compact-button softening, disabled desaturation, and explicit candy re-skins for home PLAY / mode strip / weather detail / tier reward / 1v1-2v2 thumb, bottom-nav active orb, chest V2 buy pills, gacha pull capsules, character detail CTAs/arrows/skin/upgrade, ranking V2 tabs + refresh, HUD pause orb, pause actions, result home CTA, plus `@media (max-height: 540px)` tuning.
- **Verification**: `npm run verify` PASSED (`10 JS files valid`, `style.css 8617 brace pairs balanced`, `v20261121hd320 synced`, `zero Unicode emojis`). Leftover temp script removed.
- **Next / Notes**: Illustrated `.home-mode-pick-btn` cards intentionally preserve their PNG artwork. Non-button jelly elements (avatar orb, nameplate, HUD portrait, weather orbs) remain untouched.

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
