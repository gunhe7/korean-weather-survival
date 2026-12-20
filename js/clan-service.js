/* =========================================================================
   CLAN SERVICE (Phase 1 + 2) - window.ClanService
   Phase 2: reportRun (idempotent runId, 15s gap, caps), claimMissionReward
   (one claim per week/mission, wallet -> save.clan.clanPoints mirror),
   getClanMissions + 12-15s mission polling while the clan tab is open.
   Phase 3: donateGold (idempotent requestId, KST 10,000G daily cap, exact gold
   charge), getClanDonations, getClanShop / buyClanShopItem / equipClanItem
   (wallet points + owned + equipped), mirrored into save via ClanGameBridge.
   Phase 4: getClanWar (weekly clan war board, last week result, member
   contribution, war history) + claimWarReward (one claim per user per finished
   week: points, gems, permanent special title / clan emblem). Only real user
   clans exist — zero pre-seeded AI clans or NPC members.
   - Google/Apple accounts: server-verified Cloud Function `clanAction`
     (RTDB transactions, server gold check, one-clan-per-user, 30 cap).
   - Guest mode, or Functions not deployed / unreachable before the server
     has ever answered for this account: identical rules run on a persistent
     local store (localStorage `kr_weather_clans_v1`) synced across tabs via
     BroadcastChannel + storage events. Data survives refresh/re-launch.
   ========================================================================= */
