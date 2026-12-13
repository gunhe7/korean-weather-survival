(function () {
  const DATA = window.RUN_DATA;
  const SFX = window.SFX;
  const Renderer = window.RunRenderer;
  const ONLINE = window.OnlineService;
  const LIVE_WEATHER = window.LiveWeather;

  // Hide OnlineService from global window after private capture so DevTools console cannot call cloud/board write APIs directly.
  try { delete window.OnlineService; } catch { try { window.OnlineService = undefined; } catch {} }

  const SAVE_KEY = 'kr_weather_runner_save_v1';
  const SAVE_BACKUP_KEY = 'kr_weather_runner_save_v1_backup';
  const ACTIVE_AUTH_KEY = 'kr_weather_active_auth_v2';
  const GUEST_SAVE_KEY = 'kr_weather_save_v2_guest';
  const RESET_EPOCH_KEY = 'kr_weather_reset_epoch';
  const CURRENT_RESET_EPOCH = '20261121_all_accounts_reset_v1';

  // One-time full wipe of all previously created local accounts, saves, and cached boards!
  let didEpochReset = false;
  try {
    if (localStorage.getItem(RESET_EPOCH_KEY) !== CURRENT_RESET_EPOCH) {
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('kr_weather_') || k.startsWith('firebase:'))) {
          toRemove.push(k);
        }
      }
      toRemove.forEach((k) => { try { localStorage.removeItem(k); } catch {} });
      localStorage.setItem(RESET_EPOCH_KEY, CURRENT_RESET_EPOCH);
      didEpochReset = true;
    }
  } catch {}

  function getAccountSaveKey(auth) {
    if (auth && (auth.provider === 'google' || auth.provider === 'apple') && auth.uid) {
      return `kr_weather_save_v2_acc_${auth.uid}`;
    }
    return GUEST_SAVE_KEY;
  }

  function loadActiveAuth() {
    try {
      const raw = localStorage.getItem(ACTIVE_AUTH_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    // Check legacy v1 save auth once (only restore if verified OAuth or previously logged in)
    try {
      const leg = localStorage.getItem(SAVE_KEY);
      if (leg) {
        const p = JSON.parse(leg);
        if (p && p.auth && p.auth.loggedIn && p.auth.provider === 'guest') {
          return { loggedIn: false, provider: 'guest', uid: p.auth.uid || '', nickname: '게스트', email: '' };
        }
      }
    } catch {}
    return { loggedIn: false, provider: 'guest', uid: '', nickname: '', email: '' };
  }

  function persistActiveAuth(authObj) {
    try {
      localStorage.setItem(ACTIVE_AUTH_KEY, JSON.stringify(authObj || { loggedIn: false, provider: 'guest', uid: '', nickname: '', email: '' }));
    } catch {}
  }

  let activeAuth = loadActiveAuth();

  function getTodayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getYesterdayKey() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getWeekKey() {
    if (ONLINE && ONLINE.getWeekInfo) return ONLINE.getWeekInfo().weekKey;
    const d = new Date();
    const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
    return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }

  function getKstDateKey() {
    if (ONLINE && ONLINE.getKstDayInfo) return ONLINE.getKstDayInfo().dateKey;
    return getTodayKey();
  }

  const ASSET_VER = '20261121hd156';
  const ICONS = window.UIIcons;

  function uiIcon(key, size = 'sm', extraClass = '') {
    return ICONS ? ICONS.html(key, size, extraClass) : '';
  }

  function uiText(text, size = 'sm', extraClass = '') {
    return ICONS ? ICONS.formatText(text, size, extraClass) : String(text == null ? '' : text);
  }

  function ticketIconHtml(cls = '') {
    return uiIcon('ticket', cls || 'sm', `ticket-ico${cls ? ` ${cls}` : ''}`);
  }

  function getSpawnRight() {
    return (Renderer && Renderer.getSpawnX) ? Renderer.getSpawnX() : Renderer.W;
  }

  // Detect iOS / iPadOS Home-Screen PWA (black-translucent status bar safe clearance)
  try {
    const isIosPwa = Boolean(window.navigator && window.navigator.standalone === true);
    if (isIosPwa) document.documentElement.classList.add('ios-standalone');
  } catch {}

  function haptic(ms = 10) {
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try { navigator.vibrate(ms); } catch {}
    }
  }

  function createDefaultCharLevels() {
    const lv = {};
    DATA.CHARACTERS.forEach((c) => { lv[c.id] = 1; });
    return lv;
  }

  // ===================== PERSISTENT PER-ACCOUNT SAVE DATA (LOCAL + FIREBASE CLOUD) =====================
  const tamperedLocalSlots = new Set();

  function hashSaveFnv(str, seed) {
    let h = seed >>> 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  function computeSaveIntegritySig(s) {
    if (!s || typeof s !== 'object') return '';
    const auth = s.auth && typeof s.auth === 'object' ? s.auth : {};
    const chars = Array.isArray(s.unlockedChars) ? s.unlockedChars.slice().sort().join(',') : '';
    const skins = Array.isArray(s.unlockedSkins) ? s.unlockedSkins.slice().sort().join(',') : '';
    const lvObj = s.charLevels && typeof s.charLevels === 'object' ? s.charLevels : {};
    const lv = Object.keys(lvObj).sort().map((k) => `${k}:${Math.floor(Number(lvObj[k]) || 1)}`).join(',');
    const cb = s.chestBag && typeof s.chestBag === 'object' ? s.chestBag : {};
    const bag = ['wood', 'silver', 'gold', 'diamond'].map((k) => Math.floor(Number(cb[k]) || 0)).join(',');
    const sp = s.seasonPass && typeof s.seasonPass === 'object' ? s.seasonPass : {};
    const canonical = [
      String(auth.uid || ''),
      String(auth.provider || 'guest'),
      Math.floor(Number(s.gold) || 0),
      Math.floor(Number(s.gems) || 0),
      Math.floor(Number(s.trophies) || 0),
      Math.floor(Number(s.bestScore) || 0),
      Math.floor(Number(s.compBestScore) || 0),
      Math.floor(Number(s.gachaTickets) || 0),
      Math.floor(Number(s.nickChangeTickets) || 0),
      Math.floor(Number(s.nickChangesUsed) || 0),
      Math.floor(Number(s.mileage) || 0),
      Math.floor(Number(s.playCount) || 0),
      chars,
      skins,
      lv,
      bag,
      `${sp.goldUnlocked ? 1 : 0}:${Math.floor(Number(sp.xp) || 0)}`
    ].join('|');
    return `s1_${hashSaveFnv('KWS_S1:' + canonical, 0x811c9dc5)}${hashSaveFnv('KWS_S2:' + canonical, 0x9e3779b1)}`;
  }

  function parseStorageJson(key) {
    try {
      const str = localStorage.getItem(key);
      if (!str) return null;
      const parsed = JSON.parse(str);
      if (!parsed || typeof parsed !== 'object') return null;
      if (typeof parsed._sig === 'string' && parsed._sig) {
        const expected = computeSaveIntegritySig(parsed);
        if (parsed._sig !== expected) {
          tamperedLocalSlots.add(key);
          return null;
        }
        delete parsed._sig;
      }
      tamperedLocalSlots.delete(key);
      return parsed;
    } catch {
      return null;
    }
  }

  function clampSaveInt(val, min, max, fallback = 0) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(n)));
  }

  function sanitizeColorHexOrRainbow(raw) {
    const s = String(raw || '').trim();
    if (s === 'rainbow') return 'rainbow';
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    return '#ffffff';
  }

  function sanitizePlatformClass(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return ['pc', 'android', 'ios', 'ipad', 'ai'].includes(s) ? s : 'pc';
  }

  function sanitizePlatformBadgeLabel(raw) {
    const s = String(raw || '').trim();
    return ['PC', 'Android', 'iOS', 'iPad', 'AI'].includes(s) ? s : 'PC';
  }

  const RANK_FRAME_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

  const DEFAULT_CONTROL_LAYOUT = {
    customized: false,
    jump: { x: 10, y: 84, scale: 1, opacity: 0.85 },
    umbrella: { x: 10, y: 61, scale: 1, opacity: 0.85 },
    slide: { x: 90, y: 84, scale: 1, opacity: 0.85 },
    mask: { x: 90, y: 61, scale: 1, opacity: 0.85 }
  };
  const CTRL_LAYOUT_KEYS = ['jump', 'slide', 'umbrella', 'mask'];
  const CTRL_LAYOUT_LABELS = { jump: '점프', slide: '슬라이드', umbrella: '우산', mask: '마스크' };

  const DEFAULT_KEY_BINDS = {
    jump: 'Space',
    slide: 'ArrowDown',
    umbrella: 'KeyQ',
    mask: 'KeyE',
    pause: 'Escape'
  };
  const KEY_BIND_ACTIONS = ['jump', 'slide', 'umbrella', 'mask', 'pause'];
  const KEY_BIND_META = {
    jump: { name: '점프', sub: '장애물 넘기 · 2단/3단 점프 · 활강' },
    slide: { name: '슬라이드', sub: '공중 장애물 피하기 · 급강하' },
    umbrella: { name: '우산', sub: '폭우·우박 방어 · 태풍 시 접기' },
    mask: { name: '마스크', sub: '황사·미세먼지·코로나 차단' },
    pause: { name: '일시정지', sub: '일반 모드 주행 중 일시정지' }
  };
  const UNBINDABLE_KEY_CODES = new Set([
    '', 'Unidentified', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight',
    'ContextMenu', 'CapsLock', 'NumLock', 'ScrollLock', 'PrintScreen', 'Pause', 'Fn', 'FnLock'
  ]);

  function isPcClient() {
    try {
      if (ONLINE && typeof ONLINE.detectClientPlatform === 'function') {
        return ONLINE.detectClientPlatform().id === 'pc';
      }
      const ua = String((typeof navigator !== 'undefined' && navigator.userAgent) || '');
      const plat = String((typeof navigator !== 'undefined' && navigator.platform) || '');
      const touchPts = (typeof navigator !== 'undefined' && Number(navigator.maxTouchPoints)) || 0;
      if (/iPad|iPhone|iPod|Android|Mobile/i.test(ua)) return false;
      if (plat === 'MacIntel' && touchPts > 1) return false;
      return true;
    } catch {
      return true;
    }
  }

  function isBindableKeyCode(code) {
    if (typeof code !== 'string') return false;
    const trimmed = code.trim();
    if (!trimmed || trimmed.length > 24) return false;
    return !UNBINDABLE_KEY_CODES.has(trimmed);
  }

  function normalizeKeyBinds(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = {};
    const used = new Set();
    KEY_BIND_ACTIONS.forEach((act) => {
      const candidate = typeof src[act] === 'string' ? src[act].trim() : '';
      if (isBindableKeyCode(candidate) && !used.has(candidate)) {
        out[act] = candidate;
        used.add(candidate);
      } else {
        out[act] = DEFAULT_KEY_BINDS[act];
        used.add(out[act]);
      }
    });
    // Guarantee no duplicate keys even when fallback hits another custom key
    const seen = new Set();
    KEY_BIND_ACTIONS.forEach((act) => {
      if (!seen.has(out[act])) {
        seen.add(out[act]);
      } else {
        const fallbacks = [DEFAULT_KEY_BINDS[act], 'Space', 'ArrowDown', 'KeyQ', 'KeyE', 'Escape', 'KeyZ', 'KeyX', 'KeyC', 'KeyV'];
        const free = fallbacks.find((k) => !seen.has(k)) || DEFAULT_KEY_BINDS[act];
        out[act] = free;
        seen.add(free);
      }
    });
    return out;
  }

  function formatKeyCodeLabel(code, compact = false) {
    const c = String(code || '').trim();
    if (!c) return '-';
    if (c === 'Space') return 'SPACE';
    if (c === 'ArrowUp') return '↑';
    if (c === 'ArrowDown') return '↓';
    if (c === 'ArrowLeft') return '←';
    if (c === 'ArrowRight') return '→';
    if (c === 'Escape') return 'ESC';
    if (c === 'Enter' || c === 'NumpadEnter') return compact ? 'ENT' : 'ENTER';
    if (c === 'Backspace') return 'BS';
    if (c === 'Tab') return 'TAB';
    if (c === 'ShiftLeft') return compact ? 'SHIFT' : 'L-SHIFT';
    if (c === 'ShiftRight') return compact ? 'SHIFT' : 'R-SHIFT';
    if (c === 'ControlLeft') return compact ? 'CTRL' : 'L-CTRL';
    if (c === 'ControlRight') return compact ? 'CTRL' : 'R-CTRL';
    if (c === 'AltLeft') return compact ? 'ALT' : 'L-ALT';
    if (c === 'AltRight') return compact ? 'ALT' : 'R-ALT';
    if (c === 'Backquote') return '`';
    if (c === 'Minus') return '-';
    if (c === 'Equal') return '=';
    if (c === 'BracketLeft') return '[';
    if (c === 'BracketRight') return ']';
    if (c === 'Backslash') return '\\';
    if (c === 'Semicolon') return ';';
    if (c === 'Quote') return "'";
    if (c === 'Comma') return ',';
    if (c === 'Period') return '.';
    if (c === 'Slash') return '/';
    if (c === 'Delete') return 'DEL';
    if (c === 'Insert') return 'INS';
    if (c === 'Home') return 'HOME';
    if (c === 'End') return 'END';
    if (c === 'PageUp') return 'PGUP';
    if (c === 'PageDown') return 'PGDN';
    if (/^Key([A-Z])$/.test(c)) return c.slice(3);
    if (/^Digit([0-9])$/.test(c)) return c.slice(5);
    if (/^Numpad([0-9])$/.test(c)) return `N${c.slice(6)}`;
    if (/^F([1-9]|1[0-2])$/.test(c)) return c;
    return c.toUpperCase().slice(0, 7);
  }

  function resolveKeyAction(code, rawBinds) {
    const kb = normalizeKeyBinds(rawBinds);
    for (let i = 0; i < KEY_BIND_ACTIONS.length; i++) {
      const act = KEY_BIND_ACTIONS[i];
      if (kb[act] === code) return act;
    }
    // Preserve secondary default aliases when primary key stays default and alias isn't bound elsewhere
    if (kb.jump === 'Space' && (code === 'ArrowUp' || code === 'KeyW')) return 'jump';
    if (kb.slide === 'ArrowDown' && code === 'KeyS') return 'slide';
    return null;
  }

  function clampCtrlVal(v, min, max, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.max(min, Math.min(max, n)) * 100) / 100;
  }

  function normalizeControlLayout(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = { customized: Boolean(src.customized) };
    CTRL_LAYOUT_KEYS.forEach((k) => {
      const defBtn = DEFAULT_CONTROL_LAYOUT[k];
      const item = src[k] && typeof src[k] === 'object' ? src[k] : {};
      out[k] = {
        x: clampCtrlVal(item.x, 6, 94, defBtn.x),
        y: clampCtrlVal(item.y, 22, 92, defBtn.y),
        scale: clampCtrlVal(item.scale, 0.6, 1.5, defBtn.scale),
        opacity: clampCtrlVal(item.opacity, 0.15, 1, defBtn.opacity)
      };
    });
    return out;
  }

  function hydrateSaveData(raw, authProfile) {
    const today = getTodayKey();
    const week = getWeekKey();
    const cleanAuth = {
      loggedIn: false,
      provider: 'guest',
      uid: '',
      nickname: '',
      email: '',
      ...(authProfile || {})
    };
    const def = {
      gold: 80,
      gems: 0,
      pp: 0,
      unlockedChars: ['umbrella_master'],
      selectedChar: 'umbrella_master',
      charLevels: createDefaultCharLevels(),
      unlockedSkins: [],
      equippedSkins: {},
      chestBag: { wood: 0, silver: 0, gold: 0, diamond: 0 },
      gachaTickets: 0,
      nickChangeTickets: 0,
      nickChangesUsed: 0,
      mileage: 0,
      gachaHistory: [],
      pity: { gold: 0, diamond: 0 },
      dailyWoodChestDrops: { date: today, count: 0 },
      boosters: { norway: 0, shield: 0, boost: 0 },
      bestScore: 0,
      bestYear: 1,
      bestDistanceM: 0,
      totalDistanceEver: 0,
      totalDodgesEver: 0,
      totalCoinsEver: 0,
      totalAttendanceDays: 0,
      maxDodgeComboEver: 0,
      bestNoHitDistM: 0,
      totalCovidBlocksEver: 0,
      totalHailBlocksEver: 0,
      totalFeverEver: 0,
      totalSmashedEver: 0,
      totalJumpsEver: 0,
      bestSingleCoins: 0,
      compWinStreak: 0,
      bestCompWinStreak: 0,
      totalChestsOpened: 0,
      totalGachaPulls: 0,
      playCount: 0,
      attendance: { lastClaimDate: '', streak: 0, consecStreak: 0 },
      dailyMissions: { date: today, progress: { dist: 0, coins: 0, jumps: 0, dodges: 0 }, claimed: {} },
      weeklyMissions: { week, progress: { consecDays: 0, dist: 0, runs: 0, dodges: 0, compWins: 0, year2Runs: 0 }, claimed: {} },
      achievementsClaimed: {},
      stageMilestonesClaimed: {},
      scoreRoadClaimed: {},
      tutorialDone: false,
      cloudUpdatedAt: 0,
      audioSettings: { sfxOn: true, bgmOn: true, sfxVol: 0.8, bgmVol: 0.45 },
      gameSettings: { hideCompOpponents: false },
      controlLayout: normalizeControlLayout(null),
      keyBinds: normalizeKeyBinds(null),
      auth: cleanAuth,
      profile: { avatarCharId: null, avatarSkinId: null, nameColor: '#ffffff', nameFrame: 'none', unlockedFrames: [], frameExpires: {}, homeBg: 'default', unlockedHomeBgs: ['default'] },
      seasonPass: {
        seasonId: 's1',
        xp: 0,
        goldUnlocked: false,
        claimedFree: {},
        claimedGold: {},
        bonusClaimed: 0,
        dailyMissions: { date: today, progress: { runs: 0, dist: 0, coins: 0, jumps: 0, dodges: 0 }, claimed: {} },
        weeklyMissions: { week, progress: { runs: 0, dist: 0, coins: 0, dodges: 0, year2Runs: 0, compWins: 0 }, claimed: {} },
        goldMissions: { week, progress: { dist: 0, dodges: 0, fevers: 0, smashed: 0, compWins: 0, bestScoreWeek: 0 }, claimed: {} }
      },
      weeklyRank: { weekKey: week, bestScore: 0, bestDist: 0, bestYear: 1, history: {}, claimedWeeks: [] },
      dailyWeatherRank: { dateKey: getKstDateKey(), bestScore: 0, bestDist: 0, bestYear: 1, cityName: '서울', weatherTag: '' },
      trophies: 0,
      compMatches: 0,
      compWins: 0,
      compBestScore: 0,
      compSeasonId: (DATA.getGameSeasonInfo ? DATA.getGameSeasonInfo().seasonId : 's1'),
      compSeasonMatches: 0,
      pendingCompMatches: [],
      friends: { links: {}, rev: 0 }
    };

    if (!raw || typeof raw !== 'object') return def;

    const validIds = new Set(DATA.CHARACTERS.map((c) => c.id));
    const mergedLevels = { ...createDefaultCharLevels(), ...(raw.charLevels || {}) };
    if (raw.charLevels && raw.charLevels.basic > (mergedLevels.umbrella_master || 1)) {
      mergedLevels.umbrella_master = raw.charLevels.basic;
    }
    delete mergedLevels.basic;
    Object.keys(mergedLevels).forEach((k) => {
      if (!validIds.has(k)) {
        delete mergedLevels[k];
      } else {
        mergedLevels[k] = clampSaveInt(mergedLevels[k], 1, DATA.MAX_CHAR_LEVEL || 10, 1);
      }
    });

    const toSafeArray = (v) => (Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []));
    const rawUnlocked = toSafeArray(raw.unlockedChars).filter((id) => validIds.has(id));
    if (!rawUnlocked.includes('umbrella_master')) rawUnlocked.unshift('umbrella_master');
    const migratedSelected = validIds.has(raw.selectedChar) ? raw.selectedChar : 'umbrella_master';

    const rawDaily = raw.dailyMissions && raw.dailyMissions.date === today ? raw.dailyMissions : def.dailyMissions;
    const rawWeekly = raw.weeklyMissions && raw.weeklyMissions.week === week ? raw.weeklyMissions : def.weeklyMissions;
    const rawDrops = raw.dailyWoodChestDrops && raw.dailyWoodChestDrops.date === today ? raw.dailyWoodChestDrops : def.dailyWoodChestDrops;
    const rawBag = raw.chestBag && typeof raw.chestBag === 'object' ? raw.chestBag : {};
    const rawPity = raw.pity && typeof raw.pity === 'object' ? raw.pity : {};
    const rawBoosters = raw.boosters && typeof raw.boosters === 'object' ? raw.boosters : {};

    return {
      ...def,
      ...raw,
      gold: clampSaveInt(raw.gold, 0, 50000000, def.gold),
      gems: clampSaveInt(raw.gems, 0, 5000000, 0),
      pp: clampSaveInt(raw.pp, 0, 5000000, 0),
      unlockedChars: rawUnlocked,
      selectedChar: migratedSelected,
      charLevels: mergedLevels,
      unlockedSkins: toSafeArray(raw.unlockedSkins).filter((id) => typeof id === 'string'),
      equippedSkins: raw.equippedSkins && typeof raw.equippedSkins === 'object' ? { ...raw.equippedSkins } : {},
      chestBag: {
        wood: clampSaveInt(rawBag.wood, 0, 100000, 0),
        silver: clampSaveInt(rawBag.silver, 0, 100000, 0),
        gold: clampSaveInt(rawBag.gold, 0, 100000, 0),
        diamond: clampSaveInt(rawBag.diamond, 0, 100000, 0)
      },
      gachaTickets: clampSaveInt(raw.gachaTickets, 0, 50000, 0),
      nickChangeTickets: clampSaveInt(raw.nickChangeTickets, 0, 1000, 0),
      nickChangesUsed: clampSaveInt(raw.nickChangesUsed, 0, 10000, 0),
      mileage: clampSaveInt(raw.mileage, 0, 1000000, 0),
      gachaHistory: toSafeArray(raw.gachaHistory).filter((x) => x && typeof x === 'object').slice(0, 50),
      pity: {
        gold: clampSaveInt(rawPity.gold, 0, 1000, 0),
        diamond: clampSaveInt(rawPity.diamond, 0, 1000, 0)
      },
      dailyWoodChestDrops: { date: today, count: clampSaveInt(rawDrops.count, 0, 500, 0) },
      boosters: {
        norway: clampSaveInt(rawBoosters.norway, 0, 100000, 0),
        shield: clampSaveInt(rawBoosters.shield, 0, 100000, 0),
        boost: clampSaveInt(rawBoosters.boost, 0, 100000, 0)
      },
      trophies: clampSaveInt(raw.trophies, 0, 50000, 0),
      compMatches: clampSaveInt(raw.compMatches, 0, 1000000, 0),
      compWins: clampSaveInt(raw.compWins, 0, 1000000, 0),
      compBestScore: clampSaveInt(raw.compBestScore, 0, 4999990, 0),
      compSeasonId: typeof raw.compSeasonId === 'string' && raw.compSeasonId ? raw.compSeasonId : (DATA.getGameSeasonInfo ? DATA.getGameSeasonInfo().seasonId : 's1'),
      compSeasonMatches: clampSaveInt(raw.compSeasonMatches !== undefined ? raw.compSeasonMatches : raw.compMatches, 0, 1000000, 0),
      pendingCompMatches: Array.isArray(raw.pendingCompMatches) ? raw.pendingCompMatches.filter((m) => m && m.id && !m.claimed).slice(-1) : [],
      bestScore: clampSaveInt(raw.bestScore, 0, 4999990, 0),
      bestYear: clampSaveInt(raw.bestYear, 1, 999, 1),
      bestDistanceM: clampSaveInt(raw.bestDistanceM, 0, 10000000, 0),
      totalDistanceEver: Math.max(
        clampSaveInt(raw.totalDistanceEver, 0, 1000000000, 0),
        clampSaveInt(raw.bestDistanceM, 0, 10000000, 0)
      ),
      totalDodgesEver: Math.max(
        clampSaveInt(raw.totalDodgesEver, 0, 100000000, 0),
        clampSaveInt(raw.maxDodgeComboEver, 0, 1000000, 0)
      ),
      totalCoinsEver: clampSaveInt(raw.totalCoinsEver, 0, 1000000000, 0),
      totalAttendanceDays: Math.max(
        clampSaveInt(raw.totalAttendanceDays, 0, 100000, 0),
        clampSaveInt(raw.attendance && raw.attendance.streak, 0, 100000, 0)
      ),
      maxDodgeComboEver: clampSaveInt(raw.maxDodgeComboEver, 0, 1000000, 0),
      bestNoHitDistM: clampSaveInt(raw.bestNoHitDistM, 0, 10000000, 0),
      totalCovidBlocksEver: clampSaveInt(raw.totalCovidBlocksEver, 0, 10000000, 0),
      totalHailBlocksEver: clampSaveInt(raw.totalHailBlocksEver, 0, 10000000, 0),
      totalFeverEver: clampSaveInt(raw.totalFeverEver, 0, 10000000, 0),
      totalSmashedEver: clampSaveInt(raw.totalSmashedEver, 0, 100000000, 0),
      totalJumpsEver: clampSaveInt(raw.totalJumpsEver, 0, 100000000, 0),
      bestSingleCoins: clampSaveInt(raw.bestSingleCoins, 0, 10000000, 0),
      compWinStreak: clampSaveInt(raw.compWinStreak, 0, 100000, 0),
      bestCompWinStreak: Math.max(
        clampSaveInt(raw.bestCompWinStreak, 0, 100000, 0),
        clampSaveInt(raw.compWinStreak, 0, 100000, 0)
      ),
      totalChestsOpened: clampSaveInt(raw.totalChestsOpened, 0, 10000000, 0),
      totalGachaPulls: clampSaveInt(raw.totalGachaPulls, 0, 10000000, 0),
      playCount: clampSaveInt(raw.playCount, 0, 1000000, 0),
      attendance: { ...def.attendance, ...(raw.attendance || {}) },
      dailyMissions: {
        date: today,
        progress: { dist: 0, coins: 0, jumps: 0, dodges: 0, ...(rawDaily.progress || {}) },
        claimed: { ...(rawDaily.claimed || {}) }
      },
      weeklyMissions: {
        week,
        progress: { consecDays: 0, dist: 0, runs: 0, dodges: 0, compWins: 0, year2Runs: 0, ...(rawWeekly.progress || {}) },
        claimed: { ...(rawWeekly.claimed || {}) }
      },
      achievementsClaimed: { ...(raw.achievementsClaimed || {}) },
      stageMilestonesClaimed: { ...(raw.stageMilestonesClaimed || {}) },
      scoreRoadClaimed: { ...(raw.scoreRoadClaimed || {}) },
      tutorialDone: Boolean(raw.tutorialDone || (Number(raw.playCount) || 0) > 0 || (Number(raw.bestScore) || 0) > 0),
      cloudUpdatedAt: typeof raw.cloudUpdatedAt === 'number' && Number.isFinite(raw.cloudUpdatedAt) ? Math.max(0, Math.floor(raw.cloudUpdatedAt)) : 0,
      audioSettings: { ...def.audioSettings, ...(raw.audioSettings || {}) },
      gameSettings: {
        hideCompOpponents: Boolean(raw.gameSettings && raw.gameSettings.hideCompOpponents)
      },
      controlLayout: normalizeControlLayout(raw.controlLayout),
      keyBinds: normalizeKeyBinds(raw.keyBinds),
      auth: {
        ...cleanAuth,
        // Preserve custom saved nickname for this account if one was previously set
        nickname: (raw.auth && raw.auth.nickname) ? raw.auth.nickname : cleanAuth.nickname
      },
      profile: (() => {
        const pr = raw.profile && typeof raw.profile === 'object' ? raw.profile : {};
        const validAvId = pr.avatarCharId && validIds.has(pr.avatarCharId) ? pr.avatarCharId : null;
        const nowMs = Date.now();
        const rawExpires = pr.frameExpires && typeof pr.frameExpires === 'object' ? { ...pr.frameExpires } : {};
        const cleanExpires = {};
        const rawFrames = toSafeArray(pr.unlockedFrames).filter((f) => {
          if (!['rank_1', 'rank_2', 'rank_3'].includes(f)) return false;
          const exp = Number(rawExpires[f]);
          if (Number.isFinite(exp) && exp > 0) {
            if (exp <= nowMs) return false;
            cleanExpires[f] = exp;
            return true;
          }
          cleanExpires[f] = nowMs + RANK_FRAME_DURATION_MS;
          return true;
        });
        const activeFrame = (typeof pr.nameFrame === 'string' && rawFrames.includes(pr.nameFrame)) ? pr.nameFrame : 'none';
        const validHomeBgIds = new Set((DATA.HOME_BACKGROUNDS || [{ id: 'default' }]).map((b) => b.id));
        const rawHomeBgs = Array.from(new Set([
          'default',
          ...toSafeArray(pr.unlockedHomeBgs).filter((id) => typeof id === 'string' && validHomeBgIds.has(id))
        ]));
        const activeHomeBg = (typeof pr.homeBg === 'string' && rawHomeBgs.includes(pr.homeBg)) ? pr.homeBg : 'default';
        return {
          avatarCharId: validAvId,
          avatarSkinId: typeof pr.avatarSkinId === 'string' ? pr.avatarSkinId : null,
          nameColor: sanitizeColorHexOrRainbow(pr.nameColor),
          nameFrame: activeFrame,
          unlockedFrames: rawFrames,
          frameExpires: cleanExpires,
          homeBg: activeHomeBg,
          unlockedHomeBgs: rawHomeBgs
        };
      })(),
      seasonPass: (() => {
        const sp = raw.seasonPass && typeof raw.seasonPass === 'object' ? raw.seasonPass : {};
        const spDm = sp.dailyMissions && sp.dailyMissions.date === today ? sp.dailyMissions : def.seasonPass.dailyMissions;
        const spWm = sp.weeklyMissions && sp.weeklyMissions.week === week ? sp.weeklyMissions : def.seasonPass.weeklyMissions;
        const spGm = sp.goldMissions && sp.goldMissions.week === week ? sp.goldMissions : def.seasonPass.goldMissions;
        return {
          seasonId: 's1',
          xp: clampSaveInt(sp.xp, 0, 1000000, 0),
          goldUnlocked: Boolean(sp.goldUnlocked),
          claimedFree: sp.claimedFree && typeof sp.claimedFree === 'object' ? { ...sp.claimedFree } : {},
          claimedGold: sp.claimedGold && typeof sp.claimedGold === 'object' ? { ...sp.claimedGold } : {},
          bonusClaimed: clampSaveInt(sp.bonusClaimed, 0, 10000, 0),
          dailyMissions: {
            date: today,
            progress: { runs: 0, dist: 0, coins: 0, jumps: 0, dodges: 0, ...(spDm.progress || {}) },
            claimed: { ...(spDm.claimed || {}) }
          },
          weeklyMissions: {
            week,
            progress: { runs: 0, dist: 0, coins: 0, dodges: 0, year2Runs: 0, compWins: 0, ...(spWm.progress || {}) },
            claimed: { ...(spWm.claimed || {}) }
          },
          goldMissions: {
            week,
            progress: { dist: 0, dodges: 0, fevers: 0, smashed: 0, compWins: 0, bestScoreWeek: 0, ...(spGm.progress || {}) },
            claimed: { ...(spGm.claimed || {}) }
          }
        };
      })(),
      weeklyRank: (() => {
        const wr = raw.weeklyRank && typeof raw.weeklyRank === 'object' ? raw.weeklyRank : {};
        const hist = { ...(wr.history || {}) };
        if (wr.weekKey && wr.weekKey !== week && (wr.bestScore || 0) > 0) {
          hist[wr.weekKey] = {
            score: wr.bestScore || 0,
            dist: wr.bestDist || 0,
            year: wr.bestYear || 1
          };
        }
        const sameWeek = wr.weekKey === week;
        return {
          weekKey: week,
          bestScore: sameWeek ? (Number(wr.bestScore) || 0) : 0,
          bestDist: sameWeek ? (Number(wr.bestDist) || 0) : 0,
          bestYear: sameWeek ? (Number(wr.bestYear) || 1) : 1,
          history: hist,
          claimedWeeks: toSafeArray(wr.claimedWeeks).filter((w) => typeof w === 'string')
        };
      })(),
      dailyWeatherRank: (() => {
        const curDate = getKstDateKey();
        const dr = raw.dailyWeatherRank && typeof raw.dailyWeatherRank === 'object' ? raw.dailyWeatherRank : {};
        const sameDay = dr.dateKey === curDate;
        return {
          dateKey: curDate,
          bestScore: sameDay ? (Number(dr.bestScore) || 0) : 0,
          bestDist: sameDay ? (Number(dr.bestDist) || 0) : 0,
          bestYear: sameDay ? (Number(dr.bestYear) || 1) : 1,
          cityName: sameDay && dr.cityName ? String(dr.cityName) : '서울',
          weatherTag: sameDay && dr.weatherTag ? String(dr.weatherTag) : ''
        };
      })(),
      friends: (() => {
        const fr = raw.friends && typeof raw.friends === 'object' ? raw.friends : {};
        const cleanLinks = (ONLINE && ONLINE.sanitizeFriendLinks) ? ONLINE.sanitizeFriendLinks(fr.links) : {};
        return {
          links: cleanLinks,
          rev: Math.max(0, Math.floor(Number(fr.rev) || 0))
        };
      })()
    };
  }

  function loadSaveForAuth(authProfile) {
    const slotKey = getAccountSaveKey(authProfile);
    let raw = parseStorageJson(slotKey);
    // Safe one-time migration from legacy v1 key so existing players never lose skins/gold/gems!
    if (!raw && slotKey === GUEST_SAVE_KEY) {
      raw = parseStorageJson(SAVE_KEY) || parseStorageJson(SAVE_BACKUP_KEY);
    }
    return hydrateSaveData(raw, authProfile);
  }

  let save = loadSaveForAuth(activeAuth);
  SFX.applySettings(save.audioSettings);

  function ensureTodayMissions() {
    const today = getTodayKey();
    if (!save.dailyMissions || save.dailyMissions.date !== today) {
      save.dailyMissions = {
        date: today,
        progress: { dist: 0, coins: 0, jumps: 0, dodges: 0 },
        claimed: {}
      };
    }
    const week = getWeekKey();
    if (!save.weeklyMissions || save.weeklyMissions.week !== week) {
      save.weeklyMissions = {
        week,
        progress: { consecDays: 0, dist: 0, runs: 0, dodges: 0, compWins: 0, year2Runs: 0 },
        claimed: {}
      };
    }
    if (!save.dailyWoodChestDrops || save.dailyWoodChestDrops.date !== today) {
      save.dailyWoodChestDrops = { date: today, count: 0 };
    }
  }

  let cloudSaveTimer = null;
  let cloudHydratedUid = '';
  let cloudSyncInFlight = false;
  let lastCloudPullAt = 0;

  function persistSave(immediateCloud = false, opts = {}) {
    if (!opts.keepTimestamp) {
      save.cloudUpdatedAt = Date.now();
    }
    try {
      const slotKey = getAccountSaveKey(save.auth || activeAuth);
      const sig = computeSaveIntegritySig(save);
      const json = JSON.stringify({ ...save, _sig: sig });
      localStorage.setItem(slotKey, json);
      tamperedLocalSlots.delete(slotKey);
      if (slotKey === GUEST_SAVE_KEY) {
        localStorage.setItem(SAVE_KEY, json);
        localStorage.setItem(SAVE_BACKUP_KEY, json);
      }
      if (save.auth) {
        activeAuth = { ...save.auth };
        persistActiveAuth(activeAuth);
      }
    } catch {
      // ignore storage errors
    }

    if (opts.localOnly) return;

    // Auto cloud backup to Firebase /user_saves/{uid} ONLY after initial cloud pull completed for this UID!
    // (Prevents a freshly opened device with stale localStorage from ever overwriting newer cloud progress!)
    const auth = save.auth;
    if (ONLINE && auth && auth.loggedIn && ONLINE.isRankedProvider(auth.provider) && auth.uid) {
      if (!opts.forceCloud && cloudHydratedUid !== auth.uid) {
        if (immediateCloud && !cloudSyncInFlight && typeof syncAccountWithCloud === 'function') {
          try { syncAccountWithCloud(auth, { silent: true }); } catch {}
        }
        return;
      }
      if (cloudSaveTimer) {
        clearTimeout(cloudSaveTimer);
        cloudSaveTimer = null;
      }
      if (immediateCloud) {
        try { ONLINE.saveCloudUserSave(auth.uid, save); } catch {}
      } else {
        const uidSnap = auth.uid;
        cloudSaveTimer = setTimeout(() => {
          cloudSaveTimer = null;
          if (save.auth && save.auth.uid === uidSnap && ONLINE.isRankedProvider(save.auth.provider) && cloudHydratedUid === uidSnap) {
            try { ONLINE.saveCloudUserSave(uidSnap, save); } catch {}
          }
        }, 900);
      }
    }
  }

  // ===================== APP UI STATE =====================
  let currentTab = 'home';
  let currentShopSubtab = 'gacha';
  let currentQuestSubtab = 'daily';
  let previewCharIdx = Math.max(0, DATA.CHARACTERS.findIndex((c) => c.id === save.selectedChar));
  let detailCharIdx = null;
  let lastHomeHeroSrc = '';
  let dockCollapsed = false;
  let dockAutoHideTimer = null;
  let lastTabScrollTop = 0;

  // ===================== ACTIVE RUN STATE =====================
  let run = null;
  let paused = false;

  // ===================== DOM REFERENCES =====================
  const el = {
    rotateOverlay: document.getElementById('rotate-overlay'),
    rotateCardDesc: document.getElementById('rotate-card-desc'),
    btnRotateLock: document.getElementById('btn-rotate-lock'),
    appScrollShell: document.getElementById('app-scroll-shell'),
    tabContainer: document.getElementById('tab-container'),
    bsqScrollBody: document.getElementById('bsq-scroll-body'),
    rankScrollBody: document.getElementById('rank-scroll-body'),
    bottomNav: document.getElementById('bottom-nav'),

    introOverlay: document.getElementById('intro-overlay'),
    introLoginBox: document.getElementById('intro-login-box'),
    btnIntroGoogle: document.getElementById('btn-intro-google'),
    btnIntroGuest: document.getElementById('btn-intro-guest'),
    introStartBox: document.getElementById('intro-start-box'),
    introAccBadge: document.getElementById('intro-acc-badge'),
    introAccName: document.getElementById('intro-acc-name'),
    btnIntroSwitchAcc: document.getElementById('btn-intro-switch-acc'),

    loginOverlay: document.getElementById('login-overlay'),
    btnCloseLogin: document.getElementById('btn-close-login'),
    loginMainPanel: document.getElementById('login-main-panel'),
    loginCurBadge: document.getElementById('login-cur-badge'),
    loginCurName: document.getElementById('login-cur-name'),
    loginCurSub: document.getElementById('login-cur-sub'),
    btnLoginSync: document.getElementById('btn-login-sync'),
    btnLoginLogout: document.getElementById('btn-login-logout'),
    loginNicknameInput: document.getElementById('login-nickname-input'),
    btnSaveNickname: document.getElementById('btn-save-nickname'),
    btnLoginGoogle: document.getElementById('btn-login-google'),
    btnLoginGuest: document.getElementById('btn-login-guest'),

    profileEditOverlay: document.getElementById('profile-edit-overlay'),
    btnCloseProfileEdit: document.getElementById('btn-close-profile-edit'),
    profPrevAvatar: document.getElementById('prof-prev-avatar'),
    profPrevTierImg: document.getElementById('prof-prev-tier-img'),
    profPrevRank: document.getElementById('prof-prev-rank'),
    profPrevNameWrap: document.getElementById('prof-prev-name-wrap'),
    profPrevStats: document.getElementById('prof-prev-stats'),
    btnProfCopyTag: document.getElementById('btn-prof-copy-tag'),
    profPrevBattletag: document.getElementById('prof-prev-battletag'),
    profNicknameInput: document.getElementById('prof-nickname-input'),
    profNickTicketBar: document.getElementById('prof-nick-ticket-bar'),
    profNickTicketTxt: document.getElementById('prof-nick-ticket-txt'),
    btnProfBuyNickTicket: document.getElementById('btn-prof-buy-nick-ticket'),
    btnProfSaveNick: document.getElementById('btn-prof-save-nick'),
    btnProfOpenAccount: document.getElementById('btn-prof-open-account'),
    profCustomGrid: document.getElementById('prof-custom-grid'),

    btnHeaderProfile: document.getElementById('btn-header-profile'),
    btnHeaderProfileName: document.getElementById('btn-header-profile-name'),
    hdrProfileFrameBg: document.getElementById('hdr-profile-frame-bg'),
    hdrProfileAvatar: document.getElementById('hdr-profile-avatar'),
    hdrProfileTierImg: document.getElementById('hdr-profile-tier-img'),
    hdrProfileRank: document.getElementById('hdr-profile-rank'),
    hdrProfileBadge: document.getElementById('hdr-profile-badge'),
    hdrProfileName: document.getElementById('hdr-profile-name'),
    btnScoreRoad: document.getElementById('btn-score-road'),
    hdrScoreRoadDot: document.getElementById('hdr-score-road-dot'),
    headerBestScore: document.getElementById('header-best-score'),
    hdrTrophyFill: document.getElementById('hdr-trophy-fill'),
    hdrTrophyNext: document.getElementById('hdr-trophy-next'),
    btnPpShop: document.getElementById('btn-pp-shop'),
    uiPp: document.getElementById('ui-pp'),
    btnGoldShop: document.getElementById('btn-gold-shop'),
    uiGold: document.getElementById('ui-gold'),
    btnGemShop: document.getElementById('btn-gem-shop'),
    uiGems: document.getElementById('ui-gems'),
    btnOpenPreload: document.getElementById('btn-open-preload'),
    hdrPreloadDot: document.getElementById('hdr-preload-dot'),
    btnOpenSettings: document.getElementById('btn-open-settings'),
    btnShopProb: document.getElementById('btn-shop-prob'),

    attendanceOverlay: document.getElementById('attendance-overlay'),
    btnCloseAttendance: document.getElementById('btn-close-attendance'),
    attModalDesc: document.getElementById('att-modal-desc'),
    attStreakBadge: document.getElementById('att-streak-badge'),
    attTrackDots: document.getElementById('att-track-dots'),
    attDaysGrid: document.getElementById('att-days-grid'),
    btnClaimAttendance: document.getElementById('btn-claim-attendance'),

    achievementsOverlay: document.getElementById('achievements-overlay'),
    btnCloseAchievements: document.getElementById('btn-close-achievements'),
    achModalSummary: document.getElementById('ach-modal-summary'),
    achList: document.getElementById('ach-list'),

    settingsOverlay: document.getElementById('settings-overlay'),
    btnCloseSettings: document.getElementById('btn-close-settings'),
    chkBgmOn: document.getElementById('chk-bgm-on'),
    rngBgmVol: document.getElementById('rng-bgm-vol'),
    lblBgmVol: document.getElementById('lbl-bgm-vol'),
    chkSfxOn: document.getElementById('chk-sfx-on'),
    rngSfxVol: document.getElementById('rng-sfx-vol'),
    lblSfxVol: document.getElementById('lbl-sfx-vol'),
    chkHideCompOpp: document.getElementById('chk-hide-comp-opp'),
    settingsAccountBadge: document.getElementById('settings-account-badge'),
    settingsAccountName: document.getElementById('settings-account-name'),
    settingsAccountSub: document.getElementById('settings-account-sub'),
    btnSettingsSwitchLogin: document.getElementById('btn-settings-switch-login'),
    btnSettingsDeleteAccount: document.getElementById('btn-settings-delete-account'),
    deleteAccountOverlay: document.getElementById('delete-account-overlay'),
    btnCloseDeleteAccount: document.getElementById('btn-close-delete-account'),
    deleteAccountDesc: document.getElementById('delete-account-desc'),
    deleteAccountStatus: document.getElementById('delete-account-status'),
    btnDeleteAccountCancel: document.getElementById('btn-delete-account-cancel'),
    btnDeleteAccountConfirm: document.getElementById('btn-delete-account-confirm'),
    btnReplayTutorial: document.getElementById('btn-replay-tutorial'),
    btnSettingsOk: document.getElementById('btn-settings-ok'),
    btnOpenCtrlEditor: document.getElementById('btn-open-ctrl-editor'),
    settingsKeybindBar: document.getElementById('settings-keybind-bar'),
    settingsKeybindSub: document.getElementById('settings-keybind-sub'),
    btnOpenKeybindEditor: document.getElementById('btn-open-keybind-editor'),
    keybindOverlay: document.getElementById('keybind-overlay'),
    btnCloseKeybind: document.getElementById('btn-close-keybind'),
    keybindGuideBanner: document.getElementById('keybind-guide-banner'),
    keybindList: document.getElementById('keybind-list'),
    btnKeybindReset: document.getElementById('btn-keybind-reset'),
    btnKeybindDone: document.getElementById('btn-keybind-done'),
    btnOpenPreloadFromSettings: document.getElementById('btn-open-preload-from-settings'),
    settingsPreloadSub: document.getElementById('settings-preload-sub'),
    preloadOverlay: document.getElementById('preload-overlay'),
    btnClosePreload: document.getElementById('btn-close-preload'),
    preloadStatusText: document.getElementById('preload-status-text'),
    preloadOverallPct: document.getElementById('preload-overall-pct'),
    preloadOverallFill: document.getElementById('preload-overall-fill'),
    preloadPackList: document.getElementById('preload-pack-list'),
    btnPreloadClear: document.getElementById('btn-preload-clear'),
    btnPreloadCancel: document.getElementById('btn-preload-cancel'),
    btnPreloadAll: document.getElementById('btn-preload-all'),
    ctrlEditorOverlay: document.getElementById('ctrl-editor-overlay'),
    ctrlEdStage: document.getElementById('ctrl-ed-stage'),
    ctrlEdSelectedName: document.getElementById('ctrl-ed-selected-name'),
    rngCtrlSize: document.getElementById('rng-ctrl-size'),
    lblCtrlSize: document.getElementById('lbl-ctrl-size'),
    rngCtrlOpacity: document.getElementById('rng-ctrl-opacity'),
    lblCtrlOpacity: document.getElementById('lbl-ctrl-opacity'),
    btnCtrlEdReset: document.getElementById('btn-ctrl-ed-reset'),
    btnCtrlEdCancel: document.getElementById('btn-ctrl-ed-cancel'),
    btnCtrlEdSave: document.getElementById('btn-ctrl-ed-save'),

    btnHomeWeather: document.getElementById('btn-home-weather'),
    homeWeatherBtnIco: document.getElementById('home-weather-btn-ico'),
    homeWeatherBtnTemp: document.getElementById('home-weather-btn-temp'),
    btnHomeFriends: document.getElementById('btn-home-friends'),
    homeFriendsBtnCount: document.getElementById('home-friends-btn-count'),
    homeFriendsDot: document.getElementById('home-friends-dot'),
    friendsOverlay: document.getElementById('friends-overlay'),
    friendsLivePill: document.getElementById('friends-live-pill'),
    btnFriendsRefresh: document.getElementById('btn-friends-refresh'),
    btnCloseFriends: document.getElementById('btn-close-friends'),
    friendsMyNick: document.getElementById('friends-my-nick'),
    friendsMyKey: document.getElementById('friends-my-key'),
    btnFriendsCopyTag: document.getElementById('btn-friends-copy-tag'),
    btnFriendsShareInvite: document.getElementById('btn-friends-share-invite'),
    friendsInviteCard: document.getElementById('friends-invite-card'),
    friendsGuestBanner: document.getElementById('friends-guest-banner'),
    btnFriendsLogin: document.getElementById('btn-friends-login'),
    friendsAddForm: document.getElementById('friends-add-form'),
    friendsAddInput: document.getElementById('friends-add-input'),
    btnFriendsAddSubmit: document.getElementById('btn-friends-add-submit'),
    friendsTabListCnt: document.getElementById('friends-tab-list-cnt'),
    friendsTabInCnt: document.getElementById('friends-tab-in-cnt'),
    friendsTabOutCnt: document.getElementById('friends-tab-out-cnt'),
    friendsListBody: document.getElementById('friends-list-body'),
    modeSelectOverlay: document.getElementById('mode-select-overlay'),
    btnCloseModeSelect: document.getElementById('btn-close-mode-select'),
    btnSelectModeNormal: document.getElementById('btn-select-mode-normal'),
    btnSelectModeComp: document.getElementById('btn-select-mode-comp'),
    btnSelectModeToday: document.getElementById('btn-select-mode-today'),
    modeCompTierImg: document.getElementById('mode-comp-tier-img'),
    modeCompTierName: document.getElementById('mode-comp-tier-name'),
    modeCompTrophyRow: document.getElementById('mode-comp-trophy-row'),
    btnModeOpenCompRank: document.getElementById('btn-mode-open-comp-rank'),
    modeTodayIco: document.getElementById('mode-today-ico'),
    modeNormalBestRow: document.getElementById('mode-normal-best-row'),
    modeTodayBestRow: document.getElementById('mode-today-best-row'),
    modeTodayMiniFactors: document.getElementById('mode-today-mini-factors'),
    modeCardWeatherLine: document.getElementById('mode-card-weather-line'),
    modeCardModPills: document.getElementById('mode-card-mod-pills'),
    btnModeOpenRank: document.getElementById('btn-mode-open-rank'),
    btnModeOpenWeather: document.getElementById('btn-mode-open-weather'),
    weatherOverlay: document.getElementById('weather-overlay'),
    btnCloseWeather: document.getElementById('btn-close-weather'),
    btnWeatherRefresh: document.getElementById('btn-weather-refresh'),
    weatherHeroIcon: document.getElementById('weather-hero-icon'),
    weatherHeroCity: document.getElementById('weather-hero-city'),
    weatherHeroSeason: document.getElementById('weather-hero-season'),
    weatherHeroLiveTag: document.getElementById('weather-hero-live-tag'),
    weatherHeroTemp: document.getElementById('weather-hero-temp'),
    weatherHeroDesc: document.getElementById('weather-hero-desc'),
    weatherHeroMeta: document.getElementById('weather-hero-meta'),
    weatherHeroUpdated: document.getElementById('weather-hero-updated'),
    weatherBuffGrid: document.getElementById('weather-buff-grid'),
    weatherModSummary: document.getElementById('weather-mod-summary'),
    btnWeatherPlayToday: document.getElementById('btn-weather-play-today'),

    homeWorldCanvas: document.getElementById('home-world-canvas'),
    compWorldCanvas: document.getElementById('comp-world-canvas'),
    homeHeroStage: document.getElementById('home-hero-stage'),
    homeHeroAura: document.getElementById('home-hero-aura'),
    homeHeroImg: document.getElementById('home-hero-img'),
    btnHomeCharInfo: document.getElementById('btn-home-char-info'),
    homeCharName: document.getElementById('home-char-name'),
    homeCharLvBadge: document.getElementById('home-char-lv-badge'),
    homeCharTier: document.getElementById('home-char-tier'),
    homeMeCharOverhead: document.getElementById('home-me-char-overhead'),
    homeMePartyOverhead: document.getElementById('home-me-party-overhead'),
    homeMeTierBadge: document.getElementById('home-me-tier-badge'),
    homeMeTierImg: document.getElementById('home-me-tier-img'),
    homeMeTierName: document.getElementById('home-me-tier-name'),
    homeMeStatusPill: document.getElementById('home-me-status-pill'),
    homeMeNickName: document.getElementById('home-me-nick-name'),
    btnHomeVault: document.getElementById('btn-home-vault'),
    homeVaultCount: document.getElementById('home-vault-count'),
    homeVaultDot: document.getElementById('home-vault-dot'),
    btnPrevChar: document.getElementById('btn-prev-char'),
    btnNextChar: document.getElementById('btn-next-char'),

    homeLobbyPane: document.getElementById('home-lobby-pane'),
    homeModeBackdrop: document.getElementById('home-mode-backdrop'),
    homeModeDrawer: document.getElementById('home-mode-drawer'),
    homeModeDrawerInner: document.getElementById('home-mode-drawer-inner'),
    btnDrawerModeComp: document.getElementById('btn-drawer-mode-comp'),
    btnDrawerModeToday: document.getElementById('btn-drawer-mode-today'),
    btnDrawerModeNormal: document.getElementById('btn-drawer-mode-normal'),
    drawerModeCompSub: document.getElementById('drawer-mode-comp-sub'),
    drawerModeTodaySub: document.getElementById('drawer-mode-today-sub'),
    drawerModeNormalSub: document.getElementById('drawer-mode-normal-sub'),
    drawerModeCompBadge: document.getElementById('drawer-mode-comp-badge'),
    drawerModeTodayBadge: document.getElementById('drawer-mode-today-badge'),
    drawerModeNormalBadge: document.getElementById('drawer-mode-normal-badge'),
    btnHomeModeSelect: document.getElementById('btn-home-mode-select'),
    homeModeBtnTitle: document.getElementById('home-mode-btn-title'),
    homeModeBtnSub: document.getElementById('home-mode-btn-sub'),
    homeCompPanel: document.getElementById('home-comp-panel'),
    homeCompSeasonTimer: document.getElementById('home-comp-season-timer'),
    homeCompModeToggle: document.getElementById('home-comp-mode-toggle'),
    homeCompModeThumb: document.getElementById('home-comp-mode-thumb'),
    btnHomeComp1v1: document.getElementById('btn-home-comp-1v1'),
    btnHomeComp2v2: document.getElementById('btn-home-comp-2v2'),
    btnHomeCompRewards: document.getElementById('btn-home-comp-rewards'),
    btnHomeCompEmblem: document.getElementById('btn-home-comp-emblem'),
    homeCompEmblemWrap: document.getElementById('home-comp-emblem-wrap'),
    homeCompTierImg: document.getElementById('home-comp-tier-img'),
    homeCompTierName: document.getElementById('home-comp-tier-name'),
    homeCompTrophyBig: document.getElementById('home-comp-trophy-big'),
    homeCompRecord: document.getElementById('home-comp-record'),
    homeCompCurIco: document.getElementById('home-comp-cur-ico'),
    homeCompCurLbl: document.getElementById('home-comp-cur-lbl'),
    homeCompPct: document.getElementById('home-comp-pct'),
    homeCompNextLbl: document.getElementById('home-comp-next-lbl'),
    homeCompNextIco: document.getElementById('home-comp-next-ico'),
    homeCompProgFill: document.getElementById('home-comp-prog-fill'),
    homeCompProgVal: document.getElementById('home-comp-prog-val'),
    homeCompRemainTxt: document.getElementById('home-comp-remain-txt'),
    btnHomeCompChatBubble: document.getElementById('btn-home-comp-chat-bubble'),
    homeCompChatBubbleBadge: document.getElementById('home-comp-chat-bubble-badge'),
    btnHomePartnerLeave: document.getElementById('btn-home-partner-leave'),
    homeWeatherPanel: document.getElementById('home-weather-panel'),
    btnHomeWmDetail: document.getElementById('btn-home-wm-detail'),
    homeWmTemp: document.getElementById('home-wm-temp'),
    homeWmCity: document.getElementById('home-wm-city'),
    homeWmCond: document.getElementById('home-wm-cond'),
    homeWmBuffs: document.getElementById('home-wm-buffs'),
    homeWmBest: document.getElementById('home-wm-best'),
    modeNormalCta: document.getElementById('mode-normal-cta'),
    modeCompCta: document.getElementById('mode-comp-cta'),
    modeTodayCta: document.getElementById('mode-today-cta'),

    homePartnerSlot: document.getElementById('home-partner-slot'),
    homePartnerEmpty: document.getElementById('home-partner-empty'),
    btnHomeStageInvite: document.getElementById('btn-home-stage-invite'),
    homePartnerFilled: document.getElementById('home-partner-filled'),
    homeMeChatBubble: document.getElementById('home-me-chat-bubble'),
    homePartnerChatBubble: document.getElementById('home-partner-chat-bubble'),
    homePartnerStatusPill: document.getElementById('home-partner-status-pill'),
    homePartnerTierBadge: document.getElementById('home-partner-tier-badge'),
    homePartnerTierImg: document.getElementById('home-partner-tier-img'),
    homePartnerTierName: document.getElementById('home-partner-tier-name'),
    homePartnerName: document.getElementById('home-partner-name'),
    homePartnerHeroAura: document.getElementById('home-partner-hero-aura'),
    homePartnerHeroImg: document.getElementById('home-partner-hero-img'),

    btnPlayStart: document.getElementById('btn-play-start'),
    btnPlayLabel: document.getElementById('btn-play-label'),
    btnPlaySub: document.getElementById('btn-play-sub'),

    dexRateText: document.getElementById('dex-rate-text'),
    dexBarFill: document.getElementById('dex-bar-fill'),
    dexBonusText: document.getElementById('dex-bonus-text'),
    charList: document.getElementById('char-list'),
    shopItemsList: document.getElementById('shop-items-list'),

    navMissionDot: document.getElementById('nav-mission-dot'),
    qdotDaily: document.getElementById('qdot-daily'),
    qdotWeekly: document.getElementById('qdot-weekly'),
    qdotAch: document.getElementById('qdot-ach'),
    btnQuestProb: document.getElementById('btn-quest-prob'),
    questResetLabel: document.getElementById('quest-reset-label'),
    pityGoldChip: document.getElementById('pity-gold-chip'),
    pityDiamondChip: document.getElementById('pity-diamond-chip'),
    bsQuestGrid: document.getElementById('bs-quest-grid'),

    rankScreenTitle: document.getElementById('rank-screen-title'),
    btnRankModeComp: document.getElementById('btn-rank-mode-comp'),
    btnRankModeNormal: document.getElementById('btn-rank-mode-normal'),
    btnRankModeToday: document.getElementById('btn-rank-mode-today'),
    rankCompHero: document.getElementById('rank-comp-hero'),
    compTierEmblem: document.getElementById('comp-tier-emblem'),
    compTierBadge: document.getElementById('comp-tier-badge'),
    compTrophyVal: document.getElementById('comp-trophy-val'),
    compTierFill: document.getElementById('comp-tier-fill'),
    compTierNext: document.getElementById('comp-tier-next'),
    compRecordLine: document.getElementById('comp-record-line'),
    btnStartCompMatch: document.getElementById('btn-start-comp-match'),
    compMatchOverlay: document.getElementById('comp-match-overlay'),
    compMatchTitle: document.getElementById('comp-match-title'),
    compMatchCountPill: document.getElementById('comp-match-count-pill'),
    compMatchStatus: document.getElementById('comp-match-status'),
    compMatchGrid: document.getElementById('comp-match-grid'),
    btnCompMatchMinimize: document.getElementById('btn-comp-match-minimize'),
    btnCompMatchCancel: document.getElementById('btn-comp-match-cancel'),
    compIntroOverlay: document.getElementById('comp-intro-overlay'),
    compIntroModeTitle: document.getElementById('comp-intro-mode-title'),
    compIntroModeSub: document.getElementById('comp-intro-mode-sub'),
    compIntroArena: document.getElementById('comp-intro-arena'),
    compIntroAllyHead: document.getElementById('comp-intro-ally-head'),
    compIntroAllyList: document.getElementById('comp-intro-ally-list'),
    compIntroEnemyHead: document.getElementById('comp-intro-enemy-head'),
    compIntroEnemyList: document.getElementById('comp-intro-enemy-list'),
    compIntroVsBadge: document.getElementById('comp-intro-vs-badge'),
    compFinishOverlay: document.getElementById('comp-finish-overlay'),
    compFinishKicker: document.getElementById('comp-finish-kicker'),
    compFinishTitle: document.getElementById('comp-finish-title'),
    compFinishSub: document.getElementById('comp-finish-sub'),
    compFinishScores: document.getElementById('comp-finish-scores'),
    compFinishTapHint: document.getElementById('comp-finish-tap-hint'),
    btnCompMode1v1: document.getElementById('btn-comp-mode-1v1'),
    btnCompMode2v2: document.getElementById('btn-comp-mode-2v2'),
    compDuoPanel: document.getElementById('comp-duo-panel'),
    compDuoPartnerName: document.getElementById('comp-duo-partner-name'),
    btnCompDuoChat: document.getElementById('btn-comp-duo-chat'),
    compDuoChatBadge: document.getElementById('comp-duo-chat-badge'),
    compMeChatBubble: document.getElementById('comp-me-chat-bubble'),
    compPartnerChatBubble: document.getElementById('comp-partner-chat-bubble'),
    compDuoChatDrawer: document.getElementById('comp-duo-chat-drawer'),
    compChatPartnerTitle: document.getElementById('comp-chat-partner-title'),
    btnCloseCompChat: document.getElementById('btn-close-comp-chat'),
    compChatMessages: document.getElementById('comp-chat-messages'),
    compChatForm: document.getElementById('comp-chat-form'),
    compChatInput: document.getElementById('comp-chat-input'),
    btnCompChatSend: document.getElementById('btn-comp-chat-send'),
    btnCompDuoInvite: document.getElementById('btn-comp-duo-invite'),
    btnCompDuoLeave: document.getElementById('btn-comp-duo-leave'),
    compDuoInviteOverlay: document.getElementById('comp-duo-invite-overlay'),
    btnDuoRefresh: document.getElementById('btn-duo-refresh'),
    btnCloseDuoInvite: document.getElementById('btn-close-duo-invite'),
    compDuoFriendList: document.getElementById('comp-duo-friend-list'),
    compDuoReqBanner: document.getElementById('comp-duo-req-banner'),
    compDuoReqMsg: document.getElementById('comp-duo-req-msg'),
    btnDuoReqAccept: document.getElementById('btn-duo-req-accept'),
    btnDuoReqDecline: document.getElementById('btn-duo-req-decline'),
    compOwQueueBar: document.getElementById('comp-ow-queue-bar'),
    btnOwQueueOpen: document.getElementById('btn-ow-queue-open'),
    owQueueTitle: document.getElementById('ow-queue-title'),
    owQueueSub: document.getElementById('ow-queue-sub'),
    owQueueTimer: document.getElementById('ow-queue-timer'),
    btnOwQueueCancel: document.getElementById('btn-ow-queue-cancel'),
    compResultOverlay: document.getElementById('comp-result-overlay'),
    compResultModalBox: document.getElementById('comp-result-modal-box'),
    compResOutcomePill: document.getElementById('comp-res-outcome-pill'),
    compResModifiers: document.getElementById('comp-res-modifiers'),
    compResBoardPanel: document.getElementById('comp-res-board-panel'),
    compResBoardTitle: document.getElementById('comp-res-board-title'),
    btnCompResToggleBoard: document.getElementById('btn-comp-res-toggle-board'),
    compResOwCard: document.getElementById('comp-res-ow-card'),
    compResFxCanvas: document.getElementById('comp-res-fx-canvas'),
    compResEmblemWrap: document.getElementById('comp-res-emblem-wrap'),
    compResPromoBanner: document.getElementById('comp-res-promo-banner'),
    compResCurIco: document.getElementById('comp-res-cur-ico'),
    compResCurLabel: document.getElementById('comp-res-cur-label'),
    compResOwPct: document.getElementById('comp-res-ow-pct'),
    compResNextLabel: document.getElementById('comp-res-next-label'),
    compResNextIco: document.getElementById('comp-res-next-ico'),
    compResBarBase: document.getElementById('comp-res-bar-base'),
    compResBarDelta: document.getElementById('comp-res-bar-delta'),
    compResBarVal: document.getElementById('comp-res-bar-val'),
    homePetalsLayer: document.getElementById('home-petals-layer'),
    homeRainLayer: document.getElementById('home-rain-layer'),
    compResRankPill: document.getElementById('comp-res-rank-pill'),
    compResTierImg: document.getElementById('comp-res-tier-img'),
    compResTierBadge: document.getElementById('comp-res-tier-badge'),
    compResTrophyTotal: document.getElementById('comp-res-trophy-total'),
    compResDelta: document.getElementById('comp-res-delta'),
    compResGold: document.getElementById('comp-res-gold'),
    compResMyScore: document.getElementById('comp-res-my-score'),
    compResList: document.getElementById('comp-res-list'),
    btnCompResRank: document.getElementById('btn-comp-res-rank'),
    btnCompResRematch: document.getElementById('btn-comp-res-rematch'),
    compRunHud: document.getElementById('comp-run-hud'),
    compRunRank: document.getElementById('comp-run-rank'),
    compRunTimer: document.getElementById('comp-run-timer'),
    compRunRows: document.getElementById('comp-run-rows'),
    btnCompLobbyBack: document.getElementById('btn-comp-lobby-back'),
    btnCompLobbyRank: document.getElementById('btn-comp-lobby-rank'),
    btnCompLobbyHome: document.getElementById('btn-comp-lobby-home'),
    compLobbySeasonTag: document.getElementById('comp-lobby-season-tag'),
    compLobbyTitle: document.getElementById('comp-lobby-title'),
    compLobbyGems: document.getElementById('comp-lobby-gems'),
    compLobbyGold: document.getElementById('comp-lobby-gold'),
    compLobbyEmblemWrap: document.getElementById('comp-lobby-emblem-wrap'),
    compLobbyTierImg: document.getElementById('comp-lobby-tier-img'),
    compLobbyTierName: document.getElementById('comp-lobby-tier-name'),
    compLobbyTrophyVal: document.getElementById('comp-lobby-trophy-val'),
    compLobbyProgFill: document.getElementById('comp-lobby-prog-fill'),
    compLobbyProgCur: document.getElementById('comp-lobby-prog-cur'),
    compLobbyProgNext: document.getElementById('comp-lobby-prog-next'),
    compTierRoadmap: document.getElementById('comp-tier-roadmap'),
    compLobbyCharPerk: document.getElementById('comp-lobby-char-perk'),
    compLobbyCharName: document.getElementById('comp-lobby-char-name'),
    compLobbyHeroAura: document.getElementById('comp-lobby-hero-aura'),
    compLobbyHeroImg: document.getElementById('comp-lobby-hero-img'),
    btnCompLobbyHero: document.getElementById('btn-comp-lobby-hero'),
    compLobbyStatWins: document.getElementById('comp-lobby-stat-wins'),
    compLobbyStatMatches: document.getElementById('comp-lobby-stat-matches'),
    compLobbyStatBest: document.getElementById('comp-lobby-stat-best'),
    btnCompLobbyChars: document.getElementById('btn-comp-lobby-chars'),
    btnCompLobbyStart: document.getElementById('btn-comp-lobby-start'),
    viewComp: document.getElementById('view-comp'),
    compPartnerStage: document.getElementById('comp-partner-stage'),
    compPartnerEmpty: document.getElementById('comp-partner-empty'),
    compPartnerFilled: document.getElementById('comp-partner-filled'),
    btnCompStageInvite: document.getElementById('btn-comp-stage-invite'),
    compPartnerStatusPill: document.getElementById('comp-partner-status-pill'),
    compPartnerName: document.getElementById('comp-partner-name'),
    compPartnerHeroAura: document.getElementById('comp-partner-hero-aura'),
    compPartnerHeroImg: document.getElementById('comp-partner-hero-img'),
    compMode1v1Lock: document.getElementById('comp-mode-1v1-lock'),
    compWaitTeamBanner: document.getElementById('comp-wait-team-banner'),
    compResOwTeamLine: document.getElementById('comp-res-ow-team-line'),
    compSpectateHud: document.getElementById('comp-spectate-hud'),
    compSpecAvatar: document.getElementById('comp-spec-avatar'),
    compSpecTitle: document.getElementById('comp-spec-title'),
    compSpecSub: document.getElementById('comp-spec-sub'),
    btnCompSpectateLeave: document.getElementById('btn-comp-spectate-leave'),
    mobileControls: document.getElementById('mobile-controls'),
    compLobbyStartMain: document.getElementById('comp-lobby-start-main'),
    compLobbyStartSub: document.getElementById('comp-lobby-start-sub'),
    compLobbySeasonTimer: document.getElementById('comp-lobby-season-timer'),
    compLobbySettleTimer: document.getElementById('comp-lobby-settle-timer'),
    compOwTrophyBig: document.getElementById('comp-ow-trophy-big'),
    compOwCurIco: document.getElementById('comp-ow-cur-ico'),
    compOwCurLabel: document.getElementById('comp-ow-cur-label'),
    compOwPct: document.getElementById('comp-ow-pct'),
    compOwNextLabel: document.getElementById('comp-ow-next-label'),
    compOwNextIco: document.getElementById('comp-ow-next-ico'),
    compOwRemainTxt: document.getElementById('comp-ow-remain-txt'),
    btnCompTierEmblem: document.getElementById('btn-comp-tier-emblem'),
    btnCompPayoutPreview: document.getElementById('btn-comp-payout-preview'),
    btnCompLobbyRewards: document.getElementById('btn-comp-lobby-rewards'),
    btnCompStatusCard: document.getElementById('btn-comp-status-card'),
    compStatusTierImg: document.getElementById('comp-status-tier-img'),
    compRewardsOverlay: document.getElementById('comp-rewards-overlay'),
    btnCloseCompRewards: document.getElementById('btn-close-comp-rewards'),
    compRewSelectedStatus: document.getElementById('comp-rew-selected-status'),
    compSeasonRewardCard: document.getElementById('comp-season-reward-card'),
    compMatchRuleNote: document.getElementById('comp-match-rule-note'),
    compWaitOverlay: document.getElementById('comp-wait-overlay'),
    compWaitBarTitle: document.getElementById('comp-wait-bar-title'),
    compWaitScoreLbl: document.getElementById('comp-wait-score-lbl'),
    compWaitRuleNote: document.getElementById('comp-wait-rule-note'),
    compWaitTimerPill: document.getElementById('comp-wait-timer-pill'),
    compWaitMyScore: document.getElementById('comp-wait-my-score'),
    compWaitProvRank: document.getElementById('comp-wait-prov-rank'),
    compWaitDoneCount: document.getElementById('comp-wait-done-count'),
    compWaitList: document.getElementById('comp-wait-list'),
    btnCompWaitBg: document.getElementById('btn-comp-wait-bg'),
    compPendingPill: document.getElementById('comp-pending-pill'),
    compPendingPillTxt: document.getElementById('comp-pending-pill-txt'),
    rankGuestBannerSub: document.getElementById('rank-guest-banner-sub'),
    btnRankLinkAccountSub: document.getElementById('btn-rank-link-account-sub'),
    rankStatLbl1: document.getElementById('rank-stat-lbl-1'),
    rankStatLbl2: document.getElementById('rank-stat-lbl-2'),
    rankStatLbl3: document.getElementById('rank-stat-lbl-3'),
    rankStatLbl4: document.getElementById('rank-stat-lbl-4'),
    compCharOverlay: document.getElementById('comp-char-overlay'),
    btnCloseCompChar: document.getElementById('btn-close-comp-char'),
    compCharGrid: document.getElementById('comp-char-grid'),
    compCharSkinsBox: document.getElementById('comp-char-skins-box'),
    compSkinsLabel: document.getElementById('comp-skins-label'),
    compSkinsCount: document.getElementById('comp-skins-count'),
    compCharSkinRow: document.getElementById('comp-char-skin-row'),
    compRankOverlay: document.getElementById('comp-rank-overlay'),
    compRkLivePill: document.getElementById('comp-rk-live-pill'),
    btnCompRkRefresh: document.getElementById('btn-comp-rk-refresh'),
    btnCloseCompRank: document.getElementById('btn-close-comp-rank'),
    compRkMyBar: document.getElementById('comp-rk-my-bar'),
    compRkModalList: document.getElementById('comp-rk-modal-list'),
    rankMyTierImg: document.getElementById('rank-my-tier-img'),
    rankMyTierPill: document.getElementById('rank-my-tier-pill'),
    rankStatTier: document.getElementById('rank-stat-tier'),
    rankStatTrophies: document.getElementById('rank-stat-trophies'),
    rankStatWins: document.getElementById('rank-stat-wins'),
    rankStatCompbest: document.getElementById('rank-stat-compbest'),
    rankPrizeBanner: document.querySelector('#view-rank .rank-prize-banner'),
    rankMyCard: document.querySelector('#view-rank .rank-my-card'),
    rankPrizeCrown: document.getElementById('rank-prize-crown'),
    rankPrizeInlineText: document.getElementById('rank-prize-inline-text'),
    rankMyTitleLabel: document.getElementById('rank-my-title-label'),
    rankLivePill: document.getElementById('rank-live-pill'),
    rankOnlineCount: document.getElementById('rank-online-count'),
    btnRankRefresh: document.getElementById('btn-rank-refresh'),
    rankWeekLabel: document.getElementById('rank-week-label'),
    rankWeekCountdown: document.getElementById('rank-week-countdown'),
    rankLastWinner: document.getElementById('rank-last-winner'),
    rankGuestBanner: document.getElementById('rank-guest-banner'),
    btnRankLinkAccount: document.getElementById('btn-rank-link-account'),
    rankMyAvatar: document.getElementById('rank-my-avatar'),
    rankMyPos: document.getElementById('rank-my-pos'),
    rankMyScoreLine: document.getElementById('rank-my-score-line'),
    rankStatYear: document.getElementById('rank-stat-year'),
    rankStatCoins: document.getElementById('rank-stat-coins'),
    rankStatCombo: document.getElementById('rank-stat-combo'),
    rankStatDex: document.getElementById('rank-stat-dex'),
    rankPodiumStage: document.getElementById('rank-podium-stage'),
    rankBoardList: document.getElementById('rank-board-list'),

    bsRosterCount: document.getElementById('bs-roster-count'),
    charDetailOverlay: document.getElementById('char-detail-overlay'),
    btnCloseCharDetail: document.getElementById('btn-close-char-detail'),
    btnDetailSkins: document.getElementById('btn-detail-skins'),
    btnDetailHome: document.getElementById('btn-detail-home'),
    btnDetailPrev: document.getElementById('btn-detail-prev'),
    btnDetailNext: document.getElementById('btn-detail-next'),
    detailHeroStage: document.getElementById('detail-hero-stage'),
    detailSkinCount: document.getElementById('detail-skin-count'),
    charSkinsOverlay: document.getElementById('char-skins-overlay'),
    btnCloseCharSkins: document.getElementById('btn-close-char-skins'),
    charSkinsTitle: document.getElementById('char-skins-title'),
    charSkinsCountPill: document.getElementById('char-skins-count-pill'),
    charSkinsBody: document.getElementById('char-skins-body'),
    detailTopPp: document.getElementById('detail-top-pp'),
    detailTopGold: document.getElementById('detail-top-gold'),
    detailTopGems: document.getElementById('detail-top-gems'),
    detailLvDot: document.getElementById('detail-lv-dot'),
    detailLvSub: document.getElementById('detail-lv-sub'),
    detailLvSegs: document.getElementById('detail-lv-segs'),
    btnDetailUpgrade: document.getElementById('btn-detail-upgrade'),
    detailRibbonIco: document.getElementById('detail-ribbon-ico'),
    detailCharTier: document.getElementById('detail-char-tier'),
    detailCharName: document.getElementById('detail-char-name'),
    detailEquippedPill: document.getElementById('detail-equipped-pill'),
    detailCharImg: document.getElementById('detail-char-img'),
    detailCharDesc: document.getElementById('detail-char-desc'),
    detailStatHp: document.getElementById('detail-stat-hp'),
    detailFillHp: document.getElementById('detail-fill-hp'),
    detailStatGold: document.getElementById('detail-stat-gold'),
    detailFillGold: document.getElementById('detail-fill-gold'),
    detailStatScore: document.getElementById('detail-stat-score'),
    detailFillScore: document.getElementById('detail-fill-score'),
    detailPassiveIco: document.getElementById('detail-passive-ico'),
    detailPassiveName: document.getElementById('detail-passive-name'),
    detailPassiveDesc: document.getElementById('detail-passive-desc'),
    detailSkinsRow: document.getElementById('detail-skins-row'),
    btnDetailMain: document.getElementById('btn-detail-main'),
    btnDetailBuyGem: document.getElementById('btn-detail-buy-gem'),

    viewRun: document.getElementById('view-run'),
    runCanvasWrap: document.getElementById('run-canvas-wrap'),
    runCanvas: document.getElementById('runCanvas'),
    runPortraitImg: document.getElementById('run-portrait-img'),
    runYearNum: document.getElementById('run-year-num'),
    runSeasonLabel: document.getElementById('run-season-label'),
    runScoreText: document.getElementById('run-score-text'),
    runHearts: document.getElementById('run-hearts'),
    runFeverFill: document.getElementById('run-fever-fill'),
    runFeverText: document.getElementById('run-fever-text'),
    runGoldText: document.getElementById('run-gold-text'),
    runSeasonExpWrap: document.getElementById('run-season-exp-wrap'),
    runYearFill: document.getElementById('run-year-fill'),
    runWeatherBar: document.getElementById('run-weather-bar'),
    weatherStatusBadge: document.getElementById('weather-status-badge'),
    fcHeatPill: document.getElementById('fc-heat-pill'),
    weatherEdgeVignette: document.getElementById('weather-edge-vignette'),
    mudOverlay: document.getElementById('mud-splatter-overlay'),
    runBanner: document.getElementById('run-banner'),
    weatherCenterAlert: document.getElementById('weather-center-alert'),
    weatherAlertIcon: document.getElementById('weather-alert-icon'),
    weatherAlertTitle: document.getElementById('weather-alert-title'),

    mobileControls: document.getElementById('mobile-controls'),
    btnJump: document.getElementById('btn-jump'),
    btnSlide: document.getElementById('btn-slide'),
    btnToggleUmbrella: document.getElementById('btn-toggle-umbrella'),
    gearUmbrellaBar: document.getElementById('gear-umbrella-bar'),
    gearUmbrellaState: document.getElementById('gear-umbrella-state'),
    btnToggleMask: document.getElementById('btn-toggle-mask'),
    gearMaskBar: document.getElementById('gear-mask-bar'),
    gearMaskState: document.getElementById('gear-mask-state'),
    ctrlCenterOrbs: document.getElementById('ctrl-center-orbs'),
    orbUiFever: document.getElementById('orb-ui-fever'),
    orbUiSpeed: document.getElementById('orb-ui-speed'),
    orbUiMagnet: document.getElementById('orb-ui-magnet'),
    orbUiShield: document.getElementById('orb-ui-shield'),
    orbBarFever: document.getElementById('orb-bar-fever'),
    orbBarSpeed: document.getElementById('orb-bar-speed'),
    orbBarMagnet: document.getElementById('orb-bar-magnet'),
    orbBarShield: document.getElementById('orb-bar-shield'),
    btnLandscapeRun: document.getElementById('btn-landscape-run'),
    btnPauseRun: document.getElementById('btn-pause-run'),
    runCountdownOverlay: document.getElementById('run-countdown-overlay'),
    rcdLabel: document.getElementById('rcd-label'),
    rcdNum: document.getElementById('rcd-num'),
    rcdRing: document.getElementById('rcd-ring'),

    pauseOverlay: document.getElementById('pause-overlay'),
    btnResumeRun: document.getElementById('btn-resume-run'),
    btnPauseSettings: document.getElementById('btn-pause-settings'),
    btnQuitHome: document.getElementById('btn-quit-home'),

    gameoverOverlay: document.getElementById('gameover-overlay'),
    resBestScore: document.getElementById('res-best-score'),
    resNewBest: document.getElementById('res-new-best'),
    resScore: document.getElementById('res-score'),
    btnResultHome: document.getElementById('btn-result-home'),

    chestOpenOverlay: document.getElementById('chest-open-overlay'),
    chestOpenStage: document.getElementById('chest-open-stage'),
    chestOpenTitle: document.getElementById('chest-open-title'),
    chestPityNote: document.getElementById('chest-pity-note'),
    btnTapChest: document.getElementById('btn-tap-chest'),
    btnChestStore: document.getElementById('btn-chest-store'),
    chestAnimImg: document.getElementById('chest-anim-img'),
    chestTapHint: document.getElementById('chest-tap-hint'),
    chestRewardCard: document.getElementById('chest-reward-card'),
    chestRewardPity: document.getElementById('chest-reward-pity'),
    chestRewardRarity: document.getElementById('chest-reward-rarity'),
    chestRewardVisual: document.getElementById('chest-reward-visual'),
    chestRewardName: document.getElementById('chest-reward-name'),
    chestRewardPp: document.getElementById('chest-reward-pp'),
    chestRewardSub: document.getElementById('chest-reward-sub'),
    btnChestEquip: document.getElementById('btn-chest-equip'),
    btnChestClose: document.getElementById('btn-chest-close'),

    probOverlay: document.getElementById('prob-overlay'),
    btnCloseProb: document.getElementById('btn-close-prob'),
    probModalBody: document.getElementById('prob-modal-body'),

    iapOverlay: document.getElementById('iap-overlay'),
    btnCloseIap: document.getElementById('btn-close-iap'),
    iapBarTitle: document.getElementById('iap-bar-title'),
    iapGoldTicket: document.getElementById('iap-gold-ticket'),
    iapHeroImg: document.getElementById('iap-hero-img'),
    iapPackName: document.getElementById('iap-pack-name'),
    iapPackGems: document.getElementById('iap-pack-gems'),
    iapGoldPerks: document.getElementById('iap-gold-perks'),
    iapPackPrice: document.getElementById('iap-pack-price'),
    iapPayNote: document.getElementById('iap-pay-note'),
    btnIapCancel: document.getElementById('btn-iap-cancel'),
    btnIapConfirm: document.getElementById('btn-iap-confirm'),

    weeklyChampOverlay: document.getElementById('weekly-champ-overlay'),
    weeklyChampTitle: document.getElementById('weekly-champ-title'),
    weeklyChampWeek: document.getElementById('weekly-champ-week'),
    weeklyChampScore: document.getElementById('weekly-champ-score'),
    weeklyChampGems: document.getElementById('weekly-champ-gems'),
    weeklyChampFramePreview: document.getElementById('weekly-champ-frame-preview'),
    btnClaimWeeklyChamp: document.getElementById('btn-claim-weekly-champ'),

    scoreRoadOverlay: document.getElementById('score-road-overlay'),
    scoreRoadBestVal: document.getElementById('score-road-best-val'),
    scoreRoadTrack: document.getElementById('score-road-track'),
    btnScoreRoadClaimAll: document.getElementById('btn-score-road-claim-all'),
    btnCloseScoreRoad: document.getElementById('btn-close-score-road'),

    btnHomeSeasonPass: document.getElementById('btn-home-season-pass'),
    homePassFill: document.getElementById('home-pass-fill'),
    homePassLv: document.getElementById('home-pass-lv'),
    homePassDot: document.getElementById('home-pass-dot'),
    seasonPassOverlay: document.getElementById('season-pass-overlay'),
    btnSpBack: document.getElementById('btn-sp-back'),
    btnCloseSeasonPass: document.getElementById('btn-close-season-pass'),
    spHudGems: document.getElementById('sp-hud-gems'),
    spTierPill: document.getElementById('sp-tier-pill'),
    btnSpClaimAll: document.getElementById('btn-sp-claim-all'),
    spXpFill: document.getElementById('sp-xp-fill'),
    spXpText: document.getElementById('sp-xp-text'),
    btnSpSkipTier: document.getElementById('btn-sp-skip-tier'),
    btnBuyGoldPass: document.getElementById('btn-buy-gold-pass'),
    spGoldActivePill: document.getElementById('sp-gold-active-pill'),
    spSeasonTimer: document.getElementById('sp-season-timer'),
    btnSpTabRewards: document.getElementById('btn-sp-tab-rewards'),
    btnSpTabMissions: document.getElementById('btn-sp-tab-missions'),
    btnSpTabShowcase: document.getElementById('btn-sp-tab-showcase'),
    spMissionDot: document.getElementById('sp-mission-dot'),
    spRewardsPane: document.getElementById('sp-rewards-pane'),
    spMissionsPane: document.getElementById('sp-missions-pane'),
    spShowcasePane: document.getElementById('sp-showcase-pane'),
    btnSpRailPreview: document.getElementById('btn-sp-rail-preview'),
    spRailHeroAura: document.getElementById('sp-rail-hero-aura'),
    spRailHeroSprite: document.getElementById('sp-rail-hero-sprite'),
    spShowcaseCanvas: document.getElementById('sp-showcase-canvas'),
    btnSpScCinematic: document.getElementById('btn-sp-sc-cinematic'),
    spScModeCaption: document.getElementById('sp-sc-mode-caption'),
    spScLootGrid: document.getElementById('sp-sc-loot-grid'),
    btnSpScBuyGold: document.getElementById('btn-sp-sc-buy-gold'),
    spScOwnedBar: document.getElementById('sp-sc-owned-bar'),
    spScOwnedTxt: document.getElementById('sp-sc-owned-txt'),
    btnSpScGoRewards: document.getElementById('btn-sp-sc-go-rewards'),
    btnSpMsubDaily: document.getElementById('btn-sp-msub-daily'),
    btnSpMsubWeekly: document.getElementById('btn-sp-msub-weekly'),
    btnSpMsubGold: document.getElementById('btn-sp-msub-gold'),
    spMsubDotDaily: document.getElementById('sp-msub-dot-daily'),
    spMsubDotWeekly: document.getElementById('sp-msub-dot-weekly'),
    spMsubDotGold: document.getElementById('sp-msub-dot-gold'),
    btnSpMissionClaimAll: document.getElementById('btn-sp-mission-claim-all'),
    spMissionsBanner: document.getElementById('sp-missions-banner'),
    spGoldMissionUpsell: document.getElementById('sp-gold-mission-upsell'),
    spGoldUpsellTitle: document.getElementById('sp-gold-upsell-title'),
    spGoldUpsellSub: document.getElementById('sp-gold-upsell-sub'),
    btnSpGoldUpsellBuy: document.getElementById('btn-sp-gold-upsell-buy'),
    spMissionsList: document.getElementById('sp-missions-list'),
    spTrack: document.getElementById('sp-track'),
    spSkipOverlay: document.getElementById('sp-skip-overlay'),
    btnCloseSpSkip: document.getElementById('btn-close-sp-skip'),
    spSkipTierRange: document.getElementById('sp-skip-tier-range'),
    spSkipDesc: document.getElementById('sp-skip-desc'),
    spSkipBalance: document.getElementById('sp-skip-balance'),
    btnSpSkipCancel: document.getElementById('btn-sp-skip-cancel'),
    btnSpSkipConfirm: document.getElementById('btn-sp-skip-confirm'),
    spSkipConfirmTxt: document.getElementById('sp-skip-confirm-txt'),

    vaultOverlay: document.getElementById('vault-overlay'),
    vaultTotalPill: document.getElementById('vault-total-pill'),
    vaultTicketPill: document.getElementById('vault-ticket-pill'),
    btnVaultOpenAll: document.getElementById('btn-vault-open-all'),
    btnVaultGoGacha: document.getElementById('btn-vault-go-gacha'),
    vaultModalGrid: document.getElementById('vault-modal-grid'),
    btnCloseVault: document.getElementById('btn-close-vault'),

    vaultBatchOverlay: document.getElementById('vault-batch-overlay'),
    vaultBatchTitle: document.getElementById('vault-batch-title'),
    vaultBatchSummary: document.getElementById('vault-batch-summary'),
    vaultBatchGrid: document.getElementById('vault-batch-grid'),
    btnVaultBatchEquip: document.getElementById('btn-vault-batch-equip'),
    btnVaultBatchClose: document.getElementById('btn-vault-batch-close'),
    btnVaultBatchX: document.getElementById('btn-vault-batch-x'),

    gachaWishOverlay: document.getElementById('gacha-wish-overlay'),
    gachaWishCanvas: document.getElementById('gacha-wish-canvas'),
    gachaWishFlash: document.getElementById('gacha-wish-flash'),
    gachaWishBanner: document.getElementById('gacha-wish-banner'),
    btnGachaWishSkip: document.getElementById('btn-gacha-wish-skip'),

    gachaRevealOverlay: document.getElementById('gacha-reveal-overlay'),
    gachaRevealCanvas: document.getElementById('gacha-reveal-canvas'),
    gachaRevealFlash: document.getElementById('gacha-reveal-flash'),
    gachaRevealCounter: document.getElementById('gacha-reveal-counter'),
    btnGachaRevealSkip: document.getElementById('btn-gacha-reveal-skip'),
    gachaRevealTeaser: document.getElementById('gacha-reveal-teaser'),
    gachaRevealStage: document.getElementById('gacha-reveal-stage'),
    gachaRevealAura: document.getElementById('gacha-reveal-aura'),
    gachaRevealHero: document.getElementById('gacha-reveal-hero'),
    gachaRevealTier: document.getElementById('gacha-reveal-tier'),
    gachaRevealStatus: document.getElementById('gacha-reveal-status'),
    gachaRevealName: document.getElementById('gacha-reveal-name'),
    gachaRevealOwner: document.getElementById('gacha-reveal-owner'),
    gachaRevealQuote: document.getElementById('gacha-reveal-quote'),
    gachaRevealDesc: document.getElementById('gacha-reveal-desc'),
    gachaRevealHint: document.getElementById('gacha-reveal-hint'),

    gachaResultOverlay: document.getElementById('gacha-result-overlay'),
    gachaResTitle: document.getElementById('gacha-res-title'),
    gachaResMileage: document.getElementById('gacha-res-mileage'),
    gachaResGrid: document.getElementById('gacha-res-grid'),
    gachaResSummary: document.getElementById('gacha-res-summary'),
    btnGachaResEquip: document.getElementById('btn-gacha-res-equip'),
    btnGachaResAgain: document.getElementById('btn-gacha-res-again'),
    btnGachaResClose: document.getElementById('btn-gacha-res-close'),

    gachaHistoryOverlay: document.getElementById('gacha-history-overlay'),
    btnCloseGachaHistory: document.getElementById('btn-close-gacha-history'),
    gachaHistoryList: document.getElementById('gacha-history-list'),

    skinExchangeOverlay: document.getElementById('skin-exchange-overlay'),
    btnCloseSkinExchange: document.getElementById('btn-close-skin-exchange'),
    exchangeMileageVal: document.getElementById('exchange-mileage-val'),
    skinExchangeBody: document.getElementById('skin-exchange-body'),

    tutRunHud: document.getElementById('tut-run-hud'),
    tutRunStepPill: document.getElementById('tut-run-step-pill'),
    tutRunTitle: document.getElementById('tut-run-title'),
    tutRunSub: document.getElementById('tut-run-sub'),
    btnTutRunSkip: document.getElementById('btn-tut-run-skip'),
    tutRunActionCallout: document.getElementById('tut-run-action-callout'),
    tutRunDots: document.getElementById('tut-run-dots'),
    tutCompleteOverlay: document.getElementById('tut-complete-overlay'),
    tutCompleteReward: document.getElementById('tut-complete-reward'),
    btnTutDoneHome: document.getElementById('btn-tut-done-home'),
    btnTutDonePlay: document.getElementById('btn-tut-done-play'),

    globalToast: document.getElementById('global-toast')
  };

  const runCtx = el.runCanvas.getContext('2d', { alpha: false, desynchronized: true }) || el.runCanvas.getContext('2d');

  // ===================== HELPERS =====================
  function getCharDef(id) {
    return DATA.CHARACTERS.find((c) => c.id === id) || DATA.CHARACTERS[0];
  }

  function isCharUnlocked(id) {
    return save.unlockedChars.includes(id);
  }

  function getCharLevel(id) {
    return Math.max(1, Math.min(DATA.MAX_CHAR_LEVEL, (save.charLevels && save.charLevels[id]) || 1));
  }

  function getCharStats(charDef) {
    return DATA.getCharEffectiveStats(charDef, getCharLevel(charDef.id), save.unlockedChars.length);
  }

  function getMaxHp(charDef) {
    return getCharStats(charDef).maxHp;
  }

  function getEquippedSkin(charId) {
    const sid = save.equippedSkins && save.equippedSkins[charId];
    if (!sid || !save.unlockedSkins.includes(sid)) return null;
    return DATA.getSkinById(sid);
  }

  function getSkinAvatar(charDef, skinDef) {
    return (skinDef && skinDef.customAvatar) ? skinDef.customAvatar : charDef.avatar;
  }

  function getSkinFilter(skinDef) {
    if (!skinDef || skinDef.outfitColor) return '';
    return (skinDef.filter && skinDef.filter !== 'none') ? skinDef.filter : '';
  }

  function getCharAnimSpec(charDef, skinDef) {
    if (skinDef && skinDef.customAnimSkin) {
      return { skin: skinDef.customAnimSkin, frames: skinDef.customRunFrames || skinDef.customAnimFrames || 4 };
    }
    return { skin: charDef.animSkin || 'yellow', frames: charDef.runFrames || charDef.animFrames || 2 };
  }

  function getTotalBagChests() {
    const b = save.chestBag || {};
    return (b.wood || 0) + (b.silver || 0) + (b.gold || 0) + (b.diamond || 0);
  }

  function randInt(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
  }

  // ===================== CHEST & SKIN GACHA ENGINE (4 RARITIES · MILEAGE · TICKETS!) =====================
  function getSkinMileagePrice(sk) {
    if (!sk) return 5;
    if (typeof sk.mileagePrice === 'number' && sk.mileagePrice > 0) return sk.mileagePrice;
    const rar = DATA.SKIN_RARITIES[sk.rarity];
    return (rar && rar.mileagePrice) || 5;
  }

  function computeGachaCost(count) {
    const c = Math.max(1, Math.floor(count || 1));
    const tickets = Math.max(0, Math.floor(save.gachaTickets || 0));
    const gemPerPull = (DATA.SKIN_GACHA && DATA.SKIN_GACHA.gemCostPerPull) || 200;
    const useTickets = Math.min(tickets, c);
    const needGems = (c - useTickets) * gemPerPull;
    const canAfford = (save.gems || 0) >= needGems;
    return { count: c, useTickets, needGems, canAfford };
  }

  function rollOneGachaSkin() {
    const rates = (DATA.SKIN_GACHA && DATA.SKIN_GACHA.rates) || { rare: 74.7, epic: 20, legendary: 5, mythic: 0.3 };
    const order = ['rare', 'epic', 'legendary', 'mythic'];
    const totalW = order.reduce((s, k) => s + (rates[k] || 0), 0) || 100;
    const r = Math.random() * totalW;
    let acc = 0;
    let hitRarity = 'rare';
    for (const k of order) {
      acc += rates[k] || 0;
      if (r < acc) { hitRarity = k; break; }
    }

    let pool = DATA.SKINS.filter((s) => DATA.isPassSkinReleased(s) && s.rarity === hitRarity);
    if (pool.length === 0) {
      // Gracefully fall back to rare skins if an intermediate tier has no skins yet (Mythic stays strictly at its exact rate!)
      pool = DATA.SKINS.filter((s) => DATA.isPassSkinReleased(s) && s.rarity === 'rare');
      if (pool.length === 0) pool = DATA.SKINS.filter((s) => DATA.isPassSkinReleased(s));
    }
    const picked = pool[Math.floor(Math.random() * pool.length)];
    const alreadyOwned = save.unlockedSkins.includes(picked.id);
    const milGain = (DATA.SKIN_GACHA && typeof DATA.SKIN_GACHA.mileagePerPull === 'number')
      ? DATA.SKIN_GACHA.mileagePerPull
      : 0;
    let dupMileage = 0;
    if (!alreadyOwned) {
      save.unlockedSkins.push(picked.id);
    } else {
      // Duplicate skin awards +1 Mileage!
      dupMileage = (DATA.SKIN_GACHA && typeof DATA.SKIN_GACHA.dupMileageBonus === 'number')
        ? DATA.SKIN_GACHA.dupMileageBonus
        : 1;
    }

    save.mileage = (save.mileage || 0) + milGain + dupMileage;
    if (!Array.isArray(save.gachaHistory)) save.gachaHistory = [];
    save.gachaHistory.unshift({
      skinId: picked.id,
      name: picked.name,
      rarity: picked.rarity,
      isNew: !alreadyOwned,
      dupMileage,
      dupGold: 0,
      at: Date.now()
    });
    if (save.gachaHistory.length > 50) save.gachaHistory.length = 50;

    return { skin: picked, rarity: picked.rarity, isNew: !alreadyOwned, dupMileage, dupGold: 0, milGain };
  }

  // ===================== GENSHIN IMPACT STYLE SHOOTING STAR WISH ANIMATION =====================
  let activeWishAnim = null;
  let activeRevealAnim = null;

  const SKIN_REVEAL_QUOTES = {
    thunder_legendary: {
      teaser: '황금빛 뇌전이 하늘을 가른다...',
      quote: '"먹구름을 찢는 단 한 줄기 번개처럼, 폭풍의 끝까지 질주한다!"'
    },
    cyber_cyan_legendary: {
      teaser: '차가운 눈보라를 가르는 서리 질주가 시작된다...',
      quote: '"눈보라보다 빠른 프로스트 레이서 등장! 어떤 한파도 내가 먼저 돌파한다!"'
    },
    cyber_violet_legendary: {
      teaser: '보랏빛 수정의 빛이 미지의 길을 밝힌다...',
      quote: '"크리스탈의 빛을 따라 어떤 악천후도 돌파하는 전설의 헌터가 나타났다!"'
    },
    catgirl_hoodie: {
      teaser: '신화의 별빛이 부드럽게 내려앉는다...',
      quote: '"빗방울 사이를 사뿐히 뛰어넘는 핑크 냥이의 기적, 지금 시작할게 냥!"'
    },
    hades_mythic: {
      teaser: '명계의 보랏빛 불꽃이 타오른다...',
      quote: '"어둠과 보랏빛 불꽃이 길을 연다... 명계의 군주가 친히 강림했노라."'
    },
    ice_emperor_mythic: {
      teaser: '절대영도의 서리가 세상을 뒤덮는다...',
      quote: '"만년설의 냉기가 대지를 얼리리라. 얼음황제의 왕좌 앞에 경배하라!"'
    }
  };

  function revealHexToRgba(hex, alpha = 1) {
    const clean = String(hex || '#ffd43b').replace('#', '').trim();
    const full = clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean.padEnd(6, '0').slice(0, 6);
    const num = parseInt(full, 16);
    if (Number.isNaN(num)) return `rgba(255, 212, 59, ${alpha})`;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function finishSkinRevealCinematic(skipped = false) {
    if (!activeRevealAnim) return;
    const sess = activeRevealAnim;
    activeRevealAnim = null;
    if (sess.rafId) cancelAnimationFrame(sess.rafId);
    if (el.gachaRevealOverlay) {
      el.gachaRevealOverlay.classList.add('hidden');
      el.gachaRevealOverlay.classList.remove('phase-charge', 'phase-reveal', 'rar-legendary', 'rar-mythic');
    }
    if (el.gachaRevealStage) {
      el.gachaRevealStage.classList.remove('impact-shake');
    }
    if (el.gachaRevealFlash) {
      el.gachaRevealFlash.style.opacity = '0';
    }
    if (el.gachaRevealHint) {
      el.gachaRevealHint.classList.add('hidden');
    }
    if (skipped) {
      try { SFX.click(); } catch {}
    }
    if (typeof sess.onComplete === 'function') {
      sess.onComplete();
    }
  }

  function playSkinRevealCinematic(items, onComplete) {
    const queue = (Array.isArray(items) ? items : []).filter((x) => x && x.skin);
    if (queue.length === 0 || !el.gachaRevealOverlay || !el.gachaRevealCanvas) {
      if (typeof onComplete === 'function') onComplete();
      return;
    }
    if (activeRevealAnim && activeRevealAnim.rafId) {
      cancelAnimationFrame(activeRevealAnim.rafId);
      activeRevealAnim = null;
    }

    const sess = {
      queue,
      index: 0,
      onComplete,
      rafId: 0,
      revealed: false,
      startMs: 0,
      revealMs: 0,
      triggerReveal: null,
      advance: null
    };
    activeRevealAnim = sess;

    const canvas = el.gachaRevealCanvas;
    const isMob = Boolean(Renderer && Renderer.IS_MOBILE);
    const dpr = isMob ? Math.min(1.5, window.devicePixelRatio || 1) : Math.min(2, window.devicePixelRatio || 1);

    function drawRevealStar(ctx, x, y, outerR, innerR, color, alpha, rot = 0) {
      if (alpha <= 0.01) return;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const rad = i % 2 === 0 ? outerR : innerR;
        const ang = (i * Math.PI) / 4;
        const px = Math.cos(ang) * rad;
        const py = Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    function drawLightningBolt(ctx, x1, y1, x2, y2, color, alpha, width = 3) {
      if (alpha <= 0.02) return;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = color;
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      const segs = 6;
      for (let i = 1; i < segs; i++) {
        const f = i / segs;
        const jx = (Math.random() - 0.5) * 34;
        const jy = (Math.random() - 0.5) * 34;
        ctx.lineTo(x1 + (x2 - x1) * f + jx, y1 + (y2 - y1) * f + jy);
      }
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    }

    function startItem(idx) {
      if (activeRevealAnim !== sess) return;
      if (sess.rafId) {
        cancelAnimationFrame(sess.rafId);
        sess.rafId = 0;
      }
      if (idx >= sess.queue.length) {
        finishSkinRevealCinematic(false);
        return;
      }

      sess.index = idx;
      sess.revealed = false;
      sess.startMs = performance.now();
      sess.revealMs = 0;

      const entry = sess.queue[idx];
      const sk = entry.skin;
      const isMythic = (entry.rarity || sk.rarity) === 'mythic';
      const ownerChar = getCharDef(sk.charId);
      const glowHex = sk.glow || (isMythic ? '#ff2b45' : '#ffd43b');
      const trailCols = Array.isArray(sk.trail) && sk.trail.length > 0
        ? sk.trail
        : (isMythic ? ['#ff2644', '#ff8c42', '#ffe07d', '#ff3b82', '#6ce8ff'] : ['#ffe857', '#ff9d14', '#ffffff']);
      const copyDef = SKIN_REVEAL_QUOTES[sk.id] || {
        teaser: isMythic ? '신화의 강림이 시작된다...' : '전설의 기운이 깨어난다...',
        quote: isMythic
          ? `"시공을 넘어 찬란한 신화의 빛과 함께 ${sk.name} 강림!"`
          : `"눈부신 황금빛 섬광과 함께 전설의 ${sk.name} 등장!"`
      };

      // Preload live running frames & custom aura frames
      const revealSprVer = sk.customAnimSkin ? getCharSpriteVer(sk.customAnimSkin) : ASSET_VER;
      const runUrls = sk.customAnimSkin
        ? Array.from({ length: Math.max(1, sk.customRunFrames || 4) }, (_, f) => `assets/chars/${sk.customAnimSkin}_run_${f}.png?v=${revealSprVer}`)
        : [getSkinAvatar(ownerChar, sk)];
      runUrls.forEach((src) => { const im = new Image(); im.src = src; });

      const auraUrls = sk.customAuraPrefix
        ? Array.from({ length: Math.max(1, sk.customAuraFrames || 6) }, (_, f) => `assets/chars/${sk.customAuraPrefix}_${f}.png?v=${revealSprVer}`)
        : [];
      auraUrls.forEach((src) => { const im = new Image(); im.src = src; });

      // Configure overlay theme & DOM content
      el.gachaRevealOverlay.style.setProperty('--grv-glow', glowHex);
      el.gachaRevealOverlay.style.setProperty('--grv-glow-soft', revealHexToRgba(glowHex, 0.54));
      el.gachaRevealOverlay.classList.remove('hidden', 'phase-charge', 'phase-reveal', 'rar-legendary', 'rar-mythic');
      void el.gachaRevealOverlay.offsetWidth;
      el.gachaRevealOverlay.classList.add(isMythic ? 'rar-mythic' : 'rar-legendary', 'phase-charge');

      if (el.gachaRevealCounter) {
        if (sess.queue.length > 1) {
          el.gachaRevealCounter.textContent = `${idx + 1} / ${sess.queue.length}`;
          el.gachaRevealCounter.classList.remove('hidden');
        } else {
          el.gachaRevealCounter.classList.add('hidden');
        }
      }
      if (el.gachaRevealTeaser) {
        el.gachaRevealTeaser.textContent = copyDef.teaser;
      }
      if (el.gachaRevealStage) {
        el.gachaRevealStage.classList.remove('impact-shake');
      }
      if (el.gachaRevealHero) {
        el.gachaRevealHero.src = runUrls[0];
        el.gachaRevealHero.alt = sk.name;
      }
      if (el.gachaRevealAura) {
        if (auraUrls.length > 0) {
          el.gachaRevealAura.src = auraUrls[0];
          el.gachaRevealAura.classList.remove('hidden');
        } else {
          el.gachaRevealAura.classList.add('hidden');
        }
      }
      if (el.gachaRevealTier) {
        const starSvg = isMythic
          ? '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M10 1.2l2.4 5.4 5.8.6-4.4 3.9 1.3 5.7L10 13.8l-5.1 3 1.3-5.7-4.4-3.9 5.8-.6z" fill="#fff6b8" stroke="#360552" stroke-width="1.2"/></svg>'
          : '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M10 1.5l2.3 5.7 5.7 2.3-5.7 2.3-2.3 5.7-2.3-5.7-5.7-2.3 5.7-2.3z" fill="#fffbe0" stroke="#472100" stroke-width="1.1"/></svg>';
        el.gachaRevealTier.innerHTML = `${starSvg}<span>${isMythic ? 'MYTHIC · 신화 스킨' : 'LEGENDARY · 전설 스킨'}</span>`;
      }
      if (el.gachaRevealStatus) {
        const dupMil = typeof entry.dupMileage === 'number' ? entry.dupMileage : 1;
        if (entry.previewLabel) {
          el.gachaRevealStatus.textContent = entry.previewLabel;
          el.gachaRevealStatus.className = 'grv-status-pill';
        } else if (entry.isNew === false) {
          el.gachaRevealStatus.textContent = `중복 +${dupMil}M`;
          el.gachaRevealStatus.className = 'grv-status-pill dup';
        } else {
          el.gachaRevealStatus.textContent = 'NEW 획득';
          el.gachaRevealStatus.className = 'grv-status-pill';
        }
      }
      if (el.gachaRevealName) {
        el.gachaRevealName.textContent = sk.name;
      }
      if (el.gachaRevealOwner) {
        el.gachaRevealOwner.textContent = `${ownerChar.name} 전용 ${isMythic ? '신화' : '전설'} 스킨`;
      }
      if (el.gachaRevealQuote) {
        el.gachaRevealQuote.textContent = copyDef.quote;
      }
      if (el.gachaRevealDesc) {
        el.gachaRevealDesc.textContent = sk.desc || '';
      }
      if (el.gachaRevealHint) {
        el.gachaRevealHint.textContent = idx + 1 < sess.queue.length
          ? `화면을 터치하여 다음 스킨 보기 (${idx + 1}/${sess.queue.length})`
          : '화면을 터치하여 계속';
        el.gachaRevealHint.classList.add('hidden');
      }
      if (el.gachaRevealFlash) {
        el.gachaRevealFlash.style.background = isMythic
          ? 'radial-gradient(circle at center, #ffffff 0%, #f8c7ff 48%, #c94aff 100%)'
          : 'radial-gradient(circle at center, #ffffff 0%, #fff4b8 54%, #ffc832 100%)';
        el.gachaRevealFlash.style.opacity = '0';
      }

      let W = Math.max(320, el.gachaRevealOverlay.clientWidth || window.innerWidth || 960);
      let H = Math.max(240, el.gachaRevealOverlay.clientHeight || window.innerHeight || 540);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      const ctx = canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');

      const bgStars = Array.from({ length: isMob ? 55 : 95 }, () => ({
        x: Math.random() * W,
        y: Math.random() * H,
        r: 0.7 + Math.random() * 2.0,
        phase: Math.random() * Math.PI * 2,
        spd: 2.0 + Math.random() * 3.8,
        cross: Math.random() < 0.2
      }));

      // Inward-converging charge particles
      const chargeMotes = Array.from({ length: isMob ? 34 : 52 }, () => ({
        ang: Math.random() * Math.PI * 2,
        dist: 0.45 + Math.random() * 0.72,
        spd: 0.75 + Math.random() * 1.15,
        len: 14 + Math.random() * 28,
        color: trailCols[Math.floor(Math.random() * trailCols.length)]
      }));

      // Continuous rising mystical embers during showcase
      const embers = Array.from({ length: isMob ? 26 : 44 }, () => ({
        x: Math.random() * W,
        y: H + Math.random() * H * 0.45,
        vx: (Math.random() - 0.5) * 44,
        vy: -(70 + Math.random() * 145),
        size: 2.2 + Math.random() * 4.4,
        phase: Math.random() * Math.PI * 2,
        color: Math.random() < 0.35 ? '#ffffff' : trailCols[Math.floor(Math.random() * trailCols.length)]
      }));

      const burstParts = [];
      let lightningTargets = [];
      let hintShown = false;
      let lastRunIdx = 0;
      let lastAuraIdx = 0;
      const CHARGE_T = 0.88;

      function getFocusCenter(revealedNow) {
        const isPortrait = H > W && W < 740;
        if (!revealedNow) return { x: W * 0.5, y: H * 0.5 };
        if (isPortrait) return { x: W * 0.5, y: H * 0.32 };
        return { x: W * 0.33, y: H * 0.5 };
      }

      function triggerReveal(nowMs) {
        if (sess.revealed || activeRevealAnim !== sess) return;
        sess.revealed = true;
        sess.revealMs = nowMs;

        el.gachaRevealOverlay.classList.remove('phase-charge');
        el.gachaRevealOverlay.classList.add('phase-reveal');
        if (el.gachaRevealStage) {
          el.gachaRevealStage.classList.remove('impact-shake');
          void el.gachaRevealStage.offsetWidth;
          el.gachaRevealStage.classList.add('impact-shake');
        }

        try { SFX.skinRevealDrop(isMythic); } catch {}
        try {
          if (navigator.vibrate) navigator.vibrate(isMythic ? [45, 30, 80] : [35, 25, 55]);
        } catch {}

        const fc = getFocusCenter(true);
        const burstCount = isMob ? 56 : 92;
        for (let i = 0; i < burstCount; i++) {
          const ang = (Math.PI * 2 * i) / burstCount + (Math.random() - 0.5) * 0.24;
          const spd = 160 + Math.random() * (isMythic ? 640 : 540);
          burstParts.push({
            x: fc.x,
            y: fc.y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            size: 3 + Math.random() * 8.5,
            rot: Math.random() * Math.PI * 2,
            vr: (Math.random() - 0.5) * 7,
            isStar: Math.random() < 0.55,
            color: i % 4 === 0 ? '#ffffff' : trailCols[i % trailCols.length]
          });
        }
        if (isMythic) {
          const maxR = Math.hypot(W, H) * 0.58;
          lightningTargets = Array.from({ length: 8 }, (_, li) => {
            const ang = (Math.PI * 2 * li) / 8 + (Math.random() - 0.5) * 0.35;
            const len = maxR * (0.55 + Math.random() * 0.42);
            return { x: fc.x + Math.cos(ang) * len, y: fc.y + Math.sin(ang) * len, col: li % 2 === 0 ? '#f6b8ff' : glowHex };
          });
        }
      }

      sess.triggerReveal = () => triggerReveal(performance.now());
      sess.advance = () => startItem(idx + 1);

      try { SFX.skinRevealCharge(isMythic); } catch {}

      let lastRevealMs = performance.now();
      function frame(nowMs) {
        if (activeRevealAnim !== sess || sess.index !== idx) return;
        const frameDt = Math.max(0.001, Math.min(0.05, (nowMs - lastRevealMs) / 1000));
        lastRevealMs = nowMs;
        const t = (nowMs - sess.startMs) / 1000;

        if (!sess.revealed && t >= CHARGE_T) {
          triggerReveal(nowMs);
        }

        const dtRev = sess.revealed ? (nowMs - sess.revealMs) / 1000 : 0;

        // Live animated sprite & custom aura frames after reveal
        if (sess.revealed) {
          if (runUrls.length > 1 && el.gachaRevealHero) {
            const nextRunIdx = Math.floor(dtRev * 10.5) % runUrls.length;
            if (nextRunIdx !== lastRunIdx) {
              lastRunIdx = nextRunIdx;
              el.gachaRevealHero.src = runUrls[nextRunIdx];
            }
          }
          if (auraUrls.length > 1 && el.gachaRevealAura) {
            const nextAuraIdx = Math.floor(dtRev * 9.5) % auraUrls.length;
            if (nextAuraIdx !== lastAuraIdx) {
              lastAuraIdx = nextAuraIdx;
              el.gachaRevealAura.src = auraUrls[nextAuraIdx];
            }
          }
          if (!hintShown && dtRev >= 0.48 && el.gachaRevealHint) {
            hintShown = true;
            el.gachaRevealHint.classList.remove('hidden');
          }
        }

        // Flash envelope
        if (el.gachaRevealFlash) {
          if (sess.revealed && dtRev < 0.46) {
            const fAlpha = Math.pow(Math.max(0, 1 - dtRev / 0.46), 1.65) * 0.96;
            el.gachaRevealFlash.style.opacity = fAlpha.toFixed(3);
          } else {
            el.gachaRevealFlash.style.opacity = '0';
          }
        }

        const curW = Math.max(320, el.gachaRevealOverlay.clientWidth || window.innerWidth || 960);
        const curH = Math.max(240, el.gachaRevealOverlay.clientHeight || window.innerHeight || 540);
        if (curW !== W || curH !== H) {
          W = curW;
          H = curH;
          canvas.width = Math.round(W * dpr);
          canvas.height = Math.round(H * dpr);
        }

        const fc = getFocusCenter(sess.revealed);
        const maxRad = Math.hypot(W, H) * 0.72;

        ctx.save();
        ctx.scale(dpr, dpr);

        // 1. Dramatic Celestial Backdrop
        const bgGrad = ctx.createRadialGradient(fc.x, fc.y, 12, fc.x, fc.y, maxRad);
        if (isMythic) {
          bgGrad.addColorStop(0, sess.revealed ? '#4b118a' : '#26084a');
          bgGrad.addColorStop(0.38, sess.revealed ? '#230647' : '#120329');
          bgGrad.addColorStop(0.76, '#0b021c');
          bgGrad.addColorStop(1, '#04010c');
        } else {
          bgGrad.addColorStop(0, sess.revealed ? '#6e3806' : '#331904');
          bgGrad.addColorStop(0.38, sess.revealed ? '#2f1404' : '#170a04');
          bgGrad.addColorStop(0.76, '#0d0618');
          bgGrad.addColorStop(1, '#04020a');
        }
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);

        // Twinkling ambient cosmos stars
        for (let i = 0; i < bgStars.length; i++) {
          const st = bgStars[i];
          const tw = 0.28 + 0.72 * Math.abs(Math.sin(t * st.spd + st.phase));
          if (st.cross) {
            drawRevealStar(ctx, st.x, st.y, st.r * 3.1, st.r * 0.7, '#ffffff', tw * 0.78, t * 0.5);
          } else {
            ctx.fillStyle = `rgba(255, 248, 255, ${(tw * 0.65).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        if (!sess.revealed) {
          // 2A. Charge Phase: converging energy streaks & tightening magic rings
          const cp = Math.min(1, t / CHARGE_T);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';

          const coreR = 70 + cp * 135;
          const coreGrad = ctx.createRadialGradient(fc.x, fc.y, 4, fc.x, fc.y, coreR);
          coreGrad.addColorStop(0, revealHexToRgba(glowHex, 0.72 * (0.4 + 0.6 * cp)));
          coreGrad.addColorStop(0.5, revealHexToRgba(trailCols[0], 0.34 * cp));
          coreGrad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = coreGrad;
          ctx.fillRect(0, 0, W, H);

          // Converging speed streaks
          for (let i = 0; i < chargeMotes.length; i++) {
            const cm = chargeMotes[i];
            const distFrac = Math.max(0.02, ((cm.dist - t * cm.spd * 0.85) % 1 + 1) % 1);
            const rOuter = distFrac * maxRad * 0.78;
            const rInner = Math.max(12, rOuter - cm.len * (0.7 + cp));
            const x1 = fc.x + Math.cos(cm.ang + t * 0.65) * rOuter;
            const y1 = fc.y + Math.sin(cm.ang + t * 0.65) * rOuter;
            const x2 = fc.x + Math.cos(cm.ang + t * 0.65) * rInner;
            const y2 = fc.y + Math.sin(cm.ang + t * 0.65) * rInner;
            ctx.strokeStyle = cm.color;
            ctx.globalAlpha = (1 - distFrac) * 0.86;
            ctx.lineWidth = 1.6 + (1 - distFrac) * 2.8;
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
          }

          // Tightening magic halo ring
          const ringR = (1 - cp * 0.42) * Math.min(W, H) * 0.38;
          ctx.strokeStyle = glowHex;
          ctx.globalAlpha = 0.55 + cp * 0.4;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(fc.x, fc.y, ringR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        } else {
          // 2B. Cookie Run Reveal Showcase: Spinning Sunburst God-Rays + Diagonal Speed Ribbons + Aurora + Embers!
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';

          // Iconic rotating Cookie Run sunburst god-rays
          const rayCount = isMythic ? 20 : 16;
          const rayRot = dtRev * (isMythic ? 0.24 : 0.19);
          for (let i = 0; i < rayCount; i++) {
            const a0 = rayRot + (i * Math.PI * 2) / rayCount;
            const spread = (Math.PI / rayCount) * (i % 2 === 0 ? 0.58 : 0.34);
            const rGrad = ctx.createRadialGradient(fc.x, fc.y, 8, fc.x, fc.y, maxRad);
            const colA = i % 2 === 0 ? glowHex : trailCols[i % trailCols.length];
            rGrad.addColorStop(0, revealHexToRgba('#ffffff', 0.42));
            rGrad.addColorStop(0.24, revealHexToRgba(colA, isMythic ? 0.32 : 0.28));
            rGrad.addColorStop(0.72, revealHexToRgba(colA, 0.06));
            rGrad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = rGrad;
            ctx.beginPath();
            ctx.moveTo(fc.x, fc.y);
            ctx.arc(fc.x, fc.y, maxRad, a0 - spread, a0 + spread);
            ctx.closePath();
            ctx.fill();
          }

          // Dynamic diagonal comic speed ribbons across backdrop
          ctx.save();
          ctx.translate(W * 0.5, H * 0.5);
          ctx.rotate(-0.24);
          for (let ri = 0; ri < 4; ri++) {
            const ry = (ri - 1.5) * (H * 0.22);
            const rxOff = ((dtRev * (160 + ri * 45) + ri * 240) % (W * 1.6)) - W * 0.8;
            const ribGrad = ctx.createLinearGradient(rxOff - 240, ry, rxOff + 240, ry);
            const ribCol = trailCols[ri % trailCols.length];
            ribGrad.addColorStop(0, 'rgba(0,0,0,0)');
            ribGrad.addColorStop(0.5, revealHexToRgba(ribCol, isMythic ? 0.18 : 0.15));
            ribGrad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = ribGrad;
            ctx.fillRect(rxOff - 240, ry - (10 + ri * 4), 480, 20 + ri * 8);
          }
          ctx.restore();

          // Luminous aura bloom behind hero
          const bloomR = Math.min(W, H) * (0.44 + Math.sin(dtRev * 3.2) * 0.03);
          const bloom = ctx.createRadialGradient(fc.x, fc.y, 6, fc.x, fc.y, bloomR);
          bloom.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
          bloom.addColorStop(0.28, revealHexToRgba(glowHex, 0.58));
          bloom.addColorStop(0.65, revealHexToRgba(trailCols[0], 0.18));
          bloom.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = bloom;
          ctx.fillRect(0, 0, W, H);

          // Mythic iridescent aurora halo ring
          if (isMythic) {
            const auraR = Math.min(W, H) * 0.30 + Math.sin(dtRev * 2.8) * 6;
            const ringGrad = ctx.createLinearGradient(fc.x - auraR, fc.y - auraR, fc.x + auraR, fc.y + auraR);
            ringGrad.addColorStop(0, '#ff62cc');
            ringGrad.addColorStop(0.35, '#ffe46b');
            ringGrad.addColorStop(0.7, '#75ebff');
            ringGrad.addColorStop(1, '#c55bff');
            ctx.strokeStyle = ringGrad;
            ctx.globalAlpha = 0.44;
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.arc(fc.x, fc.y, auraR, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Staggered impact shockwave rings (first 0.9s after slam)
          if (dtRev < 0.95) {
            const ringCols = isMythic ? [glowHex, '#ff7ae2', '#ffe975'] : [glowHex, '#fff4b8', '#ff9b1c'];
            for (let ri = 0; ri < 3; ri++) {
              const rp = (dtRev - ri * 0.08) / 0.72;
              if (rp <= 0 || rp >= 1) continue;
              const rad = 26 + Math.pow(rp, 0.68) * maxRad * 0.85;
              ctx.strokeStyle = ringCols[ri];
              ctx.globalAlpha = (1 - rp) * 0.88;
              ctx.lineWidth = (1 - rp) * 12 + 1.5;
              ctx.beginPath();
              ctx.arc(fc.x, fc.y, rad, 0, Math.PI * 2);
              ctx.stroke();
            }
          }

          // Mythic impact crackling lightning arcs (first 0.48s)
          if (isMythic && dtRev < 0.48 && lightningTargets.length > 0) {
            const lAlpha = Math.max(0, 1 - dtRev / 0.48) * 0.85;
            for (let li = 0; li < lightningTargets.length; li++) {
              const lt = lightningTargets[li];
              drawLightningBolt(ctx, fc.x, fc.y, lt.x, lt.y, lt.col, lAlpha, 2.6);
            }
          }

          // Explosive radial burst particles
          if (dtRev < 1.35) {
            const damp = Math.pow(0.90, dtRev * 18);
            const alphaBase = Math.max(0, 1 - dtRev / 1.32);
            for (let i = 0; i < burstParts.length; i++) {
              const bp = burstParts[i];
              const px = bp.x + bp.vx * dtRev * (0.48 + 0.52 * damp);
              const py = bp.y + bp.vy * dtRev * (0.48 + 0.52 * damp);
              if (bp.isStar) {
                drawRevealStar(ctx, px, py, bp.size * (0.9 + alphaBase), bp.size * 0.34, bp.color, alphaBase, bp.rot + dtRev * bp.vr);
              } else {
                ctx.globalAlpha = alphaBase * 0.92;
                ctx.fillStyle = bp.color;
                ctx.beginPath();
                ctx.arc(px, py, bp.size * 0.48, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }

          // Continuous rising violet/gold mystical embers along the bottom
          for (let i = 0; i < embers.length; i++) {
            const em = embers[i];
            em.y += em.vy * frameDt;
            em.x += (em.vx + Math.sin(t * 2.5 + em.phase) * 28) * frameDt;
            if (em.y < -20) {
              em.y = H + 12 + Math.random() * 40;
              em.x = Math.random() * W;
            }
            const yFrac = Math.max(0, Math.min(1, em.y / H));
            const eAlpha = Math.sin(yFrac * Math.PI) * 0.85;
            drawRevealStar(ctx, em.x, em.y, em.size * 1.9, em.size * 0.52, em.color, eAlpha, t * 2 + em.phase);
          }

          ctx.restore();
        }

        ctx.restore();
        sess.rafId = requestAnimationFrame(frame);
      }

      sess.rafId = requestAnimationFrame(frame);
    }

    startItem(0);
  }

  function handleSkinRevealTap() {
    if (!activeRevealAnim) return;
    const sess = activeRevealAnim;
    const nowMs = performance.now();
    if (!sess.revealed) {
      if ((nowMs - sess.startMs) >= 200 && typeof sess.triggerReveal === 'function') {
        sess.triggerReveal();
      }
      return;
    }
    if ((nowMs - sess.revealMs) >= 450 && typeof sess.advance === 'function') {
      try { SFX.click(); } catch {}
      sess.advance();
    }
  }

  function finishActiveWishAnimation(skipped = false) {
    if (!activeWishAnim) return;
    const sess = activeWishAnim;
    activeWishAnim = null;
    if (sess.rafId) cancelAnimationFrame(sess.rafId);
    if (el.gachaWishOverlay) el.gachaWishOverlay.classList.add('hidden');
    if (el.gachaWishBanner) {
      el.gachaWishBanner.classList.add('hidden');
      el.gachaWishBanner.className = 'gacha-wish-banner hidden';
    }
    if (el.gachaWishFlash) {
      el.gachaWishFlash.style.opacity = '0';
    }
    if (skipped) {
      try { SFX.click(); } catch {}
      const hasBig = sess.results.some((x) => x.rarity === 'mythic' || x.rarity === 'legendary' || x.isNew);
      if (hasBig) SFX.chestJackpot();
      else SFX.chestOpen();
      showGachaResultModal(sess.results, sess.count);
      return;
    }
    const rarOrder = { legendary: 1, mythic: 2 };
    const showcasePulls = sess.results
      .filter((x) => x && (x.rarity === 'legendary' || x.rarity === 'mythic'))
      .sort((a, b) => (rarOrder[a.rarity] || 0) - (rarOrder[b.rarity] || 0));
    if (showcasePulls.length > 0 && el.gachaRevealOverlay && el.gachaRevealCanvas) {
      playSkinRevealCinematic(showcasePulls, () => showGachaResultModal(sess.results, sess.count));
      return;
    }
    showGachaResultModal(sess.results, sess.count);
  }

  function playGachaWishAnimation(results, count) {
    if (!el.gachaWishOverlay || !el.gachaWishCanvas) {
      showGachaResultModal(results, count);
      return;
    }
    if (activeWishAnim && activeWishAnim.rafId) {
      cancelAnimationFrame(activeWishAnim.rafId);
    }

    const rarRank = { rare: 1, epic: 2, legendary: 3, mythic: 4 };
    let bestRarity = 'rare';
    results.forEach((r) => {
      if ((rarRank[r.rarity] || 1) > (rarRank[bestRarity] || 1)) bestRarity = r.rarity;
    });

    const PALETTES = {
      rare:      { main: '#4ad8ff', trail: '#1b88ff', alt: '#b3f2ff', flash: 'rgba(180, 240, 255, 0.92)', label: '희귀 스킨 소환!' },
      epic:      { main: '#d27bff', trail: '#8a35ff', alt: '#f5c7ff', flash: 'rgba(232, 196, 255, 0.94)', label: '영웅 스킨 출현!' },
      legendary: { main: '#ffd545', trail: '#ff9614', alt: '#fff5b3', flash: 'rgba(255, 244, 196, 0.97)', label: '전설 스킨 강림!' },
      mythic:    { main: '#ff2644', trail: '#a80822', alt: '#ffd96b', flash: 'rgba(255, 224, 230, 0.98)', label: '신화 MYTHIC 스킨 강림!!' }
    };
    const initPal = PALETTES.rare;
    const targetPal = PALETTES[bestRarity] || PALETTES.rare;

    el.gachaWishOverlay.classList.remove('hidden');
    if (el.gachaWishFlash) {
      el.gachaWishFlash.style.background = targetPal.flash;
      el.gachaWishFlash.style.opacity = '0';
    }
    if (el.gachaWishBanner) {
      el.gachaWishBanner.textContent = targetPal.label;
      el.gachaWishBanner.className = `gacha-wish-banner rar-${bestRarity} hidden`;
    }

    const canvas = el.gachaWishCanvas;
    const isMobWish = Boolean(Renderer && Renderer.IS_MOBILE);
    const dpr = isMobWish ? Math.min(1.5, window.devicePixelRatio || 1) : Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(320, el.gachaWishOverlay.clientWidth || window.innerWidth || 960);
    const H = Math.max(240, el.gachaWishOverlay.clientHeight || window.innerHeight || 540);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');

    // Background twinkling cosmos + soft horizon clouds
    const bgStars = Array.from({ length: isMobWish ? 68 : 110 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H * 0.92,
      r: 0.7 + Math.random() * 1.9,
      phase: Math.random() * Math.PI * 2,
      spd: 2.2 + Math.random() * 3.8,
      cross: Math.random() < 0.14
    }));

    const clouds = Array.from({ length: 9 }, (_, i) => ({
      x: (i / 8) * W * 1.15 - W * 0.08,
      y: H * (0.83 + (i % 3) * 0.045),
      rx: W * (0.14 + (i % 3) * 0.04),
      ry: H * (0.08 + (i % 2) * 0.03),
      drift: (i % 2 === 0 ? 1 : -1) * (10 + (i % 4) * 4)
    }));

    // Lead meteor Bezier control points (upper-left -> high sky arc -> center impact!)
    const p0 = { x: W * 0.07, y: H * 0.16 };
    const p1 = { x: W * 0.44, y: H * 0.03 };
    const p2 = { x: W * 0.76, y: H * 0.24 };
    const p3 = { x: W * 0.50, y: H * 0.53 };

    function evalCubic(a, b, c, d, u) {
      const m = 1 - u;
      return {
        x: m * m * m * a.x + 3 * m * m * u * b.x + 3 * m * u * u * c.x + u * u * u * d.x,
        y: m * m * m * a.y + 3 * m * m * u * b.y + 3 * m * u * u * c.y + u * u * u * d.y
      };
    }

    // Companion shooting stars for 10-pull meteor shower!
    const companions = [];
    if (count > 1) {
      for (let i = 1; i < Math.min(results.length, 10); i++) {
        const pal = PALETTES[results[i].rarity] || PALETTES.rare;
        const spreadY = ((i % 2 === 0 ? 1 : -1) * (0.035 + (i * 0.011))) * H;
        const spreadX = ((i - 5) * 0.025) * W;
        companions.push({
          delay: 0.08 + i * 0.055,
          pal,
          ox: spreadX,
          oy: spreadY,
          trail: []
        });
      }
    }

    const leadTrail = [];
    const trailSparks = [];
    const burstSparks = [];

    function drawFourPointStar(cx, cy, outerR, innerR, color, alpha, rot = 0) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const rad = i % 2 === 0 ? outerR : innerR;
        const ang = (i * Math.PI) / 4;
        const px = Math.cos(ang) * rad;
        const py = Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    const SHIFT_T = 0.82;
    const IMPACT_T = 1.72;
    const END_T = 2.62;
    const startMs = performance.now();
    let shiftedSfx = false;
    let impactSfx = false;
    let bannerShown = false;

    const sess = { results, count, rafId: 0 };
    activeWishAnim = sess;

    try { SFX.wishLaunch(); } catch {}

    let lastWishMs = startMs;
    function frame(nowMs) {
      if (activeWishAnim !== sess) return;
      const frameDt = Math.max(0.001, Math.min(0.05, (nowMs - lastWishMs) / 1000));
      lastWishMs = nowMs;
      const t = (nowMs - startMs) / 1000;
      if (t >= END_T) {
        finishActiveWishAnimation(false);
        return;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // 1. Deep Genshin Twilight-to-Cosmos Night Sky
      const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
      skyGrad.addColorStop(0, '#020616');
      skyGrad.addColorStop(0.42, '#081438');
      skyGrad.addColorStop(0.78, '#162b63');
      skyGrad.addColorStop(1, '#2a4180');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, W, H);

      // Soft Diagonal Milky Way Band
      ctx.save();
      ctx.translate(W * 0.5, H * 0.36);
      ctx.rotate(-0.28);
      const milky = ctx.createRadialGradient(0, 0, 10, 0, 0, W * 0.56);
      milky.addColorStop(0, 'rgba(130, 180, 255, 0.22)');
      milky.addColorStop(0.45, 'rgba(128, 92, 224, 0.12)');
      milky.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = milky;
      ctx.fillRect(-W * 0.7, -H * 0.3, W * 1.4, H * 0.6);
      ctx.restore();

      // Twinkling Cosmic Stars
      for (let i = 0; i < bgStars.length; i++) {
        const s = bgStars[i];
        const tw = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(t * s.spd + s.phase));
        ctx.fillStyle = `rgba(235, 246, 255, ${tw.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
        if (s.cross && tw > 0.72) {
          drawFourPointStar(s.x, s.y, s.r * 4.5, s.r * 0.7, '#ffffff', tw * 0.65);
        }
      }

      // Soft Horizon Sea of Clouds (Genshin Signature Sky!)
      for (let i = 0; i < clouds.length; i++) {
        const cl = clouds[i];
        const cx = cl.x + cl.drift * t;
        const cg = ctx.createRadialGradient(cx, cl.y, 4, cx, cl.y, cl.rx);
        cg.addColorStop(0, 'rgba(154, 198, 255, 0.22)');
        cg.addColorStop(0.55, 'rgba(72, 118, 206, 0.14)');
        cg.addColorStop(1, 'rgba(20, 40, 96, 0)');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.ellipse(cx, cl.y, cl.rx, cl.ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Trigger Mid-Air Rarity Color Shift!
      if (t >= SHIFT_T && !shiftedSfx) {
        shiftedSfx = true;
        try { SFX.wishColorShift(bestRarity); } catch {}
      }

      const shifted = t >= SHIFT_T;
      const curPal = shifted ? targetPal : initPal;

      // 2. Phase A: Shooting Star Meteor Flight (0 -> IMPACT_T)
      if (t < IMPACT_T) {
        const rawU = Math.max(0, Math.min(1, t / IMPACT_T));
        // Smooth launch -> graceful zenith hang -> blazing dive acceleration!
        const easedU = rawU < 0.5
          ? 2 * rawU * rawU * 0.75 + rawU * 0.25
          : 0.5 + Math.pow((rawU - 0.5) * 2, 1.45) * 0.5;
        const head = evalCubic(p0, p1, p2, p3, Math.min(1, easedU));
        leadTrail.push({ x: head.x, y: head.y, pal: curPal });
        if (leadTrail.length > 34) leadTrail.shift();

        // Spawn glittering stardust along the meteor path
        const sparkCount = shifted && (bestRarity === 'mythic' || bestRarity === 'legendary') ? 4 : 2;
        for (let k = 0; k < sparkCount; k++) {
          trailSparks.push({
            x: head.x + (Math.random() - 0.5) * 18,
            y: head.y + (Math.random() - 0.5) * 18,
            vx: (Math.random() - 0.5) * 65,
            vy: (Math.random() - 0.5) * 65 + 14,
            life: 0.45 + Math.random() * 0.45,
            maxLife: 0.9,
            size: 2.2 + Math.random() * 3.6,
            color: (shifted && bestRarity === 'mythic' && Math.random() < 0.45) ? targetPal.alt : curPal.main
          });
        }

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';

        // Companion 10-Pull Shooting Stars
        for (let ci = 0; ci < companions.length; ci++) {
          const cp = companions[ci];
          const cu = (t - cp.delay) / (IMPACT_T - cp.delay * 0.5);
          if (cu <= 0 || cu > 1.05) continue;
          const ce = Math.min(1, cu * cu * 0.65 + cu * 0.35);
          const pos = evalCubic(
            { x: p0.x + cp.ox * 0.8, y: p0.y + cp.oy },
            { x: p1.x + cp.ox,       y: p1.y + cp.oy * 0.8 },
            { x: p2.x + cp.ox * 0.6, y: p2.y + cp.oy * 0.5 },
            { x: p3.x + cp.ox * 0.18, y: p3.y + cp.oy * 0.18 },
            ce
          );
          cp.trail.push(pos);
          if (cp.trail.length > 16) cp.trail.shift();
          const cCol = shifted ? cp.pal.main : initPal.main;
          for (let j = 1; j < cp.trail.length; j++) {
            const frac = j / cp.trail.length;
            ctx.strokeStyle = cCol;
            ctx.globalAlpha = frac * 0.55;
            ctx.lineWidth = Math.max(1.2, frac * 5.5);
            ctx.beginPath();
            ctx.moveTo(cp.trail[j - 1].x, cp.trail[j - 1].y);
            ctx.lineTo(cp.trail[j].x, cp.trail[j].y);
            ctx.stroke();
          }
          drawFourPointStar(pos.x, pos.y, 13, 3.2, '#ffffff', 0.95, t * 4 + ci);
          drawFourPointStar(pos.x, pos.y, 20, 4.5, cCol, 0.72, -t * 3);
        }

        // Lead Meteor Luminous Tapered Ribbon Trail
        ctx.lineCap = 'round';
        for (let j = 1; j < leadTrail.length; j++) {
          const frac = j / leadTrail.length;
          const prev = leadTrail[j - 1];
          const curr = leadTrail[j];
          // Outer halo ribbon
          ctx.strokeStyle = curr.pal.trail;
          ctx.globalAlpha = frac * 0.42;
          ctx.lineWidth = frac * 26;
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();
          // Mid vivid color beam
          ctx.strokeStyle = curr.pal.main;
          ctx.globalAlpha = frac * 0.78;
          ctx.lineWidth = frac * 12;
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();
          // White-hot core spine
          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = frac * 0.92;
          ctx.lineWidth = frac * 4.5;
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();
        }

        // Mid-Air Color Shift Expanding Flare Ring (at t = SHIFT_T .. SHIFT_T + 0.45)
        if (t >= SHIFT_T && t < SHIFT_T + 0.48) {
          const st = (t - SHIFT_T) / 0.48;
          const ringR = 16 + st * 135;
          ctx.strokeStyle = targetPal.main;
          ctx.globalAlpha = (1 - st) * 0.92;
          ctx.lineWidth = (1 - st) * 7 + 1.5;
          ctx.beginPath();
          ctx.arc(head.x, head.y, ringR, 0, Math.PI * 2);
          ctx.stroke();
          if (bestRarity === 'mythic' || bestRarity === 'legendary') {
            ctx.strokeStyle = targetPal.alt;
            ctx.globalAlpha = (1 - st) * 0.85;
            ctx.lineWidth = (1 - st) * 4 + 1;
            ctx.beginPath();
            ctx.arc(head.x, head.y, ringR * 0.68, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // Glowing Meteor Head + Genshin 4-Point Diamond Lens Flare!
        const headGlow = ctx.createRadialGradient(head.x, head.y, 2, head.x, head.y, shifted ? 74 : 52);
        headGlow.addColorStop(0, '#ffffff');
        headGlow.addColorStop(0.28, curPal.main);
        headGlow.addColorStop(0.62, curPal.trail);
        headGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.globalAlpha = 0.96;
        ctx.fillStyle = headGlow;
        ctx.beginPath();
        ctx.arc(head.x, head.y, shifted ? 74 : 52, 0, Math.PI * 2);
        ctx.fill();

        drawFourPointStar(head.x, head.y, shifted ? 58 : 38, shifted ? 8 : 5, curPal.main, 0.9, t * 2.4);
        drawFourPointStar(head.x, head.y, shifted ? 42 : 28, shifted ? 5 : 3.5, '#ffffff', 1.0, 0);
        ctx.restore();
      } else {
        // 3. Phase B: Supernova Impact & Radiance Burst! (IMPACT_T -> END_T)
        const bt = t - IMPACT_T;
        if (!impactSfx) {
          impactSfx = true;
          try { SFX.wishImpact(bestRarity); } catch {}
          haptic(bestRarity === 'mythic' || bestRarity === 'legendary' ? 32 : 16);
          const cnt = bestRarity === 'mythic' ? 115 : (bestRarity === 'legendary' ? 95 : 70);
          const mythicPrismPalette = ['#ff2442', '#ff4757', '#ff9f43', '#ffe07d', '#ff3b7a', '#6ce8ff'];
          for (let i = 0; i < cnt; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 120 + Math.random() * (Math.max(W, H) * 0.68);
            const colPick = bestRarity === 'mythic'
              ? mythicPrismPalette[i % mythicPrismPalette.length]
              : (i % 2 === 0 ? targetPal.main : targetPal.alt);
            burstSparks.push({
              x: p3.x,
              y: p3.y,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              size: 3 + Math.random() * 6,
              color: colPick,
              rot: Math.random() * Math.PI
            });
          }
        }

        // Show glowing rarity banner right after initial white flash peak
        if (bt >= 0.16 && !bannerShown && el.gachaWishBanner) {
          bannerShown = true;
          el.gachaWishBanner.classList.remove('hidden');
        }

        // Peak screen light bloom
        if (el.gachaWishFlash) {
          const flashAlpha = bt < 0.16
            ? (bt / 0.16) * 0.92
            : Math.max(0, 0.92 * (1 - (bt - 0.16) / 0.56));
          el.gachaWishFlash.style.opacity = flashAlpha.toFixed(3);
        }

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';

        // Radiant Supernova Backdrop Halo
        const maxRad = Math.max(W, H) * 0.72;
        const prog = Math.min(1, bt / 0.85);
        const halo = ctx.createRadialGradient(p3.x, p3.y, 4, p3.x, p3.y, maxRad * (0.35 + prog * 0.65));
        halo.addColorStop(0, '#ffffff');
        halo.addColorStop(0.22, targetPal.alt);
        halo.addColorStop(0.55, targetPal.main);
        halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.globalAlpha = Math.max(0, 0.95 - prog * 0.55);
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, W, H);

        // Staggered Expanding Shockwave Rings
        const ringCols = bestRarity === 'mythic'
          ? [targetPal.main, targetPal.alt, '#6beeff']
          : [targetPal.main, targetPal.alt, '#ffffff'];
        for (let ri = 0; ri < 3; ri++) {
          const rProg = (bt - ri * 0.08) / 0.68;
          if (rProg <= 0 || rProg >= 1) continue;
          const rRad = 24 + Math.pow(rProg, 0.72) * maxRad * 0.88;
          ctx.strokeStyle = ringCols[ri];
          ctx.globalAlpha = (1 - rProg) * 0.92;
          ctx.lineWidth = (1 - rProg) * 11 + 1.5;
          ctx.beginPath();
          ctx.arc(p3.x, p3.y, rRad, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Giant Rotating Genshin Cross Star Flare
        const flareScale = 1 + prog * 0.55;
        drawFourPointStar(p3.x, p3.y, 190 * flareScale, 18 * flareScale, targetPal.main, Math.max(0, 0.95 - prog * 0.65), bt * 0.7);
        drawFourPointStar(p3.x, p3.y, 130 * flareScale, 12 * flareScale, '#ffffff', Math.max(0, 1 - prog * 0.75), -bt * 0.45);

        // Radial Supernova Stardust Sparks
        for (let i = 0; i < burstSparks.length; i++) {
          const sp = burstSparks[i];
          const damp = Math.pow(0.92, bt * 18);
          const sx = sp.x + sp.vx * bt * (0.55 + 0.45 * damp);
          const sy = sp.y + sp.vy * bt * (0.55 + 0.45 * damp);
          const alpha = Math.max(0, 1 - bt / 0.88);
          drawFourPointStar(sx, sy, sp.size * (1.2 + alpha), sp.size * 0.35, sp.color, alpha, sp.rot + bt * 3);
        }
        ctx.restore();
      }

      // Render drifting trail sparkles
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = trailSparks.length - 1; i >= 0; i--) {
        const sp = trailSparks[i];
        sp.x += sp.vx * frameDt;
        sp.y += sp.vy * frameDt;
        sp.life -= frameDt;
        if (sp.life <= 0) {
          trailSparks.splice(i, 1);
          continue;
        }
        const a = Math.max(0, sp.life / sp.maxLife);
        drawFourPointStar(sp.x, sp.y, sp.size * 2.1, sp.size * 0.45, sp.color, a, sp.life * 6);
      }
      ctx.restore();

      ctx.restore();
      sess.rafId = requestAnimationFrame(frame);
    }

    sess.rafId = requestAnimationFrame(frame);
  }

  let lastGachaPullCount = 1;
  function performSkinGacha(count = 1) {
    if (activeWishAnim || activeRevealAnim) return;
    const cost = computeGachaCost(count);
    if (!cost.canAfford) {
      SFX.click();
      showToast(`뽑기권(상자 보관함 교환) 또는 보석(${cost.needGems.toLocaleString('ko-KR')}개)이 부족합니다!`);
      return;
    }
    if (el.gachaResultOverlay) el.gachaResultOverlay.classList.add('hidden');
    save.gachaTickets = Math.max(0, (save.gachaTickets || 0) - cost.useTickets);
    save.gems = Math.max(0, (save.gems || 0) - cost.needGems);

    const results = [];
    for (let i = 0; i < cost.count; i++) {
      results.push(rollOneGachaSkin());
    }
    save.totalGachaPulls = (save.totalGachaPulls || 0) + cost.count;
    lastGachaPullCount = cost.count;
    persistSave(true);
    refreshAllMenus();

    playGachaWishAnimation(results, cost.count);
  }

  function showGachaResultModal(results, count) {
    if (!el.gachaResultOverlay || !el.gachaResGrid) return;
    const baseMileage = results.reduce((s, x) => s + (typeof x.milGain === 'number' ? x.milGain : 0), 0);
    const dupMileageTotal = results.reduce((s, x) => s + (x.dupMileage || 0), 0);
    const totalMileage = baseMileage + dupMileageTotal;
    const newSkins = results.filter((x) => x.isNew);
    const rarRank = { mythic: 4, legendary: 3, epic: 2, rare: 1 };
    const bestNew = newSkins.slice().sort((a, b) => (rarRank[b.rarity] || 0) - (rarRank[a.rarity] || 0))[0] || null;

    if (el.gachaResTitle) {
      el.gachaResTitle.textContent = count > 1 ? `스킨 ${count}회 뽑기 결과` : '스킨 1회 뽑기 결과';
    }
    if (el.gachaResMileage) {
      el.gachaResMileage.textContent = totalMileage > 0
        ? `+${totalMileage} 마일리지 (보유 ${(save.mileage || 0).toLocaleString('ko-KR')})`
        : `중복 시 +1 마일리지 (보유 ${(save.mileage || 0).toLocaleString('ko-KR')})`;
    }

    el.gachaResGrid.className = `gacha-res-grid ${count === 1 ? 'single' : 'multi'}`;
    el.gachaResGrid.innerHTML = '';

    results.forEach((item, idx) => {
      const sk = item.skin;
      const rar = DATA.SKIN_RARITIES[sk.rarity] || DATA.SKIN_RARITIES.rare;
      const ownerChar = getCharDef(sk.charId);
      const skAv = getSkinAvatar(ownerChar, sk);
      const skFlt = getSkinFilter(sk);

      const card = document.createElement('div');
      card.className = `gacha-res-card rar-${sk.rarity}${item.isNew ? ' is-new' : ''}`;
      card.style.animationDelay = `${Math.min(idx * 55, 550)}ms`;
      card.innerHTML = `
        <div class="gacha-rc-top">
          <span class="gacha-rc-rar rar-${sk.rarity}" style="background:${rar.bg};color:${rar.color}">${rar.name}</span>
          ${item.isNew ? '<span class="gacha-rc-new">NEW</span>' : '<span class="gacha-rc-dup">중복</span>'}
        </div>
        <div class="gacha-rc-art">
          <img src="${skAv}" alt="${sk.name}" style="${skFlt ? `filter:${skFlt};` : ''}" />
        </div>
        <div class="gacha-rc-name">${sk.name}</div>
        <div class="gacha-rc-sub">${item.isNew ? ownerChar.name : `중복 +${item.dupMileage || 1}M`}</div>
      `;
      el.gachaResGrid.appendChild(card);
    });

    if (el.gachaResSummary) {
      const parts = [];
      if (newSkins.length > 0) parts.push(`신규 ${newSkins.length}종`);
      if (dupMileageTotal > 0) parts.push(`중복 +${dupMileageTotal}M`);
      if (totalMileage > 0) parts.push(`총 +${totalMileage} 마일리지`);
      el.gachaResSummary.textContent = parts.join(' · ') || '뽑기 완료';
    }

    if (el.btnGachaResEquip) {
      if (bestNew) {
        el.btnGachaResEquip.classList.remove('hidden');
        el.btnGachaResEquip.textContent = `[${bestNew.skin.name}] 장착`;
        el.btnGachaResEquip.onclick = () => {
          SFX.levelUp();
          save.equippedSkins[bestNew.skin.charId] = bestNew.skin.id;
          if (isCharUnlocked(bestNew.skin.charId)) {
            save.selectedChar = bestNew.skin.charId;
            previewCharIdx = Math.max(0, DATA.CHARACTERS.findIndex((c) => c.id === bestNew.skin.charId));
          }
          persistSave();
          el.gachaResultOverlay.classList.add('hidden');
          refreshAllMenus();
          showToast(`[${bestNew.skin.name}] 스킨 장착 완료`);
        };
      } else {
        el.btnGachaResEquip.classList.add('hidden');
        el.btnGachaResEquip.onclick = null;
      }
    }

    if (el.btnGachaResAgain) {
      const nextCost = computeGachaCost(count);
      const costHtml = nextCost.useTickets > 0 && nextCost.needGems > 0
        ? `${ticketIconHtml('btn')} ${nextCost.useTickets} + ${uiIcon('gem', 'btn')} ${nextCost.needGems.toLocaleString('ko-KR')}`
        : (nextCost.useTickets > 0 ? `${ticketIconHtml('btn')} ${nextCost.useTickets}` : `${uiIcon('gem', 'btn')} ${nextCost.needGems.toLocaleString('ko-KR')}`);
      el.btnGachaResAgain.innerHTML = `<span class="gc-again-inline">${count}회 다시 뽑기 (${costHtml})</span>`;
      el.btnGachaResAgain.onclick = () => performSkinGacha(count);
    }

    openOverlayChewy(el.gachaResultOverlay);
  }

  function openGachaHistoryModal() {
    if (!el.gachaHistoryOverlay || !el.gachaHistoryList) return;
    SFX.click();
    const list = Array.isArray(save.gachaHistory) ? save.gachaHistory : [];
    if (list.length === 0) {
      el.gachaHistoryList.innerHTML = '<div class="gacha-hist-empty">아직 스킨 뽑기 내역이 없습니다.<br/>스킨 뽑기를 이용하면 최근 50회 기록이 표시됩니다!</div>';
    } else {
      el.gachaHistoryList.innerHTML = list.map((h) => {
        const rar = DATA.SKIN_RARITIES[h.rarity] || DATA.SKIN_RARITIES.rare;
        const d = h.at ? new Date(h.at) : null;
        const ts = d ? `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
        const dupLabel = h.dupMileage > 0
          ? `중복+${h.dupMileage}M`
          : (h.dupGold > 0 ? `중복 +${h.dupGold.toLocaleString('ko-KR')}G` : '중복+1M');
        return `
          <div class="gacha-hist-row">
            <span class="gacha-rc-rar" style="background:${rar.bg};color:${rar.color}">${rar.name}</span>
            <strong class="gacha-hist-name">${h.name}</strong>
            <span class="gacha-hist-tag ${h.isNew ? 'new' : 'dup'}">${h.isNew ? 'NEW!' : dupLabel}</span>
            <span class="gacha-hist-time">${ts}</span>
          </div>
        `;
      }).join('');
    }
    openOverlayChewy(el.gachaHistoryOverlay);
  }

  function pickSkinOrDupGold(rarity, pityTriggered) {
    // 신화(mythic) 등급 및 시즌패스 전용(seasonExclusive) 스킨은 상자에서 절대 출현하지 않음!
    if (rarity === 'mythic') rarity = 'legendary';
    let pool = DATA.SKINS.filter((s) => !s.seasonExclusive && s.rarity === rarity && s.rarity !== 'mythic');
    if (pool.length === 0) {
      pool = DATA.SKINS.filter((s) => !s.seasonExclusive && s.rarity !== 'mythic');
    }
    const unowned = pool.filter((s) => !save.unlockedSkins.includes(s.id));
    if (unowned.length > 0) {
      const picked = unowned[Math.floor(Math.random() * unowned.length)];
      save.unlockedSkins.push(picked.id);
      return { kind: 'skin', rarity: picked.rarity, skin: picked, isDuplicate: false, pityTriggered };
    }
    // Duplicate skin protection -> grant transparent disclosed gold refund + 1 mileage!
    const effRar = DATA.SKIN_RARITIES[rarity] ? rarity : 'rare';
    const dupGold = (DATA.SKIN_RARITIES[effRar] && DATA.SKIN_RARITIES[effRar].dupGold) || 300;
    const dupMileage = (DATA.SKIN_GACHA && typeof DATA.SKIN_GACHA.dupMileageBonus === 'number')
      ? DATA.SKIN_GACHA.dupMileageBonus
      : 1;
    save.gold += dupGold;
    save.mileage = (save.mileage || 0) + dupMileage;
    return { kind: 'dup_gold', rarity: effRar, amount: dupGold, dupMileage, isDuplicate: true, pityTriggered };
  }

  function rollChestReward(tierId) {
    save.totalChestsOpened = (save.totalChestsOpened || 0) + 1;
    const chest = DATA.CHESTS[tierId] || DATA.CHESTS.wood;
    let result = null;

    // 1. Exact Weighted Probability Roll (uses totalWeight for safety; Mythic excluded from chests!)
    const order = ['gold', 'rare', 'epic', 'legendary', 'diamond'];
    const totalWeight = order.reduce((sum, k) => sum + (chest.rates[k] || 0), 0) || 100;
    const r = Math.random() * totalWeight;
    let acc = 0;
    let hit = 'gold';
    for (const k of order) {
      acc += chest.rates[k] || 0;
      if (r < acc) { hit = k; break; }
    }

    if (hit === 'gold') {
      const amt = randInt(chest.goldRange[0], chest.goldRange[1]);
      save.gold += amt;
      result = { kind: 'gold', amount: amt, rarity: null };
    } else if (hit === 'diamond') {
      const amt = randInt(chest.gemRange[0], chest.gemRange[1]);
      save.gems += amt;
      result = { kind: 'diamond', amount: amt, rarity: null };
    } else {
      result = pickSkinOrDupGold(hit, false);
    }

    // 2. Every chest also grants Brawl Stars style Power Points (PP) for character upgrades!
    let ppGain = 0;
    if (chest && Array.isArray(chest.ppRange) && chest.ppRange.length >= 2) {
      ppGain = randInt(chest.ppRange[0], chest.ppRange[1]);
      save.pp = (save.pp || 0) + ppGain;
    }

    persistSave();
    return { tierId, chest, ppGain, ...result };
  }

  // ===================== 8-FRAME ANIMATED CHEST OPENING MODAL =====================
  let activeChestSession = null;

  function openChestModal(tierId) {
    const chest = DATA.CHESTS[tierId] || DATA.CHESTS.wood;
    if (Renderer && Renderer.preloadChestAnim) Renderer.preloadChestAnim(tierId);
    if (activeChestSession && activeChestSession.timers) {
      activeChestSession.timers.forEach((id) => clearTimeout(id));
    }
    activeChestSession = { tierId, opened: false, animating: false, reward: null, timers: [] };

    el.chestOpenStage.className = `chest-open-stage tier-${tierId}`;
    el.chestOpenTitle.textContent = chest.name;

    if (el.chestPityNote) el.chestPityNote.classList.add('hidden');

    el.chestAnimImg.src = `assets/chests/chest_${tierId}_0.png?v=${ASSET_VER}`;
    el.chestAnimImg.classList.remove('burst', 'shaking');
    el.chestTapHint.textContent = '상자를 터치해서 열기!';
    el.chestTapHint.classList.remove('hidden');
    if (el.btnChestStore) el.btnChestStore.classList.remove('hidden');
    el.chestRewardCard.classList.add('hidden');
    el.btnChestEquip.classList.add('hidden');
    el.chestOpenOverlay.classList.remove('hidden');
    SFX.click();
  }

  function storeActiveChestToVault() {
    if (!activeChestSession || activeChestSession.animating || activeChestSession.opened) return;
    const tierId = activeChestSession.tierId;
    const chest = DATA.CHESTS[tierId] || DATA.CHESTS.wood;
    save.chestBag = save.chestBag || { wood: 0, silver: 0, gold: 0, diamond: 0 };
    save.chestBag[tierId] = (save.chestBag[tierId] || 0) + 1;
    if (activeChestSession.timers) {
      activeChestSession.timers.forEach((id) => clearTimeout(id));
    }
    activeChestSession = null;
    el.chestOpenOverlay.classList.add('hidden');
    SFX.reward();
    persistSave();
    refreshAllMenus();
    showToast(`${chest.name}가 상자 보관함에 저장되었습니다!`);
  }

  function triggerChestAnimation() {
    if (!activeChestSession || activeChestSession.animating || activeChestSession.opened) return;
    activeChestSession.animating = true;
    const tierId = activeChestSession.tierId;
    el.chestTapHint.classList.add('hidden');
    if (el.btnChestStore) el.btnChestStore.classList.add('hidden');
    el.chestAnimImg.classList.add('shaking');

    // Roll reward right as opening starts so persistence is immediate and safe!
    const reward = rollChestReward(tierId);
    activeChestSession.reward = reward;

    // 8-frame sequence: anticipation wiggle (0->1->2->1->2) -> lid crack & burst (3->4->5->6->7)!
    const seq = [
      { f: 1, t: 0, sfx: 'shake' },
      { f: 2, t: 85, sfx: null },
      { f: 1, t: 170, sfx: 'shake' },
      { f: 2, t: 255, sfx: null },
      { f: 3, t: 360, sfx: 'shake' },
      { f: 4, t: 460, sfx: null },
      { f: 5, t: 550, sfx: 'open' },
      { f: 6, t: 645, sfx: null },
      { f: 7, t: 745, sfx: null }
    ];

    seq.forEach((step) => {
      const tid = setTimeout(() => {
        if (!activeChestSession) return;
        el.chestAnimImg.src = `assets/chests/chest_${tierId}_${step.f}.png?v=${ASSET_VER}`;
        if (step.sfx === 'shake') SFX.chestShake();
        if (step.sfx === 'open') {
          el.chestAnimImg.classList.remove('shaking');
          el.chestAnimImg.classList.add('burst');
          const isJackpot = reward.kind === 'diamond' || reward.rarity === 'epic' || reward.rarity === 'legendary' || reward.rarity === 'mythic';
          if (isJackpot) SFX.chestJackpot();
          else SFX.chestOpen();
        }
      }, step.t);
      activeChestSession.timers.push(tid);
    });

    const revealTid = setTimeout(() => {
      if (!activeChestSession) return;
      activeChestSession.animating = false;
      activeChestSession.opened = true;
      if (reward && reward.kind === 'skin' && (reward.rarity === 'legendary' || reward.rarity === 'mythic') && el.gachaRevealOverlay && el.gachaRevealCanvas) {
        playSkinRevealCinematic(
          [{ skin: reward.skin, rarity: reward.rarity, isNew: true, dupMileage: 0 }],
          () => {
            showChestRewardCard(reward);
            refreshAllMenus();
          }
        );
      } else {
        showChestRewardCard(reward);
        refreshAllMenus();
      }
    }, 860);
    activeChestSession.timers.push(revealTid);
  }

  function showChestRewardCard(rw) {
    if (el.chestRewardPity) el.chestRewardPity.classList.add('hidden');
    el.btnChestEquip.classList.add('hidden');
    el.btnChestEquip.onclick = null;

    if (rw.kind === 'gold') {
      el.chestRewardRarity.innerHTML = `${uiIcon('coin', 'sm')} 골드 획득`;
      el.chestRewardRarity.style.background = '#8f5900';
      el.chestRewardRarity.style.color = '#ffe866';
      el.chestRewardVisual.innerHTML = `<img src="assets/design/item_coin.png?v=${ASSET_VER}" alt="골드" class="rw-big-ico" />`;
      el.chestRewardName.textContent = `+${rw.amount.toLocaleString('ko-KR')} G`;
      el.chestRewardSub.textContent = `${rw.chest.name}에서 골드를 획득했습니다!`;
    } else if (rw.kind === 'diamond') {
      el.chestRewardRarity.innerHTML = `${uiIcon('gem', 'sm')} 다이아 획득!`;
      el.chestRewardRarity.style.background = '#10548c';
      el.chestRewardRarity.style.color = '#7ef6ff';
      el.chestRewardVisual.innerHTML = uiIcon('gem', 'xl', 'rw-big-emoji');
      el.chestRewardName.textContent = `+${rw.amount} 다이아`;
      el.chestRewardSub.innerHTML = uiText('희귀 보석 재화 획득! 스킨 뽑기(200보석) · 골드/다이아 상자에 사용하세요!', 'xs');
    } else if (rw.kind === 'skin') {
      const rar = DATA.SKIN_RARITIES[rw.rarity] || DATA.SKIN_RARITIES.rare;
      const ownerChar = getCharDef(rw.skin.charId);
      el.chestRewardRarity.textContent = `${rar.name} 스킨 획득!`;
      el.chestRewardRarity.style.background = rar.bg;
      el.chestRewardRarity.style.color = rar.color;
      const skAv = getSkinAvatar(ownerChar, rw.skin);
      const skFlt = getSkinFilter(rw.skin);
      el.chestRewardVisual.innerHTML = `<img src="${skAv}" alt="${rw.skin.name}" class="rw-skin-preview" style="${skFlt ? `filter:${skFlt};` : ''}" />`;
      el.chestRewardName.textContent = rw.skin.name;
      el.chestRewardSub.textContent = rw.skin.desc || `${ownerChar.name} 전용 ${rar.name} 스킨 (신규 획득!)`;

      el.btnChestEquip.classList.remove('hidden');
      el.btnChestEquip.onclick = () => {
        save.equippedSkins[rw.skin.charId] = rw.skin.id;
        if (isCharUnlocked(rw.skin.charId)) {
          save.selectedChar = rw.skin.charId;
          previewCharIdx = Math.max(0, DATA.CHARACTERS.findIndex((c) => c.id === rw.skin.charId));
        }
        SFX.levelUp();
        persistSave();
        closeChestModal();
        refreshAllMenus();
        showToast(`[${rw.skin.name}] 스킨 장착 완료!`);
      };
    } else if (rw.kind === 'dup_gold') {
      const rar = DATA.SKIN_RARITIES[rw.rarity] || DATA.SKIN_RARITIES.rare;
      const dupMil = typeof rw.dupMileage === 'number' ? rw.dupMileage : 1;
      el.chestRewardRarity.textContent = `${rar.name} 스킨 중복 보상`;
      el.chestRewardRarity.style.background = rar.bg;
      el.chestRewardRarity.style.color = rar.color;
      el.chestRewardVisual.innerHTML = `<img src="assets/design/item_coin.png?v=${ASSET_VER}" alt="중복 골드" class="rw-big-ico" />`;
      el.chestRewardName.textContent = `+${rw.amount.toLocaleString('ko-KR')} G · +${dupMil}M`;
      el.chestRewardSub.textContent = `해당 등급 스킨을 모두 보유해 중복 보상 골드와 마일리지(+${dupMil}M)가 지급되었습니다!`;
    }

    // Show bonus PP earned from every chest (Brawl Stars style)
    if (el.chestRewardPp) {
      const ppAmt = Math.max(0, Math.floor(rw.ppGain || 0));
      if (ppAmt > 0) {
        el.chestRewardPp.innerHTML = `${uiIcon('pp', 'sm')} <span>+${ppAmt.toLocaleString('ko-KR')} PP 획득!</span>`;
        el.chestRewardPp.classList.remove('hidden');
      } else {
        el.chestRewardPp.classList.add('hidden');
      }
    }

    el.chestRewardCard.classList.remove('hidden');
    el.chestOpenStage.classList.add('revealed');
  }

  function closeChestModal() {
    if (activeChestSession && activeChestSession.animating) return;
    if (activeChestSession && activeChestSession.timers) {
      activeChestSession.timers.forEach((id) => clearTimeout(id));
    }
    activeChestSession = null;
    el.chestOpenOverlay.classList.add('hidden');
    refreshAllMenus();
  }

  function openProbModal() {
    SFX.click();
    const gRates = (DATA.SKIN_GACHA && DATA.SKIN_GACHA.rates) || { rare: 74.7, epic: 20, legendary: 5, mythic: 0.3 };
    const dupMil = (DATA.SKIN_GACHA && typeof DATA.SKIN_GACHA.dupMileageBonus === 'number') ? DATA.SKIN_GACHA.dupMileageBonus : 1;
    const rRare = (DATA.SKIN_RARITIES && DATA.SKIN_RARITIES.rare && DATA.SKIN_RARITIES.rare.mileagePrice) || 5;
    const rEpic = (DATA.SKIN_RARITIES && DATA.SKIN_RARITIES.epic && DATA.SKIN_RARITIES.epic.mileagePrice) || 20;
    const rLeg = (DATA.SKIN_RARITIES && DATA.SKIN_RARITIES.legendary && DATA.SKIN_RARITIES.legendary.mileagePrice) || 70;
    const rMyth = (DATA.SKIN_RARITIES && DATA.SKIN_RARITIES.mythic && DATA.SKIN_RARITIES.mythic.mileagePrice) || 300;
    const cw = DATA.CHESTS.wood.rates;
    const cs = DATA.CHESTS.silver.rates;
    const cg = DATA.CHESTS.gold.rates;
    const cd = DATA.CHESTS.diamond.rates;
    el.probModalBody.innerHTML = `
      <div class="prob-section">
        <h4>스킨 전용 뽑기 확률 &amp; 마일리지 교환 (4등급 체계)</h4>
        <table class="prob-table">
          <thead>
            <tr><th>등급</th><th>뽑기 확률</th><th>마일리지 교환</th><th>중복 시 적립</th></tr>
          </thead>
          <tbody>
            <tr><td style="color:#47c8ff">희귀 (RARE)</td><td>${gRates.rare}%</td><td>${rRare} 마일리지</td><td>+${dupMil} 마일리지</td></tr>
            <tr><td style="color:#d084ff">영웅 (EPIC)</td><td>${gRates.epic}%</td><td>${rEpic} 마일리지</td><td>+${dupMil} 마일리지</td></tr>
            <tr><td style="color:#ffca42">전설 (LEGENDARY)</td><td>${gRates.legendary}%</td><td>${rLeg} 마일리지</td><td>+${dupMil} 마일리지</td></tr>
            <tr><td><span class="mythic-prism-txt">신화 (MYTHIC)</span></td><td>${gRates.mythic}%</td><td>${rMyth} 마일리지</td><td>+${dupMil} 마일리지</td></tr>
          </tbody>
        </table>
        <ul class="prob-rules" style="margin-top:6px;">
          <li><strong>뽑기 비용:</strong> ${ticketIconHtml('xs')} 뽑기권 1장/회 (뽑기권 부족 시 ${uiIcon('gem', 'xs')} 200 보석/회) · <strong>중복 스킨 획득 시에만 +${dupMil} 마일리지 적립!</strong></li>
          <li><strong>${ticketIconHtml('xs')} 상자 → 뽑기권 교환 (상자 보관함):</strong> 나무 15개 · 은 10개 · 황금 5개 · 다이아 2개 = 뽑기권 1장</li>
          <li>미출시 중간 등급(영웅)은 희귀 스킨 풀로 자동 전환되며, 전설(${gRates.legendary}%) · 신화(${gRates.mythic}%) 스킨 확률은 그대로 유지됩니다.</li>
          <li><strong>시즌 패스 전용 스킨(얼음황제):</strong> 시즌 기간 동안 골드 패스로만 획득할 수 있으며, 시즌 종료 후 신화 등급 뽑기 풀에 추가됩니다.</li>
        </ul>
      </div>
      <div class="prob-section">
        <h4>상자별 보상 확률 (합계 100%)</h4>
        <table class="prob-table">
          <thead>
            <tr><th>보상</th><th>나무(500G)</th><th>은(1,000G)</th><th>${uiIcon('crown', 'xs')} 황금(40${uiIcon('gem', 'xs')})</th><th>${uiIcon('gem', 'xs')} 다이아(100${uiIcon('gem', 'xs')})</th></tr>
          </thead>
          <tbody>
            <tr><td>${uiIcon('coin', 'xs')} 골드</td><td>${cw.gold}%</td><td>${cs.gold}%</td><td>${cg.gold}%</td><td>${cd.gold}%</td></tr>
            <tr><td style="color:#47c8ff">희귀 스킨</td><td>${cw.rare}%</td><td>${cs.rare}%</td><td>${cg.rare}%</td><td>${cd.rare}%</td></tr>
            <tr><td style="color:#d084ff">영웅 스킨</td><td>${cw.epic}%</td><td>${cs.epic}%</td><td>${cg.epic}%</td><td>${cd.epic}%</td></tr>
            <tr><td style="color:#ffca42">전설 스킨</td><td>-</td><td>-</td><td>${cg.legendary}%</td><td>${cd.legendary}%</td></tr>
            <tr><td><span class="mythic-prism-txt">신화 스킨</span></td><td colspan="4">상자 미출현 (스킨 뽑기 · 마일리지 ${rMyth} 교환)</td></tr>
            <tr><td style="color:#7ef6ff">${uiIcon('gem', 'xs')} 다이아</td><td>${cw.diamond}%</td><td>${cs.diamond}%</td><td>${cg.diamond}%</td><td>${cd.diamond}%</td></tr>
            <tr><td style="color:#ff8cf8">${uiIcon('pp', 'xs')} PP (확정)</td><td>${DATA.CHESTS.wood.ppRange[0]}~${DATA.CHESTS.wood.ppRange[1]}</td><td>${DATA.CHESTS.silver.ppRange[0]}~${DATA.CHESTS.silver.ppRange[1]}</td><td>${DATA.CHESTS.gold.ppRange[0]}~${DATA.CHESTS.gold.ppRange[1]}</td><td>${DATA.CHESTS.diamond.ppRange[0]}~${DATA.CHESTS.diamond.ppRange[1]}</td></tr>
          </tbody>
        </table>
      </div>
      <div class="prob-section">
        <h4>인게임 상자 드랍 안내</h4>
        <ul class="prob-rules">
          <li><strong>달리기 중 상자 등장:</strong> 나무(56%) &gt; 은(27%) &gt; 황금(13%) &gt; 다이아(4%) 비율로 등장하며 획득 시 상자 보관함에 자동 저장!</li>
          <li><strong>상자 보상 안내:</strong> 모든 상자는 표기된 확률에 따라 독립적으로 추첨되며, 중복 스킨 획득 시 골드와 +${dupMil} 마일리지가 지급됩니다.</li>
        </ul>
      </div>
    `;
    openOverlayChewy(el.probOverlay);
  }

  function canClaimAttendanceToday() {
    return !save.attendance || save.attendance.lastClaimDate !== getTodayKey();
  }

  function getNextAttendanceDayIndex() {
    const streak = (save.attendance && save.attendance.streak) || 0;
    if (canClaimAttendanceToday()) {
      return streak % DATA.ATTENDANCE_REWARDS.length;
    }
    return Math.max(0, (streak - 1) % DATA.ATTENDANCE_REWARDS.length);
  }

  let toastTimer = null;
  function showToast(msg) {
    el.globalToast.innerHTML = uiText(msg, 'sm');
    el.globalToast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.globalToast.classList.add('hidden'), 2200);
  }

  let bannerTimer = null;
  let runBannerActive = false;
  function showRunBanner(msg, ms = 2200, tone = 'gold', tag = '') {
    if (!el.runBanner) return;
    runBannerActive = true;
    el.runBanner.className = `run-banner bs-run-banner tone-${tone || 'gold'}`;
    if (tag) {
      el.runBanner.innerHTML = `<span class="rb-tag">${uiText(tag, 'xs')}</span><span class="rb-main">${uiText(msg, 'sm')}</span>`;
    } else {
      el.runBanner.innerHTML = `<span class="rb-main">${uiText(msg, 'sm')}</span>`;
    }
    el.runBanner.classList.remove('hidden');
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => {
      runBannerActive = false;
      el.runBanner.classList.add('hidden');
    }, ms);
  }

  let weatherAlertTimer = null;
  let weatherAlertActive = false;
  const WEATHER_ALERT_META = {
    rain: {
      title: '폭우',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6.5 13.5h11a3.2 3.2 0 0 0 .4-6.35A4.6 4.6 0 0 0 8.8 5.9a3.8 3.8 0 0 0-2.3 7.6z" fill="#ffffff" stroke="#071022" stroke-width="1.8" stroke-linejoin="round"/><path d="M8.5 16.5l-1.2 3.5M12.5 16.5l-1.2 3.5M16.5 16.5l-1.2 3.5" fill="none" stroke="#9be8ff" stroke-width="2.2" stroke-linecap="round"/></svg>'
    },
    flood: {
      title: '침수',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3 13.5c2-1.8 4-1.8 6 0s4 1.8 6 0 4-1.8 6 0M3 18c2-1.8 4-1.8 6 0s4 1.8 6 0 4-1.8 6 0" fill="none" stroke="#9be8ff" stroke-width="2.4" stroke-linecap="round"/><path d="M9 5l-1.2 3.5M13 4.5l-1.2 3.5M17 5l-1.2 3.5" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round"/></svg>'
    },
    dust: {
      title: '황사',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 14h11.5a3 3 0 0 0 .3-5.95A4.5 4.5 0 0 0 8.9 6.6 3.6 3.6 0 0 0 6 14z" fill="#ffe47a" stroke="#071022" stroke-width="1.7" stroke-linejoin="round"/><circle cx="7" cy="18.2" r="1.4" fill="#ffe47a"/><circle cx="12" cy="19.2" r="1.4" fill="#ffe47a"/><circle cx="17" cy="18" r="1.4" fill="#ffe47a"/></svg>'
    },
    heat: {
      title: '폭염',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="4.6" fill="#ffe666" stroke="#071022" stroke-width="1.7"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7" fill="none" stroke="#ffe666" stroke-width="2.2" stroke-linecap="round"/></svg>'
    },
    gust: {
      title: '강풍',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3.5 9h12.2a2.4 2.4 0 1 0-2.1-3.5M3 13.5h15.5a2.4 2.4 0 1 1-2.1 3.5M5.5 18h7.5" fill="none" stroke="#c8f7ff" stroke-width="2.4" stroke-linecap="round"/></svg>'
    },
    ice_road: {
      title: '빙판길',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" fill="none" stroke="#ccf8ff" stroke-width="2.3" stroke-linecap="round"/><circle cx="12" cy="12" r="2.2" fill="#ffffff"/></svg>'
    },
    covid: {
      title: '코로나',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="5" fill="#ff6b8b" stroke="#071022" stroke-width="1.7"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.2 2.2M15.8 15.8L18 18M18 6l-2.2 2.2M8.2 15.8L6 18" stroke="#ffb3c4" stroke-width="2.1" stroke-linecap="round"/></svg>'
    },
    covid_rush: {
      title: '코로나 돌진',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="5" fill="#ff5478" stroke="#071022" stroke-width="1.7"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.2 2.2M15.8 15.8L18 18M18 6l-2.2 2.2M8.2 15.8L6 18" stroke="#ffd1dc" stroke-width="2.1" stroke-linecap="round"/></svg>'
    },
    hail: {
      title: '우박',
      iconSvg: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><polygon points="12,3 17,9 12,15 7,9" fill="#b8f2ff" stroke="#071022" stroke-width="1.7" stroke-linejoin="round"/><circle cx="7.5" cy="18.5" r="2.2" fill="#ffffff" stroke="#071022" stroke-width="1.5"/><circle cx="16.2" cy="17.5" r="2.5" fill="#9be8ff" stroke="#071022" stroke-width="1.5"/></svg>'
    }
  };

  function showWeatherCenterAlert(weatherId, customKeyword = null) {
    if (!el.weatherCenterAlert) return;
    const meta = WEATHER_ALERT_META[weatherId];
    if (!meta) return;
    weatherAlertActive = true;
    el.weatherCenterAlert.className = `weather-center-alert ev-${weatherId}`;
    if (el.weatherAlertIcon) {
      el.weatherAlertIcon.innerHTML = meta.iconSvg || '';
    }
    el.weatherAlertTitle.textContent = customKeyword || meta.title;
    // Force clean animation restart on consecutive events
    void el.weatherCenterAlert.offsetWidth;
    el.weatherCenterAlert.classList.add('show');
    if (weatherAlertTimer) clearTimeout(weatherAlertTimer);
    weatherAlertTimer = setTimeout(() => {
      weatherAlertActive = false;
      if (el.weatherCenterAlert) el.weatherCenterAlert.classList.add('hidden');
    }, 1500);
  }

  function hideWeatherCenterAlert() {
    weatherAlertActive = false;
    if (weatherAlertTimer) {
      clearTimeout(weatherAlertTimer);
      weatherAlertTimer = null;
    }
    if (el.weatherCenterAlert) el.weatherCenterAlert.classList.add('hidden');
    if (el.weatherEdgeVignette) el.weatherEdgeVignette.className = 'weather-edge-vignette hidden';
  }

  // ===================== AUTO HARDWARE LANDSCAPE ORIENTATION LOCK =====================
  function isTouchMobileDevice() {
    if (typeof window === 'undefined') return false;
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    const ua = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    return coarse || ua;
  }

  function isInAppBrowser() {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    // Google App (GSA), KakaoTalk, Naver, Instagram, Facebook, Line, Android WebView
    return /GSA\/|GoogleApp|KAKAOTALK|NAVER|FBAN|FBAV|Instagram|Line\/|\bwv\b/i.test(ua);
  }

  let landscapeLockInFlight = false;

  function isAppleTouchDevice() {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    const isIPadOs = typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
    return /iPhone|iPad|iPod/i.test(ua) || isIPadOs;
  }

  function syncRotateGuardCopy() {
    if (isAppleTouchDevice()) {
      if (el.rotateCardDesc) {
        el.rotateCardDesc.textContent = '아이폰은 기기를 가로로 돌리면 자동으로 가로 화면으로 전환됩니다!';
      }
      if (el.btnRotateLock) {
        el.btnRotateLock.classList.add('hidden');
      }
    }
  }

  async function tryAutoLockLandscape(fromUserGesture = false) {
    // 1. Native Capacitor ScreenOrientation plugin if present
    try {
      const cap = window.Capacitor;
      if (cap && cap.Plugins && cap.Plugins.ScreenOrientation && cap.Plugins.ScreenOrientation.lock) {
        await cap.Plugins.ScreenOrientation.lock({ orientation: 'landscape' });
      }
    } catch {}

    // Never fight iOS/iPadOS Safari native orientation (Apple WebKit blocks JS hardware orientation lock)
    if (isAppleTouchDevice()) {
      syncRotateGuardCopy();
      return;
    }
    if (!isTouchMobileDevice()) return;
    if (landscapeLockInFlight) return;
    landscapeLockInFlight = true;
    try {
      if (screen && screen.orientation && typeof screen.orientation.lock === 'function') {
        try {
          await screen.orientation.lock('landscape');
        } catch {
          try { await screen.orientation.lock('landscape-primary'); } catch {}
        }
      }

      const docEl = document.documentElement;
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      const canFs = Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);

      // On any valid user gesture (outside restricted in-app WebViews), enter fullscreen and re-lock hardware landscape!
      if (fromUserGesture && !isFs && canFs && !isInAppBrowser()) {
        try {
          if (docEl.requestFullscreen) {
            await docEl.requestFullscreen({ navigationUI: 'hide' }).catch(() => docEl.requestFullscreen());
          } else if (docEl.webkitRequestFullscreen) {
            await docEl.webkitRequestFullscreen();
          }
          if (screen && screen.orientation && typeof screen.orientation.lock === 'function') {
            try {
              await screen.orientation.lock('landscape');
            } catch {
              try { await screen.orientation.lock('landscape-primary'); } catch {}
            }
          }
        } catch {}
      }
    } finally {
      landscapeLockInFlight = false;
    }
  }

  // ===================== AUTH / LOGIN / PROFILE UI =====================
  let pendingOauthProvider = null;

  function ensureWeeklyRankCurrentWeek() {
    const info = ONLINE ? ONLINE.getWeekInfo() : { weekKey: getWeekKey() };
    if (!save.weeklyRank || typeof save.weeklyRank !== 'object') {
      save.weeklyRank = { weekKey: info.weekKey, bestScore: 0, bestDist: 0, bestYear: 1, history: {}, claimedWeeks: [] };
    }
    if (save.weeklyRank.weekKey && save.weeklyRank.weekKey !== info.weekKey) {
      save.weeklyRank.history = save.weeklyRank.history || {};
      if ((save.weeklyRank.bestScore || 0) > 0) {
        save.weeklyRank.history[save.weeklyRank.weekKey] = {
          score: save.weeklyRank.bestScore,
          dist: save.weeklyRank.bestDist || 0,
          year: save.weeklyRank.bestYear || 1
        };
      }
      save.weeklyRank.weekKey = info.weekKey;
      save.weeklyRank.bestScore = 0;
      save.weeklyRank.bestDist = 0;
      save.weeklyRank.bestYear = 1;
      persistSave();
    }
    return info;
  }

  function ensureDailyWeatherRankToday() {
    const dayInfo = (ONLINE && ONLINE.getKstDayInfo) ? ONLINE.getKstDayInfo() : { dateKey: getKstDateKey(), dateLabel: '오늘', countdownText: '00:00:00' };
    if (!save.dailyWeatherRank || typeof save.dailyWeatherRank !== 'object' || save.dailyWeatherRank.dateKey !== dayInfo.dateKey) {
      save.dailyWeatherRank = {
        dateKey: dayInfo.dateKey,
        bestScore: 0,
        bestDist: 0,
        bestYear: 1,
        cityName: (liveWeatherSnapshot && liveWeatherSnapshot.cityName) || '서울',
        weatherTag: ''
      };
    }
    return dayInfo;
  }

  function setProviderChip(node, provider, mini = false) {
    if (!node) return;
    const prov = provider || 'guest';
    const meta = ONLINE ? ONLINE.getProviderMeta(prov) : { badge: 'GUEST' };
    node.className = `prov-chip${mini ? ' mini' : ''} ${prov}`;
    if (prov === 'google') {
      node.innerHTML = `<img src="assets/ui/google_logo.png?v=${ASSET_VER}" alt="Google" class="prov-google-img" />`;
    } else {
      node.textContent = meta.badge;
    }
  }

  function renderIntroAuthState() {
    const auth = (save && save.auth) || activeAuth || { loggedIn: false, provider: 'guest', nickname: '' };
    const isLogged = Boolean(auth.loggedIn);
    if (el.introLoginBox) el.introLoginBox.classList.toggle('hidden', isLogged);
    if (el.introStartBox) el.introStartBox.classList.toggle('hidden', !isLogged);
    if (isLogged) {
      const meta = ONLINE ? ONLINE.getProviderMeta(auth.provider) : { badge: 'GUEST', label: '게스트' };
      setProviderChip(el.introAccBadge, auth.provider, false);
      if (el.introAccName) {
        el.introAccName.textContent = auth.nickname || meta.label;
      }
    }
  }

  function getScoreRoadBracket(score) {
    const step = DATA.SCORE_ROAD_STEP || 1000;
    const sc = Math.max(0, Math.floor(score || 0));
    const completed = Math.floor(sc / step);
    const rank = completed + 1;
    const prev = completed * step;
    const next = (completed + 1) * step;
    const pct = Math.max(0, Math.min(100, ((sc - prev) / step) * 100));
    const tierCls = rank >= 15 ? 'tier-mythic' : (rank >= 10 ? 'tier-epic' : (rank >= 5 ? 'tier-gold' : 'tier-blue'));
    return { rank, prev, next, pct, tierCls };
  }

  function getUnclaimedScoreRoadMilestones() {
    const step = DATA.SCORE_ROAD_STEP || 1000;
    const best = Math.max(0, Math.floor(save.bestScore || 0));
    const claimed = save.scoreRoadClaimed || {};
    const list = [];
    for (let m = step; m <= best; m += step) {
      if (!claimed[String(m)]) list.push(m);
    }
    return list;
  }

  function grantScoreRoadReward(milestoneScore, silentToast = false) {
    const key = String(milestoneScore);
    save.scoreRoadClaimed = save.scoreRoadClaimed || {};
    if (save.scoreRoadClaimed[key]) return null;
    if ((save.bestScore || 0) < milestoneScore) return null;

    const rw = DATA.getScoreRoadMilestone(milestoneScore);
    save.scoreRoadClaimed[key] = true;
    if (rw.kind === 'gold') {
      save.gold += rw.amount;
    } else if (rw.kind === 'pp') {
      save.pp = (save.pp || 0) + rw.amount;
    } else if (rw.kind === 'gems') {
      save.gems = (save.gems || 0) + rw.amount;
    } else if (rw.kind === 'chest') {
      save.chestBag = save.chestBag || { wood: 0, silver: 0, gold: 0, diamond: 0 };
      save.chestBag[rw.chest] = (save.chestBag[rw.chest] || 0) + (rw.amount || 1);
    }
    if (!silentToast) {
      SFX.reward();
      persistSave();
      refreshAllMenus();
      if (rw.kind === 'chest') {
        showToast(`${milestoneScore.toLocaleString('ko-KR')}점 달성 보상! ${rw.label}이(가) 상자 보관함에 저장되었습니다!`);
      } else {
        showToast(`${milestoneScore.toLocaleString('ko-KR')}점 달성 보상! ${rw.label} 획득!`);
      }
    }
    return rw;
  }

  function claimAllScoreRoad() {
    const ready = getUnclaimedScoreRoadMilestones();
    if (!ready.length) return;
    let totalGold = 0;
    let totalPp = 0;
    let totalGems = 0;
    let totalChests = 0;
    ready.forEach((m) => {
      const rw = grantScoreRoadReward(m, true);
      if (!rw) return;
      if (rw.kind === 'gold') totalGold += rw.amount;
      else if (rw.kind === 'pp') totalPp += rw.amount;
      else if (rw.kind === 'gems') totalGems += rw.amount;
      else if (rw.kind === 'chest') totalChests += (rw.amount || 1);
    });
    SFX.reward();
    persistSave();
    refreshAllMenus();
    const parts = [];
    if (totalGold > 0) parts.push(`${totalGold.toLocaleString('ko-KR')}G`);
    if (totalPp > 0) parts.push(`${totalPp.toLocaleString('ko-KR')} PP`);
    if (totalGems > 0) parts.push(`보석 ${totalGems}`);
    if (totalChests > 0) parts.push(`상자 ${totalChests}개(보관함 저장)`);
    showToast(`최고점수 보상 ${ready.length}건 모두 수령! (${parts.join(' · ')})`);
  }

  function renderScoreRoadModal() {
    if (!el.scoreRoadTrack) return;
    const step = DATA.SCORE_ROAD_STEP || 1000;
    const best = Math.max(0, Math.floor(save.bestScore || 0));
    const claimed = save.scoreRoadClaimed || {};
    const unclaimed = getUnclaimedScoreRoadMilestones();
    const bracket = getScoreRoadBracket(best);

    if (el.scoreRoadBestVal) {
      el.scoreRoadBestVal.textContent = `최고 ${best.toLocaleString('ko-KR')}점`;
    }
    const nextFillEl = document.getElementById('sr-next-prog-fill');
    const nextTxtEl = document.getElementById('sr-next-prog-txt');
    if (nextFillEl) nextFillEl.style.width = `${bracket.pct.toFixed(1)}%`;
    if (nextTxtEl) nextTxtEl.textContent = `${best.toLocaleString('ko-KR')} / ${bracket.next.toLocaleString('ko-KR')}`;

    if (el.btnScoreRoadClaimAll) {
      el.btnScoreRoadClaimAll.classList.toggle('hidden', unclaimed.length === 0);
      const span = el.btnScoreRoadClaimAll.querySelector('.sr-bs-claim-all-txt');
      const labelTxt = `모두 받기 (${unclaimed.length})`;
      if (span) span.textContent = labelTxt;
      else el.btnScoreRoadClaimAll.textContent = labelTxt;
    }

    const maxMilestone = Math.max(20000, (Math.floor(best / step) + 6) * step);
    el.scoreRoadTrack.innerHTML = '';

    const lockSvg = '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><rect x="4" y="9" width="12" height="8.5" rx="2" fill="currentColor"/><path d="M6.8 9V6.6a3.2 3.2 0 1 1 6.4 0V9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
    const checkSvg = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 8.4l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    let focusCard = null;
    for (let m = step; m <= maxMilestone; m += step) {
      const rw = DATA.getScoreRoadMilestone(m);
      const isReached = best >= m;
      const nextReached = best >= (m + step);
      const isClaimed = Boolean(claimed[String(m)]);
      const canClaim = isReached && !isClaimed;
      const isMajor = (m % 5000 === 0);
      const isGrand = (m % 20000 === 0);

      let iconHtml = '';
      if (rw.kind === 'gold') {
        iconHtml = `<img src="assets/design/item_coin.png?v=${ASSET_VER}" alt="골드" class="sr-bs-art" />`;
      } else if (rw.kind === 'pp') {
        iconHtml = uiIcon('pp', 'xl', 'sr-bs-art pp');
      } else if (rw.kind === 'gems') {
        iconHtml = uiIcon('gem', 'xl', 'sr-bs-art gem');
      } else {
        const chDef = DATA.CHESTS[rw.chest] || DATA.CHESTS.wood;
        iconHtml = `<img src="${chDef.icon}?v=${ASSET_VER}" alt="${chDef.name}" class="sr-bs-art chest" />`;
      }

      const col = document.createElement('div');
      col.className = `sr-node sr-bs-col tier-${rw.tier}${isMajor ? ' is-major' : ''}${isGrand ? ' is-grand' : ''}${isClaimed ? ' claimed' : (canClaim ? ' ready' : ' locked')}`;

      const badgeHtml = isClaimed
        ? `<span class="sr-bs-done-badge" aria-label="수령 완료">${checkSvg}</span>`
        : (!isReached ? `<span class="sr-bs-lock-badge" aria-label="잠김">${lockSvg}</span>` : '');

      const ribbonHtml = (isGrand || m % 10000 === 0)
        ? `<span class="sr-bs-top-tag ${isGrand ? 'grand' : 'special'}">${rw.tag}</span>`
        : '';

      const actionHtml = canClaim
        ? `<span class="sr-bs-pill ready">${rw.kind === 'chest' ? '보관함 받기!' : '받기!'}</span>`
        : (isClaimed
          ? '<span class="sr-bs-pill done">수령 완료</span>'
          : `<span class="sr-bs-pill locked">+${(m - best).toLocaleString('ko-KR')}점</span>`);

      col.innerHTML = `
        <div class="sr-bs-score-head">
          <span class="sr-bs-score-pill${isReached ? ' reached' : ''}${isMajor ? ' major' : ''}">
            <img src="assets/icons/ico_trophy.png?v=20261121hd168" alt="" class="sr-bs-mini-trophy" />
            <span>${m.toLocaleString('ko-KR')}</span>
          </span>
        </div>
        <div class="sr-bs-card tier-${rw.tier}${canClaim ? ' ready' : (isClaimed ? ' claimed' : ' locked')}">
          <span class="sr-bs-card-sheen" aria-hidden="true"></span>
          ${ribbonHtml}
          ${badgeHtml}
          <div class="sr-bs-card-inner">
            <span class="sr-bs-kind-tag">${rw.tag}</span>
            <div class="sr-bs-art-stage">${iconHtml}</div>
            <div class="sr-bs-lbl">${rw.label}</div>
          </div>
          ${actionHtml}
        </div>
        <div class="sr-bs-rail${isReached ? ' rail-left-on' : ''}${nextReached ? ' rail-right-on' : ''}">
          <span class="sr-bs-pip${isClaimed ? ' done' : (canClaim ? ' ready' : (isReached ? ' reached' : ''))}">
            ${isClaimed ? checkSvg : (canClaim ? '!' : (m / step))}
          </span>
        </div>
      `;

      if (canClaim) {
        const cardEl = col.querySelector('.sr-bs-card');
        if (cardEl) {
          cardEl.setAttribute('role', 'button');
          cardEl.tabIndex = 0;
          cardEl.onclick = () => grantScoreRoadReward(m, false);
        }
        if (!focusCard) focusCard = col;
      } else if (!isReached && !focusCard) {
        focusCard = col;
      }
      el.scoreRoadTrack.appendChild(col);
    }

    if (focusCard && el.scoreRoadTrack.scrollTo) {
      requestAnimationFrame(() => {
        try {
          const targetLeft = Math.max(0, focusCard.offsetLeft - 80);
          el.scoreRoadTrack.scrollTo({ left: targetLeft, behavior: 'smooth' });
        } catch {}
      });
    }
  }

  function openScoreRoadModal() {
    if (!el.scoreRoadOverlay) return;
    SFX.click();
    renderScoreRoadModal();
    openOverlayChewy(el.scoreRoadOverlay);
  }

  // ===================== BRAWL STARS STYLE SEASON PASS ENGINE =====================
  let currentSpTab = 'rewards';
  let currentSpMissionSubtab = 'daily';

  function ensureSeasonPass() {
    const sInfo = DATA.getGameSeasonInfo ? DATA.getGameSeasonInfo() : { seasonId: 's1' };
    const activeSeasonId = sInfo.seasonId || 's1';
    const today = getTodayKey();
    const curWeek = getWeekKey();
    if (!save.seasonPass || typeof save.seasonPass !== 'object' || save.seasonPass.seasonId !== activeSeasonId) {
      save.seasonPass = {
        seasonId: activeSeasonId,
        xp: 0,
        goldUnlocked: false,
        claimedFree: {},
        claimedGold: {},
        bonusClaimed: 0,
        dailyMissions: { date: today, progress: { runs: 0, dist: 0, coins: 0, jumps: 0, dodges: 0 }, claimed: {} },
        weeklyMissions: { week: curWeek, progress: { runs: 0, dist: 0, coins: 0, dodges: 0, year2Runs: 0, compWins: 0 }, claimed: {} },
        goldMissions: { week: curWeek, progress: { dist: 0, dodges: 0, fevers: 0, smashed: 0, compWins: 0, bestScoreWeek: 0 }, claimed: {} }
      };
    }
    const sp = save.seasonPass;
    if (!sp.claimedFree || typeof sp.claimedFree !== 'object') sp.claimedFree = {};
    if (!sp.claimedGold || typeof sp.claimedGold !== 'object') sp.claimedGold = {};
    if (!sp.dailyMissions || typeof sp.dailyMissions !== 'object' || sp.dailyMissions.date !== today) {
      sp.dailyMissions = {
        date: today,
        progress: { runs: 0, dist: 0, coins: 0, jumps: 0, dodges: 0 },
        claimed: {}
      };
    } else {
      sp.dailyMissions.progress = { runs: 0, dist: 0, coins: 0, jumps: 0, dodges: 0, ...(sp.dailyMissions.progress || {}) };
      if (!sp.dailyMissions.claimed || typeof sp.dailyMissions.claimed !== 'object') sp.dailyMissions.claimed = {};
    }
    if (!sp.weeklyMissions || typeof sp.weeklyMissions !== 'object' || sp.weeklyMissions.week !== curWeek) {
      sp.weeklyMissions = {
        week: curWeek,
        progress: { runs: 0, dist: 0, coins: 0, dodges: 0, year2Runs: 0, compWins: 0 },
        claimed: {}
      };
    } else {
      sp.weeklyMissions.progress = { runs: 0, dist: 0, coins: 0, dodges: 0, year2Runs: 0, compWins: 0, ...(sp.weeklyMissions.progress || {}) };
      if (!sp.weeklyMissions.claimed || typeof sp.weeklyMissions.claimed !== 'object') sp.weeklyMissions.claimed = {};
    }
    if (!sp.goldMissions || typeof sp.goldMissions !== 'object' || sp.goldMissions.week !== curWeek) {
      sp.goldMissions = {
        week: curWeek,
        progress: { dist: 0, dodges: 0, fevers: 0, smashed: 0, compWins: 0, bestScoreWeek: 0 },
        claimed: {}
      };
    } else {
      sp.goldMissions.progress = { dist: 0, dodges: 0, fevers: 0, smashed: 0, compWins: 0, bestScoreWeek: 0, ...(sp.goldMissions.progress || {}) };
      if (!sp.goldMissions.claimed || typeof sp.goldMissions.claimed !== 'object') sp.goldMissions.claimed = {};
    }
    sp.xp = Math.max(0, Math.floor(Number(sp.xp) || 0));
    sp.bonusClaimed = Math.max(0, Math.floor(Number(sp.bonusClaimed) || 0));
    sp.goldUnlocked = Boolean(sp.goldUnlocked);
    return sp;
  }

  function getPassMissionBucket(sp, scope) {
    if (scope === 'weekly') return sp.weeklyMissions;
    if (scope === 'gold') return sp.goldMissions;
    return sp.dailyMissions;
  }

  function getPassMissionList(scope) {
    if (scope === 'weekly') return DATA.PASS_WEEKLY_MISSIONS || [];
    if (scope === 'gold') return DATA.PASS_GOLD_MISSIONS || [];
    return DATA.PASS_DAILY_MISSIONS || [];
  }

  function getClaimablePassDailyMissions() {
    const sp = ensureSeasonPass();
    const prog = (sp.dailyMissions && sp.dailyMissions.progress) || {};
    const claimed = (sp.dailyMissions && sp.dailyMissions.claimed) || {};
    return (DATA.PASS_DAILY_MISSIONS || []).filter((m) => Math.floor(prog[m.metric] || 0) >= m.target && !claimed[m.id]);
  }

  function getClaimablePassWeeklyMissions() {
    const sp = ensureSeasonPass();
    const prog = (sp.weeklyMissions && sp.weeklyMissions.progress) || {};
    const claimed = (sp.weeklyMissions && sp.weeklyMissions.claimed) || {};
    return (DATA.PASS_WEEKLY_MISSIONS || []).filter((m) => Math.floor(prog[m.metric] || 0) >= m.target && !claimed[m.id]);
  }

  function getClaimablePassGoldMissions(ignoreLock = false) {
    const sp = ensureSeasonPass();
    if (!ignoreLock && !sp.goldUnlocked) return [];
    const prog = (sp.goldMissions && sp.goldMissions.progress) || {};
    const claimed = (sp.goldMissions && sp.goldMissions.claimed) || {};
    return (DATA.PASS_GOLD_MISSIONS || []).filter((m) => Math.floor(prog[m.metric] || 0) >= m.target && !claimed[m.id]);
  }

  function getAllClaimablePassMissions() {
    return [
      ...getClaimablePassDailyMissions(),
      ...getClaimablePassWeeklyMissions(),
      ...getClaimablePassGoldMissions(false)
    ];
  }

  let pendingSpSkip = null;

  function claimPassMission(scope, mission) {
    if (!mission) return;
    const sp = ensureSeasonPass();
    if (scope === 'gold' && !sp.goldUnlocked) {
      openGoldPassPurchase();
      return;
    }
    const bucket = getPassMissionBucket(sp, scope);
    if (!bucket) return;
    const prog = bucket.progress || {};
    const claimed = bucket.claimed || {};
    if (claimed[mission.id]) return;
    if (Math.floor(prog[mission.metric] || 0) < mission.target) return;
    const prevBonus = getSeasonPassProgress().bonusEarned;
    bucket.claimed[mission.id] = true;
    const xpGain = addSeasonPassXp(mission.xp || 100);
    const afterProg = getSeasonPassProgress();
    const scopeLabel = scope === 'gold' ? '골드 전용 미션' : (scope === 'weekly' ? '주간 패스 미션' : '일일 패스 미션');
    SFX.reward();
    persistSave(true);
    refreshAllMenus();
    if (afterProg.bonusEarned > prevBonus) {
      showToast(`${scopeLabel} 완료! +${xpGain} XP (보너스 다이아 상자 달성!)`);
    } else if (afterProg.isMax) {
      showToast(`${scopeLabel} 완료! 보너스 +${xpGain} XP (${afterProg.bonusCurXp}/${afterProg.bonusXpStep})`);
    } else {
      showToast(`${scopeLabel} 완료! 시즌 패스 +${xpGain} XP 획득`);
    }
  }

  function claimAllPassMissions(scope) {
    const sp = ensureSeasonPass();
    if (scope === 'gold' && !sp.goldUnlocked) {
      openGoldPassPurchase();
      return;
    }
    const readyList = scope === 'weekly'
      ? getClaimablePassWeeklyMissions()
      : (scope === 'gold' ? getClaimablePassGoldMissions(false) : getClaimablePassDailyMissions());
    if (!readyList.length) return;
    const bucket = getPassMissionBucket(sp, scope);
    const prevBonus = getSeasonPassProgress().bonusEarned;
    let totalXp = 0;
    readyList.forEach((m) => {
      if (!bucket.claimed[m.id]) {
        bucket.claimed[m.id] = true;
        totalXp += addSeasonPassXp(m.xp || 100);
      }
    });
    if (totalXp <= 0) return;
    const afterProg = getSeasonPassProgress();
    const scopeLabel = scope === 'gold' ? '골드 전용 미션' : (scope === 'weekly' ? '주간 패스 미션' : '일일 패스 미션');
    SFX.reward();
    persistSave(true);
    refreshAllMenus();
    if (afterProg.bonusEarned > prevBonus) {
      showToast(`${scopeLabel} ${readyList.length}개 수령! +${totalXp.toLocaleString('ko-KR')} XP (보너스 다이아 상자 달성!)`);
    } else {
      showToast(`${scopeLabel} ${readyList.length}개 일괄 수령! 시즌 패스 +${totalXp.toLocaleString('ko-KR')} XP`);
    }
  }

  function claimPassDailyMission(mission) {
    claimPassMission('daily', mission);
  }

  function getSeasonPassProgress() {
    const spCfg = DATA.SEASON_PASS || { xpPerTier: 100, maxTier: 80, bonusXpStep: 500, tiers: [] };
    const sp = ensureSeasonPass();
    const xpPerTier = spCfg.xpPerTier || 100;
    const maxTier = spCfg.maxTier || 80;
    const bonusXpStep = spCfg.bonusXpStep || 500;
    const baseMaxXp = maxTier * xpPerTier;
    const isMax = sp.xp >= baseMaxXp;
    const tier = isMax ? maxTier : Math.floor(sp.xp / xpPerTier);
    const overflowXp = isMax ? (sp.xp - baseMaxXp) : 0;
    const bonusEarned = isMax ? Math.floor(overflowXp / bonusXpStep) : 0;
    const bonusClaimed = Math.max(0, Math.floor(Number(sp.bonusClaimed) || 0));
    const bonusClaimable = Math.max(0, bonusEarned - bonusClaimed);
    const bonusCurXp = isMax ? (overflowXp % bonusXpStep) : 0;
    const curXp = isMax ? bonusCurXp : (sp.xp % xpPerTier);
    const reqXp = isMax ? bonusXpStep : xpPerTier;
    const pct = Math.min(100, (curXp / reqXp) * 100);
    return {
      tier, maxTier, totalXp: sp.xp, curXp, reqXp, xpPerTier,
      pct, isMax, bonusXpStep, bonusEarned, bonusClaimed, bonusClaimable, bonusCurXp
    };
  }

  function addSeasonPassXp(amount) {
    const add = Math.max(0, Math.floor(Number(amount) || 0));
    if (add <= 0) return 0;
    const sp = ensureSeasonPass();
    sp.xp += add;
    return add;
  }

  function claimSeasonPassBonusChests(silentToast = false) {
    const sp = ensureSeasonPass();
    const prog = getSeasonPassProgress();
    const count = prog.bonusClaimable;
    if (count <= 0) return 0;
    const bonusChestId = (DATA.SEASON_PASS && DATA.SEASON_PASS.bonusReward && DATA.SEASON_PASS.bonusReward.chest) || 'gold';
    const bonusChestDef = (DATA.CHESTS && DATA.CHESTS[bonusChestId]) || { name: '골드 상자' };
    sp.bonusClaimed = (sp.bonusClaimed || 0) + count;
    save.chestBag = save.chestBag || { wood: 0, silver: 0, gold: 0, diamond: 0 };
    save.chestBag[bonusChestId] = (save.chestBag[bonusChestId] || 0) + count;
    if (!silentToast) {
      SFX.chestJackpot();
      persistSave(true);
      refreshAllMenus();
      showToast(`시즌 패스 보너스! ${bonusChestDef.name} ${count}개 획득 (상자 보관함)`);
    }
    return count;
  }

  function getSeasonDaysLeft() {
    if (DATA.getGameSeasonInfo) return DATA.getGameSeasonInfo().daysLeft;
    const endsAt = (DATA.SEASON_PASS && DATA.SEASON_PASS.endsAt) || 0;
    return Math.max(0, Math.ceil((endsAt - Date.now()) / 86400000));
  }

  function closeSeasonPassSkipModal() {
    pendingSpSkip = null;
    if (el.spSkipOverlay) el.spSkipOverlay.classList.add('hidden');
  }

  function skipSeasonPassTier(targetTier = null) {
    const prog = getSeasonPassProgress();
    if (prog.isMax) {
      showToast('이미 시즌 패스 최고 티어입니다.');
      return;
    }
    const destTier = targetTier == null
      ? Math.min(prog.maxTier, prog.tier + 1)
      : Math.max(prog.tier + 1, Math.min(prog.maxTier, Math.floor(Number(targetTier) || (prog.tier + 1))));
    const tiersToSkip = destTier - prog.tier;
    if (tiersToSkip <= 0) return;
    const costPerTier = (DATA.SEASON_PASS && DATA.SEASON_PASS.skipGemCost) || 100;
    const totalCost = tiersToSkip * costPerTier;
    const curGems = save.gems || 0;
    if (curGems < totalCost) {
      showToast(`보석이 부족합니다. (보유 ${curGems.toLocaleString('ko-KR')} / 필요 ${totalCost.toLocaleString('ko-KR')})`);
      return;
    }
    pendingSpSkip = {
      fromTier: prog.tier,
      destTier,
      tiersToSkip,
      totalCost,
      xpGain: tiersToSkip * prog.xpPerTier
    };
    if (el.spSkipTierRange) {
      el.spSkipTierRange.textContent = `Lv.${prog.tier} → Lv.${destTier}`;
    }
    if (el.spSkipDesc) {
      el.spSkipDesc.textContent = tiersToSkip === 1
        ? `보석 ${totalCost.toLocaleString('ko-KR')}개로 1티어를 건너뜁니다.`
        : `보석 ${totalCost.toLocaleString('ko-KR')}개로 ${tiersToSkip}티어를 한 번에 건너뜁니다.`;
    }
    if (el.spSkipBalance) {
      el.spSkipBalance.textContent = `보유 보석 ${curGems.toLocaleString('ko-KR')} → ${(curGems - totalCost).toLocaleString('ko-KR')}`;
    }
    if (el.spSkipConfirmTxt) {
      el.spSkipConfirmTxt.textContent = `${totalCost.toLocaleString('ko-KR')} 건너뛰기`;
    }
    if (el.spSkipOverlay) {
      el.spSkipOverlay.classList.remove('hidden');
    } else {
      confirmSeasonPassSkip();
    }
  }

  function confirmSeasonPassSkip() {
    if (!pendingSpSkip) return;
    const req = pendingSpSkip;
    const prog = getSeasonPassProgress();
    if (prog.isMax) {
      closeSeasonPassSkipModal();
      showToast('이미 시즌 패스 최고 티어입니다.');
      return;
    }
    const curGems = save.gems || 0;
    if (curGems < req.totalCost) {
      closeSeasonPassSkipModal();
      showToast(`보석이 부족합니다. (보유 ${curGems.toLocaleString('ko-KR')} / 필요 ${req.totalCost.toLocaleString('ko-KR')})`);
      return;
    }
    save.gems = curGems - req.totalCost;
    addSeasonPassXp(req.xpGain);
    closeSeasonPassSkipModal();
    SFX.reward();
    persistSave(true);
    refreshAllMenus();
    showToast(`시즌 패스 Lv.${req.destTier} 달성! (보석 -${req.totalCost.toLocaleString('ko-KR')})`);
  }

  function getUnclaimedSeasonPassRewards() {
    const spCfg = DATA.SEASON_PASS || { tiers: [] };
    const sp = ensureSeasonPass();
    const prog = getSeasonPassProgress();
    const list = [];
    (spCfg.tiers || []).forEach((row) => {
      if (row.tier > prog.tier) return;
      const key = String(row.tier);
      if (row.free && !sp.claimedFree[key]) {
        list.push({ tier: row.tier, track: 'free', rw: row.free });
      }
      if (row.gold && sp.goldUnlocked && !sp.claimedGold[key]) {
        list.push({ tier: row.tier, track: 'gold', rw: row.gold });
      }
    });
    return list;
  }

  function grantSeasonPassReward(tierNum, track, rw, silentToast = false) {
    if (!rw) return null;
    const sp = ensureSeasonPass();
    const prog = getSeasonPassProgress();
    if (tierNum > prog.tier) return null;
    if (track === 'gold' && !sp.goldUnlocked) {
      if (!silentToast) showToast('골드 패스(₩9,900) 구매 후 수령할 수 있습니다.');
      return null;
    }
    const key = String(tierNum);
    const map = track === 'gold' ? sp.claimedGold : sp.claimedFree;
    if (map[key]) return null;
    map[key] = true;

    let note = rw.label.replace('\n', ' ');
    if (rw.kind === 'gold') {
      save.gold += rw.amount;
    } else if (rw.kind === 'gems') {
      save.gems = (save.gems || 0) + rw.amount;
    } else if (rw.kind === 'ticket') {
      save.gachaTickets = (save.gachaTickets || 0) + (rw.amount || 1);
    } else if (rw.kind === 'chest') {
      save.chestBag = save.chestBag || { wood: 0, silver: 0, gold: 0, diamond: 0 };
      save.chestBag[rw.chest] = (save.chestBag[rw.chest] || 0) + (rw.amount || 1);
    } else if (rw.kind === 'skin' && rw.skinId) {
      const sk = DATA.getSkinById(rw.skinId);
      if (sk) {
        const rarInfo = (DATA.SKIN_RARITIES && DATA.SKIN_RARITIES[sk.rarity]) || DATA.SKIN_RARITIES.mythic;
        if (!save.unlockedSkins.includes(sk.id)) {
          save.unlockedSkins.push(sk.id);
          if (save.unlockedChars.includes(sk.charId)) {
            save.equippedSkins = save.equippedSkins || {};
            save.equippedSkins[sk.charId] = sk.id;
          }
          note = `${rarInfo.name} 스킨 [${sk.name}] 획득`;
        } else {
          const dupMil = (DATA.SKIN_GACHA && typeof DATA.SKIN_GACHA.dupMileageBonus === 'number')
            ? DATA.SKIN_GACHA.dupMileageBonus
            : 1;
          save.gold += rarInfo.dupGold;
          save.mileage = (save.mileage || 0) + dupMil;
          note = `[${sk.name}] 중복 보상 +${rarInfo.dupGold}G · 마일리지 +${dupMil}`;
        }
      }
    }

    if (!silentToast) {
      if (rw.kind === 'skin') SFX.chestJackpot();
      else SFX.reward();
      persistSave();
      refreshAllMenus();
      showToast(`${tierNum}티어 ${track === 'gold' ? '골드' : '무료'} 보상 수령: ${note}`);
    }
    return rw;
  }

  function claimAllSeasonPassRewards() {
    const ready = getUnclaimedSeasonPassRewards();
    const prog = getSeasonPassProgress();
    if (!ready.length && prog.bonusClaimable <= 0) return;
    let gSum = 0;
    let gemSum = 0;
    let chestSum = 0;
    let tickSum = 0;
    let gotSkin = false;
    ready.forEach((it) => {
      const rw = grantSeasonPassReward(it.tier, it.track, it.rw, true);
      if (!rw) return;
      if (rw.kind === 'gold') gSum += rw.amount;
      else if (rw.kind === 'gems') gemSum += rw.amount;
      else if (rw.kind === 'chest') chestSum += (rw.amount || 1);
      else if (rw.kind === 'ticket') tickSum += (rw.amount || 1);
      else if (rw.kind === 'skin') gotSkin = true;
    });
    const bonusChests = claimSeasonPassBonusChests(true);
    chestSum += bonusChests;
    const totalCount = ready.length + bonusChests;
    if (totalCount <= 0) return;
    if (gotSkin || bonusChests > 0) SFX.chestJackpot();
    else SFX.reward();
    persistSave(true);
    refreshAllMenus();
    const parts = [];
    if (gSum > 0) parts.push(`골드 ${gSum.toLocaleString('ko-KR')}G`);
    if (gemSum > 0) parts.push(`보석 ${gemSum}`);
    if (chestSum > 0) parts.push(`상자 ${chestSum}개`);
    if (tickSum > 0) parts.push(`뽑기권 ${tickSum}장`);
    if (gotSkin) parts.push('신화 스킨');
    showToast(`시즌 패스 보상 ${totalCount}건 수령 (${parts.join(' · ')})`);
  }

  function formatSeasonPassIconHtml(rw) {
    if (rw.kind === 'gold') {
      return `<div class="sp-rw-box"><img src="assets/design/item_coin.png?v=${ASSET_VER}" alt="골드" class="sp-rw-art" /></div>`;
    }
    if (rw.kind === 'gems') {
      return `<div class="sp-rw-box">${uiIcon('gem', 'xl', 'sp-rw-gem')}</div>`;
    }
    if (rw.kind === 'ticket') {
      return `<div class="sp-rw-box"><img src="assets/ui/gacha_ticket.png?v=${ASSET_VER}" alt="뽑기권" class="sp-rw-art" /></div>`;
    }
    if (rw.kind === 'chest') {
      const ch = DATA.CHESTS[rw.chest] || DATA.CHESTS.wood;
      return `<div class="sp-rw-box"><img src="${ch.icon}?v=${ASSET_VER}" alt="${ch.name}" class="sp-rw-art chest" /></div>`;
    }
    if (rw.kind === 'skin') {
      const sk = DATA.getSkinById(rw.skinId);
      const chDef = getCharDef(sk ? sk.charId : 'fashionista');
      const avSrc = getSkinAvatar(chDef, sk);
      const flt = getSkinFilter(sk);
      return `<div class="sp-rw-box"><img src="${avSrc}" alt="${sk ? sk.name : '신화 스킨'}" class="sp-rw-art skin" style="${flt ? `filter:${flt};` : ''}" /></div>`;
    }
    return '<div class="sp-rw-box"></div>';
  }

  function updateHomeSeasonPassUI() {
    if (!DATA.SEASON_PASS) return;
    const sp = ensureSeasonPass();
    const prog = getSeasonPassProgress();
    const unclaimed = getUnclaimedSeasonPassRewards();
    const readyMissions = getAllClaimablePassMissions();
    const totalReady = unclaimed.length + prog.bonusClaimable + readyMissions.length;
    if (el.homePassFill) el.homePassFill.style.width = `${prog.pct.toFixed(1)}%`;
    if (el.homePassLv) {
      el.homePassLv.textContent = prog.isMax
        ? `보너스 · ${prog.bonusCurXp}/${prog.bonusXpStep}`
        : `Lv.${prog.tier} · ${prog.curXp}/${prog.xpPerTier}`;
    }
    if (el.homePassDot) {
      el.homePassDot.classList.toggle('hidden', totalReady <= 0);
      el.homePassDot.textContent = totalReady > 9 ? '9+' : String(totalReady);
    }
    if (el.btnHomeSeasonPass) {
      el.btnHomeSeasonPass.classList.toggle('gold-active', sp.goldUnlocked);
    }
  }

  function renderSeasonPassModal() {
    if (!el.spTrack || !DATA.SEASON_PASS) return;
    const spCfg = DATA.SEASON_PASS;
    const sp = ensureSeasonPass();
    const prog = getSeasonPassProgress();
    const unclaimed = getUnclaimedSeasonPassRewards();
    const readyDaily = getClaimablePassDailyMissions();
    const readyWeekly = getClaimablePassWeeklyMissions();
    const readyGold = getClaimablePassGoldMissions(false);
    const completedLockedGold = sp.goldUnlocked ? [] : getClaimablePassGoldMissions(true);
    const readyMissions = [...readyDaily, ...readyWeekly, ...readyGold];
    const totalClaimable = unclaimed.length + prog.bonusClaimable;
    currentSpTab = (currentSpTab === 'missions' || currentSpTab === 'showcase') ? currentSpTab : 'rewards';
    if (currentSpMissionSubtab !== 'daily' && currentSpMissionSubtab !== 'weekly' && currentSpMissionSubtab !== 'gold') {
      currentSpMissionSubtab = 'daily';
    }

    if (el.btnSpTabRewards) {
      el.btnSpTabRewards.classList.toggle('active', currentSpTab === 'rewards');
      el.btnSpTabRewards.setAttribute('aria-selected', String(currentSpTab === 'rewards'));
    }
    if (el.btnSpTabMissions) {
      el.btnSpTabMissions.classList.toggle('active', currentSpTab === 'missions');
      el.btnSpTabMissions.setAttribute('aria-selected', String(currentSpTab === 'missions'));
    }
    if (el.btnSpTabShowcase) {
      el.btnSpTabShowcase.classList.toggle('active', currentSpTab === 'showcase');
      el.btnSpTabShowcase.setAttribute('aria-selected', String(currentSpTab === 'showcase'));
    }
    if (el.spRewardsPane) el.spRewardsPane.classList.toggle('hidden', currentSpTab !== 'rewards');
    if (el.spMissionsPane) el.spMissionsPane.classList.toggle('hidden', currentSpTab !== 'missions');
    if (el.spShowcasePane) el.spShowcasePane.classList.toggle('hidden', currentSpTab !== 'showcase');
    if (el.spMissionDot) {
      el.spMissionDot.classList.toggle('hidden', readyMissions.length <= 0);
      el.spMissionDot.textContent = readyMissions.length > 9 ? '9+' : String(readyMissions.length);
    }
    renderSeasonPassShowcaseInfo(sp, prog);

    if (el.spHudGems) {
      el.spHudGems.textContent = (save.gems || 0).toLocaleString('ko-KR');
    }
    if (el.spTierPill) {
      el.spTierPill.textContent = prog.isMax ? `${prog.maxTier}` : `${prog.tier}`;
      el.spTierPill.classList.toggle('is-max', Boolean(prog.isMax));
    }
    if (el.btnSpClaimAll) {
      el.btnSpClaimAll.classList.toggle('hidden', totalClaimable === 0);
      el.btnSpClaimAll.textContent = `모두 받기 (${totalClaimable})`;
    }
    if (el.spXpFill) el.spXpFill.style.width = `${prog.pct.toFixed(1)}%`;
    if (el.spXpText) {
      el.spXpText.textContent = prog.isMax
        ? `보너스 ${prog.bonusCurXp}/${prog.bonusXpStep}`
        : `${prog.curXp}/${prog.xpPerTier}`;
    }
    if (el.btnSpSkipTier) {
      const skipCost = spCfg.skipGemCost || 100;
      el.btnSpSkipTier.innerHTML = `${uiIcon('skip', 'xs', 'sp-btn-ico')}<span>1티어</span>${uiIcon('gem', 'xs', 'sp-btn-ico')}<span>${skipCost}</span>`;
      el.btnSpSkipTier.disabled = prog.isMax;
      el.btnSpSkipTier.classList.toggle('hidden', prog.isMax);
    }
    if (el.spSeasonTimer) {
      const daysLeft = getSeasonDaysLeft();
      el.spSeasonTimer.textContent = daysLeft > 0
        ? `종료 D-${daysLeft}`
        : '얼음황제 뽑기 출시';
    }
    if (el.btnBuyGoldPass) el.btnBuyGoldPass.classList.toggle('hidden', sp.goldUnlocked);
    if (el.spGoldActivePill) el.spGoldActivePill.classList.toggle('hidden', !sp.goldUnlocked);

    const subtabButtons = [
      { key: 'daily', btn: el.btnSpMsubDaily, dot: el.spMsubDotDaily, count: readyDaily.length },
      { key: 'weekly', btn: el.btnSpMsubWeekly, dot: el.spMsubDotWeekly, count: readyWeekly.length },
      { key: 'gold', btn: el.btnSpMsubGold, dot: el.spMsubDotGold, count: readyGold.length }
    ];
    subtabButtons.forEach(({ key, btn, dot, count }) => {
      if (btn) {
        const isAct = currentSpMissionSubtab === key;
        btn.classList.toggle('active', isAct);
        btn.setAttribute('aria-selected', String(isAct));
      }
      if (dot) {
        dot.classList.toggle('hidden', count <= 0);
        dot.textContent = count > 9 ? '9+' : String(count);
      }
    });

    const activeScope = currentSpMissionSubtab;
    const isGoldScope = activeScope === 'gold';
    const isWeeklyScope = activeScope === 'weekly';
    const activeReadyList = isWeeklyScope ? readyWeekly : (isGoldScope ? readyGold : readyDaily);

    const formatQuestRefreshCountdown = (mode) => {
      const now = new Date();
      const target = new Date(now.getTime());
      if (mode === 'weekly') {
        const dow = now.getDay(); // 0=Sun..6=Sat
        const daysUntilMon = dow === 0 ? 1 : (8 - dow);
        target.setDate(now.getDate() + daysUntilMon);
        target.setHours(0, 0, 0, 0);
      } else {
        target.setDate(now.getDate() + 1);
        target.setHours(0, 0, 0, 0);
      }
      const diffMin = Math.max(1, Math.floor((target.getTime() - now.getTime()) / 60000));
      const days = Math.floor(diffMin / 1440);
      const hours = Math.floor((diffMin % 1440) / 60);
      const mins = diffMin % 60;
      if (days > 0) return `새로고침까지 ${days}일 ${hours}시간`;
      return `새로고침까지 ${hours}시간 ${mins}분`;
    };

    if (el.btnSpMissionClaimAll) {
      const canBatch = activeReadyList.length >= 1;
      el.btnSpMissionClaimAll.classList.toggle('hidden', !canBatch);
      if (canBatch) {
        const batchXp = activeReadyList.reduce((acc, m) => acc + (m.xp || 0), 0);
        el.btnSpMissionClaimAll.innerHTML = `<span class="bsq-cta-txt">모두 받기 (+${batchXp.toLocaleString('ko-KR')} XP)</span>`;
      }
    }

    if (el.spMissionsBanner) {
      el.spMissionsBanner.classList.toggle('weekly-mode', isWeeklyScope);
      el.spMissionsBanner.classList.toggle('gold-mode', isGoldScope);
      const cdTxt = formatQuestRefreshCountdown(isWeeklyScope || isGoldScope ? 'weekly' : 'daily');
      if (isGoldScope) {
        el.spMissionsBanner.innerHTML = `<span class="bsq-cd-pill">${cdTxt}</span><span class="bsq-banner-copy">골드 패스 전용 주간 퀘스트 6종 · 최대 +2,400 XP 추가 획득</span>`;
      } else if (isWeeklyScope) {
        el.spMissionsBanner.innerHTML = `<span class="bsq-cd-pill">${cdTxt}</span><span class="bsq-banner-copy">시즌 주간 퀘스트 6종 · 완료 시 최대 +1,200 XP 획득</span>`;
      } else {
        el.spMissionsBanner.innerHTML = `<span class="bsq-cd-pill">${cdTxt}</span><span class="bsq-banner-copy">일일 시즌 퀘스트 5종 · 최대 +400 XP (80티어 완료 후 1,200 XP마다 골드 상자)</span>`;
      }
    }

    if (el.spGoldMissionUpsell) {
      const showUpsell = isGoldScope && !sp.goldUnlocked;
      el.spGoldMissionUpsell.classList.toggle('hidden', !showUpsell);
      if (showUpsell) {
        const lockedCount = completedLockedGold.length;
        if (lockedCount > 0) {
          const lockedXp = completedLockedGold.reduce((acc, m) => acc + (m.xp || 0), 0);
          if (el.spGoldUpsellTitle) {
            el.spGoldUpsellTitle.textContent = `완료된 골드 퀘스트 ${lockedCount}개 대기 중 (+${lockedXp.toLocaleString('ko-KR')} XP)`;
          }
          if (el.spGoldUpsellSub) {
            el.spGoldUpsellSub.textContent = '골드 패스를 활성화하면 완료한 전용 퀘스트 XP를 지금 바로 수령할 수 있습니다.';
          }
        } else {
          if (el.spGoldUpsellTitle) el.spGoldUpsellTitle.textContent = '골드 패스 전용 주간 퀘스트';
          if (el.spGoldUpsellSub) {
            el.spGoldUpsellSub.textContent = '진행도는 지금도 누적되며, 골드 패스 활성화 시 주간 최대 +2,400 XP를 즉시 수령할 수 있습니다.';
          }
        }
      }
    }

    if (el.spMissionsList) {
      el.spMissionsList.innerHTML = '';
      const bucket = getPassMissionBucket(sp, activeScope) || { progress: {}, claimed: {} };
      const mProg = bucket.progress || {};
      const mClaimed = bucket.claimed || {};
      const goldLocked = isGoldScope && !sp.goldUnlocked;
      const scopeSubLabel = isGoldScope ? '골드 패스 주간 퀘스트' : (isWeeklyScope ? '시즌 주간 퀘스트' : '시즌 일일 퀘스트');
      const lockSvg = '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><rect x="4" y="9" width="12" height="8.5" rx="2" fill="#0b1530"/><path d="M6.8 9V6.6a3.2 3.2 0 1 1 6.4 0V9" fill="none" stroke="#0b1530" stroke-width="2.2" stroke-linecap="round"/></svg>';
      const checkSvg = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M3 8.4l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

      const orderedMissions = getPassMissionList(activeScope)
        .map((m, idx) => {
          const cur = Math.min(m.target, Math.floor(mProg[m.metric] || 0));
          const isDone = cur >= m.target;
          const isClaimed = Boolean(mClaimed[m.id]);
          const rank = isClaimed ? 2 : (isDone ? 0 : 1);
          return { m, idx, cur, isDone, isClaimed, rank };
        })
        .sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx));

      orderedMissions.forEach(({ m, cur, isDone, isClaimed }) => {
        const pct = Math.min(100, (cur / m.target) * 100);
        const card = document.createElement('div');
        const scopeCls = isGoldScope ? ' gold-exclusive has-ribbon' : (isWeeklyScope ? ' weekly-mission' : '');
        const stateCls = isClaimed ? ' claimed' : (isDone ? (goldLocked ? ' gold-locked-done' : ' ready') : (goldLocked ? ' gold-locked' : ''));
        card.className = `sp-mission-card bsq-card${scopeCls}${stateCls}`;

        const ribbonHtml = isGoldScope
          ? `<div class="bsq-ribbon gold"><span class="bsq-ribbon-ico">${goldLocked ? lockSvg : uiIcon('crown', 'xs')}</span><span class="bsq-ribbon-txt">골드 패스 전용</span></div>`
          : '';
        const statusChipHtml = isClaimed
          ? `<span class="bsq-state-chip done">${checkSvg}<span>완료</span></span>`
          : (isDone && !goldLocked
            ? '<span class="bsq-state-chip claim">받기!</span>'
            : (isDone && goldLocked ? '<span class="bsq-state-chip unlock">패스 해금</span>' : ''));

        card.innerHTML = `
          ${ribbonHtml}
          <div class="bsq-surface">
            <div class="bsq-top">
              <div class="bsq-emblem" aria-hidden="true">${uiIcon(m.iconKey || 'm_play', 'xl', 'bsq-emblem-img')}</div>
              <div class="bsq-copy">
                <div class="bsq-title">${m.title}</div>
                <div class="bsq-sub">${scopeSubLabel}</div>
              </div>
              ${statusChipHtml}
            </div>
            <div class="bsq-foot">
              <div class="bsq-bar-track">
                <div class="bsq-bar-fill${isDone ? ' is-full' : ''}" style="width:${pct.toFixed(1)}%"></div>
                <span class="bsq-bar-txt">${cur.toLocaleString('ko-KR')}/${m.target.toLocaleString('ko-KR')}${m.unit}</span>
              </div>
              <div class="bsq-reward-xp">
                <span class="bsq-xp-tag">XP</span>
                <span class="bsq-xp-val">${m.xp}</span>
              </div>
            </div>
          </div>
        `;

        if (!isClaimed) {
          if (isDone && !goldLocked) {
            card.setAttribute('role', 'button');
            card.tabIndex = 0;
            card.onclick = () => claimPassMission(activeScope, m);
          } else if (goldLocked) {
            card.setAttribute('role', 'button');
            card.tabIndex = 0;
            card.onclick = () => openGoldPassPurchase();
          }
        }
        el.spMissionsList.appendChild(card);
      });
    }

    el.spTrack.innerHTML = '';
    let focusCol = null;

    const buildCard = (tierNum, track, rw, reached) => {
      const isGold = track === 'gold';
      const claimedMap = isGold ? sp.claimedGold : sp.claimedFree;
      const isClaimed = Boolean(claimedMap[String(tierNum)]);
      const canClaim = reached && !isClaimed && (!isGold || sp.goldUnlocked);
      const needsPass = reached && isGold && !sp.goldUnlocked;
      const isFinal = tierNum === spCfg.maxTier;
      const isDiamondMilestone = isGold && !isFinal && rw && rw.kind === 'chest' && rw.chest === 'diamond';
      const isFreeStar = !isGold && (isFinal || (rw && rw.kind === 'chest' && (rw.chest === 'diamond' || rw.chest === 'gold')) || (rw && rw.kind === 'ticket'));
      const showPadlock = !isClaimed && !canClaim && (isGold ? (!sp.goldUnlocked || !reached) : !reached);

      const card = document.createElement('div');
      card.className = `sp-card sp-v3-card ${isGold ? 'gold-track' : 'free-track'}${isFinal ? ' tier-final' : ''}${isDiamondMilestone ? ' tier-milestone' : ''}${isFreeStar ? ' free-star' : ''}${isClaimed ? ' claimed' : (canClaim ? ' ready' : ' locked')}`;
      card.setAttribute('role', 'button');
      card.tabIndex = 0;

      const lockBadgeHtml = showPadlock
        ? `<span class="sp-v3-lock-badge${needsPass ? ' needs-pass' : ''}" aria-hidden="true"><svg viewBox="0 0 18 18" width="13" height="13"><rect x="3.5" y="8" width="11" height="7.5" rx="2" fill="currentColor"/><path d="M6 8V5.8a3 3 0 0 1 6 0V8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></span>`
        : '';
      const claimedBadgeHtml = isClaimed
        ? `<span class="sp-v3-done-badge" aria-label="수령 완료">${uiIcon('check', 'xs', 'sp-btn-ico')}</span>`
        : '';

      card.innerHTML = `
        <span class="sp-v3-card-sheen" aria-hidden="true"></span>
        ${lockBadgeHtml}
        ${claimedBadgeHtml}
        <div class="sp-v3-card-inner">
          ${isGold && isFinal ? '<span class="sp-final-tag">MYTHIC · 80</span>' : ''}
          ${isGold && isFinal ? '<span class="sp-final-aura-bg" aria-hidden="true"></span>' : ''}
          ${formatSeasonPassIconHtml(rw)}
          <div class="sp-rw-lbl">${rw.label}</div>
        </div>
      `;

      const handleAction = () => {
        if (canClaim) {
          grantSeasonPassReward(tierNum, track, rw, false);
        } else if (isClaimed) {
          if (isGold && isFinal) openSeasonPassShowcase();
        } else if (isGold && isFinal) {
          openSeasonPassShowcase();
        } else if (needsPass) {
          openGoldPassPurchase();
        } else {
          skipSeasonPassTier(tierNum);
        }
      };

      card.addEventListener('click', handleAction);
      card.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          handleAction();
        }
      });

      if (canClaim) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'sp-claim-btn sp-v3-claim-pill ready';
        pill.textContent = '받기';
        pill.onclick = (ev) => {
          ev.stopPropagation();
          grantSeasonPassReward(tierNum, track, rw, false);
        };
        card.appendChild(pill);
      } else if (needsPass) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'sp-claim-btn sp-v3-claim-pill gold-need';
        pill.innerHTML = `${uiIcon('crown', 'xs', 'sp-btn-ico')}<span>골드</span>`;
        pill.onclick = (ev) => {
          ev.stopPropagation();
          openGoldPassPurchase();
        };
        card.appendChild(pill);
      } else if (isGold && isFinal && !isClaimed) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'sp-claim-btn sp-v3-claim-pill preview-mythic';
        pill.textContent = '미리보기';
        pill.onclick = (ev) => {
          ev.stopPropagation();
          openSeasonPassShowcase();
        };
        card.appendChild(pill);
      }

      return card;
    };

    const skipUnitCost = spCfg.skipGemCost || 100;
    (spCfg.tiers || []).forEach((row) => {
      const reached = prog.tier >= row.tier;
      const isNext = !reached && row.tier === prog.tier + 1;
      const isFinalTier = row.tier === spCfg.maxTier;
      const rightReached = isFinalTier ? Boolean(prog.isMax) : (prog.tier >= row.tier + 1);
      const col = document.createElement('div');
      col.className = `sp-col sp-v3-col${isFinalTier ? ' tier-final' : ''}${reached ? ' col-reached' : ''}`;
      col.appendChild(buildCard(row.tier, 'gold', row.gold, reached));

      const tierCell = document.createElement('div');
      tierCell.className = `sp-tier-cell sp-v3-rail-cell${reached ? ' reached rail-left-on' : (isNext ? ' next-tier' : '')}${rightReached ? ' rail-right-on' : ''}`;
      if (isNext) {
        const skipNode = document.createElement('button');
        skipNode.type = 'button';
        skipNode.className = 'sp-tier-node sp-v3-node next-tier next-skip-btn';
        skipNode.title = `1티어 건너뛰기 (보석 ${skipUnitCost.toLocaleString('ko-KR')}개)`;
        skipNode.innerHTML = `<span class="sp-node-num">${row.tier}</span><span class="sp-node-skip-cost">${uiIcon('gem', 'xs', 'sp-btn-ico')}${skipUnitCost.toLocaleString('ko-KR')}</span>`;
        skipNode.onclick = () => skipSeasonPassTier(row.tier);
        tierCell.appendChild(skipNode);
      } else {
        const node = document.createElement('div');
        node.className = `sp-tier-node sp-v3-node${reached ? ' reached' : ''}`;
        node.textContent = String(row.tier);
        tierCell.appendChild(node);
      }
      col.appendChild(tierCell);

      col.appendChild(buildCard(row.tier, 'free', row.free, reached));

      const hasReadyHere = reached && (!sp.claimedFree[String(row.tier)] || (sp.goldUnlocked && !sp.claimedGold[String(row.tier)]));
      if (!focusCol && (hasReadyHere || !reached)) {
        focusCol = col;
      }
      el.spTrack.appendChild(col);
    });

    // End-of-Pass Brawl Stars Style Bonus Chest Panel
    const bonusCol = document.createElement('div');
    bonusCol.className = 'sp-col sp-v3-col tier-bonus';
    const bonusChestId = (spCfg.bonusReward && spCfg.bonusReward.chest) || 'gold';
    const bChest = (DATA.CHESTS && DATA.CHESTS[bonusChestId]) || { icon: 'assets/chests/chest_gold_0.png', name: '골드 상자' };
    const bonusPct = prog.isMax ? Math.min(100, (prog.bonusCurXp / prog.bonusXpStep) * 100) : 0;
    const bonusWrap = document.createElement('div');
    bonusWrap.className = `sp-v3-bonus-wrap${prog.bonusClaimable > 0 ? ' ready' : (prog.isMax ? ' active' : ' locked')}`;
    bonusWrap.innerHTML = `
      <div class="sp-v3-bonus-card">
        <div class="sp-v3-bonus-card-inner">
          <img src="${bChest.icon}?v=${ASSET_VER}" alt="${bChest.name}" class="sp-v3-bonus-chest" />
          <span class="sp-v3-bonus-q" aria-hidden="true">?</span>
          <span class="sp-v3-bonus-gem-dot" aria-hidden="true">${uiIcon('gem', 'sm')}</span>
          <div class="sp-v3-bonus-card-lbl">${bChest.name} ×1</div>
        </div>
      </div>
      <div class="sp-v3-bonus-copy">
        <div class="sp-v3-bonus-heading">보너스!</div>
        <div class="sp-v3-bonus-desc">80티어 완료 후 <strong>${prog.bonusXpStep.toLocaleString('ko-KR')} XP</strong>마다<br />${bChest.name} 반복 지급</div>
        <div class="sp-v3-bonus-xp-row">
          <span class="sp-v3-bonus-xp-val">${prog.isMax ? `${prog.bonusCurXp} / ${prog.bonusXpStep}` : `${prog.bonusXpStep}`}</span>
          <span class="sp-v3-xp-tag mini">XP</span>
        </div>
        <div class="sp-bonus-prog-track sp-v3-bonus-bar">
          <div class="sp-bonus-prog-fill" style="width:${bonusPct.toFixed(1)}%"></div>
        </div>
        ${prog.bonusClaimed > 0 ? `<div class="sp-bonus-count">누적 ${prog.bonusClaimed}개 수령</div>` : ''}
      </div>
    `;
    const bonusCopy = bonusWrap.querySelector('.sp-v3-bonus-copy');
    const bonusBtn = document.createElement('button');
    bonusBtn.type = 'button';
    if (prog.bonusClaimable > 0) {
      bonusBtn.className = 'sp-claim-btn sp-v3-bonus-btn ready';
      bonusBtn.textContent = `보너스 받기 (${prog.bonusClaimable})`;
      bonusBtn.onclick = () => claimSeasonPassBonusChests(false);
    } else if (prog.isMax) {
      bonusBtn.className = 'sp-claim-btn sp-v3-bonus-btn done';
      bonusBtn.textContent = 'XP 적립 중';
      bonusBtn.disabled = true;
    } else {
      bonusBtn.className = 'sp-claim-btn sp-v3-bonus-btn locked';
      bonusBtn.textContent = '80티어 완료 후 해금';
      bonusBtn.disabled = true;
    }
    if (bonusCopy) bonusCopy.appendChild(bonusBtn);
    bonusCol.appendChild(bonusWrap);
    el.spTrack.appendChild(bonusCol);

    if (!focusCol && (prog.bonusClaimable > 0 || prog.isMax)) {
      focusCol = bonusCol;
    }

    if (currentSpTab === 'rewards' && focusCol && el.spTrack.scrollTo) {
      requestAnimationFrame(() => {
        try {
          const targetX = Math.max(0, focusCol.offsetLeft - el.spTrack.offsetLeft - 12);
          el.spTrack.scrollTo({ left: targetX, behavior: 'smooth' });
        } catch {}
      });
    }
  }

  // ===================== SEASON PASS MYTHIC SKIN LIVE SHOWCASE ENGINE =====================
  const SP_SHOWCASE_MODES = {
    run:      '얼음황제 전용 4프레임 질주 & 절대영도 오라',
    jump:     '만년설 도약 점프 & 빙결 충격파 이펙트',
    slide:    '초저공 빙판 슬라이드 & 얼음 파편 스파크',
    umbrella: '전용 [눈꽃 우산] 장착 — 비와 우박을 막아내는 황실 결계',
    mask:     '전용 [빙결 마스크] 장착 — 미세먼지·바이러스 차단 냉기',
    shield:   '전용 [빙결 구체 보호막] — 치명적 충돌을 흡수하는 결정 방벽',
    booster:  '전용 [혜성 부스터] — 은하 서리 추진으로 장애물 돌파!'
  };

  let spShowcaseMode = 'run';
  let spShowcaseRaf = 0;
  let spShowcaseAssets = null;
  let spShowcaseParticles = null;
  let spRailLastFrameIdx = -1;
  let spRailLastAuraIdx = -1;
  let spLootSummaryBuilt = false;

  function ensureSpShowcaseAssets() {
    if (spShowcaseAssets) return spShowcaseAssets;
    const ver = '20261121hd196';
    const loadImg = (src) => {
      const im = new Image();
      im.src = `${src}?v=${ver}`;
      return im;
    };
    spShowcaseAssets = {
      aura:    Array.from({ length: 6 }, (_, i) => loadImg(`assets/chars/ice_emperor_aura_${i}.png`)),
      run:     Array.from({ length: 4 }, (_, i) => loadImg(`assets/chars/ice_emperor_run_${i}.png`)),
      jump:    Array.from({ length: 4 }, (_, i) => loadImg(`assets/chars/ice_emperor_jump_${i}.png`)),
      slide:   Array.from({ length: 4 }, (_, i) => loadImg(`assets/chars/ice_emperor_slide_${i}.png`)),
      booster: Array.from({ length: 4 }, (_, i) => loadImg(`assets/chars/ice_emperor_booster_${i}.png`)),
      umbrella:   loadImg('assets/chars/ice_emperor_umbrella.png'),
      mask:       loadImg('assets/chars/ice_emperor_mask.png'),
      shield:     loadImg('assets/chars/ice_emperor_shield.png'),
      iceTile:    loadImg('assets/world/sp_ice_tile.png'),
      iceCrystal: loadImg('assets/world/sp_ice_crystal.png')
    };
    spShowcaseParticles = Array.from({ length: 34 }, (_, i) => ({
      x: ((i * 73) % 100) / 100,
      y: ((i * 41) % 100) / 100,
      r: 1.4 + (i % 4) * 0.9,
      vy: 0.04 + (i % 5) * 0.015,
      vx: -0.018 + (i % 3) * 0.014,
      tw: (i * 0.71) % (Math.PI * 2),
      kind: i % 3 === 0 ? 'star' : 'flake'
    }));
    return spShowcaseAssets;
  }

  function computeGoldPassTotals() {
    const tiers = (DATA.SEASON_PASS && DATA.SEASON_PASS.tiers) || [];
    const totals = { gems: 0, gold: 0, tickets: 0, diamondChests: 0, goldChests: 0 };
    tiers.forEach((row) => {
      const g = row && row.gold;
      if (!g) return;
      if (g.kind === 'gems') totals.gems += g.amount || 0;
      else if (g.kind === 'gold') totals.gold += g.amount || 0;
      else if (g.kind === 'ticket') totals.tickets += g.amount || 0;
      else if (g.kind === 'chest') {
        if (g.chest === 'diamond') totals.diamondChests += g.amount || 0;
        else if (g.chest === 'gold') totals.goldChests += g.amount || 0;
      }
    });
    return totals;
  }

  function renderSeasonPassShowcaseInfo(sp, prog) {
    if (el.spScLootGrid && !spLootSummaryBuilt) {
      const tot = computeGoldPassTotals();
      const diaIcon = (DATA.CHESTS && DATA.CHESTS.diamond && DATA.CHESTS.diamond.icon) || 'assets/ui/chest_diamond.png';
      const goldIcon = (DATA.CHESTS && DATA.CHESTS.gold && DATA.CHESTS.gold.icon) || 'assets/ui/chest_gold.png';
      el.spScLootGrid.innerHTML = `
        <div class="sp-sc-loot-pill gem">${uiIcon('gem', 'xs')}<span>보석 <strong>${tot.gems.toLocaleString('ko-KR')}</strong></span></div>
        <div class="sp-sc-loot-pill ticket">${uiIcon('ticket', 'xs')}<span>뽑기권 <strong>${tot.tickets.toLocaleString('ko-KR')}</strong></span></div>
        <div class="sp-sc-loot-pill dia"><img src="${diaIcon}?v=${ASSET_VER}" alt="" class="sp-sc-mini-art" /><span>다이아 <strong>${tot.diamondChests}</strong></span></div>
        <div class="sp-sc-loot-pill gchest"><img src="${goldIcon}?v=${ASSET_VER}" alt="" class="sp-sc-mini-art" /><span>골드상자 <strong>${tot.goldChests}</strong></span></div>
        <div class="sp-sc-loot-pill coin">${uiIcon('coin', 'xs')}<span><strong>${tot.gold.toLocaleString('ko-KR')}G</strong></span></div>
        <div class="sp-sc-loot-pill skin">${uiIcon('crown', 'xs')}<span><strong>얼음황제</strong></span></div>
      `;
      spLootSummaryBuilt = true;
    }
    if (el.btnSpScBuyGold) el.btnSpScBuyGold.classList.toggle('hidden', Boolean(sp.goldUnlocked));
    if (el.spScOwnedBar) el.spScOwnedBar.classList.toggle('hidden', !sp.goldUnlocked);
    if (el.spScOwnedTxt && sp.goldUnlocked) {
      const rem = Math.max(0, (prog.maxTier || 80) - (prog.tier || 0));
      el.spScOwnedTxt.textContent = rem <= 0
        ? '골드 패스 완료 · 신화 얼음황제 달성!'
        : `골드 패스 활성 중 · 80티어까지 ${rem}티어 남음`;
    }
    syncSpShowcaseModeButtons();
  }

  function syncSpShowcaseModeButtons() {
    document.querySelectorAll('.sp-sc-act-btn[data-sc-mode], .sp-sc-vfx-card[data-sc-mode]').forEach((btn) => {
      const isAct = btn.getAttribute('data-sc-mode') === spShowcaseMode;
      btn.classList.toggle('active', isAct);
    });
    if (el.spScModeCaption) {
      el.spScModeCaption.textContent = SP_SHOWCASE_MODES[spShowcaseMode] || SP_SHOWCASE_MODES.run;
    }
  }

  function setSpShowcaseMode(mode) {
    if (!SP_SHOWCASE_MODES[mode]) return;
    spShowcaseMode = mode;
    syncSpShowcaseModeButtons();
  }

  function openSeasonPassShowcase(initialMode = null) {
    SFX.click();
    currentSpTab = 'showcase';
    if (initialMode && SP_SHOWCASE_MODES[initialMode]) {
      spShowcaseMode = initialMode;
    }
    renderSeasonPassModal();
    startSpShowcaseLoop();
  }

  function stopSpShowcaseLoop() {
    if (spShowcaseRaf) {
      cancelAnimationFrame(spShowcaseRaf);
      spShowcaseRaf = 0;
    }
  }

  function drawShowcaseStar4(ctx, x, y, r, color, alpha, rot) {
    if (alpha <= 0.02) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot || 0);
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const rad = i % 2 === 0 ? r : r * 0.32;
      const a = (i * Math.PI) / 4;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function renderSpShowcaseFrame(nowMs) {
    if (!el.seasonPassOverlay || el.seasonPassOverlay.classList.contains('hidden')) {
      spShowcaseRaf = 0;
      return;
    }
    const assets = ensureSpShowcaseAssets();
    const t = nowMs * 0.001;

    // 1. Animate compact Ice Emperor spotlight on the Rewards left rail
    if (currentSpTab === 'rewards' && el.spRailHeroSprite && el.spRailHeroAura) {
      const runIdx = Math.floor(t * 8.5) % 4;
      const auraIdx = Math.floor(t * 9.5) % 6;
      if (runIdx !== spRailLastFrameIdx) {
        spRailLastFrameIdx = runIdx;
        el.spRailHeroSprite.src = `assets/chars/ice_emperor_run_${runIdx}.png?v=20261121hd196`;
      }
      if (auraIdx !== spRailLastAuraIdx) {
        spRailLastAuraIdx = auraIdx;
        el.spRailHeroAura.src = `assets/chars/ice_emperor_aura_${auraIdx}.png?v=20261121hd196`;
      }
    }

    // 2. Render full 60fps Ice Emperor Mythic Showcase Canvas
    if (currentSpTab === 'showcase' && el.spShowcaseCanvas) {
      const canvas = el.spShowcaseCanvas;
      const rect = canvas.getBoundingClientRect();
      const cw = Math.max(220, Math.round(rect.width || 420));
      const ch = Math.max(150, Math.round(rect.height || 260));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.scale(dpr, dpr);

        // Deep luxury royal-arctic night sky gradient (Full-Bleed Showcase)
        const bgGrad = ctx.createLinearGradient(0, 0, cw, ch);
        bgGrad.addColorStop(0, '#100836');
        bgGrad.addColorStop(0.42, '#1d1259');
        bgGrad.addColorStop(0.75, '#0c2357');
        bgGrad.addColorStop(1, '#07112b');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, cw, ch);

        // Flowing imperial crimson-violet & glacial-cyan aurora curtains
        ctx.save();
        for (let b = 0; b < 3; b++) {
          const baseY = ch * (0.16 + b * 0.14);
          const aurGrad = ctx.createLinearGradient(0, baseY - 48, cw, baseY + 48);
          if (b === 0) {
            aurGrad.addColorStop(0, 'rgba(255, 62, 118, 0)');
            aurGrad.addColorStop(0.28, 'rgba(255, 76, 128, 0.24)');
            aurGrad.addColorStop(0.58, 'rgba(72, 224, 255, 0.26)');
            aurGrad.addColorStop(1, 'rgba(130, 108, 255, 0)');
          } else if (b === 1) {
            aurGrad.addColorStop(0, 'rgba(98, 232, 255, 0)');
            aurGrad.addColorStop(0.4, 'rgba(98, 232, 255, 0.22)');
            aurGrad.addColorStop(0.75, 'rgba(155, 114, 255, 0.18)');
            aurGrad.addColorStop(1, 'rgba(116, 98, 255, 0)');
          } else {
            aurGrad.addColorStop(0, 'rgba(255, 216, 86, 0)');
            aurGrad.addColorStop(0.36, 'rgba(255, 220, 106, 0.18)');
            aurGrad.addColorStop(1, 'rgba(90, 220, 255, 0)');
          }
          ctx.fillStyle = aurGrad;
          ctx.beginPath();
          ctx.moveTo(0, baseY + 42);
          for (let x = 0; x <= cw; x += 24) {
            const wave = Math.sin(x * 0.012 + t * (0.85 + b * 0.3) + b * 1.7) * (16 + b * 5);
            ctx.lineTo(x, baseY + wave);
          }
          ctx.lineTo(cw, baseY + 54);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Position Ice Emperor heroically at left-center so right-side offer panel never crowds him!
        const cx = cw >= 640 ? cw * 0.34 : cw * 0.36;
        const groundY = Math.round(ch * 0.74);

        // Rotating imperial sunburst rays + dramatic glacial spotlight behind Ice Emperor
        ctx.save();
        ctx.translate(cx, groundY - ch * 0.24);
        ctx.rotate(t * 0.14);
        const rayCount = 12;
        const rayR = Math.max(cw, ch) * 0.52;
        for (let r = 0; r < rayCount; r++) {
          const a0 = (r / rayCount) * Math.PI * 2;
          const a1 = a0 + (Math.PI / rayCount) * 0.44;
          const rayGrad = ctx.createRadialGradient(0, 0, 8, 0, 0, rayR);
          rayGrad.addColorStop(0, r % 2 === 0 ? 'rgba(104, 232, 255, 0.22)' : 'rgba(255, 92, 138, 0.16)');
          rayGrad.addColorStop(0.55, 'rgba(98, 178, 255, 0.05)');
          rayGrad.addColorStop(1, 'rgba(12, 18, 52, 0)');
          ctx.fillStyle = rayGrad;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, rayR, a0, a1);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        const haloGrad = ctx.createRadialGradient(cx, groundY - ch * 0.24, 10, cx, groundY - ch * 0.24, Math.min(cw, ch) * 0.56);
        haloGrad.addColorStop(0, spShowcaseMode === 'booster' ? 'rgba(156, 118, 255, 0.44)' : 'rgba(96, 232, 255, 0.34)');
        haloGrad.addColorStop(0.45, 'rgba(255, 78, 128, 0.14)');
        haloGrad.addColorStop(1, 'rgba(8, 16, 48, 0)');
        ctx.fillStyle = haloGrad;
        ctx.fillRect(0, 0, cw, ch);

        // Soft distant snowy mountain ridge (hand-crafted winter horizon)
        ctx.save();
        ctx.fillStyle = 'rgba(20, 56, 122, 0.65)';
        ctx.beginPath();
        ctx.moveTo(0, groundY + 6);
        const ridgeShift = (t * (spShowcaseMode === 'booster' ? 42 : 16)) % 180;
        for (let rx = -180; rx <= cw + 180; rx += 90) {
          const x0 = rx - ridgeShift;
          ctx.lineTo(x0 + 45, groundY - 26 - Math.sin((rx / 90) * 1.7) * 10);
          ctx.lineTo(x0 + 90, groundY - 4);
        }
        ctx.lineTo(cw, groundY + 6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Parallax hand-drawn ice crystal clusters along the winter horizon
        const runScrollSpeed = spShowcaseMode === 'booster' ? 360 : 145;
        const crystalImg = assets.iceCrystal;
        if (crystalImg && crystalImg.complete && crystalImg.naturalWidth > 0) {
          const cStep = 175;
          const cShift = (t * runScrollSpeed * 0.36) % cStep;
          ctx.save();
          ctx.globalAlpha = 0.72;
          for (let ix = -cStep; ix <= cw + cStep; ix += cStep) {
            const cIdx = Math.abs(Math.round(ix / cStep)) % 3;
            const cH = 34 + cIdx * 10;
            const cW = cH * (crystalImg.naturalWidth / Math.max(1, crystalImg.naturalHeight));
            const drawX = ix - cShift;
            ctx.drawImage(crystalImg, drawX, groundY - cH + 6, cW, cH);
          }
          ctx.restore();
        }

        // Falling twinkling snow & diamond frost stars
        if (spShowcaseParticles) {
          spShowcaseParticles.forEach((p) => {
            const px = ((p.x + t * p.vx + 10) % 1) * cw;
            const py = ((p.y + t * p.vy) % 1) * (groundY + 8);
            const tw = 0.45 + 0.55 * Math.sin(t * 3.1 + p.tw);
            if (p.kind === 'star') {
              drawShowcaseStar4(ctx, px, py, p.r * 1.9, '#d8f6ff', tw * 0.8, t * 0.8 + p.tw);
            } else {
              ctx.save();
              ctx.globalAlpha = tw * 0.7;
              ctx.fillStyle = '#e8faff';
              ctx.beginPath();
              ctx.arc(px, py, p.r, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          });
        }

        // Authentic In-Game Scrolling Snow-Capped Ice Runway (assets/world/sp_ice_tile.png)
        const tileImg = assets.iceTile;
        const floorH = Math.max(54, ch - groundY + 10);
        if (tileImg && tileImg.complete && tileImg.naturalWidth > 0) {
          const tileW = Math.max(68, Math.round(floorH * (tileImg.naturalWidth / Math.max(1, tileImg.naturalHeight))));
          const tileStep = Math.max(48, tileW - 8);
          const tileShift = (t * runScrollSpeed) % tileStep;
          // Deep glacial bedrock fill behind tiles so zero seams show
          const subGrad = ctx.createLinearGradient(0, groundY, 0, ch);
          subGrad.addColorStop(0, '#1c63c9');
          subGrad.addColorStop(1, '#081b44');
          ctx.fillStyle = subGrad;
          ctx.fillRect(0, groundY + 4, cw, ch - groundY);
          for (let tx = -tileStep; tx <= cw + tileStep; tx += tileStep) {
            ctx.drawImage(tileImg, Math.round(tx - tileShift), groundY - 4, tileW, floorH);
          }
          // Subtle bottom vignette so caption pill reads sharply
          const capFade = ctx.createLinearGradient(0, ch - 34, 0, ch);
          capFade.addColorStop(0, 'rgba(6, 16, 42, 0)');
          capFade.addColorStop(1, 'rgba(6, 16, 42, 0.58)');
          ctx.fillStyle = capFade;
          ctx.fillRect(0, ch - 34, cw, 34);
        } else {
          const fallbackFloor = ctx.createLinearGradient(0, groundY, 0, ch);
          fallbackFloor.addColorStop(0, '#b8f2ff');
          fallbackFloor.addColorStop(0.22, '#43b4f5');
          fallbackFloor.addColorStop(1, '#0d3173');
          ctx.fillStyle = fallbackFloor;
          ctx.fillRect(0, groundY, cw, ch - groundY);
        }

        // Compute heroic large sprite scale for full-bleed showcase
        const sprSize = Math.min(cw * 0.28, ch * 0.56, 206);
        let charX = cx;
        let charY = groundY - sprSize * 0.42;
        let tilt = 0;
        let spriteImg = assets.run[Math.floor(t * 9.5) % 4];
        let shadowScale = 1;

        if (spShowcaseMode === 'jump') {
          const phase = (t * 1.35) % 1;
          const arc = Math.sin(phase * Math.PI);
          const lift = arc * Math.min(62, ch * 0.24);
          charY -= lift;
          shadowScale = 1 - arc * 0.38;
          const jf = Math.min(3, Math.floor(phase * 4));
          spriteImg = assets.jump[jf];
          // Takeoff snow puff ring right on the ice surface
          if (phase < 0.32) {
            const pNorm = phase / 0.32;
            ctx.save();
            ctx.strokeStyle = `rgba(218, 248, 255, ${(1 - pNorm) * 0.82})`;
            ctx.lineWidth = 2.4 * (1 - pNorm * 0.5);
            ctx.beginPath();
            ctx.ellipse(cx, groundY + 2, 18 + pNorm * 42, 5 + pNorm * 10, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        } else if (spShowcaseMode === 'slide') {
          charY = groundY - sprSize * 0.31;
          spriteImg = assets.slide[Math.floor(t * 10) % 4];
          // Ice skid sparks kicking back off the snowy ground
          for (let s = 0; s < 8; s++) {
            const spP = ((t * 2.2 + s * 0.125) % 1);
            const sx = cx - sprSize * 0.16 - spP * (cw * 0.26);
            const sy = groundY - 2 - Math.sin(spP * Math.PI) * (12 + (s % 3) * 8);
            drawShowcaseStar4(ctx, sx, sy, 4.5 * (1 - spP * 0.5), s % 2 ? '#aef5ff' : '#ffffff', 1 - spP, spP * 4);
          }
        } else {
          // Run / Umbrella / Mask / Shield / Booster smooth sprint bounce
          const bounce = Math.abs(Math.sin(t * 9.5)) * 5;
          charY -= bounce;
          if (spShowcaseMode === 'booster') {
            charX = cx + 14;
            tilt = 0.08;
            spriteImg = assets.run[Math.floor(t * 14) % 4];
          }
        }

        // Grounded contact shadow on the snowy ice tile surface
        ctx.save();
        ctx.fillStyle = 'rgba(5, 16, 44, 0.44)';
        ctx.beginPath();
        ctx.ellipse(charX, groundY + 3, sprSize * 0.25 * shadowScale, sprSize * 0.065 * shadowScale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Speed wind lines for run & booster modes
        if (spShowcaseMode === 'run' || spShowcaseMode === 'booster') {
          const lineCount = spShowcaseMode === 'booster' ? 14 : 7;
          const speed = spShowcaseMode === 'booster' ? 2.4 : 1.15;
          ctx.save();
          for (let i = 0; i < lineCount; i++) {
            const lp = (t * speed + i * 0.17) % 1;
            const lx = cw * (1.05 - lp * 1.25);
            const ly = ch * (0.2 + ((i * 29) % 58) / 100);
            const len = spShowcaseMode === 'booster' ? (42 + (i % 3) * 24) : (22 + (i % 3) * 14);
            ctx.strokeStyle = i % 2 === 0 ? 'rgba(130, 240, 255, 0.45)' : 'rgba(166, 134, 255, 0.38)';
            ctx.lineWidth = spShowcaseMode === 'booster' ? 2.4 : 1.5;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(lx, ly);
            ctx.lineTo(lx + len, ly);
            ctx.stroke();
          }
          ctx.restore();
        }

        // 6-Frame Animated Mythic Aura behind Ice Emperor
        const auraImg = assets.aura[Math.floor(t * 10) % 6];
        if (auraImg && auraImg.complete && auraImg.naturalWidth > 0) {
          const auraPulse = 1 + Math.sin(t * 4.2) * 0.045;
          const auraSz = sprSize * 1.38 * auraPulse;
          ctx.save();
          ctx.globalAlpha = 0.92;
          ctx.drawImage(auraImg, charX - auraSz * 0.5, charY - auraSz * 0.5, auraSz, auraSz);
          ctx.restore();
        }

        // Exclusive Booster Comet Jet behind character
        if (spShowcaseMode === 'booster') {
          const bImg = assets.booster[Math.floor(t * 14) % 4];
          if (bImg && bImg.complete && bImg.naturalWidth > 0) {
            const bw = sprSize * 1.45;
            const bh = bw * (bImg.naturalHeight / Math.max(1, bImg.naturalWidth));
            ctx.save();
            ctx.globalAlpha = 0.96;
            ctx.drawImage(bImg, charX - bw * 0.88, charY - bh * 0.48, bw, bh);
            ctx.restore();
          }
        }

        // Draw Ice Emperor Character Sprite
        if (spriteImg && spriteImg.complete && spriteImg.naturalWidth > 0) {
          ctx.save();
          ctx.translate(charX, charY);
          if (tilt) ctx.rotate(tilt);
          ctx.drawImage(spriteImg, -sprSize * 0.5, -sprSize * 0.5, sprSize, sprSize);

          // Exclusive Frost Mask overlay aligned to face
          if (spShowcaseMode === 'mask' && assets.mask && assets.mask.complete && assets.mask.naturalWidth > 0) {
            const mw = sprSize * 0.36;
            const mh = mw * (assets.mask.naturalHeight / Math.max(1, assets.mask.naturalWidth));
            ctx.drawImage(assets.mask, sprSize * 0.01, -sprSize * 0.03, mw, mh);
          }

          // Exclusive Snowflake Royal Umbrella overhead
          if (spShowcaseMode === 'umbrella' && assets.umbrella && assets.umbrella.complete && assets.umbrella.naturalWidth > 0) {
            const uw = sprSize * 0.86;
            const uh = uw * (assets.umbrella.naturalHeight / Math.max(1, assets.umbrella.naturalWidth));
            ctx.save();
            ctx.translate(sprSize * 0.14, -sprSize * 0.48);
            ctx.rotate(-0.14 + Math.sin(t * 5) * 0.04);
            ctx.drawImage(assets.umbrella, -uw * 0.5, -uh * 0.5, uw, uh);
            ctx.restore();
          }
          ctx.restore();
        }

        // Umbrella Mode: Shimmering ice rain droplets deflecting off canopy
        if (spShowcaseMode === 'umbrella') {
          ctx.save();
          for (let d = 0; d < 16; d++) {
            const rp = (t * 1.65 + d * 0.19) % 1;
            const rx = cw * (0.14 + ((d * 37) % 72) / 100);
            const ry = rp * groundY;
            const hitUmbrella = Math.abs(rx - (charX + sprSize * 0.12)) < sprSize * 0.42 && ry > charY - sprSize * 0.84;
            if (hitUmbrella) {
              drawShowcaseStar4(ctx, rx, charY - sprSize * 0.82, 4.5, '#aef5ff', 0.85, t * 3 + d);
            } else {
              ctx.strokeStyle = 'rgba(146, 232, 255, 0.55)';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.moveTo(rx, ry);
              ctx.lineTo(rx - 4, ry + 12);
              ctx.stroke();
            }
          }
          ctx.restore();
        }

        // Mask Mode: Swirling cold frost mist clouds sweeping cleanly past
        if (spShowcaseMode === 'mask') {
          ctx.save();
          for (let m = 0; m < 7; m++) {
            const mp = (t * 0.55 + m * 0.15) % 1;
            const mx = cw * (1.05 - mp * 1.2);
            const my = charY + ((m % 3) - 1) * 28 + Math.sin(t * 2 + m) * 10;
            const mr = 18 + (m % 3) * 10;
            const mg = ctx.createRadialGradient(mx, my, 2, mx, my, mr);
            mg.addColorStop(0, 'rgba(176, 245, 255, 0.34)');
            mg.addColorStop(1, 'rgba(176, 245, 255, 0)');
            ctx.fillStyle = mg;
            ctx.beginPath();
            ctx.arc(mx, my, mr, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        // Exclusive Crystal Shield Sphere overlay + orbiting stars
        if (spShowcaseMode === 'shield' && assets.shield && assets.shield.complete && assets.shield.naturalWidth > 0) {
          const shPulse = 1 + Math.sin(t * 5) * 0.035;
          const shSz = sprSize * 1.30 * shPulse;
          ctx.save();
          ctx.globalAlpha = 0.92;
          ctx.drawImage(assets.shield, charX - shSz * 0.5, charY - shSz * 0.5, shSz, shSz);
          ctx.restore();
          for (let k = 0; k < 4; k++) {
            const ang = t * 2.2 + (k * Math.PI) / 2;
            const ox = charX + Math.cos(ang) * (shSz * 0.48);
            const oy = charY + Math.sin(ang) * (shSz * 0.44);
            drawShowcaseStar4(ctx, ox, oy, 6.5, '#ffffff', 0.9, ang);
          }
        }

        ctx.restore();
      }
    }

    spShowcaseRaf = requestAnimationFrame(renderSpShowcaseFrame);
  }

  function startSpShowcaseLoop() {
    ensureSpShowcaseAssets();
    if (!spShowcaseRaf) {
      spShowcaseRaf = requestAnimationFrame(renderSpShowcaseFrame);
    }
  }

  function playIceEmperorCinematicPreview() {
    const sk = DATA.getSkinById ? DATA.getSkinById('ice_emperor_mythic') : null;
    if (!sk) return;
    SFX.click();
    playSkinRevealCinematic([{ skin: sk, rarity: 'mythic', previewLabel: '80티어 미리보기' }]);
  }

  function openSeasonPassModal() {
    if (!el.seasonPassOverlay) return;
    SFX.click();
    renderSeasonPassModal();
    openOverlayChewy(el.seasonPassOverlay);
    startSpShowcaseLoop();
  }

  function openGoldPassPurchase() {
    const spCfg = DATA.SEASON_PASS || {};
    const sp = ensureSeasonPass();
    if (sp.goldUnlocked) {
      showToast('이미 시즌 1 골드 패스가 활성화되어 있습니다.');
      return;
    }
    openIapModal({
      id: 'gold_pass_s1',
      isGoldPass: true,
      productId: spCfg.productId || 'com.gunhe7.kweathersurvival.goldpass_s1',
      name: '시즌 1 골드 패스',
      krwPrice: spCfg.goldPriceKrw || 9900,
      gems: 0
    });
  }

  function openVaultChestsBatch(tierOrAll = 'all') {
    save.chestBag = save.chestBag || { wood: 0, silver: 0, gold: 0, diamond: 0 };
    const tiersToOpen = tierOrAll === 'all' ? DATA.CHEST_ORDER : [tierOrAll];
    const plan = [];
    tiersToOpen.forEach((tId) => {
      const qty = Math.max(0, Math.floor(save.chestBag[tId] || 0));
      for (let i = 0; i < qty; i++) plan.push(tId);
    });
    if (plan.length === 0) return;

    // Deduct all planned chests before rolling
    tiersToOpen.forEach((tId) => {
      save.chestBag[tId] = 0;
    });

    const rewards = [];
    let totalGold = 0;
    let totalDupGold = 0;
    let totalGems = 0;
    let totalPp = 0;
    const newSkins = [];
    plan.forEach((tId) => {
      const rw = rollChestReward(tId);
      rewards.push(rw);
      if (rw.ppGain > 0) totalPp += rw.ppGain;
      if (rw.kind === 'gold') totalGold += rw.amount;
      else if (rw.kind === 'dup_gold') totalDupGold += rw.amount;
      else if (rw.kind === 'diamond') totalGems += rw.amount;
      else if (rw.kind === 'skin' && rw.skin) newSkins.push(rw);
    });

    persistSave(true);
    refreshAllMenus();
    if (newSkins.length > 0 || totalGems > 0) SFX.chestJackpot();
    else SFX.chestOpen();

    if (!el.vaultBatchOverlay || !el.vaultBatchGrid) {
      showToast(`상자 ${plan.length}개 개봉 완료!`);
      return;
    }

    const tierDef = tierOrAll !== 'all' ? DATA.CHESTS[tierOrAll] : null;
    if (el.vaultBatchTitle) {
      el.vaultBatchTitle.textContent = tierDef
        ? `${tierDef.name} ${plan.length}개 일괄 개봉!`
        : `상자 ${plan.length}개 전체 개봉!`;
    }
    if (el.vaultBatchSummary) {
      const pills = [`<span class="vb-pill cnt">총 ${plan.length}개 개봉</span>`];
      if (totalPp > 0) {
        pills.push(`<span class="vb-pill pp">${uiIcon('pp', 'xs')} +${totalPp.toLocaleString('ko-KR')} PP</span>`);
      }
      if (totalGold + totalDupGold > 0) {
        pills.push(`<span class="vb-pill gold">${uiIcon('coin', 'xs')} +${(totalGold + totalDupGold).toLocaleString('ko-KR')}G</span>`);
      }
      if (totalGems > 0) {
        pills.push(`<span class="vb-pill gem">${uiIcon('gem', 'xs')} +${totalGems.toLocaleString('ko-KR')}</span>`);
      }
      if (newSkins.length > 0) {
        pills.push(`<span class="vb-pill skin">신규 스킨 ${newSkins.length}종!</span>`);
      }
      el.vaultBatchSummary.innerHTML = pills.join('');
    }

    el.vaultBatchGrid.innerHTML = '';
    const rarRank = { mythic: 4, legendary: 3, epic: 2, rare: 1 };
    const sortedSkins = newSkins.slice().sort((a, b) => (rarRank[b.rarity] || 0) - (rarRank[a.rarity] || 0));

    // Render all newly unlocked skins first
    sortedSkins.forEach((rw) => {
      const rar = DATA.SKIN_RARITIES[rw.rarity] || DATA.SKIN_RARITIES.rare;
      const ownerChar = getCharDef(rw.skin.charId);
      const skAv = getSkinAvatar(ownerChar, rw.skin);
      const skFlt = getSkinFilter(rw.skin);
      const item = document.createElement('div');
      item.className = `vb-card skin rar-${rw.rarity}`;
      item.innerHTML = `
        <span class="vb-tag" style="background:${rar.bg};color:${rar.color}">${rar.name} NEW!</span>
        <img src="${skAv}" alt="${rw.skin.name}" class="vb-art" style="${skFlt ? `filter:${skFlt};` : ''}" />
        <div class="vb-name">${rw.skin.name}</div>
      `;
      el.vaultBatchGrid.appendChild(item);
    });

    if (totalPp > 0) {
      const item = document.createElement('div');
      item.className = 'vb-card pp';
      item.innerHTML = `
        <span class="vb-tag pp">파워 포인트</span>
        <div class="vb-art-ico">${uiIcon('pp', 'xl')}</div>
        <div class="vb-name">+${totalPp.toLocaleString('ko-KR')} PP</div>
      `;
      el.vaultBatchGrid.appendChild(item);
    }

    if (totalGems > 0) {
      const item = document.createElement('div');
      item.className = 'vb-card gem';
      item.innerHTML = `
        <span class="vb-tag gem">보석 획득</span>
        <div class="vb-art-ico">${uiIcon('gem', 'xl')}</div>
        <div class="vb-name">+${totalGems.toLocaleString('ko-KR')} 보석</div>
      `;
      el.vaultBatchGrid.appendChild(item);
    }

    if (totalGold > 0) {
      const item = document.createElement('div');
      item.className = 'vb-card gold';
      item.innerHTML = `
        <span class="vb-tag gold">골드 획득</span>
        <img src="assets/design/item_coin.png?v=${ASSET_VER}" alt="골드" class="vb-art" />
        <div class="vb-name">+${totalGold.toLocaleString('ko-KR')} G</div>
      `;
      el.vaultBatchGrid.appendChild(item);
    }

    if (totalDupGold > 0) {
      const item = document.createElement('div');
      item.className = 'vb-card gold';
      item.innerHTML = `
        <span class="vb-tag dup">중복 골드</span>
        <img src="assets/design/item_coin.png?v=${ASSET_VER}" alt="중복 골드" class="vb-art" />
        <div class="vb-name">+${totalDupGold.toLocaleString('ko-KR')} G</div>
      `;
      el.vaultBatchGrid.appendChild(item);
    }

    if (el.btnVaultBatchEquip) {
      const bestSkinRw = sortedSkins[0] || null;
      if (bestSkinRw) {
        el.btnVaultBatchEquip.classList.remove('hidden');
        el.btnVaultBatchEquip.textContent = `[${bestSkinRw.skin.name}] 장착`;
        el.btnVaultBatchEquip.onclick = () => {
          SFX.levelUp();
          save.equippedSkins[bestSkinRw.skin.charId] = bestSkinRw.skin.id;
          if (isCharUnlocked(bestSkinRw.skin.charId)) {
            save.selectedChar = bestSkinRw.skin.charId;
            previewCharIdx = Math.max(0, DATA.CHARACTERS.findIndex((c) => c.id === bestSkinRw.skin.charId));
          }
          persistSave();
          el.vaultBatchOverlay.classList.add('hidden');
          refreshAllMenus();
          showToast(`[${bestSkinRw.skin.name}] 스킨 장착 완료!`);
        };
      } else {
        el.btnVaultBatchEquip.classList.add('hidden');
        el.btnVaultBatchEquip.onclick = null;
      }
    }

    openOverlayChewy(el.vaultBatchOverlay);
  }

  function renderVaultModal() {
    if (!el.vaultModalGrid) return;
    const total = getTotalBagChests();
    if (el.vaultTotalPill) el.vaultTotalPill.textContent = `보유 ${total}개`;
    if (el.vaultTicketPill) el.vaultTicketPill.innerHTML = `${ticketIconHtml('sm')} 뽑기권 ${(save.gachaTickets || 0).toLocaleString('ko-KR')}장`;
    if (el.btnVaultOpenAll) {
      el.btnVaultOpenAll.classList.toggle('hidden', total < 2);
      el.btnVaultOpenAll.textContent = `전체 열기 (${total})`;
    }
    el.vaultModalGrid.innerHTML = '';

    DATA.CHEST_ORDER.forEach((tierId) => {
      const chest = DATA.CHESTS[tierId];
      const qty = (save.chestBag && save.chestBag[tierId]) || 0;
      const ticketCost = chest.ticketCost || 15;
      const infoLine = `골드 ${chest.goldRange[0]}~${chest.goldRange[1]}G · 보석 ${chest.gemRange[0]}~${chest.gemRange[1]}`;

      const card = document.createElement('div');
      card.className = `vault-card tier-${tierId}${qty > 0 ? ' ready' : ' empty'}`;
      card.innerHTML = `
        <div class="vault-card-top">
          <span class="vault-card-name">${chest.name}</span>
          <span class="vault-card-qty">×${qty}</span>
        </div>
        <div class="vault-card-stage">
          <img src="${chest.icon}?v=${ASSET_VER}" alt="${chest.name}" class="vault-card-img" />
        </div>
        <div class="vault-card-sub">${uiText(infoLine, 'xs')}</div>
      `;
      const btnRow = document.createElement('div');
      btnRow.className = 'vault-card-actions';

      const openRow = document.createElement('div');
      openRow.className = 'vault-open-row';

      const btn = document.createElement('button');
      btn.type = 'button';
      if (qty > 0) {
        btn.className = 'vault-open-btn ready';
        btn.textContent = qty >= 2 ? '1개 열기' : '열기!';
        btn.onclick = () => {
          if ((save.chestBag[tierId] || 0) <= 0) return;
          save.chestBag[tierId] -= 1;
          persistSave();
          refreshAllMenus();
          openChestModal(tierId);
        };
      } else {
        btn.className = 'vault-open-btn empty';
        btn.textContent = '상점에서 얻기';
        btn.onclick = () => {
          SFX.click();
          if (el.vaultOverlay) el.vaultOverlay.classList.add('hidden');
          currentShopSubtab = 'chests';
          switchTab('shop');
        };
      }
      openRow.appendChild(btn);

      if (qty >= 2) {
        const allBtn = document.createElement('button');
        allBtn.type = 'button';
        allBtn.className = 'vault-open-multi-btn';
        allBtn.textContent = `${qty}개 열기`;
        allBtn.onclick = () => openVaultChestsBatch(tierId);
        openRow.appendChild(allBtn);
      }
      btnRow.appendChild(openRow);

      // Chest -> Skin Gacha Ticket Exchange Button (Wood 15, Silver 10, Gold 5, Diamond 2 = 1 Ticket!)
      const exBtn = document.createElement('button');
      exBtn.type = 'button';
      const canEx = qty >= ticketCost;
      exBtn.className = `vault-ticket-ex-btn${canEx ? ' ready' : ''}`;
      exBtn.innerHTML = `${ticketIconHtml('xs')} 뽑기권 1장 (${ticketCost}개)`;
      exBtn.disabled = !canEx;
      exBtn.onclick = () => {
        if ((save.chestBag[tierId] || 0) < ticketCost) return;
        SFX.buy();
        save.chestBag[tierId] -= ticketCost;
        save.gachaTickets = (save.gachaTickets || 0) + 1;
        persistSave();
        refreshAllMenus();
        showToast(`${chest.name} ${ticketCost}개 → 스킨 뽑기권 1장 교환 완료! (보유 ${save.gachaTickets}장)`);
      };
      btnRow.appendChild(exBtn);

      card.appendChild(btnRow);
      el.vaultModalGrid.appendChild(card);
    });
  }

  function openVaultModal() {
    if (!el.vaultOverlay) return;
    SFX.click();
    renderVaultModal();
    openOverlayChewy(el.vaultOverlay);
  }

  const RANK_ART_VER = '20261121hd78';
  let currentProfileTab = 'icons';

  function escapeNickHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  function ensureSaveProfile() {
    if (!save.profile || typeof save.profile !== 'object') {
      save.profile = { avatarCharId: null, avatarSkinId: null, nameColor: '#ffffff', nameFrame: 'none', unlockedFrames: [], frameExpires: {}, homeBg: 'default', unlockedHomeBgs: ['default'] };
    }
    if (!Array.isArray(save.profile.unlockedFrames)) save.profile.unlockedFrames = [];
    if (!save.profile.frameExpires || typeof save.profile.frameExpires !== 'object') save.profile.frameExpires = {};
    const validBgIds = new Set((DATA.HOME_BACKGROUNDS || [{ id: 'default' }]).map((b) => b.id));
    let changed = false;
    if (!Array.isArray(save.profile.unlockedHomeBgs)) {
      save.profile.unlockedHomeBgs = ['default'];
      changed = true;
    } else {
      const cleanedBgs = Array.from(new Set([
        'default',
        ...save.profile.unlockedHomeBgs.filter((id) => typeof id === 'string' && validBgIds.has(id))
      ]));
      if (cleanedBgs.length !== save.profile.unlockedHomeBgs.length) changed = true;
      save.profile.unlockedHomeBgs = cleanedBgs;
    }
    if (typeof save.profile.homeBg !== 'string' || !save.profile.unlockedHomeBgs.includes(save.profile.homeBg)) {
      save.profile.homeBg = 'default';
      changed = true;
    }
    const nowMs = Date.now();
    save.profile.unlockedFrames = save.profile.unlockedFrames.filter((fid) => {
      if (!['rank_1', 'rank_2', 'rank_3'].includes(fid)) {
        changed = true;
        return false;
      }
      const exp = Number(save.profile.frameExpires[fid]);
      if (!Number.isFinite(exp) || exp <= 0) {
        save.profile.frameExpires[fid] = nowMs + RANK_FRAME_DURATION_MS;
        return true;
      }
      if (exp <= nowMs) {
        delete save.profile.frameExpires[fid];
        changed = true;
        return false;
      }
      return true;
    });
    if (save.profile.nameFrame && save.profile.nameFrame !== 'none' && !save.profile.unlockedFrames.includes(save.profile.nameFrame)) {
      save.profile.nameFrame = 'none';
      changed = true;
    }
    if (save.profile.nameColor === 'rainbow' && !ensureSeasonPass().goldUnlocked) {
      save.profile.nameColor = '#ffffff';
      changed = true;
    }
    if (changed) {
      try { persistSave(false, { localOnly: true }); } catch {}
    }
    return save.profile;
  }

  function getFrameRemainingLabel(frameId) {
    if (!frameId || frameId === 'none') return '';
    const prof = ensureSaveProfile();
    const exp = prof.frameExpires && Number(prof.frameExpires[frameId]);
    if (!Number.isFinite(exp) || exp <= 0) return '30일';
    const rem = exp - Date.now();
    if (rem <= 0) return '';
    if (rem >= 86400000) return `${Math.ceil(rem / 86400000)}일`;
    return `${Math.max(1, Math.ceil(rem / 3600000))}시간`;
  }

  function getProfileAvatarInfo(profileObj, fallbackCharId, fallbackSkinId, checkLocalUnlock = false) {
    const useCharId = (profileObj && profileObj.avatarCharId) || fallbackCharId || save.selectedChar;
    const ch = DATA.CHARACTERS.find((c) => c.id === useCharId) || getCharDef(fallbackCharId || save.selectedChar);
    let sk = null;
    if (profileObj && profileObj.avatarCharId) {
      if (profileObj.avatarSkinId) {
        const candidate = DATA.getSkinById(profileObj.avatarSkinId);
        if (candidate && candidate.charId === ch.id && (!checkLocalUnlock || save.unlockedSkins.includes(candidate.id))) {
          sk = candidate;
        }
      }
    } else if (fallbackSkinId) {
      const candidate = DATA.getSkinById(fallbackSkinId);
      if (candidate && (!checkLocalUnlock || save.unlockedSkins.includes(candidate.id))) sk = candidate;
    }
    return {
      src: getSkinAvatar(ch, sk),
      filter: getSkinFilter(sk),
      charDef: ch,
      skinDef: sk
    };
  }

  function getHomeBgMeta(bgId) {
    const list = DATA.HOME_BACKGROUNDS || [];
    return list.find((b) => b.id === bgId) || list[0] || { id: 'default', name: '사계절 서울 낮', weatherFx: 'petals', gemPrice: 0, isDefault: true };
  }

  function getActiveHomeBgId() {
    const prof = ensureSaveProfile();
    return prof && prof.homeBg === 'moonlight_han' ? 'moonlight_han' : 'default';
  }

  function applyHomeBackgroundTheme() {
    const prof = ensureSaveProfile();
    const bg = getHomeBgMeta(prof.homeBg);
    const appShell = document.getElementById('mobile-app');
    if (appShell) {
      appShell.dataset.homeBg = bg.id;
    }
    if (Renderer && typeof Renderer.preloadLobbyBg === 'function') {
      Renderer.preloadLobbyBg(bg.id);
    }
    const isRain = bg.weatherFx === 'rain';
    if (el.homePetalsLayer) {
      el.homePetalsLayer.classList.toggle('hidden', isRain);
    }
    if (el.homeRainLayer) {
      if (isRain) initHomeRain();
      el.homeRainLayer.classList.toggle('hidden', !isRain);
    }
  }

  function getNameFrameMeta(frameId) {
    const frames = DATA.PROFILE_NAME_FRAMES || [];
    return frames.find((f) => f.id === frameId) || null;
  }

  function applyNameColorStyle(node, nameColor) {
    if (!node) return;
    const safeColor = sanitizeColorHexOrRainbow(nameColor);
    const isRainbow = safeColor === 'rainbow';
    node.classList.toggle('nick-rainbow', isRainbow);
    node.style.color = isRainbow ? '' : safeColor;
  }

  function getNicknameVisualUnits(nickname) {
    const str = String(nickname || '');
    let units = 0;
    for (const ch of str) {
      if (/[\u1100-\uD7AF\u3000-\u9FFF\uAC00-\uD7A3\uFF00-\uFFEF]/.test(ch)) units += 1.0;
      else if (/[A-Z0-9MW@#%&]/.test(ch)) units += 0.72;
      else if (/\s/.test(ch)) units += 0.35;
      else units += 0.56;
    }
    return Math.max(1, units);
  }

  function getNameplateLengthClass(nickname) {
    const units = getNicknameVisualUnits(nickname);
    if (units > 9.8) return 'np-xl';
    if (units > 7.4) return 'np-lg';
    if (units > 5.4) return 'np-md';
    return '';
  }

  let _nickFitRaf = 0;
  function fitSingleNickNode(node, availW, minFontPx, origin = 'center center') {
    if (!node || !Number.isFinite(availW) || availW <= 12) return;
    node.style.fontSize = '';
    node.style.transform = '';
    node.style.transformOrigin = '';
    node.style.maxWidth = '';
    const naturalW = node.scrollWidth;
    if (naturalW <= availW) return;
    const basePx = parseFloat(window.getComputedStyle(node).fontSize) || 12;
    const targetPx = Math.max(minFontPx, Math.floor(basePx * ((availW - 2) / naturalW) * 10) / 10);
    node.style.fontSize = `${targetPx}px`;
    const afterW = node.scrollWidth;
    if (afterW > availW) {
      const sx = Math.max(0.68, Math.min(1, (availW - 1) / afterW));
      node.style.maxWidth = 'none';
      node.style.transformOrigin = origin;
      node.style.transform = `scaleX(${sx.toFixed(3)})`;
    }
  }

  function fitNicknameTextNodes() {
    // 1. Fit Home Header Profile Name (both default strip and equipped 1st/2nd/3rd rank frame)
    if (el.hdrProfileName && el.hdrProfileName.offsetParent !== null) {
      const row = el.hdrProfileName.parentElement;
      const strip = el.btnHeaderProfileName;
      if (row && row.clientWidth > 20) {
        const isFramed = Boolean(strip && strip.classList.contains('has-rank-frame'));
        const rowStyle = window.getComputedStyle(row);
        const padL = parseFloat(rowStyle.paddingLeft) || 0;
        const padR = parseFloat(rowStyle.paddingRight) || 0;
        const gap = parseFloat(rowStyle.columnGap || rowStyle.gap) || 4;
        let used = padL + padR + 4;
        let visibleSibs = 0;
        Array.from(row.children).forEach((child) => {
          if (child === el.hdrProfileName) return;
          const st = window.getComputedStyle(child);
          if (st.display === 'none' || st.visibility === 'hidden') return;
          used += child.getBoundingClientRect().width;
          visibleSibs += 1;
        });
        used += gap * visibleSibs;
        const availW = Math.max(36, row.clientWidth - used);
        fitSingleNickNode(el.hdrProfileName, availW, isFramed ? 8 : 9.5, isFramed ? 'center center' : 'left center');
      }
    }

    // 2. Fit all visible Rank Nameplate banners (ranking rows, podium, friends, profile modal)
    document.querySelectorAll('.rank-nameplate .rnp-txt-inner').forEach((inner) => {
      const slot = inner.parentElement;
      if (!slot || slot.clientWidth <= 12) return;
      const plate = slot.closest('.rank-nameplate');
      const minPx = plate && plate.classList.contains('lg') ? 8.5 : 7.2;
      fitSingleNickNode(inner, slot.clientWidth - 2, minPx, 'center center');
    });

    // 3. Fit Podium plain names (when top 3 player has no rank nameplate equipped)
    document.querySelectorAll('.podium-plain-name .np-nick-txt').forEach((node) => {
      const box = node.parentElement;
      if (!box || box.clientWidth <= 16) return;
      const st = window.getComputedStyle(box);
      const pad = (parseFloat(st.paddingLeft) || 0) + (parseFloat(st.paddingRight) || 0) + 2;
      fitSingleNickNode(node, box.clientWidth - pad, 8, 'center center');
    });
  }

  function scheduleNicknameFit() {
    if (_nickFitRaf) return;
    _nickFitRaf = window.requestAnimationFrame(() => {
      _nickFitRaf = 0;
      fitNicknameTextNodes();
    });
  }

  if (typeof window !== 'undefined') {
    let _nickResizeTimer = 0;
    window.addEventListener('resize', () => {
      invalidateLobbyLayoutCache();
      if (typeof syncHomeCompModeThumb === 'function') syncHomeCompModeThumb(selectedCompMode, false);
      if (_nickResizeTimer) clearTimeout(_nickResizeTimer);
      _nickResizeTimer = setTimeout(scheduleNicknameFit, 90);
    }, { passive: true });
    window.addEventListener('orientationchange', () => {
      invalidateLobbyLayoutCache();
    }, { passive: true });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(scheduleNicknameFit).catch(() => {});
    }
  }

  function renderNameplateHtml(nickname, nameFrame, nameColor, sizeClass = 'sm', extraPlainClass = '') {
    const rawNick = String(nickname || '날씨러너');
    const safeNick = escapeNickHtml(rawNick);
    const safeColor = sanitizeColorHexOrRainbow(nameColor);
    const isRainbow = safeColor === 'rainbow';
    const isDefaultWhite = !isRainbow && safeColor === '#ffffff';
    const colorAttr = (isRainbow || isDefaultWhite) ? '' : `style="color:${safeColor};"`;
    const rainbowCls = isRainbow ? ' nick-rainbow' : '';
    const frameMeta = getNameFrameMeta(nameFrame);
    scheduleNicknameFit();
    if (frameMeta && frameMeta.img) {
      const lenCls = getNameplateLengthClass(rawNick);
      return `<span class="rank-nameplate ${frameMeta.id} ${sizeClass}${lenCls ? ` ${lenCls}` : ''}"><img src="${frameMeta.img}?v=${RANK_ART_VER}" alt="" class="rnp-bg" /><span class="rnp-txt"><span class="rnp-txt-inner${isDefaultWhite ? ' np-default-white' : ''}${rainbowCls}" ${colorAttr}>${safeNick}</span></span></span>`;
    }
    const innerSpan = `<span class="np-nick-txt${isDefaultWhite ? ' np-default-white' : ' np-custom-color'}${rainbowCls}" ${colorAttr}>${safeNick}</span>`;
    return extraPlainClass ? `<span class="${escapeNickHtml(extraPlainClass)}">${innerSpan}</span>` : innerSpan;
  }

  async function syncProfileOnlineIfLinked() {
    persistSave(true);
    renderProfileUI();
    if (currentTab === 'rank') renderRankingTab();
    if (ONLINE && save.auth && ONLINE.isRankedProvider(save.auth.provider)) {
      try { await syncMyWeeklyScore(); } catch {}
      try { await syncMyDailyWeatherScore(); } catch {}
      try { await syncMyTrophyProfile({ skipFriendSync: true }); } catch {}
      try { await syncMyFriendProfile({ silent: true }); } catch {}
      if (currentTab === 'rank') renderRankingTab();
    }
  }

  function renderProfileUI() {
    const auth = save.auth || { loggedIn: false, provider: 'guest', nickname: '게스트' };
    const meta = ONLINE ? ONLINE.getProviderMeta(auth.provider) : { badge: 'GUEST', label: '게스트' };
    const nick = auth.nickname || meta.label;
    const isLinked = ONLINE ? ONLINE.isRankedProvider(auth.provider) : false;
    const prof = ensureSaveProfile();

    const selCh = DATA.CHARACTERS.find((c) => c.id === save.selectedChar) || DATA.CHARACTERS[0];
    const selSkin = getEquippedSkin(selCh.id);
    const avInfo = getProfileAvatarInfo(prof, selCh.id, selSkin ? selSkin.id : null, true);
    if (el.hdrProfileAvatar) {
      el.hdrProfileAvatar.src = avInfo.src;
      el.hdrProfileAvatar.style.filter = avInfo.filter;
    }
    const myCompTierHdr = DATA.getCompTier(save.trophies || 0);
    if (el.hdrProfileTierImg) {
      el.hdrProfileTierImg.src = getTierImgUrl(myCompTierHdr);
      el.hdrProfileTierImg.alt = myCompTierHdr.name;
      el.hdrProfileTierImg.title = myCompTierHdr.name;
    }

    const bracket = getScoreRoadBracket(save.bestScore || 0);
    const unclaimedCnt = getUnclaimedScoreRoadMilestones().length;
    if (el.hdrProfileRank) {
      el.hdrProfileRank.textContent = `R${bracket.rank}`;
      el.hdrProfileRank.className = `bs-prof-rank-badge ${bracket.tierCls}`;
    }
    if (el.headerBestScore) {
      el.headerBestScore.textContent = (save.bestScore || 0).toLocaleString('ko-KR');
    }
    if (el.hdrTrophyFill) {
      el.hdrTrophyFill.style.width = `${bracket.pct.toFixed(1)}%`;
    }
    if (el.hdrTrophyNext) {
      el.hdrTrophyNext.textContent = `/ ${bracket.next.toLocaleString('ko-KR')}`;
    }
    if (el.btnScoreRoad) {
      el.btnScoreRoad.classList.toggle('has-reward', unclaimedCnt > 0);
    }
    if (el.hdrScoreRoadDot) {
      el.hdrScoreRoadDot.classList.toggle('hidden', unclaimedCnt <= 0);
      el.hdrScoreRoadDot.textContent = unclaimedCnt > 9 ? '9+' : String(unclaimedCnt);
    }

    setProviderChip(el.hdrProfileBadge, auth.provider, true);
    const activeFrame = (prof.unlockedFrames.includes(prof.nameFrame) && getNameFrameMeta(prof.nameFrame)) ? getNameFrameMeta(prof.nameFrame) : null;
    const hdrLenCls = getNameplateLengthClass(nick);
    if (el.btnHeaderProfileName) {
      el.btnHeaderProfileName.classList.toggle('has-rank-frame', Boolean(activeFrame && activeFrame.img));
      el.btnHeaderProfileName.classList.remove('frame-rank_1', 'frame-rank_2', 'frame-rank_3', 'np-md', 'np-lg', 'np-xl');
      if (activeFrame && activeFrame.img) {
        el.btnHeaderProfileName.classList.add(`frame-${activeFrame.id}`);
      }
      if (hdrLenCls) {
        el.btnHeaderProfileName.classList.add(hdrLenCls);
      }
    }
    if (el.hdrProfileFrameBg) {
      if (activeFrame && activeFrame.img) {
        el.hdrProfileFrameBg.src = `${activeFrame.img}?v=${RANK_ART_VER}`;
        el.hdrProfileFrameBg.classList.remove('hidden');
      } else {
        el.hdrProfileFrameBg.classList.add('hidden');
      }
    }
    if (el.hdrProfileName) {
      el.hdrProfileName.textContent = nick;
      applyNameColorStyle(el.hdrProfileName, prof.nameColor);
    }
    scheduleNicknameFit();

    setProviderChip(el.settingsAccountBadge, auth.provider, false);
    if (el.settingsAccountName) el.settingsAccountName.textContent = nick;
    const syncSt = (ONLINE && ONLINE.getCloudSyncStatus) ? ONLINE.getCloudSyncStatus() : { ok: null, status: 0, error: '' };
    const acctLabel = auth.email || meta.label;
    const syncStateTxt = !isLinked
      ? '게스트 모드 (기기 저장)'
      : (syncSt.ok === true
        ? `${acctLabel} · 동기화 완료`
        : `${acctLabel} · 자동 저장 중`);

    if (el.settingsAccountSub) {
      el.settingsAccountSub.textContent = syncStateTxt;
    }

    setProviderChip(el.loginCurBadge, auth.provider, false);
    if (el.loginCurName) el.loginCurName.textContent = auth.loggedIn ? nick : '미로그인';
    if (el.loginCurSub) {
      el.loginCurSub.textContent = !auth.loggedIn ? '계정을 선택해 주세요' : syncStateTxt;
    }
    if (el.btnLoginSync) el.btnLoginSync.classList.toggle('hidden', !auth.loggedIn || !isLinked);
    if (el.btnLoginLogout) el.btnLoginLogout.classList.toggle('hidden', !auth.loggedIn);
    applyHomeBackgroundTheme();
    renderIntroAuthState();
    if (el.profileEditOverlay && !el.profileEditOverlay.classList.contains('hidden')) {
      renderProfileEditModal();
    }
  }

  function renderProfileEditModal() {
    if (!el.profCustomGrid) return;
    const prof = ensureSaveProfile();
    const auth = save.auth || { nickname: '게스트' };
    const nick = auth.nickname || '날씨러너';
    const selCh = DATA.CHARACTERS.find((c) => c.id === save.selectedChar) || DATA.CHARACTERS[0];
    const selSkin = getEquippedSkin(selCh.id);
    const avInfo = getProfileAvatarInfo(prof, selCh.id, selSkin ? selSkin.id : null, true);
    const bracket = getScoreRoadBracket(save.bestScore || 0);

    if (el.profPrevAvatar) {
      el.profPrevAvatar.src = avInfo.src;
      el.profPrevAvatar.style.filter = avInfo.filter;
    }
    const myCompTierProf = DATA.getCompTier(save.trophies || 0);
    if (el.profPrevTierImg) {
      el.profPrevTierImg.src = getTierImgUrl(myCompTierProf);
      el.profPrevTierImg.alt = myCompTierProf.name;
      el.profPrevTierImg.title = myCompTierProf.name;
    }
    if (el.profPrevRank) {
      el.profPrevRank.textContent = `R${bracket.rank}`;
      el.profPrevRank.className = `bs-prof-rank-badge ${bracket.tierCls}`;
    }
    if (el.profPrevNameWrap) {
      const frameToUse = prof.unlockedFrames.includes(prof.nameFrame) ? prof.nameFrame : 'none';
      const expTxt = frameToUse !== 'none' ? getFrameRemainingLabel(frameToUse) : '';
      el.profPrevNameWrap.innerHTML = `${renderNameplateHtml(nick, frameToUse, prof.nameColor, 'lg')}${expTxt ? `<span class="prof-frame-exp-mini">${expTxt}</span>` : ''}`;
    }
    if (el.profPrevStats) {
      el.profPrevStats.textContent = `최고 ${(save.bestScore || 0).toLocaleString('ko-KR')}점 · ${save.bestYear || 1}년 차 · 캐릭터 ${save.unlockedChars.length}/${DATA.CHARACTERS.length}`;
    }
    if (el.profPrevBattletag) {
      el.profPrevBattletag.textContent = getMyBattleTag();
    }

    document.querySelectorAll('.prof-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.proftab === currentProfileTab);
    });

    el.profCustomGrid.innerHTML = '';
    const profGridMode = currentProfileTab === 'colors'
      ? 'colors-mode'
      : (currentProfileTab === 'frames' ? 'frames-mode' : (currentProfileTab === 'bgs' ? 'bgs-mode' : ''));
    el.profCustomGrid.className = `prof-custom-grid ${profGridMode}`;

    if (currentProfileTab === 'icons') {
      const makeIconCard = (label, src, filter, equipped, locked, onSelect) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `prof-item-card${equipped ? ' equipped' : ''}${locked ? ' locked' : ''}`;
        card.innerHTML = `
          ${equipped ? '<span class="prof-eq-tag">장착</span>' : (locked ? '<span class="prof-eq-tag">잠금</span>' : '')}
          <img src="${src}" alt="${escapeNickHtml(label)}" class="prof-card-avatar" style="${filter ? `filter:${filter};` : ''}" />
          <span class="prof-card-label">${escapeNickHtml(label)}</span>
        `;
        card.onclick = () => {
          if (locked) {
            SFX.error();
            showToast('캐릭터 또는 스킨을 먼저 해금해 주세요!');
            return;
          }
          SFX.click();
          onSelect();
        };
        el.profCustomGrid.appendChild(card);
      };

      makeIconCard('대표 캐릭터', getSkinAvatar(selCh, selSkin), getSkinFilter(selSkin), !prof.avatarCharId, false, () => {
        prof.avatarCharId = null;
        prof.avatarSkinId = null;
        syncProfileOnlineIfLinked();
        showToast('프로필 아이콘이 대표 캐릭터 연동으로 설정되었습니다!');
      });

      DATA.CHARACTERS.forEach((ch) => {
        const unlocked = save.unlockedChars.includes(ch.id);
        const eq = prof.avatarCharId === ch.id && !prof.avatarSkinId;
        makeIconCard(ch.name, ch.avatar, '', eq, !unlocked, () => {
          prof.avatarCharId = ch.id;
          prof.avatarSkinId = null;
          syncProfileOnlineIfLinked();
          showToast(`프로필 아이콘 [${ch.name}] 장착!`);
        });

        DATA.getSkinsForChar(ch.id).forEach((sk) => {
          if (sk.isDefault) return;
          const skUnlocked = unlocked && save.unlockedSkins.includes(sk.id);
          const skEq = prof.avatarCharId === ch.id && prof.avatarSkinId === sk.id;
          makeIconCard(sk.name, getSkinAvatar(ch, sk), getSkinFilter(sk), skEq, !skUnlocked, () => {
            prof.avatarCharId = ch.id;
            prof.avatarSkinId = sk.id;
            syncProfileOnlineIfLinked();
            showToast(`프로필 아이콘 [${sk.name}] 장착!`);
          });
        });
      });
    } else if (currentProfileTab === 'colors') {
      const hasGoldPass = ensureSeasonPass().goldUnlocked;
      (DATA.PROFILE_NAME_COLORS || []).forEach((col) => {
        const locked = Boolean(col.requiresGoldPass && !hasGoldPass);
        const eq = (prof.nameColor || '#ffffff') === col.color && !locked;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `prof-item-card${eq ? ' equipped' : ''}${locked ? ' locked' : ''}`;
        const swatchStyle = col.color === 'rainbow' ? '' : `style="background:${col.color};"`;
        const badgeHtml = eq
          ? '<span class="prof-eq-tag">장착</span>'
          : (locked ? '<span class="prof-eq-tag" style="background:#ffb830;color:#241200;">패스</span>' : '');
        card.innerHTML = `
          ${badgeHtml}
          <span class="prof-color-swatch${col.color === 'rainbow' ? ' rainbow' : ''}" ${swatchStyle}></span>
          <span class="prof-card-label">${col.name}</span>
        `;
        card.onclick = () => {
          SFX.click();
          if (locked) {
            showToast('무지개 프리즘은 골드 패스 구매자만 장착할 수 있습니다!');
            openGoldPassPurchase();
            return;
          }
          prof.nameColor = col.color;
          syncProfileOnlineIfLinked();
          showToast(`닉네임 색상 [${col.name}] 적용!`);
        };
        el.profCustomGrid.appendChild(card);
      });
    } else if (currentProfileTab === 'bgs') {
      const curGems = Math.max(0, Math.floor(save.gems || 0));
      const petalSvg = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 2.2c2.2 1.8 3.6 4.1 2.8 6.6-.7 2.2-2.8 3.6-2.8 3.6s-2.1-1.4-2.8-3.6C4.4 6.3 5.8 4 8 2.2z" fill="#ffb8d9" stroke="#5e1b3c" stroke-width="1.2"/></svg>';
      const rainSvg = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M5.2 3L3.8 7.6M9.2 2.4L7.6 7.8M12.6 4.2L11.2 8.8M6.6 9.2L5.4 13.4M10.4 9.6L9.2 13.6" fill="none" stroke="#8be4ff" stroke-width="1.7" stroke-linecap="round"/></svg>';

      (DATA.HOME_BACKGROUNDS || []).forEach((bg) => {
        const unlocked = Boolean(bg.isDefault || prof.unlockedHomeBgs.includes(bg.id));
        const eq = (prof.homeBg || 'default') === bg.id && unlocked;
        const price = Math.max(0, Math.floor(bg.gemPrice || 0));
        const canAfford = curGems >= price;

        const card = document.createElement('div');
        card.className = `prof-bg-card${eq ? ' equipped' : ''}${!unlocked ? ' locked' : ''}`;
        const fxIcon = bg.weatherFx === 'rain' ? rainSvg : petalSvg;
        const statusText = eq ? '장착 중' : (unlocked ? '보유 중' : `${price.toLocaleString('ko-KR')} 보석`);
        const statusCls = eq ? 'eq' : (unlocked ? 'owned' : 'price');
        const btnHtml = eq
          ? '<button type="button" class="prof-bg-act-btn is-eq" disabled>적용 중</button>'
          : (unlocked
            ? '<button type="button" class="prof-bg-act-btn is-equip">배경 적용</button>'
            : `<button type="button" class="prof-bg-act-btn is-buy${canAfford ? '' : ' short'}">${uiIcon('gem', 'xs')} <span>${price.toLocaleString('ko-KR')} 보석 구매</span></button>`);

        card.innerHTML = `
          <div class="prof-bg-thumb-wrap">
            <img src="${bg.img}" alt="${escapeNickHtml(bg.name)}" class="prof-bg-thumb" />
            <span class="prof-bg-fx-pill fx-${bg.weatherFx || 'petals'}">${fxIcon}<span>${escapeNickHtml(bg.fxLabel || '')}</span></span>
            <span class="prof-bg-status-pill ${statusCls}">${statusText}</span>
          </div>
          <div class="prof-bg-body">
            <div class="prof-bg-info">
              <strong class="prof-bg-title">${escapeNickHtml(bg.name)}</strong>
              <span class="prof-bg-desc">${escapeNickHtml(bg.desc || '')}</span>
            </div>
            ${btnHtml}
          </div>
        `;

        const actBtn = card.querySelector('.prof-bg-act-btn');
        const equipBg = () => {
          SFX.click();
          prof.homeBg = bg.id;
          applyHomeBackgroundTheme();
          syncProfileOnlineIfLinked();
          showToast(bg.weatherFx === 'rain'
            ? `[${bg.name}] 홈 · 게임 배경 적용 완료!`
            : `[${bg.name}] 기본 게임 배경 적용 완료!`);
        };
        const purchaseBg = () => {
          const liveGems = Math.max(0, Math.floor(save.gems || 0));
          if (liveGems < price) {
            SFX.error();
            showToast(`보석이 부족합니다! (보유 ${liveGems.toLocaleString('ko-KR')} / 필요 ${price.toLocaleString('ko-KR')} 보석)`);
            return;
          }
          save.gems = liveGems - price;
          if (!prof.unlockedHomeBgs.includes(bg.id)) {
            prof.unlockedHomeBgs.push(bg.id);
          }
          prof.homeBg = bg.id;
          SFX.chestJackpot();
          haptic(20);
          applyHomeBackgroundTheme();
          syncProfileOnlineIfLinked();
          refreshAllMenus();
          showToast(`[${bg.name}] 구매 및 홈 · 게임 배경 적용 완료!`);
        };

        if (actBtn) {
          actBtn.onclick = (ev) => {
            ev.stopPropagation();
            if (eq) return;
            if (unlocked) equipBg();
            else purchaseBg();
          };
        }
        if (unlocked && !eq) {
          card.onclick = equipBg;
        }
        el.profCustomGrid.appendChild(card);
      });
    } else {
      (DATA.PROFILE_NAME_FRAMES || []).forEach((fr) => {
        const unlocked = fr.id === 'none' || prof.unlockedFrames.includes(fr.id);
        const eq = (prof.nameFrame || 'none') === fr.id && unlocked;
        const expLabel = fr.id === 'none' ? '' : (unlocked ? getFrameRemainingLabel(fr.id) : '30일');
        const expBadge = expLabel ? `<span class="prof-frame-exp${unlocked ? '' : ' locked'}">${expLabel}</span>` : '';
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `prof-item-card prof-frame-card${eq ? ' equipped' : ''}${!unlocked ? ' locked' : ''}`;
        card.innerHTML = `
          <div class="prof-frame-meta">
            <span class="prof-frame-title">${fr.name} ${expBadge} ${eq ? '· 장착 중' : (!unlocked ? '· 미보유' : '')}</span>
            <span class="prof-frame-desc">${fr.desc}</span>
          </div>
          <div class="prof-frame-preview">${renderNameplateHtml(nick, fr.id, prof.nameColor, 'md')}</div>
        `;
        card.onclick = () => {
          if (!unlocked) {
            SFX.error();
            showToast(`${fr.desc}`);
            return;
          }
          SFX.click();
          prof.nameFrame = fr.id;
          syncProfileOnlineIfLinked();
          showToast(`[${fr.name}] 장착 완료!`);
        };
        el.profCustomGrid.appendChild(card);
      });
    }
  }

  const NICK_CHANGE_TICKET_GEMS = 1000;

  function renderNickChangeTicketUI() {
    const used = Math.max(0, Math.floor(save.nickChangesUsed || 0));
    const tickets = Math.max(0, Math.floor(save.nickChangeTickets || 0));
    const isFree = used === 0;
    if (el.profNickTicketTxt) {
      if (isFree) {
        el.profNickTicketTxt.textContent = tickets > 0
          ? `최초 1회 무료 변경 가능 · 보유 변경권 ${tickets}개`
          : '최초 1회 무료 변경 가능 (이후 변경권 1개 필요)';
      } else if (tickets > 0) {
        el.profNickTicketTxt.textContent = `닉네임 변경권 보유 ${tickets}개 (변경 시 1개 사용)`;
      } else {
        el.profNickTicketTxt.textContent = '닉네임 변경권 0개 · 상점에서 1,000 보석으로 구매 가능';
      }
    }
    if (el.profNickTicketBar) {
      el.profNickTicketBar.classList.toggle('is-free', isFree);
      el.profNickTicketBar.classList.toggle('has-ticket', !isFree && tickets > 0);
      el.profNickTicketBar.classList.toggle('need-ticket', !isFree && tickets <= 0);
    }
    if (el.btnProfBuyNickTicket) {
      el.btnProfBuyNickTicket.classList.toggle('hidden', isFree || tickets > 0);
    }
    if (el.btnProfSaveNick) {
      el.btnProfSaveNick.textContent = isFree ? '무료 변경' : (tickets > 0 ? '변경권 사용' : '변경');
    }
  }

  function openProfileEditModal() {
    if (!el.profileEditOverlay) return;
    SFX.click();
    if (el.profNicknameInput) {
      el.profNicknameInput.value = (save.auth && save.auth.nickname) || '';
    }
    renderNickChangeTicketUI();
    renderProfileEditModal();
    openOverlayChewy(el.profileEditOverlay);
  }

  function openLoginOverlay() {
    if (!el.loginOverlay) return;
    if (el.loginMainPanel) el.loginMainPanel.classList.remove('hidden');
    renderProfileUI();
    if (el.loginNicknameInput) {
      el.loginNicknameInput.value = (save.auth && save.auth.nickname) || '';
    }
    openOverlayChewy(el.loginOverlay);
  }

  function hasMeaningfulProgress(raw) {
    if (!raw || typeof raw !== 'object') return false;
    const skins = Array.isArray(raw.unlockedSkins) ? raw.unlockedSkins : (raw.unlockedSkins ? Object.values(raw.unlockedSkins) : []);
    const chars = Array.isArray(raw.unlockedChars) ? raw.unlockedChars : (raw.unlockedChars ? Object.values(raw.unlockedChars) : []);
    const hasCharUpgrades = Boolean(
      raw.charLevels && typeof raw.charLevels === 'object' &&
      Object.values(raw.charLevels).some((lv) => (Number(lv) || 1) > 1)
    );
    return Boolean(
      (Number(raw.playCount) || 0) > 0 ||
      (Number(raw.bestScore) || 0) > 0 ||
      skins.length > 0 ||
      chars.length > 1 ||
      hasCharUpgrades ||
      (Number(raw.gems) || 0) > 0 ||
      (Number(raw.pp) || 0) > 0 ||
      (Number(raw.gold) || 0) > 80 ||
      (Number(raw.gachaTickets) || 0) > 0 ||
      (Number(raw.mileage) || 0) > 0
    );
  }

  function getSaveProgressWeight(s) {
    if (!s) return 0;
    const cb = s.chestBag || {};
    const bagWeight = (cb.wood || 0) * 80 + (cb.silver || 0) * 180 + (cb.gold || 0) * 400 + (cb.diamond || 0) * 900;
    const charLvSteps = s.charLevels && typeof s.charLevels === 'object'
      ? Object.values(s.charLevels).reduce((acc, lv) => acc + Math.max(0, (Number(lv) || 1) - 1), 0)
      : 0;
    return (s.bestScore || 0)
      + (s.playCount || 0) * 120
      + (s.unlockedSkins ? s.unlockedSkins.length : 0) * 600
      + (s.unlockedChars ? Math.max(0, s.unlockedChars.length - 1) : 0) * 500
      + charLvSteps * 300
      + (s.gold || 0)
      + (s.pp || 0) * 3
      + (s.gems || 0) * 15
      + (s.gachaTickets || 0) * 1200
      + (s.mileage || 0) * 40
      + bagWeight;
  }

  function mergeCrossDeviceSaves(cloudRaw, localRaw, authProfile) {
    const c = hydrateSaveData(cloudRaw, authProfile);
    const l = hydrateSaveData(localRaw, authProfile);
    const cHas = hasMeaningfulProgress(cloudRaw);
    const lHas = hasMeaningfulProgress(localRaw);
    if (cHas && !lHas) return c;
    if (lHas && !cHas) return l;

    const cTs = Number(cloudRaw && cloudRaw.cloudUpdatedAt) || 0;
    const lTs = Number(localRaw && localRaw.cloudUpdatedAt) || 0;
    // When both devices have real timestamps, newest play wins; during one-time legacy merge (ts === 0), richer progress wins!
    let cloudWins = cTs >= lTs;
    if (cTs === 0 || lTs === 0) {
      cloudWins = getSaveProgressWeight(c) >= getSaveProgressWeight(l);
    }
    const primary = cloudWins ? c : l;
    const secondary = cloudWins ? l : c;

    const mergedChars = Array.from(new Set([...(primary.unlockedChars || []), ...(secondary.unlockedChars || [])]));
    const mergedSkins = Array.from(new Set([...(primary.unlockedSkins || []), ...(secondary.unlockedSkins || [])]));
    const mergedCharLv = { ...secondary.charLevels, ...primary.charLevels };
    Object.keys(mergedCharLv).forEach((k) => {
      mergedCharLv[k] = Math.max(Number(c.charLevels[k]) || 1, Number(l.charLevels[k]) || 1);
    });
    const curWk = getWeekKey();
    const cWkScore = (c.weeklyRank && c.weeklyRank.weekKey === curWk) ? (c.weeklyRank.bestScore || 0) : 0;
    const lWkScore = (l.weeklyRank && l.weeklyRank.weekKey === curWk) ? (l.weeklyRank.bestScore || 0) : 0;
    const bestWkObj = cWkScore >= lWkScore ? c.weeklyRank : l.weeklyRank;

    const curDayKey = getKstDateKey();
    const cDayScore = (c.dailyWeatherRank && c.dailyWeatherRank.dateKey === curDayKey) ? (c.dailyWeatherRank.bestScore || 0) : 0;
    const lDayScore = (l.dailyWeatherRank && l.dailyWeatherRank.dateKey === curDayKey) ? (l.dailyWeatherRank.bestScore || 0) : 0;
    const bestDayObj = cDayScore >= lDayScore ? c.dailyWeatherRank : l.dailyWeatherRank;

    const todayKey = getTodayKey();
    const cAtt = (c.attendance && typeof c.attendance === 'object') ? c.attendance : { lastClaimDate: '', streak: 0, consecStreak: 0 };
    const lAtt = (l.attendance && typeof l.attendance === 'object') ? l.attendance : { lastClaimDate: '', streak: 0, consecStreak: 0 };
    const latestClaimDate = [cAtt.lastClaimDate || '', lAtt.lastClaimDate || ''].sort().pop() || '';
    const mergedAttendance = {
      lastClaimDate: (cAtt.lastClaimDate === todayKey || lAtt.lastClaimDate === todayKey) ? todayKey : latestClaimDate,
      streak: Math.max(Number(cAtt.streak) || 0, Number(lAtt.streak) || 0),
      consecStreak: Math.max(Number(cAtt.consecStreak) || 0, Number(lAtt.consecStreak) || 0)
    };
    const mergedDailyClaimed = {
      ...((c.dailyMissions && c.dailyMissions.date === todayKey && c.dailyMissions.claimed) || {}),
      ...((l.dailyMissions && l.dailyMissions.date === todayKey && l.dailyMissions.claimed) || {})
    };
    const cWkProg = (c.weeklyMissions && c.weeklyMissions.week === curWk && c.weeklyMissions.progress) || {};
    const lWkProg = (l.weeklyMissions && l.weeklyMissions.week === curWk && l.weeklyMissions.progress) || {};
    const mergedWeeklyProgress = {
      consecDays: Math.max(Number(cWkProg.consecDays) || 0, Number(lWkProg.consecDays) || 0),
      dist: Math.max(Number(cWkProg.dist) || 0, Number(lWkProg.dist) || 0),
      runs: Math.max(Number(cWkProg.runs) || 0, Number(lWkProg.runs) || 0),
      dodges: Math.max(Number(cWkProg.dodges) || 0, Number(lWkProg.dodges) || 0),
      compWins: Math.max(Number(cWkProg.compWins) || 0, Number(lWkProg.compWins) || 0),
      year2Runs: Math.max(Number(cWkProg.year2Runs) || 0, Number(lWkProg.year2Runs) || 0)
    };
    const mergedWeeklyClaimed = {
      ...((c.weeklyMissions && c.weeklyMissions.week === curWk && c.weeklyMissions.claimed) || {}),
      ...((l.weeklyMissions && l.weeklyMissions.week === curWk && l.weeklyMissions.claimed) || {})
    };
    const cSp = (c.seasonPass && typeof c.seasonPass === 'object') ? c.seasonPass : {};
    const lSp = (l.seasonPass && typeof l.seasonPass === 'object') ? l.seasonPass : {};
    const cSpDm = (cSp.dailyMissions && cSp.dailyMissions.date === todayKey) ? cSp.dailyMissions : { date: todayKey, progress: {}, claimed: {} };
    const lSpDm = (lSp.dailyMissions && lSp.dailyMissions.date === todayKey) ? lSp.dailyMissions : { date: todayKey, progress: {}, claimed: {} };
    const mergedSpProgress = { runs: 0, dist: 0, coins: 0, jumps: 0, dodges: 0 };
    ['runs', 'dist', 'coins', 'jumps', 'dodges'].forEach((k) => {
      mergedSpProgress[k] = Math.max(Number((cSpDm.progress && cSpDm.progress[k]) || 0), Number((lSpDm.progress && lSpDm.progress[k]) || 0));
    });
    const cSpWm = (cSp.weeklyMissions && cSp.weeklyMissions.week === curWk) ? cSp.weeklyMissions : { week: curWk, progress: {}, claimed: {} };
    const lSpWm = (lSp.weeklyMissions && lSp.weeklyMissions.week === curWk) ? lSp.weeklyMissions : { week: curWk, progress: {}, claimed: {} };
    const mergedSpWkProgress = { runs: 0, dist: 0, coins: 0, dodges: 0, year2Runs: 0, compWins: 0 };
    ['runs', 'dist', 'coins', 'dodges', 'year2Runs', 'compWins'].forEach((k) => {
      mergedSpWkProgress[k] = Math.max(Number((cSpWm.progress && cSpWm.progress[k]) || 0), Number((lSpWm.progress && lSpWm.progress[k]) || 0));
    });
    const cSpGm = (cSp.goldMissions && cSp.goldMissions.week === curWk) ? cSp.goldMissions : { week: curWk, progress: {}, claimed: {} };
    const lSpGm = (lSp.goldMissions && lSp.goldMissions.week === curWk) ? lSp.goldMissions : { week: curWk, progress: {}, claimed: {} };
    const mergedSpGoldProgress = { dist: 0, dodges: 0, fevers: 0, smashed: 0, compWins: 0, bestScoreWeek: 0 };
    ['dist', 'dodges', 'fevers', 'smashed', 'compWins', 'bestScoreWeek'].forEach((k) => {
      mergedSpGoldProgress[k] = Math.max(Number((cSpGm.progress && cSpGm.progress[k]) || 0), Number((lSpGm.progress && lSpGm.progress[k]) || 0));
    });
    const mergedSeasonPass = {
      seasonId: 's1',
      xp: Math.max(Number(cSp.xp) || 0, Number(lSp.xp) || 0),
      goldUnlocked: Boolean(cSp.goldUnlocked || lSp.goldUnlocked),
      claimedFree: { ...(cSp.claimedFree || {}), ...(lSp.claimedFree || {}) },
      claimedGold: { ...(cSp.claimedGold || {}), ...(lSp.claimedGold || {}) },
      bonusClaimed: Math.max(Number(cSp.bonusClaimed) || 0, Number(lSp.bonusClaimed) || 0),
      dailyMissions: {
        date: todayKey,
        progress: mergedSpProgress,
        claimed: { ...(cSpDm.claimed || {}), ...(lSpDm.claimed || {}) }
      },
      weeklyMissions: {
        week: curWk,
        progress: mergedSpWkProgress,
        claimed: { ...(cSpWm.claimed || {}), ...(lSpWm.claimed || {}) }
      },
      goldMissions: {
        week: curWk,
        progress: mergedSpGoldProgress,
        claimed: { ...(cSpGm.claimed || {}), ...(lSpGm.claimed || {}) }
      }
    };

    const pProf = (primary.profile && typeof primary.profile === 'object') ? primary.profile : {};
    const sProf = (secondary.profile && typeof secondary.profile === 'object') ? secondary.profile : {};
    const mergedHomeBgs = Array.from(new Set([
      'default',
      ...(Array.isArray(pProf.unlockedHomeBgs) ? pProf.unlockedHomeBgs : []),
      ...(Array.isArray(sProf.unlockedHomeBgs) ? sProf.unlockedHomeBgs : [])
    ]));
    const mergedHomeBg = (typeof pProf.homeBg === 'string' && mergedHomeBgs.includes(pProf.homeBg))
      ? pProf.homeBg
      : ((typeof sProf.homeBg === 'string' && mergedHomeBgs.includes(sProf.homeBg)) ? sProf.homeBg : 'default');
    const mergedProfile = {
      ...pProf,
      unlockedHomeBgs: mergedHomeBgs,
      homeBg: mergedHomeBg
    };

    return {
      ...primary,
      profile: mergedProfile,
      cloudUpdatedAt: Math.max(cTs, lTs),
      unlockedChars: mergedChars,
      unlockedSkins: mergedSkins,
      charLevels: mergedCharLv,
      bestScore: Math.max(c.bestScore || 0, l.bestScore || 0),
      bestYear: Math.max(c.bestYear || 1, l.bestYear || 1),
      bestDistanceM: Math.max(c.bestDistanceM || 0, l.bestDistanceM || 0),
      totalDistanceEver: Math.max(c.totalDistanceEver || 0, l.totalDistanceEver || 0),
      totalDodgesEver: Math.max(c.totalDodgesEver || 0, l.totalDodgesEver || 0),
      totalCoinsEver: Math.max(c.totalCoinsEver || 0, l.totalCoinsEver || 0),
      totalAttendanceDays: Math.max(c.totalAttendanceDays || 0, l.totalAttendanceDays || 0),
      maxDodgeComboEver: Math.max(c.maxDodgeComboEver || 0, l.maxDodgeComboEver || 0),
      bestNoHitDistM: Math.max(c.bestNoHitDistM || 0, l.bestNoHitDistM || 0),
      totalCovidBlocksEver: Math.max(c.totalCovidBlocksEver || 0, l.totalCovidBlocksEver || 0),
      totalHailBlocksEver: Math.max(c.totalHailBlocksEver || 0, l.totalHailBlocksEver || 0),
      totalFeverEver: Math.max(c.totalFeverEver || 0, l.totalFeverEver || 0),
      totalSmashedEver: Math.max(c.totalSmashedEver || 0, l.totalSmashedEver || 0),
      totalJumpsEver: Math.max(c.totalJumpsEver || 0, l.totalJumpsEver || 0),
      bestSingleCoins: Math.max(c.bestSingleCoins || 0, l.bestSingleCoins || 0),
      compWinStreak: primary.compWinStreak || 0,
      bestCompWinStreak: Math.max(c.bestCompWinStreak || 0, l.bestCompWinStreak || 0, primary.compWinStreak || 0),
      totalChestsOpened: Math.max(c.totalChestsOpened || 0, l.totalChestsOpened || 0),
      totalGachaPulls: Math.max(c.totalGachaPulls || 0, l.totalGachaPulls || 0),
      playCount: Math.max(c.playCount || 0, l.playCount || 0),
      nickChangesUsed: Math.max(c.nickChangesUsed || 0, l.nickChangesUsed || 0),
      nickChangeTickets: Math.max(primary.nickChangeTickets || 0, secondary.nickChangeTickets || 0),
      attendance: mergedAttendance,
      dailyMissions: {
        ...(primary.dailyMissions || { date: todayKey, progress: {}, claimed: {} }),
        claimed: mergedDailyClaimed
      },
      weeklyMissions: {
        week: curWk,
        progress: mergedWeeklyProgress,
        claimed: mergedWeeklyClaimed
      },
      gameSettings: {
        hideCompOpponents: Boolean(primary.gameSettings && primary.gameSettings.hideCompOpponents)
      },
      controlLayout: normalizeControlLayout(primary.controlLayout),
      keyBinds: normalizeKeyBinds(primary.keyBinds),
      seasonPass: mergedSeasonPass,
      achievementsClaimed: { ...(secondary.achievementsClaimed || {}), ...(primary.achievementsClaimed || {}) },
      stageMilestonesClaimed: { ...(secondary.stageMilestonesClaimed || {}), ...(primary.stageMilestonesClaimed || {}) },
      scoreRoadClaimed: { ...(secondary.scoreRoadClaimed || {}), ...(primary.scoreRoadClaimed || {}) },
      tutorialDone: Boolean(c.tutorialDone || l.tutorialDone),
      weeklyRank: {
        ...bestWkObj,
        history: { ...((secondary.weeklyRank && secondary.weeklyRank.history) || {}), ...((primary.weeklyRank && primary.weeklyRank.history) || {}) },
        claimedWeeks: Array.from(new Set([...((c.weeklyRank && c.weeklyRank.claimedWeeks) || []), ...((l.weeklyRank && l.weeklyRank.claimedWeeks) || [])]))
      },
      dailyWeatherRank: bestDayObj || { dateKey: curDayKey, bestScore: 0, bestDist: 0, bestYear: 1, cityName: '서울', weatherTag: '' },
      friends: {
        links: (ONLINE && ONLINE.mergeFriendLinks)
          ? ONLINE.mergeFriendLinks(c.friends && c.friends.links, l.friends && l.friends.links)
          : { ...((c.friends && c.friends.links) || {}), ...((l.friends && l.friends.links) || {}) },
        rev: Math.max((c.friends && c.friends.rev) || 0, (l.friends && l.friends.rev) || 0)
      }
    };
  }

  // ===================== MOBILE-FIRST LIVE PLAYABLE TUTORIAL ENGINE =====================
  const PLAYABLE_TUTORIAL_STEPS = [
    {
      id: 'jump',
      icon: '',
      title: '1. 장애물을 뛰어넘으세요!',
      sub: '왼쪽 [점프] 버튼을 터치해 장애물을 피하세요',
      actionPrompt: '지금! [점프] 버튼을 터치하세요!',
      targetBtn: 'jump',
      successMsg: '나이스 점프!'
    },
    {
      id: 'double_jump',
      icon: '',
      title: '2. 높은 장애물은 2단 점프!',
      sub: '점프 후 공중에서 [점프] 버튼을 한 번 더 터치하세요',
      actionPrompt: '지금! [점프] 1단 점프!',
      secondPrompt: '공중에서 한 번 더! [2단 점프]!',
      targetBtn: 'jump',
      successMsg: '완벽한 2단 점프!'
    },
    {
      id: 'slide',
      icon: '',
      title: '3. 날아오는 구름은 슬라이드!',
      sub: '오른쪽 [슬라이드] 버튼을 눌러 아래로 통과하세요',
      actionPrompt: '지금! [슬라이드] 버튼을 누르세요!',
      targetBtn: 'slide',
      successMsg: '멋진 슬라이드 통과!'
    },
    {
      id: 'rain_umbrella',
      icon: '',
      title: '4. 폭우·침수엔 우산을 펴세요!',
      sub: '비가 오거나 도로가 침수되면 왼쪽 위 [우산] 버튼을 눌러 막으세요',
      actionPrompt: '지금! [우산] 버튼을 눌러 펴세요!',
      targetBtn: 'umbrella',
      successMsg: '빗물 완벽 방어!'
    },
    {
      id: 'gust_fold',
      icon: '',
      title: '5. 태풍 돌풍엔 우산을 접으세요!',
      sub: '강풍이 불면 제한 시간 안에 [우산] 버튼을 다시 눌러 접으세요!',
      actionPrompt: '지금! [우산] 버튼을 눌러 접으세요!',
      targetBtn: 'umbrella',
      successMsg: '태풍 대비! 우산 접기 성공!'
    },
    {
      id: 'heat_umbrella',
      icon: '',
      title: '6. 폭염 경보엔 양산으로 우산!',
      sub: '여름 폭염으로 더위가 차오르면 [우산]을 펼쳐 열사병을 막으세요',
      actionPrompt: '지금! [우산]을 펼쳐 햇볕을 가리세요!',
      targetBtn: 'umbrella',
      successMsg: '폭염 차단! 양산 냉각 성공!'
    },
    {
      id: 'hail_parry',
      icon: '',
      title: '7. 겨울 우박 연속 타이밍 방어!',
      sub: '겨울 대각선 우박이 떨어질 때마다 타이밍 맞춰 [우산]을 펼치세요!',
      actionPrompt: '지금! [우산]을 눌러 첫 우박을 막으세요!',
      secondPrompt: '연속 우박! 한 번 더 [우산]을 누르세요!',
      targetBtn: 'umbrella',
      successMsg: '우박 연속 타이밍 방어 성공!'
    },
    {
      id: 'dust_mask',
      icon: '',
      title: '8. 황사·미세먼지엔 마스크!',
      sub: '오른쪽 위 [마스크] 버튼을 터치해 황사와 미세먼지를 막으세요',
      actionPrompt: '지금! [마스크] 버튼을 누르세요!',
      targetBtn: 'mask',
      successMsg: '황사 완벽 차단!'
    },
    {
      id: 'covid_parry',
      icon: '',
      title: '9. 코로나 바이러스 돌진 차단!',
      sub: '바이러스가 돌진할 때 타이밍 맞춰 [마스크]를 눌러 튕겨내세요!',
      actionPrompt: '지금! [마스크]로 바이러스를 튕겨내세요!',
      targetBtn: 'mask',
      successMsg: '완벽 차단! 모든 조작 마스터!'
    }
  ];

  function clearTutorialHighlights() {
    if (el.btnJump) el.btnJump.classList.remove('tut-highlight');
    if (el.btnSlide) el.btnSlide.classList.remove('tut-highlight');
    if (el.btnToggleUmbrella) el.btnToggleUmbrella.classList.remove('tut-highlight');
    if (el.btnToggleMask) el.btnToggleMask.classList.remove('tut-highlight');
  }

  function updateTutorialHudUI() {
    const isTut = Boolean(run && run.isTutorial && run.tut);
    if (el.tutRunHud) el.tutRunHud.classList.toggle('hidden', !isTut);
    if (el.viewRun) el.viewRun.classList.toggle('is-tutorial-run', isTut);
    if (!isTut) {
      clearTutorialHighlights();
      return;
    }

    const tut = run.tut;
    const total = PLAYABLE_TUTORIAL_STEPS.length;
    const step = PLAYABLE_TUTORIAL_STEPS[Math.min(total - 1, tut.stepIdx)] || PLAYABLE_TUTORIAL_STEPS[0];
    const waiting = Boolean(tut.waitAction);

    if (el.tutRunHud) el.tutRunHud.classList.toggle('waiting-action', waiting);
    if (el.tutRunStepPill) el.tutRunStepPill.textContent = `튜토리얼 ${Math.min(total, tut.stepIdx + 1)}/${total}`;
    if (el.tutRunTitle) el.tutRunTitle.textContent = `${step.icon} ${step.title}`;
    if (el.tutRunSub) el.tutRunSub.textContent = step.sub;

    if (el.tutRunActionCallout) {
      if (waiting) {
        const useSecond = (tut.waitAction === 'double_jump' || (tut.waitAction === 'hail_umbrella' && run.hailAttack && (run.hailAttack.stoneIdx || 1) >= 2)) && step.secondPrompt;
        const promptTxt = useSecond ? step.secondPrompt : step.actionPrompt;
        el.tutRunActionCallout.textContent = promptTxt;
        el.tutRunActionCallout.classList.remove('hidden');
      } else {
        el.tutRunActionCallout.classList.add('hidden');
      }
    }

    if (el.tutRunDots) {
      el.tutRunDots.innerHTML = PLAYABLE_TUTORIAL_STEPS.map((_, idx) => {
        const cls = idx < tut.stepIdx ? ' done' : (idx === tut.stepIdx ? ' active' : '');
        return `<span class="tut-run-dot${cls}"></span>`;
      }).join('');
    }

    clearTutorialHighlights();
    if (waiting) {
      if (step.targetBtn === 'jump' && el.btnJump) el.btnJump.classList.add('tut-highlight');
      else if (step.targetBtn === 'slide' && el.btnSlide) el.btnSlide.classList.add('tut-highlight');
      else if (step.targetBtn === 'umbrella' && el.btnToggleUmbrella) el.btnToggleUmbrella.classList.add('tut-highlight');
      else if (step.targetBtn === 'mask' && el.btnToggleMask) el.btnToggleMask.classList.add('tut-highlight');
    }
  }

  function spawnTutorialStepObstacle(stepId) {
    if (!run) return;
    const startX = getSpawnRight() + 24;
    if (stepId === 'jump') {
      const ob = {
        id: 'tut_rock', name: '이끼 벚꽃 바위', lane: 'low', w: 46, h: 33, tag: 'wind', sprite: 'obs_sp_rock',
        x: startX, y: Renderer.GROUND_Y - 33, passed: false, nearMissed: false, stepSeed: 0, extraSpeed: 0, isTutObs: true
      };
      run.obstacles.push(ob);
      const cx = startX + ob.w / 2;
      run.items.push(
        { kind: 'coin', x: cx - 42, y: Renderer.GROUND_Y - 52 },
        { kind: 'coin', x: cx,      y: Renderer.GROUND_Y - 82 },
        { kind: 'coin', x: cx + 42, y: Renderer.GROUND_Y - 52 }
      );
    } else if (stepId === 'double_jump') {
      const ob = {
        id: 'tut_lantern', name: '벚꽃 돌등불', lane: 'tall', w: 45, h: 47, tag: 'wind', sprite: 'obs_sp_lantern',
        x: startX, y: Renderer.GROUND_Y - 47, passed: false, nearMissed: false, stepSeed: 0, extraSpeed: 0, isTutObs: true
      };
      run.obstacles.push(ob);
      const cx = startX + ob.w / 2;
      run.items.push(
        { kind: 'coin',     x: cx - 54, y: Renderer.GROUND_Y - 76 },
        { kind: 'big_coin', x: cx,      y: Renderer.GROUND_Y - 118 },
        { kind: 'coin',     x: cx + 54, y: Renderer.GROUND_Y - 76 }
      );
    } else if (stepId === 'slide') {
      const ob = {
        id: 'tut_bird', name: '돌진 파랑새', lane: 'air', w: 48, h: 36, tag: 'wind', sprite: 'obs_air_bird', warn: true,
        x: startX, y: Renderer.GROUND_Y - 34 - 36, passed: false, nearMissed: false, stepSeed: 0, extraSpeed: 18, isTutObs: true
      };
      run.obstacles.push(ob);
      const cx = startX + ob.w / 2;
      run.items.push(
        { kind: 'coin', x: cx - 28, y: Renderer.GROUND_Y - 14 },
        { kind: 'coin', x: cx,      y: Renderer.GROUND_Y - 14 },
        { kind: 'coin', x: cx + 28, y: Renderer.GROUND_Y - 14 }
      );
    }
  }

  function advanceTutorialStep() {
    if (!run || !run.tut) return;
    const tut = run.tut;
    const curStep = PLAYABLE_TUTORIAL_STEPS[tut.stepIdx];
    if (curStep) {
      SFX.reward();
      run.winPoseTimer = 0.5;
      Renderer.spawnFloater(curStep.successMsg, '#7affb3', run.playerX + 18, run.playerY - 54);
    }
    tut.waitAction = null;
    tut.phase = 'cleared_delay';
    tut.timer = 0.85;
    updateTutorialHudUI();
  }

  function finishTutorialRun(skipped = false) {
    if (!run) return;
    const firstClear = !save.tutorialDone;
    save.tutorialDone = true;
    clearTutorialHighlights();
    if (el.tutRunHud) el.tutRunHud.classList.add('hidden');
    if (el.viewRun) el.viewRun.classList.remove('is-tutorial-run');
    SFX.setWeatherAmbient('clear');
    SFX.setAmbientPaused(false);
    hideWeatherCenterAlert();

    if (skipped) {
      persistSave();
      exitRunToHome();
      showToast('튜토리얼을 건너뛰었습니다. 설정에서 언제든 다시 플레이할 수 있습니다!');
      return;
    }

    if (firstClear) {
      save.gold = (save.gold || 0) + 100;
    }
    persistSave(true);
    refreshAllMenus();

    run.active = false;
    if (run.tut) {
      run.tut.phase = 'done';
      run.tut.waitAction = null;
    }
    SFX.setBgmMode('menu');
    SFX.chestJackpot();

    if (el.tutCompleteReward) {
      el.tutCompleteReward.innerHTML = firstClear
        ? `${uiIcon('coin', 'sm')} 첫 튜토리얼 완료 보너스 +100G 지급!`
        : '모든 조작 연습을 완벽하게 마쳤습니다!';
    }
    if (el.tutCompleteOverlay) el.tutCompleteOverlay.classList.remove('hidden');
  }

  function updateTutorialStep(dt) {
    if (!run || !run.isTutorial || !run.tut) return;
    const tut = run.tut;
    const step = PLAYABLE_TUTORIAL_STEPS[tut.stepIdx];
    if (!step || tut.phase === 'done') return;

    if (tut.autoSlideTimer > 0) {
      tut.autoSlideTimer = Math.max(0, tut.autoSlideTimer - dt);
      run.sliding = true;
      if (tut.autoSlideTimer <= 0 && !run.slideInputHeld) {
        run.sliding = false;
      }
    }

    if (tut.phase === 'cleared_delay') {
      tut.timer -= dt;
      if (tut.timer <= 0) {
        tut.stepIdx += 1;
        if (tut.stepIdx >= PLAYABLE_TUTORIAL_STEPS.length) {
          finishTutorialRun(false);
          return;
        }
        tut.phase = 'intro';
        tut.timer = 0.55;
        tut.spawned = false;
        tut.waitAction = null;
        tut.didFirstJump = false;
        tut.didSecondJump = false;
        tut.covidDeflected = false;
        tut.hailBlockedCount = 0;
        updateTutorialHudUI();
      }
      return;
    }

    // ---- STEP 1: SINGLE JUMP ----
    if (step.id === 'jump') {
      if (tut.phase === 'intro') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          spawnTutorialStepObstacle('jump');
          tut.spawned = true;
          tut.phase = 'active';
        }
      } else if (tut.phase === 'active') {
        const ob = run.obstacles[0];
        if (ob) {
          if (!ob.passed && !tut.didFirstJump && ob.x <= run.playerX + 92 && ob.x > run.playerX + 12 && run.playerY >= Renderer.GROUND_Y - 6) {
            tut.waitAction = 'jump';
            updateTutorialHudUI();
          } else if (ob.passed) {
            advanceTutorialStep();
          }
        } else if (tut.spawned) {
          advanceTutorialStep();
        }
      }
      return;
    }

    // ---- STEP 2: DOUBLE JUMP ----
    if (step.id === 'double_jump') {
      if (tut.phase === 'intro') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          spawnTutorialStepObstacle('double_jump');
          tut.spawned = true;
          tut.phase = 'active';
        }
      } else if (tut.phase === 'active') {
        const ob = run.obstacles[0];
        if (ob) {
          if (!ob.passed && !tut.didFirstJump && ob.x <= run.playerX + 108 && ob.x > run.playerX + 16 && run.playerY >= Renderer.GROUND_Y - 6) {
            tut.waitAction = 'jump';
            updateTutorialHudUI();
          } else if (!ob.passed && tut.didFirstJump && !tut.didSecondJump && run.jumpsLeft === 1 && run.vy > -105 && run.playerY < Renderer.GROUND_Y - 30) {
            tut.waitAction = 'double_jump';
            updateTutorialHudUI();
          } else if (ob.passed) {
            advanceTutorialStep();
          }
        } else if (tut.spawned) {
          advanceTutorialStep();
        }
      }
      return;
    }

    // ---- STEP 3: SLIDE ----
    if (step.id === 'slide') {
      if (tut.phase === 'intro') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          spawnTutorialStepObstacle('slide');
          tut.spawned = true;
          tut.phase = 'active';
        }
      } else if (tut.phase === 'active') {
        const ob = run.obstacles[0];
        if (ob) {
          if (!ob.passed && !run.sliding && ob.x <= run.playerX + 118 && ob.x > run.playerX + 10) {
            tut.waitAction = 'slide';
            updateTutorialHudUI();
          } else if (ob.passed) {
            tut.autoSlideTimer = 0;
            if (!run.slideInputHeld) run.sliding = false;
            advanceTutorialStep();
          }
        } else if (tut.spawned) {
          advanceTutorialStep();
        }
      }
      return;
    }

    // ---- STEP 4: RAIN -> OPEN UMBRELLA ----
    if (step.id === 'rain_umbrella') {
      if (tut.phase === 'intro') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          run.weatherEvent = 'rain';
          run.umbrellaOn = false;
          run.umbrellaActiveTimer = 0;
          SFX.playWeatherCue('rain');
          SFX.setWeatherAmbient('rain');
          showWeatherCenterAlert('rain');
          tut.phase = 'active';
          tut.timer = 0.65;
          for (let i = 0; i < 4; i++) {
            run.items.push({ kind: 'coin', x: getSpawnRight() + 30 + i * 34, y: Renderer.GROUND_Y - 26 });
          }
        }
      } else if (tut.phase === 'active') {
        if (run.umbrellaOn) {
          tut.phase = 'hold_success';
          tut.timer = 1.45;
          updateTutorialHudUI();
        } else {
          tut.timer -= dt;
          if (tut.timer <= 0) {
            tut.waitAction = 'umbrella_on';
            updateTutorialHudUI();
          }
        }
      } else if (tut.phase === 'hold_success') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          advanceTutorialStep();
        }
      }
      return;
    }

    // ---- STEP 5: TYPHOON GUST -> FOLD UMBRELLA ----
    if (step.id === 'gust_fold') {
      if (tut.phase === 'intro') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          run.umbrellaOn = true;
          run.umbrellaActiveTimer = GEAR_DURATION;
          run.weatherEvent = 'gust';
          run.gustExposeTimer = 0;
          SFX.playWeatherCue('gust');
          SFX.setWeatherAmbient('gust');
          showWeatherCenterAlert('gust');
          tut.phase = 'active';
          tut.timer = 0.72;
        }
      } else if (tut.phase === 'active') {
        if (!run.umbrellaOn) {
          tut.phase = 'hold_success';
          tut.timer = 1.05;
          updateTutorialHudUI();
        } else {
          tut.timer -= dt;
          if (tut.timer <= 0) {
            tut.waitAction = 'umbrella_off';
            updateTutorialHudUI();
          }
        }
      } else if (tut.phase === 'hold_success') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          advanceTutorialStep();
        }
      }
      return;
    }

    // ---- STEP 6: SUMMER HEATWAVE -> OPEN UMBRELLA AS PARASOL ----
    if (step.id === 'heat_umbrella') {
      if (tut.phase === 'intro') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          run.seasonIdx = 1;
          run.seasonId = 'summer';
          if (Renderer && Renderer.preloadSeason) Renderer.preloadSeason('summer');
          run.weatherEvent = 'heat';
          run.umbrellaOn = false;
          run.umbrellaActiveTimer = 0;
          run.umbrellaParryTimer = 0;
          run.heatGauge = 56;
          SFX.playWeatherCue('heat');
          SFX.setWeatherAmbient('heat');
          showWeatherCenterAlert('heat');
          tut.phase = 'active';
          tut.timer = 0.7;
          for (let i = 0; i < 4; i++) {
            run.items.push({ kind: 'coin', x: getSpawnRight() + 30 + i * 34, y: Renderer.GROUND_Y - 26 });
          }
        }
      } else if (tut.phase === 'active') {
        if (run.umbrellaOn) {
          run.heatGauge = Math.max(0, (run.heatGauge || 0) - 65 * dt);
          tut.phase = 'hold_success';
          tut.timer = 1.35;
          updateTutorialHudUI();
        } else {
          run.heatGauge = Math.min(82, Math.max(56, (run.heatGauge || 56) + 16 * dt));
          tut.timer -= dt;
          if (tut.timer <= 0) {
            tut.waitAction = 'umbrella_on';
            updateTutorialHudUI();
          }
        }
      } else if (tut.phase === 'hold_success') {
        run.heatGauge = Math.max(0, (run.heatGauge || 0) - 65 * dt);
        tut.timer -= dt;
        if (tut.timer <= 0) {
          run.heatGauge = 0;
          run.umbrellaOn = false;
          run.umbrellaActiveTimer = 0;
          run.umbrellaParryTimer = 0;
          advanceTutorialStep();
        }
      }
      return;
    }

    // ---- STEP 7: WINTER DIAGONAL HAIL VOLLEY -> TIMED MULTI-UMBRELLA PARRY ----
    if (step.id === 'hail_parry') {
      if (tut.phase === 'intro') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          run.seasonIdx = 3;
          run.seasonId = 'winter';
          if (Renderer && Renderer.preloadSeason) Renderer.preloadSeason('winter');
          run.weatherEvent = 'clear';
          run.heatGauge = 0;
          run.umbrellaOn = false;
          run.umbrellaActiveTimer = 0;
          run.umbrellaParryTimer = 0;
          run.umbrellaHailBlockTimer = 0;
          run.hailEffects = [];
          SFX.setWeatherAmbient('clear');
          SFX.playWeatherCue('hail');
          showWeatherCenterAlert('hail', '우박 2연발!');
          const guardX = run.playerX + 18;
          const guardY = Math.max(76, Math.min(Renderer.GROUND_Y - 26, run.playerY - 40));
          const spawnX = Math.min(getSpawnRight() - 36, Math.max(run.playerX + 150, guardX + 168));
          run.hailAttack = {
            phase: 'warn',
            timer: 1.05,
            maxTimer: 1.05,
            x: spawnX,
            y: 34,
            startX: spawnX,
            startY: 34,
            targetX: guardX,
            targetY: guardY,
            vx: 0,
            vy: 0,
            progress: 0,
            animT: 0,
            impactTimer: 0,
            checked: false,
            stoneIdx: 1,
            totalCount: 2,
            blockedCount: 0
          };
          tut.spawned = true;
          tut.hailBlockedCount = 0;
          tut.phase = 'active';
        }
      } else if (tut.phase === 'active') {
        const hAtk = run.hailAttack;
        if (hAtk && hAtk.phase === 'fall' && !hAtk.checked) {
          const remDist = Math.hypot((run.playerX + 18) - hAtk.x, (run.playerY - 40) - hAtk.y);
          if (remDist <= 135 && !(run.umbrellaOn && run.umbrellaParryTimer > 0)) {
            tut.waitAction = 'hail_umbrella';
            updateTutorialHudUI();
          }
        } else if (!hAtk && tut.spawned) {
          if ((tut.hailBlockedCount || 0) >= 2) {
            tut.phase = 'hold_success';
            tut.timer = 0.95;
            updateTutorialHudUI();
          } else {
            tut.phase = 'intro';
            tut.timer = 0.6;
            tut.spawned = false;
          }
        }
      } else if (tut.phase === 'hold_success') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          run.umbrellaOn = false;
          run.umbrellaActiveTimer = 0;
          run.umbrellaParryTimer = 0;
          run.umbrellaHailBlockTimer = 0;
          advanceTutorialStep();
        }
      }
      return;
    }

    // ---- STEP 8: YELLOW DUST -> PUT ON MASK ----
    if (step.id === 'dust_mask') {
      if (tut.phase === 'intro') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          run.seasonIdx = 0;
          run.seasonId = 'spring';
          run.weatherEvent = 'dust';
          run.umbrellaOn = false;
          run.umbrellaActiveTimer = 0;
          run.umbrellaParryTimer = 0;
          run.maskOn = false;
          run.maskActiveTimer = 0;
          run.maskParryTimer = 0;
          SFX.playWeatherCue('dust');
          SFX.setWeatherAmbient('dust');
          showWeatherCenterAlert('dust');
          tut.phase = 'active';
          tut.timer = 0.65;
          for (let i = 0; i < 4; i++) {
            run.items.push({ kind: 'coin', x: getSpawnRight() + 30 + i * 34, y: Renderer.GROUND_Y - 26 });
          }
        }
      } else if (tut.phase === 'active') {
        if (run.maskOn) {
          tut.phase = 'hold_success';
          tut.timer = 1.45;
          updateTutorialHudUI();
        } else {
          tut.timer -= dt;
          if (tut.timer <= 0) {
            tut.waitAction = 'mask_on';
            updateTutorialHudUI();
          }
        }
      } else if (tut.phase === 'hold_success') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          advanceTutorialStep();
        }
      }
      return;
    }

    // ---- STEP 9: CORONA VIRUS RUSH -> TIMED MASK PARRY ----
    if (step.id === 'covid_parry') {
      if (tut.phase === 'intro') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          run.weatherEvent = 'covid';
          run.maskOn = false;
          run.maskActiveTimer = 0;
          run.maskParryTimer = 0;
          SFX.playWeatherCue('covid_rush');
          SFX.setWeatherAmbient('covid');
          showWeatherCenterAlert('covid_rush');
          run.covidAttack = {
            phase: 'warn',
            timer: 1.05,
            maxTimer: 1.05,
            x: getSpawnRight() - 56,
            y: Math.max(84, run.playerY - 34),
            vx: 0,
            vy: 0,
            checked: false
          };
          tut.spawned = true;
          tut.phase = 'active';
        }
      } else if (tut.phase === 'active') {
        const atk = run.covidAttack;
        if (atk && atk.phase === 'charge' && !atk.checked && atk.x <= run.playerX + 128) {
          if (!(run.maskOn && run.maskParryTimer > 0)) {
            tut.waitAction = 'covid_mask';
            updateTutorialHudUI();
          }
        } else if (atk && atk.phase === 'deflected') {
          tut.covidDeflected = true;
          tut.phase = 'hold_success';
          tut.timer = 0.95;
          updateTutorialHudUI();
        } else if (!atk && tut.spawned) {
          if (tut.covidDeflected) {
            advanceTutorialStep();
          } else {
            tut.phase = 'intro';
            tut.timer = 0.6;
            tut.spawned = false;
          }
        }
      } else if (tut.phase === 'hold_success') {
        tut.timer -= dt;
        if (tut.timer <= 0) {
          advanceTutorialStep();
        }
      }
    }
  }

  function startTutorialRun() {
    if (el.settingsOverlay) el.settingsOverlay.classList.add('hidden');
    startRun({ isTutorial: true });
  }

  function dismissIntroToHome() {
    if (!el.introOverlay || el.introOverlay.classList.contains('hidden')) return;
    try {
      SFX.introJingle();
      SFX.startBgm();
      SFX.setBgmMode(getLobbyBgmMode());
    } catch {}
    el.introOverlay.classList.add('leaving');
    try { tryAutoLockLandscape(true); } catch {}
    setTimeout(() => {
      el.introOverlay.classList.add('hidden');
      el.introOverlay.classList.remove('playing', 'leaving');
      try { syncMyWeeklyScore(); } catch {}
      try { checkAndAwardWeeklyChampion(); } catch {}
      try { syncMyFriendProfile({ silent: true }); } catch {}
      try { refreshFriendsDirectory({ silent: true }); } catch {}
      if (!save.tutorialDone) {
        startTutorialRun();
      } else {
        try { maybeConsumePendingFriendInvite(); } catch {}
        try { triggerAutoAttendanceOnHomeEntry(); } catch {}
      }
    }, 340);
  }

  function getSaveVisualSig(s) {
    if (!s) return '';
    const cb = s.chestBag || {};
    const pr = s.profile || {};
    return `${s.gold}|${s.gems}|${s.pp || 0}|${s.gachaTickets || 0}|${s.mileage || 0}|${s.bestScore}|${s.playCount}|${(s.unlockedSkins || []).length}|${(s.unlockedChars || []).length}|${cb.wood || 0},${cb.silver || 0},${cb.gold || 0},${cb.diamond || 0}|${s.selectedChar}|${JSON.stringify(s.equippedSkins || {})}|${JSON.stringify(s.charLevels || {})}|${pr.homeBg || 'default'}|${(pr.unlockedHomeBgs || []).length}`;
  }

  async function syncAccountWithCloud(profile, opts = {}) {
    const auth = profile || (save && save.auth);
    if (!ONLINE || !auth || !auth.loggedIn || !ONLINE.isRankedProvider(auth.provider) || !auth.uid) {
      return { ok: false, reason: 'not_linked' };
    }
    if (cloudSyncInFlight) return { ok: false, reason: 'busy' };
    if (opts.minIntervalMs && (Date.now() - lastCloudPullAt) < opts.minIntervalMs) {
      return { ok: true, skipped: true };
    }

    cloudSyncInFlight = true;
    if (el.btnLoginSync) {
      el.btnLoginSync.disabled = true;
      el.btnLoginSync.textContent = '동기화 중...';
    }
    try {
      const uid = auth.uid;
      const cloudRes = await ONLINE.loadCloudUserSave(uid);
      lastCloudPullAt = Date.now();

      if (!cloudRes || !cloudRes.ok) {
        renderProfileUI();
        if (opts.manual) {
          if (cloudRes && cloudRes.error === 'no_auth_token') {
            showToast('로그인 세션이 만료되었습니다. 다시 연동해 주세요.');
          } else {
            showToast('현재 기기에 안전하게 저장되어 있습니다. 잠시 후 다시 시도해 주세요.');
          }
        }
        return { ok: false, status: cloudRes ? cloudRes.status : 0 };
      }

      // Initial cloud read succeeded -> safe to enable cloud writes for this UID!
      cloudHydratedUid = uid;
      const cloudData = cloudRes.data;
      const beforeSig = getSaveVisualSig(save);
      const localTsBefore = Number(save.cloudUpdatedAt) || 0;
      const cloudTs = Number(cloudData && cloudData.cloudUpdatedAt) || 0;

      if (cloudData) {
        const slotKey = getAccountSaveKey(auth);
        const wasLocalTampered = tamperedLocalSlots.has(slotKey);
        const merged = wasLocalTampered
          ? hydrateSaveData(cloudData, { ...auth, loggedIn: true })
          : mergeCrossDeviceSaves(cloudData, save, { ...auth, loggedIn: true });
        if (wasLocalTampered) tamperedLocalSlots.delete(slotKey);
        const savedNick = (cloudData.auth && cloudData.auth.nickname) || (save.auth && save.auth.nickname) || auth.nickname;
        merged.auth = { ...auth, loggedIn: true, nickname: savedNick };
        save = merged;
        SFX.applySettings(save.audioSettings);
        previewCharIdx = Math.max(0, DATA.CHARACTERS.findIndex((c) => c.id === save.selectedChar));

        const afterSig = getSaveVisualSig(save);
        const cloudSig = getSaveVisualSig(hydrateSaveData(cloudData, merged.auth));
        const localChanged = afterSig !== beforeSig;
        const needPushUp = !wasLocalTampered && (afterSig !== cloudSig || localTsBefore > cloudTs);

        persistSave(false, { localOnly: true, keepTimestamp: !needPushUp });
        if (needPushUp) {
          await ONLINE.saveCloudUserSave(uid, save);
        }
        renderProfileUI();
        refreshAllMenus();
        try { syncMyWeeklyScore(); } catch {}
        try { syncMyTrophyProfile({ skipFriendSync: true }); } catch {}
        try { syncMyFriendProfile({ silent: true }); } catch {}
        try { refreshFriendsDirectory({ silent: true }); } catch {}

        if (opts.manual) {
          showToast('클라우드 최신 데이터 동기화 완료!');
        } else if (localChanged && !opts.silent) {
          showToast('다른 기기의 최신 골드 · 스킨 · 기록을 불러왔습니다!');
        }
        return { ok: true, updated: localChanged };
      } else {
        // First time pushing this account's save to Firebase Cloud
        save.cloudUpdatedAt = save.cloudUpdatedAt || Date.now();
        persistSave(false, { localOnly: true, keepTimestamp: true });
        const pushRes = await ONLINE.saveCloudUserSave(uid, save);
        renderProfileUI();
        if (opts.manual) {
          showToast(pushRes && pushRes.ok
            ? '클라우드 동기화 완료!'
            : '기기에 데이터가 안전하게 저장되었습니다.');
        }
        return { ok: Boolean(pushRes && pushRes.ok), uploaded: true };
      }
    } finally {
      cloudSyncInFlight = false;
      if (el.btnLoginSync) {
        el.btnLoginSync.disabled = false;
        el.btnLoginSync.textContent = '동기화';
      }
    }
  }

  async function switchToAccount(profile, opts = {}) {
    if (!profile) return;
    // 1. Flush previous different account locally only (Firebase Auth currentUser may already be the newly signed-in account!)
    if (save && save.auth && save.auth.loggedIn && save.auth.uid && save.auth.uid !== profile.uid) {
      cancelCompetitiveMatchmaking(true);
      leaveCompDuoParty(true);
      persistSave(false, { localOnly: true });
    }

    const isLinked = ONLINE && ONLINE.isRankedProvider(profile.provider);
    const slotKey = getAccountSaveKey(profile);
    const localSlot = parseStorageJson(slotKey);
    let cloudRes = { ok: false, data: null, status: 0 };
    if (isLinked && ONLINE && profile.uid) {
      try { cloudRes = await ONLINE.loadCloudUserSave(profile.uid); } catch {}
      lastCloudPullAt = Date.now();
    }
    const cloudSlot = cloudRes && cloudRes.ok ? cloudRes.data : null;

    activeAuth = { ...profile, loggedIn: true };
    persistActiveAuth(activeAuth);

    if (cloudSlot && localSlot) {
      save = mergeCrossDeviceSaves(cloudSlot, localSlot, activeAuth);
    } else if (cloudSlot) {
      save = hydrateSaveData(cloudSlot, activeAuth);
    } else if (localSlot) {
      save = hydrateSaveData(localSlot, activeAuth);
    } else if (opts.carryGuestSave && save && save.auth && save.auth.provider === 'guest' && hasMeaningfulProgress(save)) {
      const clone = JSON.parse(JSON.stringify(save));
      delete clone.auth;
      save = hydrateSaveData(clone, activeAuth);
    } else {
      save = hydrateSaveData(null, activeAuth);
    }

    // Preserve custom nickname saved in cloud/local for this exact account if present
    const savedNick = (cloudSlot && cloudSlot.auth && cloudSlot.auth.nickname)
      || (localSlot && localSlot.auth && localSlot.auth.nickname);
    save.auth = {
      ...activeAuth,
      nickname: savedNick || activeAuth.nickname
    };

    SFX.applySettings(save.audioSettings);
    previewCharIdx = Math.max(0, DATA.CHARACTERS.findIndex((c) => c.id === save.selectedChar));

    if (isLinked && cloudRes && cloudRes.ok) {
      cloudHydratedUid = profile.uid;
      // Only push back up if cloud had no save yet or local contributed merged progress
      const cloudSig = cloudSlot ? getSaveVisualSig(hydrateSaveData(cloudSlot, save.auth)) : '';
      const mergedSig = getSaveVisualSig(save);
      const shouldPush = !cloudSlot || cloudSig !== mergedSig;
      persistSave(shouldPush, { localOnly: !shouldPush, keepTimestamp: !shouldPush, forceCloud: shouldPush });
    } else {
      // Cloud read failed (e.g., 401 rules missing or offline) or guest account: save locally ONLY, NEVER overwrite cloud!
      cloudHydratedUid = '';
      persistSave(false, { localOnly: true, keepTimestamp: true });
    }

    if (el.loginOverlay) el.loginOverlay.classList.add('hidden');
    renderProfileUI();
    refreshAllMenus();

    if (isLinked) {
      try { await syncMyWeeklyScore(); } catch {}
      try { await syncMyTrophyProfile({ skipFriendSync: true }); } catch {}
      try { checkAndAwardWeeklyChampion(); } catch {}
      try { await syncMyFriendProfile({ silent: true, pullBeforeWrite: true }); } catch {}
      try { await refreshFriendsDirectory({ silent: true }); } catch {}
      try { pollCompDuoUpdates(); } catch {}
    } else {
      updateHomeFriendsButton();
    }

    if (isLinked) {
      const restored = Boolean(cloudSlot);
      showToast(restored
        ? `[${save.auth.nickname}] 데이터를 불러왔습니다!`
        : `[${save.auth.nickname}] 계정 연동 완료!`);
    } else {
      showToast('게스트 모드로 시작합니다.');
    }
    if (el.introOverlay && el.introOverlay.classList.contains('hidden')) {
      try { maybeConsumePendingFriendInvite(); } catch {}
      try { triggerAutoAttendanceOnHomeEntry(); } catch {}
    }
  }

  let oauthInFlight = false;
  async function handleOAuthLogin(provider, fromIntro = false) {
    if (oauthInFlight || !ONLINE) return;
    try { SFX.click(); } catch {}
    oauthInFlight = true;
    try {
      const res = await ONLINE.signInWithOAuth(provider);
      if (res && res.ok && res.profile) {
        const carryGuest = Boolean(!fromIntro && save.auth && save.auth.provider === 'guest');
        await switchToAccount(res.profile, { carryGuestSave: carryGuest });
        if (fromIntro) dismissIntroToHome();
      } else if (res && res.needsSetup) {
        showToast(`${res.message || '네트워크 연결을 확인해 주세요.'}`);
      } else if (res && res.redirecting) {
        showToast('로그인 페이지로 이동 중입니다...');
      } else if (res && !res.cancelled && res.message) {
        showToast(`${res.message}`);
      }
    } finally {
      oauthInFlight = false;
    }
  }

  async function handleGuestLogin(fromIntro = false) {
    try { SFX.click(); } catch {}
    const prevGuestUid = (activeAuth && activeAuth.provider === 'guest' && activeAuth.uid) ? activeAuth.uid : '';
    const profile = ONLINE ? ONLINE.createGuestProfile(prevGuestUid) : {
      loggedIn: true, provider: 'guest', uid: prevGuestUid || 'guest_local', nickname: '게스트', email: ''
    };
    await switchToAccount(profile, { carryGuestSave: false });
    if (fromIntro) dismissIntroToHome();
  }

  async function handleLogout() {
    try { SFX.click(); } catch {}
    if (cloudSaveTimer) {
      clearTimeout(cloudSaveTimer);
      cloudSaveTimer = null;
    }
    const prevAuth = save && save.auth;
    persistSave(false, { localOnly: true });
    if (ONLINE && prevAuth && prevAuth.loggedIn && ONLINE.isRankedProvider(prevAuth.provider) && prevAuth.uid && cloudHydratedUid === prevAuth.uid) {
      try { await ONLINE.saveCloudUserSave(prevAuth.uid, save); } catch {}
    }
    cloudHydratedUid = '';
    if (ONLINE) {
      try { await ONLINE.signOutOAuth(); } catch {}
    }
    activeAuth = { loggedIn: false, provider: 'guest', uid: '', nickname: '', email: '' };
    persistActiveAuth(activeAuth);
    save.auth = { ...activeAuth };
    if (el.loginOverlay) el.loginOverlay.classList.add('hidden');
    if (el.settingsOverlay) el.settingsOverlay.classList.add('hidden');
    renderProfileUI();
    if (el.introOverlay) {
      el.introOverlay.classList.remove('hidden', 'leaving');
    }
    showToast('로그아웃되었습니다. 로고 아래에서 계정을 선택해 주세요.');
  }

  let deleteAccountInFlight = false;

  function openDeleteAccountModal() {
    if (!el.deleteAccountOverlay) return;
    SFX.click();
    const curAuth = save && save.auth;
    const isLinked = Boolean(curAuth && curAuth.loggedIn && ONLINE && ONLINE.isRankedProvider(curAuth.provider));
    const nick = (curAuth && curAuth.nickname) || (isLinked ? '날씨러너' : '게스트');
    if (el.deleteAccountDesc) {
      el.deleteAccountDesc.textContent = isLinked
        ? `[${nick}] 계정을 삭제하면 클라우드 세이브, 랭킹, 친구 및 인증 연동 정보가 즉시 영구 삭제되며 복구할 수 없습니다.`
        : `[${nick}] 로컬 게스트 데이터를 삭제하면 이 기기에 저장된 모든 진행도와 재화가 즉시 초기화되며 복구할 수 없습니다.`;
    }
    if (el.deleteAccountStatus) {
      el.deleteAccountStatus.textContent = '';
      el.deleteAccountStatus.classList.add('hidden');
    }
    if (el.btnDeleteAccountConfirm) {
      el.btnDeleteAccountConfirm.disabled = false;
      el.btnDeleteAccountConfirm.textContent = '영구 삭제';
    }
    if (el.settingsOverlay) el.settingsOverlay.classList.add('hidden');
    el.deleteAccountOverlay.classList.remove('hidden');
  }

  function closeDeleteAccountModal() {
    if (deleteAccountInFlight) return;
    SFX.click();
    if (el.deleteAccountOverlay) el.deleteAccountOverlay.classList.add('hidden');
  }

  async function executeAccountDeletion() {
    if (deleteAccountInFlight) return;
    deleteAccountInFlight = true;
    SFX.click();

    const setStatus = (msg, isError = false) => {
      if (!el.deleteAccountStatus) return;
      el.deleteAccountStatus.textContent = msg;
      el.deleteAccountStatus.classList.toggle('is-error', Boolean(isError));
      el.deleteAccountStatus.classList.remove('hidden');
    };

    if (el.btnDeleteAccountConfirm) {
      el.btnDeleteAccountConfirm.disabled = true;
      el.btnDeleteAccountConfirm.textContent = '삭제 처리 중...';
    }
    setStatus('계정 및 클라우드 데이터를 삭제하는 중입니다...', false);

    try {
      if (cloudSaveTimer) {
        clearTimeout(cloudSaveTimer);
        cloudSaveTimer = null;
      }

      const prevAuth = save && save.auth ? { ...save.auth } : { ...activeAuth };
      const isLinked = Boolean(prevAuth && prevAuth.loggedIn && ONLINE && ONLINE.isRankedProvider(prevAuth.provider) && prevAuth.uid);

      if (isLinked && ONLINE && typeof ONLINE.deleteAccountAndCloudData === 'function') {
        const res = await ONLINE.deleteAccountAndCloudData(prevAuth.uid);
        if (!res || !res.ok) {
          if (res && res.needsReauth) {
            setStatus('보안을 위해 최근 로그인 인증이 필요합니다. 다시 로그인한 뒤 [설정 -> 계정 삭제]를 눌러 주세요.', true);
            showToast('보안 확인을 위해 다시 로그인 후 계정 삭제를 진행해 주세요.');
            return;
          }
          setStatus('계정 삭제 중 오류가 발생했습니다. 네트워크 상태를 확인하고 다시 시도해 주세요.', true);
          showToast('계정 삭제에 실패했습니다. 잠시 후 다시 시도해 주세요.');
          return;
        }
      } else if (ONLINE && typeof ONLINE.signOutOAuth === 'function') {
        try { await ONLINE.signOutOAuth(); } catch {}
      }

      // Erase all local storage slots for this account (or guest)
      try {
        const slotKey = getAccountSaveKey(prevAuth);
        localStorage.removeItem(slotKey);
        if (!isLinked || slotKey === GUEST_SAVE_KEY) {
          localStorage.removeItem(GUEST_SAVE_KEY);
          localStorage.removeItem(SAVE_KEY);
          localStorage.removeItem(SAVE_BACKUP_KEY);
        }
        localStorage.removeItem(ACTIVE_AUTH_KEY);
      } catch {}

      cloudHydratedUid = '';
      activeAuth = { loggedIn: false, provider: 'guest', uid: '', nickname: '', email: '' };
      persistActiveAuth(activeAuth);
      save = hydrateSaveData(null, activeAuth);

      if (el.deleteAccountOverlay) el.deleteAccountOverlay.classList.add('hidden');
      if (el.loginOverlay) el.loginOverlay.classList.add('hidden');
      if (el.settingsOverlay) el.settingsOverlay.classList.add('hidden');
      refreshAllMenus();
      renderProfileUI();
      if (el.introOverlay) {
        el.introOverlay.classList.remove('hidden', 'leaving');
      }
      showToast('계정 및 모든 게임 데이터가 영구 삭제되었습니다.');
    } finally {
      deleteAccountInFlight = false;
      if (el.btnDeleteAccountConfirm) {
        el.btnDeleteAccountConfirm.disabled = false;
        el.btnDeleteAccountConfirm.textContent = '영구 삭제';
      }
    }
  }

  async function saveNicknameValue(rawVal) {
    const raw = String(rawVal || '').trim();
    if (!raw) {
      showToast('닉네임을 입력해 주세요.');
      return false;
    }
    const clean = ONLINE ? ONLINE.sanitizeNickname(raw, '날씨러너') : raw.slice(0, 12);
    const curNick = String((save.auth && save.auth.nickname) || '').trim();
    if (clean === curNick) {
      SFX.click();
      showToast('현재와 동일한 닉네임입니다.');
      return false;
    }
    const used = Math.max(0, Math.floor(save.nickChangesUsed || 0));
    const tickets = Math.max(0, Math.floor(save.nickChangeTickets || 0));
    const isFree = used === 0;
    if (!isFree && tickets <= 0) {
      SFX.error();
      showToast(`닉네임 변경권이 필요합니다! 상점 [아이템] 탭에서 ${NICK_CHANGE_TICKET_GEMS.toLocaleString('ko-KR')} 보석으로 구매해 주세요.`);
      renderNickChangeTicketUI();
      return false;
    }

    SFX.chestJackpot();
    if (isFree) {
      save.nickChangesUsed = 1;
    } else {
      save.nickChangeTickets = Math.max(0, tickets - 1);
      save.nickChangesUsed = used + 1;
    }
    save.auth = { ...(save.auth || activeAuth), nickname: clean };
    if (el.loginNicknameInput) el.loginNicknameInput.value = clean;
    if (el.profNicknameInput) el.profNicknameInput.value = clean;
    renderNickChangeTicketUI();
    await syncProfileOnlineIfLinked();
    refreshAllMenus();
    if (isFree) {
      showToast(`최초 1회 무료로 닉네임이 [${clean}](으)로 변경되었습니다!`);
    } else {
      showToast(`닉네임 변경권 1개를 사용해 [${clean}](으)로 변경되었습니다! (남은 변경권 ${save.nickChangeTickets}개)`);
    }
    return true;
  }

  async function saveEditedNickname() {
    if (!el.loginNicknameInput) return;
    await saveNicknameValue(el.loginNicknameInput.value);
  }

  // ===================== IN-APP PURCHASE (REAL-MONEY GEM STORE: 100보석 = ₩1,000) =====================
  let pendingGemPack = null;
  let iapInFlight = false;

  function isStrictStoreEnvironment() {
    return Boolean(
      (typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
      (typeof window !== 'undefined' && window.KWS_PRODUCTION_BUILD === true)
    );
  }

  function openIapModal(pack) {
    if (!pack || !el.iapOverlay) return;
    SFX.click();
    pendingGemPack = pack;
    const isGoldPass = Boolean(pack.isGoldPass);
    el.iapOverlay.classList.toggle('gold-pass-mode', isGoldPass);
    if (el.iapBarTitle) {
      el.iapBarTitle.innerHTML = isGoldPass
        ? `${uiIcon('crown', 'sm')} 시즌 1 골드 패스 활성화`
        : `${uiIcon('gem', 'sm')} 보석 스토어 결제`;
    }
    if (el.iapGoldTicket) {
      el.iapGoldTicket.classList.toggle('hidden', !isGoldPass);
    }
    if (el.iapHeroImg) {
      el.iapHeroImg.src = isGoldPass
        ? 'assets/chars/port_ice_emperor.png?v=20261121hd196'
        : 'assets/icons/ico_gem.svg?v=20261121hd156';
      el.iapHeroImg.classList.toggle('iap-gold-hero-portrait', isGoldPass);
    }
    if (el.iapPackName) el.iapPackName.textContent = pack.name;
    if (el.iapPackGems) {
      el.iapPackGems.innerHTML = isGoldPass
        ? `${uiIcon('crown', 'sm')} <span>80티어 신화 얼음황제 &amp; 골드 보상 트랙 전체 해금</span>`
        : `+${pack.gems.toLocaleString('ko-KR')} ${uiIcon('gem', 'sm')} 즉시 지급`;
    }
    if (el.iapGoldPerks) {
      el.iapGoldPerks.classList.toggle('hidden', !isGoldPass);
      if (isGoldPass) {
        const tot = computeGoldPassTotals();
        el.iapGoldPerks.innerHTML = `
          <div class="iap-perk-row">${uiIcon('check', 'xs')}<span>구매 즉시 <strong>+300 XP (3티어 바로 상승)</strong></span></div>
          <div class="iap-perk-row">${uiIcon('check', 'xs')}<span>골드 전용 주간 미션 <strong>매주 +2,400 XP</strong></span></div>
          <div class="iap-perk-row">${uiIcon('check', 'xs')}<span>프로필 <strong class="nick-rainbow">무지개 프리즘 닉네임</strong> 해금</span></div>
          <div class="iap-perk-row">${uiIcon('check', 'xs')}<span>보석 <strong>${tot.gems.toLocaleString('ko-KR')}</strong> · 뽑기권 <strong>${tot.tickets}장</strong> · 다이아 상자 <strong>${tot.diamondChests}개</strong></span></div>
        `;
      } else {
        el.iapGoldPerks.innerHTML = '';
      }
    }
    if (el.iapPackPrice) el.iapPackPrice.textContent = `₩${pack.krwPrice.toLocaleString('ko-KR')}`;
    const strictStore = isStrictStoreEnvironment();
    if (el.iapPayNote) {
      el.iapPayNote.innerHTML = strictStore
        ? `Google Play / App Store 공식 인앱 결제 (서버 영수증 검증 보호) · 상품ID: ${pack.productId}`
        : (
          isGoldPass
            ? '스토어 결제 연동 규격 (₩9,900) · 웹 미리보기에서는 테스트 결제로 골드 패스가 활성화됩니다.'
            : `스토어 결제 연동 규격 (100${uiIcon('gem', 'xs')} = ₩1,000) · 웹 미리보기에서는 테스트 결제로 보석이 지급됩니다.`
        );
    }
    if (el.btnIapConfirm) {
      el.btnIapConfirm.disabled = false;
      el.btnIapConfirm.textContent = isGoldPass
        ? `₩${pack.krwPrice.toLocaleString('ko-KR')} 골드 패스 활성화`
        : `₩${pack.krwPrice.toLocaleString('ko-KR')} 결제하기`;
    }
    openOverlayChewy(el.iapOverlay);
  }

  async function confirmIapPurchase() {
    if (!pendingGemPack || iapInFlight) return;
    const pack = pendingGemPack;
    const strictStore = isStrictStoreEnvironment();
    const hasNativeBridge = Boolean(window.KWeatherIAP && typeof window.KWeatherIAP.purchase === 'function');

    // In Google Play / App Store production builds, NEVER allow unverified free test fallback!
    if (strictStore) {
      if (!hasNativeBridge) {
        showToast('스토어 결제 모듈이 준비되지 않았습니다. 최신 버전으로 업데이트해 주세요.');
        return;
      }
      if (!save.auth || !ONLINE || !ONLINE.isRankedProvider(save.auth.provider)) {
        showToast('결제 내역 보호를 위해 Google 계정 로그인 후 구매해 주세요.');
        if (el.iapOverlay) el.iapOverlay.classList.add('hidden');
        openLoginOverlay();
        return;
      }
    }

    iapInFlight = true;
    const prevBtnText = el.btnIapConfirm ? el.btnIapConfirm.textContent : '';
    if (el.btnIapConfirm) {
      el.btnIapConfirm.disabled = true;
      el.btnIapConfirm.textContent = strictStore ? '영수증 확인 중...' : '처리 중...';
    }

    try {
      let verifiedRes = null;
      if (hasNativeBridge) {
        let storeRes = null;
        try {
          storeRes = await window.KWeatherIAP.purchase(pack.productId);
        } catch {
          showToast('결제가 취소되었거나 실패했습니다.');
          return;
        }
        if (!storeRes || storeRes.cancelled) return;

        const purchaseToken = String(storeRes.purchaseToken || storeRes.token || '').trim();
        if (strictStore) {
          if (!purchaseToken || !ONLINE || typeof ONLINE.verifyPlayPurchase !== 'function') {
            showToast('결제 영수증 정보가 누락되었습니다. 다시 시도해 주세요.');
            return;
          }
          verifiedRes = await ONLINE.verifyPlayPurchase(pack.productId, purchaseToken);
          if (!verifiedRes || !verifiedRes.ok) {
            const errCode = (verifiedRes && verifiedRes.error) || 'verification_failed';
            if (errCode === 'purchase_already_redeemed') {
              showToast('이미 지급 완료된 결제 영수증입니다.');
            } else {
              showToast('영수증 서버 검증에 실패했습니다. 잠시 후 다시 시도해 주세요.');
            }
            return;
          }
        } else if (purchaseToken && ONLINE && typeof ONLINE.verifyPlayPurchase === 'function' && save.auth && ONLINE.isRankedProvider(save.auth.provider)) {
          const tryVer = await ONLINE.verifyPlayPurchase(pack.productId, purchaseToken);
          if (tryVer && tryVer.ok) verifiedRes = tryVer;
        }
        // Finish / acknowledge the native transaction ONLY after server verification succeeds
        if (typeof storeRes.finish === 'function' && (!strictStore || (verifiedRes && verifiedRes.ok))) {
          try { await storeRes.finish(); } catch {}
        }
      }

      SFX.chestJackpot();
      if (pack.isGoldPass) {
        const sp = ensureSeasonPass();
        sp.goldUnlocked = true;
        if (verifiedRes && typeof verifiedRes.seasonPassXp === 'number' && verifiedRes.seasonPassXp > (sp.xp || 0)) {
          sp.xp = verifiedRes.seasonPassXp;
        } else {
          addSeasonPassXp(300);
        }
      } else if (verifiedRes && typeof verifiedRes.gemsTotal === 'number') {
        save.gems = Math.max(save.gems || 0, verifiedRes.gemsTotal);
      } else {
        save.gems = (save.gems || 0) + pack.gems;
      }
      persistSave(true);
      pendingGemPack = null;
      if (el.iapOverlay) el.iapOverlay.classList.add('hidden');
      refreshAllMenus();
      if (pack.isGoldPass) {
        showToast('시즌 1 골드 패스 활성화 완료 (+300 XP · 골드 전용 미션 · 무지개 닉네임 해금)');
      } else {
        showToast(`${pack.name} (₩${pack.krwPrice.toLocaleString('ko-KR')}) 결제 완료 (+${pack.gems.toLocaleString('ko-KR')} 보석 지급)`);
      }
    } finally {
      iapInFlight = false;
      if (el.btnIapConfirm) {
        el.btnIapConfirm.disabled = false;
        if (prevBtnText) el.btnIapConfirm.textContent = prevBtnText;
      }
    }
  }

  // ===================== WEEKLY TOP 1/2/3 CHAMPION AUTOMATIC PAYOUT =====================
  let pendingChampionReward = null;

  async function checkAndAwardWeeklyChampion() {
    if (!ONLINE || !save.auth || !save.auth.loggedIn) return;
    const reward = await ONLINE.checkWeeklyChampionPayout(save);
    if (!reward || !reward.won) return;
    pendingChampionReward = reward;
    const rankNum = reward.rank || 1;
    const nick = (save.auth && save.auth.nickname) || '날씨러너';
    const prof = ensureSaveProfile();
    if (el.weeklyChampTitle) el.weeklyChampTitle.textContent = `주간 랭킹 ${rankNum}위 달성!`;
    if (el.weeklyChampWeek) el.weeklyChampWeek.textContent = `${reward.weekLabel} 주간 최종 ${rankNum}위!`;
    if (el.weeklyChampScore) el.weeklyChampScore.textContent = `달성 점수 ${reward.score.toLocaleString('ko-KR')}점`;
    if (el.weeklyChampGems) el.weeklyChampGems.innerHTML = `+${reward.gems.toLocaleString('ko-KR')} ${uiIcon('gem', 'sm')} 보석 지급!`;
    if (el.weeklyChampFramePreview) {
      if (reward.frameId) {
        el.weeklyChampFramePreview.innerHTML = `${renderNameplateHtml(nick, reward.frameId, prof.nameColor, 'md')}<span class="champ-frame-note">${reward.frameName} 해금! (30일)</span>`;
        el.weeklyChampFramePreview.classList.remove('hidden');
      } else {
        el.weeklyChampFramePreview.classList.add('hidden');
      }
    }
    if (el.weeklyChampOverlay) el.weeklyChampOverlay.classList.remove('hidden');
    SFX.chestJackpot();
  }

  function claimWeeklyChampionReward() {
    if (!pendingChampionReward) {
      if (el.weeklyChampOverlay) el.weeklyChampOverlay.classList.add('hidden');
      return;
    }
    const rw = pendingChampionReward;
    pendingChampionReward = null;
    save.gems = (save.gems || 0) + rw.gems;
    const prof = ensureSaveProfile();
    if (rw.frameId) {
      if (!prof.unlockedFrames.includes(rw.frameId)) {
        prof.unlockedFrames.push(rw.frameId);
      }
      prof.frameExpires[rw.frameId] = Date.now() + RANK_FRAME_DURATION_MS;
      if (!prof.nameFrame || prof.nameFrame === 'none') {
        prof.nameFrame = rw.frameId;
      }
    }
    save.weeklyRank = save.weeklyRank || { weekKey: getWeekKey(), bestScore: 0, bestDist: 0, bestYear: 1, history: {}, claimedWeeks: [] };
    if (!Array.isArray(save.weeklyRank.claimedWeeks)) save.weeklyRank.claimedWeeks = [];
    if (!save.weeklyRank.claimedWeeks.includes(rw.weekKey)) {
      save.weeklyRank.claimedWeeks.push(rw.weekKey);
    }
    syncProfileOnlineIfLinked();
    if (el.weeklyChampOverlay) el.weeklyChampOverlay.classList.add('hidden');
    SFX.chestJackpot();
    refreshAllMenus();
    const frameMsg = rw.frameName ? ` + ${rw.frameName}` : '';
    showToast(`${rw.weekLabel} 주간 ${rw.rank || 1}위 보상 보석 ${rw.gems.toLocaleString('ko-KR')}${frameMsg} 수령 완료!`);
  }

  function buildMyBoardProfileMeta(myChar, mySkin) {
    const prof = ensureSaveProfile();
    const validFrame = (prof.nameFrame && prof.unlockedFrames.includes(prof.nameFrame)) ? prof.nameFrame : 'none';
    return {
      profileCharId: prof.avatarCharId || myChar.id,
      profileSkinId: prof.avatarCharId ? (prof.avatarSkinId || null) : (mySkin ? mySkin.id : null),
      nameColor: prof.nameColor || '#ffffff',
      nameFrame: validFrame
    };
  }

  async function syncMyWeeklyScore(runMeta = null) {
    if (!ONLINE || !save.auth || !save.auth.uid) return;
    const info = ensureWeeklyRankCurrentWeek();
    const myChar = getCharDef(save.selectedChar);
    const mySkin = getEquippedSkin(myChar.id);
    const weeklyBest = Math.max(save.weeklyRank.bestScore || 0, 0);
    const payload = {
      weekKey: info.weekKey,
      uid: save.auth.uid,
      nickname: save.auth.nickname || '날씨러너',
      provider: save.auth.provider || 'guest',
      charId: myChar.id,
      skinId: mySkin ? mySkin.id : null,
      ...buildMyBoardProfileMeta(myChar, mySkin),
      score: weeklyBest,
      dist: save.weeklyRank.bestDist || save.bestDistanceM || 0,
      year: save.weeklyRank.bestYear || save.bestYear || 1
    };
    if (runMeta && runMeta.sessionId && ONLINE.submitVerifiedRunScore && ONLINE.isRankedProvider(save.auth.provider)) {
      const ver = await ONLINE.submitVerifiedRunScore(runMeta.sessionId, {
        ...payload,
        score: runMeta.score || payload.score,
        dist: runMeta.dist || payload.dist,
        year: runMeta.year || payload.year
      });
      if (ver && ver.ok && ver.accepted) return;
      if (ver && ver.rejected) {
        showToast('비정상 플레이 기록이 감지되어 랭킹 등록이 보류되었습니다.');
        return;
      }
      if (isStrictStoreEnvironment() && !(ver && ver.unavailable)) return;
    }
    await ONLINE.submitWeeklyScore(payload);
  }

  async function syncMyDailyWeatherScore(runMeta = null) {
    if (!ONLINE || !ONLINE.submitDailyWeatherScore || !save.auth || !save.auth.uid) return;
    const dayInfo = ensureDailyWeatherRankToday();
    const myChar = getCharDef(save.selectedChar);
    const mySkin = getEquippedSkin(myChar.id);
    const dr = save.dailyWeatherRank || {};
    const dailyBest = Math.max(dr.bestScore || 0, 0);
    if (dailyBest <= 0) return;
    const payload = {
      dateKey: dayInfo.dateKey,
      uid: save.auth.uid,
      nickname: save.auth.nickname || '날씨러너',
      provider: save.auth.provider || 'guest',
      charId: myChar.id,
      skinId: mySkin ? mySkin.id : null,
      ...buildMyBoardProfileMeta(myChar, mySkin),
      cityName: dr.cityName || (liveWeatherSnapshot && liveWeatherSnapshot.cityName) || '서울',
      weatherTag: dr.weatherTag || '',
      score: dailyBest,
      dist: dr.bestDist || 0,
      year: dr.bestYear || 1
    };
    if (runMeta && runMeta.sessionId && ONLINE.submitVerifiedRunScore && ONLINE.isRankedProvider(save.auth.provider)) {
      const ver = await ONLINE.submitVerifiedRunScore(runMeta.sessionId, {
        ...payload,
        score: runMeta.score || payload.score,
        dist: runMeta.dist || payload.dist,
        year: runMeta.year || payload.year
      });
      if (ver && ver.ok && ver.accepted) return;
      if (ver && ver.rejected) {
        showToast('비정상 플레이 기록이 감지되어 랭킹 등록이 보류되었습니다.');
        return;
      }
      if (isStrictStoreEnvironment() && !(ver && ver.unavailable)) return;
    }
    await ONLINE.submitDailyWeatherScore(payload);
  }

  // ===================== LIVE KMA WEATHER STATE, MODE SELECT MODAL & WEATHER MODAL =====================
  let selectedGameMode = 'normal'; // 'normal' | 'today_weather' | 'competitive'
  let rankModeTab = 'competitive'; // 'competitive' | 'normal' | 'today_weather'
  let liveWeatherSnapshot = LIVE_WEATHER ? (LIVE_WEATHER.getCachedWeather() || LIVE_WEATHER.buildFallbackSnapshot(LIVE_WEATHER.getSelectedCityId())) : null;
  let liveWeatherMods = LIVE_WEATHER ? LIVE_WEATHER.computeWeatherModifiers(liveWeatherSnapshot) : null;
  let liveWeatherLoading = false;

  function getActiveLiveWeatherMods() {
    if (!LIVE_WEATHER) return null;
    if (!liveWeatherMods) {
      liveWeatherSnapshot = LIVE_WEATHER.getCachedWeather() || LIVE_WEATHER.buildFallbackSnapshot(LIVE_WEATHER.getSelectedCityId());
      liveWeatherMods = LIVE_WEATHER.computeWeatherModifiers(liveWeatherSnapshot);
    }
    return liveWeatherMods;
  }

  function updateHomeWeatherMiniSummary() {
    const mods = getActiveLiveWeatherMods();
    if (!mods) return;
    const snap = mods.snapshot;
    if (el.homeWeatherBtnIco) el.homeWeatherBtnIco.innerHTML = getWeatherHeroSvg(mods);
    if (el.homeWeatherBtnTemp) el.homeWeatherBtnTemp.textContent = `${Math.round(snap.tempC)}°C`;
    if (el.modeSelectOverlay && !el.modeSelectOverlay.classList.contains('hidden')) {
      renderModeSelectModal();
    }
    if (currentTab === 'home') {
      renderHomeModeUI();
    }
  }

  function renderModeSelectModal() {
    ensureWeeklyRankCurrentWeek();
    ensureDailyWeatherRankToday();

    const wkBest = (save.weeklyRank && save.weeklyRank.bestScore) || 0;
    const dayBest = (save.dailyWeatherRank && save.dailyWeatherRank.bestScore) || 0;
    const myTrophies = Math.max(0, Math.floor(save.trophies || 0));
    const myTier = DATA.getCompTier(myTrophies);
    if (el.modeNormalBestRow) {
      el.modeNormalBestRow.textContent = `최고 ${(save.bestScore || wkBest || 0).toLocaleString('ko-KR')}점`;
    }
    if (el.modeCompTierImg) {
      el.modeCompTierImg.src = getTierImgUrl(myTier);
      el.modeCompTierImg.alt = myTier.name;
    }
    if (el.modeCompTierName) {
      el.modeCompTierName.textContent = myTier.name;
      el.modeCompTierName.style.color = myTier.color;
    }
    if (el.modeCompTrophyRow) {
      el.modeCompTrophyRow.innerHTML = `${uiIcon('trophy', 'sm', 'comp-trophy-ico')} ${myTrophies.toLocaleString('ko-KR')} 트로피`;
    }
    if (el.modeTodayBestRow) {
      el.modeTodayBestRow.textContent = `오늘 최고 ${dayBest.toLocaleString('ko-KR')}점`;
    }

    const mods = getActiveLiveWeatherMods();
    if (el.modeCardWeatherLine && mods && mods.snapshot) {
      el.modeCardWeatherLine.textContent = `${mods.snapshot.cityName} ${Math.round(mods.snapshot.tempC)}°C · ${mods.desc.label}`;
    }

    const modeMap = [
      { key: 'normal', btn: el.btnSelectModeNormal, cta: el.modeNormalCta },
      { key: 'competitive', btn: el.btnSelectModeComp, cta: el.modeCompCta },
      { key: 'today_weather', btn: el.btnSelectModeToday, cta: el.modeTodayCta }
    ];
    modeMap.forEach(({ key, btn, cta }) => {
      const isCur = selectedGameMode === key;
      const card = btn ? btn.closest('.bs-event-card') : null;
      if (card) card.classList.toggle('is-active-mode', isCur);
      if (cta) cta.textContent = isCur ? '선택됨' : '선택하기';
    });
  }

  // ===================== UNIFIED HOME MODE MORPHING (NORMAL / COMPETITIVE / TODAY'S WEATHER) =====================
  const homeSeasonBlend = {
    prevSeasonId: null,
    targetSeasonId: 'spring',
    startMs: 0,
    durationMs: 650
  };

  function getDesiredHomeSeasonId() {
    if (selectedGameMode === 'today_weather') {
      const tw = getActiveLiveWeatherMods();
      return (tw && tw.seasonId) ? tw.seasonId : 'spring';
    }
    return 'spring';
  }

  function triggerHomeSeasonCrossfade(nextSeasonId) {
    const safeNext = nextSeasonId || 'spring';
    if (homeSeasonBlend.targetSeasonId === safeNext) return;
    homeSeasonBlend.prevSeasonId = homeSeasonBlend.targetSeasonId;
    homeSeasonBlend.targetSeasonId = safeNext;
    homeSeasonBlend.startMs = performance.now();
    if (Renderer && Renderer.preloadSeason) Renderer.preloadSeason(safeNext);
  }

  function getLobbyBgmMode(tabOverride = null) {
    const tab = tabOverride || currentTab;
    return (tab === 'comp' || (tab === 'home' && selectedGameMode === 'competitive')) ? 'comp' : 'menu';
  }

  function selectHomeGameMode(mode, opts = {}) {
    const valid = (mode === 'competitive' || mode === 'today_weather') ? mode : 'normal';
    const changed = selectedGameMode !== valid;
    selectedGameMode = valid;
    triggerHomeSeasonCrossfade(getDesiredHomeSeasonId());

    if (el.homeLobbyPane) {
      el.homeLobbyPane.dataset.homeMode = valid;
      if (opts && opts.animate && changed) {
        el.homeLobbyPane.classList.remove('mode-switching');
        void el.homeLobbyPane.offsetWidth;
        el.homeLobbyPane.classList.add('mode-switching');
        setTimeout(() => {
          if (el.homeLobbyPane) el.homeLobbyPane.classList.remove('mode-switching');
        }, 720);
      }
    }
    if (el.homeCompPanel) el.homeCompPanel.setAttribute('aria-hidden', String(valid !== 'competitive'));
    if (el.homeWeatherPanel) el.homeWeatherPanel.setAttribute('aria-hidden', String(valid !== 'today_weather'));
    const appShell = document.getElementById('mobile-app');
    if (appShell) {
      appShell.classList.toggle('is-home-comp-mode', currentTab === 'home' && valid === 'competitive');
    }

    if (valid === 'today_weather') {
      refreshLiveWeatherUI(false);
    }
    renderHomeModeUI();
    updateCompLobbyMatchStateUI();
    renderCompModeAndDuoUI();
    renderCompDuoChatUI();
    if (valid === 'competitive') {
      requestAnimationFrame(() => syncHomeCompModeThumb(selectedCompMode, false));
    }
    if ((!run || !run.active) && (!el.introOverlay || el.introOverlay.classList.contains('hidden'))) {
      try {
        SFX.startBgm();
        SFX.setBgmMode(getLobbyBgmMode());
      } catch {}
    }
  }

  function openHomeCompetitiveMode(opts = {}) {
    selectHomeGameMode('competitive', opts);
    if (currentTab !== 'home') {
      switchTab('home');
    }
  }

  function renderHomeModeUI() {
    const mode = selectedGameMode || 'normal';
    if (el.homeLobbyPane && el.homeLobbyPane.dataset.homeMode !== mode) {
      el.homeLobbyPane.dataset.homeMode = mode;
    }
    const appShellMode = document.getElementById('mobile-app');
    if (appShellMode) {
      appShellMode.classList.toggle('is-home-comp-mode', currentTab === 'home' && mode === 'competitive');
    }
    if (el.homeCompPanel) el.homeCompPanel.setAttribute('aria-hidden', String(mode !== 'competitive'));
    if (el.homeWeatherPanel) el.homeWeatherPanel.setAttribute('aria-hidden', String(mode !== 'today_weather'));
    invalidateLobbyLayoutCache();
    renderMyHomePartyOverhead();

    const ch = DATA.CHARACTERS[previewCharIdx] || DATA.CHARACTERS[0];
    const unlocked = isCharUnlocked(ch.id);
    const myTrophies = Math.max(0, Math.floor(save.trophies || 0));
    const tier = DATA.getCompTier(myTrophies);
    const sInfo = DATA.getGameSeasonInfo ? DATA.getGameSeasonInfo() : null;
    const mods = getActiveLiveWeatherMods();
    const is2v2 = selectedCompMode === '2v2';

    // 1. Mode Switcher Button Directly Above Play
    if (el.btnHomeModeSelect) {
      el.btnHomeModeSelect.classList.toggle('mode-normal', mode === 'normal');
      el.btnHomeModeSelect.classList.toggle('mode-today', mode === 'today_weather');
      el.btnHomeModeSelect.classList.toggle('mode-comp', mode === 'competitive');
    }
    if (el.homeModeBtnTitle && el.homeModeBtnSub) {
      if (mode === 'competitive') {
        el.homeModeBtnTitle.textContent = '경쟁전';
        el.homeModeBtnSub.textContent = is2v2 ? '2대2 팀전' : '1대1 개인전';
      } else if (mode === 'today_weather') {
        el.homeModeBtnTitle.textContent = '오늘의 날씨';
        el.homeModeBtnSub.textContent = (mods && mods.snapshot)
          ? `${Math.round(mods.snapshot.tempC)}°C · ${mods.desc.label}`
          : 'LIVE 날씨';
      } else {
        el.homeModeBtnTitle.textContent = '일반 모드';
        el.homeModeBtnSub.textContent = '사계절';
      }
    }

    // 1-B. Rising Inline Color-Liquid Mode Drawer Items & Shell Mode Sync
    if (el.homeModeDrawer) {
      el.homeModeDrawer.classList.toggle('mode-normal', mode === 'normal');
      el.homeModeDrawer.classList.toggle('mode-today', mode === 'today_weather');
      el.homeModeDrawer.classList.toggle('mode-comp', mode === 'competitive');
    }
    if (el.btnDrawerModeNormal) el.btnDrawerModeNormal.classList.toggle('is-selected', mode === 'normal');
    if (el.btnDrawerModeToday) el.btnDrawerModeToday.classList.toggle('is-selected', mode === 'today_weather');
    if (el.btnDrawerModeComp) el.btnDrawerModeComp.classList.toggle('is-selected', mode === 'competitive');
    if (el.drawerModeCompSub) {
      el.drawerModeCompSub.textContent = `${tier.name} · ${myTrophies.toLocaleString('ko-KR')} 트로피`;
    }
    if (el.drawerModeTodaySub) {
      el.drawerModeTodaySub.textContent = (mods && mods.snapshot)
        ? `${Math.round(mods.snapshot.tempC)}°C · ${mods.desc.label}`
        : 'LIVE 기상청 · 실시간';
    }
    if (el.drawerModeNormalSub) {
      const bestN = Math.max(0, Math.floor(save.bestScore || 0));
      el.drawerModeNormalSub.textContent = bestN > 0 ? `사계절 · 최고 ${bestN.toLocaleString('ko-KR')}점` : '사계절 순환 생존';
    }
    if (el.drawerModeCompBadge) {
      el.drawerModeCompBadge.textContent = mode === 'competitive' ? '선택됨' : 'MAIN';
      el.drawerModeCompBadge.classList.toggle('main', mode !== 'competitive');
    }
    if (el.drawerModeTodayBadge) {
      el.drawerModeTodayBadge.textContent = mode === 'today_weather' ? '선택됨' : 'LIVE';
    }
    if (el.drawerModeNormalBadge) {
      el.drawerModeNormalBadge.textContent = mode === 'normal' ? '선택됨' : '기본';
    }

    // 2. Play Button Theme & Subtitle
    if (el.btnPlayStart) {
      el.btnPlayStart.classList.toggle('mode-normal', mode === 'normal');
      el.btnPlayStart.classList.toggle('mode-today', mode === 'today_weather');
      el.btnPlayStart.classList.toggle('mode-comp', mode === 'competitive');
      if (mode !== 'competitive') {
        el.btnPlayStart.classList.remove('is-locked', 'is-result-ready', 'is-queueing');
      }
    }
    if (unlocked && mode !== 'competitive') {
      if (el.btnPlayLabel) el.btnPlayLabel.textContent = '플레이';
      if (el.btnPlaySub) {
        el.btnPlaySub.textContent = mode === 'today_weather'
          ? `오늘의 날씨 · ${ch.name}`
          : ch.name;
      }
    }

    // 3. Home Right-Side Competitive Tier Panel
    if (el.homeCompSeasonTimer && sInfo) {
      el.homeCompSeasonTimer.textContent = sInfo.countdownText || `SEASON ${sInfo.seasonNo}`;
    }
    if (el.homeCompEmblemWrap) el.homeCompEmblemWrap.style.setProperty('--tier-color', tier.color);
    if (el.homeCompTierImg) {
      el.homeCompTierImg.src = getTierImgUrl(tier);
      el.homeCompTierImg.alt = tier.name;
    }
    if (el.homeCompTierName) {
      el.homeCompTierName.textContent = tier.name;
      el.homeCompTierName.style.color = tier.color;
    }
    if (el.homeCompTrophyBig) el.homeCompTrophyBig.textContent = myTrophies.toLocaleString('ko-KR');
    if (el.homeCompRecord) {
      el.homeCompRecord.textContent = `${save.compWins || 0}승 / ${save.compMatches || 0}전 · 최고 ${(save.compBestScore || 0).toLocaleString('ko-KR')}점`;
    }
    const pctNum = Math.max(0, Math.min(100, Math.round(tier.progressPct || 0)));
    if (el.homeCompCurIco) {
      el.homeCompCurIco.src = getTierImgUrl(tier);
      el.homeCompCurIco.alt = tier.name;
    }
    if (el.homeCompCurLbl) el.homeCompCurLbl.textContent = tier.name;
    if (el.homeCompPct) {
      el.homeCompPct.textContent = tier.next ? `${pctNum}%` : 'MAX';
      el.homeCompPct.style.color = tier.color;
    }
    if (el.homeCompNextLbl) el.homeCompNextLbl.textContent = tier.next ? tier.next.name : '챔피언 1';
    if (el.homeCompNextIco) {
      const nextT = tier.next || tier;
      el.homeCompNextIco.src = getTierImgUrl(nextT);
      el.homeCompNextIco.alt = nextT.name;
    }
    if (el.homeCompProgFill) {
      el.homeCompProgFill.style.width = `${tier.next ? pctNum : 100}%`;
      el.homeCompProgFill.style.background = `linear-gradient(90deg, ${tier.color}, #ffe866)`;
    }
    if (el.homeCompProgVal) {
      el.homeCompProgVal.textContent = tier.next
        ? `${(tier.inDivTrophies || 0).toLocaleString('ko-KR')} / ${tier.divSpan || 300}`
        : `${myTrophies.toLocaleString('ko-KR')} MAX`;
    }
    if (el.homeCompRemainTxt) {
      el.homeCompRemainTxt.textContent = tier.next
        ? `${tier.next.name} 승급까지 ${Math.max(0, (tier.divSpan || 300) - (tier.inDivTrophies || 0)).toLocaleString('ko-KR')} 트로피 남음`
        : '최고 티어 챔피언 1 달성!';
    }

    // 4. Home Right-Side Today's Weather Panel
    if (mods && mods.snapshot) {
      const snap = mods.snapshot;
      if (el.homeWmTemp) el.homeWmTemp.textContent = `${Math.round(snap.tempC)}°C`;
      if (el.homeWmCity) el.homeWmCity.textContent = `${snap.cityName} 실시간 날씨`;
      if (el.homeWmCond) {
        const sObj = (DATA.SEASONS || []).find((x) => x.id === mods.seasonId);
        el.homeWmCond.textContent = `${mods.desc.label} · ${sObj ? sObj.name : '봄'} 배경`;
      }
      if (el.homeWmBuffs) {
        const sMult = Number(mods.scoreMult || 1).toFixed(2);
        const gMult = Number(mods.goldMult || 1).toFixed(2);
        el.homeWmBuffs.innerHTML = `<span class="hwp-buff-chip">점수 ×${sMult}</span><span class="hwp-buff-chip gold">골드 ×${gMult}</span>`;
      }
    }
    if (el.homeWmBest) {
      const todayKey = getKstDateKey();
      const dayBest = (save.todayWeatherBest && save.todayWeatherBest.date === todayKey) ? (save.todayWeatherBest.score || 0) : 0;
      el.homeWmBest.textContent = `오늘 최고 기록 · ${dayBest.toLocaleString('ko-KR')}점`;
    }
  }

  // ===================== APPLE CHEWY SPRING OVERLAY OPEN / CLOSE ENGINE =====================
  function cancelOverlayChewyClose(overlayEl) {
    if (!overlayEl) return;
    if (overlayEl._appleCloseTimer) {
      clearTimeout(overlayEl._appleCloseTimer);
      overlayEl._appleCloseTimer = null;
    }
    overlayEl.classList.remove('is-apple-closing');
  }

  function openOverlayChewy(overlayEl) {
    if (!overlayEl) return;
    cancelOverlayChewyClose(overlayEl);
    overlayEl.classList.remove('hidden');
  }

  function closeOverlayChewy(overlayEl, afterDone = null) {
    if (!overlayEl || overlayEl.classList.contains('hidden')) {
      if (typeof afterDone === 'function') afterDone();
      return;
    }
    if (cachedReducedMotion) {
      cancelOverlayChewyClose(overlayEl);
      overlayEl.classList.add('hidden');
      if (typeof afterDone === 'function') afterDone();
      return;
    }
    if (overlayEl._appleCloseTimer) return;
    overlayEl.classList.add('is-apple-closing');
    overlayEl._appleCloseTimer = setTimeout(() => {
      overlayEl._appleCloseTimer = null;
      overlayEl.classList.remove('is-apple-closing');
      overlayEl.classList.add('hidden');
      if (typeof afterDone === 'function') afterDone();
    }, 200);
  }

  function forceHideOverlayInstant(overlayEl) {
    if (!overlayEl) return;
    cancelOverlayChewyClose(overlayEl);
    overlayEl.classList.add('hidden');
  }

  let homeModeDrawerOpen = false;

  // Apple Liquid-Glass Style 120fps Upward-Stretching Color-Liquid Mode Drawer Controller
  const homeModeLiquidDrawer = {
    open: false,
    visible: false,
    active: false,
    stretch: 0,
    vel: 0,
    btnH: 34,
    fullH: 184,
    targetRad: 22,
    rafId: 0,
    lastTs: 0
  };

  function getHomeModeDrawerItemsBottomUp() {
    return [el.btnDrawerModeNormal, el.btnDrawerModeToday, el.btnDrawerModeComp].filter(Boolean);
  }

  function clearHomeModeLiquidInlineStyles() {
    const drawer = el.homeModeDrawer;
    if (drawer) {
      drawer.style.height = '';
      drawer.style.borderRadius = '';
      drawer.style.transform = '';
      drawer.style.opacity = '';
    }
    if (el.btnHomeModeSelect) {
      el.btnHomeModeSelect.style.opacity = '';
      el.btnHomeModeSelect.style.pointerEvents = '';
    }
    getHomeModeDrawerItemsBottomUp().forEach((item) => {
      item.style.opacity = '';
      item.style.transform = '';
    });
  }

  function paintHomeModeLiquidDrawer() {
    const drawer = el.homeModeDrawer;
    if (!drawer) return;
    const ss = (x) => {
      const c = Math.max(0, Math.min(1, x));
      return c * c * (3 - 2 * c);
    };
    const s = homeModeLiquidDrawer.stretch;
    const v = homeModeLiquidDrawer.vel;
    const btnH = homeModeLiquidDrawer.btnH || 34;
    const fullH = Math.max(btnH + 80, homeModeLiquidDrawer.fullH || 184);
    const curH = Math.max(btnH, btnH + (fullH - btnH) * Math.max(0, s));

    // Smooth concentric corner radius morph from trigger pill (btnH/2) -> full liquid capsule
    const startRad = Math.min(btnH * 0.5, homeModeLiquidDrawer.targetRad);
    const curRad = startRad + (homeModeLiquidDrawer.targetRad - startRad) * ss(s);

    // Viscous liquid upward pull: waist gently narrows while stretching up, plumps gently when retracting
    const sx = 1 + Math.max(-0.042, Math.min(0.028, -v * 0.010));
    const sy = 1 + Math.max(-0.022, Math.min(0.042, v * 0.011));
    const drawerOp = ss(s / 0.14);

    drawer.style.height = `${curH.toFixed(2)}px`;
    drawer.style.borderRadius = `${curRad.toFixed(2)}px`;
    drawer.style.transform = `scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    drawer.style.opacity = drawerOp.toFixed(3);

    if (el.btnHomeModeSelect) {
      el.btnHomeModeSelect.style.opacity = (1 - ss(s / 0.22)).toFixed(3);
      el.btnHomeModeSelect.style.pointerEvents = s > 0.15 ? 'none' : '';
    }

    const items = getHomeModeDrawerItemsBottomUp();
    const thresholds = [
      [0.10, 0.44], // Bottom: 일반 모드
      [0.26, 0.46], // Middle: 오늘의 날씨
      [0.42, 0.48]  // Top: 경쟁전
    ];
    items.forEach((item, idx) => {
      const [start, span] = thresholds[idx] || [0.20, 0.48];
      const u = ss((s - start) / span);
      const ty = (1 - u) * 14;
      const sc = 0.92 + 0.08 * u;
      item.style.opacity = u.toFixed(3);
      item.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${sc.toFixed(4)})`;
    });
  }

  function stepHomeModeLiquidDrawer(ts) {
    homeModeLiquidDrawer.rafId = 0;
    const drawer = el.homeModeDrawer;
    if (!drawer) {
      homeModeLiquidDrawer.active = false;
      return;
    }
    const now = ts || performance.now();
    const dt = homeModeLiquidDrawer.lastTs ? Math.min(0.032, Math.max(0.001, (now - homeModeLiquidDrawer.lastTs) / 1000)) : 1 / 120;
    homeModeLiquidDrawer.lastTs = now;

    const subSteps = dt > 0.012 ? 2 : 1;
    const h = dt / subSteps;
    const target = homeModeLiquidDrawer.open ? 1 : 0;
    const k = homeModeLiquidDrawer.open ? 190 : 270;
    const c = homeModeLiquidDrawer.open ? 19.4 : 27.5;

    for (let i = 0; i < subSteps; i++) {
      homeModeLiquidDrawer.vel += (k * (target - homeModeLiquidDrawer.stretch) - c * homeModeLiquidDrawer.vel) * h;
      homeModeLiquidDrawer.stretch += homeModeLiquidDrawer.vel * h;
    }

    paintHomeModeLiquidDrawer();

    if (homeModeLiquidDrawer.open) {
      const settled = Math.abs(1 - homeModeLiquidDrawer.stretch) < 0.0025 && Math.abs(homeModeLiquidDrawer.vel) < 0.02;
      if (settled) {
        homeModeLiquidDrawer.stretch = 1;
        homeModeLiquidDrawer.vel = 0;
        homeModeLiquidDrawer.active = false;
        drawer.classList.add('is-settled');
        drawer.classList.remove('is-liquid-closing');
        drawer.style.height = '';
        drawer.style.borderRadius = '';
        drawer.style.transform = '';
        drawer.style.opacity = '';
        if (el.btnHomeModeSelect) {
          el.btnHomeModeSelect.style.opacity = '0';
          el.btnHomeModeSelect.style.pointerEvents = 'none';
        }
        getHomeModeDrawerItemsBottomUp().forEach((item) => {
          item.style.opacity = '';
          item.style.transform = '';
        });
        return;
      }
    } else {
      const closed = homeModeLiquidDrawer.stretch < 0.012 && Math.abs(homeModeLiquidDrawer.vel) < 0.08;
      if (closed) {
        homeModeLiquidDrawer.stretch = 0;
        homeModeLiquidDrawer.vel = 0;
        homeModeLiquidDrawer.active = false;
        homeModeLiquidDrawer.visible = false;
        drawer.classList.remove('is-settled', 'is-liquid-closing');
        drawer.classList.add('hidden');
        clearHomeModeLiquidInlineStyles();
        return;
      }
    }

    homeModeLiquidDrawer.rafId = requestAnimationFrame(stepHomeModeLiquidDrawer);
  }

  function openHomeModeDrawer() {
    if (!el.homeLobbyPane || !el.homeModeDrawer) return;
    homeModeDrawerOpen = true;
    renderHomeModeUI();
    el.homeLobbyPane.classList.add('is-mode-drawer-open');
    if (el.btnHomeModeSelect) el.btnHomeModeSelect.setAttribute('aria-expanded', 'true');
    el.homeModeDrawer.setAttribute('aria-hidden', 'false');
    refreshLiveWeatherUI(false);

    const drawer = el.homeModeDrawer;
    if (cachedReducedMotion) {
      if (homeModeLiquidDrawer.rafId) {
        cancelAnimationFrame(homeModeLiquidDrawer.rafId);
        homeModeLiquidDrawer.rafId = 0;
      }
      homeModeLiquidDrawer.open = true;
      homeModeLiquidDrawer.visible = true;
      homeModeLiquidDrawer.active = false;
      homeModeLiquidDrawer.stretch = 1;
      homeModeLiquidDrawer.vel = 0;
      drawer.classList.remove('hidden', 'is-liquid-closing');
      drawer.classList.add('is-settled');
      clearHomeModeLiquidInlineStyles();
      if (el.btnHomeModeSelect) {
        el.btnHomeModeSelect.style.opacity = '0';
        el.btnHomeModeSelect.style.pointerEvents = 'none';
      }
      return;
    }

    if (homeModeLiquidDrawer.visible && !homeModeLiquidDrawer.open) {
      // Smoothly reverse upward if re-opened mid-retraction
      homeModeLiquidDrawer.open = true;
      homeModeLiquidDrawer.active = true;
      drawer.classList.remove('is-liquid-closing', 'is-settled');
      if (!homeModeLiquidDrawer.rafId) {
        homeModeLiquidDrawer.lastTs = 0;
        homeModeLiquidDrawer.rafId = requestAnimationFrame(stepHomeModeLiquidDrawer);
      }
      return;
    }

    // Measure trigger pill height and full expanded liquid capsule height synchronously before paint
    const btnRect = el.btnHomeModeSelect ? el.btnHomeModeSelect.getBoundingClientRect() : null;
    homeModeLiquidDrawer.btnH = Math.max(26, Math.ceil((btnRect && btnRect.height) || (el.btnHomeModeSelect && el.btnHomeModeSelect.offsetHeight) || 34));
    drawer.classList.remove('hidden', 'is-liquid-closing');
    drawer.classList.add('is-settled');
    clearHomeModeLiquidInlineStyles();
    const cs = getComputedStyle(drawer);
    homeModeLiquidDrawer.targetRad = parseFloat(cs.borderTopLeftRadius) || 22;
    const fullRect = drawer.getBoundingClientRect();
    homeModeLiquidDrawer.fullH = Math.max(homeModeLiquidDrawer.btnH + 90, Math.ceil(fullRect.height || drawer.offsetHeight || 184));

    drawer.classList.remove('is-settled');
    homeModeLiquidDrawer.open = true;
    homeModeLiquidDrawer.visible = true;
    homeModeLiquidDrawer.active = true;
    homeModeLiquidDrawer.stretch = 0;
    homeModeLiquidDrawer.vel = 0;
    homeModeLiquidDrawer.lastTs = 0;

    paintHomeModeLiquidDrawer();
    if (!homeModeLiquidDrawer.rafId) {
      homeModeLiquidDrawer.rafId = requestAnimationFrame(stepHomeModeLiquidDrawer);
    }
  }

  function closeHomeModeDrawer(instant = false) {
    const drawer = el.homeModeDrawer;
    if (!homeModeDrawerOpen && !homeModeLiquidDrawer.visible && (!el.homeLobbyPane || !el.homeLobbyPane.classList.contains('is-mode-drawer-open'))) return;
    homeModeDrawerOpen = false;
    if (el.homeLobbyPane) el.homeLobbyPane.classList.remove('is-mode-drawer-open');
    if (el.btnHomeModeSelect) el.btnHomeModeSelect.setAttribute('aria-expanded', 'false');
    if (drawer) drawer.setAttribute('aria-hidden', 'true');
    if (!drawer) return;

    if (cachedReducedMotion || instant) {
      if (homeModeLiquidDrawer.rafId) {
        cancelAnimationFrame(homeModeLiquidDrawer.rafId);
        homeModeLiquidDrawer.rafId = 0;
      }
      homeModeLiquidDrawer.open = false;
      homeModeLiquidDrawer.visible = false;
      homeModeLiquidDrawer.active = false;
      homeModeLiquidDrawer.stretch = 0;
      homeModeLiquidDrawer.vel = 0;
      drawer.classList.remove('is-settled', 'is-liquid-closing');
      drawer.classList.add('hidden');
      clearHomeModeLiquidInlineStyles();
      return;
    }

    if (!homeModeLiquidDrawer.active && !drawer.classList.contains('hidden')) {
      const btnRect = el.btnHomeModeSelect ? el.btnHomeModeSelect.getBoundingClientRect() : null;
      homeModeLiquidDrawer.btnH = Math.max(26, Math.ceil((btnRect && btnRect.height) || (el.btnHomeModeSelect && el.btnHomeModeSelect.offsetHeight) || 34));
      const cs = getComputedStyle(drawer);
      homeModeLiquidDrawer.targetRad = parseFloat(cs.borderTopLeftRadius) || 22;
      const fullRect = drawer.getBoundingClientRect();
      homeModeLiquidDrawer.fullH = Math.max(homeModeLiquidDrawer.btnH + 90, Math.ceil(fullRect.height || drawer.offsetHeight || 184));
      homeModeLiquidDrawer.stretch = 1;
      homeModeLiquidDrawer.vel = 0;
    }

    homeModeLiquidDrawer.open = false;
    homeModeLiquidDrawer.visible = true;
    homeModeLiquidDrawer.active = true;
    homeModeLiquidDrawer.lastTs = 0;
    drawer.classList.remove('is-settled');
    drawer.classList.add('is-liquid-closing');
    paintHomeModeLiquidDrawer();
    if (!homeModeLiquidDrawer.rafId) {
      homeModeLiquidDrawer.rafId = requestAnimationFrame(stepHomeModeLiquidDrawer);
    }
  }

  function toggleHomeModeDrawer() {
    SFX.click();
    if (homeModeDrawerOpen) closeHomeModeDrawer(false);
    else openHomeModeDrawer();
  }

  // ===================== COLOR LIQUID (컬러리퀴드) 120FPS PRESS PHYSICS ENGINE =====================
  const colorLiquidSprings = new Map();
  let colorLiquidRafId = 0;
  let colorLiquidLastTs = 0;
  let colorLiquidActiveBtn = null;
  let colorLiquidPointerId = null;

  function findColorLiquidTarget(node) {
    if (!node || typeof node.closest !== 'function') return null;
    const btn = node.closest('button');
    if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return null;
    if (btn.closest('#home-comp-mode-toggle')) return null;
    if (btn.classList.contains('img-ctrl-btn') || btn.classList.contains('ctrl-ed-node')) return null;
    if (btn.classList.contains('bs-podium-btn') || btn.classList.contains('comp-hero-podium-btn')) return null;
    if (btn.classList.contains('comp-partner-bubble') || btn.classList.contains('comp-me-bubble')) return null;
    if (btn.classList.contains('bs-event-hit') || btn.classList.contains('hcp-tier-hero')) return null;
    if ((btn.id === 'btn-ow-queue-open' || btn.id === 'btn-ow-queue-cancel') && el.compOwQueueBar && el.compOwQueueBar.classList.contains('is-droplet-animating')) {
      return null;
    }
    return btn;
  }

  function updateColorLiquidTouchOrigin(btn, e) {
    const rect = btn.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return rect;
    const px = Math.max(8, Math.min(92, ((e.clientX - rect.left) / rect.width) * 100));
    const py = Math.max(10, Math.min(90, ((e.clientY - rect.top) / rect.height) * 100));
    btn.style.setProperty('--cl-px', `${px.toFixed(1)}%`);
    btn.style.setProperty('--cl-py', `${py.toFixed(1)}%`);
    return rect;
  }

  function stepColorLiquidSprings(ts) {
    colorLiquidRafId = 0;
    if (colorLiquidSprings.size === 0) {
      colorLiquidLastTs = 0;
      return;
    }
    const now = ts || performance.now();
    const dt = colorLiquidLastTs ? Math.min(0.032, Math.max(0.001, (now - colorLiquidLastTs) / 1000)) : 1 / 120;
    colorLiquidLastTs = now;

    const subSteps = dt > 0.012 ? 2 : 1;
    const h = dt / subSteps;

    for (const [btn, st] of colorLiquidSprings.entries()) {
      if (!btn || !btn.isConnected || ((btn.id === 'btn-ow-queue-open' || btn.id === 'btn-ow-queue-cancel') && el.compOwQueueBar && el.compOwQueueBar.classList.contains('is-droplet-animating'))) {
        if (btn && btn.isConnected) {
          btn.style.scale = '';
          btn.style.translate = '';
          btn.style.removeProperty('--cl-glow');
        }
        colorLiquidSprings.delete(btn);
        continue;
      }
      const k = st.pressed ? 540 : 420;
      const c = st.pressed ? 29 : 18.0;
      const gk = st.pressed ? 18 : 10;

      for (let i = 0; i < subSteps; i++) {
        st.sxVel += (k * (st.tSx - st.sx) - c * st.sxVel) * h;
        st.sx += st.sxVel * h;
        st.syVel += (k * (st.tSy - st.sy) - c * st.syVel) * h;
        st.sy += st.syVel * h;
        st.tyVel += (k * (st.tTy - st.ty) - c * st.tyVel) * h;
        st.ty += st.tyVel * h;
        st.glow += (st.tGlow - st.glow) * Math.min(1, gk * h);
      }

      btn.style.scale = `${st.sx.toFixed(4)} ${st.sy.toFixed(4)}`;
      btn.style.translate = `0 ${st.ty.toFixed(2)}px`;
      btn.style.setProperty('--cl-glow', Math.max(0, st.glow).toFixed(3));

      if (
        !st.pressed
        && Math.abs(1 - st.sx) < 0.0015
        && Math.abs(st.sxVel) < 0.012
        && Math.abs(1 - st.sy) < 0.0015
        && Math.abs(st.syVel) < 0.012
        && Math.abs(st.ty) < 0.04
        && Math.abs(st.tyVel) < 0.25
        && st.glow < 0.01
      ) {
        btn.style.scale = '';
        btn.style.translate = '';
        btn.style.removeProperty('--cl-glow');
        colorLiquidSprings.delete(btn);
      }
    }

    if (colorLiquidSprings.size > 0) {
      colorLiquidRafId = requestAnimationFrame(stepColorLiquidSprings);
    } else {
      colorLiquidLastTs = 0;
    }
  }

  function releaseColorLiquidActiveButton(withBounce = true) {
    const btn = colorLiquidActiveBtn;
    colorLiquidActiveBtn = null;
    colorLiquidPointerId = null;
    if (!btn) return;
    btn.classList.remove('is-cl-pressed');
    if (cachedReducedMotion) return;
    const st = colorLiquidSprings.get(btn);
    if (!st) return;
    st.pressed = false;
    st.tSx = 1;
    st.tSy = 1;
    st.tTy = 0;
    st.tGlow = 0;
    if (withBounce) {
      // Ensure even ultra-fast mobile taps deliver a crisp, juicy liquid-droplet squish & rebound
      if (st.sy > 0.955) {
        st.sx = Math.max(st.sx, 1 + (st.tSx - 1) * 0.72);
        st.sy = Math.min(st.sy, 1 - (1 - st.tSy) * 0.72);
        st.ty = Math.max(st.ty, st.tTy * 0.72);
        st.glow = Math.max(st.glow, 0.42);
      }
      st.sxVel -= 0.95;
      st.syVel += 1.65;
      st.tyVel -= 18;
    }
    if (!colorLiquidRafId) {
      colorLiquidLastTs = 0;
      colorLiquidRafId = requestAnimationFrame(stepColorLiquidSprings);
    }
  }

  function initColorLiquidButtons() {
    document.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const btn = findColorLiquidTarget(e.target);
      if (!btn) return;
      if (colorLiquidActiveBtn && colorLiquidActiveBtn !== btn) {
        releaseColorLiquidActiveButton(false);
      }
      colorLiquidActiveBtn = btn;
      colorLiquidPointerId = e.pointerId;
      btn.classList.add('is-cl-pressed');
      const rect = updateColorLiquidTouchOrigin(btn, e);
      if (cachedReducedMotion) return;

      const isWide = rect && rect.width > 230;
      const isTiny = rect && rect.width < 46 && rect.height < 46;
      const tSx = isTiny ? 1.08 : (isWide ? 1.03 : 1.048);
      const tSy = isTiny ? 0.88 : (isWide ? 0.925 : 0.905);
      const tTy = isTiny ? 1.5 : 2.2;

      let st = colorLiquidSprings.get(btn);
      if (!st) {
        st = {
          pressed: true,
          sx: 1, sxVel: 0, tSx,
          sy: 1, syVel: 0, tSy,
          ty: 0, tyVel: 0, tTy,
          glow: 0, tGlow: 0.54
        };
        colorLiquidSprings.set(btn, st);
      } else {
        st.pressed = true;
        st.tSx = tSx;
        st.tSy = tSy;
        st.tTy = tTy;
        st.tGlow = 0.54;
      }
      if (!colorLiquidRafId) {
        colorLiquidLastTs = 0;
        colorLiquidRafId = requestAnimationFrame(stepColorLiquidSprings);
      }
    }, { passive: true });

    document.addEventListener('pointermove', (e) => {
      if (!colorLiquidActiveBtn || e.pointerId !== colorLiquidPointerId) return;
      updateColorLiquidTouchOrigin(colorLiquidActiveBtn, e);
    }, { passive: true });

    document.addEventListener('pointerup', (e) => {
      if (!colorLiquidActiveBtn || e.pointerId !== colorLiquidPointerId) return;
      releaseColorLiquidActiveButton(true);
    }, { passive: true });

    document.addEventListener('pointercancel', (e) => {
      if (!colorLiquidActiveBtn || e.pointerId !== colorLiquidPointerId) return;
      releaseColorLiquidActiveButton(false);
    }, { passive: true });

    window.addEventListener('blur', () => {
      if (colorLiquidActiveBtn) releaseColorLiquidActiveButton(false);
    });
  }

  function openModeSelectModal() {
    SFX.click();
    renderModeSelectModal();
    openOverlayChewy(el.modeSelectOverlay);
    refreshLiveWeatherUI(false);
  }

  function closeModeSelectModal() {
    closeOverlayChewy(el.modeSelectOverlay);
  }

  function openWeatherModal() {
    SFX.click();
    renderHomeWeatherTab();
    openOverlayChewy(el.weatherOverlay);
    refreshLiveWeatherUI(false);
  }

  function closeWeatherModal() {
    closeOverlayChewy(el.weatherOverlay);
  }

  // ===================== OVERWATCH-STYLE BATTLETAG & FRIENDS SYSTEM =====================
  const PENDING_FRIEND_INVITE_KEY = 'kws_pending_friend_invite_v1';
  const PUBLIC_GAME_BASE_URL = 'https://gunhe7.github.io/korean-weather-survival/';
  let currentFriendsTab = 'friends';
  let friendsDirCache = { byUid: {}, byKey: {}, list: [], syncedOnline: false, fetchedAt: 0 };
  let friendsSummaryCache = { friends: [], incoming: [], outgoing: [] };
  let friendsBusy = false;
  let pendingFriendInviteKey = '';
  let activeInviteCardKey = '';

  function ensureSaveFriends() {
    if (!save.friends || typeof save.friends !== 'object') {
      save.friends = { links: {}, rev: 0 };
    }
    if (!save.friends.links || typeof save.friends.links !== 'object') {
      save.friends.links = {};
    }
    save.friends.rev = Math.max(0, Math.floor(Number(save.friends.rev) || 0));
    return save.friends;
  }

  function getMyFriendUid() {
    if (save && save.auth && save.auth.uid) return String(save.auth.uid);
    if (activeAuth && activeAuth.uid) return String(activeAuth.uid);
    return 'guest_local';
  }

  function getMyFriendKey() {
    const uid = getMyFriendUid();
    if (ONLINE && ONLINE.generateFriendKey) return ONLINE.generateFriendKey(uid);
    return 'GUEST0';
  }

  function getMyBattleTag() {
    const nick = (save && save.auth && save.auth.nickname) || '날씨러너';
    const key = getMyFriendKey();
    if (ONLINE && ONLINE.formatBattleTag) return ONLINE.formatBattleTag(nick, key);
    return `${nick}#${key}`;
  }

  function isMyAccountLinkedForFriends() {
    return Boolean(
      ONLINE &&
      save &&
      save.auth &&
      save.auth.uid &&
      ONLINE.isRankedProvider(save.auth.provider)
    );
  }

  function getMyFriendShareUrl() {
    const key = getMyFriendKey();
    let base = PUBLIC_GAME_BASE_URL;
    try {
      const proto = window.location.protocol;
      const host = window.location.hostname;
      if ((proto === 'https:' || proto === 'http:') && host && host !== 'localhost' && host !== '127.0.0.1') {
        base = `${window.location.origin}${window.location.pathname}`;
      }
    } catch {}
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}addFriend=${encodeURIComponent(key)}`;
  }

  async function copyTextToClipboard(text) {
    const str = String(text || '');
    if (!str) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  async function copyMyBattleTag() {
    SFX.click();
    const tag = getMyBattleTag();
    const ok = await copyTextToClipboard(tag);
    showToast(ok ? `배틀태그 [${tag}] 복사 완료!` : `내 배틀태그: ${tag}`);
  }

  async function shareMyFriendInvite() {
    SFX.click();
    if (isMyAccountLinkedForFriends()) {
      try { await syncMyFriendProfile({ silent: true }); } catch {}
    }
    const tag = getMyBattleTag();
    const shareUrl = getMyFriendShareUrl();
    const shareText = `[한국 날씨 서바이벌] ${tag} 님이 친구로 초대했습니다! 링크를 눌러 바로 친구 추가하세요.`;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: '한국 날씨 서바이벌 친구 초대',
          text: shareText,
          url: shareUrl
        });
        showToast('친구 초대 링크를 공유했습니다!');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    const ok = await copyTextToClipboard(`${shareText}\n${shareUrl}`);
    if (ok) {
      showToast('친구 초대 링크가 복사되었습니다! 메신저에 붙여넣어 공유하세요.');
    } else {
      showToast(`초대 링크: ${shareUrl}`);
    }
  }

  function capturePendingFriendInviteFromUrl() {
    let rawParam = '';
    try {
      const qs = new URLSearchParams(window.location.search || '');
      rawParam = qs.get('addFriend') || qs.get('friend') || '';
      if (!rawParam && window.location.hash) {
        const m = window.location.hash.match(/addFriend=([^&#]+)/i);
        if (m && m[1]) rawParam = decodeURIComponent(m[1]);
      }
      if (rawParam) {
        qs.delete('addFriend');
        qs.delete('friend');
        const nextSearch = qs.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`;
        try { window.history.replaceState(null, '', nextUrl); } catch {}
      }
    } catch {}

    if (!rawParam) {
      try { rawParam = sessionStorage.getItem(PENDING_FRIEND_INVITE_KEY) || ''; } catch {}
    }
    if (!rawParam) return '';
    const parsed = (ONLINE && ONLINE.parseFriendSearchInput)
      ? ONLINE.parseFriendSearchInput(rawParam)
      : { key: String(rawParam).trim().toUpperCase().replace(/[^A-Z0-9]/g, '') };
    const cleanKey = (parsed && parsed.key) || String(rawParam).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanKey) {
      pendingFriendInviteKey = cleanKey;
      try { sessionStorage.setItem(PENDING_FRIEND_INVITE_KEY, cleanKey); } catch {}
    }
    return cleanKey;
  }

  function clearPendingFriendInvite() {
    pendingFriendInviteKey = '';
    activeInviteCardKey = '';
    try { sessionStorage.removeItem(PENDING_FRIEND_INVITE_KEY); } catch {}
  }

  function maybeConsumePendingFriendInvite() {
    if (!pendingFriendInviteKey) return;
    if (run && run.active) return;
    const key = pendingFriendInviteKey;
    activeInviteCardKey = key;
    if (isMyAccountLinkedForFriends()) {
      pendingFriendInviteKey = '';
      try { sessionStorage.removeItem(PENDING_FRIEND_INVITE_KEY); } catch {}
    }
    openFriendsModal({ inviteKey: key, silentClick: true });
  }

  async function syncMyFriendProfile(opts = {}) {
    if (!ONLINE || !ONLINE.publishFriendProfile) return { ok: false };
    const myAuth = save.auth || { provider: 'guest', uid: 'guest_local', nickname: '게스트' };
    const myChar = getCharDef(save.selectedChar);
    const mySkin = getEquippedSkin(myChar.id);
    const fr = ensureSaveFriends();
    const res = await ONLINE.publishFriendProfile({
      uid: myAuth.uid || 'guest_local',
      friendKey: getMyFriendKey(),
      nickname: myAuth.nickname || `러너 (${myChar.name})`,
      provider: myAuth.provider || 'guest',
      charId: myChar.id,
      skinId: mySkin ? mySkin.id : null,
      ...buildMyBoardProfileMeta(myChar, mySkin),
      bestScore: Math.max(0, Math.floor(save.bestScore || 0)),
      trophies: Math.max(0, Math.floor(save.trophies || 0)),
      wins: Math.max(0, Math.floor(save.compWins || 0)),
      links: fr.links,
      rev: fr.rev || 0,
      pullBeforeWrite: Boolean(opts.pullBeforeWrite)
    });
    if (res && res.node) {
      fr.rev = Math.max(fr.rev || 0, res.rev || 0);
      if (res.node.links && ONLINE.mergeFriendLinks) {
        fr.links = ONLINE.mergeFriendLinks(fr.links, res.node.links);
      }
      persistSave(false, { localOnly: true, keepTimestamp: true });
    }
    return res;
  }

  function recomputeFriendsSummary() {
    const fr = ensureSaveFriends();
    if (!ONLINE || !ONLINE.computeFriendLists) {
      friendsSummaryCache = { friends: [], incoming: [], outgoing: [] };
      return friendsSummaryCache;
    }
    const myUid = getMyFriendUid();
    const comp = ONLINE.computeFriendLists(myUid, fr.links, friendsDirCache);
    if (comp.mergedMyLinks && Object.keys(comp.mergedMyLinks).length > Object.keys(fr.links).length) {
      fr.links = comp.mergedMyLinks;
    }
    if (comp.remoteRev > (fr.rev || 0)) {
      fr.rev = comp.remoteRev;
    }
    friendsSummaryCache = {
      friends: comp.friends || [],
      incoming: comp.incoming || [],
      outgoing: comp.outgoing || []
    };
    return friendsSummaryCache;
  }

  function updateHomeFriendsButton() {
    recomputeFriendsSummary();
    const friendCnt = friendsSummaryCache.friends.length;
    const inCnt = friendsSummaryCache.incoming.length;
    if (el.homeFriendsBtnCount) {
      el.homeFriendsBtnCount.textContent = `${friendCnt}명`;
    }
    if (el.homeFriendsDot) {
      el.homeFriendsDot.classList.toggle('hidden', inCnt <= 0);
      el.homeFriendsDot.textContent = inCnt > 9 ? '9+' : String(inCnt);
    }
  }

  async function refreshFriendsDirectory(opts = {}) {
    if (!ONLINE || !ONLINE.fetchFriendsDirectory) return friendsDirCache;
    try {
      friendsDirCache = await ONLINE.fetchFriendsDirectory();
    } catch {}
    updateHomeFriendsButton();
    if (el.friendsOverlay && !el.friendsOverlay.classList.contains('hidden')) {
      renderFriendsModal();
    }
    if (!opts.silent && opts.toast) {
      showToast(friendsDirCache.syncedOnline ? '친구 목록이 갱신되었습니다!' : '오프라인 캐시 목록을 표시 중입니다.');
    }
    return friendsDirCache;
  }

  async function setFriendLinkAction(targetUser, action) {
    if (!targetUser || !targetUser.uid) return false;
    if (friendsBusy) return false;
    if (!isMyAccountLinkedForFriends()) {
      SFX.error();
      showToast('Google 또는 Apple 로그인 후 친구 추가를 이용할 수 있습니다!');
      return false;
    }
    const myUid = getMyFriendUid();
    if (targetUser.uid === myUid) {
      SFX.error();
      showToast('본인의 배틀태그는 추가할 수 없습니다!');
      return false;
    }

    friendsBusy = true;
    try {
      const fr = ensureSaveFriends();
      fr.links[targetUser.uid] = { s: action, t: Date.now() };
      persistSave(true);

      const pubRes = await syncMyFriendProfile({ pullBeforeWrite: true, silent: true });
      await refreshFriendsDirectory({ silent: true });

      const tagLabel = targetUser.battleTag || `${targetUser.nickname}#${targetUser.friendKey || ''}`;
      if (!pubRes || !pubRes.syncedOnline) {
        showToast('네트워크 연결을 확인한 뒤 다시 시도해 주세요.');
        return false;
      }

      if (action === 'acc') {
        SFX.chestJackpot();
        showToast(`[${tagLabel}] 님과 친구가 되었습니다!`);
      } else if (action === 'req') {
        const nowFriend = friendsSummaryCache.friends.some((f) => f.uid === targetUser.uid);
        if (nowFriend) {
          SFX.chestJackpot();
          showToast(`[${tagLabel}] 님과 서로 친구가 되었습니다!`);
        } else {
          SFX.click();
          showToast(`[${tagLabel}] 님에게 친구 요청을 보냈습니다!`);
        }
      } else if (action === 'del') {
        SFX.click();
        showToast(`[${tagLabel}] 님과 연결을 해제했습니다.`);
      }
      return true;
    } finally {
      friendsBusy = false;
      renderFriendsModal();
    }
  }

  async function handleAddFriendSubmit(rawInput) {
    const text = String(rawInput || '').trim();
    if (!text) {
      SFX.error();
      showToast('배틀태그 또는 6자리 고유 키를 입력해 주세요!');
      return;
    }
    if (!isMyAccountLinkedForFriends()) {
      SFX.error();
      showToast('먼저 Google 또는 Apple 계정으로 로그인해 주세요!');
      return;
    }
    if (friendsBusy) return;

    if (el.btnFriendsAddSubmit) {
      el.btnFriendsAddSubmit.disabled = true;
      el.btnFriendsAddSubmit.textContent = '검색 중...';
    }
    try {
      await refreshFriendsDirectory({ silent: true });
      const res = ONLINE.findUserInFriendsDir(text, friendsDirCache);
      if (!res || !res.found) {
        SFX.error();
        if (res && res.reason === 'ambiguous') {
          showToast('같은 닉네임 유저가 여러 명 있습니다. #고유키를 포함해 입력해 주세요!');
        } else {
          showToast('해당 배틀태그(고유 키)를 찾을 수 없습니다. 상대방이 로그인 후 1회 접속해야 검색됩니다.');
        }
        return;
      }

      const target = res.found;
      const myUid = getMyFriendUid();
      if (target.uid === myUid) {
        SFX.error();
        showToast('본인의 배틀태그는 추가할 수 없습니다!');
        return;
      }

      const fr = ensureSaveFriends();
      const rel = ONLINE.deriveFriendRelation(fr.links, target.links, myUid, target.uid);
      if (rel === 'friend') {
        SFX.click();
        showToast(`[${target.battleTag}] 님은 이미 친구입니다!`);
        return;
      }
      if (rel === 'outgoing') {
        SFX.click();
        showToast(`[${target.battleTag}] 님에게 이미 친구 요청을 보냈습니다.`);
        currentFriendsTab = 'outgoing';
        renderFriendsModal();
        return;
      }
      if (rel === 'incoming') {
        const ok = await setFriendLinkAction(target, 'acc');
        if (ok) {
          if (el.friendsAddInput) el.friendsAddInput.value = '';
          currentFriendsTab = 'friends';
          renderFriendsModal();
        }
        return;
      }

      const ok = await setFriendLinkAction(target, 'req');
      if (ok) {
        if (el.friendsAddInput) el.friendsAddInput.value = '';
        currentFriendsTab = 'outgoing';
        renderFriendsModal();
      }
    } finally {
      if (el.btnFriendsAddSubmit) {
        el.btnFriendsAddSubmit.disabled = false;
        el.btnFriendsAddSubmit.textContent = '친구 추가';
      }
    }
  }

  function renderFriendsInviteCard() {
    if (!el.friendsInviteCard) return;
    if (!activeInviteCardKey) {
      el.friendsInviteCard.classList.add('hidden');
      el.friendsInviteCard.innerHTML = '';
      return;
    }

    const key = activeInviteCardKey;
    const inviter = (friendsDirCache.byKey && friendsDirCache.byKey[key]) || null;
    const myKey = getMyFriendKey();
    const isLinked = isMyAccountLinkedForFriends();

    el.friendsInviteCard.classList.remove('hidden');
    if (key === myKey) {
      el.friendsInviteCard.innerHTML = `
        <div class="bs-inv-left">
          <div class="bs-fr-meta">
            <span class="bs-inv-kicker">초대 링크 확인</span>
            <div class="bs-fr-stats-line">내 계정 배틀태그(${escapeNickHtml(getMyBattleTag())}) 초대 링크입니다.</div>
          </div>
        </div>
        <div class="bs-inv-actions">
          <button type="button" class="bs-fr-act-btn neutral" data-inv-act="dismiss">닫기</button>
        </div>
      `;
    } else if (!inviter) {
      el.friendsInviteCard.innerHTML = `
        <div class="bs-inv-left">
          <div class="bs-fr-meta">
            <span class="bs-inv-kicker">공유 링크 친구 초대 · #${escapeNickHtml(key)}</span>
            <div class="bs-fr-stats-line">초대한 플레이어 정보를 불러오는 중이거나 아직 로그인 기록이 없습니다.</div>
          </div>
        </div>
        <div class="bs-inv-actions">
          <button type="button" class="bs-fr-act-btn accept" data-inv-act="retry">다시 확인</button>
          <button type="button" class="bs-fr-act-btn neutral" data-inv-act="dismiss">닫기</button>
        </div>
      `;
    } else {
      const avInfo = getProfileAvatarInfo({ avatarCharId: inviter.profileCharId || inviter.charId, avatarSkinId: inviter.profileSkinId !== undefined ? inviter.profileSkinId : inviter.skinId }, inviter.charId, inviter.skinId, false);
      const tInfo = DATA.getCompTier(inviter.trophies || 0);
      const fr = ensureSaveFriends();
      const rel = ONLINE.deriveFriendRelation(fr.links, inviter.links, getMyFriendUid(), inviter.uid);
      let primaryBtn = '<button type="button" class="bs-fr-act-btn accept" data-inv-act="send">친구 요청 보내기</button>';
      if (!isLinked) {
        primaryBtn = '<button type="button" class="bs-fr-act-btn accept" data-inv-act="login">로그인 후 추가</button>';
      } else if (rel === 'friend') {
        primaryBtn = '<button type="button" class="bs-fr-act-btn neutral" disabled>이미 친구</button>';
      } else if (rel === 'incoming') {
        primaryBtn = '<button type="button" class="bs-fr-act-btn accept" data-inv-act="accept">친구 수락</button>';
      } else if (rel === 'outgoing') {
        primaryBtn = '<button type="button" class="bs-fr-act-btn neutral" disabled>요청 보냄</button>';
      }

      el.friendsInviteCard.innerHTML = `
        <div class="bs-inv-left">
          <div class="bs-fr-avatar-wrap">
            <img src="${avInfo.src}" alt="" class="bs-fr-avatar-img" style="${avInfo.filter ? `filter:${avInfo.filter};` : ''}" />
          </div>
          <div class="bs-fr-meta">
            <span class="bs-inv-kicker">공유 링크로 친구 초대가 도착했습니다!</span>
            <div class="bs-fr-name-line">
              <img src="${getTierImgUrl(tInfo)}" alt="${tInfo.name}" class="bs-fr-tier-ico" />
              ${renderNameplateHtml(inviter.nickname, inviter.nameFrame, inviter.nameColor, 'sm')}
              <span class="bs-fr-tag-chip">#${escapeNickHtml(inviter.friendKey)}</span>
            </div>
            <div class="bs-fr-stats-line">
              <span class="bs-fr-stat-trophy">${tInfo.name} · ${uiIcon('trophy', 'xs', 'comp-trophy-ico')} ${(inviter.trophies || 0).toLocaleString('ko-KR')}</span>
              <span>최고 ${(inviter.bestScore || 0).toLocaleString('ko-KR')}점</span>
            </div>
          </div>
        </div>
        <div class="bs-inv-actions">
          ${primaryBtn}
          <button type="button" class="bs-fr-act-btn neutral" data-inv-act="dismiss">닫기</button>
        </div>
      `;
    }

    el.friendsInviteCard.querySelectorAll('[data-inv-act]').forEach((btn) => {
      btn.onclick = async () => {
        const act = btn.dataset.invAct;
        if (act === 'dismiss') {
          SFX.click();
          clearPendingFriendInvite();
          renderFriendsInviteCard();
        } else if (act === 'retry') {
          SFX.click();
          await refreshFriendsDirectory({ silent: true });
        } else if (act === 'login') {
          SFX.click();
          pendingFriendInviteKey = key;
          try { sessionStorage.setItem(PENDING_FRIEND_INVITE_KEY, key); } catch {}
          closeFriendsModal();
          openLoginOverlay();
        } else if (act === 'send' && inviter) {
          const ok = await setFriendLinkAction(inviter, 'req');
          if (ok) {
            clearPendingFriendInvite();
            currentFriendsTab = friendsSummaryCache.friends.some((f) => f.uid === inviter.uid) ? 'friends' : 'outgoing';
            renderFriendsModal();
          }
        } else if (act === 'accept' && inviter) {
          const ok = await setFriendLinkAction(inviter, 'acc');
          if (ok) {
            clearPendingFriendInvite();
            currentFriendsTab = 'friends';
            renderFriendsModal();
          }
        }
      };
    });
  }

  function renderFriendsModal() {
    if (!el.friendsListBody) return;
    recomputeFriendsSummary();
    updateHomeFriendsButton();

    const nick = (save && save.auth && save.auth.nickname) || '날씨러너';
    const key = getMyFriendKey();
    const isLinked = isMyAccountLinkedForFriends();

    if (el.friendsMyNick) el.friendsMyNick.textContent = nick;
    if (el.friendsMyKey) el.friendsMyKey.textContent = `#${key}`;
    if (el.friendsLivePill) {
      el.friendsLivePill.textContent = friendsDirCache.syncedOnline ? 'LIVE' : 'LOCAL';
      el.friendsLivePill.classList.toggle('offline', !friendsDirCache.syncedOnline);
    }
    if (el.friendsGuestBanner) {
      el.friendsGuestBanner.classList.toggle('hidden', isLinked);
    }

    renderFriendsInviteCard();

    const fCnt = friendsSummaryCache.friends.length;
    const inCnt = friendsSummaryCache.incoming.length;
    const outCnt = friendsSummaryCache.outgoing.length;
    if (el.friendsTabListCnt) el.friendsTabListCnt.textContent = String(fCnt);
    if (el.friendsTabInCnt) {
      el.friendsTabInCnt.textContent = String(inCnt);
      el.friendsTabInCnt.classList.toggle('has-alert', inCnt > 0);
    }
    if (el.friendsTabOutCnt) el.friendsTabOutCnt.textContent = String(outCnt);

    document.querySelectorAll('.bs-ftab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.ftab === currentFriendsTab);
    });

    const items = currentFriendsTab === 'incoming'
      ? friendsSummaryCache.incoming
      : (currentFriendsTab === 'outgoing' ? friendsSummaryCache.outgoing : friendsSummaryCache.friends);

    el.friendsListBody.innerHTML = '';
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'bs-friend-empty';
      if (currentFriendsTab === 'incoming') {
        empty.innerHTML = '<strong>받은 친구 요청이 없습니다</strong><span>내 배틀태그나 공유 초대 링크를 친구에게 보내보세요!</span>';
      } else if (currentFriendsTab === 'outgoing') {
        empty.innerHTML = '<strong>보낸 친구 요청이 없습니다</strong><span>상단 입력창에 친구의 배틀태그(예: 닉네임#7K4M9P)나 고유 키를 입력해 추가할 수 있습니다.</span>';
      } else {
        empty.innerHTML = '<strong>아직 등록된 친구가 없습니다</strong><span>배틀태그(고유 키)를 입력하거나 [공유 초대] 버튼으로 친구를 초대해 보세요!</span>';
      }
      el.friendsListBody.appendChild(empty);
      return;
    }

    const nowMs = Date.now();
    items.forEach((u) => {
      const avInfo = getProfileAvatarInfo(
        { avatarCharId: u.profileCharId || u.charId, avatarSkinId: u.profileSkinId !== undefined ? u.profileSkinId : u.skinId },
        u.charId,
        u.skinId,
        false
      );
      const tInfo = DATA.getCompTier(u.trophies || 0);
      const isOnline = (nowMs - (u.updatedAt || 0)) < 10 * 60 * 1000;
      const minsAgo = Math.max(1, Math.floor((nowMs - (u.updatedAt || nowMs)) / 60000));
      const statusTxt = isOnline
        ? '최근 접속'
        : (minsAgo < 60 ? `${minsAgo}분 전` : (minsAgo < 1440 ? `${Math.floor(minsAgo / 60)}시간 전` : `${Math.floor(minsAgo / 1440)}일 전`));

      const row = document.createElement('div');
      row.className = 'bs-friend-row';
      row.innerHTML = `
        <div class="bs-friend-row-left">
          <div class="bs-fr-avatar-wrap">
            <img src="${avInfo.src}" alt="" class="bs-fr-avatar-img" style="${avInfo.filter ? `filter:${avInfo.filter};` : ''}" />
            <span class="bs-fr-online-dot${isOnline ? ' online' : ''}" aria-hidden="true"></span>
          </div>
          <div class="bs-fr-meta">
            <div class="bs-fr-name-line">
              <img src="${getTierImgUrl(tInfo)}" alt="${tInfo.name}" class="bs-fr-tier-ico" title="${tInfo.name}" />
              ${renderNameplateHtml(u.nickname, u.nameFrame, u.nameColor, 'sm')}
              <span class="bs-fr-tag-chip">#${escapeNickHtml(u.friendKey)}</span>
            </div>
            <div class="bs-fr-stats-line">
              <span class="bs-fr-stat-trophy">${tInfo.name} · ${uiIcon('trophy', 'xs', 'comp-trophy-ico')} ${(u.trophies || 0).toLocaleString('ko-KR')}</span>
              <span>최고 ${(u.bestScore || 0).toLocaleString('ko-KR')}점</span>
              <span class="bs-fr-stat-status${isOnline ? ' online' : ''}">${statusTxt}</span>
            </div>
          </div>
        </div>
        <div class="bs-friend-row-actions"></div>
      `;

      const actWrap = row.querySelector('.bs-friend-row-actions');
      if (currentFriendsTab === 'incoming') {
        const accBtn = document.createElement('button');
        accBtn.type = 'button';
        accBtn.className = 'bs-fr-act-btn accept';
        accBtn.textContent = '수락';
        accBtn.onclick = () => setFriendLinkAction(u, 'acc');

        const decBtn = document.createElement('button');
        decBtn.type = 'button';
        decBtn.className = 'bs-fr-act-btn decline';
        decBtn.textContent = '거절';
        decBtn.onclick = () => setFriendLinkAction(u, 'del');

        actWrap.appendChild(accBtn);
        actWrap.appendChild(decBtn);
      } else if (currentFriendsTab === 'outgoing') {
        const canBtn = document.createElement('button');
        canBtn.type = 'button';
        canBtn.className = 'bs-fr-act-btn cancel';
        canBtn.textContent = '취소';
        canBtn.onclick = () => setFriendLinkAction(u, 'del');
        actWrap.appendChild(canBtn);
      } else {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'bs-fr-act-btn remove';
        delBtn.textContent = '삭제';
        delBtn.onclick = () => {
          if (!window.confirm(`[${u.battleTag}] 님을 친구 목록에서 삭제할까요?`)) return;
          setFriendLinkAction(u, 'del');
        };
        actWrap.appendChild(delBtn);
      }

      el.friendsListBody.appendChild(row);
    });
  }

  async function openFriendsModal(opts = {}) {
    if (!opts.silentClick) SFX.click();
    if (opts.inviteKey) {
      activeInviteCardKey = opts.inviteKey;
    }
    if (opts.tab) {
      currentFriendsTab = opts.tab;
    } else if (!opts.inviteKey && friendsSummaryCache.incoming.length > 0 && friendsSummaryCache.friends.length === 0) {
      currentFriendsTab = 'incoming';
    }
    renderFriendsModal();
    openOverlayChewy(el.friendsOverlay);
    if (isMyAccountLinkedForFriends()) {
      try { await syncMyFriendProfile({ silent: true }); } catch {}
    }
    await refreshFriendsDirectory({ silent: true });
  }

  function closeFriendsModal() {
    closeOverlayChewy(el.friendsOverlay);
  }

  function getWeatherHeroSvg(mods) {
    const lbl = (mods && mods.desc && mods.desc.label) || '';
    const pw = (mods && mods.primaryWeather) || '';
    if (lbl.includes('눈') || lbl.includes('폭설') || pw === 'snow' || pw === 'ice_road') {
      return '<svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2L3.8 16.8M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5" fill="none" stroke="#9ee8ff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    }
    if (lbl.includes('비') || lbl.includes('폭우') || lbl.includes('뇌우') || pw === 'rain') {
      return '<svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><path d="M6.5 14.5h10.2a3.3 3.3 0 0 0 .4-6.56A4.8 4.8 0 0 0 7.7 6.6 3.9 3.9 0 0 0 6.5 14.5z" fill="#d8eeff" stroke="#071022" stroke-width="1.6" stroke-linejoin="round"/><path d="M8.5 17.5l-1 3M12.5 17.5l-1 3M16.5 17.5l-1 3" stroke="#62d2ff" stroke-width="2.1" stroke-linecap="round"/></svg>';
    }
    if (lbl.includes('안개') || pw === 'dust') {
      return '<svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><path d="M4 8.5h14a2.5 2.5 0 1 0-2.2-3.7M3 13h17a2.5 2.5 0 1 1-2.2 3.7M5 17.5h10" fill="none" stroke="#c8e2ff" stroke-width="2.2" stroke-linecap="round"/></svg>';
    }
    if (lbl.includes('흐림') || lbl.includes('구름')) {
      return '<svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><circle cx="15.5" cy="8.5" r="3.6" fill="#ffe14a" stroke="#071022" stroke-width="1.5"/><path d="M6.2 17.8h10.6a3.4 3.4 0 0 0 .4-6.76A4.8 4.8 0 0 0 7.5 9.8a3.9 3.9 0 0 0-1.3 8z" fill="#ffffff" stroke="#071022" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><circle cx="12" cy="12" r="5" fill="#ffe14a" stroke="#071022" stroke-width="1.6"/><path d="M12 2.2v2.4M12 19.4v2.4M2.2 12h2.4M19.4 12h2.4M5 5l1.7 1.7M17.3 17.3L19 19M19 5l-1.7 1.7M6.7 17.3L5 19" stroke="#ffe14a" stroke-width="2.1" stroke-linecap="round"/></svg>';
  }

  function renderHomeWeatherTab() {
    if (!LIVE_WEATHER) return;
    const mods = getActiveLiveWeatherMods();
    if (!mods) return;
    const snap = mods.snapshot;

    updateHomeWeatherMiniSummary();

    if (el.weatherHeroIcon) el.weatherHeroIcon.innerHTML = getWeatherHeroSvg(mods);
    if (el.weatherHeroCity) el.weatherHeroCity.textContent = snap.cityName;
    if (el.weatherHeroSeason) el.weatherHeroSeason.textContent = mods.season.name;
    if (el.weatherHeroLiveTag) {
      el.weatherHeroLiveTag.textContent = liveWeatherLoading
        ? '동기화 중'
        : (snap.source === 'kma_live' ? 'LIVE' : '추정');
      el.weatherHeroLiveTag.classList.toggle('offline', snap.source !== 'kma_live');
    }
    if (el.weatherHeroTemp) el.weatherHeroTemp.textContent = `${Math.round(snap.tempC)}°`;
    if (el.weatherHeroDesc) el.weatherHeroDesc.textContent = `${mods.desc.label} · 대기 ${mods.airGrade.grade}`;
    if (el.weatherHeroMeta) {
      const feelsNum = Number.isFinite(Number(snap.feelsLikeC)) ? Math.round(Number(snap.feelsLikeC)) : Math.round(snap.tempC);
      el.weatherHeroMeta.textContent = `체감 ${feelsNum}° · 습도 ${snap.humidity}% · 바람 ${snap.windMs.toFixed(1)}m/s`;
    }

    const awFeels = document.getElementById('aw-val-feels');
    const awSubFeels = document.getElementById('aw-sub-feels');
    const awWind = document.getElementById('aw-val-wind');
    const awSubWind = document.getElementById('aw-sub-wind');
    const awHumid = document.getElementById('aw-val-humid');
    const awSubHumid = document.getElementById('aw-sub-humid');
    const awAir = document.getElementById('aw-val-air');
    const awSubAir = document.getElementById('aw-sub-air');
    const feelsVal = Number.isFinite(Number(snap.feelsLikeC)) ? Number(snap.feelsLikeC) : Number(snap.tempC || 0);
    const gustVal = Number.isFinite(Number(snap.gustMs)) ? Number(snap.gustMs) : Number(snap.windMs || 0);
    if (awFeels) awFeels.textContent = `${feelsVal.toFixed(1)}°`;
    if (awSubFeels) awSubFeels.textContent = `${mods.season.name} · 실측 ${snap.tempC.toFixed(1)}°`;
    if (awWind) awWind.textContent = `${snap.windMs.toFixed(1)} m/s`;
    if (awSubWind) awSubWind.textContent = `돌풍 ${gustVal.toFixed(1)} m/s`;
    if (awHumid) awHumid.textContent = `${snap.humidity}%`;
    if (awSubHumid) awSubHumid.textContent = snap.precipMm > 0 ? `강수 ${snap.precipMm.toFixed(1)}mm` : `구름 ${snap.cloudCover || 0}%`;
    if (awAir) awAir.textContent = mods.airGrade.grade;
    if (awSubAir) awSubAir.textContent = `PM10 ${snap.pm10 || 0} · PM2.5 ${snap.pm25 || 0}`;

    if (el.weatherBuffGrid) {
      el.weatherBuffGrid.innerHTML = '';
      mods.factors.slice(0, 4).forEach((f) => {
        const card = document.createElement('div');
        card.className = `weather-factor-card is-${f.kind}`;
        card.innerHTML = `
          <div class="wfc-top">
            <strong class="wfc-lbl">${f.label}</strong>
            <span class="wfc-badge ${f.kind}">${f.badge}</span>
          </div>
          <div class="wfc-eff">${f.effectText}</div>
        `;
        el.weatherBuffGrid.appendChild(card);
      });
    }

    if (el.weatherModSummary) {
      const pills = [
        `<span class="wmod-pill score">점수 ×${mods.scoreMult.toFixed(2)}</span>`,
        `<span class="wmod-pill gold">골드 ×${mods.goldMult.toFixed(2)}</span>`
      ];
      if (mods.extraHp > 0) pills.push(`<span class="wmod-pill bonus">체력 +${mods.extraHp}</span>`);
      if (mods.feverGainMult > 1.01) pills.push(`<span class="wmod-pill bonus">피버 ×${mods.feverGainMult.toFixed(2)}</span>`);
      if (mods.magnetBonus > 0) pills.push(`<span class="wmod-pill bonus">자석 +${mods.magnetBonus}</span>`);
      el.weatherModSummary.innerHTML = pills.join('');
    }

    if (el.btnWeatherPlayToday) {
      el.btnWeatherPlayToday.textContent = '오늘의 날씨 플레이';
    }
  }

  async function refreshLiveWeatherUI(forceRefresh = false) {
    if (!LIVE_WEATHER) return null;
    const cityId = LIVE_WEATHER.getSelectedCityId();
    liveWeatherLoading = true;
    if (el.weatherOverlay && !el.weatherOverlay.classList.contains('hidden')) renderHomeWeatherTab();
    try {
      const snap = await LIVE_WEATHER.fetchLiveWeather(cityId, forceRefresh);
      if (snap && LIVE_WEATHER.getSelectedCityId() === cityId) {
        liveWeatherSnapshot = snap;
        liveWeatherMods = LIVE_WEATHER.computeWeatherModifiers(snap);
      }
    } catch {}
    liveWeatherLoading = false;
    updateHomeWeatherMiniSummary();
    if (el.weatherOverlay && !el.weatherOverlay.classList.contains('hidden')) renderHomeWeatherTab();
    if (el.modeSelectOverlay && !el.modeSelectOverlay.classList.contains('hidden')) renderModeSelectModal();
    return liveWeatherMods;
  }

  function updateControlKeyBadges() {
    const pcMode = isPcClient();
    if (document.body) {
      document.body.classList.toggle('is-pc-client', pcMode);
    }
    const kb = normalizeKeyBinds(save && save.keyBinds);
    document.querySelectorAll('[data-key-action]').forEach((badge) => {
      const act = badge.getAttribute('data-key-action');
      if (!act || !kb[act]) return;
      badge.textContent = formatKeyCodeLabel(kb[act], true);
    });
    if (el.settingsKeybindSub) {
      el.settingsKeybindSub.textContent =
        `점프 ${formatKeyCodeLabel(kb.jump, true)} · 슬라이드 ${formatKeyCodeLabel(kb.slide, true)} · 우산 ${formatKeyCodeLabel(kb.umbrella, true)} · 마스크 ${formatKeyCodeLabel(kb.mask, true)}`;
    }
  }

  function applyControlLayout() {
    updateControlKeyBadges();
    if (!el.mobileControls) return;
    const lay = normalizeControlLayout(save && save.controlLayout);
    const btnMap = {
      jump: el.btnJump,
      slide: el.btnSlide,
      umbrella: el.btnToggleUmbrella,
      mask: el.btnToggleMask
    };
    el.mobileControls.classList.toggle('custom-layout', lay.customized);
    CTRL_LAYOUT_KEYS.forEach((k) => {
      const btn = btnMap[k];
      if (!btn) return;
      const cfg = lay[k];
      btn.style.setProperty('--btn-opacity', String(cfg.opacity));
      if (!lay.customized) {
        btn.style.left = '';
        btn.style.top = '';
        btn.style.removeProperty('--btn-scale');
      } else {
        btn.style.left = cfg.x + '%';
        btn.style.top = cfg.y + '%';
        btn.style.setProperty('--btn-scale', String(cfg.scale));
      }
    });
  }

  // ===================== HOME / MISSIONS / ATTENDANCE / CHARS / SHOP UI RENDER =====================
  function refreshAllMenus() {
    applyControlLayout();
    ensureTodayMissions();
    ensureWeeklyRankCurrentWeek();
    if (el.uiPp) el.uiPp.textContent = (save.pp || 0).toLocaleString('ko-KR');
    el.uiGold.textContent = save.gold.toLocaleString('ko-KR');
    el.uiGems.textContent = (save.gems || 0).toLocaleString('ko-KR');
    el.headerBestScore.textContent = save.bestScore.toLocaleString('ko-KR');

    renderProfileUI();
    updateNavMissionDot();
    updateHomeSeasonPassUI();
    updateCompPendingPill();

    // Render ONLY the currently visible tab (eliminates hidden-tab DOM churn, image downloads & extra Firebase fetches!)
    if (currentTab === 'home') {
      updateHomeWeatherMiniSummary();
      updateHomeFriendsButton();
      renderHomeCharStage();
      renderHomeModeUI();
      updateCompLobbyMatchStateUI();
      renderCompModeAndDuoUI();
      renderCompDuoChatUI();
    }
    else if (currentTab === 'shop') renderShopList();
    else if (currentTab === 'chars') renderCharList();
    else if (currentTab === 'missions') renderBrawlQuests();
    else if (currentTab === 'rank') renderRankingTab();
    else if (currentTab === 'comp') renderCompetitiveLobby();

    // Render modals ONLY when actively open
    if (el.attendanceOverlay && !el.attendanceOverlay.classList.contains('hidden')) renderAttendanceUI();
    if (el.achievementsOverlay && !el.achievementsOverlay.classList.contains('hidden')) renderAchievementsUI();
    if (el.settingsOverlay && !el.settingsOverlay.classList.contains('hidden')) renderSettingsUI();
    if (detailCharIdx !== null) renderCharDetailModal();
    if (el.scoreRoadOverlay && !el.scoreRoadOverlay.classList.contains('hidden')) renderScoreRoadModal();
    if (el.seasonPassOverlay && !el.seasonPassOverlay.classList.contains('hidden')) renderSeasonPassModal();
    if (el.vaultOverlay && !el.vaultOverlay.classList.contains('hidden')) renderVaultModal();
    if (el.weatherOverlay && !el.weatherOverlay.classList.contains('hidden')) renderHomeWeatherTab();
    if (el.friendsOverlay && !el.friendsOverlay.classList.contains('hidden')) renderFriendsModal();
    if (el.modeSelectOverlay && !el.modeSelectOverlay.classList.contains('hidden')) renderModeSelectModal();
    if (el.skinExchangeOverlay && !el.skinExchangeOverlay.classList.contains('hidden')) renderSkinExchangeModal();
    if (el.charSkinsOverlay && !el.charSkinsOverlay.classList.contains('hidden')) renderCharSkinsModal();
  }

  function updateNavMissionDot() {
    ensureTodayMissions();
    const dProg = save.dailyMissions.progress || {};
    const dClaimed = save.dailyMissions.claimed || {};
    const wProg = save.weeklyMissions.progress || {};
    const wClaimed = save.weeklyMissions.claimed || {};
    const hasDaily = DATA.DAILY_MISSIONS.some((m) => (dProg[m.metric] || 0) >= m.target && !dClaimed[m.id]);
    const hasWeekly = DATA.WEEKLY_MISSIONS.some((m) => (wProg[m.metric] || 0) >= m.target && !wClaimed[m.id]);
    const hasAch = DATA.ACHIEVEMENTS.some((a) => getAchievementMetricValue(a.metric) >= a.target && !(save.achievementsClaimed && save.achievementsClaimed[a.id]));
    if (el.qdotDaily) el.qdotDaily.classList.toggle('hidden', !hasDaily);
    if (el.qdotWeekly) el.qdotWeekly.classList.toggle('hidden', !hasWeekly);
    if (el.qdotAch) el.qdotAch.classList.toggle('hidden', !hasAch);
    if (el.navMissionDot) {
      el.navMissionDot.classList.toggle('hidden', !(hasDaily || hasWeekly || hasAch));
    }
  }

  let rankRenderSeq = 0;

  function setRankModeTab(mode) {
    rankModeTab = (mode === 'today_weather' || mode === 'competitive') ? mode : 'normal';
    const isComp = rankModeTab === 'competitive';
    const isToday = rankModeTab === 'today_weather';
    const isNormal = rankModeTab === 'normal';
    if (el.btnRankModeComp) {
      el.btnRankModeComp.classList.toggle('active', isComp);
      el.btnRankModeComp.setAttribute('aria-selected', String(isComp));
    }
    if (el.btnRankModeNormal) {
      el.btnRankModeNormal.classList.toggle('active', isNormal);
      el.btnRankModeNormal.setAttribute('aria-selected', String(isNormal));
    }
    if (el.btnRankModeToday) {
      el.btnRankModeToday.classList.toggle('active', isToday);
      el.btnRankModeToday.setAttribute('aria-selected', String(isToday));
    }
    if (el.rankScrollBody) el.rankScrollBody.scrollTop = 0;
    setDynamicDockCollapsed(false);
    renderRankingTab();
  }

  function updateWeeklyRankCountdownUI() {
    if (!ONLINE) return;
    if (rankModeTab === 'today_weather' && ONLINE.getKstDayInfo) {
      const dayInfo = ONLINE.getKstDayInfo();
      if (el.rankWeekCountdown) el.rankWeekCountdown.textContent = dayInfo.countdownText;
    } else {
      const info = ONLINE.getWeekInfo();
      if (el.rankWeekCountdown) el.rankWeekCountdown.textContent = info.countdownText;
    }
  }

  const TIER_IMG_VER = '20261121hd125';
  function getTierImgUrl(tier) {
    const path = (tier && tier.img) || 'assets/tiers/tier_bronze.png';
    return `${path}?v=${TIER_IMG_VER}`;
  }

  // ===================== RANKING PODIUM 60FPS CELEBRATION FX ENGINE =====================
  let rankPodiumFxRaf = 0;
  let rankPodiumFxState = null;
  let rankPodiumTapBound = false;

  const PODIUM_SPARKLE_SVG = '<svg viewBox="0 0 16 16" width="100%" height="100%" aria-hidden="true"><path d="M8 0.6L9.9 6.1L15.4 8L9.9 9.9L8 15.4L6.1 9.9L0.6 8L6.1 6.1Z" fill="currentColor"/></svg>';

  function initRankPodiumFxState() {
    if (rankPodiumFxState) return rankPodiumFxState;
    const confettiPalette = ['#ffe45e', '#4ce0ff', '#ff647c', '#ffffff', '#ffae42', '#c084ff'];
    const confetti = Array.from({ length: 34 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      w: 5.5 + (i % 4) * 2.2,
      h: 2.8 + (i % 3) * 1.1,
      vy: 0.08 + Math.random() * 0.11,
      vx: (Math.random() - 0.5) * 0.04,
      swayAmp: 0.014 + Math.random() * 0.022,
      swaySpd: 1.4 + Math.random() * 1.8,
      rot: Math.random() * Math.PI * 2,
      rotSpd: (Math.random() - 0.5) * 4.5,
      flip: Math.random() * Math.PI * 2,
      flipSpd: 3.2 + Math.random() * 4.2,
      color: confettiPalette[i % confettiPalette.length]
    }));

    // Theme-matched rising particles for 1st (Gold), 2nd (Ice), 3rd (Autumn Bronze)
    const risers = Array.from({ length: 30 }, (_, i) => {
      const slot = i < 14 ? 1 : (i < 22 ? 2 : 3);
      return {
        slot,
        xOff: (Math.random() - 0.5) * (slot === 1 ? 0.24 : 0.18),
        y: Math.random(),
        vy: 0.12 + Math.random() * 0.16,
        size: slot === 1 ? (2.8 + Math.random() * 3.4) : (2.4 + Math.random() * 2.8),
        phase: Math.random() * Math.PI * 2,
        rotSpd: (Math.random() - 0.5) * 2.4,
        kind: slot === 1 ? (i % 2 === 0 ? 'star' : 'orb') : (slot === 2 ? (i % 2 === 0 ? 'flake' : 'star') : (i % 2 === 0 ? 'leaf' : 'orb'))
      };
    });

    rankPodiumFxState = {
      lastMs: 0,
      nextFireworkIn: 0.65,
      nextStreakIn: 2.2,
      confetti,
      risers,
      bursts: [],
      streaks: []
    };
    return rankPodiumFxState;
  }

  function spawnRankPodiumFirework(xNorm, yNorm, paletteChoice = -1, count = 18) {
    const st = initRankPodiumFxState();
    const palettes = [
      ['#fff4a3', '#ffd23f', '#ff9d2e'],
      ['#d6f8ff', '#5be0ff', '#7d9bff'],
      ['#ffe0f2', '#ff6e9c', '#ffd45e'],
      ['#f2dcff', '#be78ff', '#62e0ff']
    ];
    const pal = palettes[paletteChoice >= 0 ? (paletteChoice % palettes.length) : Math.floor(Math.random() * palettes.length)];
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.24;
      const spd = 48 + Math.random() * 68;
      st.bursts.push({
        xNorm,
        yNorm,
        dx: 0,
        dy: 0,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 12,
        life: 0,
        maxLife: 0.72 + Math.random() * 0.42,
        size: 2.4 + Math.random() * 2.8,
        color: pal[i % pal.length],
        star: i % 2 === 0
      });
    }
    if (st.bursts.length > 140) st.bursts.splice(0, st.bursts.length - 140);
  }

  function drawPodiumStar4(ctx, x, y, r, color, alpha, rot) {
    if (alpha <= 0.02) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot || 0);
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const rad = i % 2 === 0 ? r : r * 0.32;
      const a = (i * Math.PI) / 4;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawPodiumSnowflake(ctx, x, y, r, color, alpha, rot) {
    if (alpha <= 0.02) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot || 0);
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.1, r * 0.24);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3;
      const c = Math.cos(a) * r;
      const s = Math.sin(a) * r;
      ctx.moveTo(-c, -s);
      ctx.lineTo(c, s);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawPodiumLeaf(ctx, x, y, r, color, alpha, rot) {
    if (alpha <= 0.02) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot || 0);
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.2);
    ctx.quadraticCurveTo(r * 0.95, -r * 0.2, 0, r * 1.15);
    ctx.quadraticCurveTo(-r * 0.95, -r * 0.2, 0, -r * 1.2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function stopRankPodiumFx() {
    if (rankPodiumFxRaf) {
      cancelAnimationFrame(rankPodiumFxRaf);
      rankPodiumFxRaf = 0;
    }
  }

  function renderRankPodiumFxFrame(nowMs) {
    if (
      currentTab !== 'rank' ||
      document.hidden ||
      !el.rankPodiumStage ||
      el.rankPodiumStage.classList.contains('hidden')
    ) {
      rankPodiumFxRaf = 0;
      return;
    }
    const bgCanvas = el.rankPodiumStage.querySelector('.rank-podium-fx-bg');
    const fgCanvas = el.rankPodiumStage.querySelector('.rank-podium-fx-fg');
    if (!bgCanvas || !fgCanvas) {
      rankPodiumFxRaf = 0;
      return;
    }

    const st = initRankPodiumFxState();
    const dt = st.lastMs ? Math.min(0.05, Math.max(0.001, (nowMs - st.lastMs) * 0.001)) : 0.016;
    st.lastMs = nowMs;
    const t = nowMs * 0.001;
    const mode = el.rankPodiumStage.dataset.podiumMode || 'comp';

    const rect = el.rankPodiumStage.getBoundingClientRect();
    const cw = Math.max(240, Math.round(rect.width || 420));
    const ch = Math.max(160, Math.round(rect.height || 260));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rw = Math.round(cw * dpr);
    const rh = Math.round(ch * dpr);
    if (bgCanvas.width !== rw || bgCanvas.height !== rh) {
      bgCanvas.width = rw;
      bgCanvas.height = rh;
    }
    if (fgCanvas.width !== rw || fgCanvas.height !== rh) {
      fgCanvas.width = rw;
      fgCanvas.height = rh;
    }

    // Spawn periodic celebratory sky fireworks
    st.nextFireworkIn -= dt;
    if (st.nextFireworkIn <= 0) {
      st.nextFireworkIn = 1.65 + Math.random() * 1.25;
      const fxX = 0.16 + Math.random() * 0.68;
      const fxY = 0.14 + Math.random() * 0.24;
      spawnRankPodiumFirework(fxX, fxY, -1, 14);
    }

    // Spawn occasional shooting star light streaks
    st.nextStreakIn -= dt;
    if (st.nextStreakIn <= 0) {
      st.nextStreakIn = 2.4 + Math.random() * 2.2;
      const fromLeft = Math.random() > 0.5;
      st.streaks.push({
        x: fromLeft ? -0.05 : 1.05,
        y: 0.08 + Math.random() * 0.26,
        vx: (fromLeft ? 1 : -1) * (0.65 + Math.random() * 0.4),
        vy: 0.14 + Math.random() * 0.12,
        life: 0,
        maxLife: 0.78,
        color: mode === 'today' ? '#8ef0ff' : '#ffe882'
      });
    }

    // -------- 1. BACKGROUND CANVAS: SPOTLIGHTS, SUNBURST & FIREWORKS --------
    const bgCtx = bgCanvas.getContext('2d');
    if (bgCtx) {
      bgCtx.save();
      bgCtx.scale(dpr, dpr);
      bgCtx.clearRect(0, 0, cw, ch);

      const cx = cw * 0.5;
      const heroY = ch * 0.34;

      // Sweeping left & right championship searchlight beams
      const beamColorA = mode === 'today'
        ? 'rgba(92, 232, 255, 0.20)'
        : (mode === 'comp' ? 'rgba(255, 198, 66, 0.22)' : 'rgba(116, 212, 255, 0.20)');
      const beamColorB = mode === 'today'
        ? 'rgba(130, 146, 255, 0.18)'
        : (mode === 'comp' ? 'rgba(255, 118, 84, 0.18)' : 'rgba(255, 220, 96, 0.20)');

      [
        { ox: cw * 0.12, ang: 0.36 + Math.sin(t * 0.85) * 0.20, col: beamColorA, w: 68 },
        { ox: cw * 0.88, ang: -0.36 + Math.cos(t * 0.78) * 0.20, col: beamColorB, w: 68 }
      ].forEach((b) => {
        bgCtx.save();
        bgCtx.translate(b.ox, -10);
        bgCtx.rotate(b.ang);
        const g = bgCtx.createLinearGradient(0, 0, 0, ch * 1.15);
        g.addColorStop(0, b.col);
        g.addColorStop(0.7, b.col.replace(/[\d.]+\)$/, '0.06)'));
        g.addColorStop(1, 'rgba(255,255,255,0)');
        bgCtx.fillStyle = g;
        bgCtx.beginPath();
        bgCtx.moveTo(-14, 0);
        bgCtx.lineTo(14, 0);
        bgCtx.lineTo(b.w, ch * 1.15);
        bgCtx.lineTo(-b.w, ch * 1.15);
        bgCtx.closePath();
        bgCtx.fill();
        bgCtx.restore();
      });

      // Central 1st-place vertical golden glory spotlight
      const centerBeam = bgCtx.createLinearGradient(cx, 0, cx, ch * 0.88);
      centerBeam.addColorStop(0, 'rgba(255, 230, 110, 0.24)');
      centerBeam.addColorStop(0.55, 'rgba(255, 208, 72, 0.11)');
      centerBeam.addColorStop(1, 'rgba(255, 208, 72, 0)');
      bgCtx.fillStyle = centerBeam;
      bgCtx.beginPath();
      bgCtx.moveTo(cx - 28, 0);
      bgCtx.lineTo(cx + 28, 0);
      bgCtx.lineTo(cx + 92, ch * 0.88);
      bgCtx.lineTo(cx - 92, ch * 0.88);
      bgCtx.closePath();
      bgCtx.fill();

      // Rotating soft golden sunburst behind 1st place
      bgCtx.save();
      bgCtx.translate(cx, heroY);
      bgCtx.rotate(t * 0.22);
      const rayR = Math.min(cw * 0.36, ch * 0.62);
      const rayCount = 12;
      for (let i = 0; i < rayCount; i++) {
        const a0 = (i / rayCount) * Math.PI * 2;
        const a1 = a0 + (Math.PI / rayCount) * 0.52;
        const rg = bgCtx.createRadialGradient(0, 0, 8, 0, 0, rayR);
        rg.addColorStop(0, 'rgba(255, 232, 118, 0.24)');
        rg.addColorStop(0.55, 'rgba(255, 202, 72, 0.08)');
        rg.addColorStop(1, 'rgba(255, 202, 72, 0)');
        bgCtx.fillStyle = rg;
        bgCtx.beginPath();
        bgCtx.moveTo(0, 0);
        bgCtx.arc(0, 0, rayR, a0, a1);
        bgCtx.closePath();
        bgCtx.fill();
      }
      bgCtx.restore();

      // Celebratory fireworks bursts
      for (let i = st.bursts.length - 1; i >= 0; i--) {
        const p = st.bursts[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          st.bursts.splice(i, 1);
          continue;
        }
        p.vy += 84 * dt;
        p.vx *= (1 - 1.15 * dt);
        p.vy *= (1 - 0.85 * dt);
        p.dx += p.vx * dt;
        p.dy += p.vy * dt;
        const prog = p.life / p.maxLife;
        const alpha = Math.pow(1 - prog, 1.35);
        const px = p.xNorm * cw + p.dx;
        const py = p.yNorm * ch + p.dy;

        // Subtle spark trail
        bgCtx.save();
        bgCtx.globalAlpha = alpha * 0.55;
        bgCtx.strokeStyle = p.color;
        bgCtx.lineWidth = Math.max(1.1, p.size * 0.45);
        bgCtx.lineCap = 'round';
        bgCtx.beginPath();
        bgCtx.moveTo(px, py);
        bgCtx.lineTo(px - p.vx * 0.055, py - p.vy * 0.055);
        bgCtx.stroke();
        bgCtx.restore();

        if (p.star) {
          drawPodiumStar4(bgCtx, px, py, p.size * (1.2 - prog * 0.45), p.color, alpha, prog * 4);
        } else {
          bgCtx.save();
          bgCtx.globalAlpha = alpha;
          bgCtx.fillStyle = p.color;
          bgCtx.beginPath();
          bgCtx.arc(px, py, Math.max(1, p.size * (1 - prog * 0.5)), 0, Math.PI * 2);
          bgCtx.fill();
          bgCtx.restore();
        }
      }

      bgCtx.restore();
    }

    // -------- 2. FOREGROUND CANVAS: FLYING CONFETTI, PEDESTAL PARTICLES & STREAKS --------
    const fgCtx = fgCanvas.getContext('2d');
    if (fgCtx) {
      fgCtx.save();
      fgCtx.scale(dpr, dpr);
      fgCtx.clearRect(0, 0, cw, ch);

      // Rising signature particles from 1st (Gold), 2nd (Ice), 3rd (Autumn Bronze) pedestals
      const innerW = Math.min(cw - 16, cw >= 740 ? 480 : 420);
      const innerLeft = (cw - innerW) * 0.5;
      st.risers.forEach((r) => {
        r.y -= r.vy * dt;
        if (r.y < 0.05) {
          r.y = 0.88 + Math.random() * 0.12;
          r.xOff = (Math.random() - 0.5) * (r.slot === 1 ? 0.24 : 0.18);
        }
        const anchorPct = r.slot === 1 ? 0.50 : (r.slot === 2 ? 0.20 : 0.80);
        const rx = innerLeft + innerW * (anchorPct + r.xOff) + Math.sin(t * 2.2 + r.phase) * 9;
        const ry = r.y * ch;
        const fadeIn = Math.min(1, (0.98 - r.y) * 5.5);
        const fadeOut = Math.min(1, (r.y - 0.05) * 4.2);
        const tw = 0.55 + 0.45 * Math.sin(t * 4.5 + r.phase);
        const alpha = Math.max(0, Math.min(1, fadeIn * fadeOut * tw * 0.9));

        if (r.slot === 1) {
          if (r.kind === 'star') {
            drawPodiumStar4(fgCtx, rx, ry, r.size * 1.4, '#ffe97a', alpha, t * r.rotSpd + r.phase);
          } else {
            fgCtx.save();
            fgCtx.globalAlpha = alpha * 0.85;
            fgCtx.fillStyle = '#fff5b8';
            fgCtx.beginPath();
            fgCtx.arc(rx, ry, r.size * 0.68, 0, Math.PI * 2);
            fgCtx.fill();
            fgCtx.restore();
          }
        } else if (r.slot === 2) {
          if (r.kind === 'flake') {
            drawPodiumSnowflake(fgCtx, rx, ry, r.size * 1.35, '#a8f2ff', alpha, t * r.rotSpd + r.phase);
          } else {
            drawPodiumStar4(fgCtx, rx, ry, r.size * 1.25, '#8ee8ff', alpha, t * r.rotSpd);
          }
        } else {
          if (r.kind === 'leaf') {
            drawPodiumLeaf(fgCtx, rx, ry, r.size * 1.25, '#ff8838', alpha * 0.92, t * r.rotSpd + r.phase);
          } else {
            drawPodiumStar4(fgCtx, rx, ry, r.size * 1.2, '#ffcb6b', alpha, t * r.rotSpd);
          }
        }
      });

      // Tumbling 3D celebratory confetti ribbons
      st.confetti.forEach((c) => {
        c.y += c.vy * dt;
        c.x += c.vx * dt;
        c.rot += c.rotSpd * dt;
        c.flip += c.flipSpd * dt;
        if (c.y > 1.06) {
          c.y = -0.06;
          c.x = Math.random();
        }
        if (c.x < -0.05) c.x = 1.05;
        if (c.x > 1.05) c.x = -0.05;

        const px = (c.x + Math.sin(t * c.swaySpd + c.flip) * c.swayAmp) * cw;
        const py = c.y * ch;
        const flipScale = 0.25 + 0.75 * Math.abs(Math.cos(c.flip));
        const edgeFade = Math.min(1, Math.min(py / 18, (ch - py) / 22));
        fgCtx.save();
        fgCtx.translate(px, py);
        fgCtx.rotate(c.rot);
        fgCtx.scale(1, flipScale);
        fgCtx.globalAlpha = Math.max(0, Math.min(0.86, edgeFade * 0.86));
        fgCtx.fillStyle = c.color;
        fgCtx.fillRect(-c.w * 0.5, -c.h * 0.5, c.w, c.h);
        fgCtx.restore();
      });

      // Diagonal shooting star light streaks
      for (let i = st.streaks.length - 1; i >= 0; i--) {
        const s = st.streaks[i];
        s.life += dt;
        if (s.life >= s.maxLife) {
          st.streaks.splice(i, 1);
          continue;
        }
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const prog = s.life / s.maxLife;
        const alpha = Math.sin(prog * Math.PI) * 0.85;
        const sx = s.x * cw;
        const sy = s.y * ch;
        const tailX = sx - s.vx * 36;
        const tailY = sy - s.vy * 36;
        const sg = fgCtx.createLinearGradient(sx, sy, tailX, tailY);
        sg.addColorStop(0, s.color);
        sg.addColorStop(1, 'rgba(255,255,255,0)');
        fgCtx.save();
        fgCtx.globalAlpha = alpha;
        fgCtx.strokeStyle = sg;
        fgCtx.lineWidth = 2.2;
        fgCtx.lineCap = 'round';
        fgCtx.beginPath();
        fgCtx.moveTo(sx, sy);
        fgCtx.lineTo(tailX, tailY);
        fgCtx.stroke();
        fgCtx.restore();
        drawPodiumStar4(fgCtx, sx, sy, 5.2, '#ffffff', alpha, prog * 6);
      }

      fgCtx.restore();
    }

    rankPodiumFxRaf = requestAnimationFrame(renderRankPodiumFxFrame);
  }

  function startRankPodiumFx() {
    if (currentTab !== 'rank' || !el.rankPodiumStage || el.rankPodiumStage.classList.contains('hidden')) return;
    initRankPodiumFxState();
    if (!rankPodiumTapBound) {
      rankPodiumTapBound = true;
      el.rankPodiumStage.addEventListener('click', (e) => {
        const r = el.rankPodiumStage.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const xn = Math.max(0.08, Math.min(0.92, (e.clientX - r.left) / r.width));
        const yn = Math.max(0.08, Math.min(0.85, (e.clientY - r.top) / r.height));
        spawnRankPodiumFirework(xn, yn, -1, 22);
        try { SFX.click(); } catch {}
      });
    }
    if (!rankPodiumFxRaf) {
      rankPodiumFxState.lastMs = 0;
      rankPodiumFxRaf = requestAnimationFrame(renderRankPodiumFxFrame);
    }
  }

  function renderRankPodium(board, isTrophyMode = false) {
    if (!el.rankPodiumStage) return;
    el.rankPodiumStage.classList.remove('hidden');
    const modeKey = isTrophyMode ? 'comp' : (rankModeTab === 'today_weather' ? 'today' : 'normal');
    el.rankPodiumStage.dataset.podiumMode = modeKey;
    const slotsHtml = [2, 1, 3].map((posRank) => {
      const entry = board[posRank - 1];
      if (!entry) {
        return `
          <div class="podium-slot pos-${posRank} empty">
            <div class="podium-empty-hint">${posRank}위 도전!</div>
          </div>
        `;
      }
      const avInfo = getProfileAvatarInfo(
        {
          avatarCharId: entry.profileCharId || entry.charId,
          avatarSkinId: entry.profileSkinId !== undefined ? entry.profileSkinId : entry.skinId
        },
        entry.charId,
        entry.skinId,
        false
      );
      const nameHtml = renderNameplateHtml(entry.nickname, entry.nameFrame, entry.nameColor, 'md', 'podium-plain-name');
      const eTier = isTrophyMode ? DATA.getCompTier(entry.trophies || 0) : null;
      const chipHtml = isTrophyMode
        ? `<span class="podium-score-chip trophy"><img src="${getTierImgUrl(eTier)}" alt="${eTier.name}" class="podium-tier-ico" />${uiIcon('trophy', 'xs', 'comp-trophy-ico')}${(entry.trophies || 0).toLocaleString('ko-KR')}</span>`
        : `<span class="podium-score-chip">${(entry.score || 0).toLocaleString('ko-KR')}점</span>`;
      return `
        <div class="podium-slot pos-${posRank}">
          <div class="podium-badge-plate">
            ${nameHtml}
            ${chipHtml}
          </div>
          <div class="podium-char-wrap">
            ${posRank === 1 ? '<span class="podium-champ-ring" aria-hidden="true"></span>' : ''}
            <span class="podium-char-aura" aria-hidden="true"></span>
            <span class="podium-sparkle sp1" aria-hidden="true">${PODIUM_SPARKLE_SVG}</span>
            <span class="podium-sparkle sp2" aria-hidden="true">${PODIUM_SPARKLE_SVG}</span>
            <span class="podium-sparkle sp3" aria-hidden="true">${PODIUM_SPARKLE_SVG}</span>
            <span class="podium-sparkle sp4" aria-hidden="true">${PODIUM_SPARKLE_SVG}</span>
            <img src="${avInfo.src}" alt="${escapeNickHtml(entry.nickname)}" class="podium-char-img" style="${avInfo.filter ? `filter:${avInfo.filter};` : ''}" />
          </div>
        </div>
      `;
    }).join('');

    el.rankPodiumStage.innerHTML = `
      <div class="rank-podium-fx-clip bg" aria-hidden="true">
        <canvas class="rank-podium-fx-bg"></canvas>
      </div>
      <div class="rank-podium-inner">
        <img src="assets/ui/rank_podium.png?v=${RANK_ART_VER}" alt="명예의 시상대" class="rank-podium-img" />
        ${slotsHtml}
      </div>
      <div class="rank-podium-fx-clip fg" aria-hidden="true">
        <canvas class="rank-podium-fx-fg"></canvas>
      </div>
    `;
    startRankPodiumFx();
  }

  function getActiveCompPendingMatch() {
    const list = ensurePendingCompMatches().filter((m) => m && !m.claimed);
    return list[0] || null;
  }

  function openActiveCompMatchModal() {
    const m = getActiveCompPendingMatch();
    if (!m) return false;
    if (m.settled) {
      showCompFinalResultModal(m);
    } else {
      activeWaitMatchId = m.id;
      renderCompWaitModal(m);
      if (el.compWaitOverlay) el.compWaitOverlay.classList.remove('hidden');
    }
    return true;
  }

  function updateCompLobbyMatchStateUI() {
    const myTrophies = Math.max(0, Math.floor(save.trophies || 0));
    const tier = DATA.getCompTier(myTrophies);
    const isGoogleLinked = Boolean(ONLINE && save.auth && ONLINE.isRankedProvider(save.auth.provider));
    const activeMatch = getActiveCompPendingMatch();

    const sInfo = DATA.getGameSeasonInfo ? DATA.getGameSeasonInfo() : null;
    renderMyHomePartyOverhead();
    if (sInfo) {
      if (el.compLobbySeasonTag) el.compLobbySeasonTag.textContent = `SEASON ${sInfo.seasonNo}`;
      if (el.compLobbySeasonTimer) el.compLobbySeasonTimer.textContent = sInfo.countdownText;
      if (el.compLobbySettleTimer) el.compLobbySettleTimer.textContent = sInfo.countdownText;
      if (el.homeCompSeasonTimer) el.homeCompSeasonTimer.textContent = sInfo.countdownText;
    }

    const syncHomeCompPlayBtn = (mainTxt, subTxt, stateCls) => {
      if (selectedGameMode !== 'competitive' || !el.btnPlayStart) return;
      const ch = DATA.CHARACTERS[previewCharIdx] || DATA.CHARACTERS[0];
      if (!isCharUnlocked(ch.id)) return;
      el.btnPlayStart.classList.remove('is-locked', 'is-result-ready', 'is-queueing');
      if (stateCls) el.btnPlayStart.classList.add(stateCls);
      if (el.btnPlayLabel) el.btnPlayLabel.textContent = mainTxt;
      if (el.btnPlaySub) el.btnPlaySub.textContent = subTxt;
    };

    if (activeMatch && !activeMatch.settled) {
      const remSec = Math.max(1, Math.ceil((activeMatch.endsAt - Date.now()) / 1000));
      const totalP = (activeMatch.participants || []).length || 8;
      const doneCnt = (activeMatch.participants || []).filter((p) => p.finished).length;
      const totalDur = Math.max(10, Math.round(((activeMatch.endsAt || 0) - (activeMatch.startedAt || 0)) / 1000) || 60);
      const elapsedPct = Math.min(98, Math.max(8, Math.round(((totalDur - remSec) / totalDur) * 100)));

      if (el.btnCompLobbyStart) {
        el.btnCompLobbyStart.classList.add('is-locked');
        el.btnCompLobbyStart.classList.remove('is-result-ready');
      }
      if (el.compLobbyStartMain) el.compLobbyStartMain.textContent = '경기 진행 중';
      if (el.compLobbyStartSub) el.compLobbyStartSub.textContent = `종료까지 ${remSec}초 · 1경기 제한`;
      syncHomeCompPlayBtn('경기 진행 중', `종료까지 ${remSec}초`, 'is-locked');
      if (el.compLobbyLockLabel) el.compLobbyLockLabel.textContent = '경기 종료 전 매칭 불가';
      if (el.compLobbyLockFill) {
        el.compLobbyLockFill.style.width = `${elapsedPct}%`;
        el.compLobbyLockFill.classList.add('locking');
        el.compLobbyLockFill.classList.remove('ready');
      }
      if (el.compLobbyLockVal) el.compLobbyLockVal.textContent = `완료 ${doneCnt}/${totalP} · ${remSec}s`;
      if (el.btnCompStatusCard) {
        el.btnCompStatusCard.classList.add('is-live');
        el.btnCompStatusCard.classList.remove('is-ready');
      }
      if (el.compLobbyProgCur) el.compLobbyProgCur.textContent = '진행 중인 경기';
      if (el.compLobbyProgNext) el.compLobbyProgNext.textContent = `완료 ${doneCnt}/${totalP}명 · ${remSec}s 남음`;
      return;
    }

    if (activeMatch && activeMatch.settled) {
      if (el.btnCompLobbyStart) {
        el.btnCompLobbyStart.classList.remove('is-locked');
        el.btnCompLobbyStart.classList.add('is-result-ready');
      }
      if (el.compLobbyStartMain) el.compLobbyStartMain.textContent = '결과 확인!';
      if (el.compLobbyStartSub) el.compLobbyStartSub.textContent = '경기 종료 · 보상 수령 후 재매칭';
      syncHomeCompPlayBtn('결과 확인!', '보상 수령 후 재매칭', 'is-result-ready');
      if (el.compLobbyLockLabel) el.compLobbyLockLabel.textContent = '결과 확인 후 매칭 가능';
      if (el.compLobbyLockFill) {
        el.compLobbyLockFill.style.width = '100%';
        el.compLobbyLockFill.classList.remove('locking');
        el.compLobbyLockFill.classList.add('ready');
      }
      if (el.compLobbyLockVal) el.compLobbyLockVal.textContent = '결과 도착!';
      if (el.btnCompStatusCard) {
        el.btnCompStatusCard.classList.remove('is-live');
        el.btnCompStatusCard.classList.add('is-ready');
      }
      if (el.compLobbyProgCur) el.compLobbyProgCur.textContent = '경쟁전 결과 도착!';
      if (el.compLobbyProgNext) el.compLobbyProgNext.textContent = '눌러서 순위·트로피 받기';
      return;
    }

    if (compQueueState && !compQueueState.cancelled) {
      const qCnt = (compQueueState.players || []).length || 1;
      const qTotal = compQueueState.totalSlots || (compQueueState.compMode === '2v2' ? 4 : 2);
      const qModeLbl = compQueueState.compMode === '2v2' ? '2대2' : '1대1';
      const qMm = String(Math.floor((compQueueState.waitSec || 0) / 60)).padStart(2, '0');
      const qSs = String((compQueueState.waitSec || 0) % 60).padStart(2, '0');
      if (el.btnCompLobbyStart) {
        el.btnCompLobbyStart.classList.remove('is-locked', 'is-result-ready');
        el.btnCompLobbyStart.classList.add('is-queueing');
      }
      if (el.compLobbyStartMain) {
        el.compLobbyStartMain.textContent = compQueueState.launching ? '매칭 완료!' : `${qModeLbl} 매칭 (${qCnt}/${qTotal})`;
      }
      if (el.compLobbyStartSub) {
        el.compLobbyStartSub.textContent = compQueueState.launching
          ? '곧 경기가 시작됩니다'
          : `${qMm}:${qSs} · 눌러서 현황 보기`;
      }
      syncHomeCompPlayBtn(
        compQueueState.launching ? '매칭 완료!' : `매칭 (${qCnt}/${qTotal})`,
        compQueueState.launching ? '곧 경기 시작!' : `${qModeLbl} · ${qMm}:${qSs}`,
        'is-queueing'
      );
      return;
    }

    const modeSubLbl = selectedCompMode === '2v2' ? '2대2 팀 경쟁전' : '1대1 경쟁전';
    syncHomeCompPlayBtn('플레이', modeSubLbl, '');
    if (el.btnCompLobbyStart) {
      el.btnCompLobbyStart.classList.remove('is-locked', 'is-result-ready', 'is-queueing', 'is-duo-ready', 'is-partner-ready');
    }
    const modeLabel = selectedCompMode === '2v2' ? '2대2' : '1대1';
    const is2v2DuoReady = selectedCompMode === '2v2' && compDuoState.status === 'ready';
    if (is2v2DuoReady && compDuoState.myPlayReady) {
      if (el.btnCompLobbyStart) el.btnCompLobbyStart.classList.add('is-duo-ready');
      if (el.compLobbyStartMain) el.compLobbyStartMain.textContent = '준비 완료!';
      if (el.compLobbyStartSub) el.compLobbyStartSub.textContent = `${compDuoState.partnerNick} PLAY 대기 중 · 취소`;
    } else if (is2v2DuoReady && compDuoState.partnerPlayReady) {
      if (el.btnCompLobbyStart) el.btnCompLobbyStart.classList.add('is-partner-ready');
      if (el.compLobbyStartMain) el.compLobbyStartMain.textContent = 'PLAY!';
      if (el.compLobbyStartSub) el.compLobbyStartSub.textContent = `${compDuoState.partnerNick} 준비 완료! 눌러서 시작`;
    } else {
      if (el.compLobbyStartMain) el.compLobbyStartMain.textContent = 'PLAY!';
      if (el.compLobbyStartSub) {
        el.compLobbyStartSub.textContent = isGoogleLinked
          ? (is2v2DuoReady
            ? `2대2 준비 (모두 PLAY 시 시작)`
            : `${modeLabel} 크로스 플레이`)
          : '계정 연동 전용';
      }
    }
    if (el.compLobbyLockLabel) {
      el.compLobbyLockLabel.textContent = isGoogleLinked ? '1경기씩 매칭 가능' : 'Google 계정 연동 필요';
    }
    if (el.compLobbyLockFill) {
      el.compLobbyLockFill.style.width = isGoogleLinked ? '100%' : '0%';
      el.compLobbyLockFill.classList.remove('locking', 'ready');
    }
    if (el.compLobbyLockVal) {
      el.compLobbyLockVal.textContent = isGoogleLinked ? '1 / 1 준비 완료' : '연동 필요';
    }
    if (el.btnCompStatusCard) {
      el.btnCompStatusCard.classList.remove('is-live', 'is-ready');
    }
    if (el.compLobbyProgCur) el.compLobbyProgCur.textContent = `${tier.name} 티어`;
    if (el.compLobbyProgNext) {
      el.compLobbyProgNext.textContent = tier.next
        ? `${tier.next.name}까지 ${Math.max(0, tier.next.minTrophies - myTrophies).toLocaleString('ko-KR')} 트로피`
        : '최고 티어 달성!';
    }
  }

  let lastCompHeroSrc = '';
  let inspectedCompTierIdx = null;

  function checkAndAwardCompSeasonReward() {
    const sInfo = DATA.getGameSeasonInfo ? DATA.getGameSeasonInfo() : { seasonNo: 1, seasonId: 's1' };
    const curSeasonId = sInfo.seasonId || 's1';
    if (!save.compSeasonId) {
      save.compSeasonId = curSeasonId;
      return;
    }
    if (save.compSeasonId !== curSeasonId) {
      const prevTrophies = Math.max(0, Math.floor(save.trophies || 0));
      const prevTier = DATA.getCompTier(prevTrophies);
      const participated = (save.compSeasonMatches || save.compMatches || 0) > 0;
      const rewardParts = [];

      // 1. Grant previous season's Tier Season-End Reward (Gems + Diamond Chests)
      if (participated) {
        const rw = prevTier && prevTier.seasonReward ? prevTier.seasonReward : { gems: 0, diamondChests: 5 };
        const addGems = Math.max(0, Math.floor(rw.gems || 0));
        const addDia = Math.max(0, Math.floor(rw.diamondChests || 0));
        if (!save.chestBag) save.chestBag = { wood: 0, silver: 0, gold: 0, diamond: 0 };
        save.gems = (save.gems || 0) + addGems;
        save.chestBag.diamond = (save.chestBag.diamond || 0) + addDia;
        if (addGems > 0) rewardParts.push(`보석 ${addGems.toLocaleString('ko-KR')}개`);
        if (addDia > 0) rewardParts.push(`다이아 상자 ${addDia.toLocaleString('ko-KR')}개`);
      }

      // 2. Soft-reset competitive tier:
      //    - Grand Master / Champion -> strictly Master 5 (7,500)
      //    - All other tiers -> drop 5 sub-tiers (minimum Bronze 5 = 0)
      const resetTrophies = DATA.getCompSeasonResetTrophies
        ? DATA.getCompSeasonResetTrophies(prevTrophies)
        : 0;
      const resetTier = DATA.getCompTier(resetTrophies);
      save.trophies = resetTrophies;
      save.compSeasonId = curSeasonId;
      save.compSeasonMatches = 0;

      // 3. Synchronize Season Pass rollover on the exact same 60-day boundary!
      ensureSeasonPass();
      persistSave(true);
      syncMyTrophyProfile();
      refreshAllMenus();

      if (rewardParts.length > 0) {
        showToast(`SEASON ${sInfo.seasonNo} 시작! [${prevTier.name}] 시즌 보상(${rewardParts.join(' · ')}) 지급 · 배치: ${resetTier.name}`);
      } else {
        showToast(`SEASON ${sInfo.seasonNo}이 시작되었습니다! 시작 티어: ${resetTier.name}`);
      }
    }
  }

  function renderCompSeasonRewardDetail(majorIdx) {
    const tiers = DATA.COMP_TIERS || [];
    if (!tiers.length || !el.compSeasonRewardCard) return;
    const idx = Math.max(0, Math.min(tiers.length - 1, Math.floor(majorIdx || 0)));
    const t = tiers[idx];
    const myTier = DATA.getCompTier(Math.max(0, Math.floor(save.trophies || 0)));
    const isCurrent = idx === myTier.index;
    const isReached = idx <= myTier.index;
    const rw = t.seasonReward || { gems: 0, diamondChests: 5 };
    const deltas = t.trophyDeltas || DATA.COMP_TROPHY_DELTAS;
    const winDelta = Number.isFinite(t.winDelta) ? t.winDelta : (deltas[0] || 30);
    const lossDelta = Number.isFinite(t.lossDelta) ? t.lossDelta : (deltas[deltas.length - 1] || -26);
    const divSpan = DATA.COMP_DIV_STEP || 300;
    const majorSpan = divSpan * (DATA.COMP_DIVS_PER_TIER || 5);
    const rangeEnd = idx < tiers.length - 1 ? (t.minTrophies + majorSpan - 1) : null;
    const rangeTxt = rangeEnd !== null
      ? `${t.minTrophies.toLocaleString('ko-KR')} ~ ${rangeEnd.toLocaleString('ko-KR')} 트로피`
      : `${t.minTrophies.toLocaleString('ko-KR')}+ 트로피`;

    if (el.compRewSelectedStatus) {
      el.compRewSelectedStatus.textContent = isCurrent
        ? `현재 내 티어 (${myTier.name})`
        : (isReached ? `${t.name} 달성 완료` : `${t.name} 달성 시 보상`);
      el.compRewSelectedStatus.style.color = isCurrent ? '#ffe866' : t.color;
    }

    const gemTileHtml = rw.gems > 0
      ? `
        <div class="comp-sr-item gems">
          <img src="assets/icons/ico_gem.svg?v=20261121hd138" alt="보석" class="comp-sr-item-ico" />
          <div class="comp-sr-item-txt">
            <span>보석</span>
            <strong>${rw.gems.toLocaleString('ko-KR')}개</strong>
          </div>
        </div>
      `
      : '';

    const chestTileHtml = `
      <div class="comp-sr-item diamond">
        <img src="assets/chests/chest_diamond_0.png" alt="다이아 상자" class="comp-sr-item-ico" />
        <div class="comp-sr-item-txt">
          <span>다이아 상자</span>
          <strong>${(rw.diamondChests || 0).toLocaleString('ko-KR')}개</strong>
        </div>
      </div>
    `;

    el.compSeasonRewardCard.style.setProperty('--tcol', t.color);
    el.compSeasonRewardCard.innerHTML = `
      <div class="comp-sr-top">
        <div class="comp-sr-emblem-box">
          <img src="${getTierImgUrl(t)}" alt="${t.name}" class="comp-sr-emblem" />
        </div>
        <div class="comp-sr-head-meta">
          <div class="comp-sr-title-row">
            <strong class="comp-sr-tier-name" style="color:${t.color}">${t.name}</strong>
            <span class="comp-sr-div-pill">${t.name} 5 → ${t.name} 1</span>
          </div>
          <div class="comp-sr-range">${rangeTxt} · 세부티어당 ${divSpan}</div>
          <div class="comp-sr-deltas">
            <span class="up">1대1·2대2 승리 +${winDelta}</span>
            <span class="dn">패배 ${lossDelta} · 무승부 0</span>
          </div>
        </div>
      </div>
      <div class="comp-sr-rewards-grid${rw.gems > 0 ? ' two' : ' one'}">
        ${gemTileHtml}
        ${chestTileHtml}
      </div>
    `;
  }

  function renderCompTierRoadmap() {
    if (!el.compTierRoadmap || !Array.isArray(DATA.COMP_TIERS)) return;
    const myTrophies = Math.max(0, Math.floor(save.trophies || 0));
    const tier = DATA.getCompTier(myTrophies);
    if (inspectedCompTierIdx === null || inspectedCompTierIdx < 0 || inspectedCompTierIdx >= DATA.COMP_TIERS.length) {
      inspectedCompTierIdx = tier.index;
    }
    el.compTierRoadmap.innerHTML = DATA.COMP_TIERS.map((t, idx) => {
      const isCurrent = idx === tier.index;
      const isUnlocked = idx <= tier.index;
      const isInspected = idx === inspectedCompTierIdx;
      return `
        <button type="button" class="comp-road-node${isCurrent ? ' current' : ''}${isUnlocked ? ' unlocked' : ' locked'}${isInspected ? ' inspected' : ''}" data-tier-idx="${idx}" style="--tcol:${t.color}" title="${t.name} 시즌 종료 보상 보기">
          <img src="${getTierImgUrl(t)}" alt="${t.name}" class="comp-road-ico" />
          <span class="comp-road-name">${t.name}</span>
          <span class="comp-road-min">${t.minTrophies.toLocaleString('ko-KR')}</span>
        </button>
      `;
    }).join('');

    el.compTierRoadmap.querySelectorAll('.comp-road-node').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-tier-idx'));
        if (!Number.isFinite(idx)) return;
        SFX.click();
        inspectedCompTierIdx = idx;
        renderCompTierRoadmap();
      });
    });

    renderCompSeasonRewardDetail(inspectedCompTierIdx);
  }

  function renderCompetitiveLobby() {
    const myTrophies = Math.max(0, Math.floor(save.trophies || 0));
    const tier = DATA.getCompTier(myTrophies);
    const ch = getCharDef(save.selectedChar);
    const skin = getEquippedSkin(ch.id);

    if (el.compLobbyTitle) el.compLobbyTitle.textContent = `트로피 경기: ${tier.name}`;
    if (el.compLobbyGems) el.compLobbyGems.textContent = (save.gems || 0).toLocaleString('ko-KR');
    if (el.compLobbyGold) el.compLobbyGold.textContent = (save.gold || 0).toLocaleString('ko-KR');
    if (el.compLobbyEmblemWrap) el.compLobbyEmblemWrap.style.setProperty('--tier-color', tier.color);
    if (el.compLobbyTierImg) {
      el.compLobbyTierImg.src = getTierImgUrl(tier);
      el.compLobbyTierImg.alt = tier.name;
    }
    if (el.compStatusTierImg) {
      el.compStatusTierImg.src = getTierImgUrl(tier);
      el.compStatusTierImg.alt = tier.name;
    }
    if (el.compLobbyTierName) {
      el.compLobbyTierName.textContent = tier.name;
      el.compLobbyTierName.style.color = tier.color;
    }
    if (el.compOwTrophyBig) {
      el.compOwTrophyBig.textContent = myTrophies.toLocaleString('ko-KR');
    }
    if (el.compOwCurIco) {
      el.compOwCurIco.src = getTierImgUrl(tier);
      el.compOwCurIco.alt = tier.name;
    }
    if (el.compOwCurLabel) el.compOwCurLabel.textContent = tier.name;
    const pctNum = Math.max(0, Math.min(100, Math.round(tier.progressPct || 0)));
    if (el.compOwPct) {
      el.compOwPct.textContent = tier.next ? `${pctNum}%` : 'MAX';
      el.compOwPct.style.color = tier.color;
    }
    if (el.compOwNextLabel) {
      el.compOwNextLabel.textContent = tier.next ? tier.next.name : '챔피언 1';
    }
    if (el.compOwNextIco) {
      const nextT = tier.next || tier;
      el.compOwNextIco.src = getTierImgUrl(nextT);
      el.compOwNextIco.alt = nextT.name;
    }
    if (el.compLobbyTrophyVal) {
      el.compLobbyTrophyVal.textContent = tier.next
        ? `${(tier.inDivTrophies || 0).toLocaleString('ko-KR')} / ${tier.divSpan || 300}`
        : `${myTrophies.toLocaleString('ko-KR')} MAX`;
    }
    if (el.compLobbyProgFill) {
      el.compLobbyProgFill.style.width = `${tier.next ? pctNum : 100}%`;
      el.compLobbyProgFill.style.background = `linear-gradient(90deg, ${tier.color}, #ffe866)`;
    }
    if (el.compOwRemainTxt) {
      el.compOwRemainTxt.textContent = tier.next
        ? `${tier.next.name} 승급까지 ${Math.max(0, (tier.divSpan || 300) - (tier.inDivTrophies || 0)).toLocaleString('ko-KR')} 트로피 남음`
        : '최고 티어 챔피언 1 달성!';
    }

    // 8-Tier Emblem Roadmap (Bronze ~ Champion inside #comp-rewards-overlay, all clickable!)
    renderCompTierRoadmap();
    renderCompModeAndDuoUI();

    // Scenic Running Character Showcase
    if (el.compLobbyCharPerk) el.compLobbyCharPerk.textContent = ch.perkLabel || ch.tierLabel || '특화 러너';
    if (el.compLobbyCharName) el.compLobbyCharName.textContent = skin ? `${ch.name} · ${skin.name}` : ch.name;
    if (el.compLobbyHeroImg) {
      const anim = getCharAnimSpec(ch, skin);
      const charSprVer = getCharSpriteVer(anim.skin);
      const initSrc = `assets/chars/${anim.skin}_run_0.png?v=${charSprVer}`;
      const readySrc = getPreloadedHomeHeroSrc(initSrc, skin) || initSrc;
      lastCompHeroSrc = readySrc;
      el.compLobbyHeroImg.src = readySrc;
      el.compLobbyHeroImg.style.filter = getSkinFilter(skin);
    }
    if (el.compLobbyHeroAura) {
      const hasAura = Boolean(skin && skin.customAuraPrefix);
      el.compLobbyHeroAura.classList.toggle('hidden', !hasAura);
      if (hasAura) {
        const charSprVer = getCharSpriteVer(getCharAnimSpec(ch, skin).skin);
        el.compLobbyHeroAura.src = `assets/chars/${skin.customAuraPrefix}_0.png?v=${charSprVer}`;
      }
    }
    if (el.compLobbyStatWins) el.compLobbyStatWins.textContent = `${save.compWins || 0}승`;
    if (el.compLobbyStatMatches) el.compLobbyStatMatches.textContent = `${save.compMatches || 0}전`;
    if (el.compLobbyStatBest) el.compLobbyStatBest.textContent = `${(save.compBestScore || 0).toLocaleString('ko-KR')}점`;

    updateCompLobbyMatchStateUI();
  }

  function openCompRewardsModal() {
    SFX.click();
    const myTier = DATA.getCompTier(Math.max(0, Math.floor(save.trophies || 0)));
    inspectedCompTierIdx = myTier.index;
    renderCompTierRoadmap();
    openOverlayChewy(el.compRewardsOverlay);
  }

  function closeCompRewardsModal() {
    closeOverlayChewy(el.compRewardsOverlay);
  }

  // In-Tab Competitive Character & Skin Quick Picker (Stays inside #view-comp!)
  function openCompCharModal() {
    SFX.click();
    renderCompCharModal();
    openOverlayChewy(el.compCharOverlay);
  }

  function closeCompCharModal() {
    closeOverlayChewy(el.compCharOverlay);
  }

  function renderCompCharModal() {
    if (!el.compCharGrid) return;
    el.compCharGrid.innerHTML = '';
    const chars = DATA.CHARACTERS || [];
    chars.forEach((ch, idx) => {
      const unlocked = isCharUnlocked(ch.id);
      const selected = save.selectedChar === ch.id;
      const eqSkin = getEquippedSkin(ch.id);
      const skinRarCls = eqSkin && eqSkin.rarity ? `skin-rar-${eqSkin.rarity}` : 'skin-rar-default';
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `comp-pick-card${selected ? ' selected' : ''}${unlocked ? '' : ' locked'}`;
      card.innerHTML = `
        <div class="comp-pick-av-box ${skinRarCls}">
          <img src="${getSkinAvatar(ch, eqSkin)}" alt="${ch.name}" class="comp-pick-av" style="${getSkinFilter(eqSkin) && getSkinFilter(eqSkin) !== 'none' ? `filter:${getSkinFilter(eqSkin)};` : ''}" />
          ${selected ? '<span class="comp-pick-badge on">출전</span>' : (!unlocked ? '<span class="comp-pick-badge lock">잠금</span>' : '')}
        </div>
        <div class="comp-pick-name">${ch.name}</div>
        <div class="comp-pick-sub">${eqSkin ? eqSkin.name : (ch.tierLabel || '기본')}</div>
      `;
      card.addEventListener('click', () => {
        if (!unlocked) {
          SFX.hit();
          showToast(`${ch.name} 캐릭터는 캐릭터 탭에서 20,000G 또는 300 보석으로 해금해 주세요.`);
          return;
        }
        SFX.click();
        save.selectedChar = ch.id;
        previewCharIdx = idx;
        persistSave();
        renderCompetitiveLobby();
        renderProfileUI();
        renderCompCharModal();
        if (compDuoState.status === 'ready' || compDuoState.status === 'inviting') {
          syncCompDuoNow();
        }
      });
      el.compCharGrid.appendChild(card);
    });

    // Owned skins quick strip for the currently selected character
    if (el.compCharSkinRow) {
      const curCh = getCharDef(save.selectedChar);
      const curEqSkin = getEquippedSkin(curCh.id);
      const allSkins = DATA.getSkinsForChar ? DATA.getSkinsForChar(curCh.id) : [];
      const unlockedSet = new Set(Array.isArray(save.unlockedSkins) ? save.unlockedSkins : []);
      if (curEqSkin && curEqSkin.id) unlockedSet.add(curEqSkin.id);
      const rarRank = { mythic: 4, legendary: 3, epic: 2, rare: 1 };
      const ownedSkins = allSkins
        .filter((s) => unlockedSet.has(s.id))
        .sort((a, b) => (rarRank[b.rarity] || 0) - (rarRank[a.rarity] || 0));
      if (el.compSkinsLabel) el.compSkinsLabel.textContent = `${curCh.name} 스킨`;
      if (el.compSkinsCount) el.compSkinsCount.textContent = `보유 ${ownedSkins.length}/${allSkins.length}`;
      el.compCharSkinRow.innerHTML = '';

      const makeSkinBtn = (sk) => {
        const isEq = sk ? (curEqSkin && curEqSkin.id === sk.id) : !curEqSkin;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `comp-skin-chip${isEq ? ' active' : ''}${sk ? ` rar-${sk.rarity}` : ' rar-default'}`;
        const avSrc = getSkinAvatar(curCh, sk);
        const flt = getSkinFilter(sk);
        btn.innerHTML = `
          <img src="${avSrc}" alt="" class="comp-skin-chip-av" style="${flt && flt !== 'none' ? `filter:${flt};` : ''}" />
          <span>${sk ? sk.name : '기본 스킨'}</span>
        `;
        btn.addEventListener('click', () => {
          SFX.click();
          if (!save.equippedSkins) save.equippedSkins = {};
          if (sk) {
            save.equippedSkins[curCh.id] = sk.id;
          } else {
            delete save.equippedSkins[curCh.id];
          }
          persistSave();
          renderCompetitiveLobby();
          renderProfileUI();
          renderCharList();
          renderCompCharModal();
          if (compDuoState.status === 'ready' || compDuoState.status === 'inviting') {
            syncCompDuoNow();
          }
        });
        return btn;
      };

      el.compCharSkinRow.appendChild(makeSkinBtn(null));
      ownedSkins.forEach((sk) => el.compCharSkinRow.appendChild(makeSkinBtn(sk)));
    }
  }

  // In-Tab Competitive Trophy Ranking Modal (Stays inside #view-comp!)
  let compRkModalSeq = 0;
  function openCompRankModal() {
    SFX.click();
    openOverlayChewy(el.compRankOverlay);
    renderCompRankModal();
  }

  function closeCompRankModal() {
    closeOverlayChewy(el.compRankOverlay);
  }

  async function renderCompRankModal() {
    const seq = ++compRkModalSeq;
    const myChar = getCharDef(save.selectedChar);
    const mySkin = getEquippedSkin(myChar.id);
    const myAuth = save.auth || { provider: 'guest', uid: 'guest_local', nickname: '게스트' };
    const myUid = myAuth.uid || 'guest_local';
    const myTrophies = Math.max(0, Math.floor(save.trophies || 0));
    const myTier = DATA.getCompTier(myTrophies);

    if (el.compRkModalList && !el.compRkModalList.children.length) {
      el.compRkModalList.innerHTML = '<div class="comp-rk-loading">트로피 랭킹 불러오는 중...</div>';
    }

    let tRes = { board: [], syncedOnline: false };
    if (ONLINE && ONLINE.fetchTrophyBoard) {
      try {
        const fetched = await ONLINE.fetchTrophyBoard(myUid);
        if (fetched) tRes = fetched;
      } catch {}
    }
    if (seq !== compRkModalSeq) return;

    let tBoard = (tRes.board || []).slice();
    if (ONLINE && ONLINE.isRankedProvider && ONLINE.isRankedProvider(myAuth.provider)) {
      const myLiveRow = {
        uid: myUid,
        nickname: myAuth.nickname || `나 (${myChar.name})`,
        provider: myAuth.provider || 'guest',
        charId: myChar.id,
        skinId: mySkin ? mySkin.id : null,
        ...buildMyBoardProfileMeta(myChar, mySkin),
        trophies: myTrophies,
        wins: save.compWins || 0,
        matches: save.compMatches || 0,
        bestCompScore: save.compBestScore || 0,
        bestScore: save.bestScore || 0,
        isMe: true
      };
      const exIdx = tBoard.findIndex((r) => r.isMe || r.uid === myUid);
      if (exIdx >= 0) tBoard[exIdx] = { ...tBoard[exIdx], ...myLiveRow };
      else tBoard.push(myLiveRow);
      tBoard.sort(
        (a, b) =>
          (b.trophies - a.trophies)
          || ((b.wins || 0) - (a.wins || 0))
          || ((b.bestCompScore || 0) - (a.bestCompScore || 0))
          || ((b.bestScore || 0) - (a.bestScore || 0))
      );
      tBoard = tBoard.map((e, i) => ({ ...e, rank: i + 1 }));
    }

    if (el.compRkLivePill) {
      if (tRes.syncedOnline) {
        el.compRkLivePill.className = 'rank-live-pill';
        el.compRkLivePill.innerHTML = '<span class="live-dot"></span>LIVE';
      } else {
        el.compRkLivePill.className = 'rank-live-pill local';
        el.compRkLivePill.innerHTML = '로컬';
      }
    }

    const myEntry = tBoard.find((r) => r.isMe);
    if (el.compRkMyBar) {
      el.compRkMyBar.innerHTML = `
        <img src="${getTierImgUrl(myTier)}" alt="${myTier.name}" class="comp-res-tier-img" />
        <div class="comp-rk-my-meta">
          <div class="comp-rk-my-top">
            <span>내 순위 <strong>${myEntry ? `${myEntry.rank}위` : '미참여'}</strong></span>
            <span class="comp-tier-badge" style="color:${myTier.color};border-color:${myTier.color}">${myTier.name}</span>
          </div>
          <div class="comp-rk-my-sub">${uiIcon('trophy', 'xs', 'comp-trophy-ico')} ${myTrophies.toLocaleString('ko-KR')} 트로피 · ${save.compWins || 0}승 / ${save.compMatches || 0}전</div>
        </div>
      `;
    }

    if (!el.compRkModalList) return;
    el.compRkModalList.innerHTML = '';
    if (tBoard.length === 0) {
      el.compRkModalList.innerHTML = '<div class="comp-rk-loading">아직 트로피 기록이 없습니다. 매칭을 시작해 첫 순위에 올라 보세요!</div>';
      return;
    }

    tBoard.forEach((entry) => {
      const rank = entry.rank;
      const avInfo = getProfileAvatarInfo(
        {
          avatarCharId: entry.profileCharId || entry.charId,
          avatarSkinId: entry.profileSkinId !== undefined ? entry.profileSkinId : entry.skinId
        },
        entry.charId,
        entry.skinId,
        false
      );
      const eTier = DATA.getCompTier(entry.trophies || 0);
      const topClass = rank === 1 ? ' top1' : (rank === 2 ? ' top2' : (rank === 3 ? ' top3' : ''));
      const rowNameHtml = renderNameplateHtml(entry.nickname, entry.nameFrame, entry.nameColor, 'sm');
      const row = document.createElement('div');
      row.className = `rank-row comp-trophy-row${topClass}${entry.isMe ? ' me' : ''}`;
      const subLine = (entry.matches || 0) > 0
        ? `${entry.wins || 0}승 / ${entry.matches || 0}전 · 최고 ${(entry.bestCompScore || 0).toLocaleString('ko-KR')}점`
        : ((entry.bestScore || 0) > 0
          ? `최고 점수 ${(entry.bestScore || 0).toLocaleString('ko-KR')}점`
          : `${eTier.name} 티어`);
      row.innerHTML = `
        <div class="rank-medal">${rank}</div>
        <img src="${avInfo.src}" alt="" class="rank-row-avatar" style="${avInfo.filter ? `filter:${avInfo.filter};` : ''}" />
        <img src="${getTierImgUrl(eTier)}" alt="${eTier.name}" class="rank-row-tier-img" />
        <div class="rank-row-info">
          <div class="rank-row-name">
            <span class="comp-row-tier" style="color:${eTier.color};border-color:${eTier.color}">${eTier.name}</span>
            ${rowNameHtml}
            ${entry.isMe ? '<span class="item-badge equipped">ME</span>' : ''}
          </div>
          <div class="rank-row-sub">${subLine}</div>
        </div>
        <div class="rank-row-score comp-trophy-score"><div class="comp-trophy-val">${uiIcon('trophy', 'sm', 'comp-trophy-ico')}${(entry.trophies || 0).toLocaleString('ko-KR')}</div><span>트로피</span></div>
      `;
      el.compRkModalList.appendChild(row);
    });
  }

  async function syncMyTrophyProfile(opts = {}) {
    if (!ONLINE || !ONLINE.submitTrophyProfile) return;
    const myAuth = save.auth || { provider: 'guest', uid: 'guest_local', nickname: '게스트' };
    const myChar = getCharDef(save.selectedChar);
    const mySkin = getEquippedSkin(myChar.id);
    const uid = myAuth.uid || 'guest_local';
    const nickname = myAuth.nickname || `러너 (${myChar.name})`;
    try {
      await ONLINE.submitTrophyProfile({
        uid,
        nickname,
        provider: myAuth.provider || 'guest',
        charId: myChar.id,
        skinId: mySkin ? mySkin.id : null,
        ...buildMyBoardProfileMeta(myChar, mySkin),
        trophies: Math.max(0, Math.floor(save.trophies || 0)),
        wins: Math.max(0, Math.floor(save.compWins || 0)),
        matches: Math.max(0, Math.floor(save.compMatches || 0)),
        bestCompScore: Math.max(0, Math.floor(save.compBestScore || 0)),
        bestScore: Math.max(0, Math.floor(save.bestScore || 0))
      });
      if (!opts || !opts.skipFriendSync) {
        await syncMyFriendProfile({ silent: true });
      }
    } catch {}
  }

  // ===================== 8-PLAYER COMPETITIVE TROPHY RACE ENGINE =====================
  const COMP_RIVAL_NAMES = [
    '비구름', '소나기러너', '한강산책', '단풍잎', '하늘빛', '우산장인',
    '겨울바람', '봄날햇살', '새벽이슬', '태풍경보', '구름타기', '서울러너',
    '바람개비', '눈꽃송이', '장마전선', '별빛산책', '초코우유', '민트바람',
    '은하수', '노을빛', '햇살가득', '청명하늘', '안개꽃', '무지개다리',
    '빗방울', '여우비', '찬바람', '따뜻한차'
  ];
  let selectedCompMode = '1v1'; // '1v1' | '2v2' (트로피·티어 완전 공유!)
  let lastCompPartnerHeroSrc = '';
  let lastCompDuoPollAt = 0;
  let compDuoState = {
    status: 'idle', // 'idle' | 'inviting' | 'ready'
    partnerUid: '',
    partnerNick: '',
    partnerCharId: 'umbrella_master',
    partnerSkinId: null,
    partnerTrophies: 0,
    partyId: '',
    myPlayReady: false,
    partnerPlayReady: false,
    myChatMsgs: [],
    partnerChatMsgs: [],
    chatOpen: false,
    unreadChatCount: 0,
    seenChatIds: new Set(),
    bubbleTimer: null,
    incomingInvite: null // { uid, nickname, charId, skinId, trophies, partyId }
  };
  let compQueueState = null;

  function getCompDuoPublishStatus(overrideStatus = null) {
    if (overrideStatus) return overrideStatus;
    if (compQueueState && !compQueueState.cancelled && compQueueState.compMode === '2v2') return 'queueing';
    if (compDuoState.status === 'ready' && compDuoState.myPlayReady) return 'play_ready';
    return compDuoState.status || 'idle';
  }

  function syncCompDuoNow(overrideStatus = null, extraOpts = {}) {
    if (!ONLINE || !ONLINE.publishCompDuoState || !isMyAccountLinkedForFriends()) return Promise.resolve({ ok: false });
    const st = getCompDuoPublishStatus(overrideStatus);
    const keepalive = Boolean(extraOpts && extraOpts.keepalive);
    return ONLINE.publishCompDuoState(buildMyCompBasicMeta(), {
      status: st,
      targetUid: st === 'idle' ? '' : compDuoState.partnerUid,
      partyId: st === 'idle' ? '' : compDuoState.partyId,
      chatMsgs: st === 'idle' ? [] : compDuoState.myChatMsgs,
      keepalive
    }).catch(() => ({ ok: false }));
  }

  function clearPartnerSpeechBubble() {
    if (compDuoState.bubbleTimer) {
      clearTimeout(compDuoState.bubbleTimer);
      compDuoState.bubbleTimer = null;
    }
    if (el.compPartnerChatBubble) {
      el.compPartnerChatBubble.classList.add('hidden');
      el.compPartnerChatBubble.textContent = '';
    }
    if (el.homePartnerChatBubble) {
      el.homePartnerChatBubble.classList.add('hidden');
      el.homePartnerChatBubble.textContent = '';
    }
    if (compDuoState.myBubbleTimer) {
      clearTimeout(compDuoState.myBubbleTimer);
      compDuoState.myBubbleTimer = null;
    }
    if (el.compMeChatBubble) {
      el.compMeChatBubble.classList.add('hidden');
      el.compMeChatBubble.textContent = '';
    }
    if (el.homeMeChatBubble) {
      el.homeMeChatBubble.classList.add('hidden');
      el.homeMeChatBubble.textContent = '';
    }
  }

  function showMySpeechBubble(msgText) {
    if (!msgText) return;
    if (compDuoState.myBubbleTimer) clearTimeout(compDuoState.myBubbleTimer);
    if (el.compMeChatBubble) {
      el.compMeChatBubble.textContent = msgText;
      el.compMeChatBubble.classList.remove('hidden');
    }
    if (el.homeMeChatBubble && selectedGameMode === 'competitive' && selectedCompMode === '2v2') {
      el.homeMeChatBubble.textContent = msgText;
      el.homeMeChatBubble.classList.remove('hidden');
      el.homeMeChatBubble.style.animation = 'none';
      void el.homeMeChatBubble.offsetWidth;
      el.homeMeChatBubble.style.animation = '';
    }
    compDuoState.myBubbleTimer = setTimeout(() => {
      compDuoState.myBubbleTimer = null;
      if (el.compMeChatBubble) el.compMeChatBubble.classList.add('hidden');
      if (el.homeMeChatBubble) el.homeMeChatBubble.classList.add('hidden');
    }, 4500);
  }

  function showPartnerSpeechBubble(msgText) {
    if (!msgText) return;
    if (compDuoState.bubbleTimer) clearTimeout(compDuoState.bubbleTimer);
    if (el.compPartnerChatBubble) {
      el.compPartnerChatBubble.textContent = msgText;
      el.compPartnerChatBubble.classList.remove('hidden');
    }
    if (el.homePartnerChatBubble && selectedGameMode === 'competitive' && selectedCompMode === '2v2') {
      el.homePartnerChatBubble.textContent = msgText;
      el.homePartnerChatBubble.classList.remove('hidden');
      el.homePartnerChatBubble.style.animation = 'none';
      void el.homePartnerChatBubble.offsetWidth;
      el.homePartnerChatBubble.style.animation = '';
    }
    compDuoState.bubbleTimer = setTimeout(() => {
      compDuoState.bubbleTimer = null;
      if (el.compPartnerChatBubble) el.compPartnerChatBubble.classList.add('hidden');
      if (el.homePartnerChatBubble) el.homePartnerChatBubble.classList.add('hidden');
    }, 5000);
  }

  function renderCompDuoChatUI() {
    const isReadyParty = selectedCompMode === '2v2' && compDuoState.status === 'ready';
    if (el.btnCompDuoChat) {
      el.btnCompDuoChat.classList.toggle('hidden', !isReadyParty);
      el.btnCompDuoChat.classList.toggle('active', Boolean(compDuoState.chatOpen && isReadyParty));
    }
    if (el.compDuoChatBadge) {
      const cnt = Math.max(0, compDuoState.unreadChatCount || 0);
      el.compDuoChatBadge.classList.toggle('hidden', cnt <= 0 || compDuoState.chatOpen || !isReadyParty);
      if (cnt > 0) el.compDuoChatBadge.textContent = cnt > 9 ? '9+' : String(cnt);
    }
    if (el.btnHomeCompChatBubble) {
      el.btnHomeCompChatBubble.classList.toggle('hidden', !isReadyParty);
      el.btnHomeCompChatBubble.classList.toggle('active', Boolean(compDuoState.chatOpen && isReadyParty));
    }
    if (el.homeCompChatBubbleBadge) {
      const cnt = Math.max(0, compDuoState.unreadChatCount || 0);
      el.homeCompChatBubbleBadge.classList.toggle('hidden', cnt <= 0 || compDuoState.chatOpen || !isReadyParty);
      if (cnt > 0) el.homeCompChatBubbleBadge.textContent = cnt > 9 ? '9+' : String(cnt);
    }
    if (el.compDuoChatDrawer) {
      const showDrawer = Boolean(isReadyParty && compDuoState.chatOpen);
      if (showDrawer) openOverlayChewy(el.compDuoChatDrawer);
      else closeOverlayChewy(el.compDuoChatDrawer);
    }
    if (el.compChatPartnerTitle) {
      el.compChatPartnerTitle.textContent = compDuoState.partnerNick
        ? `2대2 채팅 · ${compDuoState.partnerNick}`
        : '2대2 파티 채팅';
    }
    if (!el.compChatMessages) return;

    const merged = [];
    const seen = new Set();
    (compDuoState.myChatMsgs || []).forEach((m) => {
      if (!m || !m.id || seen.has(m.id)) return;
      seen.add(m.id);
      merged.push({ ...m, isMe: true, sender: (save.auth && save.auth.nickname) || '나' });
    });
    (compDuoState.partnerChatMsgs || []).forEach((m) => {
      if (!m || !m.id || seen.has(m.id)) return;
      seen.add(m.id);
      merged.push({ ...m, isMe: false, sender: compDuoState.partnerNick || '팀원' });
    });
    merged.sort((a, b) => (a.t - b.t) || String(a.id).localeCompare(String(b.id)));

    if (!merged.length) {
      el.compChatMessages.innerHTML = '<div class="comp-chat-empty">팀원과 대화를 나누고 모두 PLAY!를 눌러 매칭을 시작해 보세요.</div>';
      return;
    }

    el.compChatMessages.innerHTML = merged.map((msg) => {
      const dtObj = new Date(msg.t || Date.now());
      const hh = String(dtObj.getHours()).padStart(2, '0');
      const mm = String(dtObj.getMinutes()).padStart(2, '0');
      return `
        <div class="comp-chat-item${msg.isMe ? ' me' : ' partner'}">
          ${msg.isMe ? '' : `<span class="comp-chat-sender">${escapeNickHtml(msg.sender)}</span>`}
          <div class="comp-chat-bubble-row">
            <span class="comp-chat-bubble">${escapeNickHtml(msg.m)}</span>
            <span class="comp-chat-time">${hh}:${mm}</span>
          </div>
        </div>
      `;
    }).join('');
    el.compChatMessages.scrollTop = el.compChatMessages.scrollHeight;
  }

  function openCompDuoChat() {
    if (compDuoState.status !== 'ready') return;
    SFX.click();
    compDuoState.chatOpen = true;
    compDuoState.unreadChatCount = 0;
    clearPartnerSpeechBubble();
    renderCompDuoChatUI();
    if (el.compChatInput) {
      setTimeout(() => { try { el.compChatInput.focus(); } catch {} }, 60);
    }
  }

  function closeCompDuoChat() {
    compDuoState.chatOpen = false;
    renderCompDuoChatUI();
  }

  function toggleCompDuoChat() {
    if (compDuoState.chatOpen) {
      SFX.click();
      closeCompDuoChat();
    } else {
      openCompDuoChat();
    }
  }

  async function sendCompDuoChatMessage(rawText) {
    if (compDuoState.status !== 'ready' || !compDuoState.partyId) return;
    const text = String(rawText || '').trim().replace(/[<>\x00-\x1f\x7f]/g, '').slice(0, 60);
    if (!text) return;
    const myUid = getMyFriendUid() || 'me';
    const nowTs = (ONLINE && ONLINE.getCompServerNow) ? ONLINE.getCompServerNow() : Date.now();
    const msg = {
      id: `${myUid.slice(0, 6)}_${nowTs}_${Math.floor(Math.random() * 999)}`,
      t: nowTs,
      m: text
    };
    compDuoState.myChatMsgs = [...(compDuoState.myChatMsgs || []), msg].slice(-16);
    compDuoState.seenChatIds.add(msg.id);
    if (el.compChatInput) el.compChatInput.value = '';
    SFX.click();
    showMySpeechBubble(text);
    renderCompDuoChatUI();
    await syncCompDuoNow();
  }

  function buildMyCompBasicMeta() {
    const myAuth = save.auth || { provider: 'guest', uid: '', nickname: '게스트' };
    const myChar = getCharDef(save.selectedChar);
    const mySkin = getEquippedSkin(myChar.id);
    const myProfMeta = buildMyBoardProfileMeta(myChar, mySkin);
    const myPlat = (ONLINE && ONLINE.detectClientPlatform) ? ONLINE.detectClientPlatform() : { id: 'pc', label: 'PC' };
    return {
      uid: String(myAuth.uid || ''),
      provider: myAuth.provider || 'guest',
      nickname: myAuth.nickname || `나 (${myChar.name})`,
      charId: myChar.id,
      skinId: mySkin ? mySkin.id : null,
      profileCharId: myProfMeta.profileCharId,
      profileSkinId: myProfMeta.profileSkinId,
      trophies: Math.max(0, Math.floor(save.trophies || 0)),
      platform: myPlat
    };
  }

  // Apple Liquid Glass Damped-Spring Sliding Lens Controller for 1v1 <-> 2v2 Toggle
  const homeCompLiquidToggle = {
    pos: 0,           // 0 = 1v1, 1 = 2v2
    vel: 0,
    targetPos: 0,
    swell: 0,         // 0 = resting original gold pill, 1 = lifted liquid-glass droplet lens
    swellVel: 0,
    targetSwell: 0,
    tapHoldUntil: 0,
    dragging: false,
    moved: false,
    pointerId: null,
    downX: 0,
    suppressClick: false,
    rafId: 0,
    lastTs: 0,
    initialized: false
  };

  function paintHomeCompLiquidThumb() {
    const toggleEl = el.homeCompModeToggle;
    const thumbEl = el.homeCompModeThumb;
    const b1 = el.btnHomeComp1v1;
    const b2 = el.btnHomeComp2v2;
    if (!toggleEl || !thumbEl || !b1 || !b2) return;

    const w1 = b1.offsetWidth;
    const w2 = b2.offsetWidth;
    if (w1 <= 0 || w2 <= 0) return;

    const x1 = b1.offsetLeft;
    const x2 = b2.offsetLeft;
    const p = homeCompLiquidToggle.pos;
    const s = Math.max(0, Math.min(1.25, homeCompLiquidToggle.swell));
    const speed = Math.abs(homeCompLiquidToggle.vel);

    // Sub-pixel position + width interpolation between 1v1 and 2v2 buttons
    const curX = x1 + (x2 - x1) * p;
    const curW = w1 + (w2 - w1) * Math.max(0, Math.min(1, p));

    // Thick liquid-paint swell + viscous volume-preserving squash & stretch
    const stretch = Math.min(0.28, speed * 0.044);
    const scaleX = 1 + s * 0.14 + stretch;
    const scaleY = 1 + s * 0.30 - stretch * 0.32;

    thumbEl.style.width = `${curW.toFixed(2)}px`;
    thumbEl.style.transform = `translate3d(${curX.toFixed(2)}px, 0, 0) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;
    thumbEl.style.setProperty('--lg-swell', Math.min(1, s).toFixed(3));
    // Shift inner specular highlight along travel direction
    const sheenShift = Math.max(-18, Math.min(18, homeCompLiquidToggle.vel * 2.2));
    thumbEl.style.setProperty('--lg-sheen-x', `${sheenShift.toFixed(1)}%`);

    const isGlassActive = s > 0.045 || homeCompLiquidToggle.dragging;
    thumbEl.classList.toggle('is-liquid-glass', isGlassActive);
    toggleEl.classList.toggle('is-liquid-active', isGlassActive);

    // Live lens focus preview while dragging or gliding
    const preview2v2 = homeCompLiquidToggle.dragging ? (p >= 0.5) : (homeCompLiquidToggle.targetPos >= 0.5);
    b1.classList.toggle('is-lens-focus', isGlassActive && !preview2v2);
    b2.classList.toggle('is-lens-focus', isGlassActive && preview2v2);
    if (homeCompLiquidToggle.dragging) {
      b1.classList.toggle('active', !preview2v2);
      b2.classList.toggle('active', preview2v2);
    }
  }

  function stepHomeCompLiquidToggle(ts) {
    const st = homeCompLiquidToggle;
    const dt = st.lastTs ? Math.min(0.035, Math.max(0.001, (ts - st.lastTs) / 1000)) : (1 / 120);
    st.lastTs = ts;

    if (!st.dragging && st.tapHoldUntil > 0 && ts >= st.tapHoldUntil) {
      st.tapHoldUntil = 0;
      st.targetSwell = 0;
    }

    // Damped spring for horizontal glide (Apple snappy overshoot & silky liquid settle)
    const posK = st.dragging ? 520 : 285;
    const posD = st.dragging ? 32 : 20.5;
    const posAcc = (st.targetPos - st.pos) * posK - st.vel * posD;
    st.vel += posAcc * dt;
    st.pos += st.vel * dt;

    // Damped spring for optical lens swell / compression
    const swK = st.targetSwell > 0.5 ? 420 : 260;
    const swD = st.targetSwell > 0.5 ? 24 : 20;
    const swAcc = (st.targetSwell - st.swell) * swK - st.swellVel * swD;
    st.swellVel += swAcc * dt;
    st.swell += st.swellVel * dt;

    paintHomeCompLiquidThumb();

    const settled = !st.dragging
      && st.tapHoldUntil === 0
      && Math.abs(st.targetPos - st.pos) < 0.0018
      && Math.abs(st.vel) < 0.004
      && Math.abs(st.targetSwell - st.swell) < 0.004
      && Math.abs(st.swellVel) < 0.006;

    if (settled) {
      st.pos = st.targetPos;
      st.vel = 0;
      st.swell = st.targetSwell;
      st.swellVel = 0;
      st.rafId = 0;
      st.lastTs = 0;
      paintHomeCompLiquidThumb();
      return;
    }
    st.rafId = requestAnimationFrame(stepHomeCompLiquidToggle);
  }

  function kickHomeCompLiquidRaf() {
    if (!homeCompLiquidToggle.rafId) {
      homeCompLiquidToggle.lastTs = 0;
      homeCompLiquidToggle.rafId = requestAnimationFrame(stepHomeCompLiquidToggle);
    }
  }

  function syncHomeCompModeThumb(mode, animate = true) {
    const target = mode === '2v2' ? 1 : 0;
    const st = homeCompLiquidToggle;
    const shouldAnimate = Boolean(animate && st.initialized && !cachedReducedMotion);
    st.targetPos = target;

    if (!shouldAnimate) {
      st.pos = target;
      st.vel = 0;
      st.swell = 0;
      st.swellVel = 0;
      st.targetSwell = 0;
      st.tapHoldUntil = 0;
      if (st.rafId) {
        cancelAnimationFrame(st.rafId);
        st.rafId = 0;
      }
      st.initialized = true;
      paintHomeCompLiquidThumb();
      return;
    }

    st.initialized = true;
    const moving = Math.abs(st.pos - target) > 0.02;
    if (moving && !st.dragging) {
      // Liquid Glass tap burst: lift into refractive bubble while gliding, then compress into resting gold pill
      st.targetSwell = 1;
      st.swellVel = Math.max(st.swellVel, 3.6);
      st.tapHoldUntil = performance.now() + 210;
    } else if (!st.dragging) {
      st.targetSwell = 0;
      st.tapHoldUntil = 0;
    }
    kickHomeCompLiquidRaf();
  }

  function initHomeCompLiquidToggle() {
    const toggleEl = el.homeCompModeToggle;
    if (!toggleEl || toggleEl.dataset.liquidBound === '1') return;
    toggleEl.dataset.liquidBound = '1';

    const calcDragPos = (clientX) => {
      const b1 = el.btnHomeComp1v1;
      const b2 = el.btnHomeComp2v2;
      if (!b1 || !b2) return homeCompLiquidToggle.targetPos;
      const r1 = b1.getBoundingClientRect();
      const r2 = b2.getBoundingClientRect();
      const c1 = r1.left + r1.width * 0.5;
      const c2 = r2.left + r2.width * 0.5;
      const span = Math.max(12, c2 - c1);
      const raw = (clientX - c1) / span;
      // Soft Apple rubber-band resistance beyond 0..1 edges
      if (raw < 0) return raw * 0.24;
      if (raw > 1) return 1 + (raw - 1) * 0.24;
      return raw;
    };

    toggleEl.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const st = homeCompLiquidToggle;
      st.initialized = true;
      st.dragging = true;
      st.moved = false;
      st.pointerId = e.pointerId;
      st.downX = e.clientX;
      st.tapHoldUntil = 0;
      st.targetSwell = 1;
      st.swellVel = Math.max(st.swellVel, 3.2);
      try { toggleEl.setPointerCapture(e.pointerId); } catch {}
      kickHomeCompLiquidRaf();
    });

    toggleEl.addEventListener('pointermove', (e) => {
      const st = homeCompLiquidToggle;
      if (!st.dragging || (st.pointerId !== null && e.pointerId !== st.pointerId)) return;
      if (!st.moved && Math.abs(e.clientX - st.downX) > 4) {
        st.moved = true;
      }
      if (st.moved) {
        st.targetPos = calcDragPos(e.clientX);
        kickHomeCompLiquidRaf();
      }
    });

    const finishDrag = (e, cancelled) => {
      const st = homeCompLiquidToggle;
      if (!st.dragging) return;
      if (st.pointerId !== null && e && e.pointerId !== undefined && e.pointerId !== st.pointerId) return;
      const wasMoved = st.moved;
      const pid = st.pointerId;
      st.dragging = false;
      st.moved = false;
      st.pointerId = null;
      try { if (pid !== null && toggleEl.hasPointerCapture(pid)) toggleEl.releasePointerCapture(pid); } catch {}

      if (cancelled) {
        st.targetSwell = 0;
        syncHomeCompModeThumb(selectedCompMode, true);
        renderCompModeAndDuoUI();
        return;
      }

      let desired = selectedCompMode;
      if (wasMoved) {
        desired = st.targetPos >= 0.5 ? '2v2' : '1v1';
      } else if (e) {
        const hitBtn = e.target && e.target.closest ? e.target.closest('.hcp-mtab') : null;
        if (hitBtn === el.btnHomeComp2v2) desired = '2v2';
        else if (hitBtn === el.btnHomeComp1v1) desired = '1v1';
        else desired = calcDragPos(e.clientX) >= 0.5 ? '2v2' : '1v1';
      }

      st.suppressClick = true;
      setTimeout(() => { st.suppressClick = false; }, 120);

      if (desired !== selectedCompMode) {
        SFX.click();
        setCompMode(desired);
        if (wasMoved || selectedCompMode !== desired) {
          st.targetSwell = 0;
          st.tapHoldUntil = 0;
          syncHomeCompModeThumb(selectedCompMode, true);
          st.targetSwell = 0;
          st.tapHoldUntil = 0;
          if (selectedCompMode !== desired) renderCompModeAndDuoUI();
        }
      } else {
        st.targetSwell = 0;
        st.tapHoldUntil = 0;
        syncHomeCompModeThumb(selectedCompMode, true);
        renderCompModeAndDuoUI();
      }
    };

    toggleEl.addEventListener('pointerup', (e) => finishDrag(e, false));
    toggleEl.addEventListener('pointercancel', (e) => finishDrag(e, true));
    syncHomeCompModeThumb(selectedCompMode, false);
  }

  function setCompMode(mode) {
    const next = mode === '2v2' ? '2v2' : '1v1';
    if (compQueueState && !compQueueState.cancelled) {
      SFX.error();
      showToast('매칭 중에는 모드를 바꿀 수 없습니다. 먼저 매칭을 취소해 주세요.');
      return;
    }
    if (next === '1v1' && (compDuoState.status === 'ready' || compDuoState.status === 'inviting')) {
      SFX.error();
      showToast('2대2 파티에 친구가 있어 1대1로 전환할 수 없습니다. [파티 나가기] 후 변경해 주세요.');
      return;
    }
    selectedCompMode = next;
    renderCompModeAndDuoUI();
    updateCompLobbyMatchStateUI();
    syncHomeCompModeThumb(next, true);
  }

  function renderMyHomePartyOverhead() {
    const showPartyMe = selectedGameMode === 'competitive'
      && selectedCompMode === '2v2'
      && (compDuoState.status === 'ready' || compDuoState.status === 'inviting');
    if (el.homeMeCharOverhead) {
      el.homeMeCharOverhead.classList.toggle('hidden', showPartyMe);
    }
    if (el.homeMePartyOverhead) {
      el.homeMePartyOverhead.classList.toggle('hidden', !showPartyMe);
    }
    if (!showPartyMe) return;
    const myTrophies = Math.max(0, Math.floor(save.trophies || 0));
    const myTier = DATA.getCompTier(myTrophies);
    if (el.homeMeTierImg && myTier) {
      el.homeMeTierImg.src = getTierImgUrl(myTier);
      el.homeMeTierImg.alt = myTier.name;
    }
    if (el.homeMeTierName && myTier) {
      el.homeMeTierName.textContent = myTier.name;
      el.homeMeTierName.style.color = myTier.color;
    }
    if (el.homeMeStatusPill) {
      const myReady = compDuoState.status === 'ready' && Boolean(compDuoState.myPlayReady);
      el.homeMeStatusPill.textContent = myReady ? 'PLAY 준비 완료!' : '나';
      el.homeMeStatusPill.classList.toggle('is-play-ready', myReady);
    }
    if (el.homeMeNickName) {
      const myNick = (save.auth && save.auth.nickname && String(save.auth.nickname).trim()) || '나';
      el.homeMeNickName.textContent = myNick;
    }
  }

  function renderCompModeAndDuoUI() {
    const is2v2 = selectedCompMode === '2v2';
    const inParty = compDuoState.status === 'ready' || compDuoState.status === 'inviting';
    invalidateLobbyLayoutCache();
    renderMyHomePartyOverhead();
    if (el.viewComp) {
      el.viewComp.classList.toggle('is-2v2-mode', is2v2);
      el.viewComp.classList.toggle('has-duo-partner', is2v2 && inParty);
    }
    if (el.btnCompMode1v1) {
      el.btnCompMode1v1.classList.toggle('active', !is2v2);
      el.btnCompMode1v1.classList.toggle('is-locked', inParty);
      el.btnCompMode1v1.setAttribute('aria-selected', String(!is2v2));
      el.btnCompMode1v1.setAttribute('aria-disabled', String(inParty));
    }
    if (el.compMode1v1Lock) {
      el.compMode1v1Lock.classList.toggle('hidden', !inParty);
    }
    if (el.btnCompMode2v2) {
      el.btnCompMode2v2.classList.toggle('active', is2v2);
      el.btnCompMode2v2.setAttribute('aria-selected', String(is2v2));
    }
    if (el.btnHomeComp1v1) {
      el.btnHomeComp1v1.classList.toggle('active', !is2v2);
      el.btnHomeComp1v1.classList.toggle('is-locked', inParty);
      el.btnHomeComp1v1.setAttribute('aria-selected', String(!is2v2));
    }
    if (el.btnHomeComp2v2) {
      el.btnHomeComp2v2.classList.toggle('active', is2v2);
      el.btnHomeComp2v2.setAttribute('aria-selected', String(is2v2));
    }
    if (!homeCompLiquidToggle.dragging) {
      const targetVal = is2v2 ? 1 : 0;
      const shouldAnim = homeCompLiquidToggle.initialized && Math.abs(homeCompLiquidToggle.targetPos - targetVal) > 0.01;
      syncHomeCompModeThumb(selectedCompMode, shouldAnim);
    }
    if (el.btnHomePartnerLeave) {
      el.btnHomePartnerLeave.setAttribute('aria-label', compDuoState.status === 'inviting' ? '초대 취소' : '파티 나가기');
      el.btnHomePartnerLeave.title = compDuoState.status === 'inviting' ? '초대 취소' : '파티 나가기';
    }
    if (selectedGameMode === 'competitive' && el.homeModeBtnSub) {
      el.homeModeBtnSub.textContent = is2v2 ? '2대2 팀전' : '1대1 개인전';
    }

    // Unified Home Competitive 2v2 Running Partner Slot right beside my runner!
    const showHomePartner = selectedGameMode === 'competitive' && is2v2;
    if (el.homeLobbyPane) {
      el.homeLobbyPane.classList.toggle('is-home-2v2', showHomePartner);
      el.homeLobbyPane.classList.toggle('has-home-duo-partner', showHomePartner && inParty);
    }
    if (el.homePartnerSlot) {
      el.homePartnerSlot.classList.toggle('hidden', !showHomePartner);
      if (showHomePartner) {
        if (el.homePartnerEmpty) el.homePartnerEmpty.classList.toggle('hidden', inParty);
        if (el.homePartnerFilled) {
          el.homePartnerFilled.classList.toggle('hidden', !inParty);
          el.homePartnerFilled.classList.toggle('is-inviting', compDuoState.status === 'inviting');
        }
        if (inParty) {
          const pChar = getCharDef(compDuoState.partnerCharId || 'umbrella_master');
          const pSkin = compDuoState.partnerSkinId && DATA.getSkinById ? DATA.getSkinById(compDuoState.partnerSkinId) : null;
          if (el.homePartnerStatusPill) {
            if (compDuoState.status === 'ready' && compDuoState.partnerPlayReady) {
              el.homePartnerStatusPill.textContent = 'PLAY 준비 완료!';
              el.homePartnerStatusPill.classList.remove('waiting');
              el.homePartnerStatusPill.classList.add('is-play-ready');
            } else {
              el.homePartnerStatusPill.textContent = compDuoState.status === 'ready' ? '2대2 팀원' : '초대 대기 중';
              el.homePartnerStatusPill.classList.toggle('waiting', compDuoState.status === 'inviting');
              el.homePartnerStatusPill.classList.remove('is-play-ready');
            }
          }
          if (el.homePartnerName) {
            el.homePartnerName.textContent = compDuoState.partnerNick || '팀원';
          }
          const pTier = DATA.getCompTier(Math.max(0, Math.floor(compDuoState.partnerTrophies || 0)));
          if (el.homePartnerTierImg && pTier) {
            el.homePartnerTierImg.src = getTierImgUrl(pTier);
            el.homePartnerTierImg.alt = pTier.name;
          }
          if (el.homePartnerTierName && pTier) {
            el.homePartnerTierName.textContent = pTier.name;
            el.homePartnerTierName.style.color = pTier.color;
          }
          if (el.homePartnerHeroImg && pChar) {
            const pSrc = getCharShowcaseFrameSrc(pChar, pSkin, performance.now() / 1000 + 0.35, true);
            const pReady = getPreloadedHomeHeroSrc(pSrc, pSkin) || pSrc;
            lastHomePartnerHeroSrc = pReady;
            el.homePartnerHeroImg.src = pReady;
            el.homePartnerHeroImg.style.filter = getSkinFilter(pSkin);
          }
          if (el.homePartnerHeroAura) {
            if (pSkin && pSkin.customAuraPrefix) {
              el.homePartnerHeroAura.classList.remove('hidden');
              el.homePartnerHeroAura.src = `assets/chars/${pSkin.customAuraPrefix}_0.png?v=${getCharSpriteVer(getCharAnimSpec(pChar, pSkin).skin)}`;
            } else {
              el.homePartnerHeroAura.classList.add('hidden');
              el.homePartnerHeroAura.removeAttribute('src');
            }
          }
        }
      }
    }
    // Footer duo panel shows compact party status + Leave Party button ONLY when in a 2v2 party
    if (el.compDuoPanel) {
      el.compDuoPanel.classList.toggle('hidden', !(is2v2 && inParty));
    }
    if (el.compDuoPartnerName) {
      if (compDuoState.status === 'ready' && compDuoState.partnerNick) {
        el.compDuoPartnerName.textContent = compDuoState.partnerNick;
      } else if (compDuoState.status === 'inviting' && compDuoState.partnerNick) {
        el.compDuoPartnerName.textContent = `${compDuoState.partnerNick} 대기 중`;
      } else {
        el.compDuoPartnerName.textContent = '솔로 대기';
      }
    }
    if (el.btnCompDuoInvite) {
      el.btnCompDuoInvite.classList.add('hidden');
    }
    if (el.btnCompDuoLeave) {
      el.btnCompDuoLeave.classList.toggle('hidden', !inParty);
      el.btnCompDuoLeave.textContent = compDuoState.status === 'inviting' ? '초대 취소' : '파티 나가기';
    }

    // Brawl Stars 2v2 Hero Stage Partner Pedestal (+ Invite Button OR Live Friend Character!)
    if (el.compPartnerStage) {
      el.compPartnerStage.classList.toggle('hidden', !is2v2);
      if (is2v2) {
        if (el.compPartnerEmpty) el.compPartnerEmpty.classList.toggle('hidden', inParty);
        if (el.compPartnerFilled) {
          el.compPartnerFilled.classList.toggle('hidden', !inParty);
          el.compPartnerFilled.classList.toggle('is-inviting', compDuoState.status === 'inviting');
        }
        if (inParty) {
          const pChar = getCharDef(compDuoState.partnerCharId || 'umbrella_master');
          const pSkin = compDuoState.partnerSkinId && DATA.getSkinById ? DATA.getSkinById(compDuoState.partnerSkinId) : null;
          if (el.compPartnerStatusPill) {
            if (compDuoState.status === 'ready' && compDuoState.partnerPlayReady) {
              el.compPartnerStatusPill.textContent = 'PLAY 준비 완료!';
              el.compPartnerStatusPill.classList.remove('waiting');
              el.compPartnerStatusPill.classList.add('is-play-ready');
            } else {
              el.compPartnerStatusPill.textContent = compDuoState.status === 'ready' ? '2대2 팀원' : '초대 대기 중';
              el.compPartnerStatusPill.classList.toggle('waiting', compDuoState.status === 'inviting');
              el.compPartnerStatusPill.classList.remove('is-play-ready');
            }
          }
          if (el.compPartnerName) {
            el.compPartnerName.textContent = compDuoState.partnerNick || '팀원';
          }
          if (el.compPartnerHeroImg && pChar) {
            const src = getCharShowcaseFrameSrc(pChar, pSkin, performance.now() / 1000, true);
            const readySrc = getPreloadedHomeHeroSrc(src, pSkin);
            lastCompPartnerHeroSrc = readySrc;
            el.compPartnerHeroImg.src = readySrc;
            el.compPartnerHeroImg.style.filter = getSkinFilter(pSkin);
          }
          if (el.compPartnerHeroAura) {
            if (pSkin && pSkin.customAuraPrefix) {
              el.compPartnerHeroAura.classList.remove('hidden');
              el.compPartnerHeroAura.src = `assets/chars/${pSkin.customAuraPrefix}_0.png?v=${getCharSpriteVer(getCharAnimSpec(pChar, pSkin).skin)}`;
            } else {
              el.compPartnerHeroAura.classList.add('hidden');
              el.compPartnerHeroAura.removeAttribute('src');
            }
          }
        }
      }
    }

    if (el.compDuoReqBanner) {
      const inc = compDuoState.incomingInvite;
      const showReq = Boolean(inc && (!run || !run.active));
      el.compDuoReqBanner.classList.toggle('hidden', !showReq);
      if (showReq && el.compDuoReqMsg) {
        el.compDuoReqMsg.textContent = `[${inc.nickname}] 님이 2대2 팀으로 초대했습니다!`;
      }
    }
    renderCompDuoChatUI();
  }

  function resetCompDuoLocalState() {
    compDuoState.status = 'idle';
    compDuoState.partnerUid = '';
    compDuoState.partnerNick = '';
    compDuoState.partnerCharId = 'umbrella_master';
    compDuoState.partnerSkinId = null;
    compDuoState.partnerTrophies = 0;
    compDuoState.partyId = '';
    compDuoState.myPlayReady = false;
    compDuoState.partnerPlayReady = false;
    compDuoState.myChatMsgs = [];
    compDuoState.partnerChatMsgs = [];
    compDuoState.chatOpen = false;
    compDuoState.unreadChatCount = 0;
    compDuoState.seenChatIds = new Set();
    lastCompPartnerHeroSrc = '';
    clearPartnerSpeechBubble();
  }

  async function leaveCompDuoParty(silent = false) {
    const had = compDuoState.status !== 'idle';
    resetCompDuoLocalState();
    if (had) {
      syncCompDuoNow('idle', { keepalive: silent });
    }
    renderCompModeAndDuoUI();
    updateCompLobbyMatchStateUI();
    if (!silent && had) {
      SFX.click();
      showToast('2대2 파티에서 나갔습니다. 이제 1대1로도 전환할 수 있습니다.');
    }
  }

  async function inviteFriendToDuo(friendUser) {
    if (!friendUser || !friendUser.uid) return;
    if (!isMyAccountLinkedForFriends()) {
      SFX.error();
      showToast('Google 또는 Apple 로그인 후 친구와 2대2 팀을 맺을 수 있습니다.');
      return;
    }
    const meta = buildMyCompBasicMeta();
    const partyId = ONLINE.makeCompDuoPartyId(meta.uid, friendUser.uid);
    resetCompDuoLocalState();
    selectedCompMode = '2v2';
    compDuoState.status = 'inviting';
    compDuoState.partnerUid = String(friendUser.uid);
    compDuoState.partnerNick = friendUser.nickname || '친구';
    compDuoState.partnerCharId = friendUser.charId || 'umbrella_master';
    compDuoState.partnerSkinId = friendUser.skinId || null;
    compDuoState.partnerTrophies = friendUser.trophies || 0;
    compDuoState.partyId = partyId;
    closeCompDuoInviteModal();
    renderCompModeAndDuoUI();
    updateCompLobbyMatchStateUI();
    SFX.click();
    await syncCompDuoNow('inviting');
    showToast(`[${compDuoState.partnerNick}] 님에게 2대2 팀 초대를 보냈습니다!`);
  }

  async function acceptIncomingDuoInvite() {
    const inc = compDuoState.incomingInvite;
    if (!inc || !inc.uid) return;
    if (compQueueState && !compQueueState.cancelled) cancelCompetitiveMatchmaking(true);
    resetCompDuoLocalState();
    selectedCompMode = '2v2';
    compDuoState.status = 'ready';
    compDuoState.partnerUid = String(inc.uid);
    compDuoState.partnerNick = inc.nickname || '친구';
    compDuoState.partnerCharId = inc.charId || 'umbrella_master';
    compDuoState.partnerSkinId = inc.skinId || null;
    compDuoState.partnerTrophies = inc.trophies || 0;
    compDuoState.partyId = inc.partyId || ONLINE.makeCompDuoPartyId(getMyFriendUid(), inc.uid);
    compDuoState.incomingInvite = null;
    SFX.chestJackpot();
    await syncCompDuoNow('ready');
    openHomeCompetitiveMode({ animate: true });
    renderCompModeAndDuoUI();
    updateCompLobbyMatchStateUI();
    showToast(`[${compDuoState.partnerNick}] 님과 2대2 팀이 결성되었습니다! 채팅과 PLAY 준비를 이용해 보세요.`);
  }

  async function declineIncomingDuoInvite() {
    const inc = compDuoState.incomingInvite;
    compDuoState.incomingInvite = null;
    SFX.click();
    renderCompModeAndDuoUI();
    if (inc && inc.uid && ONLINE && ONLINE.publishCompDuoState && isMyAccountLinkedForFriends()) {
      ONLINE.publishCompDuoState(buildMyCompBasicMeta(), { status: 'declined', targetUid: inc.uid, partyId: inc.partyId || '' }).catch(() => {});
    }
  }

  function renderCompDuoFriendList() {
    if (!el.compDuoFriendList) return;
    recomputeFriendsSummary();
    const list = friendsSummaryCache.friends || [];
    el.compDuoFriendList.innerHTML = '';
    if (!list.length) {
      el.compDuoFriendList.innerHTML = `
        <div class="bs-friend-empty">
          <strong>등록된 친구가 없습니다</strong>
          <span>홈 화면 우측 [친구] 버튼에서 배틀태그나 공유 링크로 친구를 먼저 추가해 주세요!</span>
        </div>
      `;
      return;
    }
    const nowMs = Date.now();
    list.forEach((u) => {
      const avInfo = getProfileAvatarInfo(
        { avatarCharId: u.profileCharId || u.charId, avatarSkinId: u.profileSkinId !== undefined ? u.profileSkinId : u.skinId },
        u.charId,
        u.skinId,
        false
      );
      const tInfo = DATA.getCompTier(u.trophies || 0);
      const isOnline = (nowMs - (u.updatedAt || 0)) < 10 * 60 * 1000;
      const isInvitingThis = compDuoState.status === 'inviting' && compDuoState.partnerUid === u.uid;
      const row = document.createElement('div');
      row.className = 'bs-friend-row';
      row.innerHTML = `
        <div class="bs-friend-row-left">
          <div class="bs-fr-avatar-wrap">
            <img src="${avInfo.src}" alt="" class="bs-fr-avatar-img" style="${avInfo.filter ? `filter:${avInfo.filter};` : ''}" />
            <span class="bs-fr-online-dot${isOnline ? ' online' : ''}" aria-hidden="true"></span>
          </div>
          <div class="bs-fr-meta">
            <div class="bs-fr-name-line">
              <img src="${getTierImgUrl(tInfo)}" alt="${tInfo.name}" class="bs-fr-tier-ico" />
              ${renderNameplateHtml(u.nickname, u.nameFrame, u.nameColor, 'sm')}
              <span class="bs-fr-tag-chip">#${escapeNickHtml(u.friendKey)}</span>
            </div>
            <div class="bs-fr-stats-line">
              <span class="bs-fr-stat-trophy">${tInfo.name} · ${uiIcon('trophy', 'xs', 'comp-trophy-ico')} ${(u.trophies || 0).toLocaleString('ko-KR')}</span>
            </div>
          </div>
        </div>
        <div class="bs-friend-row-actions">
          <button type="button" class="bs-fr-act-btn ${isInvitingThis ? 'neutral' : 'accept'}">${isInvitingThis ? '대기 중' : '팀 초대'}</button>
        </div>
      `;
      row.querySelector('.bs-fr-act-btn').onclick = () => inviteFriendToDuo(u);
      el.compDuoFriendList.appendChild(row);
    });
  }

  async function openCompDuoInviteModal() {
    SFX.click();
    if (!isMyAccountLinkedForFriends()) {
      showToast('Google 또는 Apple 로그인 후 친구 초대를 이용할 수 있습니다.');
      openLoginOverlay();
      return;
    }
    renderCompDuoFriendList();
    openOverlayChewy(el.compDuoInviteOverlay);
    await refreshFriendsDirectory({ silent: true });
    renderCompDuoFriendList();
  }

  function closeCompDuoInviteModal() {
    closeOverlayChewy(el.compDuoInviteOverlay);
  }

  async function pollCompDuoUpdates() {
    if (!ONLINE || !ONLINE.pollCompDuoDirectory || !isMyAccountLinkedForFriends()) return;
    if (run && run.active) return;
    const nowPoll = Date.now();
    if (nowPoll - lastCompDuoPollAt < 1100) return;
    lastCompDuoPollAt = nowPoll;
    try {
      const res = await ONLINE.pollCompDuoDirectory();
      if (!res || !res.byUid) return;
      const myUid = getMyFriendUid();

      // 1. If we invited someone or are in a ready duo party, check partner state, Dual-Ready, & Live Chat!
      if (compDuoState.status !== 'idle' && compDuoState.partnerUid) {
        const partnerNode = res.byUid[compDuoState.partnerUid];
        if (!partnerNode || partnerNode.status === 'idle') {
          if (compDuoState.status === 'ready') {
            resetCompDuoLocalState();
            showToast('2대2 팀원이 파티에서 나갔습니다.');
            renderCompModeAndDuoUI();
            updateCompLobbyMatchStateUI();
          }
        } else if (partnerNode.status === 'declined' && partnerNode.targetUid === myUid) {
          resetCompDuoLocalState();
          showToast('상대방이 2대2 팀 초대를 거절했습니다.');
          renderCompModeAndDuoUI();
          updateCompLobbyMatchStateUI();
        } else if (
          (partnerNode.status === 'ready' || partnerNode.status === 'play_ready' || partnerNode.status === 'queueing')
          && partnerNode.partyId === compDuoState.partyId
        ) {
          const prevPartnerPlayReady = Boolean(compDuoState.partnerPlayReady);
          const nextPartnerPlayReady = partnerNode.status === 'play_ready' || partnerNode.status === 'queueing';
          const charChanged = (partnerNode.charId && partnerNode.charId !== compDuoState.partnerCharId)
            || ((partnerNode.skinId || null) !== (compDuoState.partnerSkinId || null))
            || (partnerNode.nickname && partnerNode.nickname !== compDuoState.partnerNick)
            || (Number.isFinite(Number(partnerNode.trophies)) && Number(partnerNode.trophies) !== Number(compDuoState.partnerTrophies));
          if (partnerNode.charId) compDuoState.partnerCharId = partnerNode.charId;
          compDuoState.partnerSkinId = partnerNode.skinId || null;
          if (Number.isFinite(Number(partnerNode.trophies))) compDuoState.partnerTrophies = Number(partnerNode.trophies);
          if (partnerNode.nickname) compDuoState.partnerNick = partnerNode.nickname;
          compDuoState.partnerPlayReady = nextPartnerPlayReady;

          if (compDuoState.status !== 'ready') {
            compDuoState.status = 'ready';
            SFX.chestJackpot();
            showToast(`[${compDuoState.partnerNick}] 님이 2대2 팀 초대를 수락했습니다!`);
            await syncCompDuoNow('ready');
            renderCompModeAndDuoUI();
            updateCompLobbyMatchStateUI();
          } else if (charChanged || prevPartnerPlayReady !== nextPartnerPlayReady) {
            if (!prevPartnerPlayReady && nextPartnerPlayReady && !compDuoState.myPlayReady) {
              SFX.coin(2);
              showToast(`[${compDuoState.partnerNick}] 님이 PLAY 준비 완료! 나도 PLAY!를 누르면 매칭이 시작됩니다.`);
            }
            renderCompModeAndDuoUI();
            updateCompLobbyMatchStateUI();
          }

          // Merge partner's live party chat messages!
          const remoteMsgs = Array.isArray(partnerNode.chatMsgs) ? partnerNode.chatMsgs : [];
          let latestNewMsg = null;
          remoteMsgs.forEach((m) => {
            if (!m || !m.id || !m.m) return;
            if (!compDuoState.seenChatIds.has(m.id)) {
              compDuoState.seenChatIds.add(m.id);
              latestNewMsg = m;
              if (!compDuoState.chatOpen) {
                compDuoState.unreadChatCount = (compDuoState.unreadChatCount || 0) + 1;
              }
            }
          });
          compDuoState.partnerChatMsgs = remoteMsgs.slice(-16);
          if (latestNewMsg) {
            SFX.coin(1);
            if (currentTab === 'comp' || (currentTab === 'home' && selectedGameMode === 'competitive')) {
              showPartnerSpeechBubble(latestNewMsg.m);
            }
            renderCompDuoChatUI();
          }

          // DUAL-READY LAUNCH: Start 2v2 matchmaking ONLY when BOTH me AND my partner pressed PLAY!
          const bothReady = Boolean(compDuoState.myPlayReady && nextPartnerPlayReady);
          if (bothReady && (!compQueueState || compQueueState.cancelled) && !getActiveCompPendingMatch()) {
            selectedCompMode = '2v2';
            compDuoState.myPlayReady = false;
            compDuoState.partnerPlayReady = false;
            compDuoState.chatOpen = false;
            renderCompModeAndDuoUI();
            updateCompLobbyMatchStateUI();
            showToast('파티원 모두 준비 완료! 2대2 매칭을 시작합니다!');
            startCompetitiveMatchmaking({ compMode: '2v2', fromDualReady: true });
            return;
          }
        }
        // Keep ready/play_ready/inviting heartbeat & chat messages fresh
        if (compDuoState.status === 'ready' || compDuoState.status === 'inviting') {
          syncCompDuoNow();
        }
        return;
      }

      // 2. Otherwise check if any friend is inviting ME to a 2v2 team!
      const inviter = (res.entries || []).find(
        (e) => e && e.uid !== myUid && e.status === 'inviting' && e.targetUid === myUid
      );
      if (inviter) {
        const changed = !compDuoState.incomingInvite || compDuoState.incomingInvite.uid !== inviter.uid;
        compDuoState.incomingInvite = {
          uid: String(inviter.uid),
          nickname: inviter.nickname || '친구',
          charId: inviter.charId || 'umbrella_master',
          skinId: inviter.skinId || null,
          trophies: inviter.trophies || 0,
          partyId: inviter.partyId || ONLINE.makeCompDuoPartyId(myUid, inviter.uid)
        };
        if (changed) SFX.seasonUp();
      } else {
        compDuoState.incomingInvite = null;
      }
      renderCompModeAndDuoUI();
    } catch {}
  }

  function createSeededRng(seedStr) {
    let h = 2166136261 >>> 0;
    const s = String(seedStr || 'kws_seed');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return () => {
      h = (h + 0x6d2b79f5) >>> 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function formatQueueClock(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  // Silky 120fps Damped-Spring Water-Droplet Morph Controller for Top Matchmaking Bar
  const compQueueDroplet = {
    open: false,
    active: false,
    visible: false,
    drop: 0,
    dropVel: 0,
    exp: 0,
    expVel: 0,
    phaseT: 0,
    fullW: 0,
    fullH: 0,
    mainW: 0,
    rafId: 0,
    lastTs: 0
  };

  function clearCompQueueDropletInlineStyles() {
    const bar = el.compOwQueueBar;
    if (bar) {
      bar.style.width = '';
      bar.style.height = '';
      bar.style.opacity = '';
      bar.style.transform = '';
    }
    if (el.btnOwQueueOpen) {
      el.btnOwQueueOpen.style.width = '';
      el.btnOwQueueOpen.style.opacity = '';
      el.btnOwQueueOpen.style.transform = '';
    }
    if (el.btnOwQueueCancel) {
      el.btnOwQueueCancel.style.opacity = '';
      el.btnOwQueueCancel.style.transform = '';
    }
  }

  function paintCompQueueDroplet() {
    const bar = el.compOwQueueBar;
    if (!bar) return;
    const d = Math.max(0, compQueueDroplet.drop);
    const e = compQueueDroplet.exp;
    const fullH = compQueueDroplet.fullH || 44;
    const fullW = Math.max(fullH, compQueueDroplet.fullW || fullH);
    const curW = Math.max(fullH, fullH + (fullW - fullH) * Math.max(0, e));

    // Smooth, organic water-droplet bloom: forms a plump round droplet first, then flows outward into the pill
    const baseScale = 0.44 + 0.56 * d;
    const midSwell = Math.sin(Math.min(1, Math.max(0, e)) * Math.PI) * 0.035;
    const scaleX = baseScale;
    const scaleY = baseScale * (1 + midSwell);
    const ty = -10 * (1 - d);
    const rawOp = Math.min(1, Math.max(0, d * 1.35));
    const barOp = rawOp * rawOp * (3 - 2 * rawOp);

    bar.style.width = `${curW.toFixed(2)}px`;
    bar.style.opacity = barOp.toFixed(3);
    bar.style.transform = `translate3d(-50%, ${ty.toFixed(2)}px, 0) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;

    // Inner content softly materializes once the droplet has opened enough to frame it cleanly
    const rawContent = Math.min(1, Math.max(0, (e - 0.24) / 0.56));
    const contentOp = rawContent * rawContent * (3 - 2 * rawContent);
    const contentScale = 0.90 + 0.10 * contentOp;
    const contentTf = `scale(${contentScale.toFixed(4)})`;
    if (el.btnOwQueueOpen) {
      el.btnOwQueueOpen.style.opacity = contentOp.toFixed(3);
      el.btnOwQueueOpen.style.transform = contentTf;
    }
    if (el.btnOwQueueCancel) {
      el.btnOwQueueCancel.style.opacity = contentOp.toFixed(3);
      el.btnOwQueueCancel.style.transform = contentTf;
    }
  }

  function stepCompQueueDroplet(ts) {
    compQueueDroplet.rafId = 0;
    const bar = el.compOwQueueBar;
    if (!bar) {
      compQueueDroplet.active = false;
      return;
    }
    const now = ts || performance.now();
    const dt = compQueueDroplet.lastTs ? Math.min(0.032, Math.max(0.001, (now - compQueueDroplet.lastTs) / 1000)) : 1 / 120;
    compQueueDroplet.lastTs = now;

    // Sub-step physics so 60Hz/90Hz/120Hz/144Hz devices share the exact same silky spring trajectory
    const subSteps = dt > 0.012 ? 2 : 1;
    const h = dt / subSteps;
    for (let i = 0; i < subSteps; i++) {
      compQueueDroplet.phaseT += h;
      if (compQueueDroplet.open) {
        const u = Math.min(1, Math.max(0, (compQueueDroplet.phaseT - 0.035) / 0.11));
        const expTarget = u * u * (3 - 2 * u);
        compQueueDroplet.dropVel += (175 * (1 - compQueueDroplet.drop) - 19.2 * compQueueDroplet.dropVel) * h;
        compQueueDroplet.drop += compQueueDroplet.dropVel * h;
        compQueueDroplet.expVel += (145 * (expTarget - compQueueDroplet.exp) - 16.6 * compQueueDroplet.expVel) * h;
        compQueueDroplet.exp += compQueueDroplet.expVel * h;
      } else {
        const u = Math.min(1, Math.max(0, (compQueueDroplet.phaseT - 0.06) / 0.10));
        const dropTarget = 1 - u * u * (3 - 2 * u);
        compQueueDroplet.expVel += (240 * (0 - compQueueDroplet.exp) - 28 * compQueueDroplet.expVel) * h;
        compQueueDroplet.exp += compQueueDroplet.expVel * h;
        compQueueDroplet.dropVel += (210 * (dropTarget - compQueueDroplet.drop) - 26 * compQueueDroplet.dropVel) * h;
        compQueueDroplet.drop += compQueueDroplet.dropVel * h;
      }
    }

    paintCompQueueDroplet();

    if (compQueueDroplet.open) {
      const settled = compQueueDroplet.phaseT >= 0.18
        && Math.abs(1 - compQueueDroplet.drop) < 0.0025
        && Math.abs(compQueueDroplet.dropVel) < 0.015
        && Math.abs(1 - compQueueDroplet.exp) < 0.0025
        && Math.abs(compQueueDroplet.expVel) < 0.015;
      if (settled) {
        compQueueDroplet.drop = 1;
        compQueueDroplet.dropVel = 0;
        compQueueDroplet.exp = 1;
        compQueueDroplet.expVel = 0;
        compQueueDroplet.active = false;
        bar.classList.remove('is-droplet-animating', 'is-droplet-closing');
        clearCompQueueDropletInlineStyles();
        return;
      }
    } else {
      const closed = compQueueDroplet.phaseT >= 0.16
        && compQueueDroplet.drop < 0.025
        && compQueueDroplet.exp < 0.03;
      if (closed) {
        compQueueDroplet.drop = 0;
        compQueueDroplet.dropVel = 0;
        compQueueDroplet.exp = 0;
        compQueueDroplet.expVel = 0;
        compQueueDroplet.active = false;
        compQueueDroplet.visible = false;
        bar.classList.remove('is-droplet-animating', 'is-droplet-closing', 'is-found');
        bar.classList.add('hidden');
        clearCompQueueDropletInlineStyles();
        return;
      }
    }

    compQueueDroplet.rafId = requestAnimationFrame(stepCompQueueDroplet);
  }

  function setCompQueueDropletOpen(wantOpen, instant = false) {
    const bar = el.compOwQueueBar;
    if (!bar) return;

    if (wantOpen) {
      if (cachedReducedMotion || instant) {
        if (compQueueDroplet.rafId) {
          cancelAnimationFrame(compQueueDroplet.rafId);
          compQueueDroplet.rafId = 0;
        }
        compQueueDroplet.open = true;
        compQueueDroplet.active = false;
        compQueueDroplet.visible = true;
        compQueueDroplet.drop = 1;
        compQueueDroplet.dropVel = 0;
        compQueueDroplet.exp = 1;
        compQueueDroplet.expVel = 0;
        bar.classList.remove('hidden', 'is-droplet-animating', 'is-droplet-closing');
        clearCompQueueDropletInlineStyles();
        return;
      }

      if (compQueueDroplet.open && compQueueDroplet.visible) {
        return;
      }

      if (compQueueDroplet.visible && !compQueueDroplet.open) {
        // Re-opened mid-collapse: smoothly reverse velocity without snapping
        compQueueDroplet.open = true;
        compQueueDroplet.phaseT = 0;
        bar.classList.remove('is-droplet-closing');
        bar.classList.add('is-droplet-animating');
        if (!compQueueDroplet.rafId) {
          compQueueDroplet.active = true;
          compQueueDroplet.lastTs = 0;
          compQueueDroplet.rafId = requestAnimationFrame(stepCompQueueDroplet);
        }
        return;
      }

      // Measure natural full pill dimensions synchronously before first paint
      bar.classList.remove('hidden', 'is-droplet-closing', 'is-droplet-animating');
      clearCompQueueDropletInlineStyles();
      const barRect = bar.getBoundingClientRect();
      const mainRect = el.btnOwQueueOpen ? el.btnOwQueueOpen.getBoundingClientRect() : null;
      compQueueDroplet.fullW = Math.max(80, Math.ceil(barRect.width || bar.offsetWidth || 240));
      compQueueDroplet.fullH = Math.max(36, Math.ceil(barRect.height || bar.offsetHeight || 44));
      compQueueDroplet.mainW = mainRect ? Math.ceil(mainRect.width || el.btnOwQueueOpen.offsetWidth || 0) : 0;

      compQueueDroplet.open = true;
      compQueueDroplet.visible = true;
      compQueueDroplet.active = true;
      compQueueDroplet.drop = 0;
      compQueueDroplet.dropVel = 0;
      compQueueDroplet.exp = 0;
      compQueueDroplet.expVel = 0;
      compQueueDroplet.phaseT = 0;
      compQueueDroplet.lastTs = 0;

      bar.classList.add('is-droplet-animating');
      bar.style.height = `${compQueueDroplet.fullH}px`;
      if (el.btnOwQueueOpen && compQueueDroplet.mainW > 0) {
        el.btnOwQueueOpen.style.width = `${compQueueDroplet.mainW}px`;
      }
      paintCompQueueDroplet();
      if (!compQueueDroplet.rafId) {
        compQueueDroplet.rafId = requestAnimationFrame(stepCompQueueDroplet);
      }
      return;
    }

    // Closing
    if (!compQueueDroplet.visible && bar.classList.contains('hidden')) {
      return;
    }

    if (cachedReducedMotion || instant) {
      if (compQueueDroplet.rafId) {
        cancelAnimationFrame(compQueueDroplet.rafId);
        compQueueDroplet.rafId = 0;
      }
      compQueueDroplet.open = false;
      compQueueDroplet.active = false;
      compQueueDroplet.visible = false;
      compQueueDroplet.drop = 0;
      compQueueDroplet.dropVel = 0;
      compQueueDroplet.exp = 0;
      compQueueDroplet.expVel = 0;
      bar.classList.remove('is-droplet-animating', 'is-droplet-closing', 'is-found');
      bar.classList.add('hidden');
      clearCompQueueDropletInlineStyles();
      return;
    }

    if (!compQueueDroplet.open && compQueueDroplet.active) {
      return;
    }

    if (!compQueueDroplet.active) {
      const barRect = bar.getBoundingClientRect();
      const mainRect = el.btnOwQueueOpen ? el.btnOwQueueOpen.getBoundingClientRect() : null;
      compQueueDroplet.fullW = Math.max(80, Math.ceil(barRect.width || bar.offsetWidth || 240));
      compQueueDroplet.fullH = Math.max(36, Math.ceil(barRect.height || bar.offsetHeight || 44));
      compQueueDroplet.mainW = mainRect ? Math.ceil(mainRect.width || el.btnOwQueueOpen.offsetWidth || 0) : 0;
      compQueueDroplet.drop = 1;
      compQueueDroplet.dropVel = 0;
      compQueueDroplet.exp = 1;
      compQueueDroplet.expVel = 0;
      bar.style.height = `${compQueueDroplet.fullH}px`;
      if (el.btnOwQueueOpen && compQueueDroplet.mainW > 0) {
        el.btnOwQueueOpen.style.width = `${compQueueDroplet.mainW}px`;
      }
    }

    compQueueDroplet.open = false;
    compQueueDroplet.active = true;
    compQueueDroplet.visible = true;
    compQueueDroplet.phaseT = 0;
    compQueueDroplet.lastTs = 0;
    bar.classList.add('is-droplet-animating', 'is-droplet-closing');
    paintCompQueueDroplet();
    if (!compQueueDroplet.rafId) {
      compQueueDroplet.rafId = requestAnimationFrame(stepCompQueueDroplet);
    }
  }

  function updateCompOwQueueBarUI() {
    const q = compQueueState;
    const appShell = document.getElementById('mobile-app');
    const bar = el.compOwQueueBar;
    if (!q || q.cancelled) {
      if (appShell) appShell.classList.remove('is-comp-queueing');
      if (bar) {
        const instantHide = Boolean((appShell && appShell.classList.contains('is-launching-run')) || (run && run.active));
        setCompQueueDropletOpen(false, instantHide);
      }
      if (currentTab === 'comp' || currentTab === 'home') updateCompLobbyMatchStateUI();
      return;
    }
    if (appShell) appShell.classList.add('is-comp-queueing');
    const modeLbl = q.compMode === '2v2' ? '2대2' : '1대1';
    const totalSlots = q.totalSlots || (q.compMode === '2v2' ? 4 : 2);
    const curCnt = Math.min(totalSlots, (q.players || []).length || 1);
    if (el.owQueueTitle) {
      el.owQueueTitle.textContent = q.launching ? `${modeLbl} 매칭 완료!` : `${modeLbl} 경쟁전 매칭 중`;
    }
    if (el.owQueueSub) {
      if (q.launching) {
        el.owQueueSub.textContent = (run && run.active)
          ? '잠시 후 경쟁전으로 자동 입장합니다'
          : `${modeLbl} 준비 완료 · 크로스 플레이`;
      } else {
        const modeTag = q.aiStarted ? 'AI 보충 중' : (q.online ? '크로스 플레이' : '연결 재시도');
        el.owQueueSub.textContent = `${modeTag} · ${curCnt}/${totalSlots}명`;
      }
    }
    if (el.owQueueTimer) {
      el.owQueueTimer.textContent = q.launching
        ? `${Math.max(1, q.launchSecLeft || 1)}초`
        : formatQueueClock(q.waitSec || 0);
    }
    if (el.btnOwQueueCancel) {
      el.btnOwQueueCancel.disabled = Boolean(q.launching);
    }
    if (bar) {
      bar.classList.toggle('is-found', Boolean(q.launching));
      setCompQueueDropletOpen(true, false);
    }
    if (currentTab === 'comp' || currentTab === 'home') updateCompLobbyMatchStateUI();
  }

  function openCompMatchOverlay() {
    if (!compQueueState || compQueueState.cancelled) return;
    renderCompMatchGrid(compQueueState.players || [], compQueueState.compMode);
    if (el.btnCompMatchMinimize) {
      el.btnCompMatchMinimize.classList.toggle('hidden', Boolean(compQueueState.launching));
    }
    if (el.compMatchOverlay) el.compMatchOverlay.classList.remove('hidden');
  }

  function minimizeCompMatchOverlay() {
    if (compQueueState && compQueueState.launching) return;
    closeOverlayChewy(el.compMatchOverlay);
    updateCompOwQueueBarUI();
  }

  function closeBrowsingModalsForCompLaunch() {
    [
      el.modeSelectOverlay,
      el.weatherOverlay,
      el.friendsOverlay,
      el.compDuoInviteOverlay,
      el.profileEditOverlay,
      el.settingsOverlay,
      el.seasonPassOverlay,
      el.scoreRoadOverlay,
      el.vaultOverlay,
      el.skinExchangeOverlay,
      el.charSkinsOverlay,
      el.charDetailOverlay,
      el.attendanceOverlay,
      el.achievementsOverlay,
      el.probOverlay,
      el.gachaHistoryOverlay,
      el.compRankOverlay,
      el.compTierOverlay,
      el.compCharOverlay
    ].forEach((ov) => {
      forceHideOverlayInstant(ov);
    });
  }

  function renderCompMatchSlotHtml(p) {
    if (!p) {
      return `
        <div class="comp-slot waiting">
          <div class="comp-slot-av-empty"></div>
          <div class="comp-slot-meta">
            <div class="comp-slot-name">대기 중...</div>
            <div class="comp-slot-sub">PC·모바일 탐색</div>
          </div>
        </div>
      `;
    }
    const avInfo = getProfileAvatarInfo({ avatarCharId: p.profileCharId || p.charId, avatarSkinId: p.profileSkinId !== undefined ? p.profileSkinId : p.skinId }, p.charId, p.skinId, p.isMe);
    const tInfo = DATA.getCompTier(p.trophies || 0);
    const platCls = !p.isHuman ? 'ai' : sanitizePlatformClass(p.platform);
    const platLbl = !p.isHuman ? 'AI' : escapeNickHtml(sanitizePlatformBadgeLabel(p.platformLabel));
    return `
      <div class="comp-slot ready${p.isMe ? ' me' : ''}">
        <div class="comp-slot-av-wrap">
          <img src="${avInfo.src}" alt="" class="comp-slot-av" style="${avInfo.filter ? `filter:${avInfo.filter};` : ''}" />
          <img src="${getTierImgUrl(tInfo)}" alt="${tInfo.name}" class="comp-slot-tier-img" />
        </div>
        <div class="comp-slot-meta">
          <div class="comp-slot-name">${escapeNickHtml(p.nickname)}${p.isMe ? ' <span class="comp-me-tag">나</span>' : ''}<span class="comp-plat-badge ${platCls}">${platLbl}</span></div>
          <div class="comp-slot-sub" style="color:${tInfo.color}">${tInfo.name} · ${(p.trophies || 0).toLocaleString('ko-KR')}</div>
        </div>
      </div>
    `;
  }

  function renderCompMatchGrid(players, modeArg = null) {
    if (!el.compMatchGrid) return;
    const mode = modeArg || (compQueueState && compQueueState.compMode) || selectedCompMode || '1v1';
    const is2v2 = mode === '2v2';
    const totalSlots = is2v2 ? 4 : 2;
    const teamSize = is2v2 ? 2 : 1;
    if (el.compMatchTitle) {
      el.compMatchTitle.textContent = is2v2 ? '2대2 팀 경쟁전 매칭' : '1대1 경쟁전 매칭';
    }
    if (el.compMatchCountPill) {
      el.compMatchCountPill.textContent = `${Math.min(totalSlots, players.length)} / ${totalSlots}`;
    }

    const me = players.find((x) => x && x.isMe);
    const myTeam = me ? (Number(me.team) === 1 ? 1 : 0) : 0;
    const allies = players.filter((x) => x && (Number(x.team) === 1 ? 1 : 0) === myTeam).slice(0, teamSize);
    const enemies = players.filter((x) => x && (Number(x.team) === 1 ? 1 : 0) !== myTeam).slice(0, teamSize);

    let allyHtml = '';
    for (let i = 0; i < teamSize; i++) allyHtml += renderCompMatchSlotHtml(allies[i] || null);
    let enemyHtml = '';
    for (let i = 0; i < teamSize; i++) enemyHtml += renderCompMatchSlotHtml(enemies[i] || null);

    el.compMatchGrid.className = `comp-match-grid ${is2v2 ? 'mode-2v2' : 'mode-1v1'}`;
    el.compMatchGrid.innerHTML = `
      <div class="comp-team-col ally">
        <div class="comp-team-head">${is2v2 ? '우리팀 (초록 테두리)' : '나'}</div>
        ${allyHtml}
      </div>
      <div class="comp-vs-badge">VS</div>
      <div class="comp-team-col enemy">
        <div class="comp-team-head">${is2v2 ? '상대팀 (빨강 테두리)' : '상대'}</div>
        ${enemyHtml}
      </div>
    `;
  }

  function clearCompQueueTimers(q) {
    if (!q) return;
    if (q.pollTimer) { clearInterval(q.pollTimer); q.pollTimer = null; }
    if (q.hbTimer) { clearInterval(q.hbTimer); q.hbTimer = null; }
    if (q.fillTimer) { clearInterval(q.fillTimer); q.fillTimer = null; }
    if (q.waitTimer) { clearInterval(q.waitTimer); q.waitTimer = null; }
    if (q.startTimer) { clearInterval(q.startTimer); q.startTimer = null; }
  }

  let compIntroSeq = 0;
  let compIntroTimers = [];
  let compIntroActive = false;
  let compFinishSeq = 0;
  let compFinishTimers = [];
  let compFinishActive = false;
  let compFinishTapCleanup = null;

  function cancelCompIntroTransition() {
    compIntroSeq += 1;
    compIntroActive = false;
    compIntroTimers.forEach((id) => clearTimeout(id));
    compIntroTimers = [];
    if (el.compIntroOverlay) {
      el.compIntroOverlay.className = 'bs-vs-overlay hidden';
    }
  }

  function cancelCompFinishTransition() {
    compFinishSeq += 1;
    compFinishActive = false;
    compFinishTimers.forEach((id) => clearTimeout(id));
    compFinishTimers = [];
    if (typeof compFinishTapCleanup === 'function') {
      try { compFinishTapCleanup(); } catch {}
      compFinishTapCleanup = null;
    }
    if (el.compFinishTapHint) {
      el.compFinishTapHint.classList.add('hidden');
    }
    if (el.compFinishOverlay) {
      el.compFinishOverlay.className = 'bs-fin-overlay hidden';
    }
  }

  function cancelCompTransitions() {
    cancelCompIntroTransition();
    cancelCompFinishTransition();
  }

  function buildCompIntroFighterHtml(p) {
    const ch = getCharDef(p && p.charId);
    const skin = (p && p.skinId && DATA.getSkinById) ? DATA.getSkinById(p.skinId) : null;
    const anim = getCharAnimSpec(ch, skin);
    const sprVer = getCharSpriteVer(anim.skin);
    const heroSrc = (skin && skin.outfitColor)
      ? getSkinAvatar(ch, skin)
      : `assets/chars/${anim.skin}_run_0.png?v=${sprVer}`;
    const heroFilter = getSkinFilter(skin);
    const auraHtml = (skin && skin.customAuraPrefix)
      ? `<img src="assets/chars/${skin.customAuraPrefix}_0.png?v=${sprVer}" alt="" class="bs-vs-hero-aura" />`
      : '';
    const tInfo = DATA.getCompTier((p && p.trophies) || 0);
    const platCls = !(p && p.isHuman) ? 'ai' : sanitizePlatformClass(p.platform);
    const platLbl = !(p && p.isHuman) ? 'AI' : escapeNickHtml(sanitizePlatformBadgeLabel(p.platformLabel));
    return `
      <div class="bs-vs-fighter${p && p.isMe ? ' is-me' : ''}">
        <div class="bs-vs-hero-box">
          <div class="bs-vs-hero-glow"></div>
          ${auraHtml}
          <img src="${heroSrc}" alt="" class="bs-vs-hero-img" style="${heroFilter ? `filter:${heroFilter};` : ''}" />
        </div>
        <div class="bs-vs-nameplate">
          <div class="bs-vs-nick-row">
            <span class="bs-vs-nick">${escapeNickHtml((p && p.nickname) || '날씨러너')}</span>
            ${p && p.isMe ? '<span class="comp-me-tag">나</span>' : ''}
            <span class="comp-plat-badge ${platCls}">${platLbl}</span>
          </div>
          <div class="bs-vs-tier-row">
            <img src="${getTierImgUrl(tInfo)}" alt="${tInfo.name}" class="bs-vs-tier-ico" />
            <span class="bs-vs-tier-txt" style="color:${tInfo.color}">${tInfo.name} · ${Math.max(0, Math.floor((p && p.trophies) || 0)).toLocaleString('ko-KR')}</span>
          </div>
        </div>
      </div>
    `;
  }

  function playCompStartTransition(matchCfg, onEnterTrack) {
    if (!el.compIntroOverlay || !matchCfg) {
      if (typeof onEnterTrack === 'function') onEnterTrack();
      return;
    }
    cancelCompTransitions();
    const seq = compIntroSeq;
    compIntroActive = true;

    const is2v2 = matchCfg.compMode === '2v2';
    const myTeam = Number(matchCfg.myTeam) === 1 ? 1 : 0;
    const allPlayers = Array.isArray(matchCfg.participants) ? matchCfg.participants : [];
    const allies = allPlayers.filter((p) => p && (is2v2 ? (Number(p.team) === 1 ? 1 : 0) === myTeam : p.isMe));
    const enemies = allPlayers.filter((p) => p && (is2v2 ? (Number(p.team) === 1 ? 1 : 0) !== myTeam : !p.isMe));

    // Preload all participant sprites while the Brawl-style VS splash plays so Frame 1 is butter-smooth!
    const myCh = getCharDef(save.selectedChar);
    const mySk = getEquippedSkin(myCh.id);
    if (Renderer && Renderer.preloadForRun) Renderer.preloadForRun(myCh, mySk, 'spring');
    allPlayers.forEach((p) => {
      if (!p || p.isMe) return;
      const gCh = getCharDef(p.charId);
      const gSk = p.skinId && DATA.getSkinById ? DATA.getSkinById(p.skinId) : null;
      if (Renderer && Renderer.preloadGhostChar && gCh) Renderer.preloadGhostChar(gCh, gSk);
    });

    if (el.compIntroModeTitle) el.compIntroModeTitle.textContent = is2v2 ? '2대2 팀 경쟁전' : '1대1 경쟁전';
    if (el.compIntroModeSub) el.compIntroModeSub.textContent = `트로피 ${matchCfg.duration || 60}초 생존전`;
    if (el.compIntroArena) el.compIntroArena.className = `bs-vs-arena ${is2v2 ? 'mode-2v2' : 'mode-1v1'}`;
    if (el.compIntroAllyHead) el.compIntroAllyHead.textContent = is2v2 ? '우리팀' : '나';
    if (el.compIntroEnemyHead) el.compIntroEnemyHead.textContent = is2v2 ? '상대팀' : '상대';
    if (el.compIntroAllyList) el.compIntroAllyList.innerHTML = allies.map((p) => buildCompIntroFighterHtml(p)).join('');
    if (el.compIntroEnemyList) el.compIntroEnemyList.innerHTML = enemies.map((p) => buildCompIntroFighterHtml(p)).join('');
    if (el.compIntroVsBadge) el.compIntroVsBadge.textContent = 'VS';

    el.compIntroOverlay.className = 'bs-vs-overlay';
    void el.compIntroOverlay.offsetWidth;
    el.compIntroOverlay.classList.add('phase-enter');
    try { SFX.compVsIntro(); } catch {}

    compIntroTimers.push(setTimeout(() => {
      if (compIntroSeq !== seq) return;
      if (el.compIntroVsBadge) el.compIntroVsBadge.textContent = 'READY!';
      el.compIntroOverlay.classList.remove('phase-enter');
      el.compIntroOverlay.classList.add('phase-go');
      try { SFX.compStartGo(); } catch {}
    }, 1660));

    compIntroTimers.push(setTimeout(() => {
      if (compIntroSeq !== seq) return;
      compIntroActive = false;
      if (typeof onEnterTrack === 'function') onEnterTrack();
      el.compIntroOverlay.classList.remove('phase-go');
      el.compIntroOverlay.classList.add('phase-wipe');
    }, 2040));

    compIntroTimers.push(setTimeout(() => {
      if (compIntroSeq !== seq) return;
      el.compIntroOverlay.className = 'bs-vs-overlay hidden';
    }, 2500));
  }

  function computeCompOutcomeSummary(participants, compMode, myTeam, myScoreFallback = 0) {
    const is2v2 = compMode === '2v2';
    const mt = Number(myTeam) === 1 ? 1 : 0;
    const list = (Array.isArray(participants) ? participants : []).map((p) => ({
      ...p,
      team: Number(p.team) === 1 ? 1 : 0,
      finalScore: Math.max(0, Math.floor(p.isMe ? myScoreFallback : (p.score || 0)))
    }));
    let allyTotal = 0;
    let enemyTotal = 0;
    if (is2v2) {
      allyTotal = list.filter((p) => p.team === mt).reduce((s, p) => s + p.finalScore, 0);
      enemyTotal = list.filter((p) => p.team !== mt).reduce((s, p) => s + p.finalScore, 0);
    } else {
      const meObj = list.find((p) => p.isMe);
      const oppObj = list.find((p) => !p.isMe);
      allyTotal = meObj ? meObj.finalScore : Math.max(0, Math.floor(myScoreFallback || 0));
      enemyTotal = oppObj ? oppObj.finalScore : 0;
    }
    const outcome = allyTotal > enemyTotal ? 'win' : (allyTotal < enemyTotal ? 'loss' : 'draw');
    return { allyTotal, enemyTotal, outcome };
  }

  function playCompFinishTransition(opts, onReveal) {
    if (!el.compFinishOverlay) {
      if (typeof onReveal === 'function') onReveal();
      return;
    }
    cancelCompFinishTransition();
    const seq = compFinishSeq;
    compFinishActive = true;

    const outcome = (opts && opts.outcome) || 'win';
    const is2v2 = Boolean(opts && opts.compMode === '2v2');
    const isKo = Boolean(opts && opts.isKo);
    const isElim = Boolean(opts && opts.isElim);
    const fast = Boolean(opts && opts.fast);
    const allyTotal = Math.max(0, Math.floor((opts && opts.allyTotal) || 0));
    const enemyTotal = Math.max(0, Math.floor((opts && opts.enemyTotal) || 0));
    const myScore = Math.max(0, Math.floor((opts && opts.myScore) || allyTotal));

    let themeCls = 'theme-win';
    let kickerTxt = 'MATCH OVER · 경기 종료';
    let titleTxt = 'VICTORY!';
    let subTxt = is2v2 ? '2대2 팀 합산 승리!' : '1대1 경쟁전 승리!';

    if (outcome === 'win') {
      themeCls = 'theme-win';
      titleTxt = 'VICTORY!';
      if (isKo) {
        kickerTxt = is2v2 ? 'K.O. · 상대 팀 전원 탈락!' : 'K.O. · 상대 탈락!';
        subTxt = is2v2 ? '상대 팀 점수 돌파 · 즉시 승리 확정!' : '상대 점수 돌파 · 즉시 승리 확정!';
      } else {
        kickerTxt = 'MATCH OVER · 경기 종료';
        subTxt = is2v2 ? '2대2 팀 합산 승리!' : '1대1 경쟁전 승리!';
      }
    } else if (outcome === 'loss') {
      themeCls = 'theme-loss';
      titleTxt = 'DEFEAT';
      kickerTxt = isElim ? (is2v2 ? '팀 전원 탈락 · 경기 종료' : '탈락 · 경기 종료') : 'MATCH OVER · 경기 종료';
      subTxt = is2v2 ? '2대2 팀 경쟁전 패배' : '1대1 경쟁전 패배';
    } else if (outcome === 'draw') {
      themeCls = 'theme-draw';
      titleTxt = 'DRAW!';
      kickerTxt = 'MATCH OVER · 경기 종료';
      subTxt = '치열한 접전 · 무승부!';
    } else {
      themeCls = 'theme-wait';
      titleTxt = 'FINISH!';
      kickerTxt = 'RUN FINISHED · 최종 점수 확정';
      subTxt = '다른 러너 경기가 끝날 때까지 집계 중...';
    }

    if (el.compFinishKicker) el.compFinishKicker.textContent = kickerTxt;
    if (el.compFinishTitle) el.compFinishTitle.textContent = titleTxt;
    if (el.compFinishSub) el.compFinishSub.textContent = subTxt;
    if (el.compFinishScores) {
      if (outcome === 'wait') {
        el.compFinishScores.innerHTML = `<span class="fin-sc-ally">내 최종 점수 ${myScore.toLocaleString('ko-KR')}점</span>`;
      } else {
        const allyLbl = is2v2 ? '우리팀' : '나';
        const enemyLbl = is2v2 ? '상대팀' : '상대';
        el.compFinishScores.innerHTML = `
          <span class="fin-sc-ally">${allyLbl} ${allyTotal.toLocaleString('ko-KR')}점</span>
          <span class="fin-sc-vs">VS</span>
          <span class="fin-sc-enemy">${enemyLbl} ${enemyTotal.toLocaleString('ko-KR')}점</span>
        `;
      }
      el.compFinishScores.classList.remove('hidden');
    }

    el.compFinishOverlay.className = `bs-fin-overlay ${themeCls}`;
    if (el.compFinishTapHint) el.compFinishTapHint.classList.add('hidden');
    void el.compFinishOverlay.offsetWidth;
    el.compFinishOverlay.classList.add('phase-slam');
    try { SFX.compMatchFinish(outcome, isKo); } catch {}

    let wiped = false;
    function startFinishWipe() {
      if (wiped || compFinishSeq !== seq) return;
      wiped = true;
      if (typeof compFinishTapCleanup === 'function') {
        try { compFinishTapCleanup(); } catch {}
        compFinishTapCleanup = null;
      }
      if (el.compFinishTapHint) el.compFinishTapHint.classList.add('hidden');
      el.compFinishOverlay.classList.remove('phase-slam', 'awaiting-tap');
      el.compFinishOverlay.classList.add('phase-wipe');

      compFinishTimers.push(setTimeout(() => {
        if (compFinishSeq !== seq) return;
        if (typeof onReveal === 'function') onReveal();
      }, 260));

      compFinishTimers.push(setTimeout(() => {
        if (compFinishSeq !== seq) return;
        compFinishActive = false;
        el.compFinishOverlay.className = 'bs-fin-overlay hidden';
      }, 580));
    }

    const requireTap = outcome !== 'wait';
    if (!requireTap) {
      const wipeAt = fast ? 920 : 1220;
      compFinishTimers.push(setTimeout(() => {
        startFinishWipe();
      }, wipeAt));
      return;
    }

    // Hold VICTORY / DEFEAT / DRAW until the player taps the screen (or presses Enter/Space)
    compFinishTimers.push(setTimeout(() => {
      if (compFinishSeq !== seq || wiped) return;
      el.compFinishOverlay.classList.add('awaiting-tap');
      if (el.compFinishTapHint) el.compFinishTapHint.classList.remove('hidden');

      const onTapProceed = (e) => {
        if (compFinishSeq !== seq || wiped) return;
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        try { SFX.click(); } catch {}
        startFinishWipe();
      };
      const onKeyProceed = (e) => {
        if (compFinishSeq !== seq || wiped) return;
        if (e && (e.code === 'Space' || e.code === 'Enter')) {
          e.preventDefault();
          try { SFX.click(); } catch {}
          startFinishWipe();
        }
      };

      el.compFinishOverlay.addEventListener('click', onTapProceed);
      window.addEventListener('keydown', onKeyProceed);
      compFinishTapCleanup = () => {
        if (el.compFinishOverlay) el.compFinishOverlay.removeEventListener('click', onTapProceed);
        window.removeEventListener('keydown', onKeyProceed);
      };
    }, 460));
  }

  function cancelCompetitiveMatchmaking(silent = false) {
    if (compQueueState) {
      const prev = compQueueState;
      prev.cancelled = true;
      clearCompQueueTimers(prev);
      compQueueState = null;
      if (prev.online && ONLINE && ONLINE.leaveCompQueue && prev.myQueueInfo) {
        ONLINE.leaveCompQueue(prev.myQueueInfo);
      }
      if (compDuoState.status === 'ready' && compDuoState.partnerUid) {
        compDuoState.myPlayReady = false;
        compDuoState.partnerPlayReady = false;
        syncCompDuoNow('ready');
      }
    }
    if (el.compMatchOverlay) el.compMatchOverlay.classList.add('hidden');
    updateCompOwQueueBarUI();
    if (!silent) {
      SFX.click();
      showToast('경쟁전 매칭이 취소되었습니다.');
    }
  }

  function createCompRival(index, myTrophies, myScoreMult, usedNames, rateMult, rngFn = Math.random, team = 1) {
    const rnd = typeof rngFn === 'function' ? rngFn : Math.random;
    const pool = COMP_RIVAL_NAMES.filter((n) => !usedNames.has(n));
    const nickname = pool.length ? pool[Math.floor(rnd() * pool.length)] : `러너${100 + index}`;
    usedNames.add(nickname);

    const chars = DATA.CHARACTERS || [];
    const ch = chars[Math.floor(rnd() * chars.length)] || DATA.CHARACTERS[0];
    const skins = DATA.getSkinsForChar ? DATA.getSkinsForChar(ch.id) : [];
    const pickSkin = (skins.length > 0 && rnd() < 0.35) ? skins[Math.floor(rnd() * skins.length)] : null;
    const cappedMax = DATA.COMP_AI_MAX_TROPHIES ?? 2999;
    const jitterT = Math.round((rnd() - 0.48) * 220);
    const trophies = Math.max(0, Math.min(cappedMax, Math.floor((myTrophies || 0) + jitterT)));
    const tier = DATA.getCompTier(trophies);
    const tierFactor = 1 + Math.min(0.45, (trophies / 2400) * 0.45);
    const baseMid = 104 * Math.max(1, (myScoreMult || 1) * 0.92) * tierFactor;
    const baseRate = baseMid * rateMult * (0.94 + rnd() * 0.12);
    const earlyFinish = rnd() < 0.25 ? (38 + rnd() * 19) : 60;

    return {
      uid: `rv_${index}_${Math.floor(rnd() * 999999)}`,
      nickname,
      charId: ch.id,
      skinId: pickSkin ? pickSkin.id : null,
      trophies,
      tierName: tier.name,
      tierColor: tier.color,
      team: Number(team) === 1 ? 1 : 0,
      platform: 'ai',
      platformLabel: 'AI',
      isMe: false,
      isHuman: false,
      score: 0,
      finished: false,
      baseRate,
      burstPhase: rnd() * Math.PI * 2,
      burstFreq: 0.38 + rnd() * 0.28,
      burstAmp: 0.18 + rnd() * 0.14,
      stumbleTimer: 0,
      diedAt: earlyFinish
    };
  }

  function assignTeamsForCompPool(pool, compMode) {
    if (compMode !== '2v2') {
      const teamMap = {};
      pool.slice(0, 2).forEach((p, idx) => {
        if (p && p.uid) teamMap[String(p.uid)] = idx === 0 ? 0 : 1;
      });
      return teamMap;
    }
    // 2v2: Always keep duo friends sharing the same partyId on the SAME team!
    const team0 = [];
    const team1 = [];
    const used = new Set();
    const byParty = new Map();
    pool.slice(0, 4).forEach((p) => {
      if (p && p.partyId) {
        if (!byParty.has(p.partyId)) byParty.set(p.partyId, []);
        byParty.get(p.partyId).push(p);
      }
    });
    byParty.forEach((grp) => {
      if (grp.length === 2) {
        if (team0.length === 0) {
          team0.push(...grp);
          grp.forEach((x) => used.add(String(x.uid)));
        } else if (team1.length === 0) {
          team1.push(...grp);
          grp.forEach((x) => used.add(String(x.uid)));
        }
      }
    });
    pool.slice(0, 4).forEach((p) => {
      if (!p || !p.uid || used.has(String(p.uid))) return;
      if (team0.length < 2) team0.push(p);
      else team1.push(p);
      used.add(String(p.uid));
    });
    const teamMap = {};
    team0.forEach((p) => { teamMap[String(p.uid)] = 0; });
    team1.forEach((p) => { teamMap[String(p.uid)] = 1; });
    return teamMap;
  }

  const playedCompRoomIds = new Set();
  let leaderQueueCleanupTimer = null;
  let lastLaunchedQueueInfo = null;

  function flushPendingCompQueueCleanup(skipLeaveCall = false, keepalive = false) {
    if (leaderQueueCleanupTimer) {
      clearTimeout(leaderQueueCleanupTimer);
      leaderQueueCleanupTimer = null;
    }
    const prev = lastLaunchedQueueInfo;
    lastLaunchedQueueInfo = null;
    if (!skipLeaveCall && prev && ONLINE && ONLINE.leaveCompQueue) {
      try { ONLINE.leaveCompQueue(prev, { keepalive: Boolean(keepalive) }); } catch {}
    }
  }

  async function startCompetitiveMatchmaking(opts = {}) {
    if (compIntroActive || compFinishActive) return;
    if (run && run.active) {
      SFX.hit();
      showToast('진행 중인 경기가 끝난 뒤 경쟁전 매칭을 시작할 수 있습니다.');
      return;
    }
    if (compQueueState && !compQueueState.cancelled) {
      SFX.click();
      openCompMatchOverlay();
      return;
    }

    // STRICT SINGLE-MATCH RULE: Cannot start another match until current match finishes & is settled!
    const activeMatch = getActiveCompPendingMatch();
    if (activeMatch) {
      if (!activeMatch.settled) {
        SFX.hit();
        showToast('진행 중인 경쟁전 경기가 끝난 뒤 다시 매칭할 수 있습니다! (1경기씩 진행)');
        openActiveCompMatchModal();
      } else {
        SFX.click();
        showToast('종료된 경기 결과를 먼저 확인해 주세요!');
        showCompFinalResultModal(activeMatch);
      }
      return;
    }

    // STRICT RULE: Only real Google/Apple-linked players may enter Competitive Matchmaking!
    const myAuth = save.auth || { provider: 'guest', uid: '', nickname: '게스트' };
    const isLinked = Boolean(ONLINE && ONLINE.isRankedProvider(myAuth.provider));
    if (!isLinked || !myAuth.uid) {
      SFX.hit();
      showToast('경쟁전 매칭은 Google 또는 Apple 계정 연동 플레이어만 참여할 수 있습니다!');
      openLoginOverlay();
      return;
    }

    // 2v2 PARTY DUAL-READY GATE: Both me AND my party partner MUST press PLAY! before matchmaking starts!
    const reqMode = ((opts && opts.compMode) || selectedCompMode) === '2v2' ? '2v2' : '1v1';
    if (reqMode === '2v2' && compDuoState.status === 'inviting') {
      SFX.hit();
      showToast('초대한 친구가 수락하거나 [초대 취소] 후 매칭할 수 있습니다.');
      return;
    }
    if (reqMode === '2v2' && compDuoState.status === 'ready' && compDuoState.partyId && !(opts && opts.fromDualReady)) {
      if (compDuoState.myPlayReady) {
        compDuoState.myPlayReady = false;
        SFX.click();
        await syncCompDuoNow('ready');
        renderCompModeAndDuoUI();
        updateCompLobbyMatchStateUI();
        showToast('2대2 준비 완료를 취소했습니다.');
        return;
      }
      if (!compDuoState.partnerPlayReady) {
        compDuoState.myPlayReady = true;
        SFX.coin(2);
        await syncCompDuoNow('play_ready');
        renderCompModeAndDuoUI();
        updateCompLobbyMatchStateUI();
        showToast(`준비 완료! 팀원 [${compDuoState.partnerNick}] 님도 PLAY!를 누르면 매칭이 시작됩니다.`);
        return;
      }
      // Partner ALREADY pressed PLAY -> Both ready! Launch 2v2 matchmaking immediately!
      compDuoState.myPlayReady = false;
      compDuoState.partnerPlayReady = false;
      compDuoState.chatOpen = false;
      renderCompModeAndDuoUI();
    }

    flushPendingCompQueueCleanup(true);
    cancelCompetitiveMatchmaking(true);
    if (el.compResultOverlay) el.compResultOverlay.classList.add('hidden');
    if (el.compWaitOverlay) el.compWaitOverlay.classList.add('hidden');
    SFX.click();

    const compMode = ((opts && opts.compMode) || selectedCompMode) === '2v2' ? '2v2' : '1v1';
    const is2v2 = compMode === '2v2';
    const totalSlots = is2v2 ? 4 : 2;
    const modeLabel = is2v2 ? '2대2' : '1대1';
    const activePartyId = (is2v2 && compDuoState.status === 'ready' && compDuoState.partyId) ? compDuoState.partyId : '';
    const activePartnerUid = (is2v2 && compDuoState.status === 'ready' && compDuoState.partnerUid) ? compDuoState.partnerUid : '';

    const myChar = getCharDef(save.selectedChar);
    const myStats = getCharStats(myChar);
    const mySkin = getEquippedSkin(myChar.id);
    const myProfMeta = buildMyBoardProfileMeta(myChar, mySkin);
    const myUid = String(myAuth.uid);
    const myNick = myAuth.nickname || `나 (${myChar.name})`;
    const myTrophies = Math.max(0, Math.floor(save.trophies || 0));
    const myTier = DATA.getCompTier(myTrophies);
    const myPlat = (ONLINE && ONLINE.detectClientPlatform) ? ONLINE.detectClientPlatform() : { id: 'pc', label: 'PC' };
    const myTierBand = (ONLINE && ONLINE.getCompTierBand) ? ONLINE.getCompTierBand(myTrophies) : (myTrophies < 3000 ? 'bs' : (myTrophies < 6000 ? 'gp' : 'dm'));
    const aiMaxTrophies = DATA.COMP_AI_MAX_TROPHIES ?? 2999;
    const allowAiFallback = myTrophies <= aiMaxTrophies;

    const myQueueInfo = {
      uid: myUid,
      provider: myAuth.provider,
      nickname: myNick,
      charId: myChar.id,
      skinId: mySkin ? mySkin.id : null,
      profileCharId: myProfMeta.profileCharId,
      profileSkinId: myProfMeta.profileSkinId,
      trophies: myTrophies,
      tierBand: myTierBand,
      compMode,
      partyId: activePartyId,
      partnerUid: activePartnerUid,
      platform: myPlat,
      queuedAt: (ONLINE && ONLINE.getCompServerNow) ? ONLINE.getCompServerNow() : Date.now()
    };

    const meEntry = {
      uid: myUid,
      provider: myAuth.provider,
      nickname: myNick,
      charId: myChar.id,
      skinId: mySkin ? mySkin.id : null,
      profileCharId: myProfMeta.profileCharId,
      profileSkinId: myProfMeta.profileSkinId,
      trophies: myTrophies,
      tierName: myTier.name,
      tierColor: myTier.color,
      team: 0,
      partyId: activePartyId,
      platform: myPlat.id,
      platformLabel: myPlat.label,
      isMe: true,
      isHuman: true,
      score: 0,
      finished: false
    };

    // Signal duo partner so both ready players enter the 2v2 queue together (preserving chat history!)
    if (is2v2 && activePartyId && activePartnerUid) {
      syncCompDuoNow('queueing');
    }

    const AI_FALLBACK_DELAY_SEC = 60;
    const token = Date.now() + Math.random();
    const q = {
      token,
      cancelled: false,
      compMode,
      totalSlots,
      roomId: `local_${Date.now()}`,
      safeUid: myUid,
      online: false,
      myQueueInfo,
      meEntry,
      tierBand: myTierBand,
      players: [meEntry],
      waitSec: 0,
      leaderWaitSec: 0,
      isLeader: true,
      aiStarted: false,
      allowAiFallback,
      pollTimer: null,
      hbTimer: null,
      fillTimer: null,
      waitTimer: null,
      startTimer: null,
      launching: false,
      launchSecLeft: 3,
      fullGroupTicks: 0
    };
    compQueueState = q;

    const updateQueueStatusText = () => {
      if (!compQueueState || compQueueState !== q || q.cancelled) return;
      if (el.compMatchRuleNote) {
        el.compMatchRuleNote.textContent = allowAiFallback
          ? `${modeLabel} 크로스 플레이 · 1대1·2대2 트로피 공유 · 1분 대기 시 실버 이하 AI 보충`
          : `${modeLabel} 크로스 플레이 · 골드 이상 실제 유저 전용 · 1대1·2대2 트로피 공유`;
      }
      if (el.compMatchStatus && !q.launching) {
        const waitDisp = formatQueueClock(q.waitSec);
        if (q.aiStarted) {
          el.compMatchStatus.textContent = `1분 경과 · 실버 이하 AI 보충 완료 (${q.players.length} / ${totalSlots})`;
        } else {
          el.compMatchStatus.textContent = q.allowAiFallback
            ? `${modeLabel} 실제 러너 탐색 중... (${q.players.length} / ${totalSlots} · ${waitDisp} / 1분 후 AI 보충)`
            : `${modeLabel} 골드+ 크로스 플레이 탐색 중... (${q.players.length} / ${totalSlots} · ${waitDisp})`;
        }
      }
      updateCompOwQueueBarUI();
    };

    if (el.btnCompMatchCancel) el.btnCompMatchCancel.disabled = false;
    if (el.btnCompMatchMinimize) el.btnCompMatchMinimize.classList.remove('hidden');
    renderCompMatchGrid(q.players, compMode);
    updateQueueStatusText();

    if (opts && opts.openModal) {
      openCompMatchOverlay();
    } else {
      if (el.compMatchOverlay) el.compMatchOverlay.classList.add('hidden');
      if (!opts.autoFromDuo) {
        showToast(`${modeLabel} 경쟁전 매칭 시작! 상단 배너를 보며 다른 콘텐츠를 자유롭게 즐길 수 있습니다.`);
      }
    }

    const toHumanEntry = (rp, teamVal = 0) => {
      const t = DATA.getCompTier(rp.trophies || 0);
      return {
        uid: String(rp.uid),
        provider: rp.provider || 'google',
        nickname: rp.nickname || '날씨러너',
        charId: rp.charId || 'umbrella_master',
        skinId: rp.skinId || null,
        profileCharId: rp.profileCharId || rp.charId || 'umbrella_master',
        profileSkinId: rp.profileSkinId !== undefined ? rp.profileSkinId : (rp.skinId || null),
        trophies: Math.max(0, Math.floor(rp.trophies || 0)),
        tierName: t.name,
        tierColor: t.color,
        team: Number(teamVal) === 1 ? 1 : 0,
        partyId: rp.partyId || '',
        platform: rp.platform || 'pc',
        platformLabel: rp.platformLabel || (rp.platform === 'android' ? 'Android' : (rp.platform === 'ios' ? 'iOS' : (rp.platform === 'ipad' ? 'iPad' : 'PC'))),
        isMe: String(rp.uid) === myUid,
        isHuman: true,
        score: 0,
        finished: false
      };
    };

    const launchSyncedMatch = async (roomId, humanRoster, teamMapArg = null, wroteLaunching = false) => {
      if (q.launching || q.cancelled || compQueueState !== q) return;
      q.launching = true;
      q.roomId = roomId || `local_${Date.now()}`;
      playedCompRoomIds.add(String(q.roomId));
      clearCompQueueTimers(q);
      if (el.btnCompMatchCancel) el.btnCompMatchCancel.disabled = true;
      if (el.btnCompMatchMinimize) el.btnCompMatchMinimize.classList.add('hidden');

      // Immediately clear queue node for non-leaders (and after 4.5s handoff window for leader) so exited players NEVER get pulled into a ghost rematch!
      if (q.online && ONLINE && ONLINE.leaveCompQueue && q.myQueueInfo) {
        const leaveSnapshot = { ...q.myQueueInfo };
        if (wroteLaunching) {
          flushPendingCompQueueCleanup(true);
          lastLaunchedQueueInfo = leaveSnapshot;
          leaderQueueCleanupTimer = setTimeout(() => {
            leaderQueueCleanupTimer = null;
            if (lastLaunchedQueueInfo === leaveSnapshot) {
              lastLaunchedQueueInfo = null;
              if (!compQueueState || compQueueState.cancelled) {
                try { ONLINE.leaveCompQueue(leaveSnapshot); } catch {}
              }
            }
          }, 4500);
        } else {
          try { ONLINE.leaveCompQueue(leaveSnapshot); } catch {}
        }
      }

      const teamMap = (teamMapArg && Object.keys(teamMapArg).length)
        ? teamMapArg
        : assignTeamsForCompPool(humanRoster || [meEntry], compMode);

      const finalPlayers = [];
      const seenUids = new Set();
      const usedNames = new Set();
      (humanRoster || [meEntry]).forEach((hp) => {
        if (!hp || !hp.uid || seenUids.has(hp.uid) || finalPlayers.length >= totalSlots) return;
        const tm = teamMap[String(hp.uid)] !== undefined ? (Number(teamMap[String(hp.uid)]) === 1 ? 1 : 0) : (Number(hp.team) === 1 ? 1 : 0);
        seenUids.add(hp.uid);
        usedNames.add(hp.nickname || '');
        finalPlayers.push({ ...hp, team: tm, score: 0, finished: false });
      });
      if (!seenUids.has(myUid)) {
        const myTm = teamMap[myUid] !== undefined ? (Number(teamMap[myUid]) === 1 ? 1 : 0) : 0;
        finalPlayers.unshift({ ...meEntry, team: myTm, score: 0, finished: false });
        seenUids.add(myUid);
        usedNames.add(meEntry.nickname);
      }

      // Fill remaining slots with deterministically seeded AI rivals balanced across teams!
      if (finalPlayers.length < totalSlots) {
        const rng = createSeededRng(q.roomId);
        const rateSpread = [0.84, 0.96, 1.08, 1.18];
        for (let i = rateSpread.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          const tmp = rateSpread[i]; rateSpread[i] = rateSpread[j]; rateSpread[j] = tmp;
        }
        const teamCap = is2v2 ? 2 : 1;
        let cursor = 0;
        while (finalPlayers.length < totalSlots) {
          const cnt0 = finalPlayers.filter((x) => x.team === 0).length;
          const nextTeam = cnt0 < teamCap ? 0 : 1;
          const mult = rateSpread[cursor % rateSpread.length] || 1.0;
          cursor += 1;
          finalPlayers.push(createCompRival(cursor, myTrophies, myStats.scoreMult, usedNames, mult, rng, nextTeam));
        }
      }

      const myFinalEntry = finalPlayers.find((p) => p.isMe);
      const myTeamVal = myFinalEntry ? myFinalEntry.team : 0;
      q.players = finalPlayers;
      renderCompMatchGrid(q.players, compMode);

      // Register live match room entry on RTDB (2-level strict-rule-safe path!)
      if (q.online && !q.roomId.startsWith('local_') && ONLINE && ONLINE.joinCompActiveRoom) {
        ONLINE.joinCompActiveRoom(q.roomId, { ...q.myQueueInfo, team: myTeamVal }).catch(() => {});
      }

      clearCompQueueTimers(q);
      compQueueState = null;
      if (el.compMatchOverlay) el.compMatchOverlay.classList.add('hidden');
      updateCompOwQueueBarUI();

      const inSkirmishRun = Boolean(run && run.active && run.gameMode !== 'competitive');
      if (inSkirmishRun) {
        const bankedCoins = Math.max(0, Math.floor(run.coinsCollected || 0));
        if (bankedCoins > 0) {
          save.gold += bankedCoins;
          save.totalCoinsEver = (save.totalCoinsEver || 0) + bankedCoins;
          persistSave(false);
        }
        run.active = false;
        run = null;
        paused = false;
        cancelRunCountdown();
        releaseAllControlButtons();
        if (el.pauseOverlay) el.pauseOverlay.classList.add('hidden');
        if (el.gameoverOverlay) el.gameoverOverlay.classList.add('hidden');
        showToast(`${modeLabel} 경쟁전 매칭 완료! (진행 중 코인 자동 저장)`);
      } else {
        closeBrowsingModalsForCompLaunch();
      }

      if (is2v2 && activePartyId && activePartnerUid) {
        compDuoState.myPlayReady = false;
        compDuoState.partnerPlayReady = false;
        syncCompDuoNow('ready');
      }

      const dur = DATA.COMP_MATCH_DURATION || 60;
      const initNowMs = Date.now();
      const matchCfg = {
        compMode,
        myTeam: myTeamVal,
        hadFriendDuo: Boolean(activePartyId),
        roomId: q.roomId,
        safeUid: q.safeUid,
        online: q.online,
        myMeta: {
          provider: myAuth.provider,
          nickname: myNick,
          charId: myChar.id,
          skinId: mySkin ? mySkin.id : null,
          trophies: myTrophies,
          team: myTeamVal,
          platform: myPlat.id,
          platformLabel: myPlat.label
        },
        duration: dur,
        startedAt: initNowMs,
        endsAt: initNowMs + dur * 1000,
        participants: q.players.slice(0, totalSlots).map((p) => ({ ...p, score: 0, finished: false })),
        syncTimer: 0,
        pollTimer: 0,
        lastRank: 1,
        finished: false
      };

      // Apple fluid lobby object departure -> Brawl Stars VS battle intro -> 3,2,1 countdown into the track!
      const beginCompIntroAndRun = () => {
        playCompStartTransition(matchCfg, () => {
          const startNowMs = Date.now();
          matchCfg.startedAt = startNowMs;
          matchCfg.endsAt = startNowMs + dur * 1000;
          startRun({ mode: 'competitive', compMatch: matchCfg, fromCompIntro: true, countdownDelayMs: 260 });
        });
      };
      if (!inSkirmishRun && (currentTab === 'home' || currentTab === 'comp')) {
        launchCompMatchWithAppleTransition(beginCompIntroAndRun);
      } else {
        beginCompIntroAndRun();
      }
    };

    const applyQueueSnapshot = async (entries, serverNow) => {
      if (q.cancelled || q.launching || compQueueState !== q) return;
      const list = Array.isArray(entries) ? entries : [];

      // 1. Check if ANY group leader already launched a FRESH match that includes me (never re-enter an already-played or stale match!)
      const myQueuedAt = Number(q.myQueueInfo && q.myQueueInfo.queuedAt) || 0;
      const launcher = list.find((p) => {
        if (!p || p.state !== 'launching' || !p.matchRoomId || !Array.isArray(p.rosterUids)) return false;
        if (!p.rosterUids.includes(myUid)) return false;
        if (playedCompRoomIds.has(String(p.matchRoomId))) return false;
        const pUpdatedAt = Number(p.updatedAt) || 0;
        const pLaunchAt = Number(p.launchAt) || 0;
        if (myQueuedAt > 0 && pUpdatedAt > 0 && pUpdatedAt < myQueuedAt - 2000) return false;
        if (pLaunchAt > 0 && serverNow > pLaunchAt + 5000) return false;
        return true;
      });
      if (launcher) {
        const rosterMap = new Map();
        list.forEach((p) => { if (p && p.uid) rosterMap.set(String(p.uid), p); });
        const tMap = (launcher.teamMap && typeof launcher.teamMap === 'object') ? launcher.teamMap : {};
        const matchedHumans = launcher.rosterUids
          .map((uid) => {
            const sUid = String(uid);
            const tm = tMap[sUid] !== undefined ? Number(tMap[sUid]) : 0;
            if (sUid === myUid) return { ...meEntry, team: tm };
            return rosterMap.get(sUid) ? toHumanEntry(rosterMap.get(sUid), tm) : null;
          })
          .filter(Boolean);
        await launchSyncedMatch(launcher.matchRoomId, matchedHumans, tMap, false);
        return;
      }

      // 2. Gather compatible searching humans in the SAME compMode (1v1 or 2v2) across ALL platforms
      const widenHighTier = q.waitSec >= 20 && (q.tierBand === 'gp' || q.tierBand === 'dm');
      const compatible = list.filter((p) => {
        if (!p || !p.uid || p.state !== 'searching') return false;
        if (p.matchRoomId) return false;
        const pUpdated = Number(p.updatedAt) || 0;
        if (pUpdated > 0 && (serverNow - pUpdated) > 10500) return false;
        const pMode = p.compMode === '2v2' ? '2v2' : '1v1';
        if (pMode !== compMode) return false;
        if (activePartyId && p.partyId === activePartyId) return true; // Duo partner ALWAYS matches regardless of tier diff!
        const pb = p.tierBand || ((Number(p.trophies) || 0) < 3000 ? 'bs' : ((Number(p.trophies) || 0) < 6000 ? 'gp' : 'dm'));
        if (pb === q.tierBand) return true;
        if (widenHighTier && (pb === 'gp' || pb === 'dm')) return true;
        return false;
      });
      if (!compatible.some((p) => String(p.uid) === myUid)) {
        compatible.push({
          ...myQueueInfo,
          platform: myPlat.id,
          platformLabel: myPlat.label,
          state: 'searching',
          updatedAt: serverNow
        });
      }

      compatible.sort((a, b) => {
        const qa = Number(a.queuedAt) || Number(a.updatedAt) || 0;
        const qb = Number(b.queuedAt) || Number(b.updatedAt) || 0;
        return (qa - qb) || String(a.uid).localeCompare(String(b.uid));
      });

      // Keep duo partner adjacent in pool!
      let myPool = [];
      if (is2v2 && activePartyId) {
        const duoGroup = compatible.filter((p) => p.partyId === activePartyId).slice(0, 2);
        const others = compatible.filter((p) => p.partyId !== activePartyId).slice(0, totalSlots - duoGroup.length);
        myPool = [...duoGroup, ...others];
      } else {
        const myIdx = Math.max(0, compatible.findIndex((p) => String(p.uid) === myUid));
        const chunkStart = Math.floor(myIdx / totalSlots) * totalSlots;
        myPool = compatible.slice(chunkStart, chunkStart + totalSlots);
      }

      const leader = myPool[0] || null;
      q.isLeader = Boolean(leader && String(leader.uid) === myUid);
      const leaderQueued = leader ? (Number(leader.queuedAt) || Number(leader.updatedAt) || serverNow) : serverNow;
      q.leaderWaitSec = Math.max(q.waitSec, Math.floor(Math.max(0, serverNow - leaderQueued) / 1000));

      const tMap = assignTeamsForCompPool(myPool, compMode);
      const prevSig = q.players.map((x) => `${x.uid}:${x.team}`).join(',');
      const nextPlayers = myPool.map((rp) => {
        const sUid = String(rp.uid);
        const tm = tMap[sUid] !== undefined ? tMap[sUid] : 0;
        return sUid === myUid ? { ...meEntry, team: tm } : toHumanEntry(rp, tm);
      });
      q.players = nextPlayers;
      const nextSig = nextPlayers.map((x) => `${x.uid}:${x.team}`).join(',');
      if (nextSig !== prevSig) {
        if (nextPlayers.length > prevSig.split(',').filter(Boolean).length) SFX.click();
        renderCompMatchGrid(q.players, compMode);
      }
      updateQueueStatusText();

      // 3. Full match found (2 players for 1v1, 4 players for 2v2) -> launch immediately!
      if (myPool.length >= totalSlots) {
        q.fullGroupTicks += 1;
        const deterministicRoomId = `cm_${compMode}_${String((leader && leader.uid) || myUid).slice(0, 8)}_${Math.floor(leaderQueued / 1000)}`;
        if (q.isLeader || q.fullGroupTicks >= 3) {
          const rosterUids = myPool.map((p) => String(p.uid));
          if (q.online && ONLINE && ONLINE.heartbeatCompQueue) {
            await ONLINE.heartbeatCompQueue(q.myQueueInfo, {
              state: 'launching',
              matchRoomId: deterministicRoomId,
              rosterUids,
              teamMap: tMap,
              launchAt: serverNow + 3500
            });
          }
          await launchSyncedMatch(deterministicRoomId, nextPlayers, tMap, true);
        }
      } else {
        q.fullGroupTicks = 0;
      }
    };

    // Join shared cross-platform RTDB queue
    if (ONLINE && ONLINE.joinCompQueue) {
      try {
        const res = await ONLINE.joinCompQueue(myQueueInfo);
        if (q.cancelled || compQueueState !== q) return;
        if (res && res.rejected === 'google_required') {
          cancelCompetitiveMatchmaking(true);
          showToast('Google 또는 Apple 계정 연동이 필요합니다.');
          openLoginOverlay();
          return;
        }
        if (res) {
          q.online = Boolean(res.online);
          if (res.queuedAt) q.myQueueInfo.queuedAt = res.queuedAt;
          await applyQueueSnapshot(res.entries || [], res.serverNow || Date.now());
        }
      } catch {}
    }
    if (q.cancelled || q.launching || compQueueState !== q) return;

    // Poll cross-platform RTDB queue every 1.5s
    if (ONLINE && ONLINE.pollCompQueue) {
      q.pollTimer = setInterval(async () => {
        if (q.cancelled || q.launching || compQueueState !== q) return;
        try {
          const polled = await ONLINE.pollCompQueue();
          if (!polled || q.cancelled || q.launching || compQueueState !== q) return;
          if (polled.online) q.online = true;
          await applyQueueSnapshot(polled.entries || [], polled.serverNow || Date.now());
        } catch {}
      }, 1500);
    }

    // Send live server-timestamp heartbeat every 4s
    if (ONLINE && ONLINE.heartbeatCompQueue) {
      q.hbTimer = setInterval(async () => {
        if (q.cancelled || q.launching || compQueueState !== q) return;
        try {
          const hbRes = await ONLINE.heartbeatCompQueue(q.myQueueInfo, { state: 'searching' });
          if (hbRes && hbRes.ok) q.online = true;
        } catch {}
      }, 4000);
    }

    // 1-second live wait clock: updates Overwatch top bar & triggers Bronze/Silver AI fill at 60s
    q.waitTimer = setInterval(async () => {
      if (q.cancelled || q.launching || compQueueState !== q) return;
      q.waitSec += 1;
      updateQueueStatusText();

      if (q.allowAiFallback && !q.aiStarted) {
        const readyForLeaderFill = q.isLeader && (q.waitSec >= AI_FALLBACK_DELAY_SEC || q.leaderWaitSec >= AI_FALLBACK_DELAY_SEC);
        const readyForFallbackFill = !q.online ? (q.waitSec >= AI_FALLBACK_DELAY_SEC) : (q.waitSec >= AI_FALLBACK_DELAY_SEC + 5);
        if (readyForLeaderFill || readyForFallbackFill) {
          q.aiStarted = true;
          updateQueueStatusText();
          const serverNow = (ONLINE && ONLINE.getCompServerNow) ? ONLINE.getCompServerNow() : Date.now();
          const roomId = q.online
            ? `cm_${compMode}_${myUid.slice(0, 8)}_${Math.floor(serverNow / 1000)}`
            : `local_${Date.now()}`;
          const tMap = assignTeamsForCompPool(q.players, compMode);
          const rosterUids = q.players.map((p) => String(p.uid));
          if (q.online && ONLINE && ONLINE.heartbeatCompQueue) {
            try {
              await ONLINE.heartbeatCompQueue(q.myQueueInfo, {
                state: 'launching',
                matchRoomId: roomId,
                rosterUids,
                teamMap: tMap,
                launchAt: serverNow + 3500
              });
            } catch {}
          }
          await launchSyncedMatch(roomId, q.players, tMap, Boolean(q.online));
        }
      }
    }, 1000);
  }

  // ===================== COOKIE RUN OVENBREAK BACKGROUND MATCH WAIT & SETTLEMENT =====================
  let activeWaitMatchId = null;

  function ensurePendingCompMatches() {
    if (!Array.isArray(save.pendingCompMatches)) save.pendingCompMatches = [];
    return save.pendingCompMatches;
  }

  function renderCompWaitModal(m) {
    if (!m || !el.compWaitOverlay) return;
    const now = Date.now();
    const remSec = Math.max(0, Math.ceil((m.endsAt - now) / 1000));
    const is2v2 = m.compMode === '2v2';
    const myTeam = Number(m.myTeam) === 1 ? 1 : 0;
    const list = (m.participants || []).slice().sort((a, b) => (b.score - a.score) || (a.isMe ? -1 : (b.isMe ? 1 : 0)));
    const doneCnt = list.filter((p) => p.finished).length;

    let leadLabel = '잠정 동점';
    let leadTop = false;
    let allySum = 0;
    let enemySum = 0;
    if (is2v2) {
      allySum = list.filter((p) => (Number(p.team) === 1 ? 1 : 0) === myTeam).reduce((s, p) => s + Math.floor(p.score || 0), 0);
      enemySum = list.filter((p) => (Number(p.team) === 1 ? 1 : 0) !== myTeam).reduce((s, p) => s + Math.floor(p.score || 0), 0);
      leadLabel = allySum > enemySum ? '팀 합산 우세' : (allySum < enemySum ? '팀 합산 열세' : '팀 합산 동점');
      leadTop = allySum >= enemySum;
    } else {
      const opp = list.find((p) => !p.isMe);
      const mySc = Math.floor(m.myScore || 0);
      const oppSc = Math.floor((opp && opp.score) || 0);
      leadLabel = mySc > oppSc ? '잠정 우세' : (mySc < oppSc ? '잠정 열세' : '잠정 동점');
      leadTop = mySc >= oppSc;
    }

    if (el.compWaitTeamBanner) {
      el.compWaitTeamBanner.classList.toggle('hidden', !is2v2);
      if (is2v2) {
        el.compWaitTeamBanner.innerHTML = `
          <div class="comp-res-tb-side ally">
            <span>우리팀 합산 (초록)</span>
            <strong>${allySum.toLocaleString('ko-KR')}점</strong>
          </div>
          <div class="comp-vs-badge">VS</div>
          <div class="comp-res-tb-side enemy">
            <span>상대팀 합산 (빨강)</span>
            <strong>${enemySum.toLocaleString('ko-KR')}점</strong>
          </div>
        `;
      }
    }

    if (el.compWaitBarTitle) {
      el.compWaitBarTitle.textContent = m.leftEarly
        ? `${is2v2 ? '2대2' : '1대1'} 중도 퇴장 · 다른 러너 대기 중`
        : `${is2v2 ? '2대2' : '1대1'} 경기 종료 · 다른 러너 대기 중`;
    }
    if (el.compWaitScoreLbl) {
      el.compWaitScoreLbl.textContent = m.leftEarly ? '퇴장 시점 반영 점수' : '내 최종 점수';
    }
    if (el.compWaitRuleNote) {
      el.compWaitRuleNote.textContent = m.leftEarly
        ? '나간 시점의 점수가 반영되었습니다. 모든 참가자가 끝나야 최종 결과가 확정됩니다.'
        : (is2v2
          ? '2대2는 팀원과 합산 점수가 더 높은 팀이 승리합니다. 대기하는 동안 다른 콘텐츠를 즐길 수 있습니다.'
          : '모든 참가자가 경기를 마칠 때까지 기다리는 동안 다른 콘텐츠를 즐길 수 있습니다.');
    }
    if (el.compWaitTimerPill) el.compWaitTimerPill.textContent = `${remSec}s`;
    if (el.compWaitMyScore) el.compWaitMyScore.textContent = `${Math.floor(m.myScore || 0).toLocaleString('ko-KR')}점`;
    if (el.compWaitProvRank) {
      el.compWaitProvRank.textContent = leadLabel;
      el.compWaitProvRank.className = `comp-res-rank-pill${leadTop ? ' top1' : ''}`;
    }
    if (el.compWaitDoneCount) el.compWaitDoneCount.textContent = `완료 ${doneCnt} / ${list.length}명`;
    if (el.compWaitList) {
      el.compWaitList.innerHTML = list.map((p, idx) => {
        const avInfo = getProfileAvatarInfo({ avatarCharId: p.charId, avatarSkinId: p.skinId }, p.charId, p.skinId, p.isMe);
        const pTier = DATA.getCompTier(p.trophies || 0);
        const isAlly = is2v2 && (Number(p.team) === 1 ? 1 : 0) === myTeam;
        const teamCls = is2v2 ? (isAlly ? ' team-ally' : ' team-enemy') : '';
        return `
          <div class="comp-res-row${p.isMe ? ' me' : ''}${teamCls}">
            <span class="comp-res-rk">${idx + 1}</span>
            <img src="${avInfo.src}" alt="" class="comp-res-av" style="${avInfo.filter ? `filter:${avInfo.filter};` : ''}" />
            <img src="${getTierImgUrl(pTier)}" alt="${pTier.name}" class="comp-res-tier-mini" />
            <span class="comp-res-name">${escapeNickHtml(p.nickname)}${p.isMe ? ' <span class="comp-me-tag">나</span>' : ''}</span>
            <span class="comp-res-sc">${Math.floor(p.score || 0).toLocaleString('ko-KR')}점</span>
            <span class="comp-wait-st ${p.finished ? 'done' : 'live'}">${p.finished ? '완료' : '경기 중'}</span>
          </div>
        `;
      }).join('');
    }
  }

  function updateCompPendingPill() {
    if (!el.compPendingPill) return;
    const list = ensurePendingCompMatches().filter((m) => m && !m.claimed);
    const hideDuringRun = Boolean(run && run.active);
    if (list.length === 0 || hideDuringRun) {
      el.compPendingPill.classList.add('hidden');
      return;
    }
    const readyMatch = list.find((m) => m.settled);
    const target = readyMatch || list[0];
    el.compPendingPill.classList.remove('hidden');
    el.compPendingPill.classList.toggle('ready', Boolean(readyMatch));
    if (el.compPendingPillTxt) {
      if (readyMatch) {
        el.compPendingPillTxt.textContent = '경쟁전 결과 도착! 확인하기';
      } else {
        const remSec = Math.max(1, Math.ceil((target.endsAt - Date.now()) / 1000));
        const doneCnt = (target.participants || []).filter((p) => p.finished).length;
        el.compPendingPillTxt.textContent = `경쟁전 집계 중 (${doneCnt}/${(target.participants || []).length}) · ${remSec}s`;
      }
    }
  }

  let compResAnimSeq = 0;
  let compResFxRaf = 0;

  function stopCompResultAnim() {
    compResAnimSeq += 1;
    if (compResFxRaf) {
      cancelAnimationFrame(compResFxRaf);
      compResFxRaf = 0;
    }
    if (el.compResFxCanvas) {
      const ctx = el.compResFxCanvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, el.compResFxCanvas.width, el.compResFxCanvas.height);
    }
  }

  function spawnCompResultBurst(tierColor, isPromotion = false) {
    const canvas = el.compResFxCanvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || 460));
    const h = Math.max(120, Math.round(rect.height || 168));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Emit from the giant centerpiece tier emblem!
    let ox = w * 0.5;
    let oy = h * 0.42;
    if (el.compResEmblemWrap) {
      const er = el.compResEmblemWrap.getBoundingClientRect();
      if (er.width > 0 && rect.width > 0) {
        ox = (er.left - rect.left) + er.width * 0.5;
        oy = (er.top - rect.top) + er.height * 0.5;
      }
    }

    const palette = isPromotion
      ? [tierColor || '#ffe554', '#ffe866', '#ffffff', '#7df2ff', '#ff94d6']
      : [tierColor || '#6affb0', '#ffe866', '#ffffff'];
    const count = isPromotion ? 110 : 42;
    const particles = [];
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
      const spd = isPromotion ? (140 + Math.random() * 340) : (80 + Math.random() * 190);
      particles.push({
        x: ox + (Math.random() - 0.5) * 18,
        y: oy + (Math.random() - 0.5) * 18,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (isPromotion ? 65 : 30),
        size: isPromotion ? (4.0 + Math.random() * 5.8) : (2.8 + Math.random() * 3.8),
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 10,
        color: palette[i % palette.length],
        kind: (i % 3 === 0) ? 'star' : ((i % 3 === 1) ? 'ribbon' : 'spark'),
        life: 0,
        maxLife: isPromotion ? (0.95 + Math.random() * 0.85) : (0.65 + Math.random() * 0.45)
      });
    }

    const shockwaves = isPromotion
      ? [
          { r: 14, maxR: Math.max(w, h) * 0.65, life: 0, maxLife: 0.65, color: '#ffffff', width: 5.5 },
          { r: 8, maxR: Math.max(w, h) * 0.88, life: 0, maxLife: 0.88, color: tierColor || '#ffe866', width: 4.5 }
        ]
      : [{ r: 12, maxR: Math.min(w, h) * 0.42, life: 0, maxLife: 0.52, color: tierColor || '#6affb0', width: 3 }];

    if (compResFxRaf) cancelAnimationFrame(compResFxRaf);
    let prevTs = performance.now();

    const drawStar = (x, y, sz, rot) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const rad = (k % 2 === 0) ? sz : sz * 0.38;
        const a = (Math.PI * k) / 4;
        if (k === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
        else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const step = (ts) => {
      const dt = Math.min(0.05, Math.max(0.008, (ts - prevTs) / 1000));
      prevTs = ts;
      ctx.clearRect(0, 0, w, h);

      let alive = false;
      for (let i = 0; i < shockwaves.length; i++) {
        const sw = shockwaves[i];
        sw.life += dt;
        if (sw.life < sw.maxLife) {
          alive = true;
          const p = sw.life / sw.maxLife;
          const ease = 1 - Math.pow(1 - p, 3);
          const rad = sw.r + (sw.maxR - sw.r) * ease;
          ctx.save();
          ctx.globalAlpha = Math.max(0, (1 - p) * 0.82);
          ctx.strokeStyle = sw.color;
          ctx.lineWidth = Math.max(1, sw.width * (1 - p * 0.65));
          ctx.beginPath();
          ctx.arc(ox, oy, rad, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        pt.life += dt;
        if (pt.life >= pt.maxLife) continue;
        alive = true;
        pt.vy += 260 * dt;
        pt.vx *= Math.pow(0.96, dt * 60);
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.rot += pt.vrot * dt;
        const p = pt.life / pt.maxLife;
        const alpha = p < 0.72 ? 1 : Math.max(0, (1 - p) / 0.28);

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pt.color;
        if (pt.kind === 'star') {
          drawStar(pt.x, pt.y, pt.size, pt.rot);
        } else if (pt.kind === 'ribbon') {
          ctx.translate(pt.x, pt.y);
          ctx.rotate(pt.rot);
          ctx.fillRect(-pt.size, -pt.size * 0.42, pt.size * 2, pt.size * 0.84);
        } else {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size * 0.62, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (alive) {
        compResFxRaf = requestAnimationFrame(step);
      } else {
        compResFxRaf = 0;
        ctx.clearRect(0, 0, w, h);
      }
    };
    compResFxRaf = requestAnimationFrame(step);
  }

  function applyCompResultTierVisual(tierObj, displayTrophies, basePct, deltaLeftPct, deltaWidthPct, deltaMode) {
    if (!tierObj) return;
    if (el.compResultModalBox) el.compResultModalBox.style.setProperty('--tier-color', tierObj.color);
    if (el.compResEmblemWrap) el.compResEmblemWrap.style.setProperty('--tier-color', tierObj.color);
    if (el.compResOwCard) el.compResOwCard.style.setProperty('--tier-color', tierObj.color);
    if (el.compResTierImg) {
      el.compResTierImg.src = getTierImgUrl(tierObj);
      el.compResTierImg.alt = tierObj.name;
    }
    if (el.compResTierBadge) {
      el.compResTierBadge.textContent = tierObj.name;
      el.compResTierBadge.style.color = tierObj.color;
      el.compResTierBadge.style.borderColor = tierObj.color;
    }
    if (el.compResTrophyTotal) {
      el.compResTrophyTotal.textContent = Math.max(0, Math.round(displayTrophies)).toLocaleString('ko-KR');
    }
    const nextT = tierObj.next || tierObj;
    if (el.compResCurIco) {
      el.compResCurIco.src = getTierImgUrl(tierObj);
      el.compResCurIco.alt = tierObj.name;
    }
    if (el.compResCurLabel) el.compResCurLabel.textContent = tierObj.name;
    if (el.compResNextIco) {
      el.compResNextIco.src = getTierImgUrl(nextT);
      el.compResNextIco.alt = nextT.name;
    }
    if (el.compResNextLabel) el.compResNextLabel.textContent = tierObj.next ? tierObj.next.name : '챔피언 1';

    const curPct = Math.max(0, Math.min(100, deltaMode === 'up' ? (basePct + deltaWidthPct) : basePct));
    if (el.compResOwPct) {
      el.compResOwPct.textContent = tierObj.next ? `${Math.round(curPct)}%` : 'MAX';
      el.compResOwPct.style.color = tierObj.color;
    }
    if (el.compResBarBase) {
      el.compResBarBase.style.width = `${Math.max(0, Math.min(100, basePct)).toFixed(2)}%`;
      el.compResBarBase.style.background = `linear-gradient(90deg, ${tierObj.color}, #ffe866)`;
    }
    if (el.compResBarDelta) {
      el.compResBarDelta.className = `comp-res-bar-delta${deltaMode ? ` ${deltaMode}` : ''}`;
      el.compResBarDelta.style.left = `${Math.max(0, Math.min(100, deltaLeftPct)).toFixed(2)}%`;
      el.compResBarDelta.style.width = `${Math.max(0, Math.min(100, deltaWidthPct)).toFixed(2)}%`;
    }
    if (el.compResBarVal) {
      const disp = Math.max(0, Math.round(displayTrophies));
      const divSpan = tierObj.divSpan || DATA.COMP_DIV_STEP || 300;
      const divMin = tierObj.divMinTrophies || 0;
      const inDiv = Math.max(0, Math.min(divSpan, disp - divMin));
      el.compResBarVal.textContent = tierObj.next
        ? `${inDiv.toLocaleString('ko-KR')} / ${divSpan}`
        : `${disp.toLocaleString('ko-KR')} MAX`;
    }
  }

  function runCompResultProgressionAnim(prevTrophies, newTrophies, actualDelta) {
    stopCompResultAnim();
    const seq = compResAnimSeq;
    const prevTier = DATA.getCompTier(prevTrophies);
    const newTier = DATA.getCompTier(newTrophies);
    const divStep = DATA.COMP_DIV_STEP || 300;

    const getTierObjByDiv = (divIdx) => (
      DATA.getCompTierByDivIndex ? DATA.getCompTierByDivIndex(divIdx) : prevTier
    );

    const pctInTier = (tierObj, val) => {
      if (!tierObj.next) return 100;
      const baseMin = tierObj.divMinTrophies || 0;
      const span = tierObj.divSpan || divStep;
      return Math.max(0, Math.min(100, ((val - baseMin) / span) * 100));
    };

    // Reset promotion/demotion classes
    if (el.compResEmblemWrap) {
      el.compResEmblemWrap.classList.remove('is-morphing-out', 'is-promoted', 'is-demoted');
    }
    if (el.compResultModalBox) {
      el.compResultModalBox.classList.remove('is-promo-shake');
    }
    if (el.compResOwCard) {
      el.compResOwCard.classList.remove('is-tier-up', 'is-tier-down');
    }
    if (el.compResPromoBanner) {
      el.compResPromoBanner.className = 'comp-res-promo-banner hidden';
      el.compResPromoBanner.textContent = '';
    }

    const startPct = pctInTier(prevTier, prevTrophies);
    applyCompResultTierVisual(prevTier, prevTrophies, startPct, startPct, 0, '');

    if (actualDelta === 0) return;

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const sweepSegment = (tierObj, fromVal, toVal, dir, durMs) => new Promise((resolve) => {
      const p0 = pctInTier(tierObj, fromVal);
      const p1 = pctInTier(tierObj, toVal);
      const t0 = performance.now();
      let lastTickAt = 0;

      const frame = (now) => {
        if (compResAnimSeq !== seq) { resolve(false); return; }
        const raw = Math.min(1, Math.max(0, (now - t0) / Math.max(120, durMs)));
        const ease = 1 - Math.pow(1 - raw, 3);
        const curVal = fromVal + (toVal - fromVal) * ease;
        const curPct = p0 + (p1 - p0) * ease;

        if (dir > 0) {
          applyCompResultTierVisual(tierObj, curVal, p0, p0, Math.max(0, curPct - p0), 'up');
        } else {
          applyCompResultTierVisual(tierObj, curVal, curPct, curPct, Math.max(0, p0 - curPct), 'down');
        }

        if (now - lastTickAt >= 78 && raw < 0.98) {
          lastTickAt = now;
          try { SFX.trophyTick(dir, ease); } catch {}
        }

        if (raw < 1) {
          requestAnimationFrame(frame);
        } else {
          applyCompResultTierVisual(tierObj, toVal, p1, p1, 0, '');
          resolve(true);
        }
      };
      requestAnimationFrame(frame);
    });

    (async () => {
      await sleep(360);
      if (compResAnimSeq !== seq) return;

      if (actualDelta > 0) {
        if (newTier.divIndex === prevTier.divIndex) {
          // Same sub-tier trophy rise!
          const ok = await sweepSegment(prevTier, prevTrophies, newTrophies, 1, 1150);
          if (!ok || compResAnimSeq !== seq) return;
          spawnCompResultBurst(newTier.color, false);
          try { SFX.coin(3); } catch {}
        } else {
          // SPECTACULAR OVERWATCH SUB-TIER / MAJOR-TIER PROMOTION!!
          let curDivIdx = prevTier.divIndex;
          let curVal = prevTrophies;
          while (curDivIdx < newTier.divIndex) {
            const curT = getTierObjByDiv(curDivIdx);
            const nextT = getTierObjByDiv(curDivIdx + 1);
            const boundary = nextT.divMinTrophies;

            // Phase 1: Charge bar smoothly to 100% (300/300) of current sub-tier!
            const ok1 = await sweepSegment(curT, curVal, boundary, 1, 720);
            if (!ok1 || compResAnimSeq !== seq) return;

            // Phase 2: Spin-flash morph into the NEW tier/sub-tier + fireworks + fanfare!
            if (el.compResEmblemWrap) {
              el.compResEmblemWrap.classList.remove('is-promoted', 'is-demoted');
              void el.compResEmblemWrap.offsetWidth;
              el.compResEmblemWrap.classList.add('is-morphing-out');
            }
            await sleep(210);
            if (compResAnimSeq !== seq) return;

            applyCompResultTierVisual(nextT, boundary, 0, 0, 0, '');
            if (el.compResEmblemWrap) {
              el.compResEmblemWrap.classList.remove('is-morphing-out');
              void el.compResEmblemWrap.offsetWidth;
              el.compResEmblemWrap.classList.add('is-promoted');
            }
            if (el.compResOwCard) {
              el.compResOwCard.classList.add('is-tier-up');
            }
            if (el.compResultModalBox) {
              el.compResultModalBox.classList.remove('is-promo-shake');
              void el.compResultModalBox.offsetWidth;
              el.compResultModalBox.classList.add('is-promo-shake');
            }
            if (el.compResPromoBanner) {
              const isMajorUp = nextT.index > curT.index;
              el.compResPromoBanner.textContent = isMajorUp
                ? `RANK UP! ${nextT.name} 승급!`
                : `TIER UP! ${nextT.name} 승급!`;
              el.compResPromoBanner.className = 'comp-res-promo-banner up';
            }
            try { SFX.tierPromote(); } catch {}
            haptic(38);
            spawnCompResultBurst(nextT.color, true);

            await sleep(620);
            if (compResAnimSeq !== seq) return;

            curDivIdx += 1;
            curVal = boundary;
          }

          // Phase 3: Sweep remaining trophies into the NEW sub-tier bar!
          if (newTrophies > curVal) {
            await sweepSegment(newTier, curVal, newTrophies, 1, 820);
          } else {
            applyCompResultTierVisual(newTier, newTrophies, pctInTier(newTier, newTrophies), 0, 0, '');
          }
        }
      } else {
        // Trophy drop (Overwatch-style red loss drain!)
        if (newTier.divIndex === prevTier.divIndex) {
          const pNew = pctInTier(prevTier, newTrophies);
          applyCompResultTierVisual(prevTier, prevTrophies, pNew, pNew, Math.max(0, startPct - pNew), 'down');
          await sleep(280);
          if (compResAnimSeq !== seq) return;
          await sweepSegment(prevTier, prevTrophies, newTrophies, -1, 1050);
        } else {
          let curDivIdx = prevTier.divIndex;
          let curVal = prevTrophies;
          while (curDivIdx > newTier.divIndex) {
            const curT = getTierObjByDiv(curDivIdx);
            const lowerT = getTierObjByDiv(curDivIdx - 1);
            const boundary = curT.divMinTrophies;

            const ok1 = await sweepSegment(curT, curVal, boundary, -1, 650);
            if (!ok1 || compResAnimSeq !== seq) return;

            applyCompResultTierVisual(lowerT, boundary, 100, 100, 0, '');
            if (el.compResEmblemWrap) {
              el.compResEmblemWrap.classList.remove('is-promoted', 'is-demoted');
              void el.compResEmblemWrap.offsetWidth;
              el.compResEmblemWrap.classList.add('is-demoted');
            }
            if (el.compResOwCard) el.compResOwCard.classList.add('is-tier-down');
            if (el.compResPromoBanner) {
              el.compResPromoBanner.textContent = `${lowerT.name} 하락`;
              el.compResPromoBanner.className = 'comp-res-promo-banner down';
            }
            try { SFX.tierDemote(); } catch {}
            await sleep(460);
            if (compResAnimSeq !== seq) return;

            curDivIdx -= 1;
            curVal = boundary;
          }
          if (newTrophies < curVal) {
            await sweepSegment(newTier, curVal, newTrophies, -1, 780);
          }
        }
      }
    })();
  }

  let compResShowingBoard = false;

  function setCompResBoardVisible(showBoard) {
    compResShowingBoard = Boolean(showBoard);
    if (el.compResOwCard) el.compResOwCard.classList.toggle('hidden', compResShowingBoard);
    if (el.compResBoardPanel) el.compResBoardPanel.classList.toggle('hidden', !compResShowingBoard);
    if (el.btnCompResToggleBoard) {
      el.btnCompResToggleBoard.textContent = compResShowingBoard ? '진행도 보기' : '경기 순위표';
    }
  }

  function showCompFinalResultModal(m) {
    if (!m || m.claimed) return;
    m.claimed = true;
    const is2v2 = m.compMode === '2v2';
    const modeLbl = is2v2 ? '2대2' : '1대1';
    const myTeam = Number(m.myTeam) === 1 ? 1 : 0;
    const finalList = (m.participants || []).map((p) => ({
      ...p,
      team: Number(p.team) === 1 ? 1 : 0,
      finalScore: Math.max(0, Math.floor(p.isMe ? (m.myScore || 0) : (p.score || 0)))
    }));
    finalList.sort((a, b) => (b.finalScore - a.finalScore) || (a.isMe ? -1 : (b.isMe ? 1 : 0)));

    let allyTotal = 0;
    let enemyTotal = 0;
    if (is2v2) {
      allyTotal = finalList.filter((p) => p.team === myTeam).reduce((s, p) => s + p.finalScore, 0);
      enemyTotal = finalList.filter((p) => p.team !== myTeam).reduce((s, p) => s + p.finalScore, 0);
    } else {
      const meObj = finalList.find((p) => p.isMe);
      const oppObj = finalList.find((p) => !p.isMe);
      allyTotal = meObj ? meObj.finalScore : Math.floor(m.myScore || 0);
      enemyTotal = oppObj ? oppObj.finalScore : 0;
    }

    const outcome = allyTotal > enemyTotal ? 'win' : (allyTotal < enemyTotal ? 'loss' : 'draw');
    const prevTrophies = Math.max(0, Math.floor(save.trophies || 0));
    const prevTier = DATA.getCompTier(prevTrophies);
    const trophyDelta = DATA.getCompMatchTrophyDelta
      ? DATA.getCompMatchTrophyDelta(prevTrophies, outcome)
      : (outcome === 'win' ? 36 : (outcome === 'loss' ? -28 : 0));
    const totalGold = m.baseGoldEarned || 0;

    const newTrophies = Math.max(0, prevTrophies + trophyDelta);
    const newTier = DATA.getCompTier(newTrophies);
    const actualDelta = newTrophies - prevTrophies;

    save.trophies = newTrophies;
    save.compMatches = (save.compMatches || 0) + 1;
    save.compSeasonMatches = (save.compSeasonMatches || 0) + 1;
    save.compSeasonId = DATA.getGameSeasonInfo ? DATA.getGameSeasonInfo().seasonId : 's1';
    if (outcome === 'win') {
      save.compWins = (save.compWins || 0) + 1;
      save.compWinStreak = (save.compWinStreak || 0) + 1;
      if (save.compWinStreak > (save.bestCompWinStreak || 0)) {
        save.bestCompWinStreak = save.compWinStreak;
      }
      ensureTodayMissions();
      save.weeklyMissions.progress.compWins = (save.weeklyMissions.progress.compWins || 0) + 1;
      const spComp = ensureSeasonPass();
      spComp.weeklyMissions.progress.compWins = (spComp.weeklyMissions.progress.compWins || 0) + 1;
      spComp.goldMissions.progress.compWins = (spComp.goldMissions.progress.compWins || 0) + 1;
    } else if (outcome === 'loss') {
      save.compWinStreak = 0;
    }
    const spScoreRef = ensureSeasonPass();
    const matchScoreInt = Math.max(0, Math.floor(m.myScore || 0));
    if (matchScoreInt > (spScoreRef.goldMissions.progress.bestScoreWeek || 0)) {
      spScoreRef.goldMissions.progress.bestScoreWeek = matchScoreInt;
    }
    if ((m.myScore || 0) > (save.compBestScore || 0)) save.compBestScore = m.myScore || 0;
    save.gold += totalGold;
    save.playCount += 1;
    save.totalCoinsEver = (save.totalCoinsEver || 0) + (m.coinsCollected || 0);
    if ((m.maxDodgeCombo || 0) > (save.maxDodgeComboEver || 0)) {
      save.maxDodgeComboEver = m.maxDodgeCombo;
    }

    save.pendingCompMatches = ensurePendingCompMatches().filter((x) => x && !x.claimed);
    persistSave(true);
    renderProfileUI();
    updateCompPendingPill();
    syncMyTrophyProfile();
    if (currentTab === 'comp') renderCompetitiveLobby();
    if (currentTab === 'rank') renderRankingTab();

    if (el.compResOutcomePill) {
      let outTxt = outcome === 'win'
        ? (is2v2 ? '2대2 팀 승리!' : '1대1 승리!')
        : (outcome === 'loss' ? (is2v2 ? '2대2 패배' : '1대1 패배') : `${modeLbl} 무승부`);
      if (m.leftEarly) outTxt += ' · 중도 퇴장';
      const outCls = outcome === 'win' ? 'win' : (outcome === 'loss' ? 'down' : 'up');
      el.compResOutcomePill.textContent = outTxt;
      el.compResOutcomePill.className = `ow-res-outcome-pill ${outCls}`;
    }

    if (el.compResModifiers) {
      const mods = [];
      if (outcome === 'win') {
        mods.push({ cls: 'gold', txt: `${is2v2 ? '2대2 팀 합산 승리' : '1대1 승리'} (+${Math.max(0, actualDelta)})` });
      } else if (outcome === 'loss') {
        mods.push({ cls: 'down', txt: `${is2v2 ? '2대2 팀 패배' : '1대1 패배'} (${actualDelta})` });
      } else {
        mods.push({ cls: 'info', txt: `${modeLbl} 무승부 (0)` });
      }
      if (newTier.divIndex > prevTier.divIndex) {
        mods.push({ cls: 'gold', txt: `${newTier.name} 승급` });
      } else if (newTier.divIndex < prevTier.divIndex) {
        mods.push({ cls: 'down', txt: `${newTier.name} 강등` });
      }
      if (m.hadFriendDuo && is2v2) {
        mods.push({ cls: 'up', txt: '친구 듀오 팀전' });
      }
      if (m.earlyVictory && outcome === 'win') {
        mods.push({ cls: 'gold', txt: '상대 점수 돌파 · 즉시 승리' });
      }
      if (m.leftEarly) {
        mods.push({ cls: 'warn', txt: '중도 퇴장 시점 점수 반영' });
      }
      el.compResModifiers.innerHTML = mods.map((md) => `<span class="ow-mod-chip ${md.cls}">${md.txt}</span>`).join('');
    }

    if (el.compResRankPill) {
      el.compResRankPill.textContent = outcome === 'win' ? `${modeLbl} 승리` : (outcome === 'loss' ? `${modeLbl} 패배` : `${modeLbl} 무승부`);
      el.compResRankPill.className = `comp-res-rank-pill${outcome === 'win' ? ' top1' : ''}`;
    }
    if (el.compResDelta) {
      el.compResDelta.textContent = actualDelta >= 0 ? `+${actualDelta}` : `${actualDelta}`;
      el.compResDelta.className = `comp-res-delta ow-res-delta-big ${actualDelta > 0 ? 'up' : (actualDelta < 0 ? 'down' : 'flat')}`;
    }
    if (el.compResGold) el.compResGold.textContent = `+${totalGold.toLocaleString('ko-KR')}G`;
    if (el.compResMyScore) {
      el.compResMyScore.textContent = is2v2
        ? `팀 합산 ${allyTotal.toLocaleString('ko-KR')}점`
        : `${Math.floor(m.myScore || 0).toLocaleString('ko-KR')}점`;
    }
    if (el.compResOwTeamLine) {
      el.compResOwTeamLine.classList.toggle('hidden', !is2v2);
      if (is2v2) {
        el.compResOwTeamLine.innerHTML = `
          <span class="ow-tl-ally">우리팀 합산 <strong>${allyTotal.toLocaleString('ko-KR')}점</strong></span>
          <span class="ow-tl-vs">VS</span>
          <span class="ow-tl-enemy">상대팀 합산 <strong>${enemyTotal.toLocaleString('ko-KR')}점</strong></span>
        `;
      }
    }
    if (el.compResBoardTitle) {
      el.compResBoardTitle.textContent = is2v2 ? '2대2 팀 경쟁전 최종 결과' : '1대1 경쟁전 최종 결과';
    }

    if (el.compResList) {
      const winD = DATA.getCompMatchTrophyDelta ? DATA.getCompMatchTrophyDelta(prevTrophies, 'win') : 36;
      const lossD = DATA.getCompMatchTrophyDelta ? DATA.getCompMatchTrophyDelta(prevTrophies, 'loss') : -28;
      let boardHtml = '';
      if (is2v2) {
        boardHtml += `
          <div class="comp-res-team-banner">
            <div class="comp-res-tb-side ally">
              <span>우리팀 합산 (초록)</span>
              <strong>${allyTotal.toLocaleString('ko-KR')}점</strong>
            </div>
            <div class="comp-vs-badge">VS</div>
            <div class="comp-res-tb-side enemy">
              <span>상대팀 합산 (빨강)</span>
              <strong>${enemyTotal.toLocaleString('ko-KR')}점</strong>
            </div>
          </div>
        `;
      }
      const ordered = is2v2
        ? [...finalList.filter((p) => p.team === myTeam), ...finalList.filter((p) => p.team !== myTeam)]
        : finalList;
      boardHtml += ordered.map((p, idx) => {
        const isAllySide = is2v2 ? (p.team === myTeam) : p.isMe;
        const pWon = outcome === 'draw' ? null : (isAllySide ? outcome === 'win' : outcome === 'loss');
        const dVal = pWon === null ? 0 : (pWon ? winD : lossD);
        const dStr = dVal >= 0 ? `+${dVal}` : `${dVal}`;
        const dCls = dVal > 0 ? 'up' : (dVal < 0 ? 'down' : 'flat');
        const avInfo = getProfileAvatarInfo({ avatarCharId: p.charId, avatarSkinId: p.skinId }, p.charId, p.skinId, p.isMe);
        const pTier = DATA.getCompTier(p.isMe ? newTrophies : (p.trophies || 0));
        const platCls = !p.isHuman ? 'ai' : sanitizePlatformClass(p.platform);
        const platLbl = !p.isHuman ? 'AI' : escapeNickHtml(sanitizePlatformBadgeLabel(p.platformLabel));
        const teamCls = is2v2 ? (isAllySide ? ' team-ally' : ' team-enemy') : '';
        return `
          <div class="comp-res-row${p.isMe ? ' me' : ''}${teamCls}">
            <span class="comp-res-rk">${is2v2 ? (isAllySide ? '아군' : '상대') : `${idx + 1}위`}</span>
            <img src="${avInfo.src}" alt="" class="comp-res-av" style="${avInfo.filter ? `filter:${avInfo.filter};` : ''}" />
            <img src="${getTierImgUrl(pTier)}" alt="${pTier.name}" class="comp-res-tier-mini" />
            <span class="comp-res-name">${escapeNickHtml(p.nickname)}${p.isMe ? ' <span class="comp-me-tag">나</span>' : ''}<span class="comp-plat-badge ${platCls}">${platLbl}</span></span>
            <span class="comp-res-sc">${p.finalScore.toLocaleString('ko-KR')}점</span>
            <span class="comp-res-dt ${dCls}">${dStr}</span>
          </div>
        `;
      }).join('');
      el.compResList.innerHTML = boardHtml;
    }
    if (el.compWaitOverlay) el.compWaitOverlay.classList.add('hidden');
    activeWaitMatchId = null;
    setCompResBoardVisible(false);
    if (el.compResultOverlay) el.compResultOverlay.classList.remove('hidden');

    runCompResultProgressionAnim(prevTrophies, newTrophies, actualDelta);
  }

  function getCompKnockoutState(participants, compMode, myTeam) {
    const list = Array.isArray(participants) ? participants : [];
    const is2v2 = compMode === '2v2';
    const mt = Number(myTeam) === 1 ? 1 : 0;
    const allies = is2v2
      ? list.filter((p) => p && (Number(p.team) === 1 ? 1 : 0) === mt)
      : list.filter((p) => p && p.isMe);
    const enemies = is2v2
      ? list.filter((p) => p && (Number(p.team) === 1 ? 1 : 0) !== mt)
      : list.filter((p) => p && !p.isMe);
    if (!allies.length || !enemies.length) {
      return { mySideWonEarly: false, enemySideWonEarly: false, allyTotal: 0, enemyTotal: 0 };
    }
    const allyTotal = allies.reduce((s, p) => s + Math.floor(p.score || 0), 0);
    const enemyTotal = enemies.reduce((s, p) => s + Math.floor(p.score || 0), 0);
    const allEnemiesDone = enemies.every((p) => Boolean(p.finished));
    const allAlliesDone = allies.every((p) => Boolean(p.finished));
    const anyAllyAlive = allies.some((p) => !p.finished);
    const anyEnemyAlive = enemies.some((p) => !p.finished);
    return {
      mySideWonEarly: allEnemiesDone && anyAllyAlive && allyTotal > enemyTotal,
      enemySideWonEarly: allAlliesDone && anyEnemyAlive && enemyTotal > allyTotal,
      allyTotal,
      enemyTotal
    };
  }

  async function tickPendingCompMatches() {
    const list = ensurePendingCompMatches();
    if (!list.length) {
      updateCompPendingPill();
      if (currentTab === 'comp') updateCompLobbyMatchStateUI();
      return;
    }
    const now = Date.now();
    let dirty = false;

    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m || m.claimed || m.settled) continue;
      const dt = Math.min(3, Math.max(0.2, (now - (m.lastTickAt || now)) / 1000));
      m.lastTickAt = now;
      const matchElapsed = Math.max(0, (now - (m.startedAt || now)) / 1000);

      // Advance unfinished AI rivals realistically until they finish or endsAt is reached
      (m.participants || []).forEach((p) => {
        if (p.isMe || p.finished) return;
        if (!p.isHuman) {
          if (matchElapsed >= (p.diedAt || 60) || now >= m.endsAt) {
            p.finished = true;
          } else {
            const wave = 1 + Math.sin(matchElapsed * (p.burstFreq || 0.45) + (p.burstPhase || 0)) * (p.burstAmp || 0.2);
            const ramp = 1 + Math.min(0.32, (matchElapsed / 60) * 0.32);
            p.score = (p.score || 0) + (p.baseRate || 104) * wave * ramp * dt;
          }
        } else if (now >= m.endsAt) {
          p.finished = true;
        }
      });

      // Poll real human opponents in Firebase RTDB every ~2.5s
      if (m.online && ONLINE && ONLINE.pollCompMatchRoom && (now - (m.lastPollAt || 0)) >= 2500) {
        m.lastPollAt = now;
        try {
          const remote = await ONLINE.pollCompMatchRoom(m.roomId);
          if (Array.isArray(remote)) {
            remote.forEach((rp) => {
              if (!rp || !rp.uid || rp.uid === m.safeUid) return;
              const target = (m.participants || []).find((x) => x.uid === rp.uid);
              if (target && target.isHuman) {
                target.score = Math.max(target.score || 0, Math.floor(rp.score || 0));
                if (rp.finished) target.finished = true;
              }
            });
          }
        } catch {}
      }

      const allFinished = (m.participants || []).every((p) => p.finished);
      const ko = getCompKnockoutState(m.participants, m.compMode || '1v1', m.myTeam);
      const knockoutDecided = matchElapsed >= 0.8 && (ko.mySideWonEarly || ko.enemySideWonEarly);
      if (allFinished || knockoutDecided || now >= m.endsAt) {
        if (ko.mySideWonEarly) m.earlyVictory = true;
        (m.participants || []).forEach((p) => { p.finished = true; });
        m.settled = true;
        dirty = true;
        if (activeWaitMatchId === m.id && el.compWaitOverlay && !el.compWaitOverlay.classList.contains('hidden')) {
          const sum = computeCompOutcomeSummary(m.participants, m.compMode || '1v1', m.myTeam, m.myScore || 0);
          playCompFinishTransition({
            outcome: sum.outcome,
            isKo: Boolean(m.earlyVictory),
            isElim: false,
            compMode: m.compMode || '1v1',
            allyTotal: sum.allyTotal,
            enemyTotal: sum.enemyTotal,
            myScore: m.myScore || 0,
            fast: true
          }, () => {
            showCompFinalResultModal(m);
          });
        } else {
          SFX.seasonUp();
          showToast('경쟁전 경기가 종료되었습니다! 하단 알림을 눌러 결과를 확인하세요.');
        }
      } else if (activeWaitMatchId === m.id && el.compWaitOverlay && !el.compWaitOverlay.classList.contains('hidden')) {
        renderCompWaitModal(m);
      }
    }

    if (dirty) persistSave(false);
    updateCompPendingPill();
    if (currentTab === 'comp') updateCompLobbyMatchStateUI();
  }

  function updateCompMatchSimulation(dt) {
    if (!run || !run.compMatch || run.compMatch.finished) return;
    const cm = run.compMatch;
    const isSpec = Boolean(run.spectatingAlly);
    const myScoreNow = isSpec
      ? Math.max(0, Math.floor(run.spectateLockedScore || run.score || 0))
      : Math.max(0, Math.floor(run.score || 0));
    const groundY = Renderer.GROUND_Y;

    // 1. Update each participant's live score
    for (let i = 0; i < cm.participants.length; i++) {
      const p = cm.participants[i];
      if (p.isMe) {
        if (!isSpec) p.score = myScoreNow;
      } else if (!p.isHuman && !p.finished) {
        if (run.elapsed >= (p.diedAt || 60)) {
          p.finished = true;
        } else {
          if (p.stumbleTimer > 0) {
            p.stumbleTimer = Math.max(0, p.stumbleTimer - dt);
          } else if (Math.random() < dt * 0.065) {
            p.stumbleTimer = 0.7 + Math.random() * 0.9;
          }
          const wave = 1 + Math.sin(run.elapsed * (p.burstFreq || 0.45) + (p.burstPhase || 0)) * (p.burstAmp || 0.2);
          const paceMult = p.stumbleTimer > 0 ? 0.32 : wave;
          const ramp = 1 + Math.min(0.32, (run.elapsed / 60) * 0.32);
          p.score += (p.baseRate || 104) * paceMult * ramp * dt;
        }
      }
    }

    const specAllyPart = isSpec && run.spectateAllyUid
      ? cm.participants.find((x) => x.uid === run.spectateAllyUid)
      : null;
    const refScoreNow = (isSpec && specAllyPart) ? Math.floor(specAllyPart.score || 0) : myScoreNow;

    // 2. Update translucent in-world ghosts (1v1 opponent & 2v2 green teammate / red opponents; full opacity when spectating ally!)
    if (Array.isArray(run.compGhosts) && run.compGhosts.length > 0) {
      const baseX = run.basePlayerX || 144;
      const obstacles = run.obstacles || [];
      const curWeath = run.weatherEvent || 'clear';
      for (let gi = 0; gi < run.compGhosts.length; gi++) {
        const g = run.compGhosts[gi];
        const p = cm.participants.find((x) => x.uid === g.uid);
        if (!p) continue;

        const isThisSpec = Boolean(isSpec && g.uid === run.spectateAllyUid);
        g.isSpectated = isThisSpec;
        g.alpha = isThisSpec ? 1.0 : 0.26;

        let targetX;
        if (isThisSpec) {
          targetX = p.finished ? Math.max(40, baseX - 50) : (baseX + 14);
        } else {
          const scoreDiff = (p.score || 0) - refScoreNow;
          targetX = p.finished
            ? Math.max(22, baseX - 95)
            : Math.max(baseX - 48, Math.min(baseX + 148, baseX + scoreDiff * 0.042 + (g.slotOffsetX || 0)));
        }
        g.x += (targetX - g.x) * Math.min(1, dt * (isThisSpec ? 6.5 : 4.5));

        if (p.isHuman) {
          // Smoothly interpolate real human player's live pose (jump, slide, umbrella, mask, hurt, dead)
          const tY = g.remoteTargetY !== undefined ? g.remoteTargetY : groundY;
          g.y += (tY - g.y) * Math.min(1, dt * 14);
          if (Math.abs(g.y - groundY) < 1.2 && (g.vy || 0) >= 0) g.y = groundY;
          g.dead = Boolean(p.finished || g.remoteDead);
          if (g.hitPoseTimer > 0) g.hitPoseTimer = Math.max(0, g.hitPoseTimer - dt);
        } else {
          // Reactive obstacle-dodging AI ghost physics on the EXACT same track!
          g.dead = Boolean(p.finished);
          if (!g.dead) {
            if (g.slideTimer > 0) g.slideTimer = Math.max(0, g.slideTimer - dt);
            if (g.doubleJumpDelay > 0) {
              g.doubleJumpDelay -= dt;
              if (g.doubleJumpDelay <= 0 && g.y < groundY - 4) {
                g.vy = -370;
              }
            }
            // Scan upcoming obstacles right in front of this AI ghost
            let reactObs = null;
            for (let oi = 0; oi < obstacles.length; oi++) {
              const ob = obstacles[oi];
              const dx = ob.x - g.x;
              if (dx > -10 && dx < 72) {
                reactObs = ob;
                break;
              }
            }
            if (reactObs) {
              if (reactObs.lane === 'air') {
                if (g.y >= groundY - 2 && g.slideTimer <= 0.05) g.slideTimer = 0.56;
              } else if (reactObs.lane === 'tall') {
                if (g.y >= groundY - 2) {
                  g.vy = -440;
                  g.slideTimer = 0;
                  g.doubleJumpDelay = 0.19;
                }
              } else {
                if (g.y >= groundY - 2) {
                  g.vy = -415;
                  g.slideTimer = 0;
                }
              }
            }
            g.vy = (g.vy || 0) + 1260 * dt;
            g.y += g.vy * dt;
            if (g.y >= groundY) {
              g.y = groundY;
              g.vy = 0;
              g.doubleJumpDelay = 0;
            }
            g.sliding = g.slideTimer > 0 && g.y >= groundY - 2;
            g.umbrellaOn = (curWeath === 'rain' || curWeath === 'flood' || curWeath === 'heat') && (p.stumbleTimer || 0) <= 0;
            g.maskOn = (curWeath === 'dust' || curWeath === 'covid') && (p.stumbleTimer || 0) <= 0;
            g.hitPoseTimer = (p.stumbleTimer || 0) > 0 ? 0.25 : 0;
          } else {
            g.y = groundY;
            g.vy = 0;
            g.sliding = false;
            g.umbrellaOn = false;
            g.maskOn = false;
          }
        }
      }
    }

    // 3. Real-time pose + score telemetry sync with human PC / Android / iOS players (~2Hz!)
    if (cm.online && ONLINE && ONLINE.pushCompLiveScore) {
      if (!isSpec) {
        cm.syncTimer = (cm.syncTimer || 0) + dt;
        if (cm.syncTimer >= 0.45) {
          cm.syncTimer = 0;
          const livePose = {
            y: run.playerY,
            vy: run.vy,
            sl: run.sliding ? 1 : 0,
            um: run.umbrellaOn ? 1 : 0,
            mk: run.maskOn ? 1 : 0,
            ht: (run.hitPoseTimer || 0) > 0 ? 1 : 0,
            dd: (run.dead || run.dying) ? 1 : 0,
            fv: (run.feverTimer || 0) > 0 ? 1 : 0,
            distM: run.distanceM || 0
          };
          ONLINE.pushCompLiveScore(cm.roomId, cm.safeUid, myScoreNow, false, cm.myMeta, livePose);
        }
      }
      cm.pollTimer = (cm.pollTimer || 0) + dt;
      const pollInterval = isSpec ? 0.38 : 0.55;
      if (cm.pollTimer >= pollInterval && ONLINE.pollCompMatchRoom) {
        cm.pollTimer = 0;
        ONLINE.pollCompMatchRoom(cm.roomId).then((remote) => {
          if (!run || run.compMatch !== cm || !Array.isArray(remote)) return;
          remote.forEach((rp) => {
            if (!rp || !rp.uid || rp.uid === cm.safeUid) return;
            const target = cm.participants.find((x) => x.uid === rp.uid);
            if (target && target.isHuman) {
              target.score = Math.max(target.score || 0, Math.floor(rp.score || 0));
              if (rp.finished) target.finished = true;
              const ghost = (run.compGhosts || []).find((g) => g.uid === rp.uid);
              if (ghost && rp.pose) {
                ghost.remoteTargetY = Number(rp.pose.y) || groundY;
                ghost.vy = Number(rp.pose.vy) || 0;
                ghost.sliding = Boolean(rp.pose.sl);
                ghost.umbrellaOn = Boolean(rp.pose.um);
                ghost.maskOn = Boolean(rp.pose.mk);
                if (rp.pose.ht) ghost.hitPoseTimer = 0.35;
                ghost.remoteDead = Boolean(rp.pose.dd);
                ghost.fever = Boolean(rp.pose.fv);
              }
            }
          });
        }).catch(() => {});
      }
    }

    // Instant Knockout Win: when opponent (1v1) or BOTH enemies (2v2) are dead/finished and our score exceeds theirs -> WIN IMMEDIATELY!
    if ((run.elapsed || 0) >= 0.8) {
      const ko = getCompKnockoutState(cm.participants, cm.compMode || '1v1', cm.myTeam);
      if (ko.mySideWonEarly) {
        cm.finished = true;
        cm.earlyVictory = true;
        cm.finishReason = 'ko';
        (cm.participants || []).forEach((p) => { p.finished = true; });
        if (isSpec) {
          finishCompAllySpectate(false);
        } else {
          finishRunGameOver();
        }
        return;
      }
    }

    // While spectating teammate in 2v2: end spectate cleanly when teammate finishes OR match clock hits 60s!
    if (isSpec) {
      if ((specAllyPart && specAllyPart.finished) || run.elapsed >= (cm.duration || 60)) {
        const allyDoneEarly = Boolean(specAllyPart && specAllyPart.finished && run.elapsed < (cm.duration || 60) - 0.8);
        cm.finishReason = allyDoneEarly ? 'elim' : 'timeup';
        finishCompAllySpectate(false);
      }
      return;
    }

    // Complete 60-second sprint!
    if (run.elapsed >= (cm.duration || 60)) {
      cm.finished = true;
      cm.finishReason = 'timeup';
      finishRunGameOver();
    }
  }

  function enterCompAllySpectate(ally) {
    if (!run || !run.compMatch || !ally) return;
    const cm = run.compMatch;
    const myLockedScore = Math.max(0, Math.floor(run.score || 0));
    const distGoldBonus = Math.floor((run.elapsed || 0) * 0.42);
    const totalGoldEarned = Math.floor((run.gold || 0) + distGoldBonus);

    ensureTodayMissions();
    commitRunMissionProgress();

    // Immediately lock & publish my death score so teammate and opponents see my final score
    (cm.participants || []).forEach((p) => {
      if (p.isMe) {
        p.score = myLockedScore;
        p.finished = true;
      }
    });
    if (cm.online && ONLINE && ONLINE.pushCompLiveScore) {
      ONLINE.pushCompLiveScore(cm.roomId, cm.safeUid, myLockedScore, true, cm.myMeta, {
        y: Renderer.GROUND_Y,
        vy: 0,
        sl: 0,
        um: 0,
        mk: 0,
        ht: 0,
        dd: 1,
        fv: 0,
        distM: run.distanceM || 0
      });
    }

    run.active = true;
    run.dying = false;
    run.dead = true;
    run.hp = 0;
    run.spectatingAlly = true;
    run.spectateAllyUid = ally.uid;
    run.spectateAllyNick = ally.nickname || '팀원';
    run.spectateLockedScore = myLockedScore;
    run.spectateLockedGold = totalGoldEarned;
    run.sliding = false;
    run.umbrellaOn = false;
    run.maskOn = false;
    run.covidAttack = null;
    run.hailAttack = null;
    run.hailEffects = [];
    run.umbrellaHailBlockTimer = 0;
    run.passingCar = null;
    run.feverTimer = 0;
    run.mudBlindTimer = 0;

    releaseAllControlButtons();
    el.mudOverlay.classList.add('hidden');
    hideWeatherCenterAlert();
    if (el.runWeatherBar) el.runWeatherBar.classList.add('hidden');
    if (el.weatherEdgeVignette) el.weatherEdgeVignette.className = 'weather-edge-vignette hidden';
    if (el.ctrlCenterOrbs) el.ctrlCenterOrbs.classList.add('hidden');
    if (el.mobileControls) el.mobileControls.classList.add('hidden');
    el.runCanvasWrap.classList.remove('fever-active');

    // Promote teammate ghost to full-opacity center spectate camera target!
    const allyChar = getCharDef(ally.charId);
    const allySkin = ally.skinId && DATA.getSkinById ? DATA.getSkinById(ally.skinId) : null;
    if (Renderer && Renderer.preloadGhostChar && allyChar) {
      Renderer.preloadGhostChar(allyChar, allySkin);
    }
    (run.compGhosts || []).forEach((g) => {
      if (g && g.uid === ally.uid) {
        g.isSpectated = true;
        g.alpha = 1.0;
      }
    });

    if (el.runPortraitImg && allyChar) {
      el.runPortraitImg.src = getSkinAvatar(allyChar, allySkin);
      el.runPortraitImg.style.filter = getSkinFilter(allySkin);
    }
    if (el.compSpecAvatar && allyChar) {
      el.compSpecAvatar.src = getSkinAvatar(allyChar, allySkin);
      el.compSpecAvatar.style.filter = getSkinFilter(allySkin);
    }
    if (el.compSpecTitle) {
      el.compSpecTitle.textContent = `팀원 ${run.spectateAllyNick} 관전 중`;
    }
    if (el.compSpectateHud) {
      el.compSpectateHud.classList.remove('hidden');
    }

    SFX.setWeatherAmbient('clear');
    SFX.setBgmMode('run');
    showRunBanner(`팀원 [${run.spectateAllyNick}]의 점수가 합산됩니다!`, 2600, 'sky', '2대2 팀원 관전');
    updateRunHud(true);
  }

  function finishCompAllySpectate(manualLeave = false) {
    if (!run || !run.compMatch) return;
    const lockedScore = Math.max(0, Math.floor(run.spectateLockedScore !== undefined ? run.spectateLockedScore : (run.score || 0)));
    const lockedGold = Math.max(0, Math.floor(run.spectateLockedGold !== undefined ? run.spectateLockedGold : (run.gold || 0)));
    run.active = false;
    run.dying = false;
    run.dead = true;
    run.spectatingAlly = false;
    paused = false;
    releaseAllControlButtons();
    if (el.compSpectateHud) el.compSpectateHud.classList.add('hidden');
    if (el.mobileControls) el.mobileControls.classList.remove('hidden');
    if (el.compRunHud) el.compRunHud.classList.add('hidden');
    if (el.runWeatherBar) el.runWeatherBar.classList.add('hidden');
    if (el.ctrlCenterOrbs) el.ctrlCenterOrbs.classList.add('hidden');
    el.mudOverlay.classList.add('hidden');
    hideWeatherCenterAlert();
    el.runCanvasWrap.classList.remove('fever-active');
    SFX.setWeatherAmbient('clear');
    SFX.setAmbientPaused(false);
    SFX.setBgmMode(getLobbyBgmMode());

    settleCompetitiveMatch(lockedScore, lockedGold, { leftEarly: false, fromSpectateLeave: Boolean(manualLeave) });
  }

  function settleCompetitiveMatch(finalScore, baseGoldEarned, opts = {}) {
    const cm = run && run.compMatch;
    if (!cm) return;
    cm.finished = true;
    if (cm.roomId) playedCompRoomIds.add(String(cm.roomId));
    flushPendingCompQueueCleanup(false);
    const leftEarly = Boolean(opts && opts.leftEarly);
    const fromSpectateLeave = Boolean(opts && opts.fromSpectateLeave);
    const silentPageHide = Boolean(opts && opts.silentPageHide);
    const lockedScore = Math.max(0, Math.floor(Number(finalScore) || 0));

    // Immediately lock & publish my exact score at finish/exit to the live RTDB room
    (cm.participants || []).forEach((p) => {
      if (p.isMe) {
        p.score = lockedScore;
        p.finished = true;
        if (leftEarly) p.leftEarly = true;
      }
    });
    if (cm.online && ONLINE && ONLINE.pushCompLiveScore) {
      ONLINE.pushCompLiveScore(cm.roomId, cm.safeUid, lockedScore, true, cm.myMeta);
    }

    const now = Date.now();
    const dur = cm.duration || 60;
    const wallRemSec = cm.endsAt ? Math.max(0, Math.min(dur, (cm.endsAt - now) / 1000)) : Math.max(0, dur - (run.elapsed || 0));
    const remSec = Math.max(0, wallRemSec);
    const koNow = getCompKnockoutState(cm.participants, cm.compMode || '1v1', cm.myTeam);
    const knockoutAlreadyDecided = (run.elapsed || 0) >= 0.8 && (koNow.mySideWonEarly || koNow.enemySideWonEarly);
    if (koNow.mySideWonEarly) cm.earlyVictory = true;
    const othersStillRunning = !knockoutAlreadyDecided && remSec > 1.2 && (cm.participants || []).some((p) => !p.isMe && !p.finished);
    if (!othersStillRunning) {
      (cm.participants || []).forEach((p) => { p.finished = true; });
    }
    const matchRecord = {
      id: `cm_${now}_${Math.floor(Math.random() * 999)}`,
      compMode: cm.compMode || '1v1',
      myTeam: Number(cm.myTeam) === 1 ? 1 : 0,
      hadFriendDuo: Boolean(cm.hadFriendDuo),
      earlyVictory: Boolean(cm.earlyVictory),
      roomId: cm.roomId,
      safeUid: cm.safeUid,
      online: Boolean(cm.online),
      myScore: lockedScore,
      baseGoldEarned: Math.max(0, Math.floor(Number(baseGoldEarned) || 0)),
      coinsCollected: run.coinsCollected || 0,
      maxDodgeCombo: run.maxDodgeCombo || 0,
      startedAt: cm.startedAt || (now - Math.round((run.elapsed || 0) * 1000)),
      endsAt: cm.endsAt && cm.endsAt > now ? cm.endsAt : (now + Math.max(2, Math.ceil(remSec)) * 1000),
      lastTickAt: now,
      lastPollAt: 0,
      leftEarly,
      participants: (cm.participants || []).map((p) => ({ ...p })),
      settled: !othersStillRunning,
      claimed: false
    };

    // On browser close/reload mid-match: persist pending match synchronously so player waits/receives result on return!
    if (silentPageHide) {
      save.pendingCompMatches = [matchRecord];
      persistSave(false, { localOnly: true });
      if (ONLINE && save && save.auth && save.auth.loggedIn && ONLINE.isRankedProvider(save.auth.provider) && save.auth.uid && cloudHydratedUid === save.auth.uid) {
        try { ONLINE.saveCloudUserSave(save.auth.uid, save, true); } catch {}
      }
      return;
    }

    // If player explicitly left mid-match or exited 2v2 spectate early, return immediately to comp lobby behind wait/result UI
    if (leftEarly || fromSpectateLeave) {
      cancelCompTransitions();
      run = null;
      paused = false;
      if (el.compSpectateHud) el.compSpectateHud.classList.add('hidden');
      if (el.mobileControls) el.mobileControls.classList.remove('hidden');
      el.pauseOverlay.classList.add('hidden');
      el.gameoverOverlay.classList.add('hidden');
      el.viewRun.classList.add('hidden');
      openHomeCompetitiveMode({ animate: false });

      if (!othersStillRunning) {
        showCompFinalResultModal(matchRecord);
        return;
      }

      save.pendingCompMatches = [matchRecord];
      persistSave(true);
      activeWaitMatchId = matchRecord.id;
      renderCompWaitModal(matchRecord);
      if (el.compWaitOverlay) el.compWaitOverlay.classList.remove('hidden');
      updateCompPendingPill();
      updateCompLobbyMatchStateUI();
      if (leftEarly) {
        showToast(`나간 시점 점수(${lockedScore.toLocaleString('ko-KR')}점) 반영! 모든 참가자가 끝날 때까지 결과를 기다립니다.`);
      }
      return;
    }

    // Persist pending record immediately before playing the Brawl Stars match-over transition so closing mid-splash never loses rewards!
    save.pendingCompMatches = [matchRecord];
    persistSave(false, { localOnly: true });

    const finishSummary = computeCompOutcomeSummary(matchRecord.participants, matchRecord.compMode, matchRecord.myTeam, lockedScore);
    const isKoFinish = Boolean(matchRecord.earlyVictory && finishSummary.outcome === 'win');
    const isElimFinish = cm.finishReason === 'elim' || (!matchRecord.earlyVictory && cm.finishReason !== 'timeup');

    if (!othersStillRunning) {
      // Brawl Stars style VICTORY / DEFEAT / DRAW slam + diagonal curtain wipe -> Overwatch Result Screen!
      playCompFinishTransition({
        outcome: finishSummary.outcome,
        isKo: isKoFinish,
        isElim: isElimFinish,
        compMode: matchRecord.compMode,
        allyTotal: finishSummary.allyTotal,
        enemyTotal: finishSummary.enemyTotal,
        myScore: lockedScore
      }, () => {
        showCompFinalResultModal(matchRecord);
      });
      return;
    }

    // Player died while rivals are still running -> Brawl Stars FINISH! slam + wipe -> Waiting Screen!
    playCompFinishTransition({
      outcome: 'wait',
      isKo: false,
      isElim: true,
      compMode: matchRecord.compMode,
      allyTotal: finishSummary.allyTotal,
      enemyTotal: finishSummary.enemyTotal,
      myScore: lockedScore
    }, () => {
      persistSave(true);
      activeWaitMatchId = matchRecord.id;
      renderCompWaitModal(matchRecord);
      if (el.compWaitOverlay) el.compWaitOverlay.classList.remove('hidden');
      updateCompPendingPill();
      updateCompLobbyMatchStateUI();
    });
  }

  function leaveCompetitiveRunEarly() {
    if (!run || run.gameMode !== 'competitive' || !run.compMatch || run.compMatch.finished) {
      exitRunToHome();
      return;
    }
    SFX.click();
    run.active = false;
    run.dying = false;
    run.dead = true;
    paused = false;
    releaseAllControlButtons();
    clearTutorialHighlights();
    if (dockAutoHideTimer) {
      clearTimeout(dockAutoHideTimer);
      dockAutoHideTimer = null;
    }
    el.mudOverlay.classList.add('hidden');
    hideWeatherCenterAlert();
    if (el.runWeatherBar) el.runWeatherBar.classList.add('hidden');
    if (el.ctrlCenterOrbs) el.ctrlCenterOrbs.classList.add('hidden');
    if (el.compRunHud) el.compRunHud.classList.add('hidden');
    el.runCanvasWrap.classList.remove('fever-active');
    SFX.setWeatherAmbient('clear');
    SFX.setAmbientPaused(false);
    SFX.setBgmMode(getLobbyBgmMode());

    ensureTodayMissions();
    commitRunMissionProgress();

    const leaveScore = Math.max(0, Math.floor(run.score || 0));
    const distGoldBonus = Math.floor((run.elapsed || 0) * 0.42);
    const totalGoldEarned = Math.floor((run.gold || 0) + distGoldBonus);
    settleCompetitiveMatch(leaveScore, totalGoldEarned, { leftEarly: true });
  }

  function syncPauseModalForMode() {
    if (!el.btnQuitHome) return;
    const span = el.btnQuitHome.querySelector('span');
    if (!span) return;
    if (run && run.spectatingAlly) {
      span.textContent = '관전 종료 · 대기실';
      return;
    }
    const isActiveComp = Boolean(run && run.gameMode === 'competitive' && run.compMatch && !run.compMatch.finished);
    span.textContent = isActiveComp ? '나가기 (현재 점수 반영)' : '나가기';
  }

  async function renderRankingTab() {
    const seq = ++rankRenderSeq;
    const isCompMode = rankModeTab === 'competitive';
    const isTodayMode = rankModeTab === 'today_weather';
    const isNormalMode = !isCompMode && !isTodayMode;
    const weekInfo = ensureWeeklyRankCurrentWeek();
    const dayInfo = ensureDailyWeatherRankToday();
    updateWeeklyRankCountdownUI();

    if (el.btnRankModeComp) {
      el.btnRankModeComp.classList.toggle('active', isCompMode);
      el.btnRankModeComp.setAttribute('aria-selected', String(isCompMode));
    }
    if (el.btnRankModeNormal) {
      el.btnRankModeNormal.classList.toggle('active', isNormalMode);
      el.btnRankModeNormal.setAttribute('aria-selected', String(isNormalMode));
    }
    if (el.btnRankModeToday) {
      el.btnRankModeToday.classList.toggle('active', isTodayMode);
      el.btnRankModeToday.setAttribute('aria-selected', String(isTodayMode));
    }
    if (el.rankPrizeBanner) el.rankPrizeBanner.classList.toggle('hidden', isCompMode);
    if (el.rankMyTierImg) el.rankMyTierImg.classList.toggle('hidden', !isCompMode);
    if (el.rankMyTierPill) el.rankMyTierPill.classList.toggle('hidden', !isCompMode);

    const myChar = getCharDef(save.selectedChar);
    const mySkin = getEquippedSkin(myChar.id);
    const myAuth = save.auth || { provider: 'guest', uid: 'guest_local', nickname: '게스트' };
    const isLinkedUser = Boolean(ONLINE && ONLINE.isRankedProvider(myAuth.provider));
    const myUid = myAuth.uid || 'guest_local';
    const myNick = myAuth.nickname || `나 (${myChar.name})`;
    const myAvInfo = getProfileAvatarInfo(ensureSaveProfile(), myChar.id, mySkin ? mySkin.id : null, true);
    if (el.rankMyAvatar) {
      el.rankMyAvatar.src = myAvInfo.src;
      el.rankMyAvatar.style.filter = myAvInfo.filter;
    }
    if (el.rankGuestBanner) el.rankGuestBanner.classList.toggle('hidden', isLinkedUser || !isCompMode);
    if (el.rankGuestBannerSub) el.rankGuestBannerSub.classList.toggle('hidden', isLinkedUser);

    if (isCompMode) {
      if (el.rankScreenTitle) el.rankScreenTitle.textContent = '경쟁전 트로피 랭킹';
      if (el.rankLastWinner) el.rankLastWinner.classList.add('hidden');
      if (el.rankMyTitleLabel) el.rankMyTitleLabel.textContent = '내 트로피 순위';

      const myTrophies = Math.max(0, Math.floor(save.trophies || 0));
      const myTier = DATA.getCompTier(myTrophies);
      if (el.rankMyTierImg) {
        el.rankMyTierImg.src = getTierImgUrl(myTier);
        el.rankMyTierImg.alt = myTier.name;
      }
      if (el.rankMyTierPill) {
        el.rankMyTierPill.textContent = myTier.name;
        el.rankMyTierPill.style.color = myTier.color;
        el.rankMyTierPill.style.borderColor = myTier.color;
      }
      if (el.rankMyScoreLine) {
        el.rankMyScoreLine.innerHTML = `${uiIcon('trophy', 'xs', 'comp-trophy-ico')} ${myTrophies.toLocaleString('ko-KR')} 트로피 · ${save.compWins || 0}승 / ${save.compMatches || 0}전 · 최고 ${(save.compBestScore || 0).toLocaleString('ko-KR')}점`;
      }
      if (el.rankStatLbl1) el.rankStatLbl1.textContent = '현재 티어';
      if (el.rankStatLbl2) el.rankStatLbl2.textContent = '보유 트로피';
      if (el.rankStatLbl3) el.rankStatLbl3.textContent = '1위 우승';
      if (el.rankStatLbl4) el.rankStatLbl4.textContent = '경쟁 최고점';
      if (el.rankStatTier) {
        el.rankStatTier.textContent = myTier.name;
        el.rankStatTier.style.color = myTier.color;
      }
      if (el.rankStatTrophies) el.rankStatTrophies.innerHTML = `${uiIcon('trophy', 'sm', 'comp-trophy-ico')} ${myTrophies.toLocaleString('ko-KR')}`;
      if (el.rankStatWins) el.rankStatWins.textContent = `${save.compWins || 0}승`;
      if (el.rankStatCompbest) el.rankStatCompbest.textContent = `${(save.compBestScore || 0).toLocaleString('ko-KR')}점`;

      if (!ONLINE || !ONLINE.fetchTrophyBoard) {
        renderRankPodium([], true);
        return;
      }
      let tRes = null;
      try {
        tRes = await ONLINE.fetchTrophyBoard(isLinkedUser ? myUid : null);
      } catch {
        return;
      }
      if (seq !== rankRenderSeq || !tRes) return;

      let tBoard = (tRes.board || []).filter((r) => !ONLINE.isRankedProvider || ONLINE.isRankedProvider(r.provider) || r.isMe);
      if (isLinkedUser) {
        const myLiveRow = {
          uid: myUid,
          nickname: myNick,
          provider: myAuth.provider,
          charId: myChar.id,
          skinId: mySkin ? mySkin.id : null,
          ...buildMyBoardProfileMeta(myChar, mySkin),
          trophies: myTrophies,
          wins: save.compWins || 0,
          matches: save.compMatches || 0,
          bestCompScore: save.compBestScore || 0,
          bestScore: save.bestScore || 0,
          isMe: true
        };
        const existingIdx = tBoard.findIndex((r) => r.isMe || r.uid === myUid);
        if (existingIdx >= 0) {
          tBoard[existingIdx] = { ...tBoard[existingIdx], ...myLiveRow };
        } else {
          tBoard.push(myLiveRow);
        }
        tBoard.sort(
          (a, b) =>
            (b.trophies - a.trophies)
            || ((b.wins || 0) - (a.wins || 0))
            || ((b.bestCompScore || 0) - (a.bestCompScore || 0))
            || ((b.bestScore || 0) - (a.bestScore || 0))
        );
        tBoard = tBoard.map((e, i) => ({ ...e, rank: i + 1 }));
      }

      const myEntry = isLinkedUser ? tBoard.find((r) => r.isMe) : null;
      if (el.rankMyPos) el.rankMyPos.textContent = !isLinkedUser ? '미등록' : (myEntry ? `${myEntry.rank}위` : '미참여');
      if (el.rankLivePill) {
        el.rankLivePill.className = tRes.syncedOnline ? 'rank-live-pill' : 'rank-live-pill local';
        el.rankLivePill.innerHTML = tRes.syncedOnline ? '<span class="live-dot"></span>LIVE' : '로컬';
      }
      if (el.rankOnlineCount) {
        const showCnt = tBoard.length >= 1;
        el.rankOnlineCount.classList.toggle('hidden', !showCnt);
        if (showCnt) el.rankOnlineCount.textContent = `전체 러너 ${tBoard.length.toLocaleString('ko-KR')}명`;
      }

      renderRankPodium(tBoard, true);
      el.rankBoardList.innerHTML = '';
      if (tBoard.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'rank-empty-card';
        empty.innerHTML = `
          <div class="rank-empty-title">아직 트로피 랭킹 기록이 없습니다!</div>
          <div class="rank-empty-sub">홈 화면 [플레이] → [경쟁전]에서 Google 연동 후 1대1 · 2대2 트로피 경기에 참가해 보세요.</div>
        `;
        el.rankBoardList.appendChild(empty);
        return;
      }

      tBoard.forEach((entry) => {
        const rank = entry.rank;
        const avInfo = getProfileAvatarInfo(
          {
            avatarCharId: entry.profileCharId || entry.charId,
            avatarSkinId: entry.profileSkinId !== undefined ? entry.profileSkinId : entry.skinId
          },
          entry.charId,
          entry.skinId,
          false
        );
        const eTier = DATA.getCompTier(entry.trophies || 0);
        const topClass = rank === 1 ? ' top1' : (rank === 2 ? ' top2' : (rank === 3 ? ' top3' : ''));
        const rowNameHtml = renderNameplateHtml(entry.nickname, entry.nameFrame, entry.nameColor, 'sm');
        const row = document.createElement('div');
        row.className = `rank-row comp-trophy-row${topClass}${entry.isMe ? ' me' : ''}`;
        const subLine = (entry.matches || 0) > 0
          ? `${entry.wins || 0}승 / ${entry.matches || 0}전 · 최고 ${(entry.bestCompScore || 0).toLocaleString('ko-KR')}점`
          : ((entry.bestScore || 0) > 0
            ? `최고 점수 ${(entry.bestScore || 0).toLocaleString('ko-KR')}점`
            : `${eTier.name} 티어`);
        row.innerHTML = `
          <div class="rank-medal">${rank}</div>
          <img src="${avInfo.src}" alt="" class="rank-row-avatar" style="${avInfo.filter ? `filter:${avInfo.filter};` : ''}" />
          <img src="${getTierImgUrl(eTier)}" alt="${eTier.name}" class="rank-row-tier-img" />
          <div class="rank-row-info">
            <div class="rank-row-name">
              <span class="comp-row-tier" style="color:${eTier.color};border-color:${eTier.color}">${eTier.name}</span>
              ${rowNameHtml}
              ${entry.isMe ? '<span class="item-badge equipped">ME</span>' : ''}
            </div>
            <div class="rank-row-sub">${subLine}</div>
          </div>
          <div class="rank-row-score comp-trophy-score"><div class="comp-trophy-val">${uiIcon('trophy', 'sm', 'comp-trophy-ico')}${(entry.trophies || 0).toLocaleString('ko-KR')}</div><span>트로피</span></div>
        `;
        el.rankBoardList.appendChild(row);
      });
      return;
    }

    // 일반모드 (주간 랭킹) & 오늘의 날씨모드 (일간 랭킹)
    if (el.rankScreenTitle) el.rankScreenTitle.textContent = isTodayMode ? '오늘의 날씨 랭킹' : '일반모드 주간 랭킹';
    if (el.rankPrizeCrown) el.rankPrizeCrown.classList.toggle('hidden', isTodayMode);
    if (el.rankPrizeInlineText) {
      if (isTodayMode) {
        const mods = getActiveLiveWeatherMods();
        const wTag = mods ? `${mods.snapshot.cityName} ${mods.desc.icon}${Math.round(mods.snapshot.tempC)}°C` : '기상청 실시간';
        el.rankPrizeInlineText.innerHTML = `<strong>${dayInfo.dateLabel}</strong> (${wTag}) · 매일 00:00 초기화`;
      } else {
        el.rankPrizeInlineText.innerHTML = `${weekInfo.weekLabel} 1위 <strong>5,000${uiIcon('gem', 'xs')}</strong> · 2위 <strong>3,000</strong> · 3위 <strong>1,000</strong>`;
      }
    }
    if (el.rankMyTitleLabel) el.rankMyTitleLabel.textContent = isTodayMode ? '오늘 내 순위' : '이번 주 내 순위';

    const weeklyBest = save.weeklyRank ? (save.weeklyRank.bestScore || 0) : 0;
    const dailyBest = save.dailyWeatherRank ? (save.dailyWeatherRank.bestScore || 0) : 0;
    const myModeBest = isTodayMode ? dailyBest : weeklyBest;
    if (el.rankMyScoreLine) {
      if (isTodayMode) {
        const dr = save.dailyWeatherRank || {};
        el.rankMyScoreLine.textContent = isLinkedUser
          ? `오늘 최고 ${dailyBest.toLocaleString('ko-KR')}점 · 오늘 최장 ${(dr.bestDist || 0).toLocaleString('ko-KR')}m`
          : `오늘 최고 ${dailyBest.toLocaleString('ko-KR')}점 (Google 연동 시 랭킹 등록)`;
      } else {
        el.rankMyScoreLine.textContent = isLinkedUser
          ? `주간 ${weeklyBest.toLocaleString('ko-KR')}점 · 최고 ${(save.bestScore || 0).toLocaleString('ko-KR')}점 · 최장 ${(save.bestDistanceM || 0).toLocaleString('ko-KR')}m`
          : `최고 ${(save.bestScore || 0).toLocaleString('ko-KR')}점 · 최장 ${(save.bestDistanceM || 0).toLocaleString('ko-KR')}m`;
      }
    }
    if (el.rankStatLbl1) el.rankStatLbl1.textContent = '최고 연도';
    if (el.rankStatLbl2) el.rankStatLbl2.textContent = '누적 코인';
    if (el.rankStatLbl3) el.rankStatLbl3.textContent = '최대 회피';
    if (el.rankStatLbl4) el.rankStatLbl4.textContent = '도감 수집';
    if (el.rankStatTier) {
      el.rankStatTier.textContent = `${save.bestYear || 1}년 차`;
      el.rankStatTier.style.color = '';
    }
    if (el.rankStatTrophies) el.rankStatTrophies.textContent = `${(save.totalCoinsEver || 0).toLocaleString('ko-KR')}개`;
    if (el.rankStatWins) el.rankStatWins.textContent = `${save.maxDodgeComboEver || 0}연속`;
    if (el.rankStatCompbest) el.rankStatCompbest.textContent = `${save.unlockedChars.length}/${DATA.CHARACTERS.length}`;

    if (!ONLINE) {
      renderRankPodium([], false);
      return;
    }
    let curRes = null;
    let prevRes = null;
    try {
      if (isTodayMode && ONLINE.fetchDailyWeatherBoard) {
        curRes = await ONLINE.fetchDailyWeatherBoard(dayInfo.dateKey, isLinkedUser ? myUid : null);
      } else {
        [curRes, prevRes] = await Promise.all([
          ONLINE.fetchWeeklyBoard(weekInfo.weekKey, isLinkedUser ? myUid : null),
          ONLINE.fetchWeeklyBoard(weekInfo.prevWeekKey, isLinkedUser ? myUid : null)
        ]);
      }
    } catch {
      return;
    }
    if (seq !== rankRenderSeq || !curRes) return;

    let board = curRes.board.slice();
    if (isLinkedUser && myModeBest > 0 && myUid && !board.some((r) => r.isMe)) {
      const dr = save.dailyWeatherRank || {};
      board.push({
        uid: myUid,
        nickname: myNick,
        provider: myAuth.provider,
        charId: myChar.id,
        skinId: mySkin ? mySkin.id : null,
        ...buildMyBoardProfileMeta(myChar, mySkin),
        cityName: isTodayMode ? (dr.cityName || '서울') : '',
        weatherTag: isTodayMode ? (dr.weatherTag || '') : '',
        score: myModeBest,
        dist: isTodayMode ? (dr.bestDist || 0) : (save.weeklyRank.bestDist || 0),
        year: isTodayMode ? (dr.bestYear || 1) : (save.weeklyRank.bestYear || 1),
        isMe: true
      });
      board.sort((a, b) => b.score - a.score);
      board = board.map((e, i) => ({ ...e, rank: i + 1 }));
    }

    const myEntry = isLinkedUser ? board.find((r) => r.isMe) : null;
    if (el.rankMyPos) el.rankMyPos.textContent = !isLinkedUser ? '미등록' : (myEntry ? `${myEntry.rank}위` : '미참여');
    if (el.rankLivePill) {
      el.rankLivePill.className = curRes.syncedOnline ? 'rank-live-pill' : 'rank-live-pill local';
      el.rankLivePill.innerHTML = curRes.syncedOnline ? '<span class="live-dot"></span>LIVE' : '오프라인';
    }
    if (el.rankOnlineCount) {
      const showOnlineCnt = board.length >= 10;
      el.rankOnlineCount.classList.toggle('hidden', !showOnlineCnt);
      if (showOnlineCnt) el.rankOnlineCount.textContent = `참여 ${board.length.toLocaleString('ko-KR')}명`;
    }
    if (el.rankLastWinner) {
      const lastChamp = !isTodayMode && (weekInfo.prevSeasonWeekNo || 0) >= 1 && prevRes && prevRes.board && prevRes.board[0];
      el.rankLastWinner.classList.toggle('hidden', !lastChamp);
      if (lastChamp) el.rankLastWinner.innerHTML = uiText(`${weekInfo.prevWeekLabel || '지난주'} 1위 ${escapeNickHtml(lastChamp.nickname)}`, 'xs');
    }

    renderRankPodium(board, false);
    el.rankBoardList.innerHTML = '';
    if (board.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'rank-empty-card';
      empty.innerHTML = isTodayMode
        ? `
          <div class="rank-empty-ico" aria-hidden="true">${getWeatherHeroSvg(getActiveLiveWeatherMods())}</div>
          <div class="rank-empty-title">오늘의 날씨 첫 1위에 도전해 보세요!</div>
          <div class="rank-empty-sub">실시간 기상청 날씨로 진행되며 매일 자정(00:00)에 랭킹이 초기화됩니다.</div>
        `
        : `
          <div class="rank-empty-ico" aria-hidden="true">${uiIcon('crown', 'xl')}</div>
          <div class="rank-empty-title">이번 주 첫 1위에 도전해 보세요!</div>
          <div class="rank-empty-sub">주간 1위 5,000${uiIcon('gem', 'xs')} · 2위 3,000${uiIcon('gem', 'xs')} · 3위 1,000${uiIcon('gem', 'xs')} + 닉네임 장식 지급!</div>
        `;
      el.rankBoardList.appendChild(empty);
      return;
    }

    const rewardTable = DATA.WEEKLY_TOP_REWARDS || { 1: { gems: 5000 }, 2: { gems: 3000 }, 3: { gems: 1000 } };
    board.forEach((entry) => {
      const rank = entry.rank;
      const avInfo = getProfileAvatarInfo(
        {
          avatarCharId: entry.profileCharId || entry.charId,
          avatarSkinId: entry.profileSkinId !== undefined ? entry.profileSkinId : entry.skinId
        },
        entry.charId,
        entry.skinId,
        false
      );
      const prov = ONLINE.getProviderMeta(entry.provider);
      const provHtml = entry.provider === 'google'
        ? `<img src="assets/ui/google_logo.png?v=${ASSET_VER}" alt="Google" class="prov-google-img" />`
        : prov.badge;
      const row = document.createElement('div');
      const topClass = rank === 1 ? ' top1' : (rank === 2 ? ' top2' : (rank === 3 ? ' top3' : ''));
      const subMeta = isTodayMode && entry.weatherTag
        ? `${escapeNickHtml(entry.weatherTag)} · ${(entry.dist || 0).toLocaleString('ko-KR')}m`
        : `${entry.year || 1}년 차 · ${(entry.dist || 0).toLocaleString('ko-KR')}m`;
      const topRw = rewardTable[rank];
      const topPrizeTag = (!isTodayMode && topRw)
        ? `<span class="rank-top1-prize">${rank === 1 ? uiIcon('crown', 'xs') : ''} ${topRw.gems.toLocaleString('ko-KR')}${uiIcon('gem', 'xs')}</span>`
        : (isTodayMode && rank <= 3 ? `<span class="rank-top1-prize today">오늘 ${rank}위</span>` : '');
      const rowNameHtml = renderNameplateHtml(entry.nickname, entry.nameFrame, entry.nameColor, 'sm');
      const safeProvCls = entry.provider === 'google' || entry.provider === 'apple' ? entry.provider : 'guest';
      row.className = `rank-row${topClass}${entry.isMe ? ' me' : ''}`;
      row.innerHTML = `
        <div class="rank-medal">${rank}</div>
        <img src="${avInfo.src}" alt="" class="rank-row-avatar" style="${avInfo.filter ? `filter:${avInfo.filter};` : ''}" />
        <div class="rank-row-info">
          <div class="rank-row-name">
            <span class="prov-chip mini ${safeProvCls}">${provHtml}</span>
            ${rowNameHtml}
            ${entry.isMe ? '<span class="item-badge equipped">ME</span>' : ''}
            ${topPrizeTag}
          </div>
          <div class="rank-row-sub">${subMeta}</div>
        </div>
        <div class="rank-row-score">${(entry.score || 0).toLocaleString('ko-KR')}점</div>
      `;
      el.rankBoardList.appendChild(row);
    });
  }

  function getAchievementMetricValue(metric) {
    if (metric === 'totalDistanceEver') return Math.max(save.totalDistanceEver || 0, save.bestDistanceM || 0);
    if (metric === 'bestDistanceM') return save.bestDistanceM || 0;
    if (metric === 'bestScore') return save.bestScore || 0;
    if (metric === 'bestYear') return save.bestYear || 1;
    if (metric === 'playCount') return save.playCount || 0;
    if (metric === 'totalDodgesEver') return Math.max(save.totalDodgesEver || 0, save.maxDodgeComboEver || 0);
    if (metric === 'maxDodgeComboEver') return save.maxDodgeComboEver || 0;
    if (metric === 'totalCoinsEver') return save.totalCoinsEver || 0;
    if (metric === 'compWins') return save.compWins || 0;
    if (metric === 'compBestScore') return save.compBestScore || 0;
    if (metric === 'bestCompWinStreak') return Math.max(save.bestCompWinStreak || 0, save.compWinStreak || 0);
    if (metric === 'trophies') return save.trophies || 0;
    if (metric === 'totalAttendanceDays') return Math.max(save.totalAttendanceDays || 0, (save.attendance && save.attendance.streak) || 0);
    if (metric === 'unlockedCount') return save.unlockedChars.length;
    if (metric === 'unlockedSkinCount') return (save.unlockedSkins && save.unlockedSkins.length) || 0;
    if (metric === 'bestNoHitDistM') return save.bestNoHitDistM || 0;
    if (metric === 'totalCovidBlocksEver') return save.totalCovidBlocksEver || 0;
    if (metric === 'totalHailBlocksEver') return save.totalHailBlocksEver || 0;
    if (metric === 'totalFeverEver') return save.totalFeverEver || 0;
    if (metric === 'totalSmashedEver') return save.totalSmashedEver || 0;
    if (metric === 'totalJumpsEver') return save.totalJumpsEver || 0;
    if (metric === 'bestSingleCoins') return save.bestSingleCoins || 0;
    if (metric === 'totalChestsOpened') return save.totalChestsOpened || 0;
    if (metric === 'totalGachaPulls') return save.totalGachaPulls || 0;
    if (metric === 'maxLevelCharCount') {
      const maxLv = DATA.MAX_CHAR_LEVEL || 10;
      const lvMap = save.charLevels || {};
      return (save.unlockedChars || []).filter((id) => (lvMap[id] || 1) >= maxLv).length;
    }
    if (metric === 'mythicSkinCount') {
      const owned = new Set(save.unlockedSkins || []);
      return (DATA.SKINS || []).filter((s) => s.rarity === 'mythic' && owned.has(s.id)).length;
    }
    return 0;
  }

  function claimAchievementGems(ach) {
    if (!ach || (save.achievementsClaimed && save.achievementsClaimed[ach.id])) return;
    if (getAchievementMetricValue(ach.metric) < ach.target) return;
    save.achievementsClaimed = save.achievementsClaimed || {};
    save.achievementsClaimed[ach.id] = true;
    const gemReward = Math.max(1, Number(ach.rewardGems) || 10);
    save.gems = (save.gems || 0) + gemReward;
    SFX.reward();
    persistSave(true);
    refreshAllMenus();
    showToast(`${ach.title} 달성! 보석 +${gemReward.toLocaleString('ko-KR')}개 지급!`);
  }

  function renderAchievementsUI() {
    let unlockedCount = 0;
    let claimableCount = 0;
    if (el.achList) el.achList.innerHTML = '';

    const ordered = DATA.ACHIEVEMENTS.map((ach, idx) => {
      const val = getAchievementMetricValue(ach.metric);
      const isDone = val >= ach.target;
      const isClaimed = Boolean(save.achievementsClaimed && save.achievementsClaimed[ach.id]);
      const rank = (isDone && !isClaimed) ? 0 : (!isDone ? 1 : 2);
      return { ach, idx, val, isDone, isClaimed, rank };
    }).sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx));

    ordered.forEach(({ ach, val, isDone, isClaimed }) => {
      if (isDone) unlockedCount += 1;
      if (isDone && !isClaimed) claimableCount += 1;

      if (!el.achList) return;
      const pct = Math.min(100, (val / ach.target) * 100);
      const gemReward = Math.max(1, Number(ach.rewardGems) || 10);

      const card = document.createElement('div');
      card.className = `ach-card${isClaimed ? ' claimed' : (isDone ? ' ready' : '')}`;
      card.innerHTML = `
        <div class="ach-ico">${uiIcon(ach.iconKey || 'crown', 'lg')}</div>
        <div class="ach-meta">
          <div class="ach-title">${ach.title}</div>
          <div class="ach-desc">${ach.desc} (${Math.min(val, ach.target).toLocaleString('ko-KR')} / ${ach.target.toLocaleString('ko-KR')})</div>
          <div class="ach-prog-track"><div class="ach-prog-fill" style="width: ${pct.toFixed(1)}%"></div></div>
        </div>
      `;

      const btn = document.createElement('button');
      btn.type = 'button';
      if (isClaimed) {
        btn.className = 'mission-claim-btn done';
        btn.textContent = '수령';
        btn.disabled = true;
      } else if (isDone) {
        btn.className = 'mission-claim-btn ready';
        btn.innerHTML = `${uiIcon('gem', 'xs')} +${gemReward}`;
        btn.onclick = () => claimAchievementGems(ach);
      } else {
        btn.className = 'mission-claim-btn pending';
        btn.innerHTML = `${uiIcon('gem', 'xs')} ${gemReward}`;
        btn.disabled = true;
      }
      card.appendChild(btn);
      el.achList.appendChild(card);
    });

    if (el.achModalSummary) {
      el.achModalSummary.textContent = `달성 현황: ${unlockedCount} / ${DATA.ACHIEVEMENTS.length} (미수령 ${claimableCount}개)`;
    }
  }

  function renderSettingsUI() {
    const st = SFX.getSettings();

    el.chkBgmOn.classList.toggle('on', st.bgmOn);
    el.chkBgmOn.textContent = st.bgmOn ? 'ON' : 'OFF';
    const bgmPct = Math.round(st.bgmVol * 100);
    el.rngBgmVol.value = String(bgmPct);
    el.rngBgmVol.style.setProperty('--pct', `${st.bgmOn ? bgmPct : 0}%`);
    el.lblBgmVol.textContent = `${bgmPct}%`;

    el.chkSfxOn.classList.toggle('on', st.sfxOn);
    el.chkSfxOn.textContent = st.sfxOn ? 'ON' : 'OFF';
    const sfxPct = Math.round(st.sfxVol * 100);
    el.rngSfxVol.value = String(sfxPct);
    el.rngSfxVol.style.setProperty('--pct', `${st.sfxOn ? sfxPct : 0}%`);
    el.lblSfxVol.textContent = `${sfxPct}%`;

    if (el.chkHideCompOpp) {
      const hideOpp = Boolean(save.gameSettings && save.gameSettings.hideCompOpponents);
      el.chkHideCompOpp.classList.toggle('on', hideOpp);
      el.chkHideCompOpp.textContent = hideOpp ? 'ON' : 'OFF';
    }
    updateControlKeyBadges();
  }

  async function toggleLandscapeFullscreen() {
    SFX.click();
    const docEl = document.documentElement;
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    try {
      if (isFs) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) await document.webkitExitFullscreen();
        if (screen.orientation && screen.orientation.unlock) {
          try { screen.orientation.unlock(); } catch {}
        }
        showToast('전체화면이 해제되었습니다.');
      } else {
        if (docEl.requestFullscreen) await docEl.requestFullscreen();
        else if (docEl.webkitRequestFullscreen) await docEl.webkitRequestFullscreen();
        if (screen.orientation && screen.orientation.lock) {
          try { await screen.orientation.lock('landscape'); } catch {}
        }
        showToast('가로 전체화면 모드! 폰을 가로로 돌려 쾌적하게 즐기세요!');
      }
    } catch {
      showToast('스마트폰을 가로로 돌리면 자동으로 가로 플레이 모드로 전환됩니다!');
    }
    setTimeout(renderSettingsUI, 150);
  }

  let lastAutoAttReward = null;
  let autoAttWaitTimer = null;

  function renderAttendanceUI(autoGranted = null) {
    const claimable = canClaimAttendanceToday();
    const dayIdx = autoGranted ? autoGranted.dayIdx : getNextAttendanceDayIndex();
    const claimedDays = claimable ? dayIdx : dayIdx + 1;
    const consecCount = (autoGranted && autoGranted.consecStreak) || (save.attendance && save.attendance.consecStreak) || Math.max(1, claimedDays);

    if (el.attStreakBadge) {
      el.attStreakBadge.textContent = `연속 ${consecCount}일차`;
    }

    // Top mini 7-node racing streak track
    if (el.attTrackDots) {
      el.attTrackDots.innerHTML = DATA.ATTENDANCE_REWARDS.map((rw, idx) => {
        const isDone = idx < claimedDays;
        const isCur = (claimable && idx === dayIdx) || Boolean(autoGranted && idx === autoGranted.dayIdx);
        return `<span class="krr-dot${isDone ? ' done' : ''}${isCur ? ' cur' : ''}${idx === 6 ? ' final' : ''}">${rw.day}</span>`;
      }).join('');
    }

    el.attDaysGrid.innerHTML = '';
    DATA.ATTENDANCE_REWARDS.forEach((rw, idx) => {
      const cell = document.createElement('div');
      const isDay7 = idx === 6;
      const isClaimed = idx < claimedDays;
      const isToday = (claimable && idx === dayIdx) || Boolean(autoGranted && idx === autoGranted.dayIdx);
      const chest = rw.chest ? DATA.CHESTS[rw.chest] : null;
      cell.className = `att-day-cell krr-att-card${isDay7 ? ' day7' : ''}${isClaimed ? ' claimed' : ''}${isToday ? ' today' : ''}`;

      // Always keep the reward art crisp & visible (even when claimed, stamped cleanly like KartRider Rush+)
      const mainArtHtml = chest
        ? `<img src="${chest.icon}?v=${ASSET_VER}" alt="${chest.name}" class="krr-card-art${isDay7 ? ' hero' : ''}" />`
        : uiIcon('coin', isDay7 ? 'xl' : 'lg', 'krr-card-ico');

      let bonusChipHtml = '';
      if (rw.gems > 0) {
        bonusChipHtml = `<span class="krr-bonus-chip gem">${uiIcon('gem', 'xs')}<span>+${rw.gems}</span></span>`;
      } else if (rw.gold > 0) {
        bonusChipHtml = `<span class="krr-bonus-chip gold">${uiIcon('coin', 'xs')}<span>+${rw.gold}G</span></span>`;
      }

      const dayRibbonHtml = isDay7
        ? `<div class="krr-card-head hero"><span class="krr-day-pill hero">DAY 7</span><span class="krr-grand-tag">최종 대보상</span></div>`
        : `<div class="krr-card-head"><span class="krr-day-pill">DAY ${rw.day}</span>${isToday ? '<span class="krr-today-pill">TODAY</span>' : ''}</div>`;

      const stampHtml = isClaimed
        ? `<div class="krr-stamp" aria-label="출석 완료"><span class="krr-stamp-inner">${uiIcon('check', 'xs', 'krr-stamp-ico')}<span>출석 완료</span></span></div>`
        : '';

      const primaryTitle = chest ? chest.name : rw.label;
      const extraSub = isDay7
        ? '<span class="krr-hero-sub">7일 연속 달성 대보상</span>'
        : (rw.gems > 0
          ? `<span class="krr-card-sub">+ 보석 ${rw.gems}개</span>`
          : (rw.gold > 0 ? `<span class="krr-card-sub">+ ${rw.gold}G</span>` : ''));

      cell.innerHTML = `
        ${isDay7 ? '<span class="krr-hero-rays" aria-hidden="true"></span>' : ''}
        ${dayRibbonHtml}
        <div class="krr-card-stage">
          <span class="krr-card-pad" aria-hidden="true"></span>
          ${mainArtHtml}
          ${bonusChipHtml}
        </div>
        <div class="krr-card-foot">
          <span class="krr-card-name">${primaryTitle}</span>
          ${extraSub}
        </div>
        ${stampHtml}
      `;
      el.attDaysGrid.appendChild(cell);
    });

    const setCtaLabel = (txt) => {
      if (!el.btnClaimAttendance) return;
      const span = el.btnClaimAttendance.querySelector('.krr-att-cta-txt');
      if (span) span.textContent = txt;
      else el.btnClaimAttendance.textContent = txt;
    };

    if (autoGranted && autoGranted.rw) {
      const rw = autoGranted.rw;
      const remDays = Math.max(0, 7 - rw.day);
      const remTxt = remDays > 0 ? `다이아 상자까지 ${remDays}일 남음` : '7일차 다이아 상자 달성!';
      el.attModalDesc.innerHTML = uiText(`오늘(${rw.day}일차) 보상 지급 완료 (${rw.label}) · ${remTxt}`, 'sm');
      el.btnClaimAttendance.disabled = false;
      setCtaLabel(rw.chest && !autoGranted.chestOpened
        ? `${rw.day}일차 출석 상자 바로 열기`
        : '확인');
    } else if (claimable) {
      const rw = DATA.ATTENDANCE_REWARDS[dayIdx];
      el.attModalDesc.innerHTML = uiText(`오늘(${rw.day}일차) 출석 보상: ${rw.label}`, 'sm');
      el.btnClaimAttendance.disabled = false;
      setCtaLabel(`${rw.day}일차 출석 보상 받기`);
    } else {
      const remDays = Math.max(0, 7 - claimedDays);
      const remTxt = remDays > 0 ? `다이아 상자까지 ${remDays}일 남음` : '이번 7일 출석 완료!';
      el.attModalDesc.textContent = `오늘 출석 완료 · ${remTxt}`;
      el.btnClaimAttendance.disabled = false;
      setCtaLabel('확인');
    }
  }

  function claimAttendanceToday(opts = {}) {
    const autoPopup = Boolean(opts && opts.autoPopup);
    if (!canClaimAttendanceToday()) {
      if (lastAutoAttReward && lastAutoAttReward.rw && lastAutoAttReward.rw.chest && !lastAutoAttReward.chestOpened) {
        const chestTier = lastAutoAttReward.rw.chest;
        if (save.chestBag && (save.chestBag[chestTier] || 0) > 0) {
          save.chestBag[chestTier] -= 1;
          lastAutoAttReward.chestOpened = true;
          persistSave();
          el.attendanceOverlay.classList.add('hidden');
          refreshAllMenus();
          openChestModal(chestTier);
          return;
        }
      }
      if (el.attendanceOverlay) el.attendanceOverlay.classList.add('hidden');
      return;
    }

    const todayKey = getTodayKey();
    const yesterdayKey = getYesterdayKey();
    const prevDate = (save.attendance && save.attendance.lastClaimDate) || '';
    const isConsec = prevDate === yesterdayKey;
    const nextConsec = isConsec ? ((save.attendance && save.attendance.consecStreak) || 1) + 1 : 1;

    const dayIdx = getNextAttendanceDayIndex();
    const rw = DATA.ATTENDANCE_REWARDS[dayIdx];
    if (rw.gold) save.gold += rw.gold;
    if (rw.gems) save.gems = (save.gems || 0) + rw.gems;
    if (rw.booster) {
      save.boosters[rw.booster] = (save.boosters[rw.booster] || 0) + 1;
    }
    if (rw.chest) {
      save.chestBag = save.chestBag || { wood: 0, silver: 0, gold: 0, diamond: 0 };
      save.chestBag[rw.chest] = (save.chestBag[rw.chest] || 0) + 1;
    }

    save.attendance = {
      lastClaimDate: todayKey,
      streak: ((save.attendance && save.attendance.streak) || 0) + 1,
      consecStreak: nextConsec
    };
    save.totalAttendanceDays = Math.max(
      (save.totalAttendanceDays || 0) + 1,
      save.attendance.streak
    );

    ensureTodayMissions();
    save.weeklyMissions.progress.consecDays = Math.max(
      save.weeklyMissions.progress.consecDays || 0,
      Math.min(7, nextConsec)
    );

    lastAutoAttReward = { rw, dayIdx, consecStreak: nextConsec, chestOpened: false };
    SFX.reward();
    persistSave(true);
    refreshAllMenus();

    if (autoPopup) {
      renderAttendanceUI(lastAutoAttReward);
      openOverlayChewy(el.attendanceOverlay);
      showToast(`${rw.day}일차 출석 보상 지급 완료! (${rw.label})`);
      return;
    }

    el.attendanceOverlay.classList.add('hidden');
    if (rw.chest && save.chestBag && (save.chestBag[rw.chest] || 0) > 0) {
      save.chestBag[rw.chest] -= 1;
      lastAutoAttReward.chestOpened = true;
      persistSave();
      refreshAllMenus();
      openChestModal(rw.chest);
    } else {
      showToast(`${rw.day}일차 출석 보상 수령! (${rw.label})`);
    }
  }

  function triggerAutoAttendanceOnHomeEntry() {
    if (autoAttWaitTimer) {
      clearTimeout(autoAttWaitTimer);
      autoAttWaitTimer = null;
    }
    if (!save || !save.tutorialDone) return;
    if (run && run.active) return;
    const studioEl = document.getElementById('studio-intro');
    if (studioEl && !studioEl.classList.contains('hidden')) return;
    if (el.introOverlay && !el.introOverlay.classList.contains('hidden')) return;
    if (el.loginOverlay && !el.loginOverlay.classList.contains('hidden')) return;
    if (el.attendanceOverlay && !el.attendanceOverlay.classList.contains('hidden')) return;
    if (cloudSyncInFlight) {
      autoAttWaitTimer = setTimeout(() => {
        autoAttWaitTimer = null;
        triggerAutoAttendanceOnHomeEntry();
      }, 280);
      return;
    }
    if (!canClaimAttendanceToday()) return;
    claimAttendanceToday({ autoPopup: true });
  }

  function formatHomeQuestCountdown(mode) {
    const now = new Date();
    const target = new Date(now.getTime());
    if (mode === 'weekly') {
      const dow = now.getDay();
      const daysUntilMon = dow === 0 ? 1 : (8 - dow);
      target.setDate(now.getDate() + daysUntilMon);
      target.setHours(0, 0, 0, 0);
    } else {
      target.setDate(now.getDate() + 1);
      target.setHours(0, 0, 0, 0);
    }
    const diffMin = Math.max(1, Math.floor((target.getTime() - now.getTime()) / 60000));
    const days = Math.floor(diffMin / 1440);
    const hours = Math.floor((diffMin % 1440) / 60);
    const mins = diffMin % 60;
    if (days > 0) return `새로고침까지 ${days}일 ${hours}시간`;
    return `새로고침까지 ${hours}시간 ${mins}분`;
  }

  function renderBrawlQuests() {
    ensureTodayMissions();
    if (currentQuestSubtab !== 'daily' && currentQuestSubtab !== 'weekly' && currentQuestSubtab !== 'ach') {
      currentQuestSubtab = 'daily';
    }
    document.querySelectorAll('.bs-qtab').forEach((b) => {
      b.classList.toggle('active', b.dataset.qtab === currentQuestSubtab);
    });

    const grid = el.bsQuestGrid;
    if (!grid) return;
    grid.innerHTML = '';

    if (currentQuestSubtab === 'daily') {
      if (el.questResetLabel) {
        el.questResetLabel.innerHTML = `<span class="bsq-cd-pill">${formatHomeQuestCountdown('daily')}</span><span class="bsq-banner-copy">일일 퀘스트 · 실버 상자 3개 + 코인 미션 골드 상자 지급</span>`;
      }
      const prog = save.dailyMissions.progress || {};
      const claimed = save.dailyMissions.claimed || {};
      const ordered = DATA.DAILY_MISSIONS.map((m, idx) => {
        const cur = Math.min(m.target, Math.floor(prog[m.metric] || 0));
        const isDone = cur >= m.target;
        const isClaimed = Boolean(claimed[m.id]);
        const rank = isClaimed ? 2 : (isDone ? 0 : 1);
        return { m, idx, cur, isDone, isClaimed, rank };
      }).sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx));

      ordered.forEach(({ m, cur, isDone, isClaimed }) => {
        const pct = Math.min(100, (cur / m.target) * 100);
        const chest = DATA.CHESTS[m.rewardChest] || DATA.CHESTS.silver;
        grid.appendChild(createBrawlQuestCard({
          tierClass: 'tier-daily',
          tag: '',
          subtitle: `일일 퀘스트 · ${chest.name}`,
          iconKey: m.iconKey || 'm_play',
          title: m.title,
          progText: `${cur.toLocaleString('ko-KR')}/${m.target.toLocaleString('ko-KR')}${m.unit}`,
          pct,
          chest,
          isDone,
          isClaimed,
          onClaim: () => {
            save.dailyMissions.claimed[m.id] = true;
            persistSave();
            refreshAllMenus();
            openChestModal(m.rewardChest);
          },
          onStore: () => {
            save.dailyMissions.claimed[m.id] = true;
            save.chestBag = save.chestBag || { wood: 0, silver: 0, gold: 0, diamond: 0 };
            save.chestBag[m.rewardChest] = (save.chestBag[m.rewardChest] || 0) + 1;
            SFX.reward();
            persistSave();
            refreshAllMenus();
            showToast(`${chest.name}가 상자 보관함에 저장되었습니다.`);
          }
        }));
      });
    } else if (currentQuestSubtab === 'weekly') {
      if (el.questResetLabel) {
        el.questResetLabel.innerHTML = `<span class="bsq-cd-pill">${formatHomeQuestCountdown('weekly')}</span><span class="bsq-banner-copy">주간 퀘스트 · 골드 상자 4개 + 고난도 다이아 상자 2개 지급</span>`;
      }
      const prog = save.weeklyMissions.progress || {};
      const claimed = save.weeklyMissions.claimed || {};
      const ordered = DATA.WEEKLY_MISSIONS.map((m, idx) => {
        const cur = Math.min(m.target, Math.floor(prog[m.metric] || 0));
        const isDone = cur >= m.target;
        const isClaimed = Boolean(claimed[m.id]);
        const rank = isClaimed ? 2 : (isDone ? 0 : 1);
        return { m, idx, cur, isDone, isClaimed, rank };
      }).sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx));

      ordered.forEach(({ m, cur, isDone, isClaimed }) => {
        const pct = Math.min(100, (cur / m.target) * 100);
        const chest = DATA.CHESTS[m.rewardChest] || DATA.CHESTS.gold;
        grid.appendChild(createBrawlQuestCard({
          tierClass: 'tier-weekly',
          tag: '',
          subtitle: `주간 퀘스트 · ${chest.name}`,
          iconKey: m.iconKey || 'm_play',
          title: m.title,
          progText: `${cur.toLocaleString('ko-KR')}/${m.target.toLocaleString('ko-KR')}${m.unit}`,
          pct,
          chest,
          isDone,
          isClaimed,
          onClaim: () => {
            save.weeklyMissions.claimed[m.id] = true;
            persistSave();
            refreshAllMenus();
            openChestModal(m.rewardChest);
          },
          onStore: () => {
            save.weeklyMissions.claimed[m.id] = true;
            save.chestBag = save.chestBag || { wood: 0, silver: 0, gold: 0, diamond: 0 };
            save.chestBag[m.rewardChest] = (save.chestBag[m.rewardChest] || 0) + 1;
            SFX.reward();
            persistSave();
            refreshAllMenus();
            showToast(`${chest.name}가 상자 보관함에 저장되었습니다.`);
          }
        }));
      });
    } else if (currentQuestSubtab === 'ach') {
      const tierTagMap = {
        normal: '영구 업적',
        hard: '고난도 업적',
        extreme: '극한 업적',
        mythic: '신화 업적'
      };
      const rows = DATA.ACHIEVEMENTS.map((a, idx) => {
        const cur = Math.min(a.target, getAchievementMetricValue(a.metric));
        const pct = Math.min(100, (cur / a.target) * 100);
        const isDone = cur >= a.target;
        const isClaimed = Boolean(save.achievementsClaimed && save.achievementsClaimed[a.id]);
        const rank = (isDone && !isClaimed) ? 0 : (!isDone ? 1 : 2);
        return { a, idx, cur, pct, isDone, isClaimed, rank };
      });
      const doneTotal = rows.filter((r) => r.isDone).length;
      const claimableRows = rows.filter((r) => r.isDone && !r.isClaimed);
      const claimableGemsTotal = claimableRows.reduce((sum, r) => sum + Math.max(1, Number(r.a.rewardGems) || 10), 0);

      if (el.questResetLabel) {
        el.questResetLabel.innerHTML = `<span class="bsq-cd-pill">${doneTotal}/${DATA.ACHIEVEMENTS.length} 달성</span><span class="bsq-banner-copy">영구 업적 · 달성 시 보석 지급${claimableRows.length > 0 ? ` · 미수령 ${claimableRows.length}개` : ''}</span>`;
      }

      if (claimableRows.length >= 1) {
        const batchBar = document.createElement('button');
        batchBar.type = 'button';
        batchBar.className = 'bs-ach-claim-all-btn bsq-gold-cta bsq-batch-bar';
        batchBar.innerHTML = `<span class="bsq-cta-txt">${uiIcon('gem', 'sm')} <span>미수령 업적 ${claimableRows.length}개 모두 받기</span> <strong>+${claimableGemsTotal.toLocaleString('ko-KR')} 보석</strong></span>`;
        batchBar.onclick = () => {
          save.achievementsClaimed = save.achievementsClaimed || {};
          let gained = 0;
          let count = 0;
          claimableRows.forEach(({ a }) => {
            if (!save.achievementsClaimed[a.id] && getAchievementMetricValue(a.metric) >= a.target) {
              save.achievementsClaimed[a.id] = true;
              gained += Math.max(1, Number(a.rewardGems) || 10);
              count += 1;
            }
          });
          if (count > 0) {
            save.gems = (save.gems || 0) + gained;
            SFX.reward();
            persistSave(true);
            refreshAllMenus();
            showToast(`업적 ${count}개 일괄 수령 완료! 보석 +${gained.toLocaleString('ko-KR')}개 지급!`);
          }
        };
        grid.appendChild(batchBar);
      }

      rows
        .sort((x, y) => (x.rank - y.rank) || (x.idx - y.idx))
        .forEach(({ a, cur, pct, isDone, isClaimed }) => {
          const tierId = a.tier || 'hard';
          const gemReward = Math.max(1, Number(a.rewardGems) || 10);
          grid.appendChild(createBrawlQuestCard({
            tierClass: `tier-ach ach-tier-${tierId} has-ribbon`,
            tag: tierTagMap[tierId] || '영구 업적',
            ribbonTone: tierId,
            subtitle: a.desc,
            iconKey: a.iconKey || 'crown',
            title: a.title,
            progText: `${cur.toLocaleString('ko-KR')}/${a.target.toLocaleString('ko-KR')}`,
            pct,
            rewardGems: gemReward,
            isDone,
            isClaimed,
            onClaim: () => claimAchievementGems(a)
          }));
        });
    }
  }

  function createBrawlQuestCard({ tierClass, tag = '', ribbonTone = '', subtitle = '', iconKey, title, progText, pct, chest, rewardGems = 0, isDone, isClaimed, onClaim, onStore }) {
    const checkSvg = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M3 8.4l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const card = document.createElement('div');
    card.className = `bs-quest-card bsq-card ${tierClass}${isClaimed ? ' claimed' : (isDone ? ' ready' : '')}`;

    const ribbonHtml = tag
      ? `<div class="bsq-ribbon tier-${ribbonTone || 'normal'}"><span class="bsq-ribbon-txt">${tag}</span></div>`
      : '';

    const rewardHtml = rewardGems > 0
      ? `<div class="bsq-reward-gem">${uiIcon('gem', 'sm', 'bsq-rw-ico')}<span class="bsq-rw-val">${rewardGems.toLocaleString('ko-KR')}</span></div>`
      : `<div class="bsq-reward-chest"><img src="${chest.icon}?v=${ASSET_VER}" alt="${chest.name}" class="bsq-rw-chest-img" /><span class="bsq-rw-lbl">${chest.id === 'diamond' ? '다이아' : (chest.id === 'gold' ? '골드' : (chest.id === 'silver' ? '실버' : '나무'))}</span></div>`;

    const statusHtml = isClaimed
      ? `<span class="bsq-state-chip done">${checkSvg}<span>완료</span></span>`
      : (isDone
        ? `<span class="bsq-state-chip claim">${rewardGems > 0 ? '받기!' : '열기!'}</span>`
        : '');

    card.innerHTML = `
      ${ribbonHtml}
      <div class="bsq-surface">
        <div class="bsq-top">
          <div class="bsq-emblem" aria-hidden="true">${uiIcon(iconKey || 'm_play', 'xl', 'bsq-emblem-img')}</div>
          <div class="bsq-copy">
            <div class="bsq-title">${title}</div>
            ${subtitle ? `<div class="bsq-sub">${subtitle}</div>` : ''}
          </div>
          <div class="bsq-top-actions">${statusHtml}</div>
        </div>
        <div class="bsq-foot">
          <div class="bsq-bar-track">
            <div class="bsq-bar-fill${isDone ? ' is-full' : ''}" style="width:${pct.toFixed(1)}%"></div>
            <span class="bsq-bar-txt">${progText}</span>
          </div>
          ${rewardHtml}
        </div>
      </div>
    `;

    if (isDone && !isClaimed) {
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.onclick = onClaim;
      if (!rewardGems && typeof onStore === 'function') {
        const actionsSlot = card.querySelector('.bsq-top-actions');
        if (actionsSlot) {
          const storeBtn = document.createElement('button');
          storeBtn.type = 'button';
          storeBtn.className = 'bsq-mini-store-btn';
          storeBtn.title = '상자 보관함에 저장';
          storeBtn.textContent = '보관';
          storeBtn.onclick = (ev) => {
            ev.stopPropagation();
            onStore();
          };
          actionsSlot.appendChild(storeBtn);
        }
      }
    }

    return card;
  }

  const CHAR_SHORT_SKILL = {
    umbrella_master: '방수 우비',
    raincoat_boy: '방수 우비',
    long_padding: '오토 기어',
    short_sleeve: '쾌청 캔슬',
    iced_americano: '3단·스톰프',
    fashionista: '회피 실드',
    mask_master: '상시 마스크',
    puppy: '우천 5초 질주',
    pengi: '빙판 슬라이드 파괴'
  };

  function getCharShortSkill(ch) {
    return (ch && CHAR_SHORT_SKILL[ch.id]) || (ch ? ch.passiveName : '');
  }

  function getCharSpriteVer(animSkin) {
    if (animSkin === 'ice_emperor' || animSkin === 'cyber_cyan') return '20261121hd196';
    if (animSkin === 'hades' || animSkin === 'cyber_violet') return '20261121hd195';
    if (animSkin === 'catgirl') return '20261121hd194';
    if (animSkin === 'blue' || animSkin === 'skier' || animSkin === 'santa') return '20261121hd193';
    if (animSkin === 'yellow' || animSkin === 'maskman' || animSkin === 'hanbok') return '20261121hd192';
    if (animSkin === 'puppy') return '20261121hd175';
    if (animSkin === 'pengi') return '20261121hd190';
    return '20261121hd156';
  }

  function renderHomeCharStage() {
    const ch = DATA.CHARACTERS[previewCharIdx] || DATA.CHARACTERS[0];
    const unlocked = isCharUnlocked(ch.id);
    const skin = getEquippedSkin(ch.id);
    const anim = getCharAnimSpec(ch, skin);
    const tierCls = `tier-${ch.auraType || 'basic'}`;

    el.homeHeroStage.className = `bs-home-stage ${tierCls}${unlocked ? '' : ' locked'}`;
    const homePose = 'run';
    const charSprVer = getCharSpriteVer(anim.skin);
    const initHomeFrame = `assets/chars/${anim.skin}_${homePose}_0.png?v=${charSprVer}`;
    const readyHomeInit = getPreloadedHomeHeroSrc(initHomeFrame, skin);
    const initialHomeSrc = readyHomeInit || (skin && skin.outfitColor ? getSkinAvatar(ch, skin) : initHomeFrame);
    lastHomeHeroSrc = initialHomeSrc;
    el.homeHeroImg.src = initialHomeSrc;
    el.homeHeroImg.alt = skin ? `${ch.name} (${skin.name})` : ch.name;
    el.homeHeroImg.style.filter = getSkinFilter(skin);
    el.homeHeroImg.style.setProperty('--skin-glow', skin ? skin.glow : '');
    if (el.homeHeroAura) {
      const hasAura = Boolean(unlocked && skin && skin.customAuraPrefix);
      el.homeHeroAura.classList.toggle('hidden', !hasAura);
      if (hasAura) {
        el.homeHeroAura.src = `assets/chars/${skin.customAuraPrefix}_0.png?v=${charSprVer}`;
        el.homeHeroAura.style.setProperty('--aura-glow', skin.glow || 'rgba(168, 76, 255, 0.72)');
      }
    }
    const homeLv = getCharLevel(ch.id);
    const homeLvTag = homeLv >= DATA.MAX_CHAR_LEVEL ? 'MAX' : `Lv.${homeLv}`;
    el.homeCharLvBadge.textContent = unlocked ? `${homeLvTag} · ${getCharShortSkill(ch)}` : '잠금';
    el.homeCharTier.textContent = unlocked
      ? (skin ? `${skin.name}` : ch.tier)
      : `${ch.price.toLocaleString('ko-KR')}G · 보석 ${ch.gemPrice || 300}`;
    el.homeCharName.textContent = ch.name;
    renderMyHomePartyOverhead();
    invalidateLobbyLayoutCache();

    // Brawl Stars Bottom-Left Chest Vault Button (상자 보관함)
    const vaultTotal = getTotalBagChests();
    if (el.homeVaultCount) el.homeVaultCount.textContent = `보유 ${vaultTotal}개`;
    if (el.btnHomeVault) el.btnHomeVault.classList.toggle('has-chests', vaultTotal > 0);
    if (el.homeVaultDot) {
      el.homeVaultDot.classList.toggle('hidden', vaultTotal <= 0);
      el.homeVaultDot.textContent = vaultTotal > 99 ? '99+' : String(vaultTotal);
    }

    if (unlocked) {
      el.btnPlayStart.disabled = false;
      if (selectedGameMode !== 'competitive') {
        el.btnPlayLabel.textContent = '플레이';
        el.btnPlaySub.textContent = selectedGameMode === 'today_weather'
          ? `오늘의 날씨 · ${ch.name}`
          : ch.name;
      }
    } else {
      el.btnPlayStart.disabled = false;
      el.btnPlayLabel.textContent = '캐릭터 해금';
      el.btnPlaySub.textContent = `${ch.price.toLocaleString('ko-KR')}G · 보석 ${ch.gemPrice || 300}`;
    }
  }

  const homeHeroPreloadCache = {};

  function getPreloadedHomeHeroSrc(src, skinDef = null) {
    let img = homeHeroPreloadCache[src];
    if (!img) {
      img = new Image();
      img.src = src;
      homeHeroPreloadCache[src] = img;
    }
    if (!img.complete || img.naturalWidth <= 0) return null;
    if (skinDef && skinDef.outfitColor && Renderer && Renderer.getRecoloredDataUrl) {
      return Renderer.getRecoloredDataUrl(img, skinDef) || src;
    }
    return src;
  }

  function getCharShowcaseFrameSrc(ch, skin, t, forceRun = false) {
    const anim = getCharAnimSpec(ch, skin);
    const useIdle = !forceRun && Boolean(skin && skin.customIdleFrames);
    const frameCnt = useIdle ? skin.customIdleFrames : anim.frames;
    const fps = useIdle ? 6.5 : (frameCnt >= 6 ? 13 : (frameCnt >= 3 ? 9.5 : 7.5));
    const frame = Math.floor(t * fps) % frameCnt;
    const charSprVer = getCharSpriteVer(anim.skin);
    return `assets/chars/${anim.skin}_${useIdle ? 'idle' : 'run'}_${frame}.png?v=${charSprVer}`;
  }

  let lastHomePartnerHeroSrc = '';
  let lastHomeAnimUpdate = 0;
  function updateHomeRunningHero(t) {
    const isHome = currentTab === 'home';
    const isComp = currentTab === 'comp';
    if (!isHome && !isComp) return;
    if (el.modeSelectOverlay && !el.modeSelectOverlay.classList.contains('hidden')) return;
    if (el.weatherOverlay && !el.weatherOverlay.classList.contains('hidden')) return;
    if (el.friendsOverlay && !el.friendsOverlay.classList.contains('hidden')) return;
    if (el.compMatchOverlay && !el.compMatchOverlay.classList.contains('hidden')) return;
    if (el.introOverlay && !el.introOverlay.classList.contains('hidden')) return;
    if (el.loginOverlay && !el.loginOverlay.classList.contains('hidden')) return;
    if (t - lastHomeAnimUpdate < 0.008) return;
    lastHomeAnimUpdate = t;
    if (isComp) {
      const ch = getCharDef(save.selectedChar);
      const skin = getEquippedSkin(ch.id);
      const src = getCharShowcaseFrameSrc(ch, skin, t, true);
      const readySrc = getPreloadedHomeHeroSrc(src, skin);
      if (el.compLobbyHeroImg && readySrc && readySrc !== lastCompHeroSrc) {
        lastCompHeroSrc = readySrc;
        el.compLobbyHeroImg.src = readySrc;
      }
      if (el.compLobbyHeroAura && skin && skin.customAuraPrefix) {
        const af = Math.floor(t * 9) % (skin.customAuraFrames || 6);
        const auraSrc = `assets/chars/${skin.customAuraPrefix}_${af}.png?v=${getCharSpriteVer(getCharAnimSpec(ch, skin).skin)}`;
        const readyAura = getPreloadedHomeHeroSrc(auraSrc);
        if (readyAura && el.compLobbyHeroAura.getAttribute('src') !== readyAura) {
          el.compLobbyHeroAura.src = readyAura;
        }
      }
      // Animate 2v2 friend partner's character running live right next to mine!
      if (selectedCompMode === '2v2' && (compDuoState.status === 'ready' || compDuoState.status === 'inviting') && el.compPartnerHeroImg) {
        const pChar = getCharDef(compDuoState.partnerCharId || 'umbrella_master');
        const pSkin = compDuoState.partnerSkinId && DATA.getSkinById ? DATA.getSkinById(compDuoState.partnerSkinId) : null;
        if (pChar) {
          const pSrc = getCharShowcaseFrameSrc(pChar, pSkin, t + 0.35, true);
          const pReady = getPreloadedHomeHeroSrc(pSrc, pSkin);
          if (pReady && pReady !== lastCompPartnerHeroSrc) {
            lastCompPartnerHeroSrc = pReady;
            el.compPartnerHeroImg.src = pReady;
          }
          if (el.compPartnerHeroAura && pSkin && pSkin.customAuraPrefix) {
            const paf = Math.floor((t + 0.25) * 9) % (pSkin.customAuraFrames || 6);
            const pAuraSrc = `assets/chars/${pSkin.customAuraPrefix}_${paf}.png?v=${getCharSpriteVer(getCharAnimSpec(pChar, pSkin).skin)}`;
            const pReadyAura = getPreloadedHomeHeroSrc(pAuraSrc);
            if (pReadyAura && el.compPartnerHeroAura.getAttribute('src') !== pReadyAura) {
              el.compPartnerHeroAura.src = pReadyAura;
            }
          }
        }
      }
      return;
    }
    const ch = DATA.CHARACTERS[previewCharIdx] || DATA.CHARACTERS[0];
    const skin = getEquippedSkin(ch.id);
    const src = getCharShowcaseFrameSrc(ch, skin, t, true);
    const readySrc = getPreloadedHomeHeroSrc(src, skin);
    if (readySrc && readySrc !== lastHomeHeroSrc) {
      lastHomeHeroSrc = readySrc;
      el.homeHeroImg.src = readySrc;
    }
    if (el.homeHeroAura && skin && skin.customAuraPrefix && isCharUnlocked(ch.id)) {
      const af = Math.floor(t * 9) % (skin.customAuraFrames || 6);
      const auraSrc = `assets/chars/${skin.customAuraPrefix}_${af}.png?v=${getCharSpriteVer(getCharAnimSpec(ch, skin).skin)}`;
      const readyAura = getPreloadedHomeHeroSrc(auraSrc);
      if (readyAura && el.homeHeroAura.getAttribute('src') !== readyAura) {
        el.homeHeroAura.src = readyAura;
      }
    }
    // Animate 2v2 friend partner running live right beside my character on Home Competitive 2v2!
    if (selectedGameMode === 'competitive' && selectedCompMode === '2v2' && (compDuoState.status === 'ready' || compDuoState.status === 'inviting') && el.homePartnerHeroImg) {
      const pChar = getCharDef(compDuoState.partnerCharId || 'umbrella_master');
      const pSkin = compDuoState.partnerSkinId && DATA.getSkinById ? DATA.getSkinById(compDuoState.partnerSkinId) : null;
      if (pChar) {
        const pSrc = getCharShowcaseFrameSrc(pChar, pSkin, t + 0.35, true);
        const pReady = getPreloadedHomeHeroSrc(pSrc, pSkin);
        if (pReady && pReady !== lastHomePartnerHeroSrc) {
          lastHomePartnerHeroSrc = pReady;
          el.homePartnerHeroImg.src = pReady;
        }
        if (el.homePartnerHeroAura && pSkin && pSkin.customAuraPrefix) {
          const paf = Math.floor((t + 0.25) * 9) % (pSkin.customAuraFrames || 6);
          const pAuraSrc = `assets/chars/${pSkin.customAuraPrefix}_${paf}.png?v=${getCharSpriteVer(getCharAnimSpec(pChar, pSkin).skin)}`;
          const pReadyAura = getPreloadedHomeHeroSrc(pAuraSrc);
          if (pReadyAura && el.homePartnerHeroAura.getAttribute('src') !== pReadyAura) {
            el.homePartnerHeroAura.src = pReadyAura;
          }
        }
      }
    }
  }

  let lobbyWorldScroll = 0;
  let lastHomeGroundRatio = 0.78;
  let lastCompGroundRatio = 0.66;
  var lobbyLayoutCache = {
    home: { cssW: 0, cssH: 0, groundRatio: 0.78, measuredAt: 0 },
    comp: { cssW: 0, cssH: 0, groundRatio: 0.66, measuredAt: 0 }
  };
  function invalidateLobbyLayoutCache() {
    if (!lobbyLayoutCache) return;
    lobbyLayoutCache.home.measuredAt = 0;
    lobbyLayoutCache.comp.measuredAt = 0;
  }
  let cachedReducedMotion = false;
  try {
    cachedReducedMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch {}

  function evalAppleBezier(x, x1 = 0.32, y1 = 0.08, x2 = 0.24, y2 = 1.0) {
    const clamped = Math.max(0, Math.min(1, x));
    if (clamped <= 0) return 0;
    if (clamped >= 1) return 1;
    const ax = 3 * x1 - 3 * x2 + 1;
    const bx = 3 * x2 - 6 * x1;
    const cx = 3 * x1;
    let u = clamped;
    for (let i = 0; i < 5; i++) {
      const curX = ((ax * u + bx) * u + cx) * u - clamped;
      const dX = (3 * ax * u + 2 * bx) * u + cx;
      if (Math.abs(dX) < 1e-6) break;
      u = Math.max(0, Math.min(1, u - curX / dX));
    }
    const ay = 3 * y1 - 3 * y2 + 1;
    const by = 3 * y2 - 6 * y1;
    const cy = 3 * y1;
    return ((ay * u + by) * u + cy) * u;
  }

  const lobbyMorphState = {
    active: false,
    kind: null, // 'home' | 'comp'
    startMs: 0,
    durationMs: 820,
    startGroundCssY: 0,
    targetGroundCssY: 0,
    targetDx: 0,
    targetDy: 0,
    targetScale: 1,
    prevSeasonId: null,
    targetSeasonId: 'spring',
    targetEl: null,
    onComplete: null
  };

  function resetLobbyMorphVisuals() {
    if (lobbyMorphState.targetEl) {
      lobbyMorphState.targetEl.style.transform = '';
      lobbyMorphState.targetEl.style.willChange = '';
    }
    if (el.btnHomeCharInfo) {
      el.btnHomeCharInfo.style.transform = '';
      el.btnHomeCharInfo.style.willChange = '';
    }
    const compDuoRow = document.querySelector('#view-comp .comp-stage-duo-row');
    if (compDuoRow) {
      compDuoRow.style.transform = '';
      compDuoRow.style.willChange = '';
    }
    lobbyMorphState.active = false;
    lobbyMorphState.kind = null;
    lobbyMorphState.targetEl = null;
    lobbyMorphState.onComplete = null;
  }

  function updateLobbyWorldCanvas(dt, t) {
    if (document.hidden) return;
    if (!Renderer || typeof Renderer.renderLobbyWorld !== 'function') return;
    if (run && el.viewRun && !el.viewRun.classList.contains('hidden')) return;
    const isHome = currentTab === 'home';
    const isComp = currentTab === 'comp';
    if (!isHome && !isComp) return;
    if (el.introOverlay && !el.introOverlay.classList.contains('hidden')) return;
    if (el.loginOverlay && !el.loginOverlay.classList.contains('hidden')) return;
    if (el.seasonPassOverlay && !el.seasonPassOverlay.classList.contains('hidden')) return;
    if (el.scoreRoadOverlay && !el.scoreRoadOverlay.classList.contains('hidden')) return;
    if (el.charDetailOverlay && !el.charDetailOverlay.classList.contains('hidden')) return;
    if (el.compIntroOverlay && !el.compIntroOverlay.classList.contains('hidden')) return;

    const canvasEl = isHome ? el.homeWorldCanvas : el.compWorldCanvas;
    if (!canvasEl) return;

    const layoutSlot = isHome ? lobbyLayoutCache.home : lobbyLayoutCache.comp;
    const morphingHere = lobbyMorphState.active && ((isHome && lobbyMorphState.kind === 'home') || (isComp && lobbyMorphState.kind === 'comp'));
    const nowPerf = performance.now();

    const appShell = document.getElementById('mobile-app');
    const viewComp = document.getElementById('view-comp');
    const isLaunching = Boolean(
      lobbyLaunchState.active
      || (isHome && appShell && appShell.classList.contains('is-launching-run'))
      || (isComp && viewComp && viewComp.classList.contains('is-comp-launching'))
    );

    // Measure DOM rects ONLY when cache is invalidated or every ~1200ms (ZERO per-frame forced layout reflow!)
    const needsMeasure = layoutSlot.measuredAt === 0
      || layoutSlot.cssW < 20
      || layoutSlot.cssH < 20
      || (!morphingHere && !isLaunching && (nowPerf - layoutSlot.measuredAt) >= 1200);
    if (needsMeasure) {
      const cRect = canvasEl.getBoundingClientRect();
      if (cRect.width < 20 || cRect.height < 20) return;
      layoutSlot.cssW = cRect.width;
      layoutSlot.cssH = cRect.height;
      if (!isLaunching && !morphingHere) {
        const anchorEl = isHome ? el.btnHomeCharInfo : el.btnCompLobbyHero;
        const heroEl = isHome ? el.homeHeroImg : el.compLobbyHeroImg;
        if (anchorEl) {
          const aRect = anchorEl.getBoundingClientRect();
          const heroH = heroEl ? Math.max(64, heroEl.offsetHeight || heroEl.clientHeight || 136) : 136;
          if (aRect.height > 20 && aRect.bottom > cRect.top + 40) {
            // Align moving turf horizon cleanly behind shoe soles (~3.5% PNG bottom pad + ~3.5% flat grass deck depth)
            const targetGroundY = (aRect.bottom - cRect.top) - heroH * 0.070;
            const measured = Math.max(0.46, Math.min(0.88, targetGroundY / cRect.height));
            if (Number.isFinite(measured)) {
              layoutSlot.groundRatio = measured;
              if (isHome) lastHomeGroundRatio = measured;
              else lastCompGroundRatio = measured;
            }
          }
        }
      }
      layoutSlot.measuredAt = nowPerf;
    }
    if (layoutSlot.cssW < 20 || layoutSlot.cssH < 20) return;

    let rawMorphP = 0;
    let morphEase = 0;
    if (morphingHere) {
      rawMorphP = Math.max(0, Math.min(1, (nowPerf - lobbyMorphState.startMs) / Math.max(1, lobbyMorphState.durationMs)));
      morphEase = evalAppleBezier(rawMorphP, 0.25, 0.1, 0.25, 1.0);
    }

    if (!cachedReducedMotion) {
      const speed = morphingHere ? (188 + (196 - 188) * morphEase) : 188;
      lobbyWorldScroll += speed * dt;
    }

    if (morphingHere) {
      const curDx = lobbyMorphState.targetDx * morphEase;
      const curDy = lobbyMorphState.targetDy * morphEase;
      const curScale = 1 + (lobbyMorphState.targetScale - 1) * morphEase;
      const curGroundCssY = lobbyMorphState.startGroundCssY + (lobbyMorphState.targetGroundCssY - lobbyMorphState.startGroundCssY) * morphEase;

      if (lobbyMorphState.targetEl) {
        lobbyMorphState.targetEl.style.transform = `translate3d(${curDx.toFixed(2)}px, ${curDy.toFixed(2)}px, 0) scale(${curScale.toFixed(4)})`;
      }

      if (isHome) {
        const theme = getActiveHomeBgId();
        Renderer.renderLobbyWorld(canvasEl, {
          dt,
          t,
          scroll: lobbyWorldScroll,
          seasonId: lobbyMorphState.targetSeasonId || 'spring',
          prevSeasonId: theme === 'moonlight_han' ? null : lobbyMorphState.prevSeasonId,
          seasonBlend: (theme === 'moonlight_han' || !lobbyMorphState.prevSeasonId) ? 1 : morphEase,
          theme,
          groundCssY: curGroundCssY,
          morphT: morphEase,
          cssW: layoutSlot.cssW,
          cssH: layoutSlot.cssH
        });
      } else {
        Renderer.renderLobbyWorld(canvasEl, {
          dt,
          t,
          scroll: lobbyWorldScroll,
          seasonId: 'autumn',
          theme: 'comp_blazing',
          groundCssY: curGroundCssY,
          morphT: morphEase * 0.85,
          cssW: layoutSlot.cssW,
          cssH: layoutSlot.cssH
        });
      }

      if (rawMorphP >= 1) {
        const doneCb = lobbyMorphState.onComplete;
        lobbyMorphState.active = false;
        lobbyMorphState.onComplete = null;
        if (typeof doneCb === 'function') doneCb(t);
      }
      return;
    }

    const groundRatio = layoutSlot.groundRatio;

    if (isHome) {
      const theme = getActiveHomeBgId();
      const desiredSeason = getDesiredHomeSeasonId();
      if (desiredSeason !== homeSeasonBlend.targetSeasonId) {
        triggerHomeSeasonCrossfade(desiredSeason);
      }
      let blendF = 1;
      let prevS = null;
      if (theme !== 'moonlight_han' && homeSeasonBlend.prevSeasonId) {
        const bp = Math.max(0, Math.min(1, (nowPerf - homeSeasonBlend.startMs) / homeSeasonBlend.durationMs));
        if (bp >= 1) {
          homeSeasonBlend.prevSeasonId = null;
          blendF = 1;
        } else {
          prevS = homeSeasonBlend.prevSeasonId;
          blendF = evalAppleBezier(bp, 0.25, 0.1, 0.25, 1.0);
        }
      }
      Renderer.renderLobbyWorld(canvasEl, {
        dt,
        t,
        scroll: lobbyWorldScroll,
        seasonId: theme === 'moonlight_han' ? 'spring' : homeSeasonBlend.targetSeasonId,
        prevSeasonId: prevS,
        seasonBlend: blendF,
        theme,
        groundRatio,
        cssW: layoutSlot.cssW,
        cssH: layoutSlot.cssH
      });
    } else {
      Renderer.renderLobbyWorld(canvasEl, {
        dt,
        t,
        scroll: lobbyWorldScroll,
        seasonId: 'autumn',
        theme: 'comp_blazing',
        groundRatio,
        cssW: layoutSlot.cssW,
        cssH: layoutSlot.cssH
      });
    }
  }

  let lastDetailHeroSrc = '';
  let lastDetailAnimUpdate = 0;
  function updateDetailRunningHero(t) {
    if (detailCharIdx === null || !el.charDetailOverlay || el.charDetailOverlay.classList.contains('hidden') || !el.detailCharImg) return;
    if (t - lastDetailAnimUpdate < 0.055) return;
    lastDetailAnimUpdate = t;
    const ch = DATA.CHARACTERS[detailCharIdx] || DATA.CHARACTERS[0];
    const skin = getEquippedSkin(ch.id);
    const src = getCharShowcaseFrameSrc(ch, skin, t, true);
    const readySrc = getPreloadedHomeHeroSrc(src, skin);
    if (readySrc && readySrc !== lastDetailHeroSrc) {
      lastDetailHeroSrc = readySrc;
      el.detailCharImg.src = readySrc;
    }
  }

  function openCharDetail(idx) {
    SFX.click();
    detailCharIdx = ((idx % DATA.CHARACTERS.length) + DATA.CHARACTERS.length) % DATA.CHARACTERS.length;
    lastDetailHeroSrc = '';
    renderCharDetailModal();
    openOverlayChewy(el.charDetailOverlay);
  }

  function closeCharDetail() {
    SFX.click();
    detailCharIdx = null;
    lastDetailHeroSrc = '';
    forceHideOverlayInstant(el.charSkinsOverlay);
    closeOverlayChewy(el.charDetailOverlay);
  }

  function openCharSkinsModal() {
    if (detailCharIdx === null) return;
    SFX.click();
    renderCharSkinsModal();
    openOverlayChewy(el.charSkinsOverlay);
  }

  function closeCharSkinsModal() {
    SFX.click();
    closeOverlayChewy(el.charSkinsOverlay);
  }

  function renderCharSkinsModal() {
    if (detailCharIdx === null || !el.charSkinsBody) return;
    const ch = DATA.CHARACTERS[detailCharIdx] || DATA.CHARACTERS[0];
    const equippedSkin = getEquippedSkin(ch.id);
    const rarRank = { mythic: 4, legendary: 3, epic: 2, rare: 1 };
    const charSkins = DATA.getSkinsForChar(ch.id).slice().sort((a, b) => (rarRank[b.rarity] || 0) - (rarRank[a.rarity] || 0));
    const ownedCharSkins = charSkins.filter((sk) => save.unlockedSkins.includes(sk.id)).length;

    if (el.charSkinsTitle) el.charSkinsTitle.textContent = `${ch.name} 스킨 선택`;
    if (el.charSkinsCountPill) el.charSkinsCountPill.textContent = `보유 ${ownedCharSkins}/${charSkins.length}`;

    el.charSkinsBody.innerHTML = '';
    const grid = document.createElement('div');
    grid.className = 'bs-shop-grid skins bs-exchange-grid bs-cskin-grid';

    // 1) Default Appearance Card
    const defCard = document.createElement('div');
    defCard.className = `bs-offer-card skin-card rar-default${!equippedSkin ? ' selected' : ''}`;
    defCard.innerHTML = `
      <div class="bs-offer-ribbon skin-rar-rib rar-default">기본</div>
      <div class="bs-offer-stage">
        <div class="bs-offer-rays"></div>
        <img src="${getSkinAvatar(ch, null)}" alt="${ch.name} 기본 외형" class="bs-offer-img skin" />
      </div>
      <div class="bs-offer-name">기본 외형</div>
      <div class="bs-offer-sub">${ch.name}</div>
    `;
    const defFoot = document.createElement('div');
    defFoot.className = 'bs-offer-foot';
    const defBtn = document.createElement('button');
    defBtn.type = 'button';
    defBtn.className = !equippedSkin ? 'bs-buy-btn done' : 'bs-buy-btn equip';
    defBtn.textContent = !equippedSkin ? '장착 중' : '장착';
    defBtn.disabled = !equippedSkin;
    defBtn.onclick = () => {
      SFX.click();
      delete save.equippedSkins[ch.id];
      persistSave();
      refreshAllMenus();
      showToast(`${ch.name} 기본 외형으로 변경!`);
    };
    defFoot.appendChild(defBtn);
    defCard.appendChild(defFoot);
    grid.appendChild(defCard);

    // 2) Collectible Skins for this Character (Visual Cards!)
    charSkins.forEach((sk) => {
      const owned = save.unlockedSkins.includes(sk.id);
      const isEq = Boolean(equippedSkin && equippedSkin.id === sk.id);
      const rar = DATA.SKIN_RARITIES[sk.rarity] || DATA.SKIN_RARITIES.rare;
      const milPrice = getSkinMileagePrice(sk);
      const isPassEx = Boolean(sk.seasonExclusive) && !DATA.isPassSkinReleased(sk);
      const isReleasedPass = Boolean(sk.seasonExclusive) && DATA.isPassSkinReleased(sk);
      const skAv = getSkinAvatar(ch, sk);
      const skFlt = getSkinFilter(sk);

      const card = document.createElement('div');
      card.className = `bs-offer-card skin-card rar-${sk.rarity}${isEq ? ' selected' : ''}${owned ? '' : ' unowned'}`;
      card.innerHTML = `
        <div class="bs-offer-ribbon skin-rar-rib rar-${sk.rarity}">${rar.name}</div>
        <div class="bs-offer-stage">
          <div class="bs-offer-rays"></div>
          <img src="${skAv}" alt="${sk.name}" class="bs-offer-img skin" style="${skFlt ? `filter:${skFlt};` : ''}" />
        </div>
        <div class="bs-offer-name">${sk.name}</div>
        <div class="bs-offer-sub">${owned ? '보유 중' : (isPassEx ? '골드 패스 80티어' : (isReleasedPass ? '스킨 뽑기 획득' : `마일리지 ${milPrice}M`))}</div>
      `;

      const foot = document.createElement('div');
      foot.className = 'bs-offer-foot';
      const btn = document.createElement('button');
      btn.type = 'button';
      if (owned) {
        btn.className = isEq ? 'bs-buy-btn done' : 'bs-buy-btn equip';
        btn.textContent = isEq ? '장착 중' : '장착';
        btn.disabled = isEq;
        btn.onclick = () => {
          SFX.click();
          save.equippedSkins[ch.id] = sk.id;
          persistSave();
          refreshAllMenus();
          showToast(`[${sk.name}] 스킨 장착 완료!`);
        };
      } else if (isPassEx) {
        btn.className = 'bs-buy-btn gold';
        btn.textContent = '패스 80';
        btn.onclick = () => {
          closeCharSkinsModal();
          closeCharDetail();
          openSeasonPassModal();
          showToast(`[${sk.name}]은 시즌 기간 동안 골드 패스 80티어로만 획득할 수 있습니다!`);
        };
      } else if (isReleasedPass) {
        btn.className = 'bs-buy-btn mileage';
        btn.textContent = '뽑기 이동';
        btn.onclick = () => {
          closeCharSkinsModal();
          closeCharDetail();
          currentShopSubtab = 'gacha';
          switchTab('shop');
          showToast(`[${sk.name}]은 스킨 뽑기에서 획득할 수 있습니다!`);
        };
      } else {
        btn.className = 'bs-buy-btn mileage';
        btn.textContent = `${milPrice}M 교환`;
        btn.onclick = () => {
          closeCharSkinsModal();
          closeCharDetail();
          currentShopSubtab = 'gacha';
          switchTab('shop');
          openSkinExchangeModal();
          showToast(`스킨 교환소에서 ${milPrice} 마일리지로 교환하거나 뽑기에서 획득하세요!`);
        };
      }
      foot.appendChild(btn);
      card.appendChild(foot);
      grid.appendChild(card);
    });

    el.charSkinsBody.appendChild(grid);
  }

  function getCharPassiveSvg(charId) {
    if (charId === 'umbrella_master') {
      return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3a9 9 0 0 0-9 9h18a9 9 0 0 0-9-9zm0 9v6.5a2.2 2.2 0 0 0 4.4 0" fill="none" stroke="#2a1400" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    }
    if (charId === 'long_padding') {
      return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="3.4" fill="none" stroke="#2a1400" stroke-width="2.3"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.9 1.9M16.6 16.6l1.9 1.9M18.5 5.5l-1.9 1.9M7.4 16.6l-1.9 1.9" stroke="#2a1400" stroke-width="2.2" stroke-linecap="round"/></svg>';
    }
    if (charId === 'short_sleeve') {
      return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="#fff5c0" stroke="#2a1400" stroke-width="2.2"/><path d="M12 2.2v2.4M12 19.4v2.4M2.2 12h2.4M19.4 12h2.4M5.1 5.1l1.7 1.7M17.2 17.2l1.7 1.7M18.9 5.1l-1.7 1.7M6.8 17.2l-1.7 1.7" stroke="#2a1400" stroke-width="2.1" stroke-linecap="round"/></svg>';
    }
    if (charId === 'iced_americano') {
      return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 4L6 10h4v4H6l6 6 6-6h-4v-4h4z" fill="#fff5c0" stroke="#2a1400" stroke-width="2" stroke-linejoin="round"/></svg>';
    }
    if (charId === 'mask_master') {
      return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="6" y="7" width="12" height="10" rx="3" fill="#ffffff" stroke="#2a1400" stroke-width="2.2"/><path d="M6 10c-2 0-3 .8-3 2s1 2 3 2M18 10c2 0 3 .8 3 2s-1 2-3 2M9 11h6M9 14h6" fill="none" stroke="#2a1400" stroke-width="1.9" stroke-linecap="round"/></svg>';
    }
    if (charId === 'puppy') {
      return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="7.2" cy="8.5" r="2.1" fill="#fff5c0" stroke="#2a1400" stroke-width="1.8"/><circle cx="12" cy="6.6" r="2.1" fill="#fff5c0" stroke="#2a1400" stroke-width="1.8"/><circle cx="16.8" cy="8.5" r="2.1" fill="#fff5c0" stroke="#2a1400" stroke-width="1.8"/><path d="M7.4 15.2c0-2.4 2-4.2 4.6-4.2s4.6 1.8 4.6 4.2c0 1.9-1.4 3.2-3.2 3.2-.6 0-1-.2-1.4-.2s-.8.2-1.4.2c-1.8 0-3.2-1.3-3.2-3.2z" fill="#fff5c0" stroke="#2a1400" stroke-width="2" stroke-linejoin="round"/></svg>';
    }
    if (charId === 'pengi') {
      return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2L3.8 16.8" stroke="#c8f6ff" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="12" r="3.4" fill="#ffffff" stroke="#0c3c78" stroke-width="1.8"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3l7 3v5.5c0 4.6-3 8.1-7 9.5-4-1.4-7-4.9-7-9.5V6l7-3z" fill="#fff5c0" stroke="#2a1400" stroke-width="2.2" stroke-linejoin="round"/></svg>';
  }

  function canUpgradeChar(charId) {
    if (!isCharUnlocked(charId)) return false;
    const lv = getCharLevel(charId);
    const cost = DATA.getCharUpgradeCost ? DATA.getCharUpgradeCost(lv) : null;
    if (!cost) return false;
    return (save.pp || 0) >= cost.pp && (save.gold || 0) >= cost.gold;
  }

  let levelUpPopTimer = null;
  function upgradeCharacter(ch) {
    if (!ch || !isCharUnlocked(ch.id)) return;
    const curLv = getCharLevel(ch.id);
    const cost = DATA.getCharUpgradeCost ? DATA.getCharUpgradeCost(curLv) : null;
    if (!cost) {
      showToast(`[${ch.name}] 이미 최대 레벨(Lv.${DATA.MAX_CHAR_LEVEL})입니다!`);
      return;
    }
    const curPp = save.pp || 0;
    const curGold = save.gold || 0;
    if (curPp < cost.pp) {
      SFX.hit();
      showToast(`PP가 부족합니다! (보유 ${curPp.toLocaleString('ko-KR')} / 필요 ${cost.pp.toLocaleString('ko-KR')} PP · 상자에서 획득)`);
      return;
    }
    if (curGold < cost.gold) {
      SFX.hit();
      showToast(`골드가 부족합니다! (보유 ${curGold.toLocaleString('ko-KR')}G / 필요 ${cost.gold.toLocaleString('ko-KR')}G)`);
      return;
    }
    save.pp = curPp - cost.pp;
    save.gold = curGold - cost.gold;
    save.charLevels = save.charLevels || createDefaultCharLevels();
    save.charLevels[ch.id] = cost.nextLevel;
    SFX.levelUp();
    haptic(18);
    persistSave(true);
    refreshAllMenus();
    if (el.charDetailOverlay) {
      el.charDetailOverlay.classList.remove('levelup-pop');
      void el.charDetailOverlay.offsetWidth;
      el.charDetailOverlay.classList.add('levelup-pop');
      if (levelUpPopTimer) clearTimeout(levelUpPopTimer);
      levelUpPopTimer = setTimeout(() => {
        if (el.charDetailOverlay) el.charDetailOverlay.classList.remove('levelup-pop');
      }, 480);
    }
    const maxSuffix = cost.nextLevel >= DATA.MAX_CHAR_LEVEL ? ' (MAX!)' : '';
    showToast(`[${ch.name}] Lv.${cost.nextLevel}${maxSuffix} 업그레이드 완료!`);
  }

  function renderCharDetailModal() {
    if (detailCharIdx === null) return;
    const ch = DATA.CHARACTERS[detailCharIdx] || DATA.CHARACTERS[0];
    const unlocked = isCharUnlocked(ch.id);
    const selected = save.selectedChar === ch.id;
    const lv = getCharLevel(ch.id);
    const maxLv = DATA.MAX_CHAR_LEVEL || 10;
    const isMaxLv = lv >= maxLv;
    const stats = getCharStats(ch);
    const nextStats = (!isMaxLv && unlocked)
      ? DATA.getCharEffectiveStats(ch, lv + 1, save.unlockedChars.length)
      : null;
    const upgCost = (!isMaxLv && unlocked && DATA.getCharUpgradeCost) ? DATA.getCharUpgradeCost(lv) : null;
    const equippedSkin = getEquippedSkin(ch.id);
    const anim = getCharAnimSpec(ch, equippedSkin);
    const tierCls = `tier-${ch.auraType || 'basic'}`;
    const skinRarCls = equippedSkin && equippedSkin.rarity ? `skin-rar-${equippedSkin.rarity}` : 'skin-rar-default';
    const charSprVer = getCharSpriteVer(anim.skin);
    const charSkins = DATA.getSkinsForChar(ch.id);
    const ownedCharSkins = charSkins.filter((sk) => save.unlockedSkins.includes(sk.id)).length;

    el.detailHeroStage.className = `bs-char-arena ${tierCls} ${skinRarCls}${unlocked ? '' : ' locked'}`;
    if (el.detailSkinCount) el.detailSkinCount.textContent = `스킨 ${ownedCharSkins}/${charSkins.length}`;
    if (el.detailTopPp) el.detailTopPp.textContent = (save.pp || 0).toLocaleString('ko-KR');
    if (el.detailTopGold) el.detailTopGold.textContent = (save.gold || 0).toLocaleString('ko-KR');
    if (el.detailTopGems) el.detailTopGems.textContent = (save.gems || 0).toLocaleString('ko-KR');
    if (el.detailRibbonIco) el.detailRibbonIco.innerHTML = getCharPassiveSvg(ch.id);

    if (el.detailLvDot) {
      el.detailLvDot.textContent = unlocked ? (isMaxLv ? 'MAX' : `Lv.${lv}`) : 'Lv.1';
      el.detailLvDot.classList.toggle('max', unlocked && isMaxLv);
    }
    if (el.detailLvSub) {
      el.detailLvSub.textContent = unlocked
        ? (isMaxLv ? `MAX (${maxLv}/${maxLv})` : `Lv.${lv} / ${maxLv}`)
        : `잠금 · Lv.1 / ${maxLv}`;
    }
    if (el.detailLvSegs) {
      el.detailLvSegs.className = `bs-stats-segs lv10${unlocked && isMaxLv ? ' max' : ''}`;
      let segHtml = '';
      const filled = unlocked ? lv : 0;
      for (let i = 1; i <= maxLv; i++) {
        segHtml += `<span class="${i <= filled ? 'on' : ''}"></span>`;
      }
      el.detailLvSegs.innerHTML = segHtml;
    }

    el.detailCharTier.textContent = equippedSkin ? equippedSkin.name : ch.tier;
    el.detailCharName.textContent = ch.name;
    el.detailEquippedPill.classList.toggle('hidden', !selected);
    const initDetailFrame = `assets/chars/${anim.skin}_run_0.png?v=${charSprVer}`;
    const readyDetailInit = getPreloadedHomeHeroSrc(initDetailFrame, equippedSkin);
    lastDetailHeroSrc = readyDetailInit || (equippedSkin && equippedSkin.outfitColor ? getSkinAvatar(ch, equippedSkin) : initDetailFrame);
    el.detailCharImg.src = lastDetailHeroSrc;
    el.detailCharImg.style.filter = getSkinFilter(equippedSkin);
    el.detailCharDesc.textContent = ch.desc;

    const goldGainPct = nextStats ? Math.round((nextStats.goldMult - stats.goldMult) * 100) : 0;
    const scoreGainPct = nextStats ? Math.round((nextStats.scoreMult - stats.scoreMult) * 100) : 0;

    el.detailStatHp.innerHTML = `${stats.maxHp}칸 (고정)`;
    el.detailFillHp.style.width = `${Math.min(100, Math.round((stats.maxHp / 5) * 100))}%`;
    el.detailStatGold.innerHTML = `${Math.round(stats.goldMult * 100)}%${goldGainPct > 0 ? `<span class="bs-stat-next-delta">+${goldGainPct}%</span>` : ''}`;
    el.detailFillGold.style.width = `${Math.min(100, Math.round(((stats.goldMult - 0.8) / 1.0) * 100))}%`;
    el.detailStatScore.innerHTML = `${Math.round(stats.scoreMult * 100)}%${scoreGainPct > 0 ? `<span class="bs-stat-next-delta">+${scoreGainPct}%</span>` : ''}`;
    el.detailFillScore.style.width = `${Math.min(100, Math.round(((stats.scoreMult - 0.8) / 1.15) * 100))}%`;

    el.detailPassiveIco.innerHTML = getCharPassiveSvg(ch.id);
    el.detailPassiveName.textContent = ch.passiveName;
    el.detailPassiveDesc.textContent = ch.passiveDesc;

    if (el.btnDetailUpgrade) {
      if (!unlocked) {
        el.btnDetailUpgrade.classList.add('hidden');
        el.btnDetailUpgrade.onclick = null;
      } else if (isMaxLv || !upgCost) {
        el.btnDetailUpgrade.className = 'bs-upgrade-cta max';
        el.btnDetailUpgrade.disabled = true;
        el.btnDetailUpgrade.innerHTML = `<span class="bs-upg-lbl">MAX LEVEL (Lv.${maxLv})</span>`;
        el.btnDetailUpgrade.onclick = null;
      } else {
        const hasPp = (save.pp || 0) >= upgCost.pp;
        const hasGold = (save.gold || 0) >= upgCost.gold;
        const ready = hasPp && hasGold;
        el.btnDetailUpgrade.className = `bs-upgrade-cta${ready ? '' : ' lacking'}`;
        el.btnDetailUpgrade.disabled = false;
        el.btnDetailUpgrade.innerHTML = `
          <span class="bs-upg-top">
            <span class="bs-upg-lbl">업그레이드</span>
            <span class="bs-upg-lv-tag">Lv.${upgCost.nextLevel}</span>
          </span>
          <span class="bs-upg-costs">
            <span class="bs-upg-cost-chip pp${hasPp ? '' : ' short'}">${uiIcon('pp', 'xs')}<span>${upgCost.pp.toLocaleString('ko-KR')}</span></span>
            <span class="bs-upg-cost-chip gold${hasGold ? '' : ' short'}">${uiIcon('coin', 'xs')}<span>${upgCost.gold.toLocaleString('ko-KR')}</span></span>
          </span>
        `;
        el.btnDetailUpgrade.onclick = () => upgradeCharacter(ch);
      }
    }

    if (unlocked) {
      if (el.btnDetailBuyGem) {
        el.btnDetailBuyGem.classList.add('hidden');
        el.btnDetailBuyGem.onclick = null;
      }
      if (selected) {
        el.btnDetailMain.className = 'item-action-btn done brawl-main-cta';
        el.btnDetailMain.textContent = '장착 중';
        el.btnDetailMain.disabled = true;
        el.btnDetailMain.onclick = null;
      } else {
        el.btnDetailMain.className = 'cr-gold-btn brawl-main-cta';
        el.btnDetailMain.textContent = '선택';
        el.btnDetailMain.disabled = false;
        el.btnDetailMain.onclick = () => {
          SFX.click();
          save.selectedChar = ch.id;
          previewCharIdx = detailCharIdx;
          persistSave();
          refreshAllMenus();
          showToast(`${ch.name} 캐릭터를 장착했습니다!`);
        };
      }
    } else {
      const gemCost = ch.gemPrice || 300;
      el.btnDetailMain.className = 'cr-gold-btn brawl-main-cta';
      el.btnDetailMain.textContent = `${ch.price.toLocaleString('ko-KR')}G 해금`;
      el.btnDetailMain.disabled = save.gold < ch.price;
      el.btnDetailMain.onclick = () => buyCharacter(ch, detailCharIdx, 'gold');

      if (el.btnDetailBuyGem) {
        el.btnDetailBuyGem.classList.remove('hidden');
        el.btnDetailBuyGem.innerHTML = `${uiIcon('gem', 'btn')} <span>${gemCost.toLocaleString('ko-KR')} 보석 해금</span>`;
        el.btnDetailBuyGem.disabled = (save.gems || 0) < gemCost;
        el.btnDetailBuyGem.onclick = () => buyCharacter(ch, detailCharIdx, 'gems');
      }
    }
  }

  let rosterAnimNodes = [];
  let lastRosterAnimUpdate = 0;
  function updateRosterRunningChars(t) {
    if (currentTab !== 'chars' || !rosterAnimNodes.length) return;
    if (detailCharIdx !== null && el.charDetailOverlay && !el.charDetailOverlay.classList.contains('hidden')) return;
    if (el.introOverlay && !el.introOverlay.classList.contains('hidden')) return;
    if (el.loginOverlay && !el.loginOverlay.classList.contains('hidden')) return;
    if (t - lastRosterAnimUpdate < 0.055) return;
    lastRosterAnimUpdate = t;

    for (let i = 0; i < rosterAnimNodes.length; i++) {
      const node = rosterAnimNodes[i];
      if (!node || !node.img || !node.img.isConnected) continue;
      const src = getCharShowcaseFrameSrc(node.ch, node.skin, t + node.phase, true);
      const readySrc = getPreloadedHomeHeroSrc(src, node.skin);
      if (readySrc && readySrc !== node.lastSrc) {
        node.lastSrc = readySrc;
        node.img.src = readySrc;
      }
      if (node.auraImg && node.skin && node.skin.customAuraPrefix) {
        const af = Math.floor((t + node.phase) * 9) % (node.skin.customAuraFrames || 6);
        const auraSrc = `assets/chars/${node.skin.customAuraPrefix}_${af}.png?v=${getCharSpriteVer(getCharAnimSpec(node.ch, node.skin).skin)}`;
        const readyAura = getPreloadedHomeHeroSrc(auraSrc);
        if (readyAura && readyAura !== node.lastAura) {
          node.lastAura = readyAura;
          node.auraImg.src = readyAura;
        }
      }
    }
  }

  function renderCharList() {
    const ownedCount = save.unlockedChars.length;
    const totalCount = DATA.CHARACTERS.length;
    const ratePct = Math.round((ownedCount / totalCount) * 100);
    const dexBonusPct = Math.max(0, ownedCount - 1) * 3;
    if (el.dexRateText) el.dexRateText.textContent = `${ownedCount} / ${totalCount} (${ratePct}%)`;
    if (el.dexBarFill) el.dexBarFill.style.width = `${ratePct}%`;
    if (el.dexBonusText) el.dexBonusText.textContent = `현재 도감 효과: 전체 점수 +${dexBonusPct}% (캐릭터 추가 해금당 +3%) · 보유 스킨 ${save.unlockedSkins.length}/${DATA.SKINS.length}`;
    if (el.bsRosterCount) el.bsRosterCount.textContent = `캐릭터 ${ownedCount}/${totalCount}`;

    if (!el.charList) return;
    el.charList.innerHTML = '';
    rosterAnimNodes = [];
    DATA.CHARACTERS.forEach((ch, idx) => {
      const unlocked = isCharUnlocked(ch.id);
      const selected = save.selectedChar === ch.id;
      const lv = getCharLevel(ch.id);
      const isMaxLv = lv >= (DATA.MAX_CHAR_LEVEL || 10);
      const canUpg = canUpgradeChar(ch.id);
      const stats = getCharStats(ch);
      const eqSkin = getEquippedSkin(ch.id);
      const tierCls = `tier-${ch.auraType || 'basic'}`;
      const skinRarCls = eqSkin && eqSkin.rarity ? `skin-rar-${eqSkin.rarity}` : 'skin-rar-default';
      const charSkins = DATA.getSkinsForChar(ch.id);
      const ownedCharSkins = charSkins.filter((sk) => save.unlockedSkins.includes(sk.id)).length;
      const hpPct = Math.min(100, Math.round((stats.maxHp / 5) * 100));

      const anim = getCharAnimSpec(ch, eqSkin);
      const charSprVer = getCharSpriteVer(anim.skin);
      const rawInitSrc = `assets/chars/${anim.skin}_run_0.png?v=${charSprVer}`;
      const initRunSrc = getPreloadedHomeHeroSrc(rawInitSrc, eqSkin) || rawInitSrc;
      const hasAura = Boolean(eqSkin && eqSkin.customAuraPrefix && unlocked);
      const initAuraSrc = hasAura ? `assets/chars/${eqSkin.customAuraPrefix}_0.png?v=${charSprVer}` : '';
      const skFilter = getSkinFilter(eqSkin);

      const scorePct = Math.round((stats.scoreMult || 1) * 100);
      const goldPct = Math.round((stats.goldMult || 1) * 100);
      const skinCountTxt = charSkins.length > 0 ? `${ownedCharSkins}/${charSkins.length}` : '기본';

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `brawl-card bs-rcard${selected ? ' selected' : ''}${unlocked ? '' : ' locked'}`;
      card.setAttribute('aria-label', `${ch.name} 능력치 상세 보기`);
      card.innerHTML = `
        <div class="bs-rcard-main ${tierCls} ${skinRarCls}">
          <span class="bs-rcard-rays" aria-hidden="true"></span>
          ${selected ? '<span class="bs-rcard-eq">장착</span>' : ''}
          ${canUpg ? '<span class="bs-rcard-up-badge">UP</span>' : ''}
          <span class="bs-rcard-skill">${getCharShortSkill(ch)}</span>
          <span class="bs-rcard-podium" aria-hidden="true"></span>
          <span class="bs-run-dust bs-rcard-dust d1" aria-hidden="true"></span>
          <span class="bs-run-dust bs-rcard-dust d2" aria-hidden="true"></span>
          ${hasAura ? `<img src="${initAuraSrc}" alt="" class="bs-rcard-aura" aria-hidden="true" />` : ''}
          <img src="${initRunSrc}" alt="${ch.name}" class="bs-rcard-img running-roster" style="animation-delay:${-(idx * 0.09).toFixed(2)}s;${skFilter ? `filter:${skFilter};` : ''}" />
          <div class="bs-rcard-foot">
            <div class="bs-rcard-meta">
              <span class="bs-rcard-stat">${unlocked ? `${uiIcon('heart', 'xs')} ${stats.maxHp}` : `${uiIcon('coin', 'xs')} ${ch.price.toLocaleString('ko-KR')} · ${uiIcon('gem', 'xs')} ${ch.gemPrice || 300}`}</span>
              <span class="bs-rcard-bar"><i style="width:${unlocked ? hpPct : 0}%"></i></span>
            </div>
            <span class="bs-rcard-name">${ch.name}</span>
          </div>
        </div>
        <div class="bs-rcard-rail">
          <span class="bs-rcard-lv ${unlocked ? (isMaxLv ? 'max' : (selected ? 'eq' : 'owned')) : 'lock'}">${unlocked ? (isMaxLv ? 'MAX' : `Lv.${lv}`) : '잠금'}</span>
          <div class="bs-rcard-metrics">
            <div class="bs-rcard-metric score" title="점수 배율">
              <span class="bs-rm-lbl">점수</span>
              <strong class="bs-rm-val">${scorePct}%</strong>
            </div>
            <div class="bs-rcard-metric gold" title="골드 배율">
              <span class="bs-rm-lbl">골드</span>
              <strong class="bs-rm-val">${goldPct}%</strong>
            </div>
          </div>
          <span class="bs-rcard-skins" title="${charSkins.length > 0 ? `보유 스킨 ${ownedCharSkins}/${charSkins.length}` : '기본 외형'}">
            <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M8 2.2a1.7 1.7 0 0 1 1.7 1.7c0 .7-.4 1.2-1 1.5l-.7.4 5.2 3.4a1 1 0 0 1-.5 1.8H3.3a1 1 0 0 1-.5-1.8L8 5.8V4.6a.6.6 0 1 0-.6-.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <span>${skinCountTxt}</span>
          </span>
        </div>
      `;
      card.onclick = () => openCharDetail(idx);
      el.charList.appendChild(card);

      const imgEl = card.querySelector('.bs-rcard-img');
      const auraEl = card.querySelector('.bs-rcard-aura');
      rosterAnimNodes.push({
        img: imgEl,
        auraImg: auraEl,
        ch,
        skin: eqSkin,
        lastSrc: initRunSrc,
        lastAura: initAuraSrc,
        phase: idx * 0.17
      });
    });
  }

  function buyCharacter(ch, idx, currency = 'gold') {
    if (isCharUnlocked(ch.id)) return;
    if (currency === 'gems') {
      const gemCost = ch.gemPrice || 300;
      if ((save.gems || 0) < gemCost) {
        showToast(`보석이 부족합니다! (보유 ${(save.gems || 0).toLocaleString('ko-KR')} / 필요 ${gemCost.toLocaleString('ko-KR')} 보석)`);
        return;
      }
      SFX.buy();
      save.gems -= gemCost;
      save.unlockedChars.push(ch.id);
      save.selectedChar = ch.id;
      previewCharIdx = idx;
      persistSave(true);
      refreshAllMenus();
      showToast(`[${ch.name}] 보석 해금 및 장착 완료!`);
      return;
    }
    if (save.gold < ch.price) {
      showToast(`골드가 부족합니다! (필요 ${ch.price.toLocaleString('ko-KR')}G 또는 ${ch.gemPrice || 300} 보석)`);
      return;
    }
    SFX.buy();
    save.gold -= ch.price;
    save.unlockedChars.push(ch.id);
    save.selectedChar = ch.id;
    previewCharIdx = idx;
    persistSave(true);
    refreshAllMenus();
    showToast(`[${ch.name}] 골드 해금 및 장착 완료!`);
  }

  function openSkinExchangeModal() {
    SFX.click();
    renderSkinExchangeModal();
    openOverlayChewy(el.skinExchangeOverlay);
  }

  function closeSkinExchangeModal() {
    SFX.click();
    closeOverlayChewy(el.skinExchangeOverlay);
  }

  function renderSkinExchangeModal() {
    if (!el.skinExchangeBody) return;
    const curMileage = save.mileage || 0;
    if (el.exchangeMileageVal) el.exchangeMileageVal.textContent = curMileage.toLocaleString('ko-KR');

    el.skinExchangeBody.innerHTML = '';

    const rarRank = { mythic: 4, legendary: 3, epic: 2, rare: 1 };
    const sortedSkins = DATA.SKINS.filter((s) => !s.seasonExclusive).sort((a, b) => (rarRank[b.rarity] || 0) - (rarRank[a.rarity] || 0));
    const mythicSkins = sortedSkins.filter((s) => s.rarity === 'mythic');
    const otherSkins = sortedSkins.filter((s) => s.rarity !== 'mythic');

    // Featured Mythic Skin Banner (300M Exchange)
    const mythicMilPrice = (DATA.SKIN_RARITIES && DATA.SKIN_RARITIES.mythic && DATA.SKIN_RARITIES.mythic.mileagePrice) || 300;
    const dupMilAmt = (DATA.SKIN_GACHA && typeof DATA.SKIN_GACHA.dupMileageBonus === 'number') ? DATA.SKIN_GACHA.dupMileageBonus : 1;
    if (mythicSkins.length > 0) {
      const featSec = document.createElement('div');
      featSec.className = 'bs-shop-section';
      featSec.innerHTML = `
        <div class="bs-shop-sec-head mythic">
          <span class="bs-shop-sec-title">신화 스페셜 스킨</span>
          <span class="bs-shop-sec-sub">스킨 뽑기 획득 또는 ${mythicMilPrice}M 확정 교환</span>
        </div>
      `;
      mythicSkins.forEach((sk) => {
        const owned = save.unlockedSkins.includes(sk.id);
        const ownerChar = getCharDef(sk.charId);
        const milPrice = getSkinMileagePrice(sk);
        const isEq = save.equippedSkins[sk.charId] === sk.id;
        const hero = document.createElement('div');
        hero.className = 'bs-mythic-hero-banner';
        hero.innerHTML = `
          <div class="bs-mythic-rays"></div>
          <div class="bs-mythic-art-wrap">
            <img src="${getSkinAvatar(ownerChar, sk)}" alt="${sk.name}" class="bs-mythic-art" />
          </div>
          <div class="bs-mythic-info">
            <div class="bs-mythic-badges">
              <span class="skin-rar-pill rar-mythic">신화 MYTHIC</span>
              <span class="bs-mythic-exclusive">뽑기 · 마일리지 교환</span>
            </div>
            <div class="bs-mythic-name">${sk.name}</div>
            <div class="bs-mythic-desc">${ownerChar.name} · ${sk.desc || '전용 애니메이션 & 이펙트'}</div>
          </div>
        `;
        const btn = document.createElement('button');
        btn.type = 'button';
        if (owned) {
          btn.className = isEq ? 'bs-buy-btn done' : 'bs-buy-btn equip';
          btn.textContent = isEq ? '장착 중' : '장착';
          btn.disabled = isEq;
          btn.onclick = () => {
            SFX.click();
            save.equippedSkins[sk.charId] = sk.id;
            persistSave();
            refreshAllMenus();
            showToast(`[${sk.name}] 스킨 장착 완료!`);
          };
        } else {
          btn.className = 'bs-buy-btn mileage big';
          btn.textContent = `${milPrice}M 교환`;
          btn.onclick = () => {
            if ((save.mileage || 0) < milPrice) {
              closeSkinExchangeModal();
              showToast(`마일리지가 부족합니다! (보유 ${save.mileage || 0}M / 필요 ${milPrice}M) 중복 스킨 획득 시 +${dupMilAmt}M 적립!`);
              return;
            }
            SFX.chestJackpot();
            save.mileage -= milPrice;
            save.unlockedSkins.push(sk.id);
            save.equippedSkins[sk.charId] = sk.id;
            persistSave(true);
            refreshAllMenus();
            showToast(`[${sk.name}] 마일리지 교환 및 즉시 장착 완료!`);
          };
        }
        hero.appendChild(btn);
        featSec.appendChild(hero);
      });
      el.skinExchangeBody.appendChild(featSec);
    }

    // Standard Skin Exchange Grid (Rare 5M · Epic 20M · Legendary 70M)
    const gridSec = document.createElement('div');
    gridSec.className = 'bs-shop-section';
    gridSec.innerHTML = `
      <div class="bs-shop-sec-head skins">
        <span class="bs-shop-sec-title">마일리지 교환 목록</span>
        <span class="bs-shop-sec-sub">중복 스킨 획득 시 +${dupMilAmt}M 적립</span>
      </div>
    `;
    const grid = document.createElement('div');
    grid.className = 'bs-shop-grid skins bs-exchange-grid';

    otherSkins.forEach((sk) => {
      const owned = save.unlockedSkins.includes(sk.id);
      const ownerChar = getCharDef(sk.charId);
      const rar = DATA.SKIN_RARITIES[sk.rarity] || DATA.SKIN_RARITIES.rare;
      const milPrice = getSkinMileagePrice(sk);
      const isEq = save.equippedSkins[sk.charId] === sk.id;
      const skAv = getSkinAvatar(ownerChar, sk);
      const skFlt = getSkinFilter(sk);

      const card = document.createElement('div');
      card.className = `bs-offer-card skin-card rar-${sk.rarity}${isEq ? ' selected' : ''}`;
      card.innerHTML = `
        <div class="bs-offer-ribbon skin-rar-rib rar-${sk.rarity}">${rar.name}</div>
        <div class="bs-offer-stage">
          <div class="bs-offer-rays"></div>
          <img src="${skAv}" alt="${sk.name}" class="bs-offer-img skin" style="${skFlt ? `filter:${skFlt};` : ''}" />
        </div>
        <div class="bs-offer-name">${sk.name}</div>
        <div class="bs-offer-sub">${ownerChar.name}</div>
      `;

      const foot = document.createElement('div');
      foot.className = 'bs-offer-foot';
      const btn = document.createElement('button');
      btn.type = 'button';
      if (owned) {
        btn.className = isEq ? 'bs-buy-btn done' : 'bs-buy-btn equip';
        btn.textContent = isEq ? '장착 중' : '장착';
        btn.disabled = isEq;
        btn.onclick = () => {
          SFX.click();
          save.equippedSkins[sk.charId] = sk.id;
          persistSave();
          refreshAllMenus();
          showToast(`[${sk.name}] 스킨 장착 완료!`);
        };
      } else {
        btn.className = 'bs-buy-btn mileage';
        btn.textContent = `${milPrice}M`;
        btn.onclick = () => {
          if ((save.mileage || 0) < milPrice) {
            closeSkinExchangeModal();
            showToast(`마일리지가 부족합니다! (보유 ${save.mileage || 0}M / 필요 ${milPrice}M) 스킨 뽑기를 이용해 보세요!`);
            return;
          }
          SFX.chestJackpot();
          save.mileage -= milPrice;
          save.unlockedSkins.push(sk.id);
          save.equippedSkins[sk.charId] = sk.id;
          persistSave(true);
          refreshAllMenus();
          showToast(`[${sk.name}] 마일리지 교환 및 장착 완료!`);
        };
      }
      foot.appendChild(btn);
      card.appendChild(foot);
      grid.appendChild(card);
    });

    gridSec.appendChild(grid);
    el.skinExchangeBody.appendChild(gridSec);
  }

  function renderShopList() {
    if (!['gacha', 'chests', 'gold', 'gems', 'items'].includes(currentShopSubtab)) {
      currentShopSubtab = 'gacha';
    }
    document.querySelectorAll('.subtab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.shoptab === currentShopSubtab);
    });

    el.shopItemsList.innerHTML = '';

    if (currentShopSubtab === 'gacha') {
      // BRAWL STARS STYLE FOUR-SEASONS SKIN GACHA SCREEN (1-PULL / 10-PULL + POPUP SKIN EXCHANGE!)
      const cost1 = computeGachaCost(1);
      const cost10 = computeGachaCost(10);
      const fmtCostHtml = (c) => {
        if (c.useTickets > 0 && c.needGems > 0) {
          return `<span class="gc-cost-line">${ticketIconHtml('btn')} ${c.useTickets} + ${uiIcon('gem', 'btn')} ${c.needGems.toLocaleString('ko-KR')}</span>`;
        }
        if (c.useTickets > 0) {
          return `<span class="gc-cost-line">${ticketIconHtml('btn')} ${c.useTickets}</span>`;
        }
        return `<span class="gc-cost-line">${uiIcon('gem', 'btn')} ${c.needGems.toLocaleString('ko-KR')}</span>`;
      };

      const stage = document.createElement('div');
      stage.className = 'gacha-screen weather-gacha bs-gacha-screen';
      stage.innerHTML = `
        <aside class="gacha-sidebar">
          <div class="gacha-side-title">기상 소환</div>
          <button type="button" class="gacha-banner-thumb active" data-gaction="stay">
            <span class="gacha-pickup-tag">기상특보</span>
            <img src="assets/chars/port_hades.png?v=${getCharSpriteVer('hades')}" alt="사계절 기상 소환" class="gacha-thumb-art" />
            <div class="gacha-thumb-txt">
              <strong>사계절 스킨 뽑기</strong>
              <span>봄·여름·가을·겨울</span>
            </div>
          </button>
          <button type="button" class="gacha-banner-thumb exchange" data-gaction="exchange">
            <img src="assets/chars/port_catgirl.png?v=${getCharSpriteVer('catgirl')}" alt="마일리지 스킨 교환" class="gacha-thumb-art" />
            <div class="gacha-thumb-txt">
              <strong>스킨 교환소</strong>
              <span>보유 ${(save.mileage || 0).toLocaleString('ko-KR')}M</span>
            </div>
          </button>
          <button type="button" class="gacha-banner-thumb vault" data-gaction="vault">
            <img src="assets/ui/gacha_ticket.png?v=${ASSET_VER}" alt="뽑기권 교환" class="gacha-thumb-art ticket-art" />
            <div class="gacha-thumb-txt">
              <strong>뽑기권 교환</strong>
              <span>보관함 상자 사용</span>
            </div>
          </button>
        </aside>

        <div class="gacha-main-stage">
          <div class="gacha-weather-clouds" aria-hidden="true"></div>
          <div class="gacha-weather-sunbeam" aria-hidden="true"></div>
          <div class="gacha-violet-fire-layer" aria-hidden="true">
            <div class="gc-vfire-floor"></div>
            <svg class="gc-vfire-wave back" viewBox="0 0 1200 180" preserveAspectRatio="none">
              <defs>
                <linearGradient id="gcVioletFlameBack" x1="0" y1="1" x2="0" y2="0">
                  <stop offset="0%" stop-color="#360570" stop-opacity="0.96"/>
                  <stop offset="46%" stop-color="#8b22f0" stop-opacity="0.72"/>
                  <stop offset="78%" stop-color="#d45cff" stop-opacity="0.34"/>
                  <stop offset="100%" stop-color="#ff9cf5" stop-opacity="0"/>
                </linearGradient>
              </defs>
              <path fill="url(#gcVioletFlameBack)" d="M0,180 L0,124 Q34,74 68,116 Q104,36 146,104 Q188,52 224,114 Q266,26 312,98 Q356,56 398,112 Q444,22 492,94 Q538,48 584,108 Q634,18 686,96 Q734,44 778,108 Q828,24 876,94 Q926,50 968,110 Q1018,28 1068,100 Q1114,58 1154,112 Q1180,82 1200,118 L1200,180 Z"/>
            </svg>
            <svg class="gc-vfire-wave front" viewBox="0 0 1200 150" preserveAspectRatio="none">
              <defs>
                <linearGradient id="gcVioletFlameFront" x1="0" y1="1" x2="0" y2="0">
                  <stop offset="0%" stop-color="#5d10c9" stop-opacity="0.95"/>
                  <stop offset="42%" stop-color="#c33dff" stop-opacity="0.78"/>
                  <stop offset="76%" stop-color="#ff78ee" stop-opacity="0.44"/>
                  <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
                </linearGradient>
              </defs>
              <path fill="url(#gcVioletFlameFront)" d="M0,150 L0,108 Q42,60 84,102 Q130,30 176,94 Q216,58 260,104 Q308,24 358,92 Q408,52 454,102 Q502,22 552,90 Q602,54 648,100 Q700,18 750,88 Q798,48 846,98 Q896,24 946,92 Q996,52 1042,100 Q1094,30 1142,96 Q1174,70 1200,104 L1200,150 Z"/>
            </svg>
            <span class="gc-vfire-wisp w1"></span>
            <span class="gc-vfire-wisp w2"></span>
            <span class="gc-vfire-wisp w3"></span>
            <span class="gc-vfire-wisp w4"></span>
            <span class="gc-vfire-wisp w5"></span>
            <span class="gc-vfire-wisp w6"></span>
            <span class="gc-vfire-spark s1"></span>
            <span class="gc-vfire-spark s2"></span>
            <span class="gc-vfire-spark s3"></span>
            <span class="gc-vfire-spark s4"></span>
            <span class="gc-vfire-spark s5"></span>
            <span class="gc-vfire-spark s6"></span>
            <span class="gc-vfire-spark s7"></span>
            <span class="gc-vfire-spark s8"></span>
            <span class="gc-vfire-spark s9"></span>
            <span class="gc-vfire-spark s10"></span>
            <span class="gc-vfire-spark s11"></span>
            <span class="gc-vfire-spark s12"></span>
            <span class="gc-vfire-spark s13"></span>
            <span class="gc-vfire-spark s14"></span>
            <span class="gc-vfire-spark s15"></span>
            <span class="gc-vfire-spark s16"></span>
          </div>
          <div class="gacha-violet-fire-front" aria-hidden="true">
            <span class="gc-vfire-spark fg f1"></span>
            <span class="gc-vfire-spark fg f2"></span>
            <span class="gc-vfire-spark fg f3"></span>
            <span class="gc-vfire-spark fg f4"></span>
            <span class="gc-vfire-spark fg f5"></span>
            <span class="gc-vfire-spark fg f6"></span>
          </div>

          <div class="gacha-top-row">
            <button type="button" class="gacha-pill-btn" data-gaction="history">소환 내역</button>
            <div class="gacha-cur-bar">
              <button type="button" class="gacha-cur-chip mileage" data-gaction="exchange" title="스킨 교환소 열기">
                <span class="gc-m-tag">M</span><strong>${(save.mileage || 0).toLocaleString('ko-KR')}</strong><em class="gc-plus">+</em>
              </button>
              <button type="button" class="gacha-cur-chip ticket" data-gaction="vault" title="상자 보관함에서 뽑기권 교환">
                ${ticketIconHtml('lg')}<strong>${(save.gachaTickets || 0).toLocaleString('ko-KR')}</strong><em class="gc-plus">+</em>
              </button>
              <button type="button" class="gacha-cur-chip gem" data-gaction="gems" title="보석 상점">
                ${uiIcon('gem', 'sm')}<strong>${(save.gems || 0).toLocaleString('ko-KR')}</strong><em class="gc-plus">+</em>
              </button>
            </div>
          </div>

          <div class="gacha-hero-zone">
            <div class="gacha-title-col">
              <div class="gacha-season-kicker">봄 · 여름 · 가을 · 겨울</div>
              <div class="gacha-main-title">사계절 기상 스킨 소환</div>
              <div class="gacha-sub-strip">
                <span>중복 스킨 획득 시 <strong>+1M 적립</strong> · 전 등급 스킨 출현</span>
              </div>
              <div class="gacha-rate-chips">
                <span class="gr-chip mythic">신화 ${(DATA.SKIN_GACHA && DATA.SKIN_GACHA.rates ? DATA.SKIN_GACHA.rates.mythic : 0.3)}%</span>
                <span class="gr-chip leg">전설 ${(DATA.SKIN_GACHA && DATA.SKIN_GACHA.rates ? DATA.SKIN_GACHA.rates.legendary : 5)}%</span>
                <span class="gr-chip epic">영웅 ${(DATA.SKIN_GACHA && DATA.SKIN_GACHA.rates ? DATA.SKIN_GACHA.rates.epic : 20)}%</span>
                <span class="gr-chip rare">희귀 ${(DATA.SKIN_GACHA && DATA.SKIN_GACHA.rates ? DATA.SKIN_GACHA.rates.rare : 74.7)}%</span>
              </div>
            </div>

            <div class="gacha-showcase-collage" aria-hidden="true">
              <img src="assets/chars/hades_aura_0.png?v=${ASSET_VER}" alt="" class="gc-art-aura" />
              <img src="assets/chars/port_thunder.png?v=${ASSET_VER}" alt="" class="gc-art-side left-far" />
              <img src="assets/chars/port_catgirl.png?v=${getCharSpriteVer('catgirl')}" alt="" class="gc-art-side left" />
              <img src="assets/chars/port_hades.png?v=${getCharSpriteVer('hades')}" alt="" class="gc-art-center" />
              <img src="assets/chars/port_cyber_cyan.png?v=${getCharSpriteVer('cyber_cyan')}" alt="" class="gc-art-side right" />
              <img src="assets/chars/port_cyber_violet.png?v=${getCharSpriteVer('cyber_violet')}" alt="" class="gc-art-side right-far" />
            </div>
          </div>

          <div class="gacha-bottom-row">
            <button type="button" class="gacha-pill-btn prob" data-gaction="prob">상세 확률</button>
            <div class="gacha-pull-group">
              <div class="gacha-pull-note">${ticketIconHtml('xs')} 뽑기권 우선 사용 · 부족 시 ${uiIcon('gem', 'xs')} 200 보석 / 1회</div>
              <div class="gacha-pull-btns">
                <button type="button" class="gacha-green-btn pull-1" data-gaction="pull1">
                  ${fmtCostHtml(cost1)}
                  <span class="gc-pull-lbl">1회 소환</span>
                </button>
                <button type="button" class="gacha-green-btn pull-10" data-gaction="pull10">
                  ${fmtCostHtml(cost10)}
                  <span class="gc-pull-lbl">10회 연속 소환</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      `;

      stage.querySelectorAll('[data-gaction]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.gaction;
          if (act === 'pull1') performSkinGacha(1);
          else if (act === 'pull10') performSkinGacha(10);
          else if (act === 'history') openGachaHistoryModal();
          else if (act === 'prob') openProbModal();
          else if (act === 'exchange') openSkinExchangeModal();
          else if (act === 'vault') openVaultModal();
          else if (act === 'gems') {
            SFX.click();
            currentShopSubtab = 'gems';
            renderShopList();
            if (el.appScrollShell) el.appScrollShell.scrollTop = 0;
            if (el.shopItemsList) el.shopItemsList.scrollTop = 0;
            if (el.tabContainer) el.tabContainer.scrollTop = 0;
            setDynamicDockCollapsed(false);
          }
        });
      });

      el.shopItemsList.appendChild(stage);
    } else if (currentShopSubtab === 'chests') {
      const sec = document.createElement('div');
      sec.className = 'bs-shop-section';
      sec.innerHTML = `
        <div class="bs-shop-sec-head chests">
          <span class="bs-shop-sec-title">상자 상점</span>
          <span class="bs-shop-sec-sub">${uiText('나무·실버 상자는 골드, 골드(40보석)·다이아(100보석)는 보석 구매 · 보관함에서 뽑기권 교환 가능', 'xs')}</span>
        </div>
      `;
      const grid = document.createElement('div');
      grid.className = 'bs-shop-grid four';

      DATA.CHEST_ORDER.forEach((tierId) => {
        const chest = DATA.CHESTS[tierId];
        const ribbonInfo = tierId === 'gold'
          ? `${uiIcon('crown', 'xs')} ${chest.goldRange[0]}~${chest.goldRange[1]}G`
          : (tierId === 'diamond'
            ? `${uiIcon('gem', 'xs')} 전설 스킨 ${chest.rates.legendary}%`
            : `${uiIcon('coin', 'xs')} ${chest.goldRange[0]}~${chest.goldRange[1]}G`);
        const r = chest.rates || {};
        const ppTxt = chest.ppRange ? ` · ${uiIcon('pp', 'xs')} ${chest.ppRange[0]}~${chest.ppRange[1]}` : '';
        const rateSummary = tierId === 'wood'
          ? `희귀 ${r.rare}% · 영웅 ${r.epic}%${ppTxt}`
          : (tierId === 'silver'
            ? `희귀 ${r.rare}% · 영웅 ${r.epic}%${ppTxt}`
            : (tierId === 'gold'
              ? `영웅 ${r.epic}% · 전설 ${r.legendary}%${ppTxt}`
              : `영웅 ${r.epic}% · 전설 ${r.legendary}%${ppTxt}`));

        const card = document.createElement('div');
        card.className = `bs-offer-card tier-${tierId}`;
        card.innerHTML = `
          <div class="bs-offer-ribbon">${ribbonInfo}</div>
          <div class="bs-offer-stage">
            <div class="bs-offer-rays"></div>
            <img src="${chest.icon}?v=${ASSET_VER}" alt="${chest.name}" class="bs-offer-img chest" />
          </div>
          <div class="bs-offer-name">${chest.name}</div>
          <div class="bs-offer-sub">${rateSummary}</div>
        `;

        const foot = document.createElement('div');
        foot.className = 'bs-offer-foot';

        if (chest.shopGold) {
          const gBtn = document.createElement('button');
          gBtn.type = 'button';
          gBtn.className = 'bs-buy-btn gold';
          gBtn.innerHTML = `${uiIcon('coin', 'btn')} ${chest.shopGold.toLocaleString('ko-KR')}`;
          gBtn.disabled = save.gold < chest.shopGold;
          gBtn.onclick = () => {
            if (save.gold < chest.shopGold) return;
            save.gold -= chest.shopGold;
            persistSave();
            refreshAllMenus();
            openChestModal(tierId);
          };
          foot.appendChild(gBtn);
        }

        if (chest.shopGems) {
          const dBtn = document.createElement('button');
          dBtn.type = 'button';
          dBtn.className = 'bs-buy-btn gem';
          dBtn.innerHTML = `${uiIcon('gem', 'btn')} ${chest.shopGems}`;
          dBtn.disabled = (save.gems || 0) < chest.shopGems;
          dBtn.onclick = () => {
            if ((save.gems || 0) < chest.shopGems) return;
            save.gems -= chest.shopGems;
            persistSave();
            refreshAllMenus();
            openChestModal(tierId);
          };
          foot.appendChild(dBtn);
        }

        card.appendChild(foot);
        grid.appendChild(card);
      });

      sec.appendChild(grid);
      el.shopItemsList.appendChild(sec);
    } else if (currentShopSubtab === 'gold') {
      // BRAWL STARS GOLD PACKS (BOUGHT WITH GEMS!)
      const sec = document.createElement('div');
      sec.className = 'bs-shop-section';
      sec.innerHTML = `
        <div class="bs-shop-sec-head gold">
          <span class="bs-shop-sec-title">${uiIcon('coin', 'sm')} 골드 상점</span>
          <span class="bs-shop-sec-sub">${uiIcon('gem', 'xs')} 보석으로 골드를 즉시 교환하세요!</span>
        </div>
      `;
      const grid = document.createElement('div');
      grid.className = 'bs-shop-grid four';

      (DATA.GOLD_PACKS || []).forEach((pk) => {
        const card = document.createElement('div');
        card.className = `bs-offer-card gold-pack tier-${pk.tier}`;
        card.innerHTML = `
          ${pk.bonusTag ? `<div class="bs-offer-ribbon bonus">${pk.bonusTag}</div>` : '<div class="bs-offer-ribbon">골드 교환</div>'}
          <div class="bs-offer-stage gold-stage">
            <div class="bs-offer-rays"></div>
            <img src="assets/design/item_coin.png?v=${ASSET_VER}" alt="${pk.name}" class="bs-offer-img coin ${pk.tier}" />
          </div>
          <div class="bs-offer-bigval gold">+${pk.gold.toLocaleString('ko-KR')} G</div>
          <div class="bs-offer-sub">${pk.name}</div>
        `;
        const foot = document.createElement('div');
        foot.className = 'bs-offer-foot';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bs-buy-btn gem';
        btn.innerHTML = `${uiIcon('gem', 'btn')} ${pk.gemCost.toLocaleString('ko-KR')}`;
        btn.onclick = () => {
          if ((save.gems || 0) < pk.gemCost) {
            SFX.click();
            currentShopSubtab = 'gems';
            renderShopList();
            if (el.appScrollShell) el.appScrollShell.scrollTop = 0;
            if (el.shopItemsList) el.shopItemsList.scrollTop = 0;
            if (el.tabContainer) el.tabContainer.scrollTop = 0;
            setDynamicDockCollapsed(false);
            showToast('보석이 부족합니다! 보석 상점에서 충전할 수 있어요.');
            return;
          }
          SFX.buy();
          save.gems -= pk.gemCost;
          save.gold += pk.gold;
          persistSave();
          refreshAllMenus();
          showToast(`${pk.gold.toLocaleString('ko-KR')} 골드 구매 완료!`);
        };
        foot.appendChild(btn);
        card.appendChild(foot);
        grid.appendChild(card);
      });

      sec.appendChild(grid);
      el.shopItemsList.appendChild(sec);
    } else if (currentShopSubtab === 'gems') {
      // BRAWL STARS REAL-MONEY GEM SHOP (EXACT 100보석 = ₩1,000!)
      const sec = document.createElement('div');
      sec.className = 'bs-shop-section';
      sec.innerHTML = `
        <div class="bs-shop-sec-head gems">
          <span class="bs-shop-sec-title">${uiIcon('gem', 'sm')} 보석 상점</span>
          <span class="bs-shop-sec-sub">${uiText('100보석 = ₩1,000 정가 · 스킨 뽑기(200보석) · 골드 · 골드/다이아 상자 구매에 사용!', 'xs')}</span>
        </div>
      `;
      const grid = document.createElement('div');
      grid.className = 'bs-shop-grid four';

      (DATA.GEM_PACKS || []).forEach((pk) => {
        const card = document.createElement('div');
        card.className = `bs-offer-card gem-pack tier-${pk.tier}`;
        const gemCount = pk.pile || (pk.tier === 'max' ? 5 : (pk.tier === 'xl' ? 4 : (pk.tier === 'lg' ? 3 : (pk.tier === 'md' ? 2 : 1))));
        let gemPileHtml = '';
        for (let gi = 0; gi < gemCount; gi++) gemPileHtml += uiIcon('gem', 'xl');
        card.innerHTML = `
          <div class="bs-offer-ribbon gem-rib" style="background:${pk.accent};color:#08162c">${pk.badge}</div>
          <div class="bs-offer-stage gem-stage">
            <div class="bs-offer-rays"></div>
            <div class="bs-gem-pile ${pk.tier}" aria-hidden="true">${gemPileHtml}</div>
          </div>
          <div class="bs-offer-bigval gem">${pk.gems.toLocaleString('ko-KR')} ${uiIcon('gem', 'md')}</div>
          <div class="bs-offer-sub">${pk.name}</div>
        `;
        const foot = document.createElement('div');
        foot.className = 'bs-offer-foot';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bs-buy-btn cash';
        btn.textContent = `₩${pk.krwPrice.toLocaleString('ko-KR')}`;
        btn.onclick = () => openIapModal(pk);
        foot.appendChild(btn);
        card.appendChild(foot);
        grid.appendChild(card);
      });

      sec.appendChild(grid);
      el.shopItemsList.appendChild(sec);
    } else if (currentShopSubtab === 'items') {
      // BRAWL STARS SPECIAL ITEM SHOP (NICKNAME CHANGE TICKET · 1,000 GEMS · 1ST CHANGE FREE!)
      const ownedTickets = Math.max(0, Math.floor(save.nickChangeTickets || 0));
      const freeAvail = Math.max(0, Math.floor(save.nickChangesUsed || 0)) === 0;
      const sec = document.createElement('div');
      sec.className = 'bs-shop-section';
      sec.innerHTML = `
        <div class="bs-shop-sec-head items">
          <span class="bs-shop-sec-title"><img src="assets/ui/nick_change_ticket.png?v=${ASSET_VER}" alt="" class="ui-ico ui-ico-sm" /> 특수 아이템 상점</span>
          <span class="bs-shop-sec-sub">${freeAvail ? '최초 1회 닉네임 변경 무료 · 추가 변경 시 변경권 1개 사용!' : `보유 닉네임 변경권 ${ownedTickets}개 · 프로필 꾸미기에서 바로 사용 가능!`}</span>
        </div>
      `;
      const grid = document.createElement('div');
      grid.className = 'bs-shop-grid items-showcase';

      const card = document.createElement('div');
      card.className = 'bs-offer-card special-item-card nick-ticket-card';
      card.innerHTML = `
        <div class="bs-offer-ribbon bonus">${freeAvail ? '최초 1회 무료 변경 가능' : `보유 ${ownedTickets}개`}</div>
        <div class="bs-offer-stage nick-ticket-stage">
          <div class="bs-offer-rays"></div>
          <img src="assets/ui/nick_change_ticket.png?v=${ASSET_VER}" alt="닉네임 변경권" class="bs-offer-img nick-ticket-art" />
        </div>
        <div class="bs-offer-bigval gold">닉네임 변경권</div>
        <div class="bs-offer-sub">언제든지 원하는 닉네임으로 즉시 변경 (보유 ${ownedTickets}개)</div>
      `;
      const foot = document.createElement('div');
      foot.className = 'bs-offer-foot dual-foot';

      const buyBtn = document.createElement('button');
      buyBtn.type = 'button';
      buyBtn.className = 'bs-buy-btn gem';
      buyBtn.innerHTML = `${uiIcon('gem', 'btn')} ${NICK_CHANGE_TICKET_GEMS.toLocaleString('ko-KR')}`;
      buyBtn.onclick = () => {
        if ((save.gems || 0) < NICK_CHANGE_TICKET_GEMS) {
          SFX.error();
          currentShopSubtab = 'gems';
          renderShopList();
          if (el.appScrollShell) el.appScrollShell.scrollTop = 0;
          if (el.shopItemsList) el.shopItemsList.scrollTop = 0;
          if (el.tabContainer) el.tabContainer.scrollTop = 0;
          setDynamicDockCollapsed(false);
          showToast('보석이 부족합니다! 보석 상점에서 충전할 수 있어요.');
          return;
        }
        SFX.chestJackpot();
        save.gems -= NICK_CHANGE_TICKET_GEMS;
        save.nickChangeTickets = Math.max(0, Math.floor(save.nickChangeTickets || 0)) + 1;
        persistSave(true);
        refreshAllMenus();
        renderNickChangeTicketUI();
        showToast(`닉네임 변경권 1개 구매 완료! (보유 ${save.nickChangeTickets}개)`);
      };
      foot.appendChild(buyBtn);

      if (freeAvail || ownedTickets > 0) {
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'bs-buy-btn cash';
        useBtn.textContent = freeAvail ? '무료 변경하기' : '바로 사용하기';
        useBtn.onclick = () => {
          openProfileEditModal();
          if (el.profNicknameInput) {
            setTimeout(() => { try { el.profNicknameInput.focus(); } catch {} }, 80);
          }
        };
        foot.appendChild(useBtn);
      }

      card.appendChild(foot);
      grid.appendChild(card);
      sec.appendChild(grid);
      el.shopItemsList.appendChild(sec);
    }
  }

  function setDynamicDockCollapsed(collapsed) {
    const next = currentTab === 'home' ? false : Boolean(collapsed);
    dockCollapsed = next;
    if (el.bottomNav) el.bottomNav.classList.toggle('dock-collapsed', next);
  }

  // ===================== APPLE DYNAMIC ISLAND HEADER FLIP & SPRING MOTION =====================
  const dynHeaderState = {
    anims: [],
    cleanups: []
  };

  function clearDynPinnedStyles(node) {
    if (!node) return;
    node.classList.remove('dyn-hdr-exiting', 'dyn-exit-item', 'dyn-exit-child');
    node.removeAttribute('data-dyn-from');
    node.style.left = '';
    node.style.top = '';
    node.style.width = '';
    node.style.height = '';
    node.style.transformOrigin = '';
    node.style.willChange = '';
  }

  function cleanupDynamicHeaderMotion() {
    while (dynHeaderState.anims.length) {
      const a = dynHeaderState.anims.pop();
      try { a.cancel(); } catch {}
    }
    while (dynHeaderState.cleanups.length) {
      const fn = dynHeaderState.cleanups.pop();
      try { fn(); } catch {}
    }
    const hdr = document.getElementById('app-header');
    if (hdr) {
      try { if (hdr.getAnimations) hdr.getAnimations().forEach((a) => a.cancel()); } catch {}
      clearDynPinnedStyles(hdr);
      getDynamicHeaderSlots(hdr).forEach(({ node }) => {
        try { if (node.getAnimations) node.getAnimations().forEach((a) => a.cancel()); } catch {}
        clearDynPinnedStyles(node);
      });
    }
    if (el.tabContainer) {
      try { if (el.tabContainer.getAnimations) el.tabContainer.getAnimations().forEach((a) => a.cancel()); } catch {}
      el.tabContainer.style.willChange = '';
    }
  }

  function getDynamicHeaderSlots(hdr) {
    if (!hdr) return [];
    return [
      { key: 'prof', node: hdr.querySelector('.hdr-left-group') },
      { key: 'shopBar', node: hdr.querySelector('.bs-shop-topbar') },
      { key: 'currencies', node: hdr.querySelector('.header-currencies') },
      { key: 'actions', node: hdr.querySelector('.header-actions') }
    ].filter((s) => Boolean(s.node));
  }

  function captureDynamicHeaderSnapshot(prevTab, nextTab) {
    if (!prevTab || prevTab === nextTab) return null;
    if (typeof Element === 'undefined' || typeof Element.prototype.animate !== 'function') return null;
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
    } catch {}
    const hdr = document.getElementById('app-header');
    const shell = el.appScrollShell;
    if (!hdr || !shell) return null;

    const hdrStyle = getComputedStyle(hdr);
    const hdrRect = hdr.getBoundingClientRect();
    const hdrVisible = !hdr.classList.contains('dyn-hdr-exiting') && hdrStyle.display !== 'none' && hdrRect.width > 4 && hdrRect.height > 4;
    const tabRect = el.tabContainer ? el.tabContainer.getBoundingClientRect() : null;
    const slots = {};

    getDynamicHeaderSlots(hdr).forEach(({ key, node }) => {
      const st = getComputedStyle(node);
      const r = node.getBoundingClientRect();
      const vis = hdrVisible && !node.classList.contains('dyn-exit-item') && !node.classList.contains('dyn-exit-child') && st.display !== 'none' && r.width > 4 && r.height > 4;
      slots[key] = { node, visible: vis, rect: vis ? r : null };
    });

    // Cancel any previous in-flight transition cleanly AFTER reading live visual coordinates!
    cleanupDynamicHeaderMotion();

    return {
      prevTab,
      nextTab,
      hdr,
      shell,
      hdrVisible,
      hdrRect: hdrVisible ? hdrRect : null,
      tabRect,
      slots
    };
  }

  function trackDynAnim(anim, onDone) {
    if (!anim) {
      if (onDone) onDone();
      return;
    }
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      const idx = dynHeaderState.anims.indexOf(anim);
      if (idx >= 0) dynHeaderState.anims.splice(idx, 1);
      const cIdx = dynHeaderState.cleanups.indexOf(done);
      if (cIdx >= 0) dynHeaderState.cleanups.splice(cIdx, 1);
      if (onDone) onDone();
    };
    dynHeaderState.anims.push(anim);
    if (onDone) dynHeaderState.cleanups.push(done);
    anim.onfinish = done;
    anim.oncancel = done;
  }

  function playDynamicHeaderMotion(snap) {
    if (!snap || !snap.hdr || !snap.shell) return;
    const { hdr, shell, slots } = snap;
    const newShellRect = shell.getBoundingClientRect();
    const newHdrStyle = getComputedStyle(hdr);
    const newHdrRect = hdr.getBoundingClientRect();
    const newHdrVisible = newHdrStyle.display !== 'none' && newHdrRect.width > 4 && newHdrRect.height > 4;
    const newTabRect = el.tabContainer ? el.tabContainer.getBoundingClientRect() : null;

    const afterSlots = {};
    getDynamicHeaderSlots(hdr).forEach(({ key, node }) => {
      const st = getComputedStyle(node);
      const r = node.getBoundingClientRect();
      const vis = newHdrVisible && st.display !== 'none' && r.width > 4 && r.height > 4;
      afterSlots[key] = { node, visible: vis, rect: vis ? r : null };
    });

    const exitKeyframes = [
      { transform: 'translate3d(0, 0, 0) scale(1, 1)', opacity: 1 },
      { transform: 'translate3d(0, -34px, 0) scale(0.80, 0.68)', opacity: 0 }
    ];
    const enterKeyframes = [
      {
        transform: 'translate3d(0, -32px, 0) scale(0.82, 0.70)',
        opacity: 0,
        offset: 0,
        easing: 'cubic-bezier(0.26, 0.08, 0.20, 1)'
      },
      {
        transform: 'translate3d(0, 3px, 0) scale(1.016, 1.02)',
        opacity: 1,
        offset: 0.66,
        easing: 'cubic-bezier(0.34, 0, 0.36, 1)'
      },
      {
        transform: 'translate3d(0, 0, 0) scale(1, 1)',
        opacity: 1,
        offset: 1
      }
    ];

    if (snap.hdrVisible && newHdrVisible) {
      // CASE 1: Header stays visible (Home <-> Shop <-> Chars) — Unhurried Apple FLIP glide + Dynamic Island pop/tuck!
      let enterIdx = 0;
      let exitIdx = 0;
      Object.keys(slots).forEach((key) => {
        const before = slots[key];
        const after = afterSlots[key];
        if (!before || !after) return;
        const node = before.node;

        if (before.visible && after.visible && before.rect && after.rect) {
          // Shared Element (.header-currencies): Balanced S-curve Apple Dynamic Island glide (860ms, per-keyframe easing!)
          const dx = (before.rect.left + before.rect.width * 0.5) - (after.rect.left + after.rect.width * 0.5);
          const dy = (before.rect.top + before.rect.height * 0.5) - (after.rect.top + after.rect.height * 0.5);
          const sx = Math.max(0.62, Math.min(1.55, before.rect.width / Math.max(1, after.rect.width)));
          const sy = Math.max(0.62, Math.min(1.55, before.rect.height / Math.max(1, after.rect.height)));
          if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5 || Math.abs(sx - 1) > 0.02 || Math.abs(sy - 1) > 0.02) {
            node.style.transformOrigin = 'center center';
            node.style.willChange = 'transform';
            const overX = -dx * 0.026;
            const overY = -dy * 0.026;
            const overSx = 1 + (1 - sx) * 0.035;
            const overSy = 1 + (1 - sy) * 0.035;
            const anim = node.animate([
              {
                transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`,
                offset: 0,
                easing: 'cubic-bezier(0.28, 0.08, 0.22, 1)'
              },
              {
                transform: `translate3d(${overX.toFixed(1)}px, ${overY.toFixed(1)}px, 0) scale(${overSx.toFixed(3)}, ${overSy.toFixed(3)})`,
                offset: 0.72,
                easing: 'cubic-bezier(0.32, 0, 0.36, 1)'
              },
              {
                transform: 'translate3d(0, 0, 0) scale(1, 1)',
                offset: 1
              }
            ], {
              duration: 760,
              fill: 'none'
            });
            trackDynAnim(anim, () => {
              node.style.transformOrigin = '';
              node.style.willChange = '';
            });
          }
        } else if (before.visible && !after.visible && before.rect) {
          // Exiting item (Profile, Settings, or Shop Bar): Pin in place & retract upward smoothly into top bezel!
          node.classList.add('dyn-exit-item');
          node.style.left = `${(before.rect.left - newHdrRect.left).toFixed(1)}px`;
          node.style.top = `${(before.rect.top - newHdrRect.top).toFixed(1)}px`;
          node.style.width = `${before.rect.width.toFixed(1)}px`;
          node.style.height = `${before.rect.height.toFixed(1)}px`;
          node.style.transformOrigin = 'center top';
          node.style.willChange = 'transform, opacity, filter';
          const anim = node.animate(exitKeyframes, {
            duration: 480,
            delay: exitIdx * 45,
            easing: 'cubic-bezier(0.36, 0.06, 0.26, 1)',
            fill: 'forwards'
          });
          exitIdx += 1;
          trackDynAnim(anim, () => {
            clearDynPinnedStyles(node);
            try { anim.cancel(); } catch {}
          });
        } else if (!before.visible && after.visible) {
          // Entering item (Shop Bar, or Profile/Settings returning to Home): Spring out smoothly from top bezel!
          node.style.transformOrigin = 'center top';
          node.style.willChange = 'transform, opacity';
          const anim = node.animate(enterKeyframes, {
            duration: 660,
            delay: enterIdx * 48,
            fill: 'backwards'
          });
          enterIdx += 1;
          trackDynAnim(anim, () => {
            node.style.transformOrigin = '';
            node.style.willChange = '';
          });
        }
      });
    } else if (snap.hdrVisible && !newHdrVisible && snap.hdrRect) {
      // CASE 2: Entire Header retracts into top bezel (Home/Shop/Chars -> Missions/Rank/Comp)
      const exitingSlots = Object.keys(slots)
        .map((k) => slots[k])
        .filter((s) => s && s.visible && s.rect);
      if (exitingSlots.length > 0) {
        hdr.classList.add('dyn-hdr-exiting');
        hdr.setAttribute('data-dyn-from', snap.prevTab);
        hdr.style.left = `${(snap.hdrRect.left - newShellRect.left).toFixed(1)}px`;
        hdr.style.top = `${(snap.hdrRect.top - newShellRect.top).toFixed(1)}px`;
        hdr.style.width = `${snap.hdrRect.width.toFixed(1)}px`;
        hdr.style.height = `${snap.hdrRect.height.toFixed(1)}px`;

        let remaining = exitingSlots.length;
        const childAnims = [];

        const finishHeaderExit = () => {
          remaining -= 1;
          if (remaining <= 0) {
            clearDynPinnedStyles(hdr);
            exitingSlots.forEach((s) => clearDynPinnedStyles(s.node));
            childAnims.forEach((a) => { try { a.cancel(); } catch {} });
          }
        };

        exitingSlots.forEach((s, idx) => {
          const node = s.node;
          node.classList.add('dyn-exit-child');
          node.style.left = `${(s.rect.left - snap.hdrRect.left).toFixed(1)}px`;
          node.style.top = `${(s.rect.top - snap.hdrRect.top).toFixed(1)}px`;
          node.style.width = `${s.rect.width.toFixed(1)}px`;
          node.style.height = `${s.rect.height.toFixed(1)}px`;
          node.style.transformOrigin = 'center top';
          node.style.willChange = 'transform, opacity, filter';
          const anim = node.animate(exitKeyframes, {
            duration: 500,
            delay: idx * 46,
            easing: 'cubic-bezier(0.36, 0.06, 0.26, 1)',
            fill: 'forwards'
          });
          childAnims.push(anim);
          trackDynAnim(anim, finishHeaderExit);
        });
      }
    } else if (!snap.hdrVisible && newHdrVisible) {
      // CASE 3: Entire Header springs out downward from top bezel (Missions/Rank/Comp -> Home/Shop/Chars)
      const enteringSlots = Object.keys(afterSlots)
        .map((k) => afterSlots[k])
        .filter((s) => s && s.visible);
      enteringSlots.forEach((s, idx) => {
        const node = s.node;
        node.style.transformOrigin = 'center top';
        node.style.willChange = 'transform, opacity';
        const anim = node.animate(enterKeyframes, {
          duration: 660,
          delay: idx * 48,
          fill: 'backwards'
        });
        trackDynAnim(anim, () => {
          node.style.transformOrigin = '';
          node.style.willChange = '';
        });
      });
    }

    // Dynamic Island spring emerge on Missions / Ranking fixed top toolbars too!
    const incomingSubHeader = snap.nextTab === 'missions'
      ? document.querySelector('#view-missions .bsq-toolbar')
      : (snap.nextTab === 'rank' ? document.querySelector('#view-rank .rank-fixed-top') : null);
    if (incomingSubHeader) {
      incomingSubHeader.style.transformOrigin = 'center top';
      incomingSubHeader.style.willChange = 'transform, opacity';
      const subAnim = incomingSubHeader.animate(enterKeyframes, {
        duration: 620,
        delay: 34,
        fill: 'backwards'
      });
      trackDynAnim(subAnim, () => {
        incomingSubHeader.style.transformOrigin = '';
        incomingSubHeader.style.willChange = '';
      });
    }

    // Smooth vertical sheet glide on #tab-container when header height changes (zero layout jump!)
    if (snap.tabRect && newTabRect && el.tabContainer) {
      const deltaY = Math.max(-96, Math.min(96, snap.tabRect.top - newTabRect.top));
      if (Math.abs(deltaY) > 2) {
        el.tabContainer.style.willChange = 'transform';
        const tabAnim = el.tabContainer.animate([
          { transform: `translate3d(0, ${deltaY.toFixed(1)}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' }
        ], {
          duration: 620,
          easing: 'cubic-bezier(0.24, 0.08, 0.20, 1)',
          fill: 'none'
        });
        trackDynAnim(tabAnim, () => {
          el.tabContainer.style.willChange = '';
        });
      }
    }
  }

  // ===================== APPLE FLUID LAUNCH TRANSITIONS (HOME & COMP -> RUN) =====================
  const lobbyLaunchState = {
    active: false,
    timers: []
  };

  function cancelLobbyLaunchTransition() {
    lobbyLaunchState.active = false;
    while (lobbyLaunchState.timers.length) {
      clearTimeout(lobbyLaunchState.timers.pop());
    }
    resetLobbyMorphVisuals();
    const appShell = document.getElementById('mobile-app');
    if (appShell) appShell.classList.remove('is-launching-run');
    const viewComp = document.getElementById('view-comp');
    if (viewComp) viewComp.classList.remove('is-comp-launching');
    if (el.viewRun) {
      el.viewRun.classList.remove('run-apple-enter');
      el.viewRun.classList.remove('run-seamless-enter');
    }
  }

  function launchRunWithAppleTransition(opts = {}) {
    if (lobbyLaunchState.active) return;
    let reducedMotion = false;
    try {
      reducedMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {}
    const appShell = document.getElementById('mobile-app');
    if (!appShell || currentTab !== 'home' || reducedMotion) {
      startRun({ ...opts, initialScroll: lobbyWorldScroll });
      return;
    }

    cancelLobbyLaunchTransition();
    lobbyLaunchState.active = true;

    // Preload run sprites immediately during the seamless camera morph so Frame 0 is instant!
    let targetSeasonId = 'spring';
    try {
      const ch = getCharDef(save.selectedChar);
      const skin = getEquippedSkin(ch.id);
      const twMods = opts.mode === 'today_weather' ? getActiveLiveWeatherMods() : null;
      targetSeasonId = twMods ? twMods.seasonId : 'spring';
      if (Renderer && Renderer.preloadForRun) Renderer.preloadForRun(ch, skin, targetSeasonId);
    } catch {}

    // Compute EXACT seamless 1-to-1 morph destination matching Renderer.renderRunFrame!
    const canvasEl = el.homeWorldCanvas;
    const anchorEl = el.btnHomeCharInfo;
    const heroEl = el.homeHeroImg;
    const cRect = canvasEl ? canvasEl.getBoundingClientRect() : null;
    const aRect = anchorEl ? anchorEl.getBoundingClientRect() : null;

    let finished = false;
    const finalizeLaunch = (handoffT) => {
      if (finished) return;
      finished = true;
      lobbyLaunchState.active = false;
      startRun({
        ...opts,
        fromAppleLaunch: true,
        seamlessMorph: true,
        initialScroll: lobbyWorldScroll,
        handoffT: Number.isFinite(handoffT) ? handoffT : (performance.now() / 1000)
      });
      lobbyLaunchState.timers.push(setTimeout(() => {
        resetLobbyMorphVisuals();
        appShell.classList.remove('is-launching-run');
      }, 220));
    };

    if (cRect && aRect && cRect.width >= 20 && cRect.height >= 20 && Renderer && typeof Renderer.getRunScreenMetrics === 'function') {
      const runM = Renderer.getRunScreenMetrics(cRect.width, cRect.height);
      const startHeroH = heroEl ? Math.max(64, heroEl.offsetHeight || heroEl.clientHeight || 168) : 168;
      const startCenterX = (aRect.left + aRect.right) * 0.5 - cRect.left;
      const startBottomY = aRect.bottom - cRect.top;
      const startGroundCssY = Math.max(cRect.height * 0.46, Math.min(cRect.height * 0.88, startBottomY - startHeroH * 0.070));
      lastHomeGroundRatio = startGroundCssY / cRect.height;

      lobbyMorphState.active = true;
      lobbyMorphState.kind = 'home';
      lobbyMorphState.startMs = performance.now();
      lobbyMorphState.durationMs = 680;
      lobbyMorphState.startGroundCssY = startGroundCssY;
      lobbyMorphState.targetGroundCssY = runM.groundCssY;
      lobbyMorphState.targetDx = runM.playerCssX - startCenterX;
      lobbyMorphState.targetDy = runM.groundCssY - startBottomY;
      lobbyMorphState.targetScale = Math.max(0.14, Math.min(1.2, runM.charCssH / startHeroH));
      lobbyMorphState.prevSeasonId = (targetSeasonId && targetSeasonId !== 'spring') ? 'spring' : null;
      lobbyMorphState.targetSeasonId = targetSeasonId;
      lobbyMorphState.targetEl = anchorEl;
      lobbyMorphState.onComplete = finalizeLaunch;
      if (anchorEl) anchorEl.style.willChange = 'transform';

      appShell.classList.add('is-launching-run');
      // Safety fallback in case the browser tab is backgrounded mid-morph
      lobbyLaunchState.timers.push(setTimeout(() => finalizeLaunch(), lobbyMorphState.durationMs + 240));
    } else {
      appShell.classList.add('is-launching-run');
      lobbyLaunchState.timers.push(setTimeout(() => finalizeLaunch(), 640));
    }
  }

  function launchCompMatchWithAppleTransition(onLaunch) {
    if (typeof onLaunch !== 'function') return;
    let reducedMotion = false;
    try {
      reducedMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {}
    const appShell = document.getElementById('mobile-app');
    const viewComp = document.getElementById('view-comp');
    if (reducedMotion || (currentTab !== 'comp' && currentTab !== 'home')) {
      onLaunch();
      return;
    }

    cancelLobbyLaunchTransition();
    lobbyLaunchState.active = true;

    // Unified Home Competitive Mode Launch!
    if (currentTab === 'home' && appShell) {
      let finishedHomeComp = false;
      const finalizeHomeComp = () => {
        if (finishedHomeComp) return;
        finishedHomeComp = true;
        lobbyLaunchState.active = false;
        onLaunch();
        lobbyLaunchState.timers.push(setTimeout(() => {
          resetLobbyMorphVisuals();
          appShell.classList.remove('is-launching-run');
        }, 420));
      };
      const canvasEl = el.homeWorldCanvas;
      const anchorEl = el.btnHomeCharInfo;
      const heroEl = el.homeHeroImg;
      const cRect = canvasEl ? canvasEl.getBoundingClientRect() : null;
      const aRect = anchorEl ? anchorEl.getBoundingClientRect() : null;
      if (cRect && aRect && cRect.width >= 20 && cRect.height >= 20 && Renderer && typeof Renderer.getRunScreenMetrics === 'function') {
        const runM = Renderer.getRunScreenMetrics(cRect.width, cRect.height);
        const startHeroH = heroEl ? Math.max(64, heroEl.offsetHeight || heroEl.clientHeight || 168) : 168;
        const startCenterX = (aRect.left + aRect.right) * 0.5 - cRect.left;
        const startBottomY = aRect.bottom - cRect.top;
        const startGroundCssY = Math.max(cRect.height * 0.46, Math.min(cRect.height * 0.88, startBottomY - startHeroH * 0.070));
        lastHomeGroundRatio = startGroundCssY / cRect.height;

        lobbyMorphState.active = true;
        lobbyMorphState.kind = 'home';
        lobbyMorphState.startMs = performance.now();
        lobbyMorphState.durationMs = 640;
        lobbyMorphState.startGroundCssY = startGroundCssY;
        lobbyMorphState.targetGroundCssY = runM.groundCssY;
        lobbyMorphState.targetDx = runM.playerCssX - startCenterX;
        lobbyMorphState.targetDy = runM.groundCssY - startBottomY;
        lobbyMorphState.targetScale = Math.max(0.14, Math.min(1.2, runM.charCssH / startHeroH));
        lobbyMorphState.prevSeasonId = null;
        lobbyMorphState.targetSeasonId = 'spring';
        lobbyMorphState.targetEl = anchorEl;
        lobbyMorphState.onComplete = finalizeHomeComp;
        if (anchorEl) anchorEl.style.willChange = 'transform';

        appShell.classList.add('is-launching-run');
        lobbyLaunchState.timers.push(setTimeout(finalizeHomeComp, lobbyMorphState.durationMs + 220));
      } else {
        appShell.classList.add('is-launching-run');
        lobbyLaunchState.timers.push(setTimeout(finalizeHomeComp, 600));
      }
      return;
    }

    if (!viewComp) {
      onLaunch();
      return;
    }

    let finished = false;
    const finalizeCompLaunch = () => {
      if (finished) return;
      finished = true;
      lobbyLaunchState.active = false;
      onLaunch();
      lobbyLaunchState.timers.push(setTimeout(() => {
        resetLobbyMorphVisuals();
        viewComp.classList.remove('is-comp-launching');
      }, 420));
    };

    const canvasEl = el.compWorldCanvas;
    const anchorEl = el.btnCompLobbyHero;
    const duoRow = viewComp.querySelector('.comp-stage-duo-row');
    const cRect = canvasEl ? canvasEl.getBoundingClientRect() : null;
    const aRect = anchorEl ? anchorEl.getBoundingClientRect() : null;

    if (cRect && aRect && duoRow && cRect.width >= 20 && cRect.height >= 20 && Renderer && typeof Renderer.getRunScreenMetrics === 'function') {
      const runM = Renderer.getRunScreenMetrics(cRect.width, cRect.height);
      const heroEl = el.compLobbyHeroImg;
      const startHeroH = heroEl ? Math.max(64, heroEl.offsetHeight || heroEl.clientHeight || 136) : 136;
      const startBottomY = aRect.bottom - cRect.top;
      const startGroundCssY = Math.max(cRect.height * 0.46, Math.min(cRect.height * 0.88, startBottomY - startHeroH * 0.070));
      lastCompGroundRatio = startGroundCssY / cRect.height;

      lobbyMorphState.active = true;
      lobbyMorphState.kind = 'comp';
      lobbyMorphState.startMs = performance.now();
      lobbyMorphState.durationMs = 660;
      lobbyMorphState.startGroundCssY = startGroundCssY;
      lobbyMorphState.targetGroundCssY = runM.groundCssY;
      lobbyMorphState.targetDx = 10;
      lobbyMorphState.targetDy = runM.groundCssY - startBottomY;
      lobbyMorphState.targetScale = Math.max(0.56, Math.min(0.92, (runM.charCssH * 1.18) / startHeroH));
      lobbyMorphState.prevSeasonId = null;
      lobbyMorphState.targetSeasonId = 'autumn';
      lobbyMorphState.targetEl = duoRow;
      lobbyMorphState.onComplete = finalizeCompLaunch;
      duoRow.style.willChange = 'transform';

      viewComp.classList.add('is-comp-launching');
      lobbyLaunchState.timers.push(setTimeout(finalizeCompLaunch, lobbyMorphState.durationMs + 220));
    } else {
      viewComp.classList.add('is-comp-launching');
      lobbyLaunchState.timers.push(setTimeout(finalizeCompLaunch, 620));
    }
  }

  function switchTab(tab) {
    SFX.click();
    closeHomeModeDrawer(true);
    cancelLobbyLaunchTransition();
    const prevTab = currentTab;
    const hdrSnap = captureDynamicHeaderSnapshot(prevTab, tab);
    currentTab = tab;
    if (dockAutoHideTimer) {
      clearTimeout(dockAutoHideTimer);
      dockAutoHideTimer = null;
    }
    document.querySelectorAll('.tab-view').forEach((v) => v.classList.remove('active'));
    document.getElementById(`view-${tab}`).classList.add('active');
    const appShell = document.getElementById('mobile-app');
    if (appShell) {
      appShell.classList.toggle('is-home-bg', tab === 'home');
      appShell.classList.toggle('is-home-comp-mode', tab === 'home' && selectedGameMode === 'competitive');
      appShell.classList.toggle('is-comp-lobby', tab === 'comp');
      appShell.classList.toggle('is-shop-tab', tab === 'shop');
      appShell.classList.toggle('is-chars-tab', tab === 'chars');
      appShell.classList.toggle('is-missions-tab', tab === 'missions');
      appShell.classList.toggle('is-rank-tab', tab === 'rank');
    }
    document.querySelectorAll('.nav-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    if (el.appScrollShell) {
      el.appScrollShell.scrollTop = 0;
    }
    if (el.tabContainer) {
      el.tabContainer.scrollTop = 0;
      lastTabScrollTop = 0;
    }
    if (tab === 'shop' && el.shopItemsList) {
      el.shopItemsList.scrollTop = 0;
    }
    if (tab === 'missions' && el.bsqScrollBody) {
      el.bsqScrollBody.scrollTop = 0;
    }
    if (tab === 'rank' && el.rankScrollBody) {
      el.rankScrollBody.scrollTop = 0;
    }
    setDynamicDockCollapsed(false);
    if (tab !== 'rank') stopRankPodiumFx();
    invalidateLobbyLayoutCache();
    refreshAllMenus();
    playDynamicHeaderMotion(hdrSnap);
    scheduleNicknameFit();
    if (tab === 'rank') startRankPodiumFx();
    if (tab === 'home' && Renderer && Renderer.preloadSeason) Renderer.preloadSeason('spring');
    if (tab === 'comp' && Renderer && Renderer.preloadSeason) Renderer.preloadSeason('autumn');
    if (!run || !run.active) {
      try {
        SFX.startBgm();
        SFX.setBgmMode(getLobbyBgmMode(tab));
      } catch {}
    }
  }

  // ===================== RUNNER ENGINE (WEATHER PHYSICS + GEAR + CORONA EVENT) =====================
  const GEAR_DURATION = 10.0;
  const FEVER_DURATION = 6.5;
  const MASK_PARRY_WINDOW = 3.5;
  const UMBRELLA_PARRY_WINDOW = 3.5;
  const UMBRELLA_BROKEN_CD = 5.0;
  const COVID_WALKER_PRESET = {
    id: 'covid_walker',
    name: '코로나 확진자',
    lane: 'low',
    w: 28,
    h: 44,
    tag: 'covid',
    sprite: 'sp_covid_walker',
    speedBonus: 8
  };

  function triggerCameraShake(intensity = 6, dur = 0.25) {
    if (!run) return;
    run.shakeIntensity = Math.max(run.shakeIntensity || 0, intensity);
    run.shakeTimer = Math.max(run.shakeTimer || 0, dur);
  }

  function commitRunMissionProgress() {
    if (!run || run.missionsCommitted) return;
    run.missionsCommitted = true;
    ensureTodayMissions();
    const dist = run.distanceM || 0;
    const coins = run.coinsCollected || 0;
    const jumps = run.jumpCount || 0;
    const dodges = run.dodgesTotal || 0;

    save.totalDistanceEver = (save.totalDistanceEver || 0) + dist;
    save.totalDodgesEver = (save.totalDodgesEver || 0) + dodges;
    if (!run.isTutorial) {
      const noHitDist = Math.floor(run.noHitDistM || 0);
      if (noHitDist > (save.bestNoHitDistM || 0)) save.bestNoHitDistM = noHitDist;
      save.totalJumpsEver = (save.totalJumpsEver || 0) + jumps;
      save.totalFeverEver = (save.totalFeverEver || 0) + (run.feverCount || 0);
      save.totalCovidBlocksEver = (save.totalCovidBlocksEver || 0) + (run.covidBlocks || 0);
      save.totalHailBlocksEver = (save.totalHailBlocksEver || 0) + (run.hailBlocks || 0);
      save.totalSmashedEver = (save.totalSmashedEver || 0) + (run.smashedCount || 0);
      if (coins > (save.bestSingleCoins || 0)) save.bestSingleCoins = coins;
    }

    save.dailyMissions.progress.dist = (save.dailyMissions.progress.dist || 0) + dist;
    save.dailyMissions.progress.coins = (save.dailyMissions.progress.coins || 0) + coins;
    save.dailyMissions.progress.jumps = (save.dailyMissions.progress.jumps || 0) + jumps;
    save.dailyMissions.progress.dodges = (save.dailyMissions.progress.dodges || 0) + dodges;

    save.weeklyMissions.progress.dist = (save.weeklyMissions.progress.dist || 0) + dist;
    save.weeklyMissions.progress.runs = (save.weeklyMissions.progress.runs || 0) + 1;
    save.weeklyMissions.progress.dodges = (save.weeklyMissions.progress.dodges || 0) + dodges;
    if ((run.year || 1) >= 2) {
      save.weeklyMissions.progress.year2Runs = (save.weeklyMissions.progress.year2Runs || 0) + 1;
    }

    const sp = ensureSeasonPass();
    const dmProg = sp.dailyMissions.progress;
    dmProg.runs = (dmProg.runs || 0) + 1;
    dmProg.dist = (dmProg.dist || 0) + dist;
    dmProg.coins = (dmProg.coins || 0) + coins;
    dmProg.jumps = (dmProg.jumps || 0) + jumps;
    dmProg.dodges = (dmProg.dodges || 0) + dodges;
    if (!run.isTutorial) {
      const wmProg = sp.weeklyMissions.progress;
      wmProg.runs = (wmProg.runs || 0) + 1;
      wmProg.dist = (wmProg.dist || 0) + dist;
      wmProg.coins = (wmProg.coins || 0) + coins;
      wmProg.dodges = (wmProg.dodges || 0) + dodges;
      if ((run.year || 1) >= 2) {
        wmProg.year2Runs = (wmProg.year2Runs || 0) + 1;
      }
      const gmProg = sp.goldMissions.progress;
      gmProg.dist = (gmProg.dist || 0) + dist;
      gmProg.dodges = (gmProg.dodges || 0) + dodges;
      gmProg.fevers = (gmProg.fevers || 0) + (run.feverCount || 0);
      gmProg.smashed = (gmProg.smashed || 0) + (run.smashedCount || 0);
      const runScoreInt = Math.max(0, Math.floor(run.score || 0));
      if (runScoreInt > (gmProg.bestScoreWeek || 0)) {
        gmProg.bestScoreWeek = runScoreInt;
      }
    }
    persistSave();
  }

  function activateFeverMode(ch, showBanner = true) {
    if (!run || run.feverTimer > 0) return;
    run.feverTimer = FEVER_DURATION;
    if (!run.isTutorial) run.feverCount = (run.feverCount || 0) + 1;
    run.winPoseTimer = 0.7;
    SFX.feverStart();
    let canceledWeather = false;
    const hadTwHazard = Boolean(
      run.todayWeather && run.todayWeather.hazards &&
      (run.todayWeather.hazards.rainActive || run.todayWeather.hazards.floodActive || run.todayWeather.hazards.dustActive || run.todayWeather.hazards.heatActive)
    );
    if (
      ch && ch.clearSkyCancel &&
      (run.weatherEvent !== 'clear' || run.pendingWeather || run.hailAttack || run.covidAttack || hadTwHazard)
    ) {
      run.weatherEvent = 'clear';
      run.pendingWeather = null;
      run.weatherPrepTimer = 0;
      run.weatherEventTimer = 6.5;
      run.clearSkyTimer = 6.5;
      run.hailAttack = null;
    run.umbrellaHailBlockTimer = 0;
      run.covidAttack = null;
      run.heatGauge = 0;
      run.mudBlindTimer = 0;
      run.rainExposeTimer = 0;
      run.dustExposeTimer = 0;
      run.gustExposeTimer = 0;
      canceledWeather = true;
      SFX.setWeatherAmbient('clear');
      hideWeatherCenterAlert();
    }
    if (canceledWeather) {
      Renderer.spawnFloater('쾌청 캔슬! 악천후 소거!', '#ffe866', run.playerX + 12, run.playerY - 56);
    } else if (showBanner) {
      Renderer.spawnFloater('FEVER! 무적 질주!', '#ffe85c', run.playerX + 16, run.playerY - 48);
    }
  }

  let runCountdownSeq = 0;
  let runCountdownTimers = [];
  let runCountdownActive = false;

  function cancelRunCountdown() {
    runCountdownSeq += 1;
    runCountdownActive = false;
    runCountdownTimers.forEach((id) => clearTimeout(id));
    runCountdownTimers = [];
    if (el.runCountdownOverlay) {
      el.runCountdownOverlay.className = 'rcd-overlay hidden';
    }
  }

  function startRunCountdown(opts = {}) {
    cancelRunCountdown();
    if (!run || !run.active) return;
    if (!el.runCountdownOverlay || !el.rcdNum) {
      paused = false;
      SFX.setAmbientPaused(false);
      if (opts && typeof opts.onGo === 'function') opts.onGo();
      return;
    }

    const seq = runCountdownSeq;
    const labelTxt = (opts && opts.label) || '출발 준비!';
    const delayMs = Math.max(0, Number(opts && opts.delayMs) || 0);
    const stepMs = 680;

    runCountdownActive = true;
    paused = true;
    releaseAllControlButtons();
    SFX.setAmbientPaused(true);

    const triggerTick = (stepCls, text, playSfx) => {
      if (runCountdownSeq !== seq || !run || !run.active) return;
      if (el.rcdLabel) el.rcdLabel.textContent = labelTxt;
      el.runCountdownOverlay.className = `rcd-overlay ${stepCls}`;
      el.rcdNum.textContent = text;
      el.rcdNum.classList.remove('pop');
      if (el.rcdRing) el.rcdRing.classList.remove('pop');
      void el.rcdNum.offsetWidth;
      el.rcdNum.classList.add('pop');
      if (el.rcdRing) el.rcdRing.classList.add('pop');
      if (typeof playSfx === 'function') {
        try { playSfx(); } catch {}
      }
    };

    runCountdownTimers.push(setTimeout(() => {
      triggerTick('step-3', '3', () => SFX.countdownTick(3));
    }, delayMs));

    runCountdownTimers.push(setTimeout(() => {
      triggerTick('step-2', '2', () => SFX.countdownTick(2));
    }, delayMs + stepMs));

    runCountdownTimers.push(setTimeout(() => {
      triggerTick('step-1', '1', () => SFX.countdownTick(1));
    }, delayMs + stepMs * 2));

    runCountdownTimers.push(setTimeout(() => {
      if (runCountdownSeq !== seq || !run || !run.active) return;
      runCountdownActive = false;
      paused = false;
      SFX.setAmbientPaused(false);
      if (run.compMatch && !run.compMatch.finished && (run.elapsed || 0) < 0.05) {
        const goNow = Date.now();
        const dur = run.compMatch.duration || 60;
        run.compMatch.startedAt = goNow;
        run.compMatch.endsAt = goNow + dur * 1000;
      }
      if (opts && typeof opts.onGo === 'function') opts.onGo();
      triggerTick('step-go', 'GO!', () => SFX.countdownGo());
    }, delayMs + stepMs * 3));

    runCountdownTimers.push(setTimeout(() => {
      if (runCountdownSeq !== seq) return;
      el.runCountdownOverlay.className = 'rcd-overlay hidden';
    }, delayMs + stepMs * 3 + 480));
  }

  function openPauseOverlay(playSound = false) {
    if (!run || !run.active) return false;
    if (run.gameMode === 'competitive') return false;
    if (run.openingCd) run.openingCd.phase = 5;
    cancelRunCountdown();
    paused = true;
    releaseAllControlButtons();
    SFX.setAmbientPaused(true);
    syncPauseModalForMode();
    el.pauseOverlay.classList.remove('hidden');
    if (playSound) SFX.click();
    return true;
  }

  function resumeRunWithCountdown(playSound = false) {
    if (!run || !run.active) return;
    if (playSound) SFX.click();
    el.pauseOverlay.classList.add('hidden');
    startRunCountdown({ label: '이어서 하기!', delayMs: 40 });
  }

  function startRun(opts = {}) {
    const isTutorial = Boolean(opts && opts.isTutorial);
    const gameMode = isTutorial ? 'normal' : ((opts && opts.mode) || selectedGameMode || 'normal');
    const twMods = (gameMode === 'today_weather') ? getActiveLiveWeatherMods() : null;
    const ch = getCharDef(save.selectedChar);
    const stats = getCharStats(ch);
    const skinDef = getEquippedSkin(ch.id);
    const maxHp = 5;
    const initSeasonIdx = twMods ? twMods.seasonIdx : 0;
    const initSeasonId = twMods ? twMods.seasonId : 'spring';
    const initWeatherEv = twMods ? twMods.primaryWeather : 'clear';

    let hasShield = false;
    let startFever = 0;
    if (!isTutorial && gameMode !== 'competitive') {
      if (save.boosters.shield > 0) { save.boosters.shield -= 1; hasShield = true; }
      if (save.boosters.boost > 0) { save.boosters.boost -= 1; startFever = FEVER_DURATION; }
      persistSave();
    }

    paused = false;
    if (dockAutoHideTimer) {
      clearTimeout(dockAutoHideTimer);
      dockAutoHideTimer = null;
    }
    releaseAllControlButtons();
    Renderer.clearFloaters();

    run = {
      isTutorial,
      gameMode,
      todayWeather: twMods,
      compMatch: (gameMode === 'competitive' && opts && opts.compMatch) ? opts.compMatch : null,
      compGhosts: [],
      tut: isTutorial ? {
        stepIdx: 0,
        phase: 'intro',
        timer: 0.65,
        spawned: false,
        waitAction: null,
        autoSlideTimer: 0,
        didFirstJump: false,
        didSecondJump: false,
        covidDeflected: false
      } : null,
      active: true,
      dying: false,
      deathAnimTimer: 0,
      dead: false,
      missionsCommitted: false,
      charId: ch.id,
      skinDef,
      charLevel: stats.level,
      goldMult: stats.goldMult * (twMods ? (twMods.goldMult || 1) : 1),
      scoreMult: stats.scoreMult * (twMods ? (twMods.scoreMult || 1) : 1),
      hp: maxHp,
      maxHp,
      prevHp: maxHp,
      tookDamage: false,
      noHitDistM: 0,
      feverCount: 0,
      covidBlocks: 0,
      hailBlocks: 0,
      smashedCount: 0,
      score: 0,
      distanceM: 0,
      gold: 0,
      coinsCollected: 0,
      jumpCount: 0,
      dodgesTotal: 0,
      dodgeCombo: 0,
      maxDodgeCombo: 0,
      nearMissGauge: 0,
      elapsed: 0,
      year: 1,
      seasonIdx: initSeasonIdx,
      seasonId: initSeasonId,
      prevSeasonId: null,
      seasonTransition: 1,
      bgTheme: getActiveHomeBgId(),
      seasonTime: { spring: 0, summer: 0, autumn: 0, winter: 0 },
      stageMilestonesEarned: [],
      lastHeartCount: -1,
      scroll: 0,
      bgScrollOffset: (opts && Number.isFinite(opts.initialScroll)) ? opts.initialScroll : 0,
      baseSpeed: isTutorial ? 186 : 196,
      speed: isTutorial ? 186 : 196,

      // Player physics (16:9 Cookie Run widescreen framing · clear of left thumb controls!)
      basePlayerX: 144,
      playerX: 144,
      playerY: Renderer.GROUND_Y,
      currentFloorY: Renderer.GROUND_Y,
      onPlatform: false,
      petY: Renderer.GROUND_Y,
      vy: 0,
      jumpsLeft: ch.tripleJumpStomp ? 3 : 2,
      stomping: false,
      clearSkyTimer: 0,
      jumpHeld: false,
      jumpBufferTimer: 0,
      coyoteTimer: 0.095,
      springLaunchTimer: 0,
      sliding: false,
      slideInputHeld: false,
      iceSlideInertia: 0,
      iceSlipTimer: 0,
      gliding: false,
      squashX: 1,
      squashY: 1,
      hitStopTimer: 0,
      coinStreak: 0,
      coinStreakTimer: 0,

      // Strategic Gear Toggles (Zero Cooldown · 10s Auto-Off) + Weather Exposure Timers
      umbrellaOn: false,
      umbrellaActiveTimer: 0,
      umbrellaParryTimer: 0,
      umbrellaCooldown: 0,
      umbrellaBrokenTimer: 0,
      maskOn: Boolean(ch && ch.alwaysMask && !isTutorial),
      maskActiveTimer: 0,
      maskParryTimer: 0,
      maskCooldown: 0,
      rainExposeTimer: 0,
      dustExposeTimer: 0,
      gustExposeTimer: 0,
      floodExposeTimer: 0,
      floodExposeLimit: 2.4,
      floodWarmup: 0,
      lastHeartKey: '',

      // Camera Juice & Feedback Timers
      shakeTimer: 0,
      shakeIntensity: 0,
      hitFlashTimer: 0,

      // Buffs & Timers
      invulnTimer: 0,
      shield: hasShield,
      shieldFromBooster: hasShield,
      shieldTimer: 0,
      shieldMaxTimer: 10.0,
      feverCharge: startFever > 0 ? 100 : 0,
      feverTimer: startFever,
      speedBoostTimer: 0,
      speedBoostMax: 4.0,
      lastRainEventKey: '',
      magnetTimer: 0,
      mudBlindTimer: 0,
      heatGauge: 0, // Summer sun heat (0..100)
      shadeScoreCd: 0,
      hitPoseTimer: 0,
      itemPoseTimer: 0,
      winPoseTimer: 0,

      // Live Korean Weather Cycle State Machine (Clean Direct Weather System)
      weatherEvent: initWeatherEv,
      weatherEventTimer: 5.0,
      pendingWeather: null,
      weatherPrepTimer: 0,

      // Street Features, Passing Car & Corona Virus / Hail Attack Events
      features: [],
      featureCd: 2.2,
      convStoreCd: 13.0,
      passingCar: null,
      passingCarCd: 6.2,
      covidAttack: null,
      covidAttackCd: 5.4,
      hailAttack: null,
      hailEffects: [],
      hailAttackCd: 5.4,
      umbrellaHailBlockTimer: 0,
      umbrellaHailAimAngle: 0.74,

      // Non-blocking Live Opening Countdown (2.0s running warmup -> live 3, 2, 1, GO! with ZERO obstacles!)
      openingCd: isTutorial ? null : {
        phase: 0,
        label: (gameMode === 'competitive' && opts && opts.compMatch)
          ? (opts.compMatch.compMode === '2v2' ? '2대2 경쟁전' : '1대1 경쟁전')
          : (twMods ? '오늘의 날씨' : '출발 준비!')
      },

      // Obstacles & Collectibles (ZERO obstacles during 2.0s warmup + live 3-2-1 countdown!)
      obstacleCd: 4.15,
      itemCd: 2.8,
      obstacles: [],
      items: [],
      hideCompOpponents: Boolean(save.gameSettings && save.gameSettings.hideCompOpponents),
      lastHitCause: '극한 한국 날씨에 체력이 다했습니다!',
      serverSessionId: ''
    };

    // Request server-issued anti-cheat run session token asynchronously for ranked runs
    if (!isTutorial && (gameMode === 'normal' || gameMode === 'today_weather') && ONLINE && typeof ONLINE.startRunSession === 'function' && save.auth && ONLINE.isRankedProvider(save.auth.provider)) {
      const activeRunRef = run;
      ONLINE.startRunSession(gameMode).then((res) => {
        if (res && res.ok && res.sessionId && run === activeRunRef) {
          activeRunRef.serverSessionId = res.sessionId;
        }
      }).catch(() => {});
    }

    if (Renderer && Renderer.preloadForRun) Renderer.preloadForRun(ch, skinDef, initSeasonId);
    if (run.gameMode === 'competitive' && run.compMatch && Array.isArray(run.compMatch.participants)) {
      const is2v2 = run.compMatch.compMode === '2v2';
      const myTeam = Number(run.compMatch.myTeam) === 1 ? 1 : 0;
      const others = run.compMatch.participants.filter((p) => p && !p.isMe);
      let enemySlotIdx = 0;
      const enemySlots = is2v2 ? [20, 38] : [22];
      run.compGhosts = others.map((p, idx) => {
        const pTeam = Number(p.team) === 1 ? 1 : 0;
        const isAlly = is2v2 && pTeam === myTeam;
        const slotOffsetX = isAlly ? -18 : (enemySlots[enemySlotIdx++] || (22 + idx * 14));
        const gChar = getCharDef(p.charId);
        const gSkin = p.skinId && DATA.getSkinById ? DATA.getSkinById(p.skinId) : null;
        if (Renderer && Renderer.preloadGhostChar && gChar) {
          Renderer.preloadGhostChar(gChar, gSkin);
        }
        return {
          uid: p.uid,
          nickname: p.nickname || '러너',
          charId: gChar ? gChar.id : save.selectedChar,
          skinId: gSkin ? gSkin.id : null,
          team: pTeam,
          isAlly,
          alpha: 0.26,
          outlineColor: is2v2 ? (isAlly ? '#24f56a' : '#ff2c46') : '',
          label: is2v2
            ? `${isAlly ? '팀원' : '상대'} · ${p.nickname || '러너'}`
            : `상대 · ${p.nickname || '러너'}`,
          slotOffsetX,
          phaseOffset: (idx + 1) * 0.43,
          x: run.basePlayerX + slotOffsetX,
          y: Renderer.GROUND_Y,
          floorY: Renderer.GROUND_Y,
          vy: 0,
          sliding: false,
          slideTimer: 0,
          doubleJumpDelay: 0,
          umbrellaOn: false,
          maskOn: false,
          hitPoseTimer: 0,
          dead: false,
          remoteDead: false,
          remoteTargetY: Renderer.GROUND_Y,
          fever: false
        };
      });
    }
    el.runPortraitImg.src = getSkinAvatar(ch, skinDef);
    el.runPortraitImg.style.filter = getSkinFilter(skinDef);
    el.runCanvasWrap.classList.toggle('fever-active', startFever > 0);
    el.mudOverlay.classList.add('hidden');
    hideWeatherCenterAlert();
    if (!(opts && opts.fromCompIntro)) {
      cancelCompTransitions();
    } else {
      cancelCompFinishTransition();
    }
    el.gameoverOverlay.classList.add('hidden');
    if (el.compResultOverlay) el.compResultOverlay.classList.add('hidden');
    if (el.compWaitOverlay) el.compWaitOverlay.classList.add('hidden');
    if (el.compDuoReqBanner) el.compDuoReqBanner.classList.add('hidden');
    if (el.compSpectateHud) el.compSpectateHud.classList.add('hidden');
    if (el.mobileControls) el.mobileControls.classList.remove('hidden');
    if (el.btnToggleMask) el.btnToggleMask.classList.toggle('hidden', Boolean(ch && ch.alwaysMask && !isTutorial));
    if (el.compRunHud) el.compRunHud.classList.toggle('hidden', !run.compMatch);
    if (el.btnPauseRun) el.btnPauseRun.classList.toggle('hidden', run.gameMode === 'competitive');
    cancelRunCountdown();
    updateCompPendingPill();
    if (el.tutCompleteOverlay) el.tutCompleteOverlay.classList.add('hidden');
    el.pauseOverlay.classList.add('hidden');
    if (opts && opts.seamlessMorph) {
      el.viewRun.classList.remove('run-apple-enter', 'run-seamless-enter');
      el.viewRun.classList.remove('hidden');
      void el.viewRun.offsetWidth;
      el.viewRun.classList.add('run-seamless-enter');
      lobbyLaunchState.timers.push(setTimeout(() => {
        if (el.viewRun) el.viewRun.classList.remove('run-seamless-enter');
      }, 680));
    } else if (opts && opts.fromAppleLaunch) {
      el.viewRun.classList.remove('run-apple-enter', 'run-seamless-enter');
      el.viewRun.classList.remove('hidden');
      void el.viewRun.offsetWidth;
      el.viewRun.classList.add('run-apple-enter');
      lobbyLaunchState.timers.push(setTimeout(() => {
        if (el.viewRun) el.viewRun.classList.remove('run-apple-enter');
      }, 640));
    } else {
      el.viewRun.classList.remove('run-apple-enter', 'run-seamless-enter');
      el.viewRun.classList.remove('hidden');
    }
    applyControlLayout();
    if (Renderer && Renderer.syncViewport) Renderer.syncViewport(el.runCanvas);
    else if (Renderer && Renderer.invalidateCanvasSize) Renderer.invalidateCanvasSize();

    // Seed welcoming opening coins along the obstacle-free warmup & live 3-2-1 runway (ZERO opening obstacles!)
    if (!isTutorial) {
      const coinStartX = run.playerX + 165;
      for (let ci = 0; ci < 5; ci++) {
        run.items.push({ kind: 'coin', x: coinStartX + ci * 32, y: Renderer.GROUND_Y - 22 });
      }
      const arcStartX = coinStartX + 260;
      const arcHeights = [26, 52, 68, 52, 26];
      for (let ci = 0; ci < arcHeights.length; ci++) {
        run.items.push({ kind: 'coin', x: arcStartX + ci * 30, y: Renderer.GROUND_Y - arcHeights[ci] });
      }
      if (initWeatherEv === 'flood') {
        seedOpeningFloodPlatforms();
        run.featureCd = 0.55;
      }
    }
    resetHudCache();
    updateTutorialHudUI();

    // Paint Frame 0 synchronously BEFORE browser composite so seamless handoff has zero 1-frame flash!
    try {
      const initT = (opts && Number.isFinite(opts.handoffT)) ? opts.handoffT : (performance.now() / 1000);
      if (runCtx && Renderer && typeof Renderer.renderRunFrame === 'function') {
        Renderer.renderRunFrame(runCtx, run, ch, 0, initT);
      }
    } catch {}

    SFX.startBgm();
    SFX.setBgmMode(startFever > 0 ? 'fever' : 'run');
    SFX.setWeatherAmbient(initWeatherEv);

    const showOpeningBanner = () => {
      if (!run || !run.active || isTutorial) return;
      if (run.compMatch) {
        const is2v2 = run.compMatch.compMode === '2v2';
        showRunBanner(
          is2v2 ? '60초 팀 합산 대결 · 초록 팀원 / 빨강 상대 동시 주행' : '60초 최고 점수 대결 · 상대와 같은 공간 동시 주행',
          2400,
          'gold',
          is2v2 ? '2대2 경쟁전' : '1대1 경쟁전'
        );
      } else if (twMods) {
        const snap = twMods.snapshot;
        showRunBanner(`${snap.cityName} ${Math.round(snap.tempC)}°C · ${twMods.desc.label} · 점수 ×${twMods.scoreMult.toFixed(2)}`, 2600, 'sky', '오늘의 날씨');
        if (initWeatherEv !== 'clear') {
          showWeatherCenterAlert(initWeatherEv);
        }
      } else {
        showRunBanner(`${ch.name} 출발`, 2200, 'gold', '1년 차 봄');
      }
    };

    // Start immediately without 3-2-1 countdown freeze (3.0s obstacle-free runway protects the start!)
    SFX.setAmbientPaused(false);
    if (!isTutorial) {
      showOpeningBanner();
    } else {
      SFX.seasonUp();
    }
    updateRunHud(true);
  }

  function checkStageMilestone(year, seasonIdx) {
    if (!run || !DATA.STAGE_MILESTONES) return;
    DATA.STAGE_MILESTONES.forEach((ms) => {
      if (ms.year === year && ms.seasonIdx === seasonIdx && !save.stageMilestonesClaimed[ms.id]) {
        save.stageMilestonesClaimed[ms.id] = true;
        run.gold += ms.rewardGold;
        run.stageMilestonesEarned.push(`${ms.label} (+${ms.rewardGold}G)`);
        persistSave();
        SFX.reward();
        Renderer.spawnFloater(`${ms.label} +${ms.rewardGold}G!`, '#ffe866', run.playerX + 26, run.playerY - 62);
      }
    });
  }

  function isUmbrellaWeather(w) {
    return w === 'rain' || w === 'flood' || w === 'heat';
  }

  function isMaskWeather(w) {
    return w === 'dust';
  }

  function toggleUmbrella() {
    if (!run || !run.active || paused) return;
    if (run.isTutorial && run.tut && run.tut.waitAction) {
      const wa = run.tut.waitAction;
      if (wa === 'umbrella_on' && !run.umbrellaOn) {
        run.tut.waitAction = null;
        updateTutorialHudUI();
      } else if (wa === 'umbrella_off' && run.umbrellaOn) {
        run.tut.waitAction = null;
        updateTutorialHudUI();
      } else if (wa === 'hail_umbrella') {
        run.tut.waitAction = null;
        updateTutorialHudUI();
      } else {
        return;
      }
    }
    if (run.umbrellaBrokenTimer > 0) {
      SFX.hit();
      Renderer.spawnFloater(`우산 파손! ${Math.ceil(run.umbrellaBrokenTimer)}초간 사용 불가`, '#ff9e9e', run.playerX + 10, run.playerY - 42);
      return;
    }

    const hailIncoming = Boolean(
      run.hailAttack &&
      (run.hailAttack.phase === 'warn' || run.hailAttack.phase === 'fall') &&
      !run.hailAttack.checked
    );

    if (hailIncoming && run.weatherEvent !== 'gust') {
      // 우박 낙하 중 우산 버튼을 누르면 실수로 접히지 않고 이번 우박에 대한 타이밍 방어를 장전!
      const alreadyFresh = run.umbrellaOn && run.umbrellaParryTimer > 1.35;
      run.umbrellaOn = true;
      run.umbrellaActiveTimer = GEAR_DURATION;
      run.umbrellaParryTimer = 1.65;
      run.rainExposeTimer = 0;
      if (!alreadyFresh) {
        SFX.umbrellaToggle(true);
        haptic(14);
        const hIdx = (run.hailAttack && run.hailAttack.stoneIdx) || 1;
        const hTot = (run.hailAttack && run.hailAttack.totalCount) || 1;
        const cntTag = hTot > 1 ? ` (${hIdx}/${hTot})` : '';
        Renderer.spawnFloater(`우박 방어 준비!${cntTag}`, '#8ce0ff', run.playerX + 12, run.playerY - 46);
      }
    } else if (run.umbrellaOn) {
      const foldedForGust = run.weatherEvent === 'gust';
      run.umbrellaOn = false;
      run.umbrellaActiveTimer = 0;
      run.umbrellaParryTimer = 0;
      run.gustExposeTimer = 0;
      run.umbrellaCooldown = 0;
      if (foldedForGust) {
        run.score += Math.round(50 * run.scoreMult);
        SFX.guard();
        haptic(14);
        Renderer.spawnFloater('태풍 대비! 우산 접기 성공 +50', '#7ef6ff', run.playerX + 12, run.playerY - 44);
      } else {
        SFX.umbrellaToggle(false);
        haptic(10);
        Renderer.spawnFloater('우산 접기', '#8ce0ff', run.playerX + 10, run.playerY - 42);
      }
    } else {
      run.umbrellaOn = true;
      run.umbrellaActiveTimer = GEAR_DURATION;
      run.umbrellaParryTimer = UMBRELLA_PARRY_WINDOW;
      run.rainExposeTimer = 0;
      run.gustExposeTimer = 0;
      SFX.umbrellaToggle(true);
      haptic(14);
      if (run.weatherEvent === 'gust') {
        run.gustExposeTimer = 0.05;
        Renderer.spawnFloater('태풍 중! 빨리 우산을 접으세요!', '#ff9b54', run.playerX + 12, run.playerY - 44);
      } else {
        Renderer.spawnFloater(`우산 ON! (${GEAR_DURATION}초 자동 해제)`, '#8ce0ff', run.playerX + 10, run.playerY - 42);
      }
    }
    updateRunHud();
  }

  function breakUmbrellaByGust() {
    run.umbrellaOn = false;
    run.umbrellaActiveTimer = 0;
    run.umbrellaParryTimer = 0;
    run.umbrellaBrokenTimer = UMBRELLA_BROKEN_CD;
    run.umbrellaCooldown = 0;
    run.hitPoseTimer = 0.5;
    run.hitFlashTimer = 0.28;
    run.hitStopTimer = 0.055;
    run.squashX = 1.22;
    run.squashY = 0.80;
    run.dodgeCombo = 0;
    triggerCameraShake(7, 0.28);
    haptic(35);
    SFX.umbrellaBreak();
    run.hp = Math.max(0, run.hp - 1);
    run.lastHitCause = `${run.year}년 차 ${DATA.SEASONS[run.seasonIdx].name}, 강풍 속에 우산을 접지 않아 뒤집혀 쓰러졌습니다!`;
    Renderer.spawnFloater(`강풍에 우산 파손! (${UMBRELLA_BROKEN_CD}초 불가)`, '#ff5c5c', run.playerX + 16, run.playerY - 48);
    showRunBanner(`${UMBRELLA_BROKEN_CD}초간 사용 불가 · 체력 -1`, 2200, 'danger', '우산 파손');
  }

  function toggleMask() {
    if (!run || !run.active || paused) return;
    const chMaskCheck = getCharDef(run.charId);
    if (chMaskCheck && chMaskCheck.alwaysMask && !run.isTutorial) return;
    if (run.isTutorial && run.tut && run.tut.waitAction) {
      const wa = run.tut.waitAction;
      if (wa === 'mask_on' && !run.maskOn) {
        run.tut.waitAction = null;
        updateTutorialHudUI();
      } else if (wa === 'covid_mask') {
        run.tut.waitAction = null;
        updateTutorialHudUI();
      } else {
        return;
      }
    }

    const covidIncoming = Boolean(
      run.covidAttack &&
      (run.covidAttack.phase === 'warn' || run.covidAttack.phase === 'charge') &&
      !run.covidAttack.checked
    );

    if (covidIncoming) {
      // 코로나 바이러스 돌진 중 마스크 버튼을 누르면 실수로 벗겨지지 않고 정확한 타이밍 차단을 장전!
      run.maskOn = true;
      run.maskActiveTimer = GEAR_DURATION;
      run.maskParryTimer = MASK_PARRY_WINDOW;
      run.maskCooldown = 0;
      run.dustExposeTimer = 0;
      SFX.maskToggle(true);
      haptic(14);
      Renderer.spawnFloater('마스크 타이밍 장전! 차단 준비!', '#5effbe', run.playerX + 12, run.playerY - 46);
    } else if (run.maskOn) {
      run.maskOn = false;
      run.maskActiveTimer = 0;
      run.maskParryTimer = 0;
      run.maskCooldown = 0;
      SFX.maskToggle(false);
      haptic(10);
      Renderer.spawnFloater('마스크 해제', '#a6ffcf', run.playerX + 10, run.playerY - 42);
    } else {
      run.maskOn = true;
      run.maskActiveTimer = GEAR_DURATION;
      run.maskParryTimer = MASK_PARRY_WINDOW;
      run.maskCooldown = 0;
      run.dustExposeTimer = 0;
      SFX.maskToggle(true);
      haptic(14);
      Renderer.spawnFloater(`KF94 마스크 ON! (${GEAR_DURATION}초 자동 해제)`, '#a6ffcf', run.playerX + 10, run.playerY - 42);
    }
    updateRunHud();
  }

  function executeJump(isGroundJump) {
    const ch = getCharDef(run.charId);
    const inFloodWater = run.weatherEvent === 'flood' && !run.onPlatform && run.playerY >= Renderer.GROUND_Y - 2;
    const floodFactor = inFloodWater ? (ch.floodResist ? 0.94 : 0.78) : 1.0;
    const twJumpFactor = (run.todayWeather && run.todayWeather.jumpMult) ? run.todayWeather.jumpMult : 1.0;

    run.sliding = false;
    run.stomping = false;
    run.iceSlideInertia = 0;
    run.jumpBufferTimer = 0;
    run.coyoteTimer = 0;
    run.springLaunchTimer = 0;
    run.onPlatform = false;
    run.jumpCount += 1;

    if (isGroundJump) {
      run.vy = -384 * floodFactor * twJumpFactor;
      run.jumpsLeft = ch.tripleJumpStomp ? 2 : 1;
      run.squashX = 0.84;
      run.squashY = 1.18;
      Renderer.spawnLandDust(run.playerX, run.playerY);
      SFX.jump();
      haptic(10);
      if (inFloodWater && !ch.floodResist) Renderer.spawnFloater('침수 저항!', '#75c4ff', run.playerX, run.playerY - 36);
    } else {
      run.vy = -342 * floodFactor * twJumpFactor;
      run.jumpsLeft = Math.max(0, run.jumpsLeft - 1);
      run.squashX = 0.86;
      run.squashY = 1.15;
      Renderer.spawnDust(run.playerX, run.playerY - 6, true);
      SFX.doubleJump();
      haptic(12);
      const airLabel = (ch.tripleJumpStomp && run.jumpsLeft === 0) ? '3단 점프!' : '2단 점프!';
      Renderer.spawnFloater(airLabel, ch.tripleJumpStomp && run.jumpsLeft === 0 ? '#7ceeff' : '#9be6ff', run.playerX, run.playerY - 40);
    }
  }

  function doJumpPress() {
    if (!run || !run.active || paused) return;
    if (run.isTutorial && run.tut && run.tut.waitAction) {
      const wa = run.tut.waitAction;
      if (wa === 'jump' || wa === 'double_jump') {
        run.tut.waitAction = null;
        if (wa === 'jump') run.tut.didFirstJump = true;
        if (wa === 'double_jump') run.tut.didSecondJump = true;
        updateTutorialHudUI();
      } else {
        return;
      }
    }
    run.jumpHeld = true;

    const isGrounded = run.playerY >= run.currentFloorY - 2;
    if (isGrounded || run.coyoteTimer > 0) {
      if (run.isTutorial && run.tut) run.tut.didFirstJump = true;
      executeJump(true);
    } else if (run.jumpsLeft > 0) {
      if (run.isTutorial && run.tut) run.tut.didSecondJump = true;
      executeJump(false);
    } else {
      // 130ms Jump Input Buffer: executes instant frame-1 jump right upon landing!
      run.jumpBufferTimer = 0.13;
    }
  }

  function doJumpRelease() {
    if (!run) return;
    run.jumpHeld = false;
    run.gliding = false;
    if (paused) return;
    // Variable Jump Height: releasing Jump early smoothly trims upward arc for surgical control!
    if (run.vy < -155 && run.springLaunchTimer <= 0) {
      run.vy *= 0.62;
    }
  }

  function doSlideStart() {
    if (!run || !run.active || paused) return;
    if (run.isTutorial && run.tut && run.tut.waitAction) {
      if (run.tut.waitAction === 'slide') {
        run.tut.waitAction = null;
        run.tut.autoSlideTimer = 0.92;
        updateTutorialHudUI();
      } else {
        return;
      }
    }
    const ch = getCharDef(run.charId);
    run.slideInputHeld = true;
    const inAirNow = run.playerY < run.currentFloorY - 2;
    if (inAirNow) {
      if (ch.tripleJumpStomp) {
        // 스키어: 공중 슬라이드 입력 시 즉시 바닥으로 초고속 급강하 (스톰프)!
        run.vy = Math.max(run.vy, 920);
        run.stomping = true;
        run.squashX = 0.82;
        run.squashY = 1.22;
        SFX.fastFall();
        haptic(12);
        Renderer.spawnFloater('급강하 스톰프!', '#7ceeff', run.playerX + 8, run.playerY - 38);
      } else {
        // Snappy Fast-Fall Dive into instant Slide!
        run.vy = Math.max(run.vy, 470);
        run.squashX = 0.86;
        run.squashY = 1.16;
        SFX.fastFall();
        haptic(8);
      }
    } else if (!run.sliding) {
      run.squashX = 1.14;
      run.squashY = 0.88;
      SFX.slide();
      haptic(8);
    }
    run.sliding = true;
  }

  function doSlideEnd() {
    if (!run) return;
    run.slideInputHeld = false;
    if (run.isTutorial && run.tut && run.tut.autoSlideTimer > 0) {
      return; // Smoothly finish gliding underneath the tutorial cloud even after a quick mobile tap!
    }
    const twHazEnd = (run.todayWeather && run.todayWeather.hazards && !(run.clearSkyTimer > 0)) ? run.todayWeather.hazards : null;
    const isIceNowEnd = run.weatherEvent === 'ice_road' || Boolean(twHazEnd && (twHazEnd.iceActive || twHazEnd.snowActive));
    if (isIceNowEnd) {
      const chEnd = getCharDef(run.charId);
      // Pengi keeps crisp controlled ice-glide inertia; normal runners slide further on ice!
      run.iceSlideInertia = (chEnd && chEnd.iceSlideSmash) ? 0.16 : 0.24;
    } else {
      run.sliding = false;
    }
  }

  // ===================== DIRECT KOREAN WEATHER PHASE SCHEDULER =====================
  function scheduleNextWeatherEvent() {
    const diff = DATA.getYearDifficulty(run.year, run.elapsed);
    const pool = DATA.SEASON_WEATHER_POOL[run.seasonId] || ['rain', 'gust', 'dust'];
    const candidates = pool.filter((w) => w !== run.weatherEvent);
    let nextW = candidates[Math.floor(Math.random() * candidates.length)] || pool[0];

    // 1년(60초) 경과 후 2년 차부터 코로나 이벤트가 랜덤하게 발생!
    if (run.year >= 2 && run.weatherEvent !== 'covid' && Math.random() < 0.34) {
      nextW = 'covid';
    }

    run.pendingWeather = nextW;
    run.weatherPrepTimer = Math.max(1.2, 2.0 / Math.min(1.65, diff.weatherPaceMult));
  }

  function activatePendingWeather() {
    const diff = DATA.getYearDifficulty(run.year, run.elapsed);
    const nextW = run.pendingWeather || 'clear';

    run.weatherEvent = nextW;
    run.pendingWeather = null;
    run.weatherEventTimer = nextW === 'covid'
      ? Math.max(9.5, 11.0 / Math.min(1.18, diff.weatherPaceMult))
      : Math.max(5.2, (8.5 + Math.random() * 2.5) / diff.weatherPaceMult);
    run.rainExposeTimer = 0;
    run.dustExposeTimer = 0;
    run.gustExposeTimer = 0;
    run.floodExposeTimer = 0;
    run.floodWarmup = 0;

    if (nextW === 'flood') {
      seedOpeningFloodPlatforms();
      run.featureCd = 0.55;
    }

    if (nextW === 'covid') {
      run.covidAttack = null;
      run.covidAttackCd = 2.0;
      // 아직 화면 진입 전인 대기 장애물도 코로나 확진자 보행 장애물로 즉시 교체!
      for (let i = 0; i < run.obstacles.length; i++) {
        const ob = run.obstacles[i];
        if (ob.x > getSpawnRight() - 8) {
          run.obstacles[i] = {
            ...COVID_WALKER_PRESET,
            x: ob.x,
            y: Renderer.GROUND_Y - COVID_WALKER_PRESET.h,
            passed: false,
            nearMissed: false,
            stepSeed: Math.random() * Math.PI * 2,
            extraSpeed: (COVID_WALKER_PRESET.speedBonus || 0) * diff.extraObsSpeedMult
          };
        }
      }
      showWeatherCenterAlert('covid');
    } else if (nextW === 'gust') {
      showWeatherCenterAlert('gust');
    } else if (nextW !== 'clear') {
      showWeatherCenterAlert(nextW);
    } else {
      showRunBanner('잠시 숨 고르기', 1800, 'sky', '맑음');
    }

    // Play distinct onset SFX + continuous ambient weather soundscape (rain, flood, dust, gust, heat, ice, covid)!
    SFX.playWeatherCue(nextW);
    SFX.setWeatherAmbient(nextW);
  }

  // ===================== SPAWNERS (100% UPLOADED SHEET OBSTACLES & STRUCTURES) =====================
  function pickFollowObstacle(pool, prevLane) {
    const followPool = pool.filter((p) => p.lane !== 'icicle');
    if (!followPool.length) return pool[0];
    // 65% of the time alternate jump <-> slide lane for crisp rhythmic combos!
    if (Math.random() < 0.65) {
      const wantAir = prevLane !== 'air';
      const contrasted = followPool.filter((p) => (wantAir ? p.lane === 'air' : p.lane !== 'air'));
      if (contrasted.length) return contrasted[Math.floor(Math.random() * contrasted.length)];
    }
    return followPool[Math.floor(Math.random() * followPool.length)];
  }

  // ===================== SPATIAL ANTI-OVERLAP HELPERS (ZERO OBJECT COLLISIONS!) =====================
  function isPointBlockedByObstacle(x, y, padX = 24, padY = 18) {
    if (!run || !run.obstacles) return false;
    for (let i = 0; i < run.obstacles.length; i++) {
      const ob = run.obstacles[i];
      if (x >= ob.x - padX && x <= ob.x + ob.w + padX && y >= ob.y - padY && y <= ob.y + ob.h + padY) {
        return true;
      }
    }
    return false;
  }

  function isRectBlockedByObstacle(x, w, padX = 42) {
    if (!run || !run.obstacles) return false;
    for (let i = 0; i < run.obstacles.length; i++) {
      const ob = run.obstacles[i];
      if (x < ob.x + ob.w + padX && x + w + padX > ob.x) return true;
    }
    return false;
  }

  function isRectBlockedByFeature(x, w, padX = 32) {
    if (!run || !run.features) return false;
    for (let i = 0; i < run.features.length; i++) {
      const f = run.features[i];
      if (x < f.x + f.w + padX && x + w + padX > f.x) return true;
    }
    return false;
  }

  function isPointNearItem(x, y, minDist = 26) {
    if (!run || !run.items) return false;
    for (let i = 0; i < run.items.length; i++) {
      const it = run.items[i];
      if (Math.hypot(it.x - x, it.y - y) < minDist) return true;
    }
    return false;
  }

  function pushSafeItem(item, padObsX = 22, padObsY = 16, minItemDist = 24) {
    if (isPointBlockedByObstacle(item.x, item.y, padObsX, padObsY)) return false;
    if (isPointNearItem(item.x, item.y, minItemDist)) return false;
    run.items.push(item);
    return true;
  }

  function spawnObstacleWave() {
    const diff = DATA.getYearDifficulty(run.year, run.elapsed);
    const isCovid = run.weatherEvent === 'covid';

    // 코로나 바이러스 돌진 중엔 장애물 생성을 잠시 멈춰 마스크 타이밍에 집중할 수 있게 완화!
    if (isCovid && run.covidAttack && run.covidAttack.phase === 'charge') {
      return { spawned: false, retryCd: 0.35 };
    }

    const pool = isCovid
      ? [COVID_WALKER_PRESET]
      : DATA.OBSTACLES_BY_SEASON[run.seasonId];
    let preset = pool[Math.floor(Math.random() * pool.length)];

    // During flood, favor air/tall obstacles over low ground obstacles without stalling spawn cadence!
    if (run.weatherEvent === 'flood' && preset.lane === 'low' && Math.random() < 0.55) {
      const nonLow = pool.filter((p) => p.lane !== 'low');
      if (nonLow.length) {
        preset = nonLow[Math.floor(Math.random() * nonLow.length)];
      } else {
        return { spawned: false, retryCd: 0.22 };
      }
    }

    let startX = getSpawnRight() + (preset.warn ? 44 : 18);
    // 스프링 패드 · 침수 차량 지붕 등 지형 오브젝트와 절대 겹치지 않게 회피!
    if (isRectBlockedByFeature(startX, preset.w, 38)) {
      return { spawned: false, retryCd: 0.24 };
    }
    // 기존 장애물과도 최소 안전 간격 유지!
    if (isRectBlockedByObstacle(startX, preset.w, 82)) {
      return { spawned: false, retryCd: 0.22 };
    }

    const AIR_SLIDE_CLEARANCE = 34;
    let y = Renderer.GROUND_Y - preset.h;
    const extra = {};

    if (preset.lane === 'air') {
      y = Renderer.GROUND_Y - AIR_SLIDE_CLEARANCE - preset.h;
    } else if (preset.lane === 'icicle') {
      startX = getSpawnRight() + 24;
      y = 8;
      extra.falling = false;
      extra.vy = 0;
    }

    run.obstacles.push({
      ...preset,
      ...extra,
      x: startX,
      y,
      passed: false,
      nearMissed: false,
      stepSeed: Math.random() * Math.PI * 2,
      extraSpeed: (preset.speedBonus || 0) * diff.extraObsSpeedMult
    });

    // Continuous Escalating Difficulty: Fair Double (15s+) & Triple (45s+) Combos (Corona keeps it gentle!)
    let comboExtraWidth = 0;
    const dblChance = isCovid ? Math.min(0.24, diff.doubleWaveChance * 0.45) : diff.doubleWaveChance;
    if (run.weatherEvent !== 'flood' && preset.lane !== 'icicle' && Math.random() < dblChance) {
      const second = pickFollowObstacle(pool, preset.lane);
      const gapX = Math.max(isCovid ? 195 : 158, Math.min(264, (run.speed || 220) * (isCovid ? 0.78 : 0.66)));
      const sx2 = startX + gapX;
      if (!isRectBlockedByFeature(sx2, second.w, 34)) {
        const sy2 = second.lane === 'air' ? Renderer.GROUND_Y - AIR_SLIDE_CLEARANCE - second.h : Renderer.GROUND_Y - second.h;
        run.obstacles.push({
          ...second,
          x: sx2,
          y: sy2,
          passed: false,
          nearMissed: false,
          stepSeed: Math.random() * Math.PI * 2,
          extraSpeed: (second.speedBonus || 0) * diff.extraObsSpeedMult
        });
        comboExtraWidth += gapX;

        if (!isCovid && Math.random() < diff.tripleWaveChance) {
          const third = pickFollowObstacle(pool, second.lane);
          const gapX3 = Math.round(gapX * 1.05);
          const sx3 = sx2 + gapX3;
          if (!isRectBlockedByFeature(sx3, third.w, 34)) {
            const sy3 = third.lane === 'air' ? Renderer.GROUND_Y - AIR_SLIDE_CLEARANCE - third.h : Renderer.GROUND_Y - third.h;
            run.obstacles.push({
              ...third,
              x: sx3,
              y: sy3,
              passed: false,
              nearMissed: false,
              stepSeed: Math.random() * Math.PI * 2,
              extraSpeed: (third.speedBonus || 0) * diff.extraObsSpeedMult
            });
            comboExtraWidth += gapX3;
          }
        }
      }
    }

    // Natural Non-Overlapping Coin Guide Arcs (tuned for ~100G average per run!)
    if (Math.random() < 0.38) {
      const obsCx = startX + preset.w / 2;
      if (preset.lane === 'low') {
        const peakY = Math.min(Renderer.GROUND_Y - preset.h - 28, Renderer.GROUND_Y - 80);
        const sideY = Math.min(Renderer.GROUND_Y - 46, peakY + 28);
        const pts = [
          { x: obsCx - 24, y: sideY },
          { x: obsCx + 24, y: peakY }
        ];
        pts.forEach((pt) => pushSafeItem({ kind: 'coin', x: pt.x, y: pt.y }, 18, 16, 24));
      } else if (preset.lane === 'tall') {
        const hasBig = Math.random() < 0.14;
        const peakY = Math.min(Renderer.GROUND_Y - preset.h - 40, Renderer.GROUND_Y - 102);
        const sideY = peakY + 32;
        const pts = [
          { x: obsCx - 48, y: sideY, kind: 'coin' },
          { x: obsCx,      y: peakY, kind: hasBig ? 'big_coin' : 'coin' },
          { x: obsCx + 48, y: sideY, kind: 'coin' }
        ];
        pts.forEach((pt) => pushSafeItem({ kind: pt.kind, x: pt.x, y: pt.y }, 18, 16, 24));
      } else if (preset.lane === 'air') {
        for (let i = 0; i < 2; i++) {
          pushSafeItem({ kind: 'coin', x: obsCx - 16 + i * 32, y: Renderer.GROUND_Y - 11 }, 16, 8, 22);
        }
      } else {
        for (let i = 0; i < 2; i++) {
          pushSafeItem({ kind: 'coin', x: startX + preset.w + 34 + i * 28, y: Renderer.GROUND_Y - 26 }, 20, 16, 24);
        }
      }
    }

    return {
      spawned: true,
      extraCd: (comboExtraWidth / Math.max(190, run.speed || 196)) + (isCovid ? 0.35 : 0)
    };
  }

  function pickRunDropChestKind() {
    const w = (DATA.SKIN_GACHA && DATA.SKIN_GACHA.runChestDropWeights) || { wood: 56, silver: 27, gold: 13, diamond: 4 };
    const tiers = ['wood', 'silver', 'gold', 'diamond'];
    const total = tiers.reduce((s, k) => s + (w[k] || 0), 0) || 100;
    const r = Math.random() * total;
    let acc = 0;
    for (const k of tiers) {
      acc += w[k] || 0;
      if (r < acc) return `chest_${k}`;
    }
    return 'chest_wood';
  }

  function spawnUtilityPickup() {
    const r = Math.random();
    let kind = 'coffee';
    if (r < 0.20) kind = 'coffee';
    else if (r < 0.37) kind = 'star';
    else if (r < 0.52) kind = 'magnet';
    else if (r < 0.65) kind = 'speed_boost';
    else if (r < 0.76) kind = 'shield_item';
    else if (r < 0.82) kind = 'umbrella_fever';
    else kind = pickRunDropChestKind(); // 18% chance: Wood(56%) > Silver(27%) > Gold(13%) > Diamond(4%) stored to Vault!

    const isDropChest = kind.startsWith('chest_');
    const prefHigh = Math.random() < 0.5;
    const laneYs = isDropChest
      ? [Renderer.GROUND_Y - 26, Renderer.GROUND_Y - 84]
      : (prefHigh ? [Renderer.GROUND_Y - 88, Renderer.GROUND_Y - 30] : [Renderer.GROUND_Y - 30, Renderer.GROUND_Y - 88]);
    const xOffsets = [28, 76, 124];

    for (let xi = 0; xi < xOffsets.length; xi++) {
      const cx = getSpawnRight() + xOffsets[xi];
      for (let yi = 0; yi < laneYs.length; yi++) {
        const cy = laneYs[yi];
        if (!isPointBlockedByObstacle(cx, cy, 38, 28) && !isPointNearItem(cx, cy, 38)) {
          if (cy > Renderer.GROUND_Y - 48 && isRectBlockedByFeature(cx - 18, 36, 18)) continue;
          run.items.push({ kind, x: cx, y: cy });
          return true;
        }
      }
    }
    return false;
  }

  function pickFloodPlatformSpec(preferHigh = false) {
    const r = Math.random();
    if (preferHigh && r < 0.52) {
      return { kind: 'stack_plat', w: 72, platformY: Renderer.GROUND_Y - 46 };
    }
    if (r < 0.36) return { kind: 'car_roof',   w: 88, platformY: Renderer.GROUND_Y - 32 };
    if (r < 0.62) return { kind: 'crate_plat', w: 80, platformY: Renderer.GROUND_Y - 28 };
    if (r < 0.84) return { kind: 'metal_plat', w: 84, platformY: Renderer.GROUND_Y - 30 };
    return { kind: 'stack_plat', w: 72, platformY: Renderer.GROUND_Y - 46 };
  }

  function addFloodPlatform(spec, fx) {
    run.features.push({
      kind: spec.kind,
      x: fx,
      w: spec.w,
      platformY: spec.platformY,
      isPlatform: true
    });
    const coinCnt = spec.w >= 82 ? 3 : 2;
    const step = Math.floor((spec.w - 24) / Math.max(1, coinCnt - 1));
    for (let i = 0; i < coinCnt; i++) {
      const kind = (spec.kind === 'stack_plat' && i === 1) ? 'big_coin' : 'coin';
      pushSafeItem({ kind, x: fx + 12 + i * step, y: spec.platformY - 18 }, 16, 14, 20);
    }
  }

  function seedOpeningFloodPlatforms() {
    if (!run || run.isTutorial) return;
    const baseStart = Math.max(run.playerX + 185, 330);
    const spots = [baseStart, baseStart + 158];
    spots.forEach((sx, idx) => {
      const spec = pickFloodPlatformSpec(idx === 1);
      // Clear any low ground obstacle overlapping these opening dry spots so players can hop up safely!
      for (let i = run.obstacles.length - 1; i >= 0; i--) {
        const ob = run.obstacles[i];
        if (ob.lane !== 'air' && sx < ob.x + ob.w + 22 && sx + spec.w + 22 > ob.x) {
          run.obstacles.splice(i, 1);
        }
      }
      if (!isRectBlockedByFeature(sx, spec.w, 16)) {
        addFloodPlatform(spec, sx);
      }
    });
  }

  function spawnStreetFeature() {
    if (run.weatherEvent !== 'flood') return false;
    const spec = pickFloodPlatformSpec(false);
    const candidates = [getSpawnRight() + 18, getSpawnRight() + 64, getSpawnRight() + 110];
    let placedX = null;
    for (let i = 0; i < candidates.length; i++) {
      const fx = candidates[i];
      if (!isRectBlockedByFeature(fx, spec.w, 18) && !isRectBlockedByObstacle(fx, spec.w, 22)) {
        placedX = fx;
        break;
      }
    }
    if (placedX === null) return false;
    addFloodPlatform(spec, placedX);

    // 40% chance: chain a second elevated stepping-stone platform right ahead for continuous dry rooftop parkour!
    if (Math.random() < 0.40) {
      const spec2 = pickFloodPlatformSpec(spec.kind !== 'stack_plat');
      const fx2 = placedX + spec.w + 56 + Math.floor(Math.random() * 28);
      if (!isRectBlockedByFeature(fx2, spec2.w, 16) && !isRectBlockedByObstacle(fx2, spec2.w, 20)) {
        addFloodPlatform(spec2, fx2);
      }
    }
    return true;
  }

  function spawnConvenienceStore() {
    const fx = getSpawnRight() + 40;
    const fw = 44;
    // 장애물이나 다른 지형과 겹치면 잠시 뒤로 미뤄 자연스럽게 배치!
    if (isRectBlockedByObstacle(fx, fw, 64) || isRectBlockedByFeature(fx, fw, 52)) {
      return false;
    }
    run.features.push({ kind: 'spring_pad', x: fx, w: fw, triggered: false });
    const hasBig = Math.random() < 0.35;
    for (let i = 0; i < 3; i++) {
      const arc = Math.sin((i / 2) * Math.PI) * 96;
      pushSafeItem(
        { kind: (i === 1 && hasBig) ? 'big_coin' : 'coin', x: fx + 46 + i * 28, y: Renderer.GROUND_Y - 46 - arc },
        20, 16, 24
      );
    }
    return true;
  }

  // ===================== MAIN RUN UPDATE =====================
  function updateRun(dt) {
    if (!run || !run.active || paused) return;
    if (!Number.isFinite(dt) || dt <= 0) return;

    // 2v2 Live Teammate Spectate Mode: keep world scrolling, seasons & ghosts live without player controls/damage!
    if (run.spectatingAlly) {
      const diff = DATA.getYearDifficulty(run.year, run.elapsed);
      run.elapsed = Math.max(0, (run.elapsed || 0) + dt);
      if (run.compMatch) {
        updateCompMatchSimulation(dt);
        if (!run || !run.active) return;
      }
      const seasonCount = (DATA.SEASONS && DATA.SEASONS.length) || 4;
      const newYear = Math.floor(run.elapsed / DATA.YEAR_DURATION) + 1;
      const yearTime = Math.max(0, run.elapsed % DATA.YEAR_DURATION);
      const newSeasonIdx = Math.max(0, Math.min(seasonCount - 1, Math.floor(yearTime / DATA.SEASON_DURATION)));
      if (newYear > run.year) {
        run.prevSeasonId = run.seasonId;
        run.seasonTransition = 0;
        run.year = newYear;
        run.seasonIdx = 0;
        run.seasonId = (DATA.SEASONS[0] && DATA.SEASONS[0].id) || 'spring';
      } else if (newSeasonIdx !== run.seasonIdx) {
        run.prevSeasonId = run.seasonId;
        run.seasonTransition = 0;
        run.seasonIdx = newSeasonIdx;
        const specSObj = DATA.SEASONS[run.seasonIdx] || DATA.SEASONS[0];
        run.seasonId = (specSObj && specSObj.id) || 'spring';
      }
      if (run.seasonTransition < 1) {
        run.seasonTransition = Math.min(1, run.seasonTransition + dt / 3.2);
        if (run.seasonTransition >= 1) run.prevSeasonId = null;
      }
      run.speed = run.baseSpeed * diff.speedMult;
      run.scroll += run.speed * dt;
      if (run.playerX > -80) {
        run.playerX -= run.speed * 0.72 * dt;
      }
      // Keep scenic obstacles & items scrolling smoothly for the live teammate runner!
      run.obstacleCd = (run.obstacleCd || 1.2) - dt;
      if (run.obstacleCd <= 0) {
        const pool = (DATA.OBSTACLES_BY_SEASON && DATA.OBSTACLES_BY_SEASON[run.seasonId]) || [];
        const preset = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
        run.obstacleCd = 1.15 + Math.random() * 0.75;
        if (preset) {
          const spawnX = getSpawnRight() + 18;
          const spawnY = preset.lane === 'air'
            ? (Renderer.GROUND_Y - 34 - preset.h)
            : (Renderer.GROUND_Y - preset.h);
          run.obstacles.push({
            ...preset,
            x: spawnX,
            y: spawnY,
            passed: true,
            nearMissed: true,
            stepSeed: Math.random() * Math.PI * 2,
            extraSpeed: 0
          });
        }
      }
      for (let i = run.obstacles.length - 1; i >= 0; i--) {
        const ob = run.obstacles[i];
        ob.x -= (run.speed + (ob.extraSpeed || 0)) * dt;
        if (ob.x + (ob.w || 40) < -60) run.obstacles.splice(i, 1);
      }
      for (let i = run.items.length - 1; i >= 0; i--) {
        const it = run.items[i];
        it.x -= run.speed * dt;
        if (it.x < -40) run.items.splice(i, 1);
      }
      for (let i = run.features.length - 1; i >= 0; i--) {
        const ft = run.features[i];
        ft.x -= run.speed * dt;
        if (ft.x + (ft.w || 120) < -80) run.features.splice(i, 1);
      }
      updateRunHud(false, dt);
      return;
    }

    // 55ms Micro Hit-Stop (Supercell tactile impact freeze!)
    if (run.hitStopTimer > 0) {
      run.hitStopTimer = Math.max(0, run.hitStopTimer - dt);
      if (run.shakeTimer > 0) run.shakeTimer = Math.max(0, run.shakeTimer - dt);
      if (run.hitFlashTimer > 0) run.hitFlashTimer = Math.max(0, run.hitFlashTimer - dt);
      return;
    }

    // Spring-back Squash & Stretch + Input Assist Timers
    const sqLerp = Math.min(1, dt * 14);
    run.squashX += (1 - run.squashX) * sqLerp;
    run.squashY += (1 - run.squashY) * sqLerp;
    if (run.jumpBufferTimer > 0) run.jumpBufferTimer = Math.max(0, run.jumpBufferTimer - dt);
    if (run.coyoteTimer > 0) run.coyoteTimer = Math.max(0, run.coyoteTimer - dt);
    if (run.springLaunchTimer > 0) run.springLaunchTimer = Math.max(0, run.springLaunchTimer - dt);
    if (run.coinStreakTimer > 0) {
      run.coinStreakTimer = Math.max(0, run.coinStreakTimer - dt);
      if (run.coinStreakTimer <= 0) run.coinStreak = 0;
    }

    const ch = getCharDef(run.charId);
    const diff = DATA.getYearDifficulty(run.year, run.elapsed);

    if (!run.isTutorial) {
      run.elapsed = Math.max(0, (run.elapsed || 0) + dt);
      if (run.seasonTime && run.seasonId in run.seasonTime) {
        run.seasonTime[run.seasonId] += dt;
      }
      if (run.compMatch) {
        updateCompMatchSimulation(dt);
        if (!run || !run.active) return;
      }

      if (run.gameMode === 'today_weather' && run.todayWeather) {
        // Today's Weather Mode: NO season passing or year-cycling — locked strictly to live Seoul weather & season!
        run.year = 1;
        run.seasonIdx = run.todayWeather.seasonIdx;
        run.seasonId = run.todayWeather.seasonId;
        run.prevSeasonId = null;
        run.seasonTransition = 1;
        run.weatherEvent = run.todayWeather.primaryWeather;
        run.pendingWeather = null;
        run.weatherPrepTimer = 0;
      } else {
        // Equal 4-season infinite cycle (15s * 4 = 60s per year)
        const seasonCount = (DATA.SEASONS && DATA.SEASONS.length) || 4;
        const newYear = Math.floor(run.elapsed / DATA.YEAR_DURATION) + 1;
        const yearTime = Math.max(0, run.elapsed % DATA.YEAR_DURATION);
        const newSeasonIdx = Math.max(0, Math.min(seasonCount - 1, Math.floor(yearTime / DATA.SEASON_DURATION)));
        const timeIntoSeason = yearTime - newSeasonIdx * DATA.SEASON_DURATION;
        // Quietly preload upcoming season's sprites 4 seconds before transition so zero pop-in or frame hitch!
        if (timeIntoSeason > DATA.SEASON_DURATION - 4.5 && Renderer && Renderer.preloadSeason) {
          const upcomingSeason = DATA.SEASONS[(newSeasonIdx + 1) % seasonCount];
          if (upcomingSeason) Renderer.preloadSeason(upcomingSeason.id);
        }

        if (newYear > run.year) {
          run.prevSeasonId = run.seasonId;
          run.seasonTransition = 0;
          run.year = newYear;
          run.seasonIdx = 0;
          run.seasonId = (DATA.SEASONS[0] && DATA.SEASONS[0].id) || 'spring';
          const yearGoldBonus = 12 + run.year * 2;
          run.score += Math.round(600 * run.year * run.scoreMult);
          run.gold += yearGoldBonus;
          run.winPoseTimer = 0.9;
          SFX.yearUp();
          const nextDiff = DATA.getYearDifficulty(run.year, run.elapsed);
          showRunBanner(`속도 ×${nextDiff.speedMult.toFixed(2)} UP · +${yearGoldBonus}G`, 3000, 'fire', `${run.year}년 차 돌파`);
          Renderer.spawnFloater(`${run.year}년 차 난이도 UP!`, '#ff944d', run.playerX + 40, run.playerY - 52);
          checkStageMilestone(run.year, 0);
        } else if (newSeasonIdx !== run.seasonIdx) {
          run.prevSeasonId = run.seasonId;
          run.seasonTransition = 0;
          run.seasonIdx = newSeasonIdx;
          const sObj = DATA.SEASONS[run.seasonIdx] || DATA.SEASONS[0];
          run.seasonId = (sObj && sObj.id) || 'spring';
          run.score += Math.round(200 * run.year * run.scoreMult);
          run.gold += 3;
          run.heatGauge = 0;
          SFX.seasonUp();
          const nextDiff = DATA.getYearDifficulty(run.year, run.elapsed);
          showRunBanner(`속도 ×${nextDiff.speedMult.toFixed(2)} UP · ${sObj.weatherLabel}`, 2400, 'gold', `${run.year}년 차 ${sObj.name}`);
          Renderer.spawnFloater(`속도 ×${nextDiff.speedMult.toFixed(2)} UP`, '#ffe259', run.playerX + 36, run.playerY - 50);
          checkStageMilestone(run.year, run.seasonIdx);
          // Immediately queue the new season's weather!
          if (!run.pendingWeather) scheduleNextWeatherEvent();
        }

        // Smooth 3.2-second visual seasonal background & particle crossfade!
        if (run.seasonTransition < 1) {
          run.seasonTransition = Math.min(1, run.seasonTransition + dt / 3.2);
          if (run.seasonTransition >= 1) run.prevSeasonId = null;
        }

        // Direct Weather Event State Machine
        if (run.pendingWeather) {
          run.weatherPrepTimer -= dt;
          if (run.weatherPrepTimer <= 0) {
            activatePendingWeather();
          }
        } else {
          run.weatherEventTimer -= dt;
          if (run.weatherEventTimer <= 0) {
            scheduleNextWeatherEvent();
          }
        }
      }
    } else {
      updateTutorialStep(dt);
    }

    // Timers
    if (run.invulnTimer > 0) run.invulnTimer = Math.max(0, run.invulnTimer - dt);
    if (run.magnetTimer > 0) run.magnetTimer = Math.max(0, run.magnetTimer - dt);
    if (run.speedBoostTimer > 0) {
      run.speedBoostTimer = Math.max(0, run.speedBoostTimer - dt);
      if (run.speedBoostTimer <= 0) {
        run.speedBoostMax = 4.0;
        run.invulnTimer = Math.max(run.invulnTimer || 0, 1.8);
        Renderer.spawnFloater('광속 질주 종료 · 잠시 무적!', '#7ceeff', run.playerX + 10, run.playerY - 46);
      }
    }
    if (run.mudBlindTimer > 0) run.mudBlindTimer = Math.max(0, run.mudBlindTimer - dt);
    if (run.umbrellaBrokenTimer > 0) run.umbrellaBrokenTimer = Math.max(0, run.umbrellaBrokenTimer - dt);
    if (run.shadeScoreCd > 0) run.shadeScoreCd = Math.max(0, run.shadeScoreCd - dt);
    if (run.hitPoseTimer > 0) run.hitPoseTimer = Math.max(0, run.hitPoseTimer - dt);
    if (run.itemPoseTimer > 0) run.itemPoseTimer = Math.max(0, run.itemPoseTimer - dt);
    if (run.winPoseTimer > 0) run.winPoseTimer = Math.max(0, run.winPoseTimer - dt);
    if (run.shakeTimer > 0) run.shakeTimer = Math.max(0, run.shakeTimer - dt);
    if (run.hitFlashTimer > 0) run.hitFlashTimer = Math.max(0, run.hitFlashTimer - dt);
    if (run.feverTimer > 0) {
      run.feverTimer = Math.max(0, run.feverTimer - dt);
      run.feverCharge = (run.feverTimer / FEVER_DURATION) * 100;
      if (run.feverTimer <= 0) {
        run.invulnTimer = Math.max(run.invulnTimer || 0, 1.8);
        Renderer.spawnFloater('무적질주 종료 · 잠시 무적!', '#ffe866', run.playerX + 10, run.playerY - 46);
      }
    }

    // In-run shield item expires cleanly after 4.5 seconds with brief grace invincibility
    if (run.shield && !run.shieldFromBooster) {
      run.shieldTimer = Math.max(0, (run.shieldTimer || 0) - dt);
      if (run.shieldTimer <= 0) {
        run.shield = false;
        run.invulnTimer = Math.max(run.invulnTimer || 0, 0.8);
        SFX.umbrellaToggle(false);
        Renderer.spawnFloater('보호막 종료', '#9fd9ff', run.playerX + 10, run.playerY - 42);
      }
    }

    // Umbrella & Mask: Zero Cooldown · Auto-Turn-Off every 10 seconds!
    run.umbrellaCooldown = 0;
    run.maskCooldown = 0;
    if (run.maskParryTimer > 0) run.maskParryTimer = Math.max(0, run.maskParryTimer - dt);
    if (run.umbrellaParryTimer > 0) run.umbrellaParryTimer = Math.max(0, run.umbrellaParryTimer - dt);

    if (run.umbrellaOn) {
      run.umbrellaActiveTimer = Math.max(0, run.umbrellaActiveTimer - dt);
      if (run.umbrellaActiveTimer <= 0) {
        run.umbrellaOn = false;
        run.umbrellaParryTimer = 0;
        run.gustExposeTimer = 0;
        SFX.umbrellaToggle(false);
        Renderer.spawnFloater('우산 자동 해제 (10초 경과)', '#9fd9ff', run.playerX + 10, run.playerY - 42);
      }
    }

    if (ch && ch.alwaysMask && !run.isTutorial) {
      // 마기꾼 패시브: 모든 상황에서 마스크 상시 착용 유지 (자동 해제 없음)
      run.maskOn = true;
      run.maskActiveTimer = 0;
      run.dustExposeTimer = 0;
    } else if (run.maskOn) {
      run.maskActiveTimer = Math.max(0, run.maskActiveTimer - dt);
      if (run.maskActiveTimer <= 0) {
        run.maskOn = false;
        run.maskParryTimer = 0;
        SFX.maskToggle(false);
        Renderer.spawnFloater('마스크 자동 해제 (10초 경과)', '#a6ffcf', run.playerX + 10, run.playerY - 42);
      }
    }

    // Ice Road slide inertia
    if (run.iceSlideInertia > 0) {
      run.iceSlideInertia = Math.max(0, run.iceSlideInertia - dt);
      if (run.iceSlideInertia <= 0 && !run.slideInputHeld) {
        run.sliding = false;
      }
    }

    // ---- MECHANIC 1: WEATHER-DRIVEN MOVEMENT SPEED & CHARACTER PASSIVES ----
    const twHazEarly = (run.todayWeather && run.todayWeather.hazards && !(run.clearSkyTimer > 0)) ? run.todayWeather.hazards : null;
    const isIceRoadNow = run.weatherEvent === 'ice_road' || Boolean(twHazEarly && (twHazEarly.iceActive || twHazEarly.snowActive));
    const isPengiIceSlide = Boolean(
      ch && ch.iceSlideSmash &&
      isIceRoadNow &&
      run.sliding &&
      !run.dead && !run.dying
    );
    if (run.pengiSlideSfxCd > 0) run.pengiSlideSfxCd = Math.max(0, run.pengiSlideSfxCd - dt);
    if (isPengiIceSlide && !run.pengiIceSlideActive) {
      run.iceSlipTimer = 0;
      if (!(run.pengiSlideSfxCd > 0)) {
        run.pengiSlideSfxCd = 1.25;
        SFX.speedBoost();
        haptic(12);
        Renderer.spawnPickupEffect(run.playerX + 14, run.playerY - 14, '#7cf2ff', true);
        Renderer.spawnFloater('빙판 질주! (날씨 면역 · 파괴)', '#8cf4ff', run.playerX + 16, run.playerY - 46);
      }
    }
    run.pengiIceSlideActive = isPengiIceSlide;

    const feverBoost = run.feverTimer > 0 ? 1.36 : (run.speedBoostTimer > 0 ? 1.32 : 1.0);
    const boostScoreMult = run.speedBoostTimer > 0 ? 1.5 : (isPengiIceSlide ? 1.35 : 1.0);
    let weatherSpeedMult = (run.todayWeather && run.todayWeather.speedMult) ? run.todayWeather.speedMult : 1.0;
    let iceScoreBonus = 1.0;
    if (isPengiIceSlide) {
      // Pengi ignores all weather slowdowns/drags and rockets forward on icy roads!
      weatherSpeedMult = Math.max(1.0, weatherSpeedMult) * 1.62;
      run.iceSlipTimer = 0;
    } else {
      if (run.umbrellaOn) weatherSpeedMult *= 0.84; // Umbrella air drag slows runner!
      if (run.weatherEvent === 'flood' && !run.onPlatform && run.playerY >= Renderer.GROUND_Y - 2 && run.feverTimer <= 0 && run.speedBoostTimer <= 0) {
        weatherSpeedMult *= ch.floodResist ? 0.92 : 0.72; // 우비 소년 mitigates flood drag!
      }
      if (run.weatherEvent === 'ice_road' && run.sliding) {
        weatherSpeedMult *= 1.38; // Fast slippery ice slide!
      }
      if (run.weatherEvent === 'gust' && run.sliding) {
        weatherSpeedMult *= 1.12; // Aerodynamic crouch cuts headwind!
      }
    }

    run.speed = run.baseSpeed * diff.speedMult * feverBoost * weatherSpeedMult;
    run.scroll += run.speed * dt;
    run.distanceM = Math.floor(run.scroll / 14);
    run.score += run.speed * dt * 0.16 * run.scoreMult * diff.scoreMult * boostScoreMult;

    // Gust Headwind Horizontal Push-Back vs Slide Push-Forward!
    if (run.weatherEvent === 'gust' && run.feverTimer <= 0 && run.speedBoostTimer <= 0 && !isPengiIceSlide) {
      if (run.sliding) {
        run.playerX = Math.min(run.basePlayerX + 10, run.playerX + 72 * dt);
      } else if (run.playerY < run.currentFloorY - 2) {
        run.playerX = Math.max(66, run.playerX - 58 * dt); // Blown back in midair!
      } else {
        run.playerX = Math.max(78, run.playerX - 18 * dt);
      }
    } else {
      // Gently return toward standard runner X position
      const slipOffset = run.iceSlipTimer > 0 ? 16 : 0;
      if (run.iceSlipTimer > 0) run.iceSlipTimer = Math.max(0, run.iceSlipTimer - dt);
      const targetX = run.basePlayerX + slipOffset;
      run.playerX += (targetX - run.playerX) * Math.min(1, dt * 4.5);
    }

    // Vertical Physics + Apex Hang + Coyote Time + Jump Buffer + One-Way Platforms!
    const prevY = run.playerY;
    const baseGravity = (run.weatherEvent === 'gust' && run.vy < 180) ? 740 : 1080;
    const apexMult = (run.playerY < run.currentFloorY - 2 && Math.abs(run.vy) < 65) ? 0.80 : 1.0;
    run.vy += baseGravity * apexMult * dt;

    if (ch.canGlide && run.jumpHeld && run.playerY < run.currentFloorY && run.vy > 45) {
      run.vy = 85;
      run.gliding = true;
    } else {
      run.gliding = false;
    }

    run.playerY += run.vy * dt;

    // Detect active platform under player (generous edges for smooth flood rooftop parkour!)
    let floorY = Renderer.GROUND_Y;
    let landedPlatform = false;
    for (const f of run.features) {
      if (f.isPlatform && run.playerX >= f.x - 10 && run.playerX <= f.x + f.w + 10) {
        if (prevY <= f.platformY + 12 && run.playerY >= f.platformY && run.vy >= 0) {
          floorY = Math.min(floorY, f.platformY);
          landedPlatform = true;
        }
      }
    }
    run.currentFloorY = floorY;

    if (run.playerY >= floorY) {
      const wasAir = prevY < floorY - 4;
      run.playerY = floorY;
      run.vy = 0;
      run.jumpsLeft = ch.tripleJumpStomp ? 3 : 2;
      run.coyoteTimer = 0.095;
      run.gliding = false;
      run.onPlatform = landedPlatform;
      if (wasAir) {
        if (run.stomping) {
          run.stomping = false;
          triggerCameraShake(3.8, 0.14);
        }
        run.squashX = 1.18;
        run.squashY = 0.84;
        Renderer.spawnLandDust(run.playerX, floorY);
        SFX.land();
        if (run.weatherEvent === 'ice_road' && !landedPlatform && !isPengiIceSlide) {
          run.iceSlipTimer = 0.28; // Slippery landing on winter ice!
        }
        // Consume 130ms Jump Input Buffer on exact frame-1 landing!
        if (run.jumpBufferTimer > 0) {
          executeJump(true);
        }
      } else {
        run.stomping = false;
      }
    } else {
      run.onPlatform = false;
    }

    // ---- UPDATE STREET FEATURES (SPRING PAD & FLOOD PLATFORMS — NO SHADE SYSTEM!) ----
    for (let i = run.features.length - 1; i >= 0; i--) {
      const f = run.features[i];
      f.x -= (run.speed + (f.extraSpeed || 0)) * dt;

      // Red Spring Jump Pad (sp_spring_pad) -> High Bounce + Score + FEVER!
      if (f.kind === 'spring_pad' && !f.triggered && run.playerX >= f.x - 4 && run.playerX <= f.x + f.w + 4 && run.playerY >= Renderer.GROUND_Y - 26) {
        f.triggered = true;
        run.vy = -495;
        run.springLaunchTimer = 0.45;
        run.jumpsLeft = ch.tripleJumpStomp ? 2 : 1;
        run.stomping = false;
        run.onPlatform = false;
        run.squashX = 0.80;
        run.squashY = 1.24;
        haptic(14);
        run.score += Math.round(120 * run.scoreMult);
        if (run.feverTimer <= 0) run.feverCharge = Math.min(100, run.feverCharge + 5);
        SFX.doubleJump();
        Renderer.spawnPickupEffect(f.x + 22, Renderer.GROUND_Y - 18, '#ff7675', true);
        Renderer.spawnFloater('스프링 점프! +120 · 피버+5%', '#ffe36e', run.playerX + 14, run.playerY - 46);
      }

      if (f.x + f.w < -60) run.features.splice(i, 1);
    }

    // ---- ACTIVE WEATHER EXPOSURE SYSTEM (RAIN/HEAT WITHOUT UMBRELLA · YELLOW DUST WITHOUT MASK -> -1 HEART!) ----
    if (run.clearSkyTimer > 0) run.clearSkyTimer = Math.max(0, run.clearSkyTimer - dt);
    const twHaz = (run.todayWeather && run.todayWeather.hazards && !(run.clearSkyTimer > 0)) ? run.todayWeather.hazards : null;
    const rainExposeLimit = Math.max(1.8, (run.weatherEvent === 'flood' ? 4.0 : 3.0) - diff.exposureGracePenalty) + (ch.rainGraceBonus || 0);
    const dustExposeLimit = Math.max(1.8, 3.0 - diff.exposureGracePenalty);
    const isRainingNow = run.weatherEvent === 'rain' || run.weatherEvent === 'flood' || Boolean(twHaz && (twHaz.rainActive || twHaz.floodActive));
    const isDustNow = run.weatherEvent === 'dust' || Boolean(twHaz && twHaz.dustActive);
    const isHeatNow = run.weatherEvent === 'heat' || Boolean(twHaz && twHaz.heatActive);

    // Puppy Passive: Trigger 5-second invincible speed dash every time rain/flood begins!
    const rainEvKey = run.weatherEvent === 'rain'
      ? 'rain'
      : (run.weatherEvent === 'flood' ? 'flood' : (twHaz && (twHaz.rainActive || twHaz.floodActive) ? 'tw_rain' : ''));
    if (rainEvKey && rainEvKey !== run.lastRainEventKey && ch && ch.rainDashSec > 0 && !run.dead && !run.dying) {
      const dashSec = ch.rainDashSec;
      run.speedBoostTimer = Math.max(run.speedBoostTimer || 0, dashSec);
      run.speedBoostMax = Math.max(run.speedBoostMax || 4.0, run.speedBoostTimer);
      run.invulnTimer = Math.max(run.invulnTimer || 0, 0.35);
      run.rainExposeTimer = 0;
      run.floodExposeTimer = 0;
      run.itemPoseTimer = 0.55;
      SFX.speedBoost();
      haptic(18);
      Renderer.spawnPickupEffect(run.playerX + 16, run.playerY - 26, '#59e8ff', true);
      Renderer.spawnFloater(`비 오는 날 신난다! (${dashSec}초 무적 질주)`, '#66f2ff', run.playerX + 16, run.playerY - 52);
    }
    run.lastRainEventKey = rainEvKey;

    if (ch.autoGear && !run.isTutorial) {
      const hailIncoming = Boolean(run.hailAttack && (run.hailAttack.phase === 'warn' || run.hailAttack.phase === 'fall'));
      if (run.pendingWeather === 'gust' || run.weatherEvent === 'gust') {
        if (run.umbrellaOn) {
          run.umbrellaOn = false;
          run.umbrellaActiveTimer = 0;
          run.umbrellaParryTimer = 0;
          run.gustExposeTimer = 0;
          SFX.umbrellaToggle(false);
          Renderer.spawnFloater('오토 기어: 우산 자동 접힘!', '#ffcf6e', run.playerX + 8, run.playerY - 46);
        }
      } else if ((isRainingNow || (hailIncoming && run.hailAttack.phase === 'fall')) && (!run.umbrellaOn || (hailIncoming && run.umbrellaParryTimer <= 0)) && run.umbrellaBrokenTimer <= 0) {
        run.umbrellaOn = true;
        run.umbrellaActiveTimer = GEAR_DURATION;
        run.umbrellaParryTimer = hailIncoming ? 1.65 : UMBRELLA_PARRY_WINDOW;
        run.umbrellaCooldown = 0;
        run.rainExposeTimer = 0;
        SFX.umbrellaToggle(true);
        Renderer.spawnFloater('오토 기어: 우산 자동 펼침!', '#8ce0ff', run.playerX + 8, run.playerY - 46);
      }
    }

    if (run.feverTimer <= 0 && run.speedBoostTimer <= 0 && !isPengiIceSlide && !run.isTutorial) {
      // 1. Rain without Umbrella for set duration -> -1 Heart!
      if (isRainingNow && !run.umbrellaOn) {
        run.rainExposeTimer += dt;
        if (run.rainExposeTimer >= rainExposeLimit) {
          run.rainExposeTimer = 0;
          run.hp = Math.max(0, run.hp - 1);
          run.hitPoseTimer = 0.3;
          run.hitFlashTimer = 0.25;
          triggerCameraShake(5, 0.2);
          run.lastHitCause = `${run.year}년 차 ${DATA.SEASONS[run.seasonIdx].name}, 비가 오는데 우산을 쓰지 않아 쓰러졌습니다!`;
          SFX.hit();
          Renderer.spawnFloater('비 노출! -1 HP (우산 펴기!)', '#6ec6ff', run.playerX + 8, run.playerY - 46);
        }
      } else {
        run.rainExposeTimer = 0;
      }

      // 2. Yellow Dust (황사) without Mask for set duration -> -1 Heart!
      if (isDustNow && !run.maskOn) {
        run.dustExposeTimer += dt;
        if (run.dustExposeTimer >= dustExposeLimit) {
          run.dustExposeTimer = 0;
          run.hp = Math.max(0, run.hp - 1);
          run.hitPoseTimer = 0.3;
          run.hitFlashTimer = 0.25;
          triggerCameraShake(5, 0.2);
          run.lastHitCause = `${run.year}년 차 ${DATA.SEASONS[run.seasonIdx].name}, 황사가 왔는데 마스크를 쓰지 않아 쓰러졌습니다!`;
          SFX.hit();
          Renderer.spawnFloater('황사 노출! -1 HP (마스크 착용!)', '#ffd966', run.playerX + 8, run.playerY - 46);
        }
      } else {
        run.dustExposeTimer = 0;
      }

      // 2.5. Floodwater Submersion Damage: touching floodwater too long drains HP -> hop onto cars/crates!
      if (run.weatherEvent === 'flood') {
        run.floodWarmup = Math.min(2.0, (run.floodWarmup || 0) + dt);
        const floodLimit = Math.max(1.8, 2.4 - diff.exposureGracePenalty * 0.4) + (ch.floodResist ? 0.8 : 0);
        run.floodExposeLimit = floodLimit;
        const touchingWater = run.floodWarmup >= 0.85 && !run.onPlatform && run.playerY >= Renderer.GROUND_Y - 10;
        if (touchingWater) {
          run.floodExposeTimer = (run.floodExposeTimer || 0) + dt;
          if (run.floodExposeTimer >= floodLimit) {
            run.floodExposeTimer = 0;
            if (run.shield) {
              consumeShieldHit('보호막 침수 방어! 위로 올라가세요!');
            } else {
              run.hp = Math.max(0, run.hp - 1);
              run.hitPoseTimer = 0.35;
              run.hitFlashTimer = 0.25;
              run.dodgeCombo = 0;
              triggerCameraShake(5.5, 0.22);
              haptic(28);
              run.lastHitCause = `${run.year}년 차 ${DATA.SEASONS[run.seasonIdx].name}, 침수된 물에 오래 잠겨 체력이 다했습니다!`;
              SFX.hit();
              Renderer.spawnPickupEffect(run.playerX, Renderer.GROUND_Y - 10, '#4cc8ff', true);
              Renderer.spawnFloater('침수 피해! -1 HP (위로 올라가세요!)', '#5ce0ff', run.playerX + 8, run.playerY - 50);
            }
          }
        } else {
          run.floodExposeTimer = Math.max(0, (run.floodExposeTimer || 0) - dt * 2.5);
        }
      } else {
        run.floodExposeTimer = 0;
        run.floodWarmup = 0;
      }

      // 3. Summer Heatwave (폭염): Open Umbrella(양산) to stay cool! Without Umbrella, heat builds -> -1 Heart!
      if (isHeatNow) {
        if (run.umbrellaOn) {
          run.heatGauge = Math.max(0, run.heatGauge - 46 * dt);
        } else {
          const heatRate = Math.max(10, 19 * diff.heatRateMult);
          run.heatGauge = Math.min(100, run.heatGauge + heatRate * dt);
          if (run.heatGauge >= 100) {
            run.heatGauge = 55;
            run.hp = Math.max(0, run.hp - 1);
            run.hitPoseTimer = 0.3;
            run.hitFlashTimer = 0.25;
            triggerCameraShake(5, 0.2);
            run.lastHitCause = `${run.year}년 차 여름 폭염, 우산(양산)을 펴지 않아 열사병으로 쓰러졌습니다!`;
            SFX.hit();
            Renderer.spawnFloater('폭염 열사병! -1 HP (우산 펴기!)', '#ff8052', run.playerX + 8, run.playerY - 46);
          }
        }
      } else {
        run.heatGauge = Math.max(0, run.heatGauge - 28 * dt);
      }
      // 4. Typhoon / Strong Gust with Umbrella still open -> Grace period to fold, else snap & -1 Heart!
      const gustFoldLimit = Math.max(1.8, 2.8 - diff.exposureGracePenalty);
      if (run.weatherEvent === 'gust' && run.umbrellaOn) {
        run.gustExposeTimer += dt;
        if (run.gustExposeTimer >= gustFoldLimit) {
          run.gustExposeTimer = 0;
          breakUmbrellaByGust();
        }
      } else {
        run.gustExposeTimer = 0;
      }
    } else {
      if (!(run.isTutorial && run.weatherEvent === 'heat' && !run.umbrellaOn)) {
        run.heatGauge = Math.max(0, run.heatGauge - 40 * dt);
      }
      run.rainExposeTimer = 0;
      run.dustExposeTimer = 0;
      run.gustExposeTimer = 0;
      run.floodExposeTimer = 0;
    }

    // ---- PASSING CAR SPLASH EVENT (RAIN / FLOOD) ----
    if (run.passingCar) {
      const car = run.passingCar;
      if (car.phase === 'warn') {
        car.timer -= dt;
        if (car.timer <= 0) {
          car.phase = 'pass';
          car.x = getSpawnRight() + 20;
          car.checked = false;
        }
      } else {
        car.x -= (run.speed + 250) * dt;
        if (!car.checked && car.x <= run.playerX + 18 && car.x + 70 >= run.playerX) {
          car.checked = true;
          if (run.playerY < Renderer.GROUND_Y - 18 || run.feverTimer > 0 || run.speedBoostTimer > 0 || isPengiIceSlide || run.invulnTimer > 0) {
            if (run.invulnTimer <= 0) {
              run.score += 130;
              SFX.guard();
              Renderer.spawnFloater('물벼락 점프 회피! +130', '#7affb3', run.playerX + 12, run.playerY - 46);
            }
          } else if (run.shield) {
            consumeShieldHit('보호막 물벼락 방어! 잠시 무적!');
          } else {
            run.mudBlindTimer = 2.8;
            SFX.splash();
            run.hp = Math.max(0, run.hp - 1);
            run.hitPoseTimer = 0.45;
            run.hitFlashTimer = 0.25;
            triggerCameraShake(5, 0.22);
            run.lastHitCause = `${run.year}년 차 장마철, 지나가는 차의 흙탕물 물벼락을 맞고 쓰러졌습니다!`;
            Renderer.spawnFloater('물벼락 적중! -1 HP', '#ff9452', run.playerX + 10, run.playerY - 44);
          }
        }
        if (car.x < -100) run.passingCar = null;
      }
    } else if (!run.isTutorial && (run.weatherEvent === 'rain' || run.weatherEvent === 'flood')) {
      run.passingCarCd -= dt;
      if (run.passingCarCd <= 0) {
        run.passingCarCd = Math.max(3.6, (6.5 + Math.random() * 2.5) / diff.weatherPaceMult);
        run.passingCar = { phase: 'warn', timer: Math.max(0.85, 1.15 / Math.min(1.35, diff.weatherPaceMult)), x: getSpawnRight() + 30 };
        SFX.fakeAlert();
      }
    }

    // ---- CORONA VIRUS TIMED RUSH EVENT (YEAR 2+ RANDOM COVID EVENT · FAIR & FUN DIFFICULTY) ----
    if (run.covidAttack) {
      const atk = run.covidAttack;
      if (atk.phase === 'warn') {
        atk.timer -= dt;
        const targetY = Math.max(76, Math.min(Renderer.GROUND_Y - 36, run.playerY - 30));
        atk.y += (targetY - atk.y) * Math.min(1, dt * 6);
        if (atk.timer <= 0) {
          atk.phase = 'charge';
          atk.vx = 330 + run.speed * 0.22;
          atk.checked = false;
          SFX.virusCharge();
        }
      } else if (atk.phase === 'charge') {
        atk.x -= atk.vx * dt;
        const targetY = Math.max(76, Math.min(Renderer.GROUND_Y - 26, run.playerY - 28));
        atk.y += (targetY - atk.y) * Math.min(1, dt * 7);
        if (!atk.checked && atk.x <= run.playerX + 26) {
          atk.checked = true;
          if (run.feverTimer > 0 || run.speedBoostTimer > 0 || isPengiIceSlide) {
            const isFev = run.feverTimer > 0;
            if (!run.isTutorial) run.covidBlocks = (run.covidBlocks || 0) + 1;
            atk.phase = 'deflected';
            atk.deflectTimer = 0.55;
            atk.vx = 280;
            atk.vy = -260;
            run.score += Math.round(250 * run.scoreMult);
            SFX.guard();
            Renderer.spawnPickupEffect(run.playerX + 14, run.playerY - 30, isFev ? '#ffe866' : '#66f2ff', true);
            Renderer.spawnFloater(isFev ? '피버! 코로나 격파 +250' : (isPengiIceSlide ? '빙판 질주! 코로나 격파 +250' : '질주! 코로나 격파 +250'), isFev ? '#ffe866' : '#66f2ff', run.playerX + 14, run.playerY - 50);
          } else if (ch && ch.alwaysMask && !run.isTutorial) {
            const bonusPts = 200;
            run.covidBlocks = (run.covidBlocks || 0) + 1;
            atk.phase = 'deflected';
            atk.deflectTimer = 0.55;
            atk.vx = 290;
            atk.vy = -270;
            run.maskOn = true;
            run.score += Math.round(bonusPts * run.scoreMult);
            run.feverCharge = Math.min(100, run.feverCharge + 10);
            if (run.feverCharge >= 100 && run.feverTimer <= 0) {
              activateFeverMode(ch, false);
            } else {
              SFX.guard();
            }
            haptic(14);
            Renderer.spawnPickupEffect(run.playerX + 16, run.playerY - 30, '#c699ff', true);
            Renderer.spawnFloater(`상시 마스크 차단! +${bonusPts}`, '#d5b3ff', run.playerX + 14, run.playerY - 50);
          } else if (run.maskOn && run.maskParryTimer > 0) {
            const isPerfect = run.maskParryTimer >= 1.65;
            const bonusPts = isPerfect ? 350 : 250;
            const feverGain = isPerfect ? 14 : 12;
            if (!run.isTutorial) run.covidBlocks = (run.covidBlocks || 0) + 1;
            atk.phase = 'deflected';
            atk.deflectTimer = 0.55;
            atk.vx = 300;
            atk.vy = -280;
            run.score += Math.round(bonusPts * run.scoreMult);
            run.feverCharge = Math.min(100, run.feverCharge + feverGain);
            if (run.feverCharge >= 100 && run.feverTimer <= 0) {
              activateFeverMode(ch, false);
            } else {
              SFX.guard();
            }
            haptic(16);
            Renderer.spawnPickupEffect(run.playerX + 16, run.playerY - 30, '#5effbe', true);
            Renderer.spawnFloater(
              isPerfect ? `완벽 타이밍 차단! +${bonusPts}` : `코로나 차단 성공! +${bonusPts}`,
              '#5effbe',
              run.playerX + 14,
              run.playerY - 50
            );
          } else if (run.maskOn) {
            // 미리 써둔 오래된 마스크는 체력 피해 대신 마스크가 벗겨지며 방어 (난이도 완화!)
            if (!run.isTutorial) run.covidBlocks = (run.covidBlocks || 0) + 1;
            run.maskOn = false;
            run.maskActiveTimer = 0;
            run.maskParryTimer = 0;
            atk.phase = 'deflected';
            atk.deflectTimer = 0.5;
            atk.vx = 240;
            atk.vy = -220;
            SFX.guard();
            haptic(12);
            Renderer.spawnPickupEffect(run.playerX + 14, run.playerY - 30, '#a6ffcf', false);
            Renderer.spawnFloater('마스크 방어! (돌진 시 새로 누르면 보너스!)', '#a6ffcf', run.playerX + 14, run.playerY - 48);
          } else if (run.shield) {
            consumeShieldHit('보호막 코로나 방어! 잠시 무적!');
            atk.phase = 'deflected';
            atk.deflectTimer = 0.55;
            atk.vx = 260;
            atk.vy = -240;
          } else if (run.isTutorial) {
            run.hitPoseTimer = 0.3;
            run.hitFlashTimer = 0.2;
            SFX.hit();
            Renderer.spawnFloater('괜찮아요! 마스크 타이밍 다시 한번!', '#ffe866', run.playerX + 14, run.playerY - 48);
            run.covidAttack = null;
            if (run.tut) {
              run.tut.phase = 'intro';
              run.tut.timer = 0.7;
              run.tut.spawned = false;
              run.tut.waitAction = null;
              updateTutorialHudUI();
            }
          } else {
            run.hp = Math.max(0, run.hp - 1);
            run.hitPoseTimer = 0.45;
            run.hitFlashTimer = 0.3;
            run.hitStopTimer = 0.055;
            run.squashX = 1.24;
            run.squashY = 0.78;
            run.dodgeCombo = 0;
            triggerCameraShake(7, 0.28);
            haptic(35);
            SFX.hit();
            run.lastHitCause = `${run.year}년 차 코로나 이벤트, 마스크를 쓰지 않아 코로나 바이러스에 감염되었습니다!`;
            Renderer.spawnFloater('코로나 감염! -1 HP (마스크 착용!)', '#ff5c7c', run.playerX + 14, run.playerY - 48);
          }
        }
        if (atk.x < -70) run.covidAttack = null;
      } else if (atk.phase === 'deflected') {
        atk.x += (atk.vx || 280) * dt;
        atk.y += (atk.vy || -260) * dt;
        atk.vy = (atk.vy || -260) + 520 * dt;
        atk.deflectTimer -= dt;
        if (atk.deflectTimer <= 0 || atk.x > getSpawnRight() + 70) {
          run.covidAttack = null;
        }
      }
    } else if (!run.isTutorial && run.weatherEvent === 'covid') {
      run.covidAttackCd -= dt;
      if (run.covidAttackCd <= 0) {
        const warnDur = 2.0;
        run.covidAttackCd = 6.2;
        run.covidAttack = {
          phase: 'warn',
          timer: warnDur,
          maxTimer: warnDur,
          x: getSpawnRight() - 56,
          y: Math.max(84, run.playerY - 34),
          vx: 0,
          vy: 0,
          checked: false
        };
        SFX.playWeatherCue('covid_rush');
        showWeatherCenterAlert('covid_rush');
      }
    }

    // ---- WINTER MULTI-HAILSTONE VOLLEY (WINTER ONLY · RANDOM 2~5 STONES · CORONA-STYLE TIMED UMBRELLA PARRY!) ----
    if (run.umbrellaHailBlockTimer > 0) {
      run.umbrellaHailBlockTimer = Math.max(0, run.umbrellaHailBlockTimer - dt);
    }
    if (Array.isArray(run.hailEffects) && run.hailEffects.length) {
      for (let hi = run.hailEffects.length - 1; hi >= 0; hi--) {
        const fx = run.hailEffects[hi];
        if (fx.impactTimer > 0) fx.impactTimer = Math.max(0, fx.impactTimer - dt);
        fx.deflectTimer -= dt;
        if (fx.phase === 'deflected') {
          fx.x += (fx.vx || 240) * dt;
          fx.y += (fx.vy || -250) * dt;
          fx.vy = (fx.vy || -250) + 560 * dt;
        }
        if (fx.deflectTimer <= 0 || fx.y > Renderer.GROUND_Y + 40 || fx.x > getSpawnRight() + 90) {
          run.hailEffects.splice(hi, 1);
        }
      }
    }

    if (run.hailAttack) {
      const hAtk = run.hailAttack;
      hAtk.animT = (hAtk.animT || 0) + dt;
      if (hAtk.impactTimer > 0) hAtk.impactTimer = Math.max(0, hAtk.impactTimer - dt);
      const guardX = run.playerX + 18;
      const guardY = Math.max(76, Math.min(Renderer.GROUND_Y - 26, run.playerY - 40));

      const spawnNextHailInVolley = (prevAtk, blockedThis) => {
        const nextBlocked = (prevAtk.blockedCount || 0) + (blockedThis ? 1 : 0);
        if (run.isTutorial && run.tut && blockedThis) {
          run.tut.hailBlockedCount = nextBlocked;
        }
        const totalCnt = prevAtk.totalCount || 1;
        const curIdx = prevAtk.stoneIdx || 1;

        if (curIdx < totalCnt && run.seasonId === 'winter' && !run.dead && !run.dying && run.weatherEvent !== 'gust' && run.weatherEvent !== 'covid') {
          // Next hailstone in the volley! Reset umbrella readiness so player must time each block!
          if (!isRainingNow) {
            run.umbrellaOn = false;
            run.umbrellaActiveTimer = 0;
          }
          run.umbrellaParryTimer = 0;

          const nextWarn = Math.max(0.68, (0.82 + Math.random() * 0.24) / Math.min(1.2, diff.weatherPaceMult));
          const xJitter = (Math.random() - 0.5) * 34;
          const nextSpawnX = Math.min(getSpawnRight() - 34, Math.max(run.playerX + 145, guardX + 168 + xJitter));
          run.hailAttack = {
            phase: 'warn',
            timer: nextWarn,
            maxTimer: nextWarn,
            x: nextSpawnX,
            y: 34,
            startX: nextSpawnX,
            startY: 34,
            targetX: guardX,
            targetY: guardY,
            vx: 0,
            vy: 0,
            progress: 0,
            animT: 0,
            impactTimer: 0,
            checked: false,
            stoneIdx: curIdx + 1,
            totalCount: totalCnt,
            blockedCount: nextBlocked
          };
          SFX.playWeatherCue('hail');
          return;
        }

        // Volley completed! Award full-clear bonus if player blocked ALL hailstones in a multi-volley!
        if (totalCnt >= 2 && nextBlocked >= totalCnt && !run.dead && !run.dying) {
          const clearBonus = 150 + totalCnt * 50;
          const twFevMult = (run.todayWeather && run.todayWeather.feverGainMult) ? run.todayWeather.feverGainMult : 1.0;
          run.score += Math.round(clearBonus * run.scoreMult);
          run.feverCharge = Math.min(100, run.feverCharge + (8 + totalCnt * 2) * twFevMult);
          if (run.feverCharge >= 100 && run.feverTimer <= 0) {
            activateFeverMode(ch, false);
          } else {
            SFX.guard();
          }
          Renderer.spawnPickupEffect(run.playerX + 18, run.playerY - 46, '#ffe866', true);
          Renderer.spawnFloater(`우박 ${totalCnt}연속 완벽 방어! +${clearBonus}`, '#ffe866', run.playerX + 16, run.playerY - 72);
        }
        run.hailAttack = null;
      };

      if (hAtk.phase === 'warn') {
        hAtk.timer -= dt;
        hAtk.targetX = guardX;
        hAtk.targetY = guardY;
        const desiredSpawnX = Math.min(getSpawnRight() - 36, Math.max(run.playerX + 145, hAtk.startX || (guardX + 168)));
        hAtk.x += (desiredSpawnX - hAtk.x) * Math.min(1, dt * 6);
        if (hAtk.timer <= 0) {
          hAtk.phase = 'fall';
          hAtk.startX = hAtk.x;
          hAtk.startY = hAtk.y;
          const dx = hAtk.targetX - hAtk.x;
          const dy = hAtk.targetY - hAtk.y;
          const dist = Math.max(1, Math.hypot(dx, dy));
          const speedRamp = 1 + Math.min(0.24, ((hAtk.stoneIdx || 1) - 1) * 0.055);
          const spd = (390 + run.speed * 0.24) * speedRamp;
          hAtk.vx = (dx / dist) * spd;
          hAtk.vy = (dy / dist) * spd;
          hAtk.totalDist = dist;
          hAtk.progress = 0;
          hAtk.checked = false;
          SFX.hailDrop();
        }
      } else if (hAtk.phase === 'fall') {
        // Accelerate smoothly along down-left diagonal toward player's umbrella guard zone
        const accel = 1 + dt * 0.42;
        hAtk.vx *= accel;
        hAtk.vy *= accel;
        hAtk.x += hAtk.vx * dt;
        hAtk.y += hAtk.vy * dt;
        const toY = guardY - hAtk.y;
        if (hAtk.x > guardX + 18) {
          hAtk.y += toY * Math.min(1, dt * 2.4);
        }
        const remDist = Math.hypot(guardX - hAtk.x, guardY - hAtk.y);
        hAtk.progress = Math.max(0, Math.min(1, 1 - remDist / Math.max(40, hAtk.totalDist || 240)));

        if (!hAtk.checked && (remDist <= 30 || hAtk.x <= run.playerX + 20 || hAtk.y >= run.playerY - 22)) {
          hAtk.checked = true;
          const hitX = run.playerX + 18;
          const hitY = Math.max(70, run.playerY - 40);
          const aimDx = Math.max(24, (hAtk.startX || (hitX + 160)) - (run.playerX + 10));
          const aimDy = Math.min(-24, (hAtk.startY || 34) - hitY);
          const aimTilt = Math.max(0.46, Math.min(0.96, Math.atan2(aimDy, aimDx) + Math.PI / 2));
          const curIdx = hAtk.stoneIdx || 1;
          const totalCnt = hAtk.totalCount || 1;
          const seqTag = totalCnt > 1 ? ` (${curIdx}/${totalCnt})` : '';
          const hasMore = curIdx < totalCnt;
          run.hailEffects = run.hailEffects || [];

          if (run.feverTimer > 0 || run.speedBoostTimer > 0 || isPengiIceSlide) {
            const isFev = run.feverTimer > 0;
            if (!run.isTutorial) run.hailBlocks = (run.hailBlocks || 0) + 1;
            run.hailEffects.push({
              phase: 'deflected', x: hitX, y: hitY,
              vx: 250, vy: -260, deflectTimer: 0.52,
              impactTimer: 0.16, impactX: hitX, impactY: hitY
            });
            run.score += Math.round(200 * run.scoreMult);
            SFX.hailBlock();
            Renderer.spawnPickupEffect(hitX, hitY, isFev ? '#ffe866' : '#66f2ff', true);
            Renderer.spawnFloater(isFev ? `피버! 우박 격파${seqTag} +200` : (isPengiIceSlide ? `빙판 질주! 우박 격파${seqTag} +200` : `질주! 우박 격파${seqTag} +200`), isFev ? '#ffe866' : '#66f2ff', hitX, hitY - 16);
            spawnNextHailInVolley(hAtk, true);
          } else if (run.umbrellaOn && run.umbrellaParryTimer > 0) {
            const isPerfect = run.umbrellaParryTimer >= 1.1;
            const comboStepBonus = (curIdx - 1) * 35;
            const bonusPts = (isPerfect ? 220 : 160) + comboStepBonus;
            const feverGain = isPerfect ? 8 : 6;
            const twFevMult = (run.todayWeather && run.todayWeather.feverGainMult) ? run.todayWeather.feverGainMult : 1.0;
            if (!run.isTutorial) run.hailBlocks = (run.hailBlocks || 0) + 1;
            run.umbrellaHailBlockTimer = hasMore ? 0.30 : 0.56;
            run.umbrellaHailAimAngle = aimTilt;
            run.hailEffects.push({
              phase: 'deflected', x: hitX + 4, y: hitY - 4,
              vx: 270, vy: -275, deflectTimer: 0.52,
              impactTimer: 0.18, impactX: hitX + 4, impactY: hitY - 4
            });
            run.score += Math.round(bonusPts * run.scoreMult);
            run.feverCharge = Math.min(100, run.feverCharge + feverGain * twFevMult);
            if (run.feverCharge >= 100 && run.feverTimer <= 0) {
              activateFeverMode(ch, false);
            } else {
              SFX.hailBlock();
            }
            haptic(16);
            Renderer.spawnPickupEffect(hitX + 4, hitY - 4, '#6beeff', true);
            Renderer.spawnFloater(
              isPerfect ? `완벽 우박 방어!${seqTag} +${bonusPts}` : `우박 차단!${seqTag} +${bonusPts}`,
              '#6beeff',
              hitX,
              hitY - 18
            );
            spawnNextHailInVolley(hAtk, true);
          } else if (run.umbrellaOn) {
            // 미리 펴둔 오래된 우산은 코로나 구마스크와 동일하게 체력 피해 대신 우산이 접히며 방어!
            if (!run.isTutorial) run.hailBlocks = (run.hailBlocks || 0) + 1;
            run.umbrellaOn = false;
            run.umbrellaActiveTimer = 0;
            run.umbrellaParryTimer = 0;
            run.umbrellaHailBlockTimer = 0.28;
            run.umbrellaHailAimAngle = aimTilt;
            run.hailEffects.push({
              phase: 'deflected', x: hitX, y: hitY - 2,
              vx: 225, vy: -235, deflectTimer: 0.48,
              impactTimer: 0.16, impactX: hitX, impactY: hitY - 2
            });
            SFX.hailBlock();
            haptic(12);
            Renderer.spawnPickupEffect(hitX, hitY - 2, '#9beeff', false);
            Renderer.spawnFloater(`우산 방어${seqTag}! (낙하 시 새로 펼치면 보너스!)`, '#9beeff', hitX, hitY - 16);
            spawnNextHailInVolley(hAtk, true);
          } else if (run.shield) {
            if (!run.isTutorial) run.hailBlocks = (run.hailBlocks || 0) + 1;
            consumeShieldHit(`보호막 우박 방어${seqTag}! 잠시 무적!`);
            run.hailEffects.push({
              phase: 'deflected', x: hitX, y: hitY,
              vx: 240, vy: -250, deflectTimer: 0.5,
              impactTimer: 0.16, impactX: hitX, impactY: hitY
            });
            spawnNextHailInVolley(hAtk, true);
          } else if (run.isTutorial) {
            run.hitPoseTimer = 0.3;
            run.hitFlashTimer = 0.2;
            SFX.hit();
            Renderer.spawnPickupEffect(run.playerX + 8, run.playerY - 34, '#8be4ff', false);
            Renderer.spawnFloater('괜찮아요! 우박 타이밍 다시 한번!', '#ffe866', run.playerX + 14, run.playerY - 52);
            run.hailEffects.push({
              phase: 'impact', x: run.playerX + 8, y: run.playerY - 30,
              vx: 0, vy: 0, deflectTimer: 0.36,
              impactTimer: 0.36, impactX: run.playerX + 8, impactY: run.playerY - 30
            });
            run.hailAttack = null;
            if (run.tut) {
              run.tut.phase = 'intro';
              run.tut.timer = 0.7;
              run.tut.spawned = false;
              run.tut.waitAction = null;
              run.tut.hailBlockedCount = 0;
              updateTutorialHudUI();
            }
          } else {
            run.hp = Math.max(0, run.hp - 1);
            run.hitPoseTimer = 0.45;
            run.hitFlashTimer = 0.3;
            run.hitStopTimer = 0.055;
            run.squashX = 1.24;
            run.squashY = 0.78;
            run.dodgeCombo = 0;
            triggerCameraShake(7, 0.28);
            haptic(35);
            SFX.hit();
            run.lastHitCause = '겨울 하늘에서 떨어진 우박을 우산으로 막지 못해 쓰러졌습니다!';
            Renderer.spawnPickupEffect(run.playerX + 8, run.playerY - 34, '#8be4ff', false);
            Renderer.spawnFloater(`우박 적중${seqTag}! -1 HP (타이밍 우산!)`, '#7ae4ff', run.playerX + 10, run.playerY - 54);
            run.hailEffects.push({
              phase: 'impact', x: run.playerX + 8, y: run.playerY - 30,
              vx: 0, vy: 0, deflectTimer: 0.36,
              impactTimer: 0.36, impactX: run.playerX + 8, impactY: run.playerY - 30
            });
            spawnNextHailInVolley(hAtk, false);
          }
        } else if (hAtk.y > Renderer.GROUND_Y + 28 || hAtk.x < -70) {
          spawnNextHailInVolley(hAtk, false);
        }
      }
    } else if (!run.isTutorial && run.seasonId === 'winter' && !run.covidAttack && run.weatherEvent !== 'gust' && run.weatherEvent !== 'covid') {
      run.hailAttackCd -= dt;
      if (run.hailAttackCd <= 0) {
        const totalCount = 2 + Math.floor(Math.random() * 4); // Random 2..5 hailstones per volley!
        const warnDur = Math.max(1.55, 1.9 / Math.min(1.25, diff.weatherPaceMult));
        run.hailAttackCd = Math.max(6.0, (7.6 + Math.random() * 2.4) / Math.min(1.3, diff.weatherPaceMult));
        const guardX = run.playerX + 18;
        const guardY = Math.max(76, Math.min(Renderer.GROUND_Y - 26, run.playerY - 40));
        const spawnX = Math.min(getSpawnRight() - 36, Math.max(run.playerX + 150, guardX + 168));
        run.hailAttack = {
          phase: 'warn',
          timer: warnDur,
          maxTimer: warnDur,
          x: spawnX,
          y: 34,
          startX: spawnX,
          startY: 34,
          targetX: guardX,
          targetY: guardY,
          vx: 0,
          vy: 0,
          progress: 0,
          animT: 0,
          impactTimer: 0,
          checked: false,
          stoneIdx: 1,
          totalCount,
          blockedCount: 0
        };
        SFX.playWeatherCue('hail');
        showWeatherCenterAlert('hail', `우박 ${totalCount}연발!`);
      }
    } else {
      run.hailAttackCd = Math.min(run.hailAttackCd, 2.6);
    }

    // Non-blocking Live Running Opening Countdown: 2.0s smooth warmup -> live 3, 2, 1, GO! (Zero freeze, zero obstacles!)
    if (run.openingCd && run.openingCd.phase < 5 && el.runCountdownOverlay && el.rcdNum) {
      const oc = run.openingCd;
      const showLiveTick = (stepCls, text, playSfx) => {
        if (el.rcdLabel) el.rcdLabel.textContent = oc.label || '출발 준비!';
        el.runCountdownOverlay.className = `rcd-overlay is-live-running ${stepCls}`;
        el.rcdNum.textContent = text;
        el.rcdNum.classList.remove('pop');
        if (el.rcdRing) el.rcdRing.classList.remove('pop');
        void el.rcdNum.offsetWidth;
        el.rcdNum.classList.add('pop');
        if (el.rcdRing) el.rcdRing.classList.add('pop');
        if (typeof playSfx === 'function') {
          try { playSfx(); } catch {}
        }
      };
      if (oc.phase === 0 && run.elapsed >= 2.00) {
        oc.phase = 1;
        showLiveTick('step-3', '3', () => SFX.countdownTick(3));
      } else if (oc.phase === 1 && run.elapsed >= 2.70) {
        oc.phase = 2;
        showLiveTick('step-2', '2', () => SFX.countdownTick(2));
      } else if (oc.phase === 2 && run.elapsed >= 3.40) {
        oc.phase = 3;
        showLiveTick('step-1', '1', () => SFX.countdownTick(1));
      } else if (oc.phase === 3 && run.elapsed >= 4.10) {
        oc.phase = 4;
        showLiveTick('step-go', 'GO!', () => SFX.countdownGo());
        run.obstacleCd = Math.min(run.obstacleCd, 0.08);
      } else if (oc.phase === 4 && run.elapsed >= 4.62) {
        oc.phase = 5;
        if (!runCountdownActive) {
          el.runCountdownOverlay.className = 'rcd-overlay hidden';
        }
      }
    }

    // ---- SPAWN TIMERS ----
    if (!run.isTutorial) {
      run.obstacleCd -= dt;
      if (run.obstacleCd <= 0) {
        const waveRes = spawnObstacleWave();
        if (!waveRes || !waveRes.spawned) {
          run.obstacleCd = (waveRes && waveRes.retryCd) || 0.22;
        } else {
          const baseInterval = (run.weatherEvent === 'covid' ? 1.75 : 1.34) / diff.spawnRateMult;
          run.obstacleCd = Math.max(0.48, baseInterval + (Math.random() - 0.35) * 0.22) + (waveRes.extraCd || 0) * 0.68;
        }
      }

      run.itemCd -= dt;
      if (run.itemCd <= 0) {
        const placed = spawnUtilityPickup();
        run.itemCd = placed ? (3.8 + Math.random() * 1.9) : 0.55;
      }

      if (run.weatherEvent === 'flood') {
        run.featureCd -= dt;
        if (run.featureCd <= 0) {
          const placedPlat = spawnStreetFeature();
          run.featureCd = placedPlat ? (0.56 + Math.random() * 0.28) : 0.20;
        }
      }

      run.convStoreCd -= dt;
      if (run.convStoreCd <= 0) {
        const placedPad = spawnConvenienceStore();
        run.convStoreCd = placedPad ? (16.0 + Math.random() * 5.0) : 0.6;
      }
    }

    // ---- COLLECTIBLES & OBSTACLE COLLISIONS (FORGIVING TIGHT CORE HITBOXES) ----
    const pBox = {
      x: run.playerX - 5,
      y: run.sliding ? run.playerY - 11 : run.playerY - 28,
      w: 10,
      h: run.sliding ? 9 : 24
    };

    function addFeverCharge(amount) {
      if (run.feverTimer > 0) return;
      const feverMult = (run.todayWeather && run.todayWeather.feverGainMult) ? run.todayWeather.feverGainMult : 1.0;
      run.feverCharge = Math.min(100, run.feverCharge + amount * feverMult);
      if (run.feverCharge >= 100) {
        activateFeverMode(ch, true);
      }
    }

    const hasSuperMagnet = run.feverTimer > 0 || run.magnetTimer > 0;
    const twMagnetBonus = (run.todayWeather && run.todayWeather.magnetBonus) ? run.todayWeather.magnetBonus : 0;
    const magnetRadius = (hasSuperMagnet ? 145 : 24) + twMagnetBonus;

    for (let i = run.items.length - 1; i >= 0; i--) {
      const it = run.items[i];
      it.x -= run.speed * dt;

      const pcx = pBox.x + pBox.w / 2;
      const pcy = pBox.y + pBox.h / 2;
      const dist = Math.hypot(it.x - pcx, it.y - pcy);

      const isPullable = it.kind === 'coin' || it.kind === 'big_coin' || it.kind === 'star' || (hasSuperMagnet && it.kind.startsWith('chest_'));
      if (isPullable && dist < magnetRadius && dist > 16) {
        const pull = (hasSuperMagnet ? 420 : 230) * dt;
        it.x += ((pcx - it.x) / dist) * pull;
        it.y += ((pcy - it.y) / dist) * pull;
      }

      if (dist < 24) {
        run.items.splice(i, 1);
        if (it.kind === 'coin' || it.kind === 'big_coin') {
          const baseG = it.kind === 'big_coin' ? 3 : 1;
          const rawG = baseG * (run.goldMult || 1);
          run.goldFrac = (run.goldFrac || 0) + rawG;
          const gainedG = Math.max(1, Math.floor(run.goldFrac));
          run.goldFrac = Math.max(0, run.goldFrac - gainedG);
          const gainedS = Math.round((it.kind === 'big_coin' ? 120 : 30) * run.scoreMult);
          run.gold += gainedG;
          run.coinsCollected += it.kind === 'big_coin' ? 2 : 1;
          run.score += gainedS;
          addFeverCharge(it.kind === 'big_coin' ? 3.0 : 0.8);
          Renderer.spawnPickupEffect(it.x, it.y, '#ffe55c', it.kind === 'big_coin');
          if (it.kind === 'big_coin') {
            SFX.bigCoin();
            haptic(10);
            Renderer.spawnFloater(`+${gainedG}G!`, '#ffea59', it.x, it.y - 10);
          } else {
            SFX.coin(run.coinStreak);
            run.coinStreak = Math.min(6, (run.coinStreak || 0) + 1);
            run.coinStreakTimer = 0.65;
          }
        } else if (it.kind === 'star') {
          run.score += Math.round(160 * run.scoreMult);
          addFeverCharge(9);
          SFX.bigCoin();
          Renderer.spawnPickupEffect(it.x, it.y, '#ffe866', true);
          Renderer.spawnFloater('FEVER +9%!', '#ffe866', it.x, it.y - 10);
        } else if (it.kind === 'magnet') {
          run.magnetTimer = 6.0;
          run.itemPoseTimer = 0.45;
          SFX.magnet();
          Renderer.spawnPickupEffect(it.x, it.y, '#ff6e8a', true);
          Renderer.spawnFloater('자석 발동! (6초)', '#ff7d95', run.playerX + 12, run.playerY - 42);
        } else if (it.kind === 'speed_boost') {
          run.speedBoostTimer = Math.max(run.speedBoostTimer || 0, 4.0);
          run.speedBoostMax = Math.max(run.speedBoostMax || 4.0, run.speedBoostTimer);
          run.itemPoseTimer = 0.45;
          run.score += Math.round(140 * run.scoreMult);
          SFX.speedBoost();
          Renderer.spawnPickupEffect(it.x, it.y, '#59e8ff', true);
          Renderer.spawnFloater('스피드 부스트! (4초 무적 질주)', '#66f2ff', run.playerX + 16, run.playerY - 46);
        } else if (it.kind === 'shield_item') {
          run.shield = true;
          run.shieldFromBooster = false;
          run.shieldTimer = 4.5;
          run.shieldMaxTimer = 4.5;
          run.itemPoseTimer = 0.45;
          SFX.shieldUp();
          Renderer.spawnPickupEffect(it.x, it.y, '#7ad8ff', true);
          Renderer.spawnFloater('보호막 획득! (4.5초)', '#8ce2ff', run.playerX + 12, run.playerY - 44);
        } else if (it.kind === 'chest_wood' || it.kind === 'chest_silver' || it.kind === 'chest_gold' || it.kind === 'chest_diamond') {
          const tierId = it.kind.replace('chest_', '');
          const chestDef = DATA.CHESTS[tierId] || DATA.CHESTS.wood;
          save.chestBag = save.chestBag || { wood: 0, silver: 0, gold: 0, diamond: 0 };
          save.chestBag[tierId] = (save.chestBag[tierId] || 0) + 1;
          persistSave();
          const tierIco = '';
          const burstColor = chestDef.accent || '#ffd847';
          run.score += tierId === 'diamond' ? 400 : (tierId === 'gold' ? 300 : 200);
          addFeverCharge(tierId === 'diamond' ? 12 : 8);
          run.itemPoseTimer = 0.5;
          if (tierId === 'diamond' || tierId === 'gold') SFX.chestJackpot();
          else SFX.reward();
          haptic(tierId === 'diamond' ? 24 : 14);
          Renderer.spawnPickupEffect(it.x, it.y, burstColor, true);
          Renderer.spawnFloater(`${tierIco} ${chestDef.name} 보관함 저장!`, burstColor, it.x, it.y - 16);
        } else if (it.kind === 'chest') {
          const bonusG = Math.max(1, Math.round(6 * run.goldMult));
          run.gold += bonusG;
          run.coinsCollected += 4;
          run.score += 250;
          addFeverCharge(8);
          SFX.reward();
          Renderer.spawnPickupEffect(it.x, it.y, '#ffd847', true);
          Renderer.spawnFloater(`보물상자 +${bonusG}G!`, '#ffe55c', it.x, it.y - 14);
        } else if (it.kind === 'coffee') {
          // Energy drink / Iced Americano -> Score + FEVER + Heat cooling (NO HP healing!)
          const bonusSc = 120;
          const feverGain = 6;
          run.heatGauge = Math.max(0, run.heatGauge - 25);
          run.score += Math.round(bonusSc * run.scoreMult);
          addFeverCharge(feverGain);
          run.itemPoseTimer = 0.55;
          SFX.heal();
          Renderer.spawnPickupEffect(it.x, it.y, '#70f59b', true);
          Renderer.spawnFloater(
            `이온음료! +${bonusSc} · 피버+${feverGain}%`,
            '#70f59b',
            run.playerX + 10,
            run.playerY - 40
          );
        } else if (it.kind === 'umbrella_fever') {
          addFeverCharge(30);
          run.score += 180;
          run.itemPoseTimer = 0.55;
          SFX.bigCoin();
          Renderer.spawnPickupEffect(it.x, it.y, '#ffe55c', true);
          Renderer.spawnFloater('FEVER 부스트 +30%!', '#ffe55c', run.playerX + 12, run.playerY - 44);
        }
        continue;
      }

      if (it.x < -30) run.items.splice(i, 1);
    }

    for (let i = run.obstacles.length - 1; i >= 0; i--) {
      const ob = run.obstacles[i];

      // Special movement & telegraph for Summer Lightning and Winter Falling Icicle!
      if (ob.lane === 'lightning') {
        ob.x -= run.speed * 0.72 * dt;
        if (ob.strikeTimer > 0) {
          ob.strikeTimer -= dt;
          if (ob.strikeTimer <= 0 && !ob.thunderPlayed) {
            ob.thunderPlayed = true;
            SFX.thunder();
            triggerCameraShake(4.5, 0.16);
          }
        } else {
          ob.strikeActiveTimer -= dt;
          if (ob.strikeActiveTimer <= 0) {
            run.obstacles.splice(i, 1);
            continue;
          }
        }
      } else if (ob.lane === 'icicle') {
        ob.x -= run.speed * dt;
        if (!ob.falling && ob.x < getSpawnRight() - 56) {
          ob.falling = true;
        }
        if (ob.falling) {
          ob.vy = (ob.vy || 0) + (540 * Math.min(1.85, diff.extraObsSpeedMult)) * dt;
          ob.y = Math.min(Renderer.GROUND_Y - ob.h, ob.y + ob.vy * dt);
        }
      } else {
        ob.x -= (run.speed + ob.extraSpeed) * dt;
      }

      // Forgiving inset hitbox so grazing visual edges never causes unfair hits!
      const isHarmlessTelegraph = ob.lane === 'lightning' && ob.strikeTimer > 0;
      const padX = Math.round(ob.w * 0.28);
      const padTop = ob.lane === 'lightning' ? 24 : Math.round(ob.h * 0.34);
      const padBot = ob.lane === 'air' ? Math.round(ob.h * 0.10) : Math.round(ob.h * 0.16);
      const oBox = {
        x: ob.x + padX,
        y: ob.y + padTop,
        w: Math.max(8, ob.w - padX * 2),
        h: Math.max(8, ob.h - padTop - padBot)
      };

      // For higher slide-under aerial obstacles, standing upper-body hitbox still catches non-sliding players cleanly while sliding clears effortlessly!
      const hitPBox = (!run.sliding && ob.lane === 'air')
        ? { x: pBox.x, y: run.playerY - 44, w: pBox.w, h: 40 }
        : ((isPengiIceSlide && ob.lane !== 'air')
          ? { x: run.playerX - 6, y: run.playerY - 22, w: 22, h: 20 }
          : pBox);
      const overlap =
        !isHarmlessTelegraph &&
        hitPBox.x < oBox.x + oBox.w &&
        hitPBox.x + hitPBox.w > oBox.x &&
        hitPBox.y < oBox.y + oBox.h &&
        hitPBox.y + hitPBox.h > oBox.y;

      if (overlap) {
        if (run.feverTimer > 0 || run.speedBoostTimer > 0 || isPengiIceSlide) {
          run.obstacles.splice(i, 1);
          if (!run.isTutorial) run.smashedCount = (run.smashedCount || 0) + 1;
          const bonusPts = run.feverTimer > 0 ? 150 : (isPengiIceSlide ? 130 : 120);
          run.score += Math.round(bonusPts * run.scoreMult);
          SFX.guard();
          if (isPengiIceSlide && run.feverTimer <= 0) {
            triggerCameraShake(3.2, 0.11);
            haptic(10);
          }
          Renderer.spawnPickupEffect(
            ob.x + ob.w / 2,
            ob.y + ob.h / 2,
            run.feverTimer > 0 ? '#ffe866' : (isPengiIceSlide ? '#8cf4ff' : '#59e8ff'),
            isPengiIceSlide
          );
          Renderer.spawnFloater(
            run.feverTimer > 0 ? '돌파 +150!' : (isPengiIceSlide ? '빙판 파괴 +130!' : '스피드 돌파 +120!'),
            run.feverTimer > 0 ? '#ffe866' : (isPengiIceSlide ? '#8cf4ff' : '#6ef2ff'),
            ob.x,
            ob.y
          );
          continue;
        } else if (run.invulnTimer <= 0) {
          handleObstacleHit(ob, ch);
          if (run.isTutorial) break;
        }
      } else {
        // Clean Dodge Feedback & Sound when passing an obstacle unscathed!
        if (!ob.passed && ob.x + ob.w < pBox.x - 4) {
          ob.passed = true;
          run.dodgesTotal = (run.dodgesTotal || 0) + 1;
          run.dodgeCombo += 1;
          if (run.dodgeCombo > run.maxDodgeCombo) run.maxDodgeCombo = run.dodgeCombo;
          run.score += Math.round(15 * run.scoreMult);
          SFX.dodge();
          if (run.dodgeCombo > 0 && run.dodgeCombo % 5 === 0) {
            const comboBonus = Math.round(60 * run.scoreMult);
            run.score += comboBonus;
            Renderer.spawnFloater(`${run.dodgeCombo}연속 회피! +${comboBonus}`, '#9ef5ff', run.playerX + 12, run.playerY - 48);
          }
        }
        if (ch.nearMissShield && !ob.nearMissed && ob.x + ob.w < pBox.x) {
          ob.nearMissed = true;
          const vertDist = Math.min(Math.abs(pBox.y - (oBox.y + oBox.h)), Math.abs((pBox.y + pBox.h) - oBox.y));
          if (vertDist < 34) {
            run.nearMissGauge = (run.nearMissGauge || 0) + 1;
            if (run.nearMissGauge >= 5) {
              run.nearMissGauge = 0;
              run.shield = true;
              run.shieldFromBooster = false;
              run.shieldTimer = 4.5;
              run.shieldMaxTimer = 4.5;
              SFX.guard();
              Renderer.spawnPickupEffect(run.playerX + 12, run.playerY - 30, '#ffe27a', true);
              Renderer.spawnFloater('아슬아슬 보호막 발동! (4.5초)', '#ffe27a', run.playerX + 12, run.playerY - 48);
            } else {
              SFX.coin();
              Renderer.spawnFloater(`회피 게이지 ${run.nearMissGauge}/5`, '#ffe27a', run.playerX + 10, run.playerY - 44);
            }
          }
        }
      }

      if (ob.x + ob.w < -45) run.obstacles.splice(i, 1);
    }

    if (!run.isTutorial) {
      if (run.hp < (run.prevHp !== undefined ? run.prevHp : run.maxHp)) {
        run.tookDamage = true;
      }
      run.prevHp = run.hp;
      if (!run.tookDamage && (run.distanceM || 0) > (run.noHitDistM || 0)) {
        run.noHitDistM = run.distanceM || 0;
      }
    }

    if (run.hp <= 0) {
      updateRunHud(true);
      startDyingSequence();
      return;
    }

    updateRunHud(false, dt);
  }

  function startDyingSequence() {
    run.active = false;
    run.dying = true;
    run.dead = true;
    run.deathAnimTimer = 0.58;
    run.sliding = false;
    run.umbrellaOn = false;
    run.umbrellaParryTimer = 0;
    run.maskOn = false;
    run.maskParryTimer = 0;
    run.covidAttack = null;
    run.hailAttack = null;
    run.hailEffects = [];
    run.umbrellaHailBlockTimer = 0;
    releaseAllControlButtons();
    el.mudOverlay.classList.add('hidden');
    hideWeatherCenterAlert();
    if (el.runWeatherBar) el.runWeatherBar.classList.add('hidden');
    if (el.ctrlCenterOrbs) el.ctrlCenterOrbs.classList.add('hidden');
    el.runCanvasWrap.classList.remove('fever-active');
    SFX.setWeatherAmbient('clear');
    SFX.setAmbientPaused(false);
    SFX.setBgmMode(getLobbyBgmMode());
    SFX.fail();
    triggerCameraShake(8, 0.3);
  }

  function consumeShieldHit(msg = '보호막 방어! 잠시 무적') {
    if (!run || !run.shield) return false;
    run.shield = false;
    run.shieldFromBooster = false;
    run.shieldTimer = 0;
    run.invulnTimer = Math.max(run.invulnTimer || 0, 1.2);
    run.hitStopTimer = 0.04;
    SFX.guard();
    haptic(18);
    Renderer.spawnPickupEffect(run.playerX + 14, run.playerY - 30, '#82e2ff', true);
    Renderer.spawnFloater(msg, '#82e2ff', run.playerX + 12, run.playerY - 46);
    return true;
  }

  function handleObstacleHit(ob, ch) {
    if (run.isTutorial) {
      run.invulnTimer = 0.7;
      run.hitPoseTimer = 0.28;
      run.hitFlashTimer = 0.2;
      run.sliding = false;
      SFX.hit();
      Renderer.spawnFloater('괜찮아요! 다시 한번 해봐요!', '#ffe866', run.playerX + 14, run.playerY - 48);
      run.obstacles = [];
      run.items = [];
      if (run.tut) {
        run.tut.phase = 'intro';
        run.tut.timer = 0.72;
        run.tut.spawned = false;
        run.tut.waitAction = null;
        run.tut.autoSlideTimer = 0;
        run.tut.didFirstJump = false;
        run.tut.didSecondJump = false;
        updateTutorialHudUI();
      }
      return;
    }

    if (run.shield) {
      consumeShieldHit('보호막 방어! 잠시 무적!');
      return;
    }

    // Every obstacle hit deducts 1 heart (no score deduction!)
    run.hp = Math.max(0, run.hp - 1);
    run.tookDamage = true;
    run.invulnTimer = 1.5;
    run.hitPoseTimer = 0.45;
    run.hitFlashTimer = 0.3;
    run.hitStopTimer = 0.055;
    run.squashX = 1.24;
    run.squashY = 0.78;
    run.dodgeCombo = 0;
    run.nearMissGauge = 0;
    triggerCameraShake(7, 0.28);
    haptic(35);

    const seasonName = (DATA.SEASONS[run.seasonIdx] && DATA.SEASONS[run.seasonIdx].name) || '봄';
    if (run.weatherEvent === 'ice_road') {
      run.lastHitCause = `${run.year}년 차 겨울 빙판에서 미끄러져 '${ob.name}'에 부딪혔습니다!`;
    } else {
      run.lastHitCause = `${run.year}년 차 ${seasonName}, '${ob.name}'에 부딪혀 쓰러졌습니다!`;
    }

    SFX.hit();
    Renderer.spawnFloater('-1 HP', '#ff5c5c', run.playerX, run.playerY - 44);
  }

  // ===================== DIRTY-CHECKED & THROTTLED HUD UPDATER (ZERO 60FPS DOM THRASHING!) =====================
  let hudCache = {};
  let hudSlowAccum = 0;

  function resetHudCache() {
    hudCache = {};
    hudSlowAccum = 1;
  }

  function hudText(key, node, val) {
    if (!node || hudCache[key] === val) return;
    hudCache[key] = val;
    node.textContent = val;
  }

  function hudHtml(key, node, rawKey, htmlStr) {
    if (!node || hudCache[key] === rawKey) return;
    hudCache[key] = rawKey;
    node.innerHTML = htmlStr;
  }

  function hudWidth(key, node, val) {
    if (!node || hudCache[key] === val) return;
    hudCache[key] = val;
    node.style.width = val;
  }

  function hudClass(key, node, val) {
    if (!node || hudCache[key] === val) return;
    hudCache[key] = val;
    node.className = val;
  }

  function hudToggle(key, node, cls, on) {
    const b = Boolean(on);
    if (!node || hudCache[key] === b) return;
    hudCache[key] = b;
    node.classList.toggle(cls, b);
  }

  function updateRunHud(force = false, dt = 0.016) {
    if (!run) return;
    hudSlowAccum += dt;
    const doSlow = force || hudSlowAccum >= 0.065;
    if (doSlow) hudSlowAccum = 0;

    const ch = getCharDef(run.charId);
    const diff = DATA.getYearDifficulty(run.year, run.elapsed);
    const seasonObj = DATA.SEASONS[run.seasonIdx] || DATA.SEASONS[0];

    const isTodayWeather = run.gameMode === 'today_weather' && Boolean(run.todayWeather);
    const isCompRun = run.gameMode === 'competitive' && Boolean(run.compMatch);
    if (isCompRun) {
      hudText('yr', el.runYearNum, run.spectatingAlly ? '관전' : (run.compMatch.compMode === '2v2' ? '2v2' : '1v1'));
      hudClass('yrCls', el.runYearNum, 'portrait-yr-badge yr-comp');
    } else if (isTodayWeather) {
      hudText('yr', el.runYearNum, 'LIVE');
      hudClass('yrCls', el.runYearNum, 'portrait-yr-badge yr-live');
    } else {
      hudText('yr', el.runYearNum, `${run.year}Y`);
      const yrTier = run.year >= 4 ? 'yr-4' : (run.year === 3 ? 'yr-3' : (run.year === 2 ? 'yr-2' : 'yr-1'));
      hudClass('yrCls', el.runYearNum, `portrait-yr-badge ${yrTier}`);
    }
    hudToggle('seasonBarHide', el.runSeasonExpWrap, 'hidden', isTodayWeather || Boolean(run.isTutorial));
    if (doSlow) {
      let seasonLbl;
      if (run.isTutorial) {
        seasonLbl = '실전 튜토리얼';
      } else if (isCompRun) {
        seasonLbl = `경쟁전 · ${seasonObj.name} · ×${diff.speedMult.toFixed(2)}`;
      } else if (isTodayWeather) {
        const snap = run.todayWeather.snapshot;
        seasonLbl = `${snap.cityName} ${Math.round(snap.tempC)}°C · ${run.todayWeather.desc.label} · ×${diff.speedMult.toFixed(2)}`;
      } else {
        seasonLbl = `${run.year}년 차 ${seasonObj.name} · ×${diff.speedMult.toFixed(2)}`;
      }
      hudText('seasonLbl', el.runSeasonLabel, seasonLbl);
      const scoreInt = Math.floor(run.score);
      const scoreKey = `${run.distanceM}|${scoreInt}`;
      if (hudCache._scoreKey !== scoreKey) {
        hudCache._scoreKey = scoreKey;
        el.runScoreText.innerHTML = `<span class="bs-score-dist">${run.distanceM.toLocaleString('ko-KR')}m</span><span class="bs-score-sep" aria-hidden="true"></span><span class="bs-score-pts">${scoreInt.toLocaleString('ko-KR')}점</span>`;
      }
    }
    if (hudCache._gold !== run.gold) {
      hudCache._gold = run.gold;
      el.runGoldText.textContent = run.gold.toLocaleString('ko-KR');
    }

    // Exact Heart-Based HP Rendering (instant on hit!)
    const curHp = Math.max(0, Math.round(run.hp));
    const maxHp = Math.max(1, Math.round(run.maxHp));
    const heartKey = `${curHp}/${maxHp}`;
    if (run.lastHeartKey !== heartKey) {
      run.lastHeartKey = heartKey;
      el.runHearts.classList.toggle('compact', maxHp >= 7);
      let heartHtml = '';
      for (let i = 0; i < maxHp; i++) {
        heartHtml += uiIcon('heart', 'heart', i < curHp ? 'heart-unit' : 'heart-unit empty');
      }
      el.runHearts.innerHTML = heartHtml;
    }

    // Rainbow FEVER & Year Progress Gauges (throttled ~15Hz to skip per-frame layout reflow!)
    if (doSlow) {
      const feverPct = Math.max(0, Math.min(100, run.feverCharge));
      hudWidth('fevW', el.runFeverFill, `${feverPct.toFixed(1)}%`);
      hudText(
        'fevT',
        el.runFeverText,
        run.feverTimer > 0 ? `FEVER! ${run.feverTimer.toFixed(1)}s` : `FEVER ${Math.floor(feverPct)}%`
      );
      if (!isTodayWeather) {
        const yearPct = ((run.elapsed % DATA.YEAR_DURATION) / DATA.YEAR_DURATION) * 100;
        hudWidth('yrW', el.runYearFill, `${yearPct.toFixed(1)}%`);
      }
    }

    // Colored Screen-Edge Vignette + Minimal Non-Duplicate Action Chip (No long competing prose!)
    const rainLimit = Math.max(1.8, (run.weatherEvent === 'flood' ? 4.0 : 3.0) - diff.exposureGracePenalty) + (ch.rainGraceBonus || 0);
    const dustLimit = Math.max(1.8, 3.0 - diff.exposureGracePenalty);
    const gustLimit = Math.max(1.8, 2.8 - diff.exposureGracePenalty);

    const activeEv = run.weatherEvent || 'clear';
    const twHazHud = (run.todayWeather && run.todayWeather.hazards && !(run.clearSkyTimer > 0)) ? run.todayWeather.hazards : null;
    const incomingEv = (run.pendingWeather && run.pendingWeather !== 'clear') ? run.pendingWeather : null;
    const dashInvuln = run.feverTimer > 0 || run.speedBoostTimer > 0;
    const covidUrgent = Boolean(
      run.covidAttack &&
      (run.covidAttack.phase === 'warn' || run.covidAttack.phase === 'charge') &&
      !run.covidAttack.checked &&
      !dashInvuln
    );
    const hailUrgent = Boolean(
      run.hailAttack &&
      (run.hailAttack.phase === 'warn' || run.hailAttack.phase === 'fall') &&
      !run.hailAttack.checked &&
      !dashInvuln
    );
    const hasAlwaysMask = Boolean(ch && ch.alwaysMask && !run.isTutorial);
    const needCovidMask = covidUrgent && !hasAlwaysMask && !(run.maskOn && run.maskParryTimer > 0);
    const needHailUmb = hailUrgent && !(run.umbrellaOn && run.umbrellaParryTimer > 0);
    const needFoldUmb = activeEv === 'gust' && run.umbrellaOn && !dashInvuln;
    const hudRainNow = activeEv === 'rain' || activeEv === 'flood' || Boolean(twHazHud && (twHazHud.rainActive || twHazHud.floodActive));
    const hudHeatNow = activeEv === 'heat' || Boolean(twHazHud && twHazHud.heatActive);
    const hudDustNow = activeEv === 'dust' || Boolean(twHazHud && twHazHud.dustActive);
    const needOpenUmb = needHailUmb || ((hudRainNow || hudHeatNow) && !run.umbrellaOn && !dashInvuln);
    const needOpenMask = !hasAlwaysMask && hudDustNow && !run.maskOn && !dashInvuln;

    // 1. Colored Screen-Edge Vignette (instant peripheral weather cue!)
    if (el.weatherEdgeVignette) {
      const vigEv = covidUrgent ? 'covid_rush' : (hailUrgent ? 'hail' : (activeEv !== 'clear' ? activeEv : ''));
      const vigUrgent = needCovidMask || needHailUmb || needFoldUmb || needOpenUmb || needOpenMask || (activeEv === 'heat' && run.heatGauge >= 60);
      const vigCls = vigEv
        ? `weather-edge-vignette ev-${vigEv}${vigUrgent ? ' urgent' : ''}`
        : 'weather-edge-vignette hidden';
      hudClass('wVigCls', el.weatherEdgeVignette, vigCls);
    }

    // 2. Compact Top Action Timer Chip (hidden while center icon alert is flashing — zero duplication!)
    if (el.runWeatherBar) {
      let chipBadge = '';
      let chipTimer = '';
      let chipUrgent = false;

      if (covidUrgent) {
        chipBadge = needCovidMask ? '코로나 돌진' : `${uiIcon('check', 'sm')} 차단 완료`;
        chipTimer = needCovidMask
          ? (run.covidAttack.phase === 'warn' ? `${Math.max(0, run.covidAttack.timer).toFixed(1)}s` : 'NOW!')
          : '';
        chipUrgent = needCovidMask;
      } else if (hailUrgent) {
        const hIdx = (run.hailAttack && run.hailAttack.stoneIdx) || 1;
        const hTot = (run.hailAttack && run.hailAttack.totalCount) || 1;
        const hSeq = hTot > 1 ? ` ${hIdx}/${hTot}` : '';
        chipBadge = needHailUmb ? `우박${hSeq}` : `${uiIcon('check', 'sm')} 우박 방어${hSeq}`;
        chipTimer = needHailUmb
          ? (run.hailAttack.phase === 'warn' ? `${Math.max(0, run.hailAttack.timer).toFixed(1)}s` : 'NOW!')
          : '';
        chipUrgent = needHailUmb;
      } else if (needFoldUmb) {
        const rem = Math.max(0, gustLimit - (run.gustExposeTimer || 0));
        chipBadge = '강풍';
        chipTimer = `${rem.toFixed(1)}s`;
        chipUrgent = true;
      } else if (activeEv === 'flood' && (run.floodExposeTimer || 0) > 0.12) {
        const floodLim = run.floodExposeLimit || 2.4;
        const rem = Math.max(0, floodLim - (run.floodExposeTimer || 0));
        chipBadge = '침수';
        chipTimer = `${rem.toFixed(1)}s`;
        chipUrgent = rem <= 1.1;
      } else if (needOpenUmb && hudRainNow) {
        const rem = Math.max(0, rainLimit - (run.rainExposeTimer || 0));
        chipBadge = activeEv === 'flood' ? '침수' : '폭우';
        chipTimer = `${rem.toFixed(1)}s`;
        chipUrgent = rem <= 1.4;
      } else if (needOpenMask) {
        const rem = Math.max(0, dustLimit - (run.dustExposeTimer || 0));
        chipBadge = '황사';
        chipTimer = `${rem.toFixed(1)}s`;
        chipUrgent = rem <= 1.4;
      } else if (hudHeatNow && !run.umbrellaOn) {
        chipBadge = '폭염';
        chipTimer = `${Math.round(run.heatGauge)}%`;
        chipUrgent = run.heatGauge >= 60;
      } else if (run.heatGauge > 15 && !run.umbrellaOn) {
        chipBadge = '폭염';
        chipTimer = `${Math.round(run.heatGauge)}%`;
        chipUrgent = run.heatGauge >= 75;
      } else if (incomingEv && activeEv === 'clear') {
        const nextMeta = WEATHER_ALERT_META[incomingEv];
        const sec = Math.max(0.1, run.weatherPrepTimer || 0).toFixed(1);
        chipBadge = nextMeta ? nextMeta.title : '기상 주의';
        chipTimer = `${sec}s`;
      }

      if ((weatherAlertActive || chipUrgent) && runBannerActive) {
        runBannerActive = false;
        if (el.runBanner) el.runBanner.classList.add('hidden');
      }
      const showChip = !run.isTutorial && Boolean(chipBadge) && !weatherAlertActive && (!runBannerActive || chipUrgent);
      const barJustShown = showChip && hudCache.wBarHide !== false;
      hudToggle('wBarHide', el.runWeatherBar, 'hidden', !showChip);
      hudToggle('wBarUrg', el.runWeatherBar, 'urgent-danger', chipUrgent);
      if (showChip && (barJustShown || doSlow || covidUrgent || hailUrgent || needFoldUmb || hudCache.wBadge !== chipBadge)) {
        hudHtml('wBadge', el.weatherStatusBadge, chipBadge, chipBadge);
        hudToggle('fcHide', el.fcHeatPill, 'hidden', !chipTimer);
        hudToggle('fcUrg', el.fcHeatPill, 'urgent', chipUrgent);
        if (chipTimer) hudText('fcTxt', el.fcHeatPill, chipTimer);
      }
    }

    // Muddy Water Splash Blindness Overlay
    if (run.mudBlindTimer > 0) {
      hudToggle('mudHide', el.mudOverlay, 'hidden', false);
      if (doSlow) {
        const op = Math.min(1, run.mudBlindTimer / 1.0).toFixed(2);
        if (hudCache.mudOp !== op) {
          hudCache.mudOp = op;
          el.mudOverlay.style.opacity = op;
        }
      }
    } else {
      hudToggle('mudHide', el.mudOverlay, 'hidden', true);
    }

    // Umbrella & Mask Toggle Buttons
    const umbBroken = run.umbrellaBrokenTimer > 0;
    const umbParryReady = hailUrgent && run.umbrellaOn && run.umbrellaParryTimer > 0;
    const hailSeqSig = hailUrgent && run.hailAttack ? `${run.hailAttack.stoneIdx || 1}/${run.hailAttack.totalCount || 1}` : '';
    hudToggle('umbOn', el.btnToggleUmbrella, 'on', run.umbrellaOn);
    hudToggle('umbBrk', el.btnToggleUmbrella, 'broken', umbBroken);
    hudToggle('umbFold', el.btnToggleUmbrella, 'urgent-fold', needFoldUmb || (needHailUmb && !umbBroken));
    hudToggle('umbOpen', el.btnToggleUmbrella, 'urgent-open', !needFoldUmb && !needHailUmb && needOpenUmb && !umbBroken);
    if (doSlow || hudCache._umbStateSig !== `${umbBroken}|${needFoldUmb}|${needHailUmb}|${umbParryReady}|${hailSeqSig}|${run.umbrellaOn}|${needOpenUmb}`) {
      hudCache._umbStateSig = `${umbBroken}|${needFoldUmb}|${needHailUmb}|${umbParryReady}|${hailSeqSig}|${run.umbrellaOn}|${needOpenUmb}`;
      if (umbBroken) {
        const umbBrkRatio = run.umbrellaBrokenTimer / UMBRELLA_BROKEN_CD;
        hudText('umbSt', el.gearUmbrellaState, `파손 ${Math.ceil(run.umbrellaBrokenTimer)}s`);
        hudWidth('umbBar', el.gearUmbrellaBar, `${(umbBrkRatio * 100).toFixed(1)}%`);
      } else if (needFoldUmb) {
        const rem = Math.max(0, gustLimit - (run.gustExposeTimer || 0));
        hudText('umbSt', el.gearUmbrellaState, `접기! ${rem.toFixed(1)}s`);
        hudWidth('umbBar', el.gearUmbrellaBar, `${Math.min(100, ((run.gustExposeTimer || 0) / gustLimit) * 100).toFixed(1)}%`);
      } else if (needHailUmb) {
        hudText('umbSt', el.gearUmbrellaState, hailSeqSig ? `타이밍 ${hailSeqSig}` : '타이밍!');
        hudWidth('umbBar', el.gearUmbrellaBar, '100%');
      } else if (umbParryReady) {
        const ratio = run.umbrellaActiveTimer / GEAR_DURATION;
        hudText('umbSt', el.gearUmbrellaState, hailSeqSig ? `방어 ${hailSeqSig}` : '방어 ON');
        hudWidth('umbBar', el.gearUmbrellaBar, `${(ratio * 100).toFixed(1)}%`);
      } else if (run.umbrellaOn) {
        const ratio = run.umbrellaActiveTimer / GEAR_DURATION;
        hudText('umbSt', el.gearUmbrellaState, `${run.umbrellaActiveTimer.toFixed(1)}s`);
        hudWidth('umbBar', el.gearUmbrellaBar, `${(ratio * 100).toFixed(1)}%`);
      } else {
        hudText('umbSt', el.gearUmbrellaState, '우산');
        hudWidth('umbBar', el.gearUmbrellaBar, '0%');
      }
    }

    hudToggle('mskOn', el.btnToggleMask, 'on', run.maskOn);
    hudToggle('mskFold', el.btnToggleMask, 'urgent-fold', needCovidMask);
    hudToggle('mskOpen', el.btnToggleMask, 'urgent-open', !needCovidMask && needOpenMask);
    const mskParryReady = covidUrgent && run.maskOn && run.maskParryTimer > 0;
    if (doSlow || hudCache._mskStateSig !== `${needCovidMask}|${mskParryReady}|${run.maskOn}|${needOpenMask}`) {
      hudCache._mskStateSig = `${needCovidMask}|${mskParryReady}|${run.maskOn}|${needOpenMask}`;
      if (needCovidMask) {
        hudText('mskSt', el.gearMaskState, '타이밍!');
        hudWidth('mskBar', el.gearMaskBar, '100%');
      } else if (mskParryReady) {
        const ratio = run.maskActiveTimer / GEAR_DURATION;
        hudText('mskSt', el.gearMaskState, '차단 ON');
        hudWidth('mskBar', el.gearMaskBar, `${(ratio * 100).toFixed(1)}%`);
      } else if (run.maskOn) {
        const ratio = run.maskActiveTimer / GEAR_DURATION;
        hudText('mskSt', el.gearMaskState, `${run.maskActiveTimer.toFixed(1)}s`);
        hudWidth('mskBar', el.gearMaskBar, `${(ratio * 100).toFixed(1)}%`);
      } else {
        hudText('mskSt', el.gearMaskState, '마스크');
        hudWidth('mskBar', el.gearMaskBar, '0%');
      }
    }

    // Live 1v1 / 2v2 Competitive Race HUD (Top-Right Compact Scoreboard)
    if (run.compMatch && el.compRunHud) {
      hudToggle('compHudHide', el.compRunHud, 'hidden', false);
      if (doSlow) {
        const cm = run.compMatch;
        const is2v2 = cm.compMode === '2v2';
        const myTeam = Number(cm.myTeam) === 1 ? 1 : 0;
        const remSec = Math.max(0, Math.ceil((cm.duration || 60) - (run.elapsed || 0)));
        hudText('compTmr', el.compRunTimer, `${remSec}s`);
        hudToggle('compTmrUrg', el.compRunTimer, 'urgent', remSec <= 10);

        const list = (cm.participants || []).slice();
        if (is2v2) {
          const allies = list.filter((p) => (Number(p.team) === 1 ? 1 : 0) === myTeam);
          const enemies = list.filter((p) => (Number(p.team) === 1 ? 1 : 0) !== myTeam);
          const allySum = allies.reduce((acc, p) => acc + Math.floor(p.score || 0), 0);
          const enemySum = enemies.reduce((acc, p) => acc + Math.floor(p.score || 0), 0);
          const stateLbl = allySum > enemySum ? '2대2 우세' : (allySum < enemySum ? '2대2 열세' : '2대2 동점');
          hudText('compRk', el.compRunRank, stateLbl);
          hudClass('compRkCls', el.compRunRank, `comp-run-rank${allySum >= enemySum ? ' top1' : ''}`);

          if (run.spectatingAlly && el.compSpectateHud) {
            const specP = list.find((p) => p.uid === run.spectateAllyUid);
            const specSc = Math.floor((specP && specP.score) || 0);
            if (el.compSpecTitle) {
              hudText('specT', el.compSpecTitle, `팀원 ${run.spectateAllyNick || '팀원'} 관전 중 (${specSc.toLocaleString('ko-KR')}점)`);
            }
            if (el.compSpecSub) {
              hudText('specS', el.compSpecSub, `우리팀 합산 ${allySum.toLocaleString('ko-KR')}점 VS 상대팀 ${enemySum.toLocaleString('ko-KR')}점 · ${remSec}s`);
            }
          }

          allies.sort((a, b) => (a.isMe ? -1 : (b.isMe ? 1 : (b.score - a.score))));
          enemies.sort((a, b) => (b.score - a.score));
          const ordered = [...allies, ...enemies];
          const rowKey = `2v2|${Math.floor(allySum / 10)}|${Math.floor(enemySum / 10)}|` + ordered.map((p) => `${p.uid}:${Math.floor((p.score || 0) / 10)}`).join('|');
          if (hudCache.compRowsKey !== rowKey && el.compRunRows) {
            hudCache.compRowsKey = rowKey;
            const teamBarHtml = `
              <div class="comp-run-team-bar">
                <span class="team-ally">우리팀 ${allySum.toLocaleString('ko-KR')}</span>
                <span class="team-vs">VS</span>
                <span class="team-enemy">상대팀 ${enemySum.toLocaleString('ko-KR')}</span>
              </div>
            `;
            const rowsHtml = ordered.map((p) => {
              const isAlly = (Number(p.team) === 1 ? 1 : 0) === myTeam;
              const tag = p.isMe ? '나' : (isAlly ? '팀' : '적');
              return `
                <div class="comp-run-row${p.isMe ? ' me' : ''} ${isAlly ? 'ally-row' : 'enemy-row'}">
                  <span class="cr-rk">${tag}</span>
                  <span class="cr-nm">${escapeNickHtml(p.nickname)}</span>
                  <span class="cr-sc">${Math.floor(p.score || 0).toLocaleString('ko-KR')}</span>
                </div>
              `;
            }).join('');
            el.compRunRows.innerHTML = teamBarHtml + rowsHtml;
          }
        } else {
          const sorted = list.sort((a, b) => (b.score - a.score) || (a.isMe ? -1 : (b.isMe ? 1 : 0)));
          const meP = sorted.find((p) => p.isMe);
          const oppP = sorted.find((p) => !p.isMe);
          const mySc = Math.floor((meP && meP.score) || 0);
          const oppSc = Math.floor((oppP && oppP.score) || 0);
          const stateLbl = mySc > oppSc ? '1대1 우세' : (mySc < oppSc ? '1대1 열세' : '1대1 동점');
          hudText('compRk', el.compRunRank, stateLbl);
          hudClass('compRkCls', el.compRunRank, `comp-run-rank${mySc >= oppSc ? ' top1' : ''}`);

          const rowKey = `1v1|` + sorted.map((p) => `${p.uid}:${Math.floor((p.score || 0) / 10)}`).join('|');
          if (hudCache.compRowsKey !== rowKey && el.compRunRows) {
            hudCache.compRowsKey = rowKey;
            el.compRunRows.innerHTML = sorted.map((p) => `
              <div class="comp-run-row${p.isMe ? ' me ally-row' : ' enemy-row'}">
                <span class="cr-rk">${p.isMe ? '나' : '상대'}</span>
                <span class="cr-nm">${escapeNickHtml(p.nickname)}</span>
                <span class="cr-sc">${Math.floor(p.score || 0).toLocaleString('ko-KR')}</span>
              </div>
            `).join('');
          }
        }
      }
    } else if (el.compRunHud) {
      hudToggle('compHudHide', el.compRunHud, 'hidden', true);
    }

    // Dynamic Active-Only Bottom Buff Bar with Live Remaining-Time Gauges (hidden when no buff is active!)
    const fevActive = run.feverTimer > 0;
    const spdActive = run.speedBoostTimer > 0;
    const magActive = run.magnetTimer > 0 || fevActive;
    const shdActive = Boolean(run.shield);
    const anyBuff = fevActive || spdActive || magActive || shdActive;

    hudToggle('orbsHide', el.ctrlCenterOrbs, 'hidden', !anyBuff);
    hudToggle('orbFev', el.orbUiFever, 'active', fevActive);
    hudToggle('orbSpd', el.orbUiSpeed, 'active', spdActive);
    hudToggle('orbMag', el.orbUiMagnet, 'active', magActive);
    hudToggle('orbShd', el.orbUiShield, 'active', shdActive);
    if (anyBuff && doSlow) {
      if (fevActive) {
        hudWidth('orbBarFev', el.orbBarFever, `${Math.max(0, Math.min(100, (run.feverTimer / FEVER_DURATION) * 100)).toFixed(1)}%`);
      }
      if (spdActive) {
        hudWidth('orbBarSpd', el.orbBarSpeed, `${Math.max(0, Math.min(100, (run.speedBoostTimer / (run.speedBoostMax || 4.0)) * 100)).toFixed(1)}%`);
      }
      if (magActive) {
        const magPct = Math.max(
          run.magnetTimer > 0 ? (run.magnetTimer / 6.0) * 100 : 0,
          fevActive ? (run.feverTimer / FEVER_DURATION) * 100 : 0
        );
        hudWidth('orbBarMag', el.orbBarMagnet, `${Math.max(0, Math.min(100, magPct)).toFixed(1)}%`);
      }
      if (shdActive) {
        const shdPct = (!run.shieldFromBooster && run.shieldTimer > 0)
          ? Math.max(0, Math.min(100, (run.shieldTimer / (run.shieldMaxTimer || 4.5)) * 100))
          : 100;
        hudWidth('orbBarShd', el.orbBarShield, `${shdPct.toFixed(1)}%`);
      }
    }
    hudToggle('wrapFev', el.runCanvasWrap, 'fever-active', fevActive);
    const targetBgm = fevActive ? 'fever' : 'run';
    if (hudCache.bgmMode !== targetBgm) {
      hudCache.bgmMode = targetBgm;
      SFX.setBgmMode(targetBgm);
    }
  }

  function finishRunGameOver() {
    // In 2v2 Competitive: if I die before the match ends while my teammate is STILL running, seamlessly enter Live Teammate Spectate Mode!
    if (run && run.gameMode === 'competitive' && run.compMatch && run.compMatch.compMode === '2v2' && !run.spectatingAlly && !run.compMatch.finished) {
      const cm = run.compMatch;
      const myTeam = Number(cm.myTeam) === 1 ? 1 : 0;
      const remSec = Math.max(0, (cm.duration || 60) - (run.elapsed || 0));
      const aliveAlly = (cm.participants || []).find((p) => p && !p.isMe && (Number(p.team) === 1 ? 1 : 0) === myTeam && !p.finished);
      if (remSec > 1.2 && aliveAlly) {
        enterCompAllySpectate(aliveAlly);
        return;
      }
    }

    run.active = false;
    run.dying = false;
    run.dead = true;
    run.spectatingAlly = false;
    cancelRunCountdown();
    releaseAllControlButtons();
    el.mudOverlay.classList.add('hidden');
    hideWeatherCenterAlert();
    if (el.runWeatherBar) el.runWeatherBar.classList.add('hidden');
    if (el.ctrlCenterOrbs) el.ctrlCenterOrbs.classList.add('hidden');
    if (el.compRunHud) el.compRunHud.classList.add('hidden');
    if (el.compSpectateHud) el.compSpectateHud.classList.add('hidden');
    if (el.mobileControls) el.mobileControls.classList.remove('hidden');
    el.runCanvasWrap.classList.remove('fever-active');
    SFX.setWeatherAmbient('clear');
    SFX.setAmbientPaused(false);
    SFX.setBgmMode(getLobbyBgmMode());

    ensureTodayMissions();
    commitRunMissionProgress();

    const finalScore = Math.floor(run.score);
    const finalDist = run.distanceM || 0;
    const distGoldBonus = Math.floor((run.elapsed || 0) * 0.42);
    const totalGoldEarned = run.gold + distGoldBonus;

    // 8-Player Competitive Trophy Race Settlement!
    if (run.gameMode === 'competitive' && run.compMatch) {
      settleCompetitiveMatch(finalScore, totalGoldEarned);
      return;
    }

    const isTodayWeatherRun = run.gameMode === 'today_weather';
    const prevBest = save.bestScore || 0;
    const isOverallNewBest = !isTodayWeatherRun && finalScore > prevBest;
    if (isOverallNewBest) save.bestScore = finalScore;
    if (!isTodayWeatherRun && finalDist > (save.bestDistanceM || 0)) save.bestDistanceM = finalDist;
    if (!isTodayWeatherRun && run.year > save.bestYear) save.bestYear = run.year;
    save.totalCoinsEver = (save.totalCoinsEver || 0) + (run.coinsCollected || 0);
    if ((run.maxDodgeCombo || 0) > (save.maxDodgeComboEver || 0)) {
      save.maxDodgeComboEver = run.maxDodgeCombo;
    }
    save.gold += totalGoldEarned;
    save.playCount += 1;

    // Split Online Ranking Submission: 일반모드 (주간) vs 오늘의 날씨모드 (일간)
    let displayBest = save.bestScore || 0;
    let displayNewBest = isOverallNewBest;
    if (isTodayWeatherRun) {
      ensureDailyWeatherRankToday();
      const prevDailyBest = (save.dailyWeatherRank && save.dailyWeatherRank.bestScore) || 0;
      displayNewBest = finalScore > prevDailyBest;
      if (displayNewBest) {
        const snap = run.todayWeather && run.todayWeather.snapshot;
        const desc = run.todayWeather && run.todayWeather.desc;
        save.dailyWeatherRank.bestScore = finalScore;
        save.dailyWeatherRank.bestDist = finalDist;
        save.dailyWeatherRank.bestYear = run.year || 1;
        save.dailyWeatherRank.cityName = snap ? snap.cityName : '서울';
        save.dailyWeatherRank.weatherTag = (snap && desc) ? `${snap.cityName} ${desc.icon}${Math.round(snap.tempC)}°C` : '서울';
      }
      displayBest = save.dailyWeatherRank.bestScore || finalScore;
    } else {
      ensureWeeklyRankCurrentWeek();
      if (finalScore > (save.weeklyRank.bestScore || 0)) {
        save.weeklyRank.bestScore = finalScore;
        save.weeklyRank.bestDist = finalDist;
        save.weeklyRank.bestYear = run.year || 1;
      }
    }

    // Normal Play Wood Chest Acquisition Path: 400m+ grants 1 Wood Chest into Vault (up to 3/day)
    let gotWoodChest = false;
    if (finalDist >= 400 && (save.dailyWoodChestDrops.count || 0) < 3) {
      save.dailyWoodChestDrops.count = (save.dailyWoodChestDrops.count || 0) + 1;
      save.chestBag.wood = (save.chestBag.wood || 0) + 1;
      gotWoodChest = true;
    }

    persistSave(true);
    const runMeta = {
      sessionId: run && run.serverSessionId ? run.serverSessionId : '',
      score: finalScore,
      dist: finalDist,
      year: run.year || 1
    };
    if (isTodayWeatherRun) {
      syncMyDailyWeatherScore(runMeta);
    } else {
      syncMyWeeklyScore(runMeta);
    }

    if (el.resBestScore) {
      el.resBestScore.textContent = `${displayBest.toLocaleString('ko-KR')}점`;
    }
    if (el.resNewBest) {
      el.resNewBest.classList.toggle('hidden', !displayNewBest);
    }
    el.resScore.textContent = `${finalScore.toLocaleString('ko-KR')}점`;
    el.gameoverOverlay.classList.remove('hidden');

    if (gotWoodChest) {
      showToast(`400m 돌파! 나무 상자를 획득했습니다! (보관함 · 오늘 ${save.dailyWoodChestDrops.count}/3)`);
    }
  }

  function exitRunToHome() {
    SFX.click();
    cancelLobbyLaunchTransition();
    SFX.setWeatherAmbient('clear');
    SFX.setAmbientPaused(false);
    SFX.setBgmMode(getLobbyBgmMode());
    if (run && run.isTutorial) {
      if (!save.tutorialDone) {
        save.tutorialDone = true;
        persistSave();
      }
    } else if (run) {
      commitRunMissionProgress();
    }
    const wasCompRun = Boolean(run && run.gameMode === 'competitive');
    run = null;
    paused = false;
    if (dockAutoHideTimer) {
      clearTimeout(dockAutoHideTimer);
      dockAutoHideTimer = null;
    }
    releaseAllControlButtons();
    clearTutorialHighlights();
    cancelRunCountdown();
    cancelCompTransitions();
    if (el.btnPauseRun) el.btnPauseRun.classList.remove('hidden');
    if (el.btnToggleMask) el.btnToggleMask.classList.remove('hidden');
    if (el.tutRunHud) el.tutRunHud.classList.add('hidden');
    if (el.viewRun) el.viewRun.classList.remove('is-tutorial-run');
    if (el.tutCompleteOverlay) el.tutCompleteOverlay.classList.add('hidden');
    el.mudOverlay.classList.add('hidden');
    hideWeatherCenterAlert();
    if (el.runWeatherBar) el.runWeatherBar.classList.add('hidden');
    if (el.ctrlCenterOrbs) el.ctrlCenterOrbs.classList.add('hidden');
    if (el.compRunHud) el.compRunHud.classList.add('hidden');
    if (el.compSpectateHud) el.compSpectateHud.classList.add('hidden');
    if (el.mobileControls) el.mobileControls.classList.remove('hidden');
    if (el.compResultOverlay) el.compResultOverlay.classList.add('hidden');
    if (el.compWaitOverlay) el.compWaitOverlay.classList.add('hidden');
    activeWaitMatchId = null;
    if (wasCompRun) {
      cancelCompetitiveMatchmaking(true);
    }
    el.runCanvasWrap.classList.remove('fever-active');
    el.pauseOverlay.classList.add('hidden');
    el.gameoverOverlay.classList.add('hidden');
    el.viewRun.classList.add('hidden');
    switchTab('home');
    updateCompPendingPill();
    updateCompOwQueueBarUI();
    renderCompModeAndDuoUI();
    try { triggerAutoAttendanceOnHomeEntry(); } catch {}
  }

  // ===================== MAIN LOOP =====================
  let lastTs = null;
  function loop(ts) {
    requestAnimationFrame(loop);
    const nowTs = Number.isFinite(ts) ? ts : performance.now();
    const rawDt = lastTs === null ? (1 / 120) : (nowTs - lastTs) / 1000;
    const dt = Math.max(0, Math.min(0.05, rawDt));
    lastTs = nowTs;
    const t = nowTs / 1000;

    try {
      if (run && !el.viewRun.classList.contains('hidden')) {
        const tutFrozen = Boolean(run.isTutorial && run.tut && run.tut.waitAction);
        if (run.active && !paused && !tutFrozen) {
          updateRun(dt);
        } else if (run.dying && !paused) {
          // Brief dramatic collapse animation on the ground before Result Modal appears!
          if (run.shakeTimer > 0) run.shakeTimer = Math.max(0, run.shakeTimer - dt);
          if (run.hitFlashTimer > 0) run.hitFlashTimer = Math.max(0, run.hitFlashTimer - dt);
          const floorY = run.currentFloorY || Renderer.GROUND_Y;
          if (run.playerY < floorY) {
            run.vy = (run.vy || 0) + 1250 * dt;
            run.playerY = Math.min(floorY, run.playerY + run.vy * dt);
          }
          run.deathAnimTimer -= dt;
          if (run.deathAnimTimer <= 0) {
            finishRunGameOver();
          }
        }
        if (run) {
          const animDt = paused || tutFrozen || (!run.active && !run.dying) ? 0 : dt;
          try {
            Renderer.renderRunFrame(runCtx, run, getCharDef(run.charId), animDt, t);
          } catch (err) {
            if (!run._renderErrShown) {
              run._renderErrShown = true;
              showToast(`렌더 복구: ${(err && err.message) || '스킨 로드 중'}`);
            }
          }
        }
      } else {
        if (currentTab === 'home' || currentTab === 'comp') {
          updateHomeRunningHero(t);
          updateLobbyWorldCanvas(dt, t);
        }
        if (currentTab === 'chars') updateRosterRunningChars(t);
        updateDetailRunningHero(t);
      }
    } catch (err) {
      if (run && !run._updateErrShown) {
        run._updateErrShown = true;
        showToast(`오류 복구: ${(err && err.message) || '일시 오류'}`);
      }
    }
  }

  // ===================== EVENT LISTENERS (STUCK-PROOF MULTI-TOUCH CONTROLS) =====================
  const controlResetters = [];

  function releaseAllControlButtons() {
    for (let i = 0; i < controlResetters.length; i++) {
      try { controlResetters[i](); } catch {}
    }
  }

  function bindControlButton(btn, onDown, onUp, opts = {}) {
    if (!btn) return;
    const isToggle = Boolean(opts && opts.isToggle);
    const activePtrs = new Set();
    let toggleVisualTimer = null;

    const clearVisual = (invokeUp) => {
      if (toggleVisualTimer) {
        clearTimeout(toggleVisualTimer);
        toggleVisualTimer = null;
      }
      const hadActive = activePtrs.size > 0 || btn.classList.contains('pressed');
      activePtrs.clear();
      btn.classList.remove('pressed');
      if (invokeUp && hadActive && typeof onUp === 'function') {
        onUp();
      }
    };

    const down = (e) => {
      e.preventDefault();
      // Guard ONLY against duplicate delivery of the exact same pointerId (never block a fresh tap!)
      if (activePtrs.has(e.pointerId)) return;
      activePtrs.add(e.pointerId);
      btn.classList.add('pressed');
      if (isToggle) {
        if (toggleVisualTimer) clearTimeout(toggleVisualTimer);
        toggleVisualTimer = setTimeout(() => {
          toggleVisualTimer = null;
          activePtrs.clear();
          btn.classList.remove('pressed');
        }, 180);
      }
      onDown();
    };

    const up = (e) => {
      if (!activePtrs.has(e.pointerId)) return;
      activePtrs.delete(e.pointerId);
      if (activePtrs.size === 0) {
        if (toggleVisualTimer) {
          clearTimeout(toggleVisualTimer);
          toggleVisualTimer = null;
        }
        btn.classList.remove('pressed');
        if (typeof onUp === 'function') onUp();
      }
    };

    btn.addEventListener('pointerdown', down, { passive: false });
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('lostpointercapture', up);
    // Catch releases even when a thumb slides off the button or hits the iPad/iPhone screen edge!
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);

    controlResetters.push(() => clearVisual(true));
  }

  // Zero-finger failsafe on touchscreens (iOS/iPadOS Safari): if all fingers left the screen, NO button can stay stuck!
  window.addEventListener('touchend', (e) => {
    if (e && e.touches && e.touches.length === 0) {
      releaseAllControlButtons();
    }
  }, { passive: true });
  window.addEventListener('touchcancel', (e) => {
    if (!e || !e.touches || e.touches.length === 0) {
      releaseAllControlButtons();
    }
  }, { passive: true });
  window.addEventListener('blur', releaseAllControlButtons);

  function setupEvents() {
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll('.subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        SFX.click();
        currentShopSubtab = btn.dataset.shoptab;
        renderShopList();
        if (el.appScrollShell) el.appScrollShell.scrollTop = 0;
        if (el.shopItemsList) el.shopItemsList.scrollTop = 0;
        if (el.tabContainer) el.tabContainer.scrollTop = 0;
        setDynamicDockCollapsed(false);
      });
    });

    if (el.btnPpShop) {
      el.btnPpShop.addEventListener('click', () => {
        currentShopSubtab = 'chests';
        switchTab('shop');
        showToast('상자를 열어 캐릭터 업그레이드용 PP를 획득하세요!');
      });
    }
    el.btnGoldShop.addEventListener('click', () => {
      currentShopSubtab = 'gold';
      switchTab('shop');
    });
    el.btnGemShop.addEventListener('click', () => {
      currentShopSubtab = 'gems';
      switchTab('shop');
    });
    if (el.btnHeaderProfile) {
      el.btnHeaderProfile.addEventListener('click', openProfileEditModal);
    }
    if (el.btnHeaderProfileName) {
      el.btnHeaderProfileName.addEventListener('click', openProfileEditModal);
    }
    if (el.btnCloseProfileEdit) {
      el.btnCloseProfileEdit.addEventListener('click', () => {
        SFX.click();
        closeOverlayChewy(el.profileEditOverlay);
      });
    }
    if (el.profileEditOverlay) {
      el.profileEditOverlay.addEventListener('click', (e) => {
        if (e.target === el.profileEditOverlay) closeOverlayChewy(el.profileEditOverlay);
      });
    }
    document.querySelectorAll('.prof-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        SFX.click();
        currentProfileTab = btn.dataset.proftab || 'icons';
        renderProfileEditModal();
      });
    });
    if (el.btnProfSaveNick) {
      el.btnProfSaveNick.addEventListener('click', () => {
        if (el.profNicknameInput) saveNicknameValue(el.profNicknameInput.value);
      });
    }
    if (el.btnProfOpenAccount) {
      el.btnProfOpenAccount.addEventListener('click', () => {
        SFX.click();
        if (el.profileEditOverlay) el.profileEditOverlay.classList.add('hidden');
        openLoginOverlay();
      });
    }
    if (el.btnScoreRoad) {
      el.btnScoreRoad.addEventListener('click', openScoreRoadModal);
    }
    if (el.btnCloseScoreRoad) {
      el.btnCloseScoreRoad.addEventListener('click', () => {
        SFX.click();
        closeOverlayChewy(el.scoreRoadOverlay);
      });
    }
    if (el.scoreRoadOverlay) {
      el.scoreRoadOverlay.addEventListener('click', (e) => {
        if (e.target === el.scoreRoadOverlay) closeOverlayChewy(el.scoreRoadOverlay);
      });
    }
    if (el.btnScoreRoadClaimAll) {
      el.btnScoreRoadClaimAll.addEventListener('click', claimAllScoreRoad);
    }
    if (el.btnHomeSeasonPass) {
      el.btnHomeSeasonPass.addEventListener('click', openSeasonPassModal);
    }
    if (el.btnSpBack) {
      el.btnSpBack.addEventListener('click', () => {
        SFX.click();
        if (currentSpTab === 'showcase') {
          currentSpTab = 'rewards';
          renderSeasonPassModal();
          startSpShowcaseLoop();
          return;
        }
        closeSeasonPassSkipModal();
        stopSpShowcaseLoop();
        closeOverlayChewy(el.seasonPassOverlay);
      });
    }
    if (el.btnCloseSeasonPass) {
      el.btnCloseSeasonPass.addEventListener('click', () => {
        SFX.click();
        closeSeasonPassSkipModal();
        stopSpShowcaseLoop();
        closeOverlayChewy(el.seasonPassOverlay);
      });
    }
    if (el.seasonPassOverlay) {
      el.seasonPassOverlay.addEventListener('click', (e) => {
        if (e.target === el.seasonPassOverlay) {
          closeSeasonPassSkipModal();
          stopSpShowcaseLoop();
          closeOverlayChewy(el.seasonPassOverlay);
        }
      });
    }
    if (el.btnSpClaimAll) {
      el.btnSpClaimAll.addEventListener('click', claimAllSeasonPassRewards);
    }
    if (el.btnSpSkipTier) {
      el.btnSpSkipTier.addEventListener('click', () => {
        SFX.click();
        skipSeasonPassTier();
      });
    }
    if (el.btnCloseSpSkip) {
      el.btnCloseSpSkip.addEventListener('click', () => {
        SFX.click();
        closeSeasonPassSkipModal();
      });
    }
    if (el.btnSpSkipCancel) {
      el.btnSpSkipCancel.addEventListener('click', () => {
        SFX.click();
        closeSeasonPassSkipModal();
      });
    }
    if (el.btnSpSkipConfirm) {
      el.btnSpSkipConfirm.addEventListener('click', confirmSeasonPassSkip);
    }
    if (el.spSkipOverlay) {
      el.spSkipOverlay.addEventListener('click', (e) => {
        if (e.target === el.spSkipOverlay) closeSeasonPassSkipModal();
      });
    }
    if (el.spTrack) {
      el.spTrack.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.spTrack.scrollWidth > el.spTrack.clientWidth) {
          e.preventDefault();
          el.spTrack.scrollLeft += e.deltaY;
        }
      }, { passive: false });
    }
    if (el.btnSpTabRewards) {
      el.btnSpTabRewards.addEventListener('click', () => {
        if (currentSpTab === 'rewards') return;
        SFX.click();
        currentSpTab = 'rewards';
        renderSeasonPassModal();
        startSpShowcaseLoop();
      });
    }
    if (el.btnSpTabMissions) {
      el.btnSpTabMissions.addEventListener('click', () => {
        if (currentSpTab === 'missions') return;
        SFX.click();
        currentSpTab = 'missions';
        const curReady = currentSpMissionSubtab === 'weekly'
          ? getClaimablePassWeeklyMissions().length
          : (currentSpMissionSubtab === 'gold' ? getClaimablePassGoldMissions(false).length : getClaimablePassDailyMissions().length);
        if (curReady === 0) {
          if (getClaimablePassDailyMissions().length > 0) currentSpMissionSubtab = 'daily';
          else if (getClaimablePassWeeklyMissions().length > 0) currentSpMissionSubtab = 'weekly';
          else if (getClaimablePassGoldMissions(false).length > 0) currentSpMissionSubtab = 'gold';
        }
        renderSeasonPassModal();
      });
    }
    if (el.btnSpTabShowcase) {
      el.btnSpTabShowcase.addEventListener('click', () => {
        if (currentSpTab === 'showcase') return;
        openSeasonPassShowcase();
      });
    }
    if (el.btnSpRailPreview) {
      el.btnSpRailPreview.addEventListener('click', () => openSeasonPassShowcase());
    }
    if (el.btnSpScCinematic) {
      el.btnSpScCinematic.addEventListener('click', playIceEmperorCinematicPreview);
    }
    if (el.btnSpScBuyGold) {
      el.btnSpScBuyGold.addEventListener('click', openGoldPassPurchase);
    }
    if (el.btnSpScGoRewards) {
      el.btnSpScGoRewards.addEventListener('click', () => {
        SFX.click();
        currentSpTab = 'rewards';
        renderSeasonPassModal();
        startSpShowcaseLoop();
      });
    }
    document.querySelectorAll('.sp-sc-act-btn[data-sc-mode], .sp-sc-vfx-card[data-sc-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-sc-mode');
        if (!mode) return;
        SFX.click();
        setSpShowcaseMode(mode);
      });
    });
    const bindSpMissionSubtab = (btnEl, subKey) => {
      if (!btnEl) return;
      btnEl.addEventListener('click', () => {
        if (currentSpMissionSubtab === subKey) return;
        SFX.click();
        currentSpMissionSubtab = subKey;
        renderSeasonPassModal();
      });
    };
    bindSpMissionSubtab(el.btnSpMsubDaily, 'daily');
    bindSpMissionSubtab(el.btnSpMsubWeekly, 'weekly');
    bindSpMissionSubtab(el.btnSpMsubGold, 'gold');
    if (el.btnSpMissionClaimAll) {
      el.btnSpMissionClaimAll.addEventListener('click', () => {
        claimAllPassMissions(currentSpMissionSubtab);
      });
    }
    if (el.btnSpGoldUpsellBuy) {
      el.btnSpGoldUpsellBuy.addEventListener('click', openGoldPassPurchase);
    }
    if (el.btnBuyGoldPass) {
      el.btnBuyGoldPass.addEventListener('click', openGoldPassPurchase);
    }
    if (el.btnSettingsSwitchLogin) {
      el.btnSettingsSwitchLogin.addEventListener('click', () => {
        SFX.click();
        el.settingsOverlay.classList.add('hidden');
        openLoginOverlay();
      });
    }
    if (el.btnSettingsDeleteAccount) {
      el.btnSettingsDeleteAccount.addEventListener('click', openDeleteAccountModal);
    }
    if (el.btnCloseDeleteAccount) {
      el.btnCloseDeleteAccount.addEventListener('click', closeDeleteAccountModal);
    }
    if (el.btnDeleteAccountCancel) {
      el.btnDeleteAccountCancel.addEventListener('click', closeDeleteAccountModal);
    }
    if (el.btnDeleteAccountConfirm) {
      el.btnDeleteAccountConfirm.addEventListener('click', executeAccountDeletion);
    }
    if (el.deleteAccountOverlay) {
      el.deleteAccountOverlay.addEventListener('click', (e) => {
        if (e.target === el.deleteAccountOverlay) closeDeleteAccountModal();
      });
    }

    // Intro Login Buttons Directly Below Logo (Google / Guest)
    if (el.btnIntroGoogle) {
      el.btnIntroGoogle.addEventListener('click', (e) => {
        e.stopPropagation();
        handleOAuthLogin('google', true);
      });
    }
    if (el.btnIntroGuest) {
      el.btnIntroGuest.addEventListener('click', (e) => {
        e.stopPropagation();
        handleGuestLogin(true);
      });
    }
    if (el.btnIntroSwitchAcc) {
      el.btnIntroSwitchAcc.addEventListener('click', (e) => {
        e.stopPropagation();
        SFX.click();
        openLoginOverlay();
      });
    }

    // Account Link Modal Buttons (Google / Guest / Nickname / Logout)
    if (el.btnCloseLogin) {
      el.btnCloseLogin.addEventListener('click', () => {
        SFX.click();
        closeOverlayChewy(el.loginOverlay);
      });
    }
    if (el.loginOverlay) {
      el.loginOverlay.addEventListener('click', (e) => {
        if (e.target === el.loginOverlay) {
          el.loginOverlay.classList.add('hidden');
        }
      });
    }
    if (el.btnSaveNickname) el.btnSaveNickname.addEventListener('click', saveEditedNickname);
    if (el.btnLoginSync) {
      el.btnLoginSync.addEventListener('click', () => {
        SFX.click();
        syncAccountWithCloud(save.auth, { manual: true });
      });
    }
    if (el.btnLoginLogout) el.btnLoginLogout.addEventListener('click', handleLogout);
    if (el.btnLoginGoogle) {
      el.btnLoginGoogle.addEventListener('click', () => handleOAuthLogin('google', false));
    }
    if (el.btnLoginGuest) {
      el.btnLoginGuest.addEventListener('click', () => handleGuestLogin(false));
    }
    if (el.btnRankLinkAccount) {
      el.btnRankLinkAccount.addEventListener('click', () => {
        SFX.click();
        openLoginOverlay();
      });
    }
    if (el.btnRankLinkAccountSub) {
      el.btnRankLinkAccountSub.addEventListener('click', () => {
        SFX.click();
        openLoginOverlay();
      });
    }

    // Real-Money Gem IAP Modal
    if (el.btnCloseIap) {
      el.btnCloseIap.addEventListener('click', () => {
        SFX.click();
        pendingGemPack = null;
        closeOverlayChewy(el.iapOverlay);
      });
    }
    if (el.btnIapCancel) {
      el.btnIapCancel.addEventListener('click', () => {
        SFX.click();
        pendingGemPack = null;
        el.iapOverlay.classList.add('hidden');
      });
    }
    if (el.iapOverlay) {
      el.iapOverlay.addEventListener('click', (e) => {
        if (e.target === el.iapOverlay) {
          pendingGemPack = null;
          el.iapOverlay.classList.add('hidden');
        }
      });
    }
    if (el.btnIapConfirm) el.btnIapConfirm.addEventListener('click', confirmIapPurchase);

    // Weekly #1 Champion 500 Gems Reward Modal
    if (el.btnClaimWeeklyChamp) el.btnClaimWeeklyChamp.addEventListener('click', claimWeeklyChampionReward);

    // Competitive Lobby Tab + In-Tab Character/Ranking Modals + Matchmaking + Result Listeners
    if (el.btnCompLobbyBack) {
      el.btnCompLobbyBack.addEventListener('click', () => {
        closeCompCharModal();
        closeCompRankModal();
        closeCompRewardsModal();
        switchTab('home');
      });
    }
    if (el.btnCompLobbyHome) {
      el.btnCompLobbyHome.addEventListener('click', () => {
        closeCompCharModal();
        closeCompRankModal();
        closeCompRewardsModal();
        switchTab('home');
      });
    }
    if (el.btnCompLobbyRewards) {
      el.btnCompLobbyRewards.addEventListener('click', () => {
        openCompRewardsModal();
      });
    }
    if (el.btnCompTierEmblem) {
      el.btnCompTierEmblem.addEventListener('click', () => {
        openCompRewardsModal();
      });
    }
    if (el.btnCompPayoutPreview) {
      el.btnCompPayoutPreview.addEventListener('click', () => {
        openCompRewardsModal();
      });
    }
    if (el.btnCloseCompRewards) {
      el.btnCloseCompRewards.addEventListener('click', () => {
        SFX.click();
        closeCompRewardsModal();
      });
    }
    if (el.compRewardsOverlay) {
      el.compRewardsOverlay.addEventListener('click', (e) => {
        if (e.target === el.compRewardsOverlay) closeCompRewardsModal();
      });
    }
    if (el.btnCompStatusCard) {
      el.btnCompStatusCard.addEventListener('click', () => {
        SFX.click();
        if (!openActiveCompMatchModal()) {
          openCompRewardsModal();
        }
      });
    }
    if (el.btnCompLobbyRank) {
      el.btnCompLobbyRank.addEventListener('click', () => {
        openCompRankModal();
      });
    }
    if (el.btnCompLobbyChars) {
      el.btnCompLobbyChars.addEventListener('click', () => {
        openCompCharModal();
      });
    }
    if (el.btnCompLobbyHero) {
      el.btnCompLobbyHero.addEventListener('click', () => {
        openCompCharModal();
      });
    }
    if (el.btnCloseCompChar) {
      el.btnCloseCompChar.addEventListener('click', () => {
        SFX.click();
        closeCompCharModal();
      });
    }
    if (el.compCharOverlay) {
      el.compCharOverlay.addEventListener('click', (e) => {
        if (e.target === el.compCharOverlay) closeCompCharModal();
      });
    }
    if (el.btnCloseCompRank) {
      el.btnCloseCompRank.addEventListener('click', () => {
        SFX.click();
        closeCompRankModal();
      });
    }
    if (el.compRankOverlay) {
      el.compRankOverlay.addEventListener('click', (e) => {
        if (e.target === el.compRankOverlay) closeCompRankModal();
      });
    }
    if (el.btnCompRkRefresh) {
      el.btnCompRkRefresh.addEventListener('click', async () => {
        SFX.click();
        await syncMyTrophyProfile();
        await renderCompRankModal();
        showToast('경쟁전 트로피 랭킹이 갱신되었습니다!');
      });
    }
    if (el.btnCompLobbyStart) {
      el.btnCompLobbyStart.addEventListener('click', () => {
        startCompetitiveMatchmaking();
      });
    }
    if (el.btnCompMode1v1) {
      el.btnCompMode1v1.addEventListener('click', () => {
        SFX.click();
        setCompMode('1v1');
      });
    }
    if (el.btnCompMode2v2) {
      el.btnCompMode2v2.addEventListener('click', () => {
        SFX.click();
        setCompMode('2v2');
      });
    }
    if (el.btnCompDuoInvite) {
      el.btnCompDuoInvite.addEventListener('click', () => {
        openCompDuoInviteModal();
      });
    }
    if (el.btnCompStageInvite) {
      el.btnCompStageInvite.addEventListener('click', () => {
        openCompDuoInviteModal();
      });
    }
    if (el.btnCompDuoLeave) {
      el.btnCompDuoLeave.addEventListener('click', () => {
        leaveCompDuoParty(false);
      });
    }
    if (el.btnCompDuoChat) {
      el.btnCompDuoChat.addEventListener('click', () => {
        toggleCompDuoChat();
      });
    }
    if (el.compMeChatBubble) {
      el.compMeChatBubble.addEventListener('click', () => {
        openCompDuoChat();
      });
    }
    if (el.compPartnerChatBubble) {
      el.compPartnerChatBubble.addEventListener('click', () => {
        openCompDuoChat();
      });
    }
    if (el.btnCloseCompChat) {
      el.btnCloseCompChat.addEventListener('click', () => {
        SFX.click();
        closeCompDuoChat();
      });
    }
    if (el.compChatForm) {
      el.compChatForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (el.compChatInput) sendCompDuoChatMessage(el.compChatInput.value);
      });
    }
    document.querySelectorAll('.comp-chat-qbtn').forEach((btn) => {
      btn.addEventListener('click', () => {
        sendCompDuoChatMessage(btn.dataset.qmsg || btn.textContent || '');
      });
    });
    if (el.btnProfBuyNickTicket) {
      el.btnProfBuyNickTicket.addEventListener('click', () => {
        SFX.click();
        if (el.profileEditOverlay) el.profileEditOverlay.classList.add('hidden');
        currentShopSubtab = 'items';
        switchTab('shop');
      });
    }
    if (el.btnCompSpectateLeave) {
      el.btnCompSpectateLeave.addEventListener('click', () => {
        SFX.click();
        finishCompAllySpectate(true);
      });
    }
    if (el.btnCloseDuoInvite) {
      el.btnCloseDuoInvite.addEventListener('click', () => {
        SFX.click();
        closeCompDuoInviteModal();
      });
    }
    if (el.compDuoInviteOverlay) {
      el.compDuoInviteOverlay.addEventListener('click', (e) => {
        if (e.target === el.compDuoInviteOverlay) closeCompDuoInviteModal();
      });
    }
    if (el.btnDuoRefresh) {
      el.btnDuoRefresh.addEventListener('click', async () => {
        SFX.click();
        await refreshFriendsDirectory({ silent: true });
        renderCompDuoFriendList();
        showToast('친구 목록이 갱신되었습니다!');
      });
    }
    if (el.btnDuoReqAccept) {
      el.btnDuoReqAccept.addEventListener('click', () => {
        acceptIncomingDuoInvite();
      });
    }
    if (el.btnDuoReqDecline) {
      el.btnDuoReqDecline.addEventListener('click', () => {
        declineIncomingDuoInvite();
      });
    }
    if (el.btnCompMatchMinimize) {
      el.btnCompMatchMinimize.addEventListener('click', () => {
        SFX.click();
        minimizeCompMatchOverlay();
      });
    }
    if (el.compMatchOverlay) {
      el.compMatchOverlay.addEventListener('click', (e) => {
        if (e.target === el.compMatchOverlay && compQueueState && !compQueueState.launching) {
          SFX.click();
          minimizeCompMatchOverlay();
        }
      });
    }
    if (el.btnOwQueueOpen) {
      el.btnOwQueueOpen.addEventListener('click', () => {
        SFX.click();
        openCompMatchOverlay();
      });
    }
    if (el.btnOwQueueCancel) {
      el.btnOwQueueCancel.addEventListener('click', () => {
        cancelCompetitiveMatchmaking();
      });
    }
    window.addEventListener('pagehide', () => {
      if (compDuoState && compDuoState.status !== 'idle') {
        leaveCompDuoParty(true);
      }
      flushPendingCompQueueCleanup(false, true);
      if (compQueueState && !compQueueState.cancelled && compQueueState.online && ONLINE && ONLINE.leaveCompQueue && compQueueState.myQueueInfo) {
        ONLINE.leaveCompQueue(compQueueState.myQueueInfo, { keepalive: true });
      }
      if (run && run.active && run.gameMode === 'competitive' && run.compMatch && !run.compMatch.finished) {
        if (run.spectatingAlly) {
          settleCompetitiveMatch(run.spectateLockedScore || Math.floor(run.score || 0), run.spectateLockedGold || Math.floor(run.gold || 0), { leftEarly: false, silentPageHide: true });
        } else {
          const leaveScore = Math.max(0, Math.floor(run.score || 0));
          const distGoldBonus = Math.floor((run.elapsed || 0) * 0.42);
          const totalGoldEarned = Math.floor((run.gold || 0) + distGoldBonus);
          settleCompetitiveMatch(leaveScore, totalGoldEarned, { leftEarly: true, silentPageHide: true });
        }
      }
    });
    if (el.btnCompResToggleBoard) {
      el.btnCompResToggleBoard.addEventListener('click', () => {
        SFX.click();
        setCompResBoardVisible(!compResShowingBoard);
      });
    }
    if (el.btnCompMatchCancel) {
      el.btnCompMatchCancel.addEventListener('click', () => {
        cancelCompetitiveMatchmaking();
      });
    }
    if (el.btnCompResRank) {
      el.btnCompResRank.addEventListener('click', () => {
        stopCompResultAnim();
        exitRunToHome();
        openHomeCompetitiveMode({ animate: false });
      });
    }
    if (el.btnCompResRematch) {
      el.btnCompResRematch.addEventListener('click', () => {
        stopCompResultAnim();
        exitRunToHome();
        openHomeCompetitiveMode({ animate: false });
        startCompetitiveMatchmaking();
      });
    }
    if (el.btnCompWaitBg) {
      el.btnCompWaitBg.addEventListener('click', () => {
        SFX.click();
        activeWaitMatchId = null;
        if (el.compWaitOverlay) el.compWaitOverlay.classList.add('hidden');
        if (run || !el.viewRun.classList.contains('hidden')) {
          exitRunToHome();
        }
        updateCompPendingPill();
        showToast('경기가 끝나면 하단 알림으로 알려드립니다! 그동안 다른 콘텐츠를 즐기세요.');
      });
    }
    if (el.compPendingPill) {
      el.compPendingPill.addEventListener('click', () => {
        SFX.click();
        const pending = ensurePendingCompMatches().filter((m) => m && !m.claimed);
        if (!pending.length) {
          updateCompPendingPill();
          return;
        }
        const ready = pending.find((m) => m.settled);
        if (ready) {
          showCompFinalResultModal(ready);
        } else {
          activeWaitMatchId = pending[0].id;
          renderCompWaitModal(pending[0]);
          if (el.compWaitOverlay) el.compWaitOverlay.classList.remove('hidden');
        }
      });
    }
    if (el.btnRankModeComp) {
      el.btnRankModeComp.addEventListener('click', () => {
        SFX.click();
        setRankModeTab('competitive');
      });
    }
    if (el.btnRankModeNormal) {
      el.btnRankModeNormal.addEventListener('click', () => {
        SFX.click();
        setRankModeTab('normal');
      });
    }
    if (el.btnRankModeToday) {
      el.btnRankModeToday.addEventListener('click', () => {
        SFX.click();
        setRankModeTab('today_weather');
      });
    }
    if (el.btnRankRefresh) {
      el.btnRankRefresh.addEventListener('click', async () => {
        SFX.click();
        if (rankModeTab === 'competitive') await syncMyTrophyProfile();
        else if (rankModeTab === 'today_weather') await syncMyDailyWeatherScore();
        else await syncMyWeeklyScore();
        await renderRankingTab();
        showToast('온라인 실시간 랭킹이 갱신되었습니다!');
      });
    }
    if (ONLINE && ONLINE.onBoardUpdate) {
      ONLINE.onBoardUpdate(() => {
        if (currentTab === 'rank') renderRankingTab();
      });
    }
    setInterval(() => {
      updateWeeklyRankCountdownUI();
      checkAndAwardCompSeasonReward();
      tickPendingCompMatches();
    }, 1000);
    setInterval(() => {
      if (currentTab === 'rank' && (!run || !run.active)) {
        if (el.rankScrollBody) el.rankScrollBody.scrollTop = 0;
    setDynamicDockCollapsed(false);
    renderRankingTab();
      }
    }, 5000);
    setInterval(() => {
      if ((!run || !run.active) && isMyAccountLinkedForFriends()) {
        const inActiveParty = compDuoState.status === 'ready' || compDuoState.status === 'inviting';
        if (inActiveParty || (Date.now() - lastCompDuoPollAt) >= 3400) {
          pollCompDuoUpdates();
        }
      }
    }, 1500);

    // Brawl Stars Right-Dock Weather Button (below Settings) + Weather Modal + Mode Select Modal
    if (el.btnHomeWeather) {
      el.btnHomeWeather.addEventListener('click', openWeatherModal);
    }
    if (el.btnProfCopyTag) {
      el.btnProfCopyTag.addEventListener('click', copyMyBattleTag);
    }
    if (el.btnHomeFriends) {
      el.btnHomeFriends.addEventListener('click', () => openFriendsModal());
    }
    if (el.btnCloseFriends) {
      el.btnCloseFriends.addEventListener('click', () => {
        SFX.click();
        closeFriendsModal();
      });
    }
    if (el.friendsOverlay) {
      el.friendsOverlay.addEventListener('click', (e) => {
        if (e.target === el.friendsOverlay) closeFriendsModal();
      });
    }
    if (el.btnFriendsRefresh) {
      el.btnFriendsRefresh.addEventListener('click', async () => {
        SFX.click();
        if (isMyAccountLinkedForFriends()) {
          try { await syncMyFriendProfile({ silent: true, pullBeforeWrite: true }); } catch {}
        }
        await refreshFriendsDirectory({ silent: false, toast: true });
      });
    }
    if (el.btnFriendsCopyTag) {
      el.btnFriendsCopyTag.addEventListener('click', copyMyBattleTag);
    }
    if (el.btnFriendsShareInvite) {
      el.btnFriendsShareInvite.addEventListener('click', shareMyFriendInvite);
    }
    if (el.btnFriendsLogin) {
      el.btnFriendsLogin.addEventListener('click', () => {
        SFX.click();
        closeFriendsModal();
        openLoginOverlay();
      });
    }
    if (el.friendsAddForm) {
      el.friendsAddForm.addEventListener('submit', (e) => {
        e.preventDefault();
        handleAddFriendSubmit(el.friendsAddInput ? el.friendsAddInput.value : '');
      });
    }
    document.querySelectorAll('.bs-ftab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        SFX.click();
        currentFriendsTab = btn.dataset.ftab || 'friends';
        renderFriendsModal();
      });
    });
    setInterval(() => {
      if (run && run.active) return;
      const friendsOpen = el.friendsOverlay && !el.friendsOverlay.classList.contains('hidden');
      if (friendsOpen || (currentTab === 'home' && isMyAccountLinkedForFriends())) {
        refreshFriendsDirectory({ silent: true });
      }
    }, 20000);
    if (el.btnCloseWeather) {
      el.btnCloseWeather.addEventListener('click', () => {
        SFX.click();
        closeWeatherModal();
      });
    }
    if (el.weatherOverlay) {
      el.weatherOverlay.addEventListener('click', (e) => {
        if (e.target === el.weatherOverlay) closeWeatherModal();
      });
    }
    if (el.btnWeatherRefresh) {
      el.btnWeatherRefresh.addEventListener('click', async () => {
        SFX.click();
        await refreshLiveWeatherUI(true);
        showToast('기상청 실시간 날씨가 갱신되었습니다!');
      });
    }
    if (el.btnWeatherPlayToday) {
      el.btnWeatherPlayToday.addEventListener('click', () => {
        SFX.click();
        closeWeatherModal();
        selectHomeGameMode('today_weather', { animate: false });
        const ch = DATA.CHARACTERS[previewCharIdx] || DATA.CHARACTERS[0];
        if (isCharUnlocked(ch.id)) {
          save.selectedChar = ch.id;
          persistSave();
        }
        launchRunWithAppleTransition({ mode: 'today_weather' });
      });
    }

    // Global Color Liquid (컬러리퀴드) 120fps Press & Rebound Physics Engine
    initColorLiquidButtons();

    // Unified Home Mode Selector Button (Right Above Play -> Rising Inline Mode Stack!)
    if (el.btnHomeModeSelect) {
      el.btnHomeModeSelect.addEventListener('click', () => {
        toggleHomeModeDrawer();
      });
    }
    if (el.homeModeBackdrop) {
      el.homeModeBackdrop.addEventListener('click', () => {
        SFX.click();
        closeHomeModeDrawer();
      });
    }
    const pickDrawerMode = (mode) => {
      SFX.click();
      closeHomeModeDrawer();
      selectHomeGameMode(mode, { animate: true });
    };
    if (el.btnDrawerModeNormal) {
      el.btnDrawerModeNormal.addEventListener('click', () => pickDrawerMode('normal'));
    }
    if (el.btnDrawerModeToday) {
      el.btnDrawerModeToday.addEventListener('click', () => pickDrawerMode('today_weather'));
    }
    if (el.btnDrawerModeComp) {
      el.btnDrawerModeComp.addEventListener('click', () => pickDrawerMode('competitive'));
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && homeModeDrawerOpen) closeHomeModeDrawer();
    });
    initHomeCompLiquidToggle();
    if (el.btnHomeComp1v1) {
      el.btnHomeComp1v1.addEventListener('click', () => {
        if (homeCompLiquidToggle.suppressClick) return;
        SFX.click();
        setCompMode('1v1');
      });
    }
    if (el.btnHomeComp2v2) {
      el.btnHomeComp2v2.addEventListener('click', () => {
        if (homeCompLiquidToggle.suppressClick) return;
        SFX.click();
        setCompMode('2v2');
      });
    }
    if (el.btnHomeCompRewards) {
      el.btnHomeCompRewards.addEventListener('click', () => {
        openCompRewardsModal();
      });
    }
    if (el.btnHomeCompEmblem) {
      el.btnHomeCompEmblem.addEventListener('click', () => {
        openCompRewardsModal();
      });
    }
    if (el.btnHomeStageInvite) {
      el.btnHomeStageInvite.addEventListener('click', () => {
        openCompDuoInviteModal();
      });
    }
    if (el.homeMeChatBubble) {
      el.homeMeChatBubble.addEventListener('click', () => {
        openCompDuoChat();
      });
    }
    if (el.homePartnerChatBubble) {
      el.homePartnerChatBubble.addEventListener('click', () => {
        openCompDuoChat();
      });
    }
    if (el.btnHomeCompChatBubble) {
      el.btnHomeCompChatBubble.addEventListener('click', () => {
        toggleCompDuoChat();
      });
    }
    if (el.btnHomePartnerLeave) {
      el.btnHomePartnerLeave.addEventListener('click', () => {
        leaveCompDuoParty(false);
      });
    }
    if (el.btnHomeWmDetail) {
      el.btnHomeWmDetail.addEventListener('click', () => {
        openWeatherModal();
      });
    }

    if (el.btnCloseModeSelect) {
      el.btnCloseModeSelect.addEventListener('click', () => {
        SFX.click();
        closeModeSelectModal();
      });
    }
    if (el.modeSelectOverlay) {
      el.modeSelectOverlay.addEventListener('click', (e) => {
        if (e.target === el.modeSelectOverlay) closeModeSelectModal();
      });
    }
    if (el.btnSelectModeNormal) {
      el.btnSelectModeNormal.addEventListener('click', () => {
        SFX.click();
        closeModeSelectModal();
        selectHomeGameMode('normal', { animate: true });
      });
    }
    if (el.btnSelectModeComp) {
      el.btnSelectModeComp.addEventListener('click', () => {
        SFX.click();
        closeModeSelectModal();
        selectHomeGameMode('competitive', { animate: true });
      });
    }
    if (el.btnSelectModeToday) {
      el.btnSelectModeToday.addEventListener('click', () => {
        SFX.click();
        closeModeSelectModal();
        selectHomeGameMode('today_weather', { animate: true });
      });
    }
    if (el.btnModeOpenRank) {
      el.btnModeOpenRank.addEventListener('click', () => {
        closeModeSelectModal();
        rankModeTab = 'normal';
        switchTab('rank');
      });
    }
    if (el.btnModeOpenCompRank) {
      el.btnModeOpenCompRank.addEventListener('click', () => {
        closeModeSelectModal();
        rankModeTab = 'competitive';
        switchTab('rank');
      });
    }
    if (el.btnModeOpenWeather) {
      el.btnModeOpenWeather.addEventListener('click', () => {
        closeModeSelectModal();
        openWeatherModal();
      });
    }

    el.btnHomeCharInfo.addEventListener('click', () => openCharDetail(previewCharIdx));
    if (el.btnHomeVault) el.btnHomeVault.addEventListener('click', openVaultModal);
    if (el.btnCloseVault) {
      el.btnCloseVault.addEventListener('click', () => {
        SFX.click();
        closeOverlayChewy(el.vaultOverlay);
      });
    }
    if (el.vaultOverlay) {
      el.vaultOverlay.addEventListener('click', (e) => {
        if (e.target === el.vaultOverlay) closeOverlayChewy(el.vaultOverlay);
      });
    }
    if (el.btnVaultOpenAll) {
      el.btnVaultOpenAll.addEventListener('click', () => {
        openVaultChestsBatch('all');
      });
    }
    if (el.btnVaultGoGacha) {
      el.btnVaultGoGacha.addEventListener('click', () => {
        SFX.click();
        if (el.vaultOverlay) el.vaultOverlay.classList.add('hidden');
        currentShopSubtab = 'gacha';
        switchTab('shop');
      });
    }
    const closeVaultBatch = () => {
      SFX.click();
      closeOverlayChewy(el.vaultBatchOverlay);
    };
    if (el.btnVaultBatchClose) el.btnVaultBatchClose.addEventListener('click', closeVaultBatch);
    if (el.btnVaultBatchX) el.btnVaultBatchX.addEventListener('click', closeVaultBatch);
    if (el.vaultBatchOverlay) {
      el.vaultBatchOverlay.addEventListener('click', (e) => {
        if (e.target === el.vaultBatchOverlay) closeVaultBatch();
      });
    }

    // Genshin Impact Style Skin Gacha Wish Animation Skip Button
    if (el.btnGachaWishSkip) {
      el.btnGachaWishSkip.addEventListener('click', (e) => {
        e.stopPropagation();
        finishActiveWishAnimation(true);
      });
    }

    // Cookie Run Style Legendary & Mythic Skin Reveal Cinematic Controls
    if (el.btnGachaRevealSkip) {
      el.btnGachaRevealSkip.addEventListener('click', (e) => {
        e.stopPropagation();
        finishSkinRevealCinematic(true);
      });
    }
    if (el.gachaRevealOverlay) {
      el.gachaRevealOverlay.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#btn-gacha-reveal-skip')) return;
        handleSkinRevealTap();
      });
    }

    // Cookie Run Style Skin Gacha Result & Pull History Modals
    if (el.btnGachaResClose) {
      el.btnGachaResClose.addEventListener('click', () => {
        SFX.click();
        closeOverlayChewy(el.gachaResultOverlay);
      });
    }
    if (el.gachaResultOverlay) {
      el.gachaResultOverlay.addEventListener('click', (e) => {
        if (e.target === el.gachaResultOverlay) {
          SFX.click();
          closeOverlayChewy(el.gachaResultOverlay);
        }
      });
    }
    if (el.btnCloseGachaHistory) {
      el.btnCloseGachaHistory.addEventListener('click', () => {
        SFX.click();
        closeOverlayChewy(el.gachaHistoryOverlay);
      });
    }
    if (el.gachaHistoryOverlay) {
      el.gachaHistoryOverlay.addEventListener('click', (e) => {
        if (e.target === el.gachaHistoryOverlay) {
          SFX.click();
          closeOverlayChewy(el.gachaHistoryOverlay);
        }
      });
    }
    if (el.btnCloseSkinExchange) {
      el.btnCloseSkinExchange.addEventListener('click', closeSkinExchangeModal);
    }
    if (el.skinExchangeOverlay) {
      el.skinExchangeOverlay.addEventListener('click', (e) => {
        if (e.target === el.skinExchangeOverlay) closeSkinExchangeModal();
      });
    }

    // Brawl Stars Quest Subtabs (Daily / Weekly / Achievements / Chest Vault)
    document.querySelectorAll('.bs-qtab').forEach((btn) => {
      btn.addEventListener('click', () => {
        SFX.click();
        currentQuestSubtab = btn.dataset.qtab;
        renderBrawlQuests();
        if (el.bsqScrollBody) el.bsqScrollBody.scrollTop = 0;
        setDynamicDockCollapsed(false);
      });
    });

    // Transparent Probability & Pity Info Modal
    if (el.btnShopProb) el.btnShopProb.addEventListener('click', openProbModal);
    if (el.btnQuestProb) el.btnQuestProb.addEventListener('click', openProbModal);
    if (el.btnCloseProb) {
      el.btnCloseProb.addEventListener('click', () => {
        SFX.click();
        closeOverlayChewy(el.probOverlay);
      });
    }
    if (el.probOverlay) {
      el.probOverlay.addEventListener('click', (e) => {
        if (e.target === el.probOverlay) closeOverlayChewy(el.probOverlay);
      });
    }

    // 8-Frame Animated Chest Opening Modal
    if (el.btnTapChest) el.btnTapChest.addEventListener('click', triggerChestAnimation);
    if (el.btnChestStore) el.btnChestStore.addEventListener('click', storeActiveChestToVault);
    if (el.btnChestClose) el.btnChestClose.addEventListener('click', closeChestModal);
    if (el.chestOpenOverlay) {
      el.chestOpenOverlay.addEventListener('click', (e) => {
        if (e.target === el.chestOpenOverlay && activeChestSession && activeChestSession.opened) {
          closeChestModal();
        }
      });
    }

    // 7-Day Attendance Reward Modal (auto-opens & grants on Home entry)
    function closeAttendanceOverlay() {
      closeOverlayChewy(el.attendanceOverlay);
      if (lastAutoAttReward && lastAutoAttReward.rw && lastAutoAttReward.rw.chest && !lastAutoAttReward.chestOpened) {
        const cDef = DATA.CHESTS[lastAutoAttReward.rw.chest];
        showToast(`${(cDef && cDef.name) || '출석 상자'}가 상자 보관함에 저장되었습니다!`);
        lastAutoAttReward.chestOpened = true;
      }
    }
    el.btnCloseAttendance.addEventListener('click', () => {
      SFX.click();
      closeAttendanceOverlay();
    });
    el.attendanceOverlay.addEventListener('click', (e) => {
      if (e.target === el.attendanceOverlay) {
        closeAttendanceOverlay();
      }
    });
    el.btnClaimAttendance.addEventListener('click', () => claimAttendanceToday());

    // Achievements Modal
    el.btnCloseAchievements.addEventListener('click', () => {
      SFX.click();
      closeOverlayChewy(el.achievementsOverlay);
    });
    el.achievementsOverlay.addEventListener('click', (e) => {
      if (e.target === el.achievementsOverlay) {
        closeOverlayChewy(el.achievementsOverlay);
      }
    });

    // Brawl Stars Character Detail Modal
    el.btnCloseCharDetail.addEventListener('click', closeCharDetail);
    if (el.btnDetailSkins) {
      el.btnDetailSkins.addEventListener('click', openCharSkinsModal);
    }
    if (el.btnCloseCharSkins) {
      el.btnCloseCharSkins.addEventListener('click', closeCharSkinsModal);
    }
    if (el.charSkinsOverlay) {
      el.charSkinsOverlay.addEventListener('click', (e) => {
        if (e.target === el.charSkinsOverlay) closeCharSkinsModal();
      });
    }
    if (el.btnDetailHome) {
      el.btnDetailHome.addEventListener('click', () => {
        closeCharDetail();
        switchTab('home');
      });
    }
    el.charDetailOverlay.addEventListener('click', (e) => {
      if (e.target === el.charDetailOverlay) closeCharDetail();
    });
    el.btnDetailPrev.addEventListener('click', () => {
      if (detailCharIdx !== null) openCharDetail(detailCharIdx - 1);
    });
    el.btnDetailNext.addEventListener('click', () => {
      if (detailCharIdx !== null) openCharDetail(detailCharIdx + 1);
    });

    // Audio & Landscape Settings Modal
    function openSettingsModal() {
      SFX.click();
      renderSettingsUI();
      refreshPreloadStatus();
      openOverlayChewy(el.settingsOverlay);
    }
    el.btnOpenSettings.addEventListener('click', openSettingsModal);
    el.btnPauseSettings.addEventListener('click', openSettingsModal);
    el.btnCloseSettings.addEventListener('click', () => {
      SFX.click();
      closeOverlayChewy(el.settingsOverlay);
    });

    // ===================== RESOURCE PRE-DOWNLOAD MANAGER (ZERO-LAG ASSET CACHE) =====================
    let preloadBusy = false;
    let preloadAbortCtrl = null;
    let preloadLastStatus = null;
    let preloadActivePacks = null;
    let preloadLiveProg = null;
    let preloadLastPaintTs = 0;

    function updatePreloadBadges(status) {
      if (!status) return;
      if (el.hdrPreloadDot) {
        el.hdrPreloadDot.classList.toggle('hidden', preloadBusy || status.gameplayDone);
      }
      if (el.btnOpenPreload) {
        el.btnOpenPreload.classList.toggle('is-downloading', preloadBusy);
        el.btnOpenPreload.classList.toggle('is-done', !preloadBusy && status.allDone);
      }
      if (el.settingsPreloadSub) {
        if (preloadBusy) {
          el.settingsPreloadSub.textContent = '리소스 다운로드 진행 중...';
        } else if (status.allDone) {
          el.settingsPreloadSub.textContent = `전체 저장 완료 (${status.cachedFiles}/${status.totalFiles}개)`;
        } else if (status.gameplayDone) {
          el.settingsPreloadSub.textContent = `필수 장애물·배경 완료 · 전체 ${status.cachedFiles}/${status.totalFiles}개`;
        } else {
          el.settingsPreloadSub.textContent = `장애물 · 배경 · 캐릭터 사전 저장 (${status.cachedFiles}/${status.totalFiles}개)`;
        }
      }
      if (el.btnOpenPreloadFromSettings) {
        el.btnOpenPreloadFromSettings.textContent = preloadBusy ? '진행 중' : (status.allDone ? '완료' : '관리');
        el.btnOpenPreloadFromSettings.className = `bs-set-action-btn ${status.allDone && !preloadBusy ? 'emerald' : 'sky'}`;
      }
    }

    function renderPreloadModal(status, liveProg = null, progressOnly = false) {
      if (!status || !el.preloadOverlay) return;
      let pct = status.totalFiles > 0 ? Math.round((status.cachedFiles / status.totalFiles) * 100) : 0;
      const devMb = status.deviceBytes > 0 ? (status.deviceBytes / (1024 * 1024)).toFixed(1) : null;
      const persistTag = status.persisted ? ' · 영구 보관 활성' : '';
      let statusMsg = devMb
        ? `기기 저장소에 ${devMb}MB 저장됨${persistTag} · 나머지를 받으면 렉이 크게 줄어듭니다.`
        : '장애물·계절 배경·캐릭터를 기기 자체에 미리 저장하면 게임 중 렉이 크게 줄어듭니다.';

      if (preloadBusy && liveProg) {
        if (liveProg.phase === 'bake') {
          const bRatio = liveProg.bakeTotal > 0 ? (liveProg.bakeDone / liveProg.bakeTotal) : 1;
          pct = Math.min(99, 95 + Math.round(bRatio * 4));
          statusMsg = `장애물 테두리 사전 최적화 중... (${liveProg.bakeDone}/${liveProg.bakeTotal})`;
        } else {
          const dRatio = liveProg.total > 0 ? (liveProg.done / liveProg.total) : 0;
          pct = Math.min(95, Math.round(dRatio * 95));
          const dlMb = liveProg.bytesDownloaded > 0 ? ` · ${(liveProg.bytesDownloaded / (1024 * 1024)).toFixed(1)}MB` : '';
          statusMsg = `${liveProg.packName || '리소스'} 기기 저장 중... (${liveProg.done}/${liveProg.total}${dlMb})`;
        }
      } else if (status.allDone) {
        pct = 100;
        statusMsg = devMb
          ? `기기 저장 완료 (${devMb}MB${persistTag}) · 로딩 렉 없이 바로 플레이할 수 있습니다.`
          : `모든 리소스 기기 저장 완료${persistTag}! 로딩 렉 없이 바로 플레이할 수 있습니다.`;
      } else if (status.gameplayDone) {
        statusMsg = devMb
          ? `핵심 장애물·배경 저장 완료 (${devMb}MB${persistTag}) · 추가 팩도 기기에 저장할 수 있습니다.`
          : '핵심 장애물·배경 기기 저장 완료! 나머지 팩도 미리 받아두면 더욱 부드럽습니다.';
      }

      if (el.preloadStatusText) el.preloadStatusText.textContent = statusMsg;
      if (el.preloadOverallPct) el.preloadOverallPct.textContent = `${pct}%`;
      if (el.preloadOverallFill) el.preloadOverallFill.style.width = `${pct}%`;
      if (progressOnly) return;

      if (el.preloadPackList) {
        el.preloadPackList.innerHTML = status.packs.map((p) => {
          const isActive = preloadBusy && preloadActivePacks && preloadActivePacks.includes(p.id);
          const badgeCls = p.done ? 'ok' : (p.id === 'gameplay' ? '' : 'sub');
          const badgeTxt = p.done ? '완료' : p.badge;
          const btnCls = p.done
            ? 'bs-set-action-btn bs-preload-pack-btn done'
            : (p.id === 'gameplay' ? 'bs-set-action-btn gold bs-preload-pack-btn' : 'bs-set-action-btn sky bs-preload-pack-btn');
          const btnTxt = p.done ? '완료' : (isActive ? '받는 중' : (preloadBusy ? '대기' : '받기'));
          const disabledAttr = (p.done || preloadBusy) ? 'disabled' : '';
          return `
            <div class="bs-preload-pack${p.done ? ' done' : ''}">
              <div class="bs-preload-pack-info">
                <div class="bs-preload-pack-head">
                  <span class="bs-preload-pack-name">${p.name}</span>
                  <span class="bs-preload-badge ${badgeCls}">${badgeTxt}</span>
                </div>
                <div class="bs-preload-pack-desc">${p.desc}</div>
                <div class="bs-preload-pack-meta">약 ${p.estMb.toFixed(1)}MB · ${p.cached}/${p.total}개 저장됨</div>
              </div>
              <button type="button" class="${btnCls}" data-preload-pack="${p.id}" ${disabledAttr}>${btnTxt}</button>
            </div>
          `;
        }).join('');
      }

      if (el.btnPreloadCancel) el.btnPreloadCancel.classList.toggle('hidden', !preloadBusy);
      if (el.btnPreloadClear) el.btnPreloadClear.disabled = preloadBusy || status.cachedFiles <= 0;
      if (el.btnPreloadAll) {
        if (preloadBusy) {
          el.btnPreloadAll.disabled = true;
          el.btnPreloadAll.className = 'bs-set-action-btn gold';
          el.btnPreloadAll.textContent = '다운로드 중...';
        } else if (status.allDone) {
          el.btnPreloadAll.disabled = true;
          el.btnPreloadAll.className = 'bs-set-action-btn emerald';
          el.btnPreloadAll.textContent = '모두 완료';
        } else {
          el.btnPreloadAll.disabled = false;
          el.btnPreloadAll.className = 'bs-set-action-btn gold';
          el.btnPreloadAll.textContent = '전체 다운로드';
        }
      }
    }

    async function refreshPreloadStatus() {
      if (!Renderer || !Renderer.inspectPreloadCacheStatus) return null;
      const status = await Renderer.inspectPreloadCacheStatus();
      preloadLastStatus = status;
      updatePreloadBadges(status);
      if (el.preloadOverlay && !el.preloadOverlay.classList.contains('hidden')) {
        renderPreloadModal(status, preloadBusy ? preloadLiveProg : null);
      }
      return status;
    }

    function openPreloadModal() {
      SFX.click();
      if (el.settingsOverlay) el.settingsOverlay.classList.add('hidden');
      if (el.preloadOverlay) el.preloadOverlay.classList.remove('hidden');
      if (preloadLastStatus) {
        renderPreloadModal(preloadLastStatus, preloadBusy ? preloadLiveProg : null);
      }
      refreshPreloadStatus();
    }

    async function startPreloadDownload(packIds) {
      if (preloadBusy || !Renderer || !Renderer.downloadPreloadPacks) return;
      SFX.click();
      preloadBusy = true;
      preloadActivePacks = Array.isArray(packIds) ? packIds.slice() : ['gameplay', 'chars', 'extra'];
      preloadAbortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      preloadLiveProg = { phase: 'download', done: 0, total: 1, failed: 0, bytesDownloaded: 0, packName: '리소스 확인' };
      preloadLastPaintTs = 0;

      if (preloadLastStatus) {
        updatePreloadBadges(preloadLastStatus);
        renderPreloadModal(preloadLastStatus, preloadLiveProg);
      }

      let res = null;
      let errCaught = null;
      try {
        const eqChar = (DATA.CHARACTERS && DATA.CHARACTERS.find((c) => c.id === save.selectedChar))
          || (DATA.CHARACTERS && DATA.CHARACTERS[0])
          || null;
        const eqSkin = eqChar ? getEquippedSkin(eqChar.id) : null;

        res = await Renderer.downloadPreloadPacks(
          preloadActivePacks,
          (prog) => {
            preloadLiveProg = prog;
            const now = performance.now();
            if (prog.phase !== 'download' || prog.done >= prog.total || (now - preloadLastPaintTs) >= 45) {
              preloadLastPaintTs = now;
              if (preloadLastStatus && el.preloadOverlay && !el.preloadOverlay.classList.contains('hidden')) {
                renderPreloadModal(preloadLastStatus, prog, true);
              }
            }
          },
          {
            signal: preloadAbortCtrl ? preloadAbortCtrl.signal : null,
            equippedChar: eqChar,
            equippedSkin: eqSkin
          }
        );
      } catch (err) {
        errCaught = err;
      } finally {
        preloadBusy = false;
        preloadAbortCtrl = null;
        preloadActivePacks = null;
        preloadLiveProg = null;
        try { await refreshPreloadStatus(); } catch (_) {}
      }

      if (errCaught) {
        showToast('다운로드 중 오류가 발생했습니다. 다시 시도해주세요.');
      } else if (res && res.cancelled) {
        showToast('다운로드를 취소했습니다. 이미 기기에 저장된 파일은 유지됩니다.');
      } else if (res && res.failed > 0) {
        showToast(`일부 파일(${res.failed}개)을 받지 못했습니다. 네트워크 확인 후 다시 시도해주세요.`);
      } else {
        if (SFX.coin) SFX.coin();
        showToast('기기에 리소스 저장 완료! 게임 중 렉이 크게 줄어듭니다.');
      }
    }

    if (el.btnOpenPreload) el.btnOpenPreload.addEventListener('click', openPreloadModal);
    if (el.btnOpenPreloadFromSettings) el.btnOpenPreloadFromSettings.addEventListener('click', openPreloadModal);
    if (el.btnClosePreload) {
      el.btnClosePreload.addEventListener('click', () => {
        SFX.click();
        if (el.preloadOverlay) el.preloadOverlay.classList.add('hidden');
      });
    }
    if (el.preloadOverlay) {
      el.preloadOverlay.addEventListener('click', (e) => {
        if (e.target === el.preloadOverlay) {
          SFX.click();
          el.preloadOverlay.classList.add('hidden');
        }
      });
    }
    if (el.preloadPackList) {
      el.preloadPackList.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-preload-pack]');
        if (!btn || btn.disabled) return;
        startPreloadDownload([btn.dataset.preloadPack]);
      });
    }
    if (el.btnPreloadAll) {
      el.btnPreloadAll.addEventListener('click', () => {
        startPreloadDownload(['gameplay', 'chars', 'extra']);
      });
    }
    if (el.btnPreloadCancel) {
      el.btnPreloadCancel.addEventListener('click', () => {
        SFX.click();
        if (preloadAbortCtrl) preloadAbortCtrl.abort();
      });
    }
    if (el.btnPreloadClear) {
      el.btnPreloadClear.addEventListener('click', async () => {
        if (preloadBusy || !Renderer || !Renderer.clearPreloadCache) return;
        SFX.click();
        await Renderer.clearPreloadCache();
        await refreshPreloadStatus();
        showToast('저장된 리소스 캐시를 비웠습니다.');
      });
    }
    setTimeout(() => { refreshPreloadStatus(); }, 1600);
    if (el.btnSettingsOk) {
      el.btnSettingsOk.addEventListener('click', () => {
        SFX.click();
        el.settingsOverlay.classList.add('hidden');
      });
    }
    if (el.btnReplayTutorial) {
      el.btnReplayTutorial.addEventListener('click', () => {
        SFX.click();
        el.settingsOverlay.classList.add('hidden');
        startTutorialRun();
      });
    }
    if (el.btnTutRunSkip) {
      el.btnTutRunSkip.addEventListener('click', () => {
        SFX.click();
        finishTutorialRun(true);
      });
    }
    if (el.btnTutDoneHome) {
      el.btnTutDoneHome.addEventListener('click', () => {
        exitRunToHome();
      });
    }
    if (el.btnTutDonePlay) {
      el.btnTutDonePlay.addEventListener('click', () => {
        SFX.click();
        if (el.tutCompleteOverlay) el.tutCompleteOverlay.classList.add('hidden');
        const ch = DATA.CHARACTERS[previewCharIdx] || DATA.CHARACTERS[0];
        if (isCharUnlocked(ch.id)) {
          save.selectedChar = ch.id;
          persistSave();
        }
        startRun();
      });
    }
    el.settingsOverlay.addEventListener('click', (e) => {
      if (e.target === el.settingsOverlay) {
        el.settingsOverlay.classList.add('hidden');
      }
    });

    // Brawl Stars Style Control Layout Editor (Jump / Slide / Umbrella / Mask Size & Position)
    let ctrlEdDraft = null;
    let ctrlEdSelected = 'jump';
    let ctrlEdReturnSettings = false;
    let ctrlEdDrag = null;
    const ctrlEdNodes = el.ctrlEdStage ? Array.from(el.ctrlEdStage.querySelectorAll('.ctrl-ed-node')) : [];

    function selectCtrlEdButton(id) {
      if (!CTRL_LAYOUT_KEYS.includes(id)) id = 'jump';
      ctrlEdSelected = id;
      ctrlEdNodes.forEach((node) => {
        node.classList.toggle('selected', node.dataset.ctrlId === id);
      });
      if (el.ctrlEdSelectedName) {
        el.ctrlEdSelectedName.textContent = CTRL_LAYOUT_LABELS[id] || id;
      }
      if (ctrlEdDraft && ctrlEdDraft[id]) {
        const pct = Math.round(clampCtrlVal(ctrlEdDraft[id].scale, 0.6, 1.5, 1) * 100);
        if (el.rngCtrlSize) {
          el.rngCtrlSize.value = String(pct);
          el.rngCtrlSize.style.setProperty('--pct', `${Math.round(((pct - 60) / 90) * 100)}%`);
        }
        if (el.lblCtrlSize) el.lblCtrlSize.textContent = pct + '%';

        const opPct = Math.round(clampCtrlVal(ctrlEdDraft[id].opacity, 0.15, 1, 0.85) * 100);
        if (el.rngCtrlOpacity) {
          el.rngCtrlOpacity.value = String(opPct);
          el.rngCtrlOpacity.style.setProperty('--pct', `${Math.round(((opPct - 15) / 85) * 100)}%`);
        }
        if (el.lblCtrlOpacity) el.lblCtrlOpacity.textContent = opPct + '%';
      }
    }

    function renderCtrlEdNodes() {
      if (!ctrlEdDraft) return;
      updateControlKeyBadges();
      ctrlEdNodes.forEach((node) => {
        const id = node.dataset.ctrlId;
        const cfg = ctrlEdDraft[id];
        if (!cfg) return;
        node.style.left = cfg.x + '%';
        node.style.top = cfg.y + '%';
        node.style.setProperty('--btn-scale', String(cfg.scale));
        node.style.setProperty('--btn-opacity', String(cfg.opacity));
      });
      selectCtrlEdButton(ctrlEdSelected);
    }

    function openControlEditor() {
      if (!el.ctrlEditorOverlay) return;
      ctrlEdDraft = normalizeControlLayout(save.controlLayout);
      ctrlEdReturnSettings = Boolean(el.settingsOverlay && !el.settingsOverlay.classList.contains('hidden'));
      if (el.settingsOverlay) el.settingsOverlay.classList.add('hidden');
      el.ctrlEditorOverlay.classList.remove('hidden');
      renderCtrlEdNodes();
    }

    function closeControlEditor(reopenSettings) {
      ctrlEdDrag = null;
      if (el.ctrlEditorOverlay) el.ctrlEditorOverlay.classList.add('hidden');
      if (reopenSettings && ctrlEdReturnSettings && el.settingsOverlay) {
        renderSettingsUI();
        el.settingsOverlay.classList.remove('hidden');
      }
    }

    if (el.btnOpenCtrlEditor) {
      el.btnOpenCtrlEditor.addEventListener('click', () => {
        SFX.click();
        openControlEditor();
      });
    }

    ctrlEdNodes.forEach((node) => {
      const id = node.dataset.ctrlId;
      node.addEventListener('pointerdown', (e) => {
        if (!ctrlEdDraft || !el.ctrlEdStage) return;
        if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        selectCtrlEdButton(id);
        const rect = el.ctrlEdStage.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 10) return;
        const cfg = ctrlEdDraft[id] || DEFAULT_CONTROL_LAYOUT[id];
        const centerX = rect.left + (cfg.x / 100) * rect.width;
        const centerY = rect.top + (cfg.y / 100) * rect.height;
        ctrlEdDrag = {
          id,
          pointerId: e.pointerId,
          offsetX: e.clientX - centerX,
          offsetY: e.clientY - centerY
        };
        try { node.setPointerCapture(e.pointerId); } catch {}
      });

      node.addEventListener('pointermove', (e) => {
        if (!ctrlEdDrag || ctrlEdDrag.id !== id || ctrlEdDrag.pointerId !== e.pointerId || !ctrlEdDraft || !el.ctrlEdStage) return;
        e.preventDefault();
        const rect = el.ctrlEdStage.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 10) return;
        const cx = e.clientX - ctrlEdDrag.offsetX;
        const cy = e.clientY - ctrlEdDrag.offsetY;
        const xPct = Math.round(Math.max(6, Math.min(94, ((cx - rect.left) / rect.width) * 100)) * 10) / 10;
        const yPct = Math.round(Math.max(22, Math.min(92, ((cy - rect.top) / rect.height) * 100)) * 10) / 10;
        ctrlEdDraft.customized = true;
        ctrlEdDraft[id].x = xPct;
        ctrlEdDraft[id].y = yPct;
        node.style.left = xPct + '%';
        node.style.top = yPct + '%';
      });

      const endCtrlDrag = (e) => {
        if (!ctrlEdDrag || ctrlEdDrag.pointerId !== e.pointerId) return;
        ctrlEdDrag = null;
        try { node.releasePointerCapture(e.pointerId); } catch {}
      };
      node.addEventListener('pointerup', endCtrlDrag);
      node.addEventListener('pointercancel', endCtrlDrag);
    });

    if (el.rngCtrlSize) {
      el.rngCtrlSize.addEventListener('input', () => {
        if (!ctrlEdDraft || !ctrlEdDraft[ctrlEdSelected]) return;
        const scale = clampCtrlVal(Number(el.rngCtrlSize.value) / 100, 0.6, 1.5, 1);
        const pct = Math.round(scale * 100);
        ctrlEdDraft.customized = true;
        ctrlEdDraft[ctrlEdSelected].scale = scale;
        el.rngCtrlSize.style.setProperty('--pct', `${Math.round(((pct - 60) / 90) * 100)}%`);
        if (el.lblCtrlSize) el.lblCtrlSize.textContent = pct + '%';
        const activeNode = ctrlEdNodes.find((n) => n.dataset.ctrlId === ctrlEdSelected);
        if (activeNode) activeNode.style.setProperty('--btn-scale', String(scale));
      });
    }

    if (el.rngCtrlOpacity) {
      el.rngCtrlOpacity.addEventListener('input', () => {
        if (!ctrlEdDraft || !ctrlEdDraft[ctrlEdSelected]) return;
        const opacity = clampCtrlVal(Number(el.rngCtrlOpacity.value) / 100, 0.15, 1, 0.85);
        const pct = Math.round(opacity * 100);
        ctrlEdDraft[ctrlEdSelected].opacity = opacity;
        el.rngCtrlOpacity.style.setProperty('--pct', `${Math.round(((pct - 15) / 85) * 100)}%`);
        if (el.lblCtrlOpacity) el.lblCtrlOpacity.textContent = pct + '%';
        const activeNode = ctrlEdNodes.find((n) => n.dataset.ctrlId === ctrlEdSelected);
        if (activeNode) activeNode.style.setProperty('--btn-opacity', String(opacity));
      });
    }

    if (el.btnCtrlEdReset) {
      el.btnCtrlEdReset.addEventListener('click', () => {
        SFX.click();
        ctrlEdDraft = normalizeControlLayout(null);
        renderCtrlEdNodes();
        showToast('기본 위치·크기·투명도로 초기화했습니다.');
      });
    }

    if (el.btnCtrlEdCancel) {
      el.btnCtrlEdCancel.addEventListener('click', () => {
        SFX.click();
        closeControlEditor(true);
      });
    }

    if (el.btnCtrlEdSave) {
      el.btnCtrlEdSave.addEventListener('click', () => {
        SFX.click();
        save.controlLayout = normalizeControlLayout(ctrlEdDraft);
        persistSave();
        applyControlLayout();
        closeControlEditor(true);
        showToast('조작 버튼 설정이 저장되었습니다.');
      });
    }

    // PC-Only Custom Keyboard Keybinding Editor
    let keybindListeningAction = null;
    let keybindReturnSettings = false;

    function renderKeybindList() {
      if (!el.keybindList) return;
      const kb = normalizeKeyBinds(save && save.keyBinds);
      if (el.keybindGuideBanner) {
        if (keybindListeningAction) {
          const meta = KEY_BIND_META[keybindListeningAction] || { name: keybindListeningAction };
          el.keybindGuideBanner.classList.add('listening');
          el.keybindGuideBanner.textContent = keybindListeningAction === 'pause'
            ? `[${meta.name}]에 지정할 키보드를 누르세요...`
            : `[${meta.name}]에 지정할 키보드를 누르세요... (ESC: 입력 취소)`;
        } else {
          el.keybindGuideBanner.classList.remove('listening');
          el.keybindGuideBanner.textContent = '변경할 키 버튼을 클릭한 뒤 원하는 키보드를 누르세요';
        }
      }
      el.keybindList.innerHTML = '';
      KEY_BIND_ACTIONS.forEach((act) => {
        const meta = KEY_BIND_META[act] || { name: act, sub: '' };
        const isListening = keybindListeningAction === act;
        const row = document.createElement('div');
        row.className = 'keybind-row';
        row.innerHTML = `
          <div class="keybind-row-meta">
            <span class="keybind-row-name">${meta.name}</span>
            <span class="keybind-row-sub">${meta.sub}</span>
          </div>
        `;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `keybind-key-btn${isListening ? ' listening' : ''}`;
        btn.textContent = isListening ? '키 입력 대기...' : formatKeyCodeLabel(kb[act], false);
        btn.addEventListener('click', () => {
          SFX.click();
          keybindListeningAction = isListening ? null : act;
          renderKeybindList();
        });
        row.appendChild(btn);
        el.keybindList.appendChild(row);
      });
    }

    function openKeybindEditor() {
      if (!isPcClient() || !el.keybindOverlay) return;
      keybindListeningAction = null;
      keybindReturnSettings = Boolean(el.settingsOverlay && !el.settingsOverlay.classList.contains('hidden'));
      if (el.settingsOverlay) el.settingsOverlay.classList.add('hidden');
      renderKeybindList();
      el.keybindOverlay.classList.remove('hidden');
    }

    function closeKeybindEditor(reopenSettings) {
      keybindListeningAction = null;
      if (el.keybindOverlay) el.keybindOverlay.classList.add('hidden');
      if (reopenSettings && keybindReturnSettings && el.settingsOverlay) {
        renderSettingsUI();
        el.settingsOverlay.classList.remove('hidden');
      }
    }

    if (el.btnOpenKeybindEditor) {
      el.btnOpenKeybindEditor.addEventListener('click', () => {
        SFX.click();
        openKeybindEditor();
      });
    }
    if (el.btnCloseKeybind) {
      el.btnCloseKeybind.addEventListener('click', () => {
        SFX.click();
        closeKeybindEditor(true);
      });
    }
    if (el.btnKeybindDone) {
      el.btnKeybindDone.addEventListener('click', () => {
        SFX.click();
        closeKeybindEditor(true);
      });
    }
    if (el.btnKeybindReset) {
      el.btnKeybindReset.addEventListener('click', () => {
        SFX.click();
        keybindListeningAction = null;
        save.keyBinds = normalizeKeyBinds(null);
        persistSave();
        updateControlKeyBadges();
        renderKeybindList();
        showToast('키보드 조작키를 기본값으로 초기화했습니다.');
      });
    }
    if (el.keybindOverlay) {
      el.keybindOverlay.addEventListener('click', (e) => {
        if (e.target === el.keybindOverlay) {
          SFX.click();
          closeKeybindEditor(true);
        }
      });
    }

    function saveAudioState() {
      save.audioSettings = SFX.getSettings();
      persistSave();
      renderSettingsUI();
    }

    el.chkBgmOn.addEventListener('click', () => {
      SFX.toggleBgm();
      SFX.click();
      saveAudioState();
    });
    el.rngBgmVol.addEventListener('input', () => {
      const v = Number(el.rngBgmVol.value) / 100;
      SFX.applySettings({ bgmVol: v, bgmOn: v > 0 });
      saveAudioState();
    });
    el.chkSfxOn.addEventListener('click', () => {
      SFX.toggleSfx();
      SFX.click();
      saveAudioState();
    });
    el.rngSfxVol.addEventListener('input', () => {
      const v = Number(el.rngSfxVol.value) / 100;
      SFX.applySettings({ sfxVol: v, sfxOn: v > 0 });
      saveAudioState();
    });
    if (el.chkHideCompOpp) {
      el.chkHideCompOpp.addEventListener('click', () => {
        SFX.click();
        save.gameSettings = save.gameSettings || { hideCompOpponents: false };
        save.gameSettings.hideCompOpponents = !save.gameSettings.hideCompOpponents;
        if (run) {
          run.hideCompOpponents = Boolean(save.gameSettings.hideCompOpponents);
        }
        persistSave();
        renderSettingsUI();
        showToast(save.gameSettings.hideCompOpponents
          ? '경쟁전 상대 숨기기 ON (상대 러너가 표시되지 않습니다)'
          : '경쟁전 상대 숨기기 OFF (상대 러너가 투명하게 표시됩니다)');
      });
    }
    if (el.btnLandscapeRun) el.btnLandscapeRun.addEventListener('click', toggleLandscapeFullscreen);

    // Hardware Landscape Lock Guard & Event Hooks
    syncRotateGuardCopy();
    if (el.btnRotateLock) {
      el.btnRotateLock.addEventListener('click', () => {
        SFX.click();
        if (isAppleTouchDevice()) {
          showToast('아이폰은 기기를 가로로 돌리면 자동으로 가로 화면으로 전환됩니다!');
          return;
        }
        tryAutoLockLandscape(true);
      });
    }
    window.addEventListener('orientationchange', () => {
      try { tryAutoLockLandscape(false); } catch {}
    });

    // iPhone App Style Dynamic Bottom Menu Bar (Home fixed; non-home hides on scroll down, shows on scroll up / bottom-edge swipe or tap)
    const scrollRoot = el.appScrollShell || el.tabContainer;
    if (scrollRoot) {
      const scrollTopMap = new WeakMap();
      let touchStartY = 0;
      let touchStartX = 0;
      let touchTracking = false;

      // Capture-phase scroll catches unified #app-scroll-shell AND any inner scrollable panes just like iOS UIScrollView!
      scrollRoot.addEventListener('scroll', (e) => {
        if (currentTab === 'home') return;
        const target = e.target;
        if (!target || typeof target.scrollTop !== 'number') return;
        const st = target.scrollTop;
        const prev = scrollTopMap.has(target) ? scrollTopMap.get(target) : st;
        const delta = st - prev;
        scrollTopMap.set(target, st);
        if (st <= 8) {
          setDynamicDockCollapsed(false);
        } else if (delta > 6 && st > 16) {
          setDynamicDockCollapsed(true);
        } else if (delta < -6) {
          setDynamicDockCollapsed(false);
        }
      }, { capture: true, passive: true });

      document.addEventListener('touchstart', (e) => {
        if (currentTab === 'home' || !e || !e.touches || !e.touches.length) return;
        const t = e.touches[0];
        touchStartY = t.clientY;
        touchStartX = t.clientX;
        touchTracking = true;
        // Tapping near the bottom edge while bar is collapsed brings it back like iOS Safari
        if (dockCollapsed && touchStartY >= window.innerHeight - 36) {
          setDynamicDockCollapsed(false);
          touchTracking = false;
        }
      }, { passive: true });

      document.addEventListener('touchmove', (e) => {
        if (!touchTracking || currentTab === 'home' || !e || !e.touches || !e.touches.length) return;
        const t = e.touches[0];
        const dy = t.clientY - touchStartY;
        const dx = Math.abs(t.clientX - touchStartX);
        if (dx > Math.abs(dy) * 1.25) return; // ignore horizontal swipes (e.g. horizontal carousels)
        const fromBottomEdge = touchStartY >= window.innerHeight - 68;
        if (dy > 20 || (fromBottomEdge && dy < -18)) {
          setDynamicDockCollapsed(false);
          touchTracking = false;
        } else if (dy < -24 && !fromBottomEdge) {
          setDynamicDockCollapsed(true);
          touchTracking = false;
        }
      }, { passive: true });

      scrollRoot.addEventListener('wheel', (e) => {
        if (currentTab === 'home' || !e) return;
        if (e.deltaY > 10) {
          setDynamicDockCollapsed(true);
        } else if (e.deltaY < -10) {
          setDynamicDockCollapsed(false);
        }
      }, { passive: true });
    }

    // Auto-pause active run + keepalive cloud save flush on leave + auto cloud pull & landscape re-lock on return!
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        releaseAllControlButtons();
        if (run && run.active && run.gameMode !== 'competitive' && (!paused || runCountdownActive)) {
          openPauseOverlay(false);
        }
        if (ONLINE && save && save.auth && save.auth.loggedIn && ONLINE.isRankedProvider(save.auth.provider) && save.auth.uid && cloudHydratedUid === save.auth.uid) {
          try { ONLINE.saveCloudUserSave(save.auth.uid, save, true); } catch {}
        }
      } else {
        try { tryAutoLockLandscape(false); } catch {}
        if (!run || !run.active) {
          // Returning from another device/tab -> pull latest cloud progress automatically!
          if (ONLINE && save && save.auth && save.auth.loggedIn && ONLINE.isRankedProvider(save.auth.provider) && save.auth.uid) {
            syncAccountWithCloud(save.auth, { minIntervalMs: 8000 });
          }
          try { triggerAutoAttendanceOnHomeEntry(); } catch {}
        }
      }
    });
    window.addEventListener('pagehide', () => {
      if (ONLINE && save && save.auth && save.auth.loggedIn && ONLINE.isRankedProvider(save.auth.provider) && save.auth.uid && cloudHydratedUid === save.auth.uid) {
        try { ONLINE.saveCloudUserSave(save.auth.uid, save, true); } catch {}
      }
    });
    document.addEventListener('fullscreenchange', renderSettingsUI);

    if (el.btnPrevChar) {
      el.btnPrevChar.addEventListener('click', () => {
        SFX.click();
        previewCharIdx = (previewCharIdx - 1 + DATA.CHARACTERS.length) % DATA.CHARACTERS.length;
        const ch = DATA.CHARACTERS[previewCharIdx];
        if (isCharUnlocked(ch.id)) {
          save.selectedChar = ch.id;
          persistSave();
          renderProfileUI();
        }
        renderHomeCharStage();
      });
    }

    if (el.btnNextChar) {
      el.btnNextChar.addEventListener('click', () => {
        SFX.click();
        previewCharIdx = (previewCharIdx + 1) % DATA.CHARACTERS.length;
        const ch = DATA.CHARACTERS[previewCharIdx];
        if (isCharUnlocked(ch.id)) {
          save.selectedChar = ch.id;
          persistSave();
          renderProfileUI();
        }
        renderHomeCharStage();
      });
    }

    el.btnPlayStart.addEventListener('click', () => {
      closeHomeModeDrawer();
      try {
        try { tryAutoLockLandscape(true); } catch {}
        const ch = DATA.CHARACTERS[previewCharIdx] || DATA.CHARACTERS[0];
        if (!isCharUnlocked(ch.id)) {
          openCharDetail(previewCharIdx);
          return;
        }
        save.selectedChar = ch.id;
        persistSave();
        if (selectedGameMode === 'competitive') {
          startCompetitiveMatchmaking();
        } else if (selectedGameMode === 'today_weather') {
          launchRunWithAppleTransition({ mode: 'today_weather' });
        } else {
          launchRunWithAppleTransition({ mode: 'normal' });
        }
      } catch (err) {
        showToast(`시작 오류: ${(err && err.message) || '다시 시도해주세요'}`);
      }
    });

    // Runner Controls + Gear Toggles (All 4 use crisp Up/Down sprite swap + stuck-proof multi-touch!)
    bindControlButton(el.btnJump, doJumpPress, doJumpRelease);
    bindControlButton(el.btnSlide, doSlideStart, doSlideEnd);
    bindControlButton(el.btnToggleUmbrella, toggleUmbrella, () => {}, { isToggle: true });
    bindControlButton(el.btnToggleMask, toggleMask, () => {}, { isToggle: true });

    el.btnPauseRun.addEventListener('click', () => {
      openPauseOverlay(true);
    });

    el.btnResumeRun.addEventListener('click', () => {
      resumeRunWithCountdown(true);
    });

    el.btnQuitHome.addEventListener('click', () => {
      if (run && run.spectatingAlly) {
        SFX.click();
        finishCompAllySpectate(true);
      } else if (run && run.gameMode === 'competitive' && run.compMatch && !run.compMatch.finished) {
        leaveCompetitiveRunEarly();
      } else {
        exitRunToHome();
      }
    });
    el.btnResultHome.addEventListener('pointerdown', () => el.btnResultHome.classList.add('pressed'));
    el.btnResultHome.addEventListener('pointerup', () => el.btnResultHome.classList.remove('pressed'));
    el.btnResultHome.addEventListener('pointercancel', () => el.btnResultHome.classList.remove('pressed'));
    el.btnResultHome.addEventListener('pointerleave', () => el.btnResultHome.classList.remove('pressed'));
    el.btnResultHome.addEventListener('click', exitRunToHome);

    // Intro Tap-to-Start (When Logged In: Tap Prompt or Background Enters Home; When Logged Out: Use Login Buttons Below Logo!)
    let introLeaving = false;

    function enterFromIntro(ev) {
      if (!save.auth || !save.auth.loggedIn) return;
      if (ev && ev.target && ev.target.closest && ev.target.closest('#btn-intro-switch-acc')) return;
      if (introLeaving || !el.introOverlay || el.introOverlay.classList.contains('hidden')) return;
      introLeaving = true;
      dismissIntroToHome();
      setTimeout(() => { introLeaving = false; }, 400);
    }

    el.introOverlay.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('button')) return;
      enterFromIntro(e);
    });
    let bgmUnlocked = false;
    function unlockBgmOnGesture() {
      if (bgmUnlocked) return;
      if (window.StudioIntro && window.StudioIntro.isActive()) return;
      if (el.introOverlay && !el.introOverlay.classList.contains('hidden')) return;
      bgmUnlocked = true;
      window.removeEventListener('pointerdown', unlockBgmOnGesture);
      try {
        SFX.startBgm();
        if (!run || !run.active) SFX.setBgmMode(getLobbyBgmMode());
      } catch {}
    }
    let firstGestureLandscapeTried = false;
    function onFirstPointerGesture() {
      if (!firstGestureLandscapeTried) {
        firstGestureLandscapeTried = true;
        window.removeEventListener('pointerdown', onFirstPointerGesture);
        try { tryAutoLockLandscape(true); } catch {}
      }
    }
    window.addEventListener('pointerdown', onFirstPointerGesture, { passive: true });
    window.addEventListener('pointerdown', unlockBgmOnGesture);

    // Desktop Keyboard Controls (Customizable on PC; defaults: Space Jump, ↓ Slide, Q Umbrella, E Mask, Esc Pause)
    window.addEventListener('keydown', (e) => {
      if (window.StudioIntro && window.StudioIntro.isActive()) {
        if (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape') {
          e.preventDefault();
        }
        return;
      }
      if (el.keybindOverlay && !el.keybindOverlay.classList.contains('hidden')) {
        e.preventDefault();
        if (e.repeat) return;
        if (keybindListeningAction) {
          if (e.code === 'Escape' && keybindListeningAction !== 'pause') {
            keybindListeningAction = null;
            SFX.click();
            renderKeybindList();
            showToast('키 변경이 취소되었습니다.');
            return;
          }
          if (!isBindableKeyCode(e.code)) {
            SFX.hit();
            showToast('이 키는 조작키로 지정할 수 없습니다.');
            return;
          }
          const kb = normalizeKeyBinds(save.keyBinds);
          const targetAct = keybindListeningAction;
          const prevCode = kb[targetAct];
          const conflictAct = KEY_BIND_ACTIONS.find((a) => a !== targetAct && kb[a] === e.code);
          kb[targetAct] = e.code;
          if (conflictAct) {
            kb[conflictAct] = prevCode;
          }
          save.keyBinds = normalizeKeyBinds(kb);
          keybindListeningAction = null;
          SFX.buy();
          persistSave();
          updateControlKeyBadges();
          renderKeybindList();
          const tgtLabel = (KEY_BIND_META[targetAct] && KEY_BIND_META[targetAct].name) || targetAct;
          const keyLabel = formatKeyCodeLabel(e.code, false);
          if (conflictAct) {
            const confLabel = (KEY_BIND_META[conflictAct] && KEY_BIND_META[conflictAct].name) || conflictAct;
            showToast(`[${tgtLabel}] 키를 ${keyLabel}로 변경했습니다 (${confLabel}와 교환)`);
          } else {
            showToast(`[${tgtLabel}] 키를 ${keyLabel}로 변경했습니다.`);
          }
          return;
        }
        if (e.code === 'Escape') {
          SFX.click();
          closeKeybindEditor(true);
        }
        return;
      }
      if (el.ctrlEditorOverlay && !el.ctrlEditorOverlay.classList.contains('hidden')) {
        if (e.code === 'Escape') {
          e.preventDefault();
          closeControlEditor(true);
        }
        return;
      }
      if (!el.introOverlay.classList.contains('hidden')) {
        if (e.code === 'Space' || e.code === 'Enter') {
          e.preventDefault();
          enterFromIntro();
        }
        return;
      }
      if (!run || !run.active) return;
      if (e.repeat) return;
      if (run.spectatingAlly) {
        return;
      }
      const action = resolveKeyAction(e.code, save && save.keyBinds);
      if (action === 'jump') {
        e.preventDefault();
        el.btnJump.classList.add('pressed');
        doJumpPress();
      } else if (action === 'slide') {
        e.preventDefault();
        el.btnSlide.classList.add('pressed');
        doSlideStart();
      } else if (action === 'umbrella') {
        e.preventDefault();
        el.btnToggleUmbrella.classList.add('pressed');
        toggleUmbrella();
      } else if (action === 'mask') {
        const chKeyE = getCharDef(run.charId);
        if (chKeyE && chKeyE.alwaysMask && !run.isTutorial) return;
        e.preventDefault();
        el.btnToggleMask.classList.add('pressed');
        toggleMask();
      } else if (action === 'pause') {
        e.preventDefault();
        if (run.gameMode === 'competitive') return;
        if (el.pauseOverlay && !el.pauseOverlay.classList.contains('hidden')) {
          resumeRunWithCountdown(true);
        } else {
          openPauseOverlay(true);
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (!run) return;
      const action = resolveKeyAction(e.code, save && save.keyBinds);
      if (action === 'jump') {
        el.btnJump.classList.remove('pressed');
        doJumpRelease();
      } else if (action === 'slide') {
        el.btnSlide.classList.remove('pressed');
        doSlideEnd();
      } else if (action === 'umbrella') {
        el.btnToggleUmbrella.classList.remove('pressed');
      } else if (action === 'mask') {
        el.btnToggleMask.classList.remove('pressed');
      }
    });
  }

  function initHomePetals() {
    const layer = el.homePetalsLayer;
    if (!layer || layer.dataset.ready === '1') return;
    layer.dataset.ready = '1';
    const count = 18;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const wrap = document.createElement('span');
      wrap.className = 'home-petal-wrap';
      const startX = -6 + (i / count) * 112 + (Math.random() - 0.5) * 8;
      const dur = 8.2 + Math.random() * 6.8;
      const delay = -(Math.random() * dur);
      const drift = 75 + Math.random() * 120;
      const swayDur = 2.6 + Math.random() * 2.2;
      const swayAmp = 14 + Math.random() * 24;
      const size = 12 + Math.random() * 12;
      const op = 0.2 + Math.random() * 0.16;
      const rot0 = Math.round(Math.random() * 360);
      wrap.style.setProperty('--px', `${startX.toFixed(1)}%`);
      wrap.style.setProperty('--dur', `${dur.toFixed(2)}s`);
      wrap.style.setProperty('--delay', `${delay.toFixed(2)}s`);
      wrap.style.setProperty('--drift', `${drift.toFixed(0)}px`);
      wrap.style.setProperty('--op', op.toFixed(2));

      const img = document.createElement('img');
      img.src = 'assets/world/nat_sp_petal.png';
      img.alt = '';
      img.className = 'home-petal-img';
      img.style.setProperty('--sz', `${size.toFixed(0)}px`);
      img.style.setProperty('--sway-dur', `${swayDur.toFixed(2)}s`);
      img.style.setProperty('--sway-amp', `${swayAmp.toFixed(0)}px`);
      img.style.setProperty('--rot0', `${rot0}deg`);
      wrap.appendChild(img);
      frag.appendChild(wrap);
    }
    layer.appendChild(frag);
  }

  function initHomeRain() {
    const layer = el.homeRainLayer;
    if (!layer || layer.dataset.ready === '1') return;
    layer.dataset.ready = '1';
    const frag = document.createDocumentFragment();

    // 44 Layered Diagonal Moonlit Rain Streaks (Far / Mid / Near depth planes)
    const dropCount = 44;
    for (let i = 0; i < dropCount; i++) {
      const drop = document.createElement('span');
      const plane = i % 5 === 0 ? 'near' : (i % 2 === 0 ? 'mid' : 'far');
      drop.className = `home-rain-drop ${plane}`;
      const startX = -4 + (i / dropCount) * 116 + (Math.random() - 0.5) * 4;
      const dur = plane === 'near'
        ? (0.58 + Math.random() * 0.22)
        : (plane === 'mid' ? (0.76 + Math.random() * 0.28) : (0.98 + Math.random() * 0.36));
      const delay = -(Math.random() * dur);
      const len = plane === 'near'
        ? (34 + Math.random() * 18)
        : (plane === 'mid' ? (22 + Math.random() * 14) : (14 + Math.random() * 10));
      const op = plane === 'near'
        ? (0.56 + Math.random() * 0.22)
        : (plane === 'mid' ? (0.36 + Math.random() * 0.18) : (0.2 + Math.random() * 0.14));

      drop.style.setProperty('--rx', `${startX.toFixed(1)}%`);
      drop.style.setProperty('--rdur', `${dur.toFixed(2)}s`);
      drop.style.setProperty('--rdelay', `${delay.toFixed(2)}s`);
      drop.style.setProperty('--rlen', `${len.toFixed(0)}px`);
      drop.style.setProperty('--rop', op.toFixed(2));
      frag.appendChild(drop);
    }

    // 14 Wet Cobblestone Splash Ripples along bottom reflecting plaza
    const rippleCount = 14;
    for (let j = 0; j < rippleCount; j++) {
      const rip = document.createElement('span');
      rip.className = 'home-rain-ripple';
      const rx = 5 + (j / rippleCount) * 90 + (Math.random() - 0.5) * 5;
      const rb = 4 + Math.random() * 17;
      const dur = 0.85 + Math.random() * 0.85;
      const delay = -(Math.random() * dur);
      const sz = 16 + Math.random() * 16;
      rip.style.setProperty('--px', `${rx.toFixed(1)}%`);
      rip.style.setProperty('--pb', `${rb.toFixed(1)}%`);
      rip.style.setProperty('--dur', `${dur.toFixed(2)}s`);
      rip.style.setProperty('--delay', `${delay.toFixed(2)}s`);
      rip.style.setProperty('--sz', `${sz.toFixed(0)}px`);
      frag.appendChild(rip);
    }

    layer.appendChild(frag);
  }

  // ===================== GLOBAL ERROR GUARD & BOOT =====================
  window.addEventListener('error', (ev) => {
    try {
      if (ev && ev.message) showToast(`오류: ${ev.message}`);
    } catch {}
  });
  capturePendingFriendInviteFromUrl();
  setupEvents();
  initHomePetals();
  applyHomeBackgroundTheme();
  if (Renderer && Renderer.preloadSeason) Renderer.preloadSeason('spring');
  checkAndAwardCompSeasonReward();
  refreshAllMenus();
  renderIntroAuthState();
  refreshLiveWeatherUI(false);
  refreshFriendsDirectory({ silent: true });
  if (save && save.auth && save.auth.loggedIn && ONLINE && ONLINE.isRankedProvider && ONLINE.isRankedProvider(save.auth.provider)) {
    syncMyTrophyProfile({ skipFriendSync: true });
  }
  if (window.StudioIntro && typeof window.StudioIntro.play === 'function') {
    window.StudioIntro.play(() => {
      // If OAuth redirect already bypassed title screen into lobby, start menu BGM cleanly after studio splash ends
      if (el.introOverlay && el.introOverlay.classList.contains('hidden') && (!run || !run.active)) {
        try {
          SFX.startBgm();
          SFX.setBgmMode(getLobbyBgmMode());
        } catch {}
      }
    });
  }

  // Handle Real Firebase OAuth Redirect / Persistent Session Restoration & Cross-Device Cloud Pull!
  if (ONLINE && ONLINE.onCloudSyncStatusChange) {
    ONLINE.onCloudSyncStatusChange(() => {
      try { renderProfileUI(); } catch {}
    });
  }
  if (ONLINE && ONLINE.hasFirebaseAuth()) {
    const startAuthListeners = () => {
      ONLINE.checkRedirectLoginResult().then(async (redirectProfile) => {
        if (redirectProfile) {
          if (window.StudioIntro && window.StudioIntro.isActive()) window.StudioIntro.skip();
          await switchToAccount(redirectProfile, { carryGuestSave: save.auth && save.auth.provider === 'guest' });
          dismissIntroToHome();
        }
      }).catch(() => {});

      ONLINE.onAuthStateReady(async (fbProfile) => {
        if (!fbProfile) return;
        if (!save.auth || !save.auth.loggedIn || save.auth.uid !== fbProfile.uid) {
          await switchToAccount(fbProfile, { carryGuestSave: false });
        } else {
          // Same Google account already cached on this device -> ALWAYS pull & merge latest cloud save!
          await syncAccountWithCloud(fbProfile, { silent: false });
        }
      });
    };

    if (didEpochReset) {
      // Ensure any previously signed-in Firebase browser session is also cleanly signed out on reset!
      ONLINE.signOutOAuth().finally(startAuthListeners);
    } else {
      startAuthListeners();
    }
  }

  try { tryAutoLockLandscape(false); } catch {}
  requestAnimationFrame(loop);
})();
