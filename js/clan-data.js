/* =========================================================================
   CLAN DATA (Phase 1-4) - window.CLAN_DATA
   Constants, roles & permission helpers, 16 inline-SVG emblems,
   level curve (1-30) + unlock rewards, weekly missions, clan shop,
   donation tiers, clan war rewards / special war titles + war board
   helpers (getPrevWeekKey, getWarRewardForRank, buildWarView).
   No Unicode emojis anywhere: every icon is inline SVG.
   ========================================================================= */
window.CLAN_DATA = (function () {
  'use strict';

  const MAX_MEMBERS = 30;
  const MAX_LEVEL = 30;
  const CREATE_COST_GOLD = 2000;
  const MIN_NAME_LEN = 2;
  const MAX_NAME_LEN = 12;
  const MAX_DESC_LEN = 60;
  const MAX_CO_LEADERS = 3;
  const MAX_PENDING_REQUESTS = 5;
  const ONLINE_WINDOW_MS = 3 * 60 * 1000;
  const HEARTBEAT_MS = 60 * 1000;
  const JOIN_TYPES = Object.freeze(['open', 'approval']);
  const JOIN_TYPE_LABELS = Object.freeze({ open: '공개 가입', approval: '가입 승인' });

  // ===================== ROLES & PERMISSIONS =====================
  const ROLES = Object.freeze({
    leader: { id: 'leader', name: '클랜장', short: '클랜장', color: '#ffc114', stroke: '#541c00' },
    co_leader: { id: 'co_leader', name: '부클랜장', short: '부클랜장', color: '#dc82ff', stroke: '#28045e' },
    officer: { id: 'officer', name: '운영진', short: '운영진', color: '#57ddfd', stroke: '#011862' },
    member: { id: 'member', name: '일반 회원', short: '회원', color: '#b0cef5', stroke: '#040e38' }
  });
  const ROLE_ORDER = Object.freeze({ leader: 4, co_leader: 3, officer: 2, member: 1 });
  const ROLE_UP = Object.freeze({ member: 'officer', officer: 'co_leader' });
  const ROLE_DOWN = Object.freeze({ co_leader: 'officer', officer: 'member' });

  function roleRank(role) {
    return ROLE_ORDER[role] || 0;
  }
  function getRoleName(role) {
    return (ROLES[role] && ROLES[role].name) || ROLES.member.name;
  }
  function canApproveJoin(role) {
    return roleRank(role) >= ROLE_ORDER.officer;
  }
  function canManageSettings(role) {
    return roleRank(role) >= ROLE_ORDER.co_leader;
  }
  function canPromote(actorRole, targetRole) {
    if (!ROLE_UP[targetRole]) return false;
    return roleRank(actorRole) > roleRank(targetRole) + 1;
  }
  function canDemote(actorRole, targetRole) {
    if (!ROLE_DOWN[targetRole]) return false;
    return roleRank(actorRole) > roleRank(targetRole);
  }
  function canKick(actorRole, targetRole) {
    if (targetRole === 'leader') return false;
    return roleRank(actorRole) >= ROLE_ORDER.officer && roleRank(actorRole) > roleRank(targetRole);
  }
  function canTransferLeader(actorRole) {
    return actorRole === 'leader';
  }

  // ===================== NAME / TEXT VALIDATION =====================
  const NAME_ALLOWED_RE = /^[0-9A-Za-zㄱ-ㆎ가-힣 _\-]+$/;
  function normalizeNameKey(name) {
    return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }
  function validateClanName(raw) {
    const name = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
    if (name.length < MIN_NAME_LEN) return { ok: false, name, error: `클랜 이름은 ${MIN_NAME_LEN}자 이상이어야 해요.` };
    if (name.length > MAX_NAME_LEN) return { ok: false, name, error: `클랜 이름은 최대 ${MAX_NAME_LEN}자까지 가능해요.` };
    if (!NAME_ALLOWED_RE.test(name)) return { ok: false, name, error: '한글, 영문, 숫자, 공백, _ - 만 사용할 수 있어요.' };
    return { ok: true, name };
  }
  function sanitizeDesc(raw) {
    return String(raw == null ? '' : raw).replace(/[<>]/g, '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_DESC_LEN);
  }

  // ===================== EMBLEMS (16 inline SVG) =====================
  // unlock: base (6) / level (7) / war (3)
  const EMBLEMS = Object.freeze([
    { id: 'em_sun', name: '한여름 태양', unlock: 'base', c1: '#ffe54a', c2: '#f59000', rim: '#9c3c00', icon: 'sun' },
    { id: 'em_cloud', name: '뭉게구름', unlock: 'base', c1: '#57ddfd', c2: '#006df3', rim: '#0018b0', icon: 'cloud' },
    { id: 'em_rain', name: '장맛비', unlock: 'base', c1: '#54f5df', c2: '#08a89a', rim: '#02524f', icon: 'drop' },
    { id: 'em_snow', name: '함박눈', unlock: 'base', c1: '#eaf4ff', c2: '#8fb4e8', rim: '#3d5f99', icon: 'snow' },
    { id: 'em_bolt', name: '천둥번개', unlock: 'base', c1: '#dc82ff', c2: '#8824e6', rim: '#3d0685', icon: 'bolt' },
    { id: 'em_leaf', name: '봄바람 새싹', unlock: 'base', c1: '#5ef78d', c2: '#0cb844', rim: '#025e21', icon: 'leaf' },
    { id: 'em_umbrella', name: '우산 기사단', unlock: 'level', level: 3, c1: '#ff7086', c2: '#db1432', rim: '#750415', icon: 'umbrella' },
    { id: 'em_wind', name: '돌풍', unlock: 'level', level: 6, c1: '#b2fff5', c2: '#1ed1bc', rim: '#02524f', icon: 'wind' },
    { id: 'em_moon', name: '열대야 달빛', unlock: 'level', level: 9, c1: '#4c7be0', c2: '#10286b', rim: '#09184a', icon: 'moon' },
    { id: 'em_flame', name: '폭염 불꽃', unlock: 'level', level: 12, c1: '#ff9d42', c2: '#e02812', rim: '#780904', icon: 'flame' },
    { id: 'em_wave', name: '태풍 파도', unlock: 'level', level: 15, c1: '#57ddfd', c2: '#003eeb', rim: '#000c6e', icon: 'wave' },
    { id: 'em_rainbow', name: '쌍무지개', unlock: 'level', level: 20, c1: '#ffffff', c2: '#cce2fc', rim: '#6c94c7', icon: 'rainbow' },
    { id: 'em_mountain', name: '설악 봉우리', unlock: 'level', level: 25, c1: '#a8ffc4', c2: '#048f31', rim: '#023d18', icon: 'mountain' },
    { id: 'em_typhoon', name: '대항전 태풍의 눈', unlock: 'war', rank: 1, c1: '#ffe54a', c2: '#de6900', rim: '#541c00', icon: 'typhoon' },
    { id: 'em_star', name: '대항전 은하수', unlock: 'war', rank: 2, c1: '#f0c4ff', c2: '#630ec4', rim: '#28045e', icon: 'star' },
    { id: 'em_shield', name: '대항전 철벽 방패', unlock: 'war', rank: 3, c1: '#ffc2cc', c2: '#b50721', rim: '#4f0410', icon: 'shield' }
  ]);
  const BASE_EMBLEM_IDS = EMBLEMS.filter((e) => e.unlock === 'base').map((e) => e.id);
  const EMBLEM_MAP = EMBLEMS.reduce((m, e) => { m[e.id] = e; return m; }, {});

  // Emblem decorations (clan shop category "emblem_deco")
  const EMBLEM_DECOS = Object.freeze({
    none: { id: 'none', name: '없음' },
    ring_gold: { id: 'ring_gold', name: '황금 테두리', c1: '#fff79c', c2: '#f59000' },
    ring_sapphire: { id: 'ring_sapphire', name: '사파이어 테두리', c1: '#8ef8fc', c2: '#003eeb' },
    ring_rainbow: { id: 'ring_rainbow', name: '무지개 테두리', rainbow: true },
    ring_flame: { id: 'ring_flame', name: '불꽃 테두리', c1: '#ffde9e', c2: '#e02812' }
  });

  const INK = '#000116';
  const ICONS = {
    sun: '<circle cx="50" cy="50" r="15" fill="#fff79c" stroke="' + INK + '" stroke-width="3.4"/>' +
      '<g stroke="#fff79c" stroke-width="5" stroke-linecap="round"><path d="M50 21v7M50 72v7M21 50h7M72 50h7M29.5 29.5l5 5M65.5 65.5l5 5M29.5 70.5l5-5M65.5 34.5l5-5"/></g>',
    cloud: '<path d="M33 66h36a12 12 0 0 0 1.8-23.9A16 16 0 0 0 40 38a13 13 0 0 0-7 28z" fill="#ffffff" stroke="' + INK + '" stroke-width="3.6" stroke-linejoin="round"/>',
    drop: '<path d="M50 24C42 37 34 47 34 57a16 16 0 0 0 32 0c0-10-8-20-16-33z" fill="#b2fff5" stroke="' + INK + '" stroke-width="3.6" stroke-linejoin="round"/>' +
      '<path d="M43 56a7 7 0 0 0 5 8" fill="none" stroke="#ffffff" stroke-width="3.4" stroke-linecap="round"/>',
    snow: '<g stroke="#ffffff" stroke-width="5.4" stroke-linecap="round"><path d="M50 25v50M28.4 37.5l43.2 25M28.4 62.5l43.2-25"/></g>' +
      '<g stroke="#3d5f99" stroke-width="2.4" stroke-linecap="round"><path d="M50 25v50M28.4 37.5l43.2 25M28.4 62.5l43.2-25"/></g>' +
      '<circle cx="50" cy="50" r="6" fill="#ffffff" stroke="' + INK + '" stroke-width="3"/>',
    bolt: '<path d="M55 22L33 54h14l-5 24 23-34H51z" fill="#ffe54a" stroke="' + INK + '" stroke-width="3.6" stroke-linejoin="round"/>',
    leaf: '<path d="M30 68c0-24 16-38 42-40-2 26-16 42-40 42" fill="#a8ffc4" stroke="' + INK + '" stroke-width="3.6" stroke-linejoin="round"/>' +
      '<path d="M32 68c10-12 20-22 32-30" fill="none" stroke="' + INK + '" stroke-width="3" stroke-linecap="round"/>',
    umbrella: '<path d="M24 50a26 22 0 0 1 52 0c-4-3-8-3-13 0-4-3-9-3-13 0-4-3-9-3-13 0-5-3-9-3-13 0z" fill="#ffffff" stroke="' + INK + '" stroke-width="3.4" stroke-linejoin="round"/>' +
      '<path d="M50 50v18a6 6 0 0 1-12 0" fill="none" stroke="' + INK + '" stroke-width="3.6" stroke-linecap="round"/>',
    wind: '<g fill="none" stroke="#ffffff" stroke-width="5.4" stroke-linecap="round"><path d="M24 40h34a8 8 0 1 0-8-8"/><path d="M24 52h44a8 8 0 1 1-8 8"/><path d="M24 64h22"/></g>' +
      '<g fill="none" stroke="' + INK + '" stroke-width="2" stroke-linecap="round" opacity="0.55"><path d="M24 40h34a8 8 0 1 0-8-8"/><path d="M24 52h44a8 8 0 1 1-8 8"/></g>',
    moon: '<path d="M60 26a24 24 0 1 0 14 40A20 20 0 0 1 60 26z" fill="#fff79c" stroke="' + INK + '" stroke-width="3.6" stroke-linejoin="round"/>' +
      '<circle cx="68" cy="34" r="3" fill="#ffffff"/>',
    flame: '<path d="M50 22c4 12 18 18 18 34a18 18 0 0 1-36 0c0-9 5-14 9-18 0 6 3 9 6 10-1-10 0-18 3-26z" fill="#ffde9e" stroke="' + INK + '" stroke-width="3.6" stroke-linejoin="round"/>' +
      '<path d="M50 50c3 5 8 7 8 13a8 8 0 0 1-16 0c0-5 5-8 8-13z" fill="#ff7a3b"/>',
    wave: '<path d="M22 62c8-16 22-30 40-30 8 0 14 4 14 10-6-4-14-2-16 4 6-2 12 2 12 8-8-4-16 0-20 8H22z" fill="#ffffff" stroke="' + INK + '" stroke-width="3.4" stroke-linejoin="round"/>' +
      '<path d="M22 70c6 4 12 4 18 0s12-4 18 0 12 4 18 0" fill="none" stroke="#ffffff" stroke-width="4.2" stroke-linecap="round"/>',
    rainbow: '<path d="M22 64a28 28 0 0 1 56 0" fill="none" stroke="#ff5972" stroke-width="6"/>' +
      '<path d="M29 64a21 21 0 0 1 42 0" fill="none" stroke="#ffc114" stroke-width="6"/>' +
      '<path d="M36 64a14 14 0 0 1 28 0" fill="none" stroke="#26db63" stroke-width="6"/>' +
      '<path d="M43 64a7 7 0 0 1 14 0" fill="none" stroke="#32b3fa" stroke-width="6"/>' +
      '<path d="M18 64h64" stroke="' + INK + '" stroke-width="3" stroke-linecap="round"/>',
    mountain: '<path d="M20 70l20-32 10 14 8-12 22 30z" fill="#ffffff" stroke="' + INK + '" stroke-width="3.6" stroke-linejoin="round"/>' +
      '<path d="M34 48l6-10 6 8-6 2z" fill="#a8ffc4"/>',
    typhoon: '<path d="M50 50m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0" fill="#ffffff" stroke="' + INK + '" stroke-width="3"/>' +
      '<path d="M50 24c-16 0-26 12-24 24 4-8 12-12 20-10M76 50c0-16-12-26-24-24 8 4 12 12 10 20M50 76c16 0 26-12 24-24-4 8-12 12-20 10M24 50c0 16 12 26 24 24-8-4-12-12-10-20" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round"/>',
    star: '<path d="M50 22l8.2 17.6 19.3 2.3-14.2 13.2 3.8 19-17.1-9.6-17.1 9.6 3.8-19-14.2-13.2 19.3-2.3z" fill="#fff79c" stroke="' + INK + '" stroke-width="3.4" stroke-linejoin="round"/>',
    shield: '<path d="M50 22l24 8v18c0 16-10 26-24 32-14-6-24-16-24-32V30z" fill="#ffffff" stroke="' + INK + '" stroke-width="3.6" stroke-linejoin="round"/>' +
      '<path d="M50 32v38M36 46h28" stroke="#db1432" stroke-width="5" stroke-linecap="round"/>'
  };

  let emblemUid = 0;
  function renderEmblemSvg(emblemId, decoId, size) {
    const em = EMBLEM_MAP[emblemId] || EMBLEM_MAP[BASE_EMBLEM_IDS[0]];
    const deco = EMBLEM_DECOS[decoId] || EMBLEM_DECOS.none;
    const px = Math.max(16, Math.min(256, Number(size) || 56));
    emblemUid += 1;
    const gid = `clem${emblemUid}`;
    let decoMarkup = '';
    let defs = `<linearGradient id="${gid}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${em.c1}"/><stop offset="1" stop-color="${em.c2}"/></linearGradient>`;
    if (deco.id !== 'none') {
      if (deco.rainbow) {
        defs += `<linearGradient id="${gid}d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5972"/><stop offset="0.3" stop-color="#ffc114"/><stop offset="0.6" stop-color="#26db63"/><stop offset="1" stop-color="#32b3fa"/></linearGradient>`;
      } else {
        defs += `<linearGradient id="${gid}d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${deco.c1}"/><stop offset="1" stop-color="${deco.c2}"/></linearGradient>`;
      }
      decoMarkup = `<circle cx="50" cy="50" r="46" fill="none" stroke="${INK}" stroke-width="9"/><circle cx="50" cy="50" r="46" fill="none" stroke="url(#${gid}d)" stroke-width="5.4"/>`;
    }
    const r = deco.id !== 'none' ? 39 : 44;
    return `<svg class="clan-emblem-svg" viewBox="0 0 100 100" width="${px}" height="${px}" aria-hidden="true" focusable="false">` +
      `<defs>${defs}</defs>` +
      decoMarkup +
      `<circle cx="50" cy="50" r="${r}" fill="url(#${gid}b)" stroke="${INK}" stroke-width="4"/>` +
      `<circle cx="50" cy="50" r="${r - 5}" fill="none" stroke="${em.rim}" stroke-width="2.6" opacity="0.75"/>` +
      `<ellipse cx="38" cy="30" rx="${(r * 0.32).toFixed(1)}" ry="${(r * 0.16).toFixed(1)}" fill="#ffffff" opacity="0.42" transform="rotate(-24 38 30)"/>` +
      `<g transform="translate(50 50) scale(${(r / 44).toFixed(3)}) translate(-50 -50)">${ICONS[em.icon] || ''}</g>` +
      '</svg>';
  }

  // ===================== LEVEL CURVE (1-30) =====================
  // XP required to advance from level L -> L+1
  const LEVEL_TABLE = Object.freeze((function () {
    const rows = [];
    let total = 0;
    for (let lv = 1; lv <= MAX_LEVEL; lv++) {
      const need = lv >= MAX_LEVEL ? 0 : Math.round((400 + lv * lv * 55 + lv * 160) / 10) * 10;
      rows.push({ level: lv, totalXp: total, needXp: need });
      total += need;
    }
    return rows;
  })());
  const MAX_TOTAL_XP = LEVEL_TABLE[MAX_LEVEL - 1].totalXp;

  function getLevelInfo(totalXp) {
    const xp = Math.max(0, Math.floor(Number(totalXp) || 0));
    let row = LEVEL_TABLE[0];
    for (let i = LEVEL_TABLE.length - 1; i >= 0; i--) {
      if (xp >= LEVEL_TABLE[i].totalXp) { row = LEVEL_TABLE[i]; break; }
    }
    const isMax = row.level >= MAX_LEVEL;
    const cur = isMax ? 0 : xp - row.totalXp;
    const need = row.needXp;
    return {
      level: row.level,
      totalXp: xp,
      curXp: cur,
      needXp: need,
      pct: isMax ? 100 : Math.max(0, Math.min(100, (cur / Math.max(1, need)) * 100)),
      isMax
    };
  }

  // Level unlock rewards (emblems / profile borders / backgrounds / titles / perks)
  const LEVEL_REWARDS = Object.freeze({
    2: { type: 'title', id: 'ct_rookie', name: '칭호: 새내기 클랜원' },
    3: { type: 'emblem', id: 'em_umbrella', name: '엠블럼: 우산 기사단' },
    4: { type: 'border', id: 'cb_sky', name: '프로필 테두리: 하늘빛' },
    5: { type: 'perk', id: 'perk_shop_1', name: '클랜 상점 1단계 개방' },
    6: { type: 'emblem', id: 'em_wind', name: '엠블럼: 돌풍' },
    7: { type: 'bg', id: 'cbg_spring', name: '클랜 배경: 벚꽃길' },
    8: { type: 'title', id: 'ct_storm', name: '칭호: 폭풍의 동료' },
    9: { type: 'emblem', id: 'em_moon', name: '엠블럼: 열대야 달빛' },
    10: { type: 'perk', id: 'perk_donate_1', name: '기부 경험치 +5%' },
    11: { type: 'border', id: 'cb_emerald', name: '프로필 테두리: 에메랄드' },
    12: { type: 'emblem', id: 'em_flame', name: '엠블럼: 폭염 불꽃' },
    13: { type: 'bg', id: 'cbg_summer', name: '클랜 배경: 한여름 바다' },
    14: { type: 'title', id: 'ct_veteran', name: '칭호: 노련한 생존자' },
    15: { type: 'emblem', id: 'em_wave', name: '엠블럼: 태풍 파도' },
    16: { type: 'perk', id: 'perk_shop_2', name: '클랜 상점 2단계 개방' },
    17: { type: 'border', id: 'cb_orchid', name: '프로필 테두리: 오키드' },
    18: { type: 'bg', id: 'cbg_autumn', name: '클랜 배경: 단풍 계곡' },
    19: { type: 'title', id: 'ct_guardian', name: '칭호: 날씨 수호자' },
    20: { type: 'emblem', id: 'em_rainbow', name: '엠블럼: 쌍무지개' },
    21: { type: 'perk', id: 'perk_donate_2', name: '기부 경험치 +10%' },
    22: { type: 'border', id: 'cb_crimson', name: '프로필 테두리: 크림슨' },
    23: { type: 'bg', id: 'cbg_winter', name: '클랜 배경: 설원 오두막' },
    24: { type: 'title', id: 'ct_legend', name: '칭호: 전설의 클랜' },
    25: { type: 'emblem', id: 'em_mountain', name: '엠블럼: 설악 봉우리' },
    26: { type: 'perk', id: 'perk_shop_3', name: '클랜 상점 3단계 개방' },
    27: { type: 'border', id: 'cb_gold', name: '프로필 테두리: 황금' },
    28: { type: 'bg', id: 'cbg_aurora', name: '클랜 배경: 오로라' },
    29: { type: 'title', id: 'ct_sky_ruler', name: '칭호: 하늘의 지배자' },
    30: { type: 'border', id: 'cb_rainbow', name: '프로필 테두리: 무지개 (최고 레벨)' }
  });

  function getUnlockedEmblemIds(level, warEmblems) {
    const lv = Math.max(1, Math.floor(Number(level) || 1));
    const out = EMBLEMS.filter((e) => e.unlock === 'base' || (e.unlock === 'level' && lv >= e.level)).map((e) => e.id);
    const wars = warEmblems && typeof warEmblems === 'object' ? warEmblems : {};
    EMBLEMS.forEach((e) => { if (e.unlock === 'war' && wars[e.id]) out.push(e.id); });
    return out;
  }

  // ===================== WEEKLY MISSIONS (Phase 2) =====================
  // Shared clan goals for the KST Monday 00:00 ISO week (YYYY-Www).
  // MUST stay identical to CLAN_WEEKLY_MISSIONS in functions/index.js.
  const WEEKLY_MISSIONS = Object.freeze([
    { id: 'cwm_dist', name: '전국 일주', desc: '클랜 전체 이동 거리 500,000m', metric: 'dist', target: 500000, unit: 'm', icon: 'dist', clanXp: 1600, points: 100 },
    { id: 'cwm_coins', name: '골드 러시', desc: '클랜 전체 코인 100,000개 획득', metric: 'coins', target: 100000, unit: '개', icon: 'coins', clanXp: 1400, points: 80 },
    { id: 'cwm_jumps', name: '점프 축제', desc: '클랜 전체 점프 10,000회', metric: 'jumps', target: 10000, unit: '회', icon: 'jumps', clanXp: 1200, points: 60 },
    { id: 'cwm_weather', name: '재난 극복', desc: '클랜 전체 기상 재난 500회 생존', metric: 'weatherSurvived', target: 500, unit: '회', icon: 'weather', clanXp: 1800, points: 110 },
    { id: 'cwm_comp', name: '경쟁전 원정', desc: '클랜 전체 경쟁전 200회 플레이', metric: 'compPlays', target: 200, unit: '회', icon: 'comp', clanXp: 2000, points: 120 }
  ]);
  const WEEKLY_MISSION_MAP = WEEKLY_MISSIONS.reduce((m, x) => { m[x.id] = x; return m; }, {});
  const CLAN_METRICS = Object.freeze(['dist', 'coins', 'jumps', 'weatherSurvived', 'compPlays']);

  // ----- Run report anti-cheat limits (MUST match functions/index.js CLAN_RUN_CFG) -----
  const RUN_REPORT_CAPS = Object.freeze({ dist: 60000, coins: 4000, jumps: 1500, weatherSurvived: 40, compPlay: 1 });
  const RUN_REPORT_MIN_GAP_MS = 15 * 1000;
  // Per-second plausibility ceilings vs. time since the previous report (+ grace seconds)
  const RUN_RATE_PER_SEC = Object.freeze({ dist: 44, coins: 12, jumps: 4, weatherSurvived: 0.25 });
  const RUN_RATE_GRACE_SEC = 10;
  const RUN_RATE_MAX_WINDOW_SEC = 3600;
  const RUN_BASE_XP = Object.freeze({ base: 10, distPerXp: 250, max: 60 });
  const ACTIVITY_WEIGHTS = Object.freeze({ distDiv: 10, coinsDiv: 5, jumps: 1, weatherSurvived: 30, compPlay: 80 });
  const RUN_ID_RE = /^r[0-9a-z]{10,40}$/;
  const WEEK_KEY_RE = /^\d{4}-W\d{2}$/;

  function clampInt(v, max) {
    return Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  }

  // Clamp one run report: hard per-run caps + per-second ceiling vs elapsed seconds
  function sanitizeRunReport(raw, elapsedSec) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const win = Math.max(0, Math.min(RUN_RATE_MAX_WINDOW_SEC, Number(elapsedSec) || RUN_RATE_MAX_WINDOW_SEC)) + RUN_RATE_GRACE_SEC;
    return {
      dist: clampInt(src.dist, Math.min(RUN_REPORT_CAPS.dist, Math.floor(win * RUN_RATE_PER_SEC.dist))),
      coins: clampInt(src.coins, Math.min(RUN_REPORT_CAPS.coins, Math.floor(win * RUN_RATE_PER_SEC.coins))),
      jumps: clampInt(src.jumps, Math.min(RUN_REPORT_CAPS.jumps, Math.floor(win * RUN_RATE_PER_SEC.jumps))),
      weatherSurvived: clampInt(src.weatherSurvived, Math.min(RUN_REPORT_CAPS.weatherSurvived, Math.floor(win * RUN_RATE_PER_SEC.weatherSurvived) + 2)),
      compPlay: clampInt(src.compPlay, RUN_REPORT_CAPS.compPlay)
    };
  }

  function computeRunBaseXp(dist) {
    return Math.min(RUN_BASE_XP.max, RUN_BASE_XP.base + Math.floor(clampInt(dist, 1e9) / RUN_BASE_XP.distPerXp));
  }

  function computeActivityScore(m) {
    const s = m || {};
    return Math.floor(
      clampInt(s.dist, 1e9) / ACTIVITY_WEIGHTS.distDiv +
      clampInt(s.coins, 1e9) / ACTIVITY_WEIGHTS.coinsDiv +
      clampInt(s.jumps, 1e9) * ACTIVITY_WEIGHTS.jumps +
      clampInt(s.weatherSurvived, 1e9) * ACTIVITY_WEIGHTS.weatherSurvived +
      clampInt(s.compPlay, 1e9) * ACTIVITY_WEIGHTS.compPlay
    );
  }

  // Lifetime member contribution granted per run (same scale as donation contribution)
  function computeRunContribution(activity) {
    return Math.max(1, Math.floor(clampInt(activity, 1e9) / 10));
  }

  // ----- KST ISO week helpers (identical to functions/index.js getKstWeekKey) -----
  const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
  function getKstWeekKey(nowMs) {
    const kstNow = new Date((Number(nowMs) || Date.now()) + KST_OFFSET_MS);
    const tmp = new Date(Date.UTC(kstNow.getUTCFullYear(), kstNow.getUTCMonth(), kstNow.getUTCDate()));
    const dayNum = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7);
    return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }
  function getKstWeekStartMs(nowMs) {
    const k = new Date((Number(nowMs) || Date.now()) + KST_OFFSET_MS);
    const day = k.getUTCDay() || 7;
    return Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - (day - 1)) - KST_OFFSET_MS;
  }
  function getKstNextResetMs(nowMs) {
    return getKstWeekStartMs(nowMs) + 7 * 86400000;
  }
  function formatRemain(ms) {
    const total = Math.max(0, Math.floor((Number(ms) || 0) / 60000));
    const d = Math.floor(total / 1440);
    const h = Math.floor((total % 1440) / 60);
    const m = total % 60;
    if (d > 0) return `${d}일 ${h}시간 ${m}분`;
    if (h > 0) return `${h}시간 ${m}분`;
    return `${m}분`;
  }
  function weekLabel(weekKey) {
    const m = /^(\d{4})-W(\d{2})$/.exec(String(weekKey || ''));
    return m ? `${m[1]}년 ${Number(m[2])}주차` : String(weekKey || '');
  }

  function createRunId() {
    let rnd = '';
    try {
      const arr = new Uint8Array(6);
      (window.crypto || window.msCrypto).getRandomValues(arr);
      rnd = Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      rnd = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
    }
    return `r${Date.now().toString(36)}${rnd}`;
  }

  // ----- Weekly bucket on a clan record (same shape as the server) -----
  // clan.weekly[weekKey] = { progress:{metric}, memberContrib:{uid:{metric, activity}},
  //   completed:{missionId:{at, xpGranted}}, activityScore }
  function ensureWeekly(clan, weekKey) {
    if (!clan.weekly || typeof clan.weekly !== 'object') clan.weekly = {};
    // Keep only the current week + the single most recent older bucket
    const older = Object.keys(clan.weekly).filter((k) => k !== weekKey);
    older.forEach((k) => { if (!WEEK_KEY_RE.test(k) || k > weekKey) delete clan.weekly[k]; });
    const olderValid = Object.keys(clan.weekly).filter((k) => k !== weekKey).sort();
    while (olderValid.length > 1) delete clan.weekly[olderValid.shift()];
    const w = clan.weekly[weekKey] && typeof clan.weekly[weekKey] === 'object' ? clan.weekly[weekKey] : {};
    w.progress = w.progress && typeof w.progress === 'object' ? w.progress : {};
    w.memberContrib = w.memberContrib && typeof w.memberContrib === 'object' ? w.memberContrib : {};
    w.completed = w.completed && typeof w.completed === 'object' ? w.completed : {};
    w.activityScore = clampInt(w.activityScore, 1e12);
    clan.weekly[weekKey] = w;
    return w;
  }

  // Apply one contribution (run or AI tick) to the clan: progress, member contribution,
  // activity score, base XP, and exactly-once mission completion XP. Mutates clan.
  function applyWeeklyContribution(clan, weekKey, uid, metrics, baseXp, nowMs) {
    const w = ensureWeekly(clan, weekKey);
    const levelBefore = getLevelInfo(clan.xp).level;
    const delta = {
      dist: clampInt(metrics.dist, 1e9),
      coins: clampInt(metrics.coins, 1e9),
      jumps: clampInt(metrics.jumps, 1e9),
      weatherSurvived: clampInt(metrics.weatherSurvived, 1e9),
      compPlays: clampInt(metrics.compPlay, 1e9)
    };
    const activity = computeActivityScore({ ...delta, compPlay: delta.compPlays });
    const mc = w.memberContrib[uid] && typeof w.memberContrib[uid] === 'object' ? w.memberContrib[uid] : {};
    CLAN_METRICS.forEach((k) => {
      w.progress[k] = clampInt(w.progress[k], 1e12) + delta[k];
      mc[k] = clampInt(mc[k], 1e12) + delta[k];
    });
    mc.activity = clampInt(mc.activity, 1e12) + activity;
    mc.runs = clampInt(mc.runs, 1e9) + (metrics.isRun ? 1 : 0);
    w.memberContrib[uid] = mc;
    w.activityScore = clampInt(w.activityScore, 1e12) + activity;

    const contribution = computeRunContribution(activity);
    const member = clan.members && clan.members[uid];
    if (member) {
      member.contribution = clampInt(member.contribution, 1e12) + contribution;
      if (member.weeklyKey !== weekKey) { member.weeklyKey = weekKey; member.weeklyContribution = 0; }
      member.weeklyContribution = clampInt(member.weeklyContribution, 1e12) + contribution;
    }

    let xpGain = clampInt(baseXp, 1e9);
    const completedNow = [];
    WEEKLY_MISSIONS.forEach((m) => {
      if (w.completed[m.id]) return;
      if (clampInt(w.progress[m.metric], 1e12) >= m.target) {
        w.completed[m.id] = { at: nowMs, xpGranted: true };
        xpGain += m.clanXp;
        completedNow.push(m.id);
      }
    });
    const xpBefore = clampInt(clan.xp, MAX_TOTAL_XP);
    clan.xp = Math.min(MAX_TOTAL_XP, xpBefore + xpGain);
    const levelAfter = getLevelInfo(clan.xp).level;
    return { completedNow, xpGained: clan.xp - xpBefore, levelBefore, levelAfter, activity, contribution };
  }

  // Client-facing weekly payload (built identically by server and local backend)
  function buildMissionsView(clan, weekKey, uid, claimedMap, nowMs, walletPoints) {
    const wk = (clan.weekly && clan.weekly[weekKey]) || {};
    const progress = wk.progress || {};
    const completed = wk.completed || {};
    const mine = (wk.memberContrib && wk.memberContrib[uid]) || {};
    const claims = claimedMap || {};
    const lv = getLevelInfo(clan.xp);
    const resetAt = getKstNextResetMs(nowMs);
    return {
      weekKey,
      weekLabel: weekLabel(weekKey),
      resetAt,
      msLeft: Math.max(0, resetAt - nowMs),
      xp: lv.totalXp,
      level: lv.level,
      curXp: lv.curXp,
      needXp: lv.needXp,
      isMax: lv.isMax,
      activityScore: clampInt(wk.activityScore, 1e12),
      myActivity: clampInt(mine.activity, 1e12),
      myRuns: clampInt(mine.runs, 1e9),
      points: clampInt(walletPoints, 1e9),
      missions: WEEKLY_MISSIONS.map((m) => {
        const p = clampInt(progress[m.metric], 1e12);
        const done = Boolean(completed[m.id]);
        const claimed = Boolean(claims[`${weekKey}_${m.id}`]);
        return {
          id: m.id,
          name: m.name,
          desc: m.desc,
          metric: m.metric,
          icon: m.icon,
          unit: m.unit,
          target: m.target,
          clanXp: m.clanXp,
          points: m.points,
          progress: p,
          pct: Math.max(0, Math.min(100, (p / m.target) * 100)),
          completed: done,
          completedAt: done ? (Number(completed[m.id].at) || 0) : 0,
          myContrib: clampInt(mine[m.metric], 1e12),
          claimed,
          claimable: done && !claimed
        };
      })
    };
  }

  // ===================== CLAN SHOP (Phase 3) =====================
  // Catalog MUST stay identical to CLAN_SHOP_ITEMS / CLAN_LEVEL_ITEMS in functions/index.js.
  // Equip slots: skin, profile_border, name_color, char_effect, title, emblem_deco, clan_bg
  const SHOP_CATEGORIES = Object.freeze([
    { id: 'skin', name: '클랜 스킨' },
    { id: 'profile_border', name: '프로필 테두리' },
    { id: 'name_color', name: '닉네임 색상' },
    { id: 'char_effect', name: '캐릭터 이펙트' },
    { id: 'title', name: '전용 칭호' },
    { id: 'emblem_deco', name: '엠블럼 장식' }
  ]);
  const EQUIP_CATEGORIES = Object.freeze(['skin', 'profile_border', 'name_color', 'char_effect', 'title', 'emblem_deco', 'clan_bg']);
  const SHOP_ITEMS = Object.freeze([
    { id: 'cs_skin_storm_knight', cat: 'skin', name: '폭풍 기사단 우비 소년', cost: 480, minClanLevel: 3, skinId: 'cs_skin_storm_knight', charId: 'umbrella_master' },
    { id: 'cs_skin_aurora_guard', cat: 'skin', name: '오로라 수호자', cost: 900, minClanLevel: 12, skinId: 'cs_skin_aurora_guard', charId: 'iced_americano' },
    { id: 'cs_border_sky', cat: 'profile_border', name: '하늘빛 젤리 테두리', cost: 180, minClanLevel: 1 },
    { id: 'cs_border_gold', cat: 'profile_border', name: '황금 젤리 테두리', cost: 380, minClanLevel: 10 },
    { id: 'cs_border_aurora', cat: 'profile_border', name: '오로라 젤리 테두리', cost: 650, minClanLevel: 20 },
    { id: 'cs_color_cyan', cat: 'name_color', name: '클랜 시안', cost: 120, minClanLevel: 1, color: '#4ef2ff' },
    { id: 'cs_color_gold', cat: 'name_color', name: '클랜 황금', cost: 200, minClanLevel: 5, color: '#ffd84d' },
    { id: 'cs_color_crimson', cat: 'name_color', name: '클랜 크림슨', cost: 200, minClanLevel: 5, color: '#ff5a7a' },
    { id: 'cs_color_aurora', cat: 'name_color', name: '오로라 그라데이션', cost: 520, minClanLevel: 18, color: '#9d8cff', gradient: 'aurora' },
    { id: 'cs_fx_petal', cat: 'char_effect', name: '벚꽃 잔상', cost: 300, minClanLevel: 5 },
    { id: 'cs_fx_spark', cat: 'char_effect', name: '번개 스파크', cost: 520, minClanLevel: 14 },
    { id: 'cs_fx_aurora', cat: 'char_effect', name: '오로라 링', cost: 780, minClanLevel: 22 },
    { id: 'cs_title_rain', cat: 'title', name: '비를 부르는 자', cost: 120, minClanLevel: 1 },
    { id: 'cs_title_sun', cat: 'title', name: '태양의 후예', cost: 220, minClanLevel: 5 },
    { id: 'cs_title_storm', cat: 'title', name: '폭풍 군주', cost: 420, minClanLevel: 16 },
    { id: 'ring_gold', cat: 'emblem_deco', name: '황금 엠블럼 링', cost: 260, minClanLevel: 5 },
    { id: 'ring_sapphire', cat: 'emblem_deco', name: '사파이어 엠블럼 링', cost: 260, minClanLevel: 5 },
    { id: 'ring_flame', cat: 'emblem_deco', name: '불꽃 엠블럼 링', cost: 420, minClanLevel: 16 },
    { id: 'ring_rainbow', cat: 'emblem_deco', name: '무지개 엠블럼 링', cost: 700, minClanLevel: 26 }
  ]);
  // Free clan-level rewards that can be equipped once the clan reaches the level (derived from LEVEL_REWARDS)
  const LEVEL_ITEM_CAT = Object.freeze({ title: 'title', border: 'profile_border', bg: 'clan_bg' });
  const LEVEL_ITEMS = Object.freeze(Object.keys(LEVEL_REWARDS).map((lv) => {
    const rw = LEVEL_REWARDS[lv];
    const cat = LEVEL_ITEM_CAT[rw.type];
    if (!cat) return null;
    return { id: rw.id, cat, name: String(rw.name).replace(/^[^:]+:\s*/, ''), cost: 0, minClanLevel: Number(lv), source: 'level' };
  }).filter(Boolean));
  // Clan war exclusive titles (Phase 4): never sold, unlocked permanently by claimWarReward.
  // MUST stay identical to CLAN_WAR_ITEMS in functions/index.js.
  const WAR_ITEMS = Object.freeze([
    { id: 'ct_war_1', cat: 'title', name: '대항전 챔피언', cost: 0, minClanLevel: 1, source: 'war', warRank: '1위' },
    { id: 'ct_war_2', cat: 'title', name: '대항전 준우승', cost: 0, minClanLevel: 1, source: 'war', warRank: '2위' },
    { id: 'ct_war_3', cat: 'title', name: '대항전 3위', cost: 0, minClanLevel: 1, source: 'war', warRank: '3위' },
    { id: 'ct_war_top10', cat: 'title', name: '대항전 정예', cost: 0, minClanLevel: 1, source: 'war', warRank: '4~10위' }
  ]);
  const ALL_ITEMS = Object.freeze(SHOP_ITEMS.map((it) => ({ ...it, source: 'shop' })).concat(LEVEL_ITEMS, WAR_ITEMS));
  const ITEM_MAP = ALL_ITEMS.reduce((m, it) => { m[it.id] = it; return m; }, {});

  function getItem(id) {
    const key = String(id || '');
    return Object.prototype.hasOwnProperty.call(ITEM_MAP, key) ? ITEM_MAP[key] : null;
  }

  // Visual styles for profile borders / clan backgrounds / name colors / titles (client only)
  const BORDER_STYLES = Object.freeze({
    cs_border_sky: { c1: '#8ef8fc', c2: '#006df3', glow: '#57ddfd' },
    cs_border_gold: { c1: '#fff79c', c2: '#de6900', glow: '#ffc114' },
    cs_border_aurora: { c1: '#5ef7c8', c2: '#8a5cff', glow: '#7af7ff', aurora: true },
    cb_sky: { c1: '#b2fff5', c2: '#32b3fa', glow: '#57ddfd' },
    cb_emerald: { c1: '#a8ffc4', c2: '#048f31', glow: '#26db63' },
    cb_orchid: { c1: '#f0c4ff', c2: '#630ec4', glow: '#b24ef7' },
    cb_crimson: { c1: '#ffc2cc', c2: '#b50721', glow: '#f53653' },
    cb_gold: { c1: '#fff79c', c2: '#f59000', glow: '#ffc114' },
    cb_rainbow: { c1: '#ff5972', c2: '#32b3fa', glow: '#ffffff', rainbow: true }
  });
  const CLAN_BG_STYLES = Object.freeze({
    cbg_spring: { a: '#ffb8d9', b: '#7a3d8f' },
    cbg_summer: { a: '#57ddfd', b: '#003eeb' },
    cbg_autumn: { a: '#ffb05a', b: '#9c2a0a' },
    cbg_winter: { a: '#eaf4ff', b: '#3d5f99' },
    cbg_aurora: { a: '#5ef7c8', b: '#2a1170' }
  });
  const TITLE_STYLES = Object.freeze({
    cs_title_rain: 'sky', cs_title_sun: 'gold', cs_title_storm: 'purple',
    ct_rookie: 'green', ct_storm: 'teal', ct_veteran: 'navy', ct_guardian: 'sky', ct_legend: 'gold', ct_sky_ruler: 'purple',
    ct_war_1: 'gold', ct_war_2: 'purple', ct_war_3: 'red', ct_war_top10: 'blaze'
  });

  function getTitleLabel(id) {
    const it = getItem(id);
    return it && it.cat === 'title' ? it.name : '';
  }
  function getNameColorItem(id) {
    const it = getItem(id);
    return it && it.cat === 'name_color' ? it : null;
  }

  // ===================== DONATION (Phase 3) =====================
  // MUST stay identical to CLAN_DONATION_TIERS in functions/index.js
  const DONATION_DAILY_CAP_GOLD = 10000;
  const DONATION_TIERS = Object.freeze([
    { id: 'don_s', name: '소액 기부', gold: 500, clanXp: 40, points: 15, contribution: 20 },
    { id: 'don_m', name: '든든 기부', gold: 2000, clanXp: 180, points: 65, contribution: 85 },
    { id: 'don_l', name: '통큰 기부', gold: 5000, clanXp: 480, points: 175, contribution: 220 }
  ]);
  const DONATION_TIER_MAP = DONATION_TIERS.reduce((m, x) => { m[x.id] = x; return m; }, {});
  const DONATION_LOG_MAX = 30;
  const DONATE_REQ_RE = /^d[0-9a-z]{10,40}$/;
  const DONATE_RECEIPT_TTL_MS = 8 * 86400000;

  // Level perks: Lv.10+ donation XP +5%, Lv.21+ donation XP +10% (not cumulative)
  function donationXpBonusPct(level) {
    const lv = Math.floor(Number(level) || 1);
    if (lv >= 21) return 10;
    if (lv >= 10) return 5;
    return 0;
  }
  function donationXpFor(tier, level) {
    return Math.floor((tier.clanXp * (100 + donationXpBonusPct(level))) / 100);
  }

  function getKstDateKey(nowMs) {
    const k = new Date((Number(nowMs) || Date.now()) + KST_OFFSET_MS);
    return `${k.getUTCFullYear()}-${String(k.getUTCMonth() + 1).padStart(2, '0')}-${String(k.getUTCDate()).padStart(2, '0')}`;
  }

  function createDonateRequestId() {
    return `d${createRunId().slice(1)}`;
  }

  // Apply one donation to the clan record (mutates). Same algorithm as functions/index.js clanApplyDonation.
  function applyDonation(clan, uid, nickname, tier, requestId, nowMs) {
    const member = clan.members && clan.members[uid];
    if (!member) return null;
    const levelBefore = getLevelInfo(clan.xp).level;
    const xpGain = donationXpFor(tier, levelBefore);
    const xpBefore = clampInt(clan.xp, MAX_TOTAL_XP);
    clan.xp = Math.min(MAX_TOTAL_XP, xpBefore + xpGain);
    const xpGained = clan.xp - xpBefore;
    clan.totalDonatedGold = clampInt(clan.totalDonatedGold, 1e12) + tier.gold;
    member.contribution = clampInt(member.contribution, 1e12) + tier.contribution;
    member.donatedGold = clampInt(member.donatedGold, 1e12) + tier.gold;
    const weekKey = getKstWeekKey(nowMs);
    if (member.weeklyKey !== weekKey) { member.weeklyKey = weekKey; member.weeklyContribution = 0; }
    member.weeklyContribution = clampInt(member.weeklyContribution, 1e12) + tier.contribution;
    const w = ensureWeekly(clan, weekKey);
    w.activityScore = clampInt(w.activityScore, 1e12) + tier.contribution;
    const mc = w.memberContrib[uid] && typeof w.memberContrib[uid] === 'object' ? w.memberContrib[uid] : {};
    mc.activity = clampInt(mc.activity, 1e12) + tier.contribution;
    mc.donatedGold = clampInt(mc.donatedGold, 1e12) + tier.gold;
    w.memberContrib[uid] = mc;
    const logs = clan.donations && typeof clan.donations === 'object' ? clan.donations : {};
    logs[requestId] = {
      id: requestId,
      uid,
      nickname: String(nickname || member.nickname || '날씨러너').slice(0, 12),
      gold: tier.gold,
      xpGained,
      pointsGained: tier.points,
      at: nowMs
    };
    const keys = Object.keys(logs).sort((a, b) => (Number(logs[b] && logs[b].at) || 0) - (Number(logs[a] && logs[a].at) || 0));
    keys.slice(DONATION_LOG_MAX).forEach((k) => { delete logs[k]; });
    clan.donations = logs;
    const levelAfter = getLevelInfo(clan.xp).level;
    return { xpGained, levelBefore, levelAfter, leveledUp: levelAfter > levelBefore };
  }

  function listDonations(clan) {
    const logs = clan && clan.donations && typeof clan.donations === 'object' ? clan.donations : {};
    return Object.keys(logs).map((k) => logs[k]).filter((x) => x && typeof x === 'object')
      .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0)).slice(0, DONATION_LOG_MAX)
      .map((x) => ({
        id: String(x.id || ''),
        uid: String(x.uid || ''),
        nickname: String(x.nickname || '날씨러너'),
        gold: clampInt(x.gold, 1e9),
        xpGained: clampInt(x.xpGained, 1e9),
        pointsGained: clampInt(x.pointsGained, 1e9),
        at: Number(x.at) || 0
      }));
  }

  // Donation board payload (built identically by server and local backend)
  function buildDonationView(clan, uid, dailyGold, nowMs) {
    const members = clan.members || {};
    const me = members[uid] || {};
    const lv = getLevelInfo(clan.xp).level;
    const today = clampInt(dailyGold, 1e9);
    const ranking = Object.keys(members).map((k) => ({
      uid: k,
      nickname: String(members[k].nickname || '날씨러너'),
      role: members[k].role || 'member',
      donatedGold: clampInt(members[k].donatedGold, 1e12),
      contribution: clampInt(members[k].contribution, 1e12)
    })).filter((m) => m.donatedGold > 0)
      .sort((a, b) => (b.donatedGold - a.donatedGold) || (b.contribution - a.contribution)).slice(0, 10);
    return {
      totalDonatedGold: clampInt(clan.totalDonatedGold, 1e12),
      myDonatedGold: clampInt(me.donatedGold, 1e12),
      myContribution: clampInt(me.contribution, 1e12),
      dailyDate: getKstDateKey(nowMs),
      dailyDonatedGold: today,
      dailyCap: DONATION_DAILY_CAP_GOLD,
      dailyRemaining: Math.max(0, DONATION_DAILY_CAP_GOLD - today),
      level: lv,
      xpBonusPct: donationXpBonusPct(lv),
      ranking,
      donations: listDonations(clan)
    };
  }

  // Shop payload (built identically by server and local backend)
  function buildShopView(clan, uid, wallet) {
    const wl = wallet && typeof wallet === 'object' ? wallet : {};
    const owned = wl.owned && typeof wl.owned === 'object' ? wl.owned : {};
    const equipped = wl.equipped && typeof wl.equipped === 'object' ? wl.equipped : {};
    const lv = getLevelInfo(clan && clan.xp).level;
    const me = clan && clan.members ? clan.members[uid] : null;
    const role = me ? me.role : '';
    const eq = {};
    EQUIP_CATEGORIES.forEach((c) => { eq[c] = typeof equipped[c] === 'string' ? equipped[c] : ''; });
    return {
      points: clampInt(wl.points, 1e9),
      level: lv,
      myRole: role,
      canSetClanDeco: role === 'leader' || role === 'co_leader',
      clanEmblemDeco: (clan && clan.emblemDeco) || 'none',
      unlockedDecos: Object.keys((clan && clan.unlockedDecos) || {}),
      ownedItems: Object.keys(owned).filter((k) => getItem(k)),
      equipped: eq,
      items: ALL_ITEMS.map((it) => ({
        id: it.id,
        cat: it.cat,
        name: it.name,
        cost: it.cost,
        minClanLevel: it.minClanLevel,
        source: it.source,
        owned: it.source === 'level' ? lv >= it.minClanLevel : Boolean(owned[it.id]),
        unlocked: lv >= it.minClanLevel,
        equipped: eq[it.cat] === it.id
      }))
    };
  }

  // Public cosmetics snapshot stored on the clan member record (member list display)
  function buildCosmetics(equipped) {
    const e = equipped && typeof equipped === 'object' ? equipped : {};
    return {
      title: getTitleLabel(e.title) ? String(e.title) : '',
      border: BORDER_STYLES[e.profile_border] ? String(e.profile_border) : '',
      nameColor: getNameColorItem(e.name_color) ? String(e.name_color) : '',
      fx: getItem(e.char_effect) && getItem(e.char_effect).cat === 'char_effect' ? String(e.char_effect) : '',
      deco: getItem(e.emblem_deco) && getItem(e.emblem_deco).cat === 'emblem_deco' ? String(e.emblem_deco) : ''
    };
  }

  // ===================== CLAN WAR (Phase 4) =====================
  // Weekly clan war = ranking of the KST-week clan activity score (/clan_wars/$weekKey/$clanId).
  // Rewards per rank tier. MUST stay identical to CLAN_WAR_REWARDS in functions/index.js.
  const WAR_REWARDS = Object.freeze([
    { id: 'war_1', rankFrom: 1, rankTo: 1, label: '1위', points: 600, gems: 300, emblem: 'em_typhoon', titleId: 'ct_war_1', titleName: '칭호: 대항전 챔피언' },
    { id: 'war_2', rankFrom: 2, rankTo: 2, label: '2위', points: 450, gems: 200, emblem: 'em_star', titleId: 'ct_war_2', titleName: '칭호: 대항전 준우승' },
    { id: 'war_3', rankFrom: 3, rankTo: 3, label: '3위', points: 350, gems: 150, emblem: 'em_shield', titleId: 'ct_war_3', titleName: '칭호: 대항전 3위' },
    { id: 'war_top10', rankFrom: 4, rankTo: 10, label: '4~10위', points: 220, gems: 80, emblem: '', titleId: 'ct_war_top10', titleName: '칭호: 대항전 정예' },
    { id: 'war_top50', rankFrom: 11, rankTo: 50, label: '11~50위', points: 120, gems: 30, emblem: '', titleId: '', titleName: '' },
    { id: 'war_join', rankFrom: 51, rankTo: 999999, label: '참가 보상', points: 50, gems: 0, emblem: '', titleId: '', titleName: '' }
  ]);
  const WAR_BOARD_LIMIT = 50;
  const WAR_HISTORY_VIEW = 6;
  const WAR_HISTORY_KEEP = 12;
  const WAR_CLAIM_WEEKS = 4; // a finished week can be claimed for up to 4 weeks
  const WAR_CONTRIB_LIMIT = 30;

  function getWarRewardForRank(rank) {
    const r = Math.floor(Number(rank) || 0);
    if (r < 1) return null;
    return WAR_REWARDS.find((w) => r >= w.rankFrom && r <= w.rankTo) || null;
  }

  function getPrevWeekKey(nowMs) {
    return getKstWeekKey(getKstWeekStartMs(Number(nowMs) || Date.now()) - 1);
  }

  // Finished week keys, newest first: [prevWeek, prevWeek-1, ...]
  function getPastWeekKeys(nowMs, count) {
    const out = [];
    let t = getKstWeekStartMs(Number(nowMs) || Date.now());
    for (let i = 0; i < Math.max(0, Math.floor(Number(count) || 0)); i++) {
      t -= 1;
      out.push(getKstWeekKey(t));
      t = getKstWeekStartMs(t);
    }
    return out;
  }

  // War board entry for /clan_wars/$weekKey/$clanId (same as functions/index.js clanBuildWarEntry).
  // Score never decreases; updatedAt = time the score last increased (tie-break, earlier wins).
  function buildWarEntry(prev, clan, weekKey, nowMs) {
    if (!clan || !clan.id) return null;
    const p = prev && typeof prev === 'object' ? prev : null;
    const wk = clan.weekly && clan.weekly[weekKey];
    const score = clampInt(wk && wk.activityScore, 1e12);
    const prevScore = p ? clampInt(p.activityScore, 1e12) : 0;
    if (!p && score <= 0) return null;
    const next = Math.max(score, prevScore);
    return {
      clanId: String(clan.id),
      name: String(clan.name || '').slice(0, MAX_NAME_LEN),
      emblemId: EMBLEM_MAP[clan.emblemId] ? clan.emblemId : BASE_EMBLEM_IDS[0],
      emblemDeco: EMBLEM_DECOS[clan.emblemDeco] ? clan.emblemDeco : 'none',
      level: getLevelInfo(clan.xp).level,
      memberCount: Object.keys(clan.members || {}).length,
      activityScore: next,
      updatedAt: next > prevScore ? nowMs : (Number(p && p.updatedAt) || nowMs)
    };
  }

  // Sorted war board: activityScore desc, updatedAt asc, clanId asc. Entries with 0 score excluded.
  function rankWarEntries(map) {
    const src = map && typeof map === 'object' ? map : {};
    return Object.keys(src).map((k) => src[k]).filter((e) => e && typeof e === 'object' && clampInt(e.activityScore, 1e12) > 0)
      .map((e) => ({
        clanId: String(e.clanId || ''),
        name: String(e.name || ''),
        emblemId: String(e.emblemId || BASE_EMBLEM_IDS[0]),
        emblemDeco: String(e.emblemDeco || 'none'),
        level: Math.max(1, Math.min(MAX_LEVEL, Math.floor(Number(e.level) || 1))),
        memberCount: clampInt(e.memberCount, MAX_MEMBERS),
        activityScore: clampInt(e.activityScore, 1e12),
        updatedAt: Number(e.updatedAt) || 0
      }))
      .sort((a, b) => (b.activityScore - a.activityScore) || (a.updatedAt - b.updatedAt) || (a.clanId < b.clanId ? -1 : (a.clanId > b.clanId ? 1 : 0)))
      .map((e, i) => ({ ...e, rank: i + 1 }));
  }

  function warRewardView(rw) {
    if (!rw) return null;
    return { id: rw.id, label: rw.label, points: rw.points, gems: rw.gems, emblem: rw.emblem || '', titleId: rw.titleId || '', titleName: rw.titleName || '' };
  }

  // Clan war payload (built identically by server getClanWar and the local backend)
  function buildWarView(clan, uid, curMap, prevMap, prevClaimed, nowMs) {
    const clanId = String((clan && clan.id) || '');
    const weekKey = getKstWeekKey(nowMs);
    const prevWeekKey = getPrevWeekKey(nowMs);
    const resetAt = getKstNextResetMs(nowMs);
    const cur = rankWarEntries(curMap);
    const prev = rankWarEntries(prevMap);
    const mineCur = cur.find((e) => e.clanId === clanId) || null;
    const minePrev = prev.find((e) => e.clanId === clanId) || null;
    const wk = (clan && clan.weekly && clan.weekly[weekKey]) || {};
    const mc = wk.memberContrib || {};
    const members = (clan && clan.members) || {};
    const contributors = Object.keys(members).map((k) => {
      const c = mc[k] || {};
      return {
        uid: k,
        nickname: String(members[k].nickname || '날씨러너'),
        role: members[k].role || 'member',
        activity: clampInt(c.activity, 1e12),
        runs: clampInt(c.runs, 1e9),
        donatedGold: clampInt(c.donatedGold, 1e12),
        npc: Boolean(members[k].npc)
      };
    }).sort((a, b) => (b.activity - a.activity) || (b.runs - a.runs) || (a.uid < b.uid ? -1 : (a.uid > b.uid ? 1 : 0)))
      .slice(0, WAR_CONTRIB_LIMIT)
      .map((m, i) => ({ ...m, rank: i + 1 }));
    const myMc = mc[uid] || {};
    const prevReward = minePrev ? warRewardView(getWarRewardForRank(minePrev.rank)) : null;
    const claimed = Boolean(prevClaimed);
    // Recent war history (stored on the clan when members claim) + the finished week if not stored yet
    const hist = clan && clan.warHistory && typeof clan.warHistory === 'object' ? { ...clan.warHistory } : {};
    if (minePrev && !hist[prevWeekKey]) hist[prevWeekKey] = { weekKey: prevWeekKey, rank: minePrev.rank, activityScore: minePrev.activityScore };
    const history = Object.keys(hist).filter((k) => WEEK_KEY_RE.test(k) && k < weekKey).sort().reverse().slice(0, WAR_HISTORY_VIEW).map((k) => {
      const h = hist[k] || {};
      const rank = Math.max(0, Math.floor(Number(h.rank) || 0));
      const rw = getWarRewardForRank(rank);
      return { weekKey: k, weekLabel: weekLabel(k), rank, activityScore: clampInt(h.activityScore, 1e12), tier: rw ? rw.label : '' };
    });
    return {
      weekKey,
      weekLabel: weekLabel(weekKey),
      resetAt,
      msLeft: Math.max(0, resetAt - nowMs),
      totalClans: cur.length,
      board: cur.slice(0, WAR_BOARD_LIMIT).map((e) => ({ ...e, isMine: e.clanId === clanId })),
      myRank: mineCur ? mineCur.rank : 0,
      myScore: Math.max(clampInt(wk.activityScore, 1e12), mineCur ? mineCur.activityScore : 0),
      myActivity: clampInt(myMc.activity, 1e12),
      myRuns: clampInt(myMc.runs, 1e9),
      contributors,
      prev: {
        weekKey: prevWeekKey,
        weekLabel: weekLabel(prevWeekKey),
        totalClans: prev.length,
        participated: Boolean(minePrev),
        rank: minePrev ? minePrev.rank : 0,
        activityScore: minePrev ? minePrev.activityScore : 0,
        reward: prevReward,
        claimed,
        claimable: Boolean(minePrev && clan && clan.members && clan.members[uid] && !claimed)
      },
      history
    };
  }

  // ===================== SAVE DEFAULTS =====================
  function createDefaultClanSave() {
    return {
      clanId: '',
      clanPoints: 0,
      ownedShopItems: [],
      equippedTitle: '',
      equippedProfileBorder: '',
      equippedCharEffect: '',
      equippedEmblemDeco: '',
      equippedNameColor: '',
      equippedClanBg: '',
      totalDonatedGold: 0,
      dailyDonatedGold: 0,
      dailyDonatedDate: '',
      claimedMissionKeys: {},
      claimedWarWeeks: {},
      processedRunIds: {}
    };
  }

  function formatAgo(ts, nowMs) {
    const t = Number(ts) || 0;
    if (!t) return '기록 없음';
    const diff = Math.max(0, (nowMs || Date.now()) - t);
    if (diff < ONLINE_WINDOW_MS) return '접속 중';
    const min = Math.floor(diff / 60000);
    if (min < 60) return `${min}분 전`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}시간 전`;
    const day = Math.floor(hr / 24);
    if (day < 30) return `${day}일 전`;
    return '오래 전';
  }

  function isOnline(ts, nowMs) {
    const t = Number(ts) || 0;
    return t > 0 && ((nowMs || Date.now()) - t) < ONLINE_WINDOW_MS;
  }

  return Object.freeze({
    MAX_MEMBERS,
    MAX_LEVEL,
    CREATE_COST_GOLD,
    MIN_NAME_LEN,
    MAX_NAME_LEN,
    MAX_DESC_LEN,
    MAX_CO_LEADERS,
    MAX_PENDING_REQUESTS,
    ONLINE_WINDOW_MS,
    HEARTBEAT_MS,
    JOIN_TYPES,
    JOIN_TYPE_LABELS,
    ROLES,
    ROLE_ORDER,
    ROLE_UP,
    ROLE_DOWN,
    roleRank,
    getRoleName,
    canApproveJoin,
    canManageSettings,
    canPromote,
    canDemote,
    canKick,
    canTransferLeader,
    normalizeNameKey,
    validateClanName,
    sanitizeDesc,
    EMBLEMS,
    EMBLEM_MAP,
    EMBLEM_DECOS,
    BASE_EMBLEM_IDS,
    renderEmblemSvg,
    getUnlockedEmblemIds,
    LEVEL_TABLE,
    MAX_TOTAL_XP,
    getLevelInfo,
    LEVEL_REWARDS,
    WEEKLY_MISSIONS,
    WEEKLY_MISSION_MAP,
    CLAN_METRICS,
    RUN_REPORT_CAPS,
    RUN_REPORT_MIN_GAP_MS,
    RUN_RATE_PER_SEC,
    RUN_BASE_XP,
    ACTIVITY_WEIGHTS,
    RUN_ID_RE,
    WEEK_KEY_RE,
    sanitizeRunReport,
    computeRunBaseXp,
    computeActivityScore,
    computeRunContribution,
    getKstWeekKey,
    getKstWeekStartMs,
    getKstNextResetMs,
    formatRemain,
    weekLabel,
    createRunId,
    ensureWeekly,
    applyWeeklyContribution,
    buildMissionsView,
    SHOP_CATEGORIES,
    EQUIP_CATEGORIES,
    SHOP_ITEMS,
    LEVEL_ITEMS,
    ALL_ITEMS,
    getItem,
    BORDER_STYLES,
    CLAN_BG_STYLES,
    TITLE_STYLES,
    getTitleLabel,
    getNameColorItem,
    buildShopView,
    buildCosmetics,
    DONATION_DAILY_CAP_GOLD,
    DONATION_TIERS,
    DONATION_TIER_MAP,
    DONATION_LOG_MAX,
    DONATE_REQ_RE,
    DONATE_RECEIPT_TTL_MS,
    donationXpBonusPct,
    donationXpFor,
    getKstDateKey,
    createDonateRequestId,
    applyDonation,
    listDonations,
    buildDonationView,
    WAR_REWARDS,
    WAR_ITEMS,
    WAR_BOARD_LIMIT,
    WAR_HISTORY_KEEP,
    WAR_CLAIM_WEEKS,
    getWarRewardForRank,
    getPrevWeekKey,
    getPastWeekKeys,
    buildWarEntry,
    rankWarEntries,
    warRewardView,
    buildWarView,
    createDefaultClanSave,
    formatAgo,
    isOnline
  });
})();