window.ClanService = (function () {
  'use strict';

  const D = window.CLAN_DATA;
  const STORE_KEY = 'kr_weather_clans_v1';
  const LOCAL_UID_KEY = 'kr_weather_clan_local_uid';
  const BACKEND_PREF_PREFIX = 'kr_weather_clan_backend_';
  const CHANNEL_NAME = 'kr_weather_clans_v1';
  const SERVER_RETRY_MS = 3 * 60 * 1000;
  const MISSION_POLL_MS = 13000;
  const MISSIONS_CACHE_MS = 4000;
  const CLAIM_KEEP_MS = 16 * 86400000;
  const RUN_QUEUE_MAX = 6;

  const listeners = new Set();
  let channel = null;
  let serverDownUntil = 0;
  let lastBackend = 'local';
  let heartbeatTimer = null;
  let missionPollTimer = null;
  let runQueueTimer = null;
  const runQueue = [];
  let inited = false;
  const cache = { myClan: null, pending: [], list: [], fetchedAt: 0, weekly: null, weeklyAt: 0, shop: null, shopAt: 0, donations: null, donationsAt: 0, war: null, warAt: 0 };
  let claimingWar = false;

  const ERROR_MESSAGES = Object.freeze({
    already_in_clan: '이미 클랜에 가입되어 있어요.',
    name_taken: '이미 사용 중인 클랜 이름이에요.',
    invalid_clan_name: '클랜 이름을 확인해 주세요. (2~12자, 한글/영문/숫자)',
    invalid_clan_id: '잘못된 클랜 정보예요.',
    invalid_target: '대상 플레이어 정보가 올바르지 않아요.',
    insufficient_gold: '골드가 부족해요. (2,000G 필요)',
    clan_full: '클랜 인원이 가득 찼어요. (30/30)',
    clan_not_found: '클랜을 찾을 수 없어요. (해산되었을 수 있어요)',
    approval_required: '가입 승인이 필요한 클랜이에요.',
    already_requested: '이미 가입 신청한 클랜이에요.',
    too_many_requests: '가입 신청은 동시에 최대 5개까지 가능해요.',
    requests_full: '이 클랜의 가입 신청 대기열이 가득 찼어요.',
    no_permission: '해당 작업을 할 권한이 없어요.',
    not_in_clan: '클랜에 가입되어 있지 않아요.',
    not_clan_member: '클랜에 가입되어 있지 않아요.',
    target_not_member: '대상 클랜원을 찾을 수 없어요.',
    target_in_other_clan: '이미 다른 클랜에 가입한 플레이어예요.',
    request_not_found: '가입 신청을 찾을 수 없어요.',
    co_leader_limit: '부클랜장은 최대 3명까지 임명할 수 있어요.',
    emblem_locked: '아직 해금되지 않은 엠블럼이에요.',
    clan_busy: '요청이 몰려 있어요. 잠시 후 다시 시도해 주세요.',
    invalid_run: '플레이 기록 정보가 올바르지 않아요.',
    run_rate_limited: '플레이 기록이 너무 빠르게 전송됐어요. 잠시 후 자동으로 다시 반영돼요.',
    invalid_mission: '잘못된 미션 정보예요.',
    mission_not_completed: '아직 달성하지 않은 미션이에요.',
    already_claimed: '이미 보상을 받은 미션이에요.',
    invalid_donation: '잘못된 기부 단계예요.',
    invalid_request: '요청 정보가 올바르지 않아요. 다시 시도해 주세요.',
    donate_daily_cap: '오늘 기부 한도(10,000G)를 초과해요. 내일 다시 기부해 주세요.',
    insufficient_gold_donate: '기부할 골드가 부족해요.',
    invalid_item: '잘못된 상점 아이템이에요.',
    item_not_for_sale: '구매할 수 없는 아이템이에요. (레벨 보상은 무료로 장착돼요)',
    clan_level_low: '클랜 레벨이 부족해요.',
    already_owned: '이미 보유한 아이템이에요.',
    insufficient_points: '클랜 포인트가 부족해요.',
    item_not_owned: '보유하지 않은 아이템이에요.',
    invalid_category: '잘못된 장착 슬롯이에요.',
    invalid_week: '잘못된 대항전 주차 정보예요.',
    war_in_progress: '진행 중인 주차의 대항전 보상은 주간 종료 후에 받을 수 있어요.',
    war_claim_expired: '보상 수령 기간(4주)이 지난 대항전이에요.',
    war_not_participated: '해당 주차 대항전에 우리 클랜의 참가 기록이 없어요.',
    war_already_claimed: '이미 받은 대항전 보상이에요.',
    offline: '클랜 서버에 연결할 수 없어요. 네트워크를 확인해 주세요.',
    unknown: '알 수 없는 오류가 발생했어요.'
  });

  function errorMessage(code) {
    return ERROR_MESSAGES[code] || ERROR_MESSAGES.unknown;
  }

  function fail(code) {
    return { ok: false, error: code, message: errorMessage(code) };
  }

  // ===================== IDENTITY & BRIDGE =====================
  function bridge() {
    return window.ClanGameBridge || null;
  }

  function randomHex(bytes) {
    const arr = new Uint8Array(bytes);
    try {
      (window.crypto || window.msCrypto).getRandomValues(arr);
    } catch {
      for (let i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function getLocalGuestUid() {
    try {
      let id = localStorage.getItem(LOCAL_UID_KEY);
      if (!id || !/^g_[0-9a-f]{16}$/.test(id)) {
        id = `g_${randomHex(8)}`;
        localStorage.setItem(LOCAL_UID_KEY, id);
      }
      return id;
    } catch {
      return 'g_localplayer0000';
    }
  }

  function getIdentity() {
    const b = bridge();
    const raw = (b && b.getIdentity) ? (b.getIdentity() || {}) : {};
    const provider = raw.provider === 'google' || raw.provider === 'apple' ? raw.provider : 'guest';
    const uid = (provider !== 'guest' && raw.uid) ? String(raw.uid) : getLocalGuestUid();
    return {
      uid,
      provider,
      nickname: String(raw.nickname || '날씨러너').replace(/[<>]/g, '').slice(0, 12) || '날씨러너',
      charId: String(raw.charId || 'umbrella_master').slice(0, 40),
      skinId: String(raw.skinId || '').slice(0, 60),
      trophies: Math.max(0, Math.floor(Number(raw.trophies) || 0)),
      bestScore: Math.max(0, Math.floor(Number(raw.bestScore) || 0))
    };
  }

  function getOnline() {
    const b = bridge();
    return (b && b.getOnlineService && b.getOnlineService()) || window.OnlineService || null;
  }

  function isServerEligible(ident) {
    const os = getOnline();
    return Boolean(
      ident.provider !== 'guest' &&
      ident.uid &&
      os &&
      typeof os.callSecurityFunction === 'function' &&
      (!os.hasFirebaseAuth || os.hasFirebaseAuth())
    );
  }

  function getBackendPref(uid) {
    try { return localStorage.getItem(BACKEND_PREF_PREFIX + uid) || ''; } catch { return ''; }
  }

  function setBackendPref(uid, val) {
    try { localStorage.setItem(BACKEND_PREF_PREFIX + uid, val); } catch {}
  }

  function getBackend() {
    return lastBackend;
  }

  // ===================== CHANGE EVENTS =====================
  function emit(evt) {
    listeners.forEach((fn) => { try { fn(evt || {}); } catch {} });
  }

  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function broadcast(type) {
    if (channel) {
      try { channel.postMessage({ type: type || 'clans_changed', at: Date.now() }); } catch {}
    }
  }

  // ===================== LOCAL PERSISTENT STORE =====================
  function emptyStore() {
    return { v: 1, seeded: true, clans: {}, memberships: {}, names: {}, runReceipts: {}, claims: {}, wallets: {}, walletOwned: {}, walletEquipped: {}, donateReceipts: {}, wars: {}, warClaims: {} };
  }

  // Purge any legacy pre-seeded AI clans / NPC members / AI war rivals so ONLY real player clans exist.
  function purgeLegacyNpcData(store) {
    let dirty = false;
    const removedClanIds = new Set();
    Object.keys(store.clans).forEach((id) => {
      const c = store.clans[id];
      if (!c || c.npc || c.rival || String(c.createdBy || '').startsWith('npc_') || String(c.leaderUid || '').startsWith('npc_')) {
        removedClanIds.add(id);
        delete store.clans[id];
        dirty = true;
        return;
      }
      if (c.members && typeof c.members === 'object') {
        Object.keys(c.members).forEach((uid) => {
          const m = c.members[uid];
          if (!m || m.npc || String(uid).startsWith('npc_')) {
            delete c.members[uid];
            dirty = true;
          }
        });
        const rem = Object.keys(c.members);
        if (rem.length === 0) {
          removedClanIds.add(id);
          delete store.clans[id];
          dirty = true;
          return;
        }
        if (c.memberCount !== rem.length) { c.memberCount = rem.length; dirty = true; }
      }
      if (c.requests && typeof c.requests === 'object') {
        Object.keys(c.requests).forEach((uid) => {
          const r = c.requests[uid];
          if (!r || r.npc || String(uid).startsWith('npc_')) {
            delete c.requests[uid];
            dirty = true;
          }
        });
      }
    });
    if (removedClanIds.size > 0) {
      Object.keys(store.names).forEach((k) => {
        if (removedClanIds.has(store.names[k]) || !store.clans[store.names[k]]) {
          delete store.names[k];
          dirty = true;
        }
      });
      Object.keys(store.memberships).forEach((uid) => {
        const ms = store.memberships[uid];
        if (!ms || typeof ms !== 'object') { delete store.memberships[uid]; dirty = true; return; }
        if (ms.clanId && (removedClanIds.has(ms.clanId) || !store.clans[ms.clanId])) {
          delete ms.clanId;
          delete ms.role;
          delete ms.joinedAt;
          dirty = true;
        }
        if (ms.pending && typeof ms.pending === 'object') {
          Object.keys(ms.pending).forEach((cid) => {
            if (removedClanIds.has(cid) || !store.clans[cid]) {
              delete ms.pending[cid];
              dirty = true;
            }
          });
        }
        setLocalMembership(store, uid, ms);
      });
    }
    Object.keys(store.wars).forEach((wk) => {
      const map = store.wars[wk];
      if (!map || typeof map !== 'object') return;
      Object.keys(map).forEach((cid) => {
        const e = map[cid];
        if (!e || e.npc || e.rival || removedClanIds.has(cid)) {
          delete map[cid];
          dirty = true;
        }
      });
    });
    if (store.npcTick) { delete store.npcTick; dirty = true; }
    if (store.warSeeded) { delete store.warSeeded; dirty = true; }
    return dirty;
  }

  function loadStore() {
    let store = null;
    try {
      const raw = localStorage.getItem(STORE_KEY);
      store = raw ? JSON.parse(raw) : null;
    } catch {
      store = null;
    }
    if (!store || typeof store !== 'object' || store.v !== 1) store = emptyStore();
    store.clans = store.clans && typeof store.clans === 'object' ? store.clans : {};
    store.memberships = store.memberships && typeof store.memberships === 'object' ? store.memberships : {};
    store.names = store.names && typeof store.names === 'object' ? store.names : {};
    store.runReceipts = store.runReceipts && typeof store.runReceipts === 'object' ? store.runReceipts : {};
    store.claims = store.claims && typeof store.claims === 'object' ? store.claims : {};
    store.wallets = store.wallets && typeof store.wallets === 'object' ? store.wallets : {};
    store.walletOwned = store.walletOwned && typeof store.walletOwned === 'object' ? store.walletOwned : {};
    store.walletEquipped = store.walletEquipped && typeof store.walletEquipped === 'object' ? store.walletEquipped : {};
    store.donateReceipts = store.donateReceipts && typeof store.donateReceipts === 'object' ? store.donateReceipts : {};
    store.wars = store.wars && typeof store.wars === 'object' ? store.wars : {};
    store.warClaims = store.warClaims && typeof store.warClaims === 'object' ? store.warClaims : {};
    store.seeded = true;
    if (purgeLegacyNpcData(store)) {
      writeStore(store, false);
    }
    return store;
  }

  function writeStore(store, notify = true) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch {}
    if (notify) broadcast('clans_changed');
  }

  function newClanId(store) {
    let id = '';
    do { id = `c${randomHex(6)}`; } while (store.clans[id]);
    return id;
  }

  function localMembership(store, uid) {
    const ms = store.memberships[uid];
    return ms && typeof ms === 'object' ? ms : null;
  }

  function setLocalMembership(store, uid, ms) {
    if (!ms || (!ms.clanId && (!ms.pending || !Object.keys(ms.pending).length))) {
      delete store.memberships[uid];
    } else {
      store.memberships[uid] = ms;
    }
  }

  function memberCountOf(clan) {
    return Object.keys(clan.members || {}).length;
  }

  function localSummary(clan) {
    const lvInfo = D.getLevelInfo(clan.xp);
    const leader = (clan.members || {})[clan.leaderUid] || {};
    return {
      id: clan.id,
      name: clan.name,
      desc: clan.desc || '',
      joinType: clan.joinType === 'approval' ? 'approval' : 'open',
      emblemId: clan.emblemId || D.BASE_EMBLEM_IDS[0],
      emblemDeco: clan.emblemDeco || 'none',
      xp: Math.max(0, Math.floor(Number(clan.xp) || 0)),
      level: lvInfo.level,
      memberCount: memberCountOf(clan),
      leaderName: leader.nickname || '',
      createdAt: clan.createdAt || 0
    };
  }

  function localPublicView(clan, viewerUid) {
    const members = clan.members || {};
    const me = members[viewerUid];
    const myRole = me ? me.role : '';
    const list = Object.keys(members).map((k) => ({ ...members[k], uid: k, lastActiveAt: members[k].lastActiveAt || 0 }));
    const requests = D.canApproveJoin(myRole)
      ? Object.keys(clan.requests || {}).map((k) => ({ ...clan.requests[k], uid: k })).sort((a, b) => (a.requestedAt || 0) - (b.requestedAt || 0))
      : [];
    return {
      ...localSummary(clan),
      leaderUid: clan.leaderUid,
      members: list,
      requests,
      requestCount: Object.keys(clan.requests || {}).length,
      warEmblems: clan.warEmblems || {},
      totalDonatedGold: Math.max(0, Math.floor(Number(clan.totalDonatedGold) || 0)),
      unlockedDecos: Object.keys(clan.unlockedDecos || {}),
      myRole
    };
  }

  function pickSuccessor(members, excludeUid) {
    const pool = Object.keys(members || {}).filter((k) => k !== excludeUid).map((k) => ({ ...members[k], uid: k }));
    for (const role of ['co_leader', 'officer', 'member']) {
      const cands = pool.filter((m) => m.role === role).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
      if (cands.length) return cands[0].uid;
    }
    return '';
  }

  function removeRequestsFor(store, uid, clanIds, keepClanId) {
    (clanIds || []).forEach((cid) => {
      if (cid === keepClanId) return;
      const c = store.clans[cid];
      if (c && c.requests) delete c.requests[uid];
    });
  }

  function newMemberRecord(ident, role, nowMs) {
    return {
      uid: ident.uid,
      nickname: ident.nickname,
      role,
      joinedAt: nowMs,
      contribution: 0,
      weeklyContribution: 0,
      lastActiveAt: nowMs,
      charId: ident.charId,
      skinId: ident.skinId || '',
      trophies: ident.trophies
    };
  }

  // ----- Phase 2 local wallet / claims (mirrors /clan_wallets and /clan_reward_claims) -----
  function getLocalWallet(store, uid) {
    if (store.wallets[uid] === undefined) {
      const b = bridge();
      const sv = b && b.getSave ? b.getSave() : null;
      store.wallets[uid] = Math.max(0, Math.min(1e9, Math.floor(Number(sv && sv.clan && sv.clan.clanPoints) || 0)));
    }
    return Math.max(0, Math.min(1e9, Math.floor(Number(store.wallets[uid]) || 0)));
  }

  function localWeeklyView(store, clan, uid, nowMs) {
    const weekKey = D.getKstWeekKey(nowMs);
    const claims = store.claims[uid] && typeof store.claims[uid] === 'object' ? store.claims[uid] : {};
    return D.buildMissionsView(clan, weekKey, uid, claims, nowMs, getLocalWallet(store, uid));
  }

  function localMemberCtx(store, ident) {
    const ms = localMembership(store, ident.uid);
    if (!ms || !ms.clanId) return fail('not_in_clan');
    const c = store.clans[ms.clanId];
    if (!c) return fail('clan_not_found');
    const me = c.members && c.members[ident.uid];
    if (!me) return fail('not_clan_member');
    return { ok: true, c, me };
  }

  // ===================== PHASE 4: LOCAL CLAN WAR (REAL CLANS ONLY) =====================
  // store.wars[weekKey][clanId] mirrors /clan_wars, store.warClaims[uid][weekKey] mirrors /clan_war_claims.
  const WAR_KEEP_WEEKS = 10;

  function upsertWar(store, weekKey, entry) {
    if (!entry) return false;
    store.wars[weekKey] = store.wars[weekKey] && typeof store.wars[weekKey] === 'object' ? store.wars[weekKey] : {};
    const prev = store.wars[weekKey][entry.clanId];
    if (prev && JSON.stringify(prev) === JSON.stringify(entry)) return false;
    store.wars[weekKey][entry.clanId] = entry;
    return true;
  }

  // Same as server clanSyncWarEntry, for every real clan in the local store (current week)
  function localSyncWars(store, nowMs) {
    const weekKey = D.getKstWeekKey(nowMs);
    let changed = false;
    Object.keys(store.clans).forEach((id) => {
      const c = store.clans[id];
      if (!c) return;
      const cur = store.wars[weekKey] && store.wars[weekKey][id];
      const next = D.buildWarEntry(cur, { ...c, id: c.id || id }, weekKey, nowMs);
      if (upsertWar(store, weekKey, next)) changed = true;
    });
    return changed;
  }

  // Backfill finished-week real clan entries + prune old weeks beyond WAR_KEEP_WEEKS
  function localWarTick(store, nowMs) {
    const prevKey = D.getPrevWeekKey(nowMs);
    const weekStart = D.getKstWeekStartMs(nowMs);
    let changed = false;
    Object.keys(store.clans).forEach((id) => {
      const c = store.clans[id];
      const wk = c && c.weekly && c.weekly[prevKey];
      if (!wk || !(Number(wk.activityScore) > 0)) return;
      if (store.wars[prevKey] && store.wars[prevKey][id]) return;
      if (upsertWar(store, prevKey, D.buildWarEntry(null, { ...c, id }, prevKey, weekStart - 1))) changed = true;
    });
    const keys = Object.keys(store.wars).filter((k) => D.WEEK_KEY_RE.test(k)).sort();
    Object.keys(store.wars).forEach((k) => { if (!D.WEEK_KEY_RE.test(k)) delete store.wars[k]; });
    while (keys.length > WAR_KEEP_WEEKS) { delete store.wars[keys.shift()]; changed = true; }
    return changed;
  }

  function localWarView(store, c, uid, nowMs) {
    const weekKey = D.getKstWeekKey(nowMs);
    const prevKey = D.getPrevWeekKey(nowMs);
    const claims = store.warClaims[uid] && typeof store.warClaims[uid] === 'object' ? store.warClaims[uid] : {};
    return D.buildWarView(c, uid, store.wars[weekKey] || {}, store.wars[prevKey] || {}, Boolean(claims[prevKey]), nowMs);
  }

  // ===================== LOCAL ACTION ENGINE (same rules as server) =====================
  const LOCAL_ACTIONS = {
    listClans(store, ident, body) {
      const query = D.normalizeNameKey(String(body.query || '').replace(/[<>]/g, '').slice(0, 24));
      const joinType = ['open', 'approval'].includes(body.joinType) ? body.joinType : 'all';
      let list = Object.keys(store.clans).map((k) => localSummary(store.clans[k]));
      if (query) list = list.filter((c) => D.normalizeNameKey(c.name).includes(query));
      if (joinType !== 'all') list = list.filter((c) => c.joinType === joinType);
      list.sort((a, b) => (b.level - a.level) || (b.memberCount - a.memberCount) || (b.xp - a.xp));
      const ms = localMembership(store, ident.uid);
      return { ok: true, clans: list.slice(0, 60), myClanId: (ms && ms.clanId) || '', pending: Object.keys((ms && ms.pending) || {}) };
    },

    getMyClan(store, ident) {
      const ms = localMembership(store, ident.uid);
      const pending = Object.keys((ms && ms.pending) || {});
      if (!ms || !ms.clanId) return { ok: true, clan: null, pending };
      const clan = store.clans[ms.clanId];
      if (!clan || !clan.members || !clan.members[ident.uid]) {
        setLocalMembership(store, ident.uid, ms.pending ? { pending: ms.pending } : null);
        return { ok: true, clan: null, pending, staleCleared: true, mutated: true };
      }
      return { ok: true, clan: localPublicView(clan, ident.uid), pending: [], weekly: localWeeklyView(store, clan, ident.uid, Date.now()) };
    },

    createClan(store, ident, body) {
      const v = D.validateClanName(body.name);
      if (!v.ok) return fail('invalid_clan_name');
      const key = D.normalizeNameKey(v.name);
      const ms = localMembership(store, ident.uid);
      if (ms && ms.clanId) return fail('already_in_clan');
      if (store.names[key] && store.clans[store.names[key]]) return fail('name_taken');
      const b = bridge();
      const sv = b && b.getSave ? b.getSave() : null;
      if (!sv || (Number(sv.gold) || 0) < D.CREATE_COST_GOLD) return fail('insufficient_gold');
      if (!b.spendGold(D.CREATE_COST_GOLD)) return fail('insufficient_gold');
      const nowMs = Date.now();
      const id = newClanId(store);
      const emblemId = D.BASE_EMBLEM_IDS.includes(body.emblemId) ? body.emblemId : D.BASE_EMBLEM_IDS[0];
      store.clans[id] = {
        id,
        name: v.name,
        desc: D.sanitizeDesc(body.desc),
        joinType: body.joinType === 'approval' ? 'approval' : 'open',
        emblemId,
        emblemDeco: 'none',
        xp: 0,
        createdAt: nowMs,
        createdBy: ident.uid,
        leaderUid: ident.uid,
        memberCount: 1,
        updatedAt: nowMs,
        members: { [ident.uid]: newMemberRecord(ident, 'leader', nowMs) },
        requests: {}
      };
      store.names[key] = id;
      removeRequestsFor(store, ident.uid, Object.keys((ms && ms.pending) || {}), '');
      setLocalMembership(store, ident.uid, { clanId: id, role: 'leader', joinedAt: nowMs });
      return { ok: true, clan: localPublicView(store.clans[id], ident.uid), goldCharged: D.CREATE_COST_GOLD, localGoldCharged: true, mutated: true };
    },

    joinClan(store, ident, body) {
      const clanId = String(body.clanId || '');
      const c = store.clans[clanId];
      if (!c) return fail('clan_not_found');
      const ms = localMembership(store, ident.uid) || {};
      if (ms.clanId) return fail('already_in_clan');
      if (c.members[ident.uid]) return fail('already_in_clan');
      if (memberCountOf(c) >= D.MAX_MEMBERS) return fail('clan_full');
      const nowMs = Date.now();
      if (c.joinType !== 'approval') {
        c.members[ident.uid] = newMemberRecord(ident, 'member', nowMs);
        if (c.requests) delete c.requests[ident.uid];
        c.memberCount = memberCountOf(c);
        c.updatedAt = nowMs;
        removeRequestsFor(store, ident.uid, Object.keys(ms.pending || {}), clanId);
        setLocalMembership(store, ident.uid, { clanId, role: 'member', joinedAt: nowMs });
        return { ok: true, joined: true, clan: localPublicView(c, ident.uid), mutated: true };
      }
      const pending = { ...(ms.pending || {}) };
      if (pending[clanId]) return fail('already_requested');
      if (Object.keys(pending).length >= D.MAX_PENDING_REQUESTS) return fail('too_many_requests');
      c.requests = c.requests || {};
      if (Object.keys(c.requests).length >= 50) return fail('requests_full');
      c.requests[ident.uid] = { uid: ident.uid, nickname: ident.nickname, trophies: ident.trophies, charId: ident.charId, skinId: ident.skinId || '', requestedAt: nowMs };
      pending[clanId] = nowMs;
      setLocalMembership(store, ident.uid, { ...ms, pending });
      return { ok: true, joined: false, requested: true, clanId, mutated: true };
    },

    cancelJoinRequest(store, ident, body) {
      const clanId = String(body.clanId || '');
      const c = store.clans[clanId];
      if (c && c.requests) delete c.requests[ident.uid];
      const ms = localMembership(store, ident.uid);
      if (ms && ms.pending) {
        delete ms.pending[clanId];
        setLocalMembership(store, ident.uid, ms);
      }
      return { ok: true, canceled: true, clanId, mutated: true };
    },

    reviewJoinRequest(store, ident, body) {
      const targetUid = String(body.targetUid || '');
      const ms = localMembership(store, ident.uid);
      if (!ms || !ms.clanId) return fail('not_in_clan');
      const c = store.clans[ms.clanId];
      if (!c) return fail('clan_not_found');
      const me = c.members[ident.uid];
      if (!me) return fail('not_clan_member');
      if (!D.canApproveJoin(me.role)) return fail('no_permission');
      const req = c.requests && c.requests[targetUid];
      if (!req) return fail('request_not_found');
      const tMs = localMembership(store, targetUid);
      if (!body.approve) {
        delete c.requests[targetUid];
        if (tMs && tMs.pending) { delete tMs.pending[c.id]; setLocalMembership(store, targetUid, tMs); }
        return { ok: true, approved: false, clan: localPublicView(c, ident.uid), mutated: true };
      }
      if (tMs && tMs.clanId) {
        delete c.requests[targetUid];
        return { ...fail('target_in_other_clan'), mutated: true };
      }
      if (memberCountOf(c) >= D.MAX_MEMBERS) return fail('clan_full');
      const nowMs = Date.now();
      c.members[targetUid] = {
        uid: targetUid,
        nickname: req.nickname || '날씨러너',
        role: 'member',
        joinedAt: nowMs,
        contribution: 0,
        weeklyContribution: 0,
        lastActiveAt: nowMs,
        charId: req.charId || 'umbrella_master',
        skinId: req.skinId || '',
        trophies: Math.max(0, Math.floor(Number(req.trophies) || 0))
      };
      delete c.requests[targetUid];
      c.memberCount = memberCountOf(c);
      c.updatedAt = nowMs;
      removeRequestsFor(store, targetUid, Object.keys((tMs && tMs.pending) || {}), c.id);
      setLocalMembership(store, targetUid, { clanId: c.id, role: 'member', joinedAt: nowMs });
      return { ok: true, approved: true, clan: localPublicView(c, ident.uid), mutated: true };
    },

    leaveClan(store, ident) {
      const ms = localMembership(store, ident.uid);
      if (!ms || !ms.clanId) return fail('not_in_clan');
      const c = store.clans[ms.clanId];
      const clanId = ms.clanId;
      setLocalMembership(store, ident.uid, ms.pending ? { pending: ms.pending } : null);
      if (!c || !c.members[ident.uid]) return { ok: true, dissolved: false, clanId, mutated: true };
      const me = c.members[ident.uid];
      delete c.members[ident.uid];
      const remaining = Object.keys(c.members);
      if (remaining.length === 0) {
        Object.keys(c.requests || {}).forEach((r) => {
          const rm = localMembership(store, r);
          if (rm && rm.pending) { delete rm.pending[clanId]; setLocalMembership(store, r, rm); }
        });
        delete store.names[D.normalizeNameKey(c.name)];
        delete store.clans[clanId];
        return { ok: true, dissolved: true, clanId, mutated: true };
      }
      let successor = '';
      if (me.role === 'leader') {
        successor = pickSuccessor(c.members, ident.uid);
        c.members[successor].role = 'leader';
        c.leaderUid = successor;
        const sm = localMembership(store, successor);
        if (sm && sm.clanId === clanId) { sm.role = 'leader'; setLocalMembership(store, successor, sm); }
      }
      c.memberCount = remaining.length;
      c.updatedAt = Date.now();
      return { ok: true, dissolved: false, clanId, successorUid: successor, mutated: true };
    },

    promoteMember(store, ident, body) {
      return localRoleChange(store, ident, body, 'up');
    },

    demoteMember(store, ident, body) {
      return localRoleChange(store, ident, body, 'down');
    },

    kickMember(store, ident, body) {
      const ctx = localActorCtx(store, ident, body);
      if (!ctx.ok) return ctx;
      const { c, me, t, targetUid } = ctx;
      if (!D.canKick(me.role, t.role)) return fail('no_permission');
      delete c.members[targetUid];
      c.memberCount = memberCountOf(c);
      c.updatedAt = Date.now();
      const tm = localMembership(store, targetUid);
      if (tm && tm.clanId === c.id) setLocalMembership(store, targetUid, tm.pending ? { pending: tm.pending } : null);
      return { ok: true, kicked: true, clan: localPublicView(c, ident.uid), mutated: true };
    },

    transferLeadership(store, ident, body) {
      const ctx = localActorCtx(store, ident, body);
      if (!ctx.ok) return ctx;
      const { c, me, t, targetUid } = ctx;
      if (!D.canTransferLeader(me.role)) return fail('no_permission');
      me.role = 'co_leader';
      t.role = 'leader';
      c.leaderUid = targetUid;
      c.updatedAt = Date.now();
      const myMs = localMembership(store, ident.uid);
      if (myMs) { myMs.role = 'co_leader'; setLocalMembership(store, ident.uid, myMs); }
      const tm = localMembership(store, targetUid);
      if (tm && tm.clanId === c.id) { tm.role = 'leader'; setLocalMembership(store, targetUid, tm); }
      return { ok: true, transferred: true, clan: localPublicView(c, ident.uid), mutated: true };
    },

    updateClanSettings(store, ident, body) {
      const ms = localMembership(store, ident.uid);
      if (!ms || !ms.clanId) return fail('not_in_clan');
      const c = store.clans[ms.clanId];
      if (!c) return fail('clan_not_found');
      const me = c.members[ident.uid];
      if (!me) return fail('not_clan_member');
      if (!D.canManageSettings(me.role)) return fail('no_permission');
      if (body.emblemId !== undefined) {
        const unlocked = D.getUnlockedEmblemIds(D.getLevelInfo(c.xp).level, c.warEmblems);
        if (!unlocked.includes(String(body.emblemId))) return fail('emblem_locked');
      }
      if (body.desc !== undefined) c.desc = D.sanitizeDesc(body.desc);
      if (body.joinType !== undefined) c.joinType = body.joinType === 'approval' ? 'approval' : 'open';
      if (body.emblemId !== undefined) c.emblemId = String(body.emblemId);
      c.updatedAt = Date.now();
      return { ok: true, clan: localPublicView(c, ident.uid), mutated: true };
    },

    heartbeat(store, ident) {
      const ms = localMembership(store, ident.uid);
      if (!ms || !ms.clanId) return { ok: true, inClan: false };
      const c = store.clans[ms.clanId];
      const me = c && c.members[ident.uid];
      if (!me) return { ok: true, inClan: false };
      const nowMs = Date.now();
      me.lastActiveAt = nowMs;
      me.nickname = ident.nickname;
      me.trophies = ident.trophies;
      me.charId = ident.charId;
      me.skinId = ident.skinId || '';
      return { ok: true, inClan: true, clanId: ms.clanId, lastActiveAt: nowMs, mutated: true, quiet: true };
    },

    // ----- Phase 2 (same rules as functions/index.js reportRun) -----
    reportRun(store, ident, body) {
      const runId = String(body.runId || '').trim();
      if (!D.RUN_ID_RE.test(runId)) return fail('invalid_run');
      const ctx = localMemberCtx(store, ident);
      if (!ctx.ok) return ctx;
      const { c, me } = ctx;
      const nowMs = Date.now();
      const rec = store.runReceipts[ident.uid] && typeof store.runReceipts[ident.uid] === 'object'
        ? store.runReceipts[ident.uid]
        : { _lastAt: 0, ids: {} };
      rec.ids = rec.ids && typeof rec.ids === 'object' ? rec.ids : {};
      if (rec.ids[runId]) {
        return { ok: true, duplicate: true, applied: null, completedNow: [], xpGained: 0, levelUp: false, weekly: localWeeklyView(store, c, ident.uid, nowMs) };
      }
      const lastAt = Number(rec._lastAt) || 0;
      if (lastAt && nowMs - lastAt < D.RUN_REPORT_MIN_GAP_MS) return fail('run_rate_limited');
      Object.keys(rec.ids).forEach((k) => {
        if (nowMs - (Number(rec.ids[k]) || 0) > 8 * 86400000) delete rec.ids[k];
      });
      rec.ids[runId] = nowMs;
      rec._lastAt = nowMs;
      store.runReceipts[ident.uid] = rec;

      const sinceLastSec = lastAt ? (nowMs - lastAt) / 1000 : 3600;
      const clientSec = Number(body.durationSec) || 0;
      const elapsedSec = clientSec > 0 ? Math.min(sinceLastSec, clientSec) : sinceLastSec;
      const applied = D.sanitizeRunReport({
        dist: body.dist,
        coins: body.coins,
        jumps: body.jumps,
        weatherSurvived: body.weatherSurvived,
        compPlay: body.compPlay ? 1 : 0
      }, elapsedSec);
      const baseXp = D.computeRunBaseXp(applied.dist);
      const weekKey = D.getKstWeekKey(nowMs);
      const r = D.applyWeeklyContribution(c, weekKey, ident.uid, { ...applied, isRun: true }, baseXp, nowMs);
      me.lastActiveAt = nowMs;
      c.updatedAt = nowMs;
      return {
        ok: true,
        duplicate: false,
        applied,
        baseXp,
        completedNow: r.completedNow,
        xpGained: r.xpGained,
        levelBefore: r.levelBefore,
        levelAfter: r.levelAfter,
        levelUp: r.levelAfter > r.levelBefore,
        contribution: r.contribution,
        weekly: localWeeklyView(store, c, ident.uid, nowMs),
        mutated: true
      };
    },

    claimMissionReward(store, ident, body) {
      const missionId = String(body.missionId || '');
      const mission = Object.prototype.hasOwnProperty.call(D.WEEKLY_MISSION_MAP, missionId) ? D.WEEKLY_MISSION_MAP[missionId] : null;
      if (!mission) return fail('invalid_mission');
      const ctx = localMemberCtx(store, ident);
      if (!ctx.ok) return ctx;
      const { c } = ctx;
      const nowMs = Date.now();
      const weekKey = D.getKstWeekKey(nowMs);
      const done = c.weekly && c.weekly[weekKey] && c.weekly[weekKey].completed && c.weekly[weekKey].completed[missionId];
      if (!done) return fail('mission_not_completed');
      const claims = store.claims[ident.uid] && typeof store.claims[ident.uid] === 'object' ? store.claims[ident.uid] : {};
      const key = `${weekKey}_${missionId}`;
      if (claims[key]) return fail('already_claimed');
      Object.keys(claims).forEach((k) => {
        if (nowMs - (Number(claims[k]) || 0) > CLAIM_KEEP_MS) delete claims[k];
      });
      claims[key] = nowMs;
      store.claims[ident.uid] = claims;
      const walletPoints = Math.min(1e9, getLocalWallet(store, ident.uid) + mission.points);
      store.wallets[ident.uid] = walletPoints;
      return {
        ok: true,
        claimed: true,
        missionId,
        pointsGained: mission.points,
        walletPoints,
        weekly: localWeeklyView(store, c, ident.uid, nowMs),
        mutated: true
      };
    },

    getClanMissions(store, ident) {
      const ctx = localMemberCtx(store, ident);
      if (!ctx.ok) return ctx;
      return { ok: true, clanId: ctx.c.id, weekly: localWeeklyView(store, ctx.c, ident.uid, Date.now()), clan: localPublicView(ctx.c, ident.uid) };
    },

    // ----- Phase 3 (same rules as functions/index.js donateGold) -----
    donateGold(store, ident, body) {
      const tierId = String(body.tierId || '');
      const tier = Object.prototype.hasOwnProperty.call(D.DONATION_TIER_MAP, tierId) ? D.DONATION_TIER_MAP[tierId] : null;
      if (!tier) return fail('invalid_donation');
      const requestId = String(body.requestId || '').trim();
      if (!D.DONATE_REQ_RE.test(requestId)) return fail('invalid_request');
      const ctx = localMemberCtx(store, ident);
      if (!ctx.ok) return ctx;
      const { c } = ctx;
      const nowMs = Date.now();
      const dateKey = D.getKstDateKey(nowMs);
      const rec = store.donateReceipts[ident.uid] && typeof store.donateReceipts[ident.uid] === 'object' ? store.donateReceipts[ident.uid] : {};
      if (rec[requestId]) {
        const daily = localDailyDonated(store, ident.uid, nowMs);
        return {
          ok: true,
          duplicate: true,
          points: getLocalWallet(store, ident.uid),
          dailyDonatedGold: daily,
          dailyRemaining: Math.max(0, D.DONATION_DAILY_CAP_GOLD - daily),
          clan: localPublicView(c, ident.uid),
          donations: D.buildDonationView(c, ident.uid, daily, nowMs)
        };
      }
      const d = rec._daily && rec._daily.date === dateKey ? Math.max(0, Math.floor(Number(rec._daily.gold) || 0)) : 0;
      if (d + tier.gold > D.DONATION_DAILY_CAP_GOLD) return fail('donate_daily_cap');
      // Gold charge on the local save (fails -> nothing granted)
      const b = bridge();
      const sv = b && b.getSave ? b.getSave() : null;
      if (!sv || (Number(sv.gold) || 0) < tier.gold || !b.spendGold(tier.gold)) return fail('insufficient_gold_donate');
      const r = D.applyDonation(c, ident.uid, ident.nickname, tier, requestId, nowMs);
      if (!r) {
        if (b.addGold) b.addGold(tier.gold);
        return fail('not_clan_member');
      }
      c.members[ident.uid].lastActiveAt = nowMs;
      c.updatedAt = nowMs;
      Object.keys(rec).forEach((k) => {
        if (k === '_daily') return;
        if (nowMs - (Number(rec[k] && rec[k].at) || 0) > D.DONATE_RECEIPT_TTL_MS) delete rec[k];
      });
      rec[requestId] = { at: nowMs, clanId: c.id, tierId, gold: tier.gold, status: 'done', xpGained: r.xpGained, points: tier.points };
      const dailyAfter = d + tier.gold;
      rec._daily = { date: dateKey, gold: dailyAfter };
      store.donateReceipts[ident.uid] = rec;
      const points = Math.min(1e9, getLocalWallet(store, ident.uid) + tier.points);
      store.wallets[ident.uid] = points;
      return {
        ok: true,
        duplicate: false,
        tierId,
        goldCharged: tier.gold,
        gold: Math.max(0, Math.floor(Number(sv.gold) || 0)),
        localGoldCharged: true,
        points,
        pointsGained: tier.points,
        xpGained: r.xpGained,
        contributionGained: tier.contribution,
        dailyDonatedGold: dailyAfter,
        dailyRemaining: Math.max(0, D.DONATION_DAILY_CAP_GOLD - dailyAfter),
        leveledUp: r.leveledUp,
        levelBefore: r.levelBefore,
        levelAfter: r.levelAfter,
        clan: localPublicView(c, ident.uid),
        donations: D.buildDonationView(c, ident.uid, dailyAfter, nowMs),
        mutated: true
      };
    },

    getClanDonations(store, ident) {
      const ctx = localMemberCtx(store, ident);
      if (!ctx.ok) return ctx;
      const nowMs = Date.now();
      return { ok: true, clanId: ctx.c.id, donations: D.buildDonationView(ctx.c, ident.uid, localDailyDonated(store, ident.uid, nowMs), nowMs) };
    },

    // ----- Phase 3 (same rules as functions/index.js getClanShop / buyClanShopItem / equipClanItem) -----
    getClanShop(store, ident) {
      const ctx = localMemberCtx(store, ident);
      if (!ctx.ok) return ctx;
      return { ok: true, clanId: ctx.c.id, shop: D.buildShopView(ctx.c, ident.uid, localWalletObj(store, ident.uid)) };
    },

    buyClanShopItem(store, ident, body) {
      const item = D.getItem(body.itemId);
      if (!item) return fail('invalid_item');
      if (item.source !== 'shop' || !(item.cost > 0)) return fail('item_not_for_sale');
      const ctx = localMemberCtx(store, ident);
      if (!ctx.ok) return ctx;
      const { c, me } = ctx;
      if (D.getLevelInfo(c.xp).level < item.minClanLevel) return fail('clan_level_low');
      const owned = localOwned(store, ident.uid);
      if (owned[item.id]) return fail('already_owned');
      const pts = getLocalWallet(store, ident.uid);
      if (pts < item.cost) return fail('insufficient_points');
      const nowMs = Date.now();
      owned[item.id] = nowMs;
      store.walletOwned[ident.uid] = owned;
      store.wallets[ident.uid] = pts - item.cost;
      if (item.cat === 'emblem_deco' && (me.role === 'leader' || me.role === 'co_leader')) {
        c.unlockedDecos = c.unlockedDecos && typeof c.unlockedDecos === 'object' ? c.unlockedDecos : {};
        c.unlockedDecos[item.id] = true;
      }
      const shop = D.buildShopView(c, ident.uid, localWalletObj(store, ident.uid));
      return { ok: true, item: { id: item.id, cat: item.cat, cost: item.cost }, points: shop.points, ownedItems: shop.ownedItems, shop, clan: localPublicView(c, ident.uid), mutated: true };
    },

    equipClanItem(store, ident, body) {
      const category = String(body.category || '');
      if (!D.EQUIP_CATEGORIES.includes(category)) return fail('invalid_category');
      const itemId = String(body.itemId || '');
      const ctx = localMemberCtx(store, ident);
      if (!ctx.ok) return ctx;
      const { c, me } = ctx;
      const lv = D.getLevelInfo(c.xp).level;
      let item = null;
      if (itemId) {
        item = D.getItem(itemId);
        if (!item || item.cat !== category) return fail('invalid_item');
        const has = item.source === 'level' ? lv >= item.minClanLevel : Boolean(localOwned(store, ident.uid)[item.id]);
        if (!has) return fail(item.source === 'level' ? 'clan_level_low' : 'item_not_owned');
      }
      const equipped = localEquipped(store, ident.uid);
      if (item) equipped[category] = item.id;
      else delete equipped[category];
      store.walletEquipped[ident.uid] = equipped;
      const cosmetics = D.buildCosmetics(equipped);
      me.cosmetics = cosmetics;
      if (category === 'emblem_deco' && (me.role === 'leader' || me.role === 'co_leader')) {
        c.emblemDeco = item ? item.id : 'none';
        if (item) {
          c.unlockedDecos = c.unlockedDecos && typeof c.unlockedDecos === 'object' ? c.unlockedDecos : {};
          c.unlockedDecos[item.id] = true;
        }
      }
      return { ok: true, category, itemId: item ? item.id : '', cosmetics, shop: D.buildShopView(c, ident.uid, localWalletObj(store, ident.uid)), clan: localPublicView(c, ident.uid), mutated: true };
    },

    // ----- Phase 4 (same rules as functions/index.js getClanWar / claimWarReward) -----
    getClanWar(store, ident) {
      const ctx = localMemberCtx(store, ident);
      if (!ctx.ok) return ctx;
      const nowMs = Date.now();
      const changed = localWarTick(store, nowMs);
      localSyncWars(store, nowMs);
      return { ok: true, clanId: ctx.c.id, war: localWarView(store, ctx.c, ident.uid, nowMs), mutated: true, quiet: !changed };
    },

    claimWarReward(store, ident, body) {
      const nowMs = Date.now();
      const curWeek = D.getKstWeekKey(nowMs);
      const prevWeek = D.getPrevWeekKey(nowMs);
      const weekKey = body.weekKey ? String(body.weekKey).trim() : prevWeek;
      if (!D.WEEK_KEY_RE.test(weekKey)) return fail('invalid_week');
      if (weekKey >= curWeek) return fail('war_in_progress');
      if (!D.getPastWeekKeys(nowMs, D.WAR_CLAIM_WEEKS).includes(weekKey)) return fail('war_claim_expired');
      const ctx = localMemberCtx(store, ident);
      if (!ctx.ok) return ctx;
      const { c } = ctx;
      localWarTick(store, nowMs);
      localSyncWars(store, nowMs);

      // 1) Real rank of my clan from the finished week's board
      const entry = D.rankWarEntries(store.wars[weekKey] || {}).find((e) => e.clanId === c.id);
      if (!entry) return { ...fail('war_not_participated'), mutated: true, quiet: true };
      const rank = entry.rank;
      const reward = D.getWarRewardForRank(rank);
      if (!reward) return { ...fail('war_not_participated'), mutated: true, quiet: true };

      // 2) One-time claim lock
      const claims = store.warClaims[ident.uid] && typeof store.warClaims[ident.uid] === 'object' ? store.warClaims[ident.uid] : {};
      if (claims[weekKey]) return { ...fail('war_already_claimed'), mutated: true, quiet: true };
      claims[weekKey] = { at: nowMs, clanId: c.id, weekKey, rank, points: reward.points, gems: reward.gems, titleId: reward.titleId || '', emblem: reward.emblem || '' };
      Object.keys(claims).filter((k) => !D.WEEK_KEY_RE.test(k)).forEach((k) => { delete claims[k]; });
      Object.keys(claims).sort().reverse().slice(WAR_KEEP_WEEKS).forEach((k) => { delete claims[k]; });
      store.warClaims[ident.uid] = claims;

      // 3) Wallet points + permanent special title
      const points = Math.min(1e9, getLocalWallet(store, ident.uid) + reward.points);
      store.wallets[ident.uid] = points;
      if (reward.titleId) {
        const owned = { ...localOwned(store, ident.uid) };
        if (!owned[reward.titleId]) owned[reward.titleId] = nowMs;
        store.walletOwned[ident.uid] = owned;
      }

      // 4) Clan: permanent special emblem + war history
      if (reward.emblem) {
        c.warEmblems = c.warEmblems && typeof c.warEmblems === 'object' ? c.warEmblems : {};
        c.warEmblems[reward.emblem] = true;
      }
      const hist = c.warHistory && typeof c.warHistory === 'object' ? c.warHistory : {};
      if (!hist[weekKey]) hist[weekKey] = { weekKey, rank, activityScore: entry.activityScore, at: nowMs };
      Object.keys(hist).filter((k) => !D.WEEK_KEY_RE.test(k)).forEach((k) => { delete hist[k]; });
      Object.keys(hist).sort().reverse().slice(D.WAR_HISTORY_KEEP).forEach((k) => { delete hist[k]; });
      c.warHistory = hist;

      return {
        ok: true,
        weekKey,
        rank,
        reward: D.warRewardView(reward),
        points,
        gems: reward.gems,
        gemsAfter: null,
        unlockedTitle: reward.titleId || '',
        unlockedEmblem: reward.emblem || '',
        war: localWarView(store, c, ident.uid, nowMs),
        shop: D.buildShopView(c, ident.uid, localWalletObj(store, ident.uid)),
        clan: localPublicView(c, ident.uid),
        mutated: true
      };
    }
  };

  // ----- Phase 3 local wallet helpers (mirror /clan_wallets/$uid/{owned, equipped} + /clan_donate_receipts) -----
  function localOwned(store, uid) {
    const o = store.walletOwned[uid];
    return o && typeof o === 'object' ? o : {};
  }

  function localEquipped(store, uid) {
    const e = store.walletEquipped[uid];
    return e && typeof e === 'object' ? { ...e } : {};
  }

  function localWalletObj(store, uid) {
    return { points: getLocalWallet(store, uid), owned: localOwned(store, uid), equipped: localEquipped(store, uid) };
  }

  function localDailyDonated(store, uid, nowMs) {
    const rec = store.donateReceipts[uid];
    const d = rec && rec._daily;
    return d && d.date === D.getKstDateKey(nowMs) ? Math.max(0, Math.floor(Number(d.gold) || 0)) : 0;
  }

  function localActorCtx(store, ident, body) {
    const targetUid = String(body.targetUid || '');
    const ms = localMembership(store, ident.uid);
    if (!ms || !ms.clanId) return fail('not_in_clan');
    const c = store.clans[ms.clanId];
    if (!c) return fail('clan_not_found');
    const me = c.members[ident.uid];
    if (!me) return fail('not_clan_member');
    const t = c.members[targetUid];
    if (!t || targetUid === ident.uid) return fail('target_not_member');
    return { ok: true, c, me, t, targetUid };
  }

  function localRoleChange(store, ident, body, dir) {
    const ctx = localActorCtx(store, ident, body);
    if (!ctx.ok) return ctx;
    const { c, me, t, targetUid } = ctx;
    let nextRole = '';
    if (dir === 'up') {
      if (!D.canPromote(me.role, t.role)) return fail('no_permission');
      nextRole = D.ROLE_UP[t.role];
      if (nextRole === 'co_leader') {
        const coCount = Object.values(c.members).filter((m) => m.role === 'co_leader').length;
        if (coCount >= D.MAX_CO_LEADERS) return fail('co_leader_limit');
      }
    } else {
      if (!D.canDemote(me.role, t.role)) return fail('no_permission');
      nextRole = D.ROLE_DOWN[t.role];
    }
    t.role = nextRole;
    c.updatedAt = Date.now();
    const tm = localMembership(store, targetUid);
    if (tm && tm.clanId === c.id) { tm.role = nextRole; setLocalMembership(store, targetUid, tm); }
    return { ok: true, role: nextRole, clan: localPublicView(c, ident.uid), mutated: true };
  }

  function runLocal(action, ident, body) {
    const fn = LOCAL_ACTIONS[action];
    if (!fn) return fail('unknown');
    const store = loadStore();
    const res = fn(store, ident, body || {}) || fail('unknown');
    // Phase 4: current-week war entries follow every activity / meta change (same as server sync)
    const warChanged = localSyncWars(store, Date.now());
    if (res.mutated || warChanged) writeStore(store, !(res.quiet && !warChanged));
    delete res.mutated;
    delete res.quiet;
    return res;
  }

  // ===================== UNIFIED REQUEST =====================
  async function request(action, payload) {
    const ident = getIdentity();
    const body = payload || {};

    if (isServerEligible(ident)) {
      const pref = getBackendPref(ident.uid);
      if (pref === 'server' || Date.now() >= serverDownUntil) {
        const os = getOnline();
        let res = null;
        try {
          res = await os.callSecurityFunction('clanAction', { ...body, action }, 10000);
        } catch (err) {
          res = { ok: false, unavailable: true, error: (err && err.message) || 'network_error' };
        }
        if (res && res.ok) {
          lastBackend = 'server';
          if (pref !== 'server') setBackendPref(ident.uid, 'server');
          return res;
        }
        const unavailable = !res || res.unavailable || res.status === 401 || res.status === 0;
        if (!unavailable) {
          lastBackend = 'server';
          return { ...fail((res && res.error) || 'unknown'), status: res && res.status };
        }
        if (pref === 'server') {
          // Server has answered for this account before: never fork data into the local store.
          lastBackend = 'server';
          return fail('offline');
        }
        serverDownUntil = Date.now() + SERVER_RETRY_MS;
      }
    }

    lastBackend = 'local';
    return runLocal(action, ident, body);
  }

  function syncSaveClanId(clanId) {
    const b = bridge();
    const sv = b && b.getSave ? b.getSave() : null;
    if (!sv) return;
    if (!sv.clan || typeof sv.clan !== 'object') sv.clan = D.createDefaultClanSave();
    const next = String(clanId || '');
    if (sv.clan.clanId !== next) {
      sv.clan.clanId = next;
      try { b.persistSave(); } catch {}
    }
  }

  function afterMutation(res, evtType) {
    if (res && res.ok) {
      if (res.clan !== undefined) {
        cache.myClan = res.clan || null;
        syncSaveClanId(res.clan ? res.clan.id : '');
      }
      emit({ type: evtType || 'mutated', result: res });
    }
    return res;
  }

  // ===================== PUBLIC API =====================
  async function listClans(opts) {
    const res = await request('listClans', { query: (opts && opts.query) || '', joinType: (opts && opts.joinType) || 'all' });
    if (res && res.ok) {
      cache.list = res.clans || [];
      cache.pending = res.pending || [];
      cache.fetchedAt = Date.now();
    }
    return res;
  }

  async function getMyClan() {
    const res = await request('getMyClan', {});
    if (res && res.ok) {
      cache.myClan = res.clan || null;
      cache.pending = res.pending || [];
      syncSaveClanId(res.clan ? res.clan.id : '');
      if (res.clan && res.weekly) applyWeekly(res.weekly, true);
      else if (!res.clan) { cache.weekly = null; cache.weeklyAt = 0; }
    }
    return res;
  }

  // ===================== PHASE 2: WEEKLY MISSIONS / CLAN XP =====================
  // Mirror the authoritative wallet (server /clan_wallets or local store) into save.clan.clanPoints
  function mirrorWallet(points) {
    const b = bridge();
    const sv = b && b.getSave ? b.getSave() : null;
    if (!sv) return;
    if (!sv.clan || typeof sv.clan !== 'object') sv.clan = D.createDefaultClanSave();
    const next = Math.max(0, Math.min(1e9, Math.floor(Number(points) || 0)));
    if (sv.clan.clanPoints !== next) {
      sv.clan.clanPoints = next;
      try { b.persistSave(); } catch {}
    }
  }

  function applyWeekly(weekly, silent) {
    if (!weekly || typeof weekly !== 'object') return;
    cache.weekly = weekly;
    cache.weeklyAt = Date.now();
    mirrorWallet(weekly.points);
    if (!silent) emit({ type: 'missions', weekly });
  }

  function cleanRunPayload(p) {
    const src = p && typeof p === 'object' ? p : {};
    const int = (v) => Math.max(0, Math.min(1e7, Math.floor(Number(v) || 0)));
    return {
      runId: String(src.runId || '').trim(),
      dist: int(src.dist),
      coins: int(src.coins),
      jumps: int(src.jumps),
      weatherSurvived: int(src.weatherSurvived),
      compPlay: src.compPlay ? 1 : 0,
      durationSec: Math.max(0, Math.min(86400, Math.round(Number(src.durationSec) || 0)))
    };
  }

  function scheduleRunQueue() {
    if (runQueueTimer || !runQueue.length) return;
    runQueueTimer = setTimeout(async () => {
      runQueueTimer = null;
      const next = runQueue.shift();
      if (next) {
        try { await reportRun(next, true); } catch {}
      }
      scheduleRunQueue();
    }, D.RUN_REPORT_MIN_GAP_MS + 1500);
  }

  function enqueueRun(body) {
    if (runQueue.some((x) => x.runId === body.runId)) return;
    if (runQueue.length >= RUN_QUEUE_MAX) runQueue.shift();
    runQueue.push(body);
    scheduleRunQueue();
  }

  // Fire-and-forget from gameplay. Idempotent per runId; rate-limited reports retry automatically.
  async function reportRun(payload, fromQueue) {
    const body = cleanRunPayload(payload);
    if (!D.RUN_ID_RE.test(body.runId)) return fail('invalid_run');
    const sv = bridge() && bridge().getSave ? bridge().getSave() : null;
    if (sv && sv.clan && !sv.clan.clanId && !cache.myClan) return fail('not_in_clan');
    let res = null;
    try {
      res = await request('reportRun', body);
    } catch {
      res = fail('offline');
    }
    if (res && !res.ok && res.error === 'run_rate_limited') {
      enqueueRun(body);
      return { ...res, queued: true };
    }
    if (res && !res.ok && res.error === 'offline' && !fromQueue) {
      enqueueRun(body);
      return { ...res, queued: true };
    }
    if (res && res.ok) {
      if (res.weekly) applyWeekly(res.weekly, true);
      if (lastBackend === 'server') broadcast('clans_changed');
      emit({ type: 'run_reported', result: res });
      if (fromQueue && !res.duplicate) notifyRunResult(res);
    }
    return res;
  }

  // Queued (delayed) reports notify here since the gameplay caller is long gone
  function notifyRunResult(res) {
    const b = bridge();
    if (!b || !b.showToast) return;
    const done = Array.isArray(res.completedNow) ? res.completedNow : [];
    const names = done.map((id) => (D.WEEKLY_MISSION_MAP[id] || {}).name).filter(Boolean);
    if (names.length) b.showToast(`클랜 주간 미션 달성: ${names.join(', ')}! 클랜 탭에서 보상을 받으세요.`);
    if (res.levelUp) setTimeout(() => b.showToast(`클랜 레벨 업! Lv.${res.levelAfter} 달성!`), names.length ? 2600 : 0);
  }

  async function claimMissionReward(missionId) {
    const id = String(missionId || '');
    if (!D.WEEKLY_MISSION_MAP[id]) return fail('invalid_mission');
    const res = await request('claimMissionReward', { missionId: id });
    if (res && res.ok) {
      if (res.weekly) applyWeekly(res.weekly, true);
      else mirrorWallet(res.walletPoints);
      if (lastBackend === 'server') broadcast('clans_changed');
      emit({ type: 'mission_claimed', result: res });
    }
    return res;
  }

  async function getClanMissions(force) {
    if (!force && cache.weekly && Date.now() - cache.weeklyAt < MISSIONS_CACHE_MS) {
      return { ok: true, weekly: cache.weekly, clan: cache.myClan, cached: true };
    }
    const res = await request('getClanMissions', {});
    if (res && res.ok) {
      if (res.clan) cache.myClan = res.clan;
      applyWeekly(res.weekly, false);
    } else if (res && (res.error === 'not_in_clan' || res.error === 'not_clan_member' || res.error === 'clan_not_found')) {
      cache.weekly = null;
      cache.weeklyAt = 0;
      emit({ type: 'clan_lost', result: res });
    }
    return res;
  }

  function startMissionPolling(intervalMs) {
    stopMissionPolling();
    const ms = Math.max(12000, Math.min(15000, Number(intervalMs) || MISSION_POLL_MS));
    missionPollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const b = bridge();
      if (b && b.isRunActive && b.isRunActive()) return;
      const sv = b && b.getSave ? b.getSave() : null;
      if (sv && sv.clan && !sv.clan.clanId && !cache.myClan) return;
      getClanMissions(true).catch(() => {});
    }, ms);
  }

  function stopMissionPolling() {
    if (missionPollTimer) clearInterval(missionPollTimer);
    missionPollTimer = null;
  }

  function getCachedWeekly() {
    return cache.weekly;
  }

  // ===================== PHASE 3: DONATION / CLAN SHOP / EQUIP =====================
  let pendingDonate = null; // { tierId, requestId } kept only while a response was lost (safe retry, no double charge)

  function getSaveClan() {
    const b = bridge();
    const sv = b && b.getSave ? b.getSave() : null;
    if (!sv) return null;
    if (!sv.clan || typeof sv.clan !== 'object') sv.clan = D.createDefaultClanSave();
    return sv.clan;
  }

  function mirrorDonationState(res) {
    const sc = getSaveClan();
    if (!sc) return;
    const view = res && res.donations;
    if (res && Number.isFinite(Number(res.points))) sc.clanPoints = Math.max(0, Math.min(1e9, Math.floor(Number(res.points))));
    if (res && Number.isFinite(Number(res.dailyDonatedGold))) {
      sc.dailyDonatedGold = Math.max(0, Math.floor(Number(res.dailyDonatedGold)));
      sc.dailyDonatedDate = D.getKstDateKey(Date.now());
    }
    if (view) {
      sc.totalDonatedGold = Math.max(0, Math.floor(Number(view.myDonatedGold) || 0));
      sc.dailyDonatedGold = Math.max(0, Math.floor(Number(view.dailyDonatedGold) || 0));
      sc.dailyDonatedDate = view.dailyDate || D.getKstDateKey(Date.now());
    }
    const b = bridge();
    try { b.persistSave(); } catch {}
  }

  function applyShopToGame(shop) {
    if (!shop) return;
    cache.shop = shop;
    cache.shopAt = Date.now();
    const b = bridge();
    if (b && b.applyClanShopState) {
      try { b.applyClanShopState(shop); } catch {}
    } else {
      mirrorWallet(shop.points);
    }
  }

  async function donateGold(tierId) {
    const tier = D.DONATION_TIER_MAP[String(tierId || '')];
    if (!tier) return fail('invalid_donation');
    const b = bridge();
    const sv = b && b.getSave ? b.getSave() : null;
    if (!sv || (Number(sv.gold) || 0) < tier.gold) return fail('insufficient_gold_donate');
    const view = cache.donations;
    if (view && view.dailyDate === D.getKstDateKey(Date.now()) && view.dailyDonatedGold + tier.gold > D.DONATION_DAILY_CAP_GOLD) {
      return fail('donate_daily_cap');
    }
    const reuse = pendingDonate && pendingDonate.tierId === tier.id;
    const requestId = reuse ? pendingDonate.requestId : D.createDonateRequestId();
    pendingDonate = { tierId: tier.id, requestId };
    const ident = getIdentity();
    if (isServerEligible(ident) && b.persistSave) {
      try { b.persistSave(true); } catch {}
    }
    let res = null;
    try {
      res = await request('donateGold', { tierId: tier.id, requestId });
    } catch {
      res = fail('offline');
    }
    if (!res || !res.ok) {
      // Keep the requestId only when the outcome is unknown (offline); definite failures start fresh
      if (!res || res.error !== 'offline') pendingDonate = null;
      return res || fail('unknown');
    }
    const lostFirstResponse = reuse && res.duplicate;
    pendingDonate = null;
    if (lastBackend === 'server' && !res.localGoldCharged && (!res.duplicate || lostFirstResponse) && b.spendGold) {
      // Mirror the exact server-side cloud gold charge in the local save
      b.spendGold(Number(res.goldCharged) || tier.gold);
    }
    if (res.clan) {
      cache.myClan = res.clan;
      if (cache.weekly && Number.isFinite(Number(res.clan.xp))) {
        cache.weekly = { ...cache.weekly, xp: res.clan.xp, level: res.clan.level, points: Number(res.points) || cache.weekly.points };
      }
    }
    if (res.donations) { cache.donations = res.donations; cache.donationsAt = Date.now(); }
    mirrorDonationState(res);
    if (lastBackend === 'server') broadcast('clans_changed');
    emit({ type: 'donated', result: res });
    return res;
  }

  async function getClanDonations(force) {
    if (!force && cache.donations && Date.now() - (cache.donationsAt || 0) < MISSIONS_CACHE_MS) {
      return { ok: true, donations: cache.donations, cached: true };
    }
    const res = await request('getClanDonations', {});
    if (res && res.ok && res.donations) {
      cache.donations = res.donations;
      cache.donationsAt = Date.now();
      mirrorDonationState({ donations: res.donations });
    }
    return res;
  }

  async function getClanShop(force) {
    if (!force && cache.shop && Date.now() - (cache.shopAt || 0) < MISSIONS_CACHE_MS) {
      return { ok: true, shop: cache.shop, cached: true };
    }
    const res = await request('getClanShop', {});
    if (res && res.ok && res.shop) applyShopToGame(res.shop);
    return res;
  }

  async function buyClanShopItem(itemId) {
    const item = D.getItem(itemId);
    if (!item) return fail('invalid_item');
    if (item.source !== 'shop') return fail('item_not_for_sale');
    const sc = getSaveClan();
    if (sc && (Number(sc.clanPoints) || 0) < item.cost && cache.shop && cache.shop.points < item.cost) return fail('insufficient_points');
    const res = await request('buyClanShopItem', { itemId: item.id });
    if (res && res.ok) {
      if (res.clan) cache.myClan = res.clan;
      applyShopToGame(res.shop);
      const b = bridge();
      if (b && b.grantClanItem) { try { b.grantClanItem(item.id); } catch {} }
      if (cache.weekly) cache.weekly = { ...cache.weekly, points: res.points };
      if (lastBackend === 'server') broadcast('clans_changed');
      emit({ type: 'shop_bought', result: res });
    }
    return res;
  }

  async function equipClanItem(category, itemId) {
    const cat = String(category || '');
    if (!D.EQUIP_CATEGORIES.includes(cat)) return fail('invalid_category');
    const id = String(itemId || '');
    if (id) {
      const item = D.getItem(id);
      if (!item || item.cat !== cat) return fail('invalid_item');
    }
    const res = await request('equipClanItem', { category: cat, itemId: id });
    if (res && res.ok) {
      if (res.clan) cache.myClan = res.clan;
      applyShopToGame(res.shop);
      const b = bridge();
      if (b && b.applyClanEquip) { try { b.applyClanEquip(cat, res.itemId || ''); } catch {} }
      if (lastBackend === 'server') broadcast('clans_changed');
      emit({ type: 'equipped', result: res });
    }
    return res;
  }

  function getCachedShop() {
    return cache.shop || null;
  }

  // ===================== PHASE 4: CLAN WAR =====================
  function mirrorWarClaims(war) {
    const sc = getSaveClan();
    if (!sc || !war || !war.prev) return;
    if (!sc.claimedWarWeeks || typeof sc.claimedWarWeeks !== 'object') sc.claimedWarWeeks = {};
    if (war.prev.claimed && war.prev.weekKey && !sc.claimedWarWeeks[war.prev.weekKey]) {
      sc.claimedWarWeeks[war.prev.weekKey] = true;
      const keys = Object.keys(sc.claimedWarWeeks).filter((k) => D.WEEK_KEY_RE.test(k)).sort().reverse();
      Object.keys(sc.claimedWarWeeks).forEach((k) => { if (!keys.slice(0, 12).includes(k)) delete sc.claimedWarWeeks[k]; });
      const b = bridge();
      try { b.persistSave(); } catch {}
    }
  }

  async function getClanWar(force) {
    if (!force && cache.war && Date.now() - (cache.warAt || 0) < MISSIONS_CACHE_MS) {
      return { ok: true, war: cache.war, cached: true };
    }
    const res = await request('getClanWar', {});
    if (res && res.ok && res.war) {
      cache.war = res.war;
      cache.warAt = Date.now();
      mirrorWarClaims(res.war);
    } else if (res && (res.error === 'not_in_clan' || res.error === 'not_clan_member' || res.error === 'clan_not_found')) {
      cache.war = null;
      cache.warAt = 0;
      emit({ type: 'clan_lost', result: res });
    }
    return res;
  }

  // One claim per user per finished week (default: last week). Server-verified rank -> reward tier.
  async function claimWarReward(weekKey) {
    const wk = weekKey ? String(weekKey).trim() : '';
    if (wk && !D.WEEK_KEY_RE.test(wk)) return fail('invalid_week');
    if (wk && wk >= D.getKstWeekKey(Date.now())) return fail('war_in_progress');
    if (claimingWar) return fail('clan_busy');
    claimingWar = true;
    let res = null;
    try {
      res = await request('claimWarReward', wk ? { weekKey: wk } : {});
    } catch {
      res = fail('offline');
    } finally {
      claimingWar = false;
    }
    if (!res || !res.ok) {
      if (res && res.error === 'war_already_claimed') getClanWar(true).catch(() => {});
      return res || fail('unknown');
    }
    const b = bridge();
    // Mirror the exact server/local grants into the game save
    if (Number(res.gems) > 0 && b && b.addGems) { try { b.addGems(Number(res.gems)); } catch {} }
    if (res.shop) applyShopToGame(res.shop);
    if (res.unlockedTitle && b && b.grantClanItem) { try { b.grantClanItem(res.unlockedTitle); } catch {} }
    const sc = getSaveClan();
    if (sc) {
      if (!sc.claimedWarWeeks || typeof sc.claimedWarWeeks !== 'object') sc.claimedWarWeeks = {};
      sc.claimedWarWeeks[res.weekKey] = true;
      sc.clanPoints = Math.max(0, Math.min(1e9, Math.floor(Number(res.points) || 0)));
    }
    if (res.clan) cache.myClan = res.clan;
    if (res.war) { cache.war = res.war; cache.warAt = Date.now(); }
    if (cache.weekly) cache.weekly = { ...cache.weekly, points: res.points };
    if (b) {
      try { b.persistSave(true); } catch {}
      try { b.refreshAllMenus(); } catch {}
    }
    if (lastBackend === 'server') broadcast('clans_changed');
    emit({ type: 'war_claimed', result: res });
    return res;
  }

  function getCachedWar() {
    return cache.war || null;
  }

  function getCachedDonations() {
    return cache.donations || null;
  }

  async function createClan(input) {
    const ident = getIdentity();
    const b = bridge();
    const sv = b && b.getSave ? b.getSave() : null;
    const v = D.validateClanName(input && input.name);
    if (!v.ok) return { ok: false, error: 'invalid_clan_name', message: v.error };
    if (!sv || (Number(sv.gold) || 0) < D.CREATE_COST_GOLD) return fail('insufficient_gold');
    if (isServerEligible(ident) && b && b.persistSave) {
      try { b.persistSave(true); } catch {}
    }
    const res = await request('createClan', {
      name: v.name,
      desc: D.sanitizeDesc(input && input.desc),
      joinType: input && input.joinType === 'approval' ? 'approval' : 'open',
      emblemId: input && input.emblemId
    });
    if (res && res.ok && lastBackend === 'server' && !res.localGoldCharged && b && b.spendGold) {
      // Mirror the server-side cloud gold charge in the local save so the next cloud upload stays consistent
      b.spendGold(Number(res.goldCharged) || D.CREATE_COST_GOLD);
    }
    return afterMutation(res, 'created');
  }

  async function joinClan(clanId) {
    const res = await request('joinClan', { clanId });
    if (res && res.ok && res.joined) return afterMutation(res, 'joined');
    if (res && res.ok) {
      if (!cache.pending.includes(clanId)) cache.pending.push(clanId);
      emit({ type: 'requested', result: res });
    }
    return res;
  }

  async function cancelJoinRequest(clanId) {
    const res = await request('cancelJoinRequest', { clanId });
    if (res && res.ok) {
      cache.pending = cache.pending.filter((c) => c !== clanId);
      emit({ type: 'request_canceled', result: res });
    }
    return res;
  }

  async function reviewJoinRequest(targetUid, approve) {
    return afterMutation(await request('reviewJoinRequest', { targetUid, approve: Boolean(approve) }), 'reviewed');
  }

  async function leaveClan() {
    const res = await request('leaveClan', {});
    if (res && res.ok) {
      cache.myClan = null;
      cache.weekly = null;
      cache.weeklyAt = 0;
      cache.shop = null;
      cache.donations = null;
      cache.war = null;
      cache.warAt = 0;
      syncSaveClanId('');
      const b = bridge();
      if (b && b.onClanLeft) { try { b.onClanLeft(); } catch {} }
      emit({ type: 'left', result: res });
    }
    return res;
  }

  async function promoteMember(targetUid) {
    return afterMutation(await request('promoteMember', { targetUid }), 'role_changed');
  }

  async function demoteMember(targetUid) {
    return afterMutation(await request('demoteMember', { targetUid }), 'role_changed');
  }

  async function kickMember(targetUid) {
    return afterMutation(await request('kickMember', { targetUid }), 'kicked');
  }

  async function transferLeadership(targetUid) {
    return afterMutation(await request('transferLeadership', { targetUid }), 'transferred');
  }

  async function updateClanSettings(settings) {
    const body = {};
    if (settings && settings.desc !== undefined) body.desc = D.sanitizeDesc(settings.desc);
    if (settings && settings.joinType !== undefined) body.joinType = settings.joinType === 'approval' ? 'approval' : 'open';
    if (settings && settings.emblemId !== undefined) body.emblemId = String(settings.emblemId);
    return afterMutation(await request('updateClanSettings', body), 'settings');
  }

  async function heartbeat() {
    const sv = bridge() && bridge().getSave ? bridge().getSave() : null;
    if (sv && sv.clan && !sv.clan.clanId && !cache.myClan) return { ok: true, inClan: false, skipped: true };
    return request('heartbeat', {});
  }

  function startHeartbeat() {
    if (heartbeatTimer) return;
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      heartbeat().catch(() => {});
    };
    tick();
    heartbeatTimer = setInterval(tick, D.HEARTBEAT_MS);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  function getCached() {
    return { myClan: cache.myClan, pending: cache.pending.slice(), list: cache.list.slice(), fetchedAt: cache.fetchedAt };
  }

  function init() {
    if (inited) return;
    inited = true;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(CHANNEL_NAME);
        channel.onmessage = (ev) => {
          if (ev && ev.data && ev.data.type === 'clans_changed') emit({ type: 'remote_change' });
        };
      } catch {
        channel = null;
      }
    }
    window.addEventListener('storage', (ev) => {
      if (ev && ev.key === STORE_KEY) emit({ type: 'remote_change' });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && heartbeatTimer) heartbeat().catch(() => {});
    });
    startHeartbeat();
  }

  return Object.freeze({
    init,
    onChange,
    getIdentity,
    getBackend,
    getCached,
    errorMessage,
    listClans,
    getMyClan,
    createClan,
    joinClan,
    cancelJoinRequest,
    reviewJoinRequest,
    leaveClan,
    promoteMember,
    demoteMember,
    kickMember,
    transferLeadership,
    updateClanSettings,
    heartbeat,
    startHeartbeat,
    stopHeartbeat,
    reportRun: (payload) => reportRun(payload, false),
    claimMissionReward,
    getClanMissions,
    getCachedWeekly,
    startMissionPolling,
    stopMissionPolling,
    donateGold,
    getClanDonations,
    getClanShop,
    buyClanShopItem,
    equipClanItem,
    getCachedShop,
    getCachedDonations,
    getClanWar,
    claimWarReward,
    getCachedWar
  });
})();
