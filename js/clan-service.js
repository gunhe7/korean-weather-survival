/* =========================================================================
   CLAN SERVICE (Phase 1) - window.ClanService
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
  const NPC_APPROVE_DELAY_MS = 12 * 1000;
  const NPC_EVENT_GAP_MS = 90 * 1000;
  const NPC_FILL_CAP = 12;

  const listeners = new Set();
  let channel = null;
  let serverDownUntil = 0;
  let lastBackend = 'local';
  let heartbeatTimer = null;
  let inited = false;
  const cache = { myClan: null, pending: [], list: [], fetchedAt: 0 };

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
    return { v: 1, seeded: false, clans: {}, memberships: {}, names: {}, npcTick: {} };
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
    store.npcTick = store.npcTick && typeof store.npcTick === 'object' ? store.npcTick : {};
    if (!store.seeded) {
      seedNpcClans(store);
      store.seeded = true;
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

  // ----- AI (NPC) clans so the browse / join / approval flows work offline -----
  const NPC_NAMES = ['비구름', '소나기', '햇살가득', '우산요정', '눈송이', '바람개비', '천둥이', '무지개빛', '서리꽃', '이슬방울',
    '해바라기', '장마왕', '태풍소년', '봄비', '단풍잎', '첫눈', '안개숲', '노을빛', '별빛러너', '구름빵',
    '빗방울', '한파생존', '폭염질주', '미세먼지X', '황사돌파', '번개발', '파도타기', '설원여우', '새벽이슬', '여우비'];
  const NPC_CHARS = ['umbrella_master', 'raincoat_kid', 'office_worker', 'student', 'delivery_rider'];

  function hashStr(s) {
    let h = 2166136261;
    const str = String(s);
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function makeNpcMember(uid, idx, role, nowMs) {
    const h = hashStr(uid);
    return {
      uid,
      nickname: NPC_NAMES[(h + idx) % NPC_NAMES.length] + ((h % 89) + 10),
      role,
      joinedAt: nowMs - (h % (40 * 86400000)) - idx * 3600000,
      contribution: (h % 900) + 40,
      weeklyContribution: h % 160,
      lastActiveAt: 0,
      charId: NPC_CHARS[h % NPC_CHARS.length],
      trophies: (h % 1800) + 60,
      npc: true
    };
  }

  function seedNpcClans(store) {
    const nowMs = Date.now();
    const seeds = [
      { name: '장마전선', desc: '비 오는 날 더 강해지는 클랜! 매일 접속 환영', joinType: 'open', emblemId: 'em_rain', xp: 5200, size: 18 },
      { name: '폭염탈출', desc: '여름 맵 고득점 노리는 경쟁전 위주 클랜', joinType: 'approval', emblemId: 'em_sun', xp: 14800, size: 24 },
      { name: '눈사람연합', desc: '겨울 시즌 함께 달려요. 초보 환영', joinType: 'open', emblemId: 'em_snow', xp: 1900, size: 9 },
      { name: '천둥번개단', desc: '주간 미션 100% 달성 목표, 기부 활발', joinType: 'approval', emblemId: 'em_bolt', xp: 8600, size: 21 },
      { name: '봄바람산책', desc: '느긋하게 즐기는 힐링 클랜', joinType: 'open', emblemId: 'em_leaf', xp: 600, size: 5 },
      { name: '구름위러너', desc: '랭킹 상위권 목표! 경쟁전 트로피 500+ 우대', joinType: 'approval', emblemId: 'em_cloud', xp: 21500, size: 29 }
    ];
    seeds.forEach((s, ci) => {
      const id = `c${(hashStr(s.name) >>> 0).toString(16).padStart(8, '0')}${String(ci).padStart(4, '0')}`.slice(0, 13);
      const members = {};
      for (let i = 0; i < s.size; i++) {
        const uid = `npc_${id}_${i}`;
        const role = i === 0 ? 'leader' : (i === 1 ? 'co_leader' : (i < 4 ? 'officer' : 'member'));
        members[uid] = makeNpcMember(uid, i, role, nowMs);
      }
      store.clans[id] = {
        id,
        name: s.name,
        desc: s.desc,
        joinType: s.joinType,
        emblemId: s.emblemId,
        emblemDeco: 'none',
        xp: s.xp,
        createdAt: nowMs - (ci + 3) * 86400000 * 7,
        createdBy: `npc_${id}_0`,
        leaderUid: `npc_${id}_0`,
        memberCount: s.size,
        updatedAt: nowMs,
        npc: true,
        members,
        requests: {}
      };
      store.names[D.normalizeNameKey(s.name)] = id;
    });
  }

  function npcPresence(member, nowMs) {
    if (!member.npc) return member.lastActiveAt || 0;
    // Deterministic rotating presence per 10-minute bucket (some online, some away)
    const bucket = Math.floor(nowMs / 600000);
    const h = hashStr(`${member.uid}:${bucket}`);
    const minsAgo = h % 9 === 0 ? (h % 2) : (h % 720) + 4;
    return nowMs - minsAgo * 60000;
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
      createdAt: clan.createdAt || 0,
      npc: Boolean(clan.npc)
    };
  }

  function localPublicView(clan, viewerUid) {
    const nowMs = Date.now();
    const members = clan.members || {};
    const me = members[viewerUid];
    const myRole = me ? me.role : '';
    const list = Object.keys(members).map((k) => ({ ...members[k], uid: k, lastActiveAt: npcPresence(members[k], nowMs) }));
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
      trophies: ident.trophies
    };
  }

  // AI clans review requests after a short delay; AI players occasionally
  // apply to / join player-led clans so management flows can be exercised.
  function runNpcSimulation(store, ident) {
    const nowMs = Date.now();
    let changed = false;
    const ms = localMembership(store, ident.uid);

    if (ms && ms.pending && !ms.clanId) {
      Object.keys(ms.pending).forEach((cid) => {
        const c = store.clans[cid];
        if (!c) { delete ms.pending[cid]; changed = true; return; }
        if (!c.npc) return;
        if (nowMs - (Number(ms.pending[cid]) || 0) < NPC_APPROVE_DELAY_MS) return;
        if (ms.clanId) return;
        const req = c.requests && c.requests[ident.uid];
        if (!req) { delete ms.pending[cid]; changed = true; return; }
        delete c.requests[ident.uid];
        if (memberCountOf(c) < D.MAX_MEMBERS) {
          c.members[ident.uid] = newMemberRecord(ident, 'member', nowMs);
          c.memberCount = memberCountOf(c);
          const others = Object.keys(ms.pending).filter((k) => k !== cid);
          removeRequestsFor(store, ident.uid, others, cid);
          ms.clanId = cid;
          ms.role = 'member';
          ms.joinedAt = nowMs;
          ms.pending = {};
          ms.npcApprovedAt = nowMs;
        } else {
          delete ms.pending[cid];
        }
        changed = true;
      });
      setLocalMembership(store, ident.uid, ms);
    }

    if (ms && ms.clanId) {
      const c = store.clans[ms.clanId];
      if (c && !c.npc) {
        const last = Number(store.npcTick[c.id]) || Number(c.createdAt) || 0;
        if (nowMs - last >= NPC_EVENT_GAP_MS && memberCountOf(c) < NPC_FILL_CAP) {
          const seq = Math.floor(nowMs / NPC_EVENT_GAP_MS);
          const uid = `npc_${c.id}_a${seq % 100000}`;
          if (!c.members[uid] && !(c.requests && c.requests[uid])) {
            const npc = makeNpcMember(uid, seq % 30, 'member', nowMs);
            npc.joinedAt = nowMs;
            npc.contribution = 0;
            npc.weeklyContribution = 0;
            if (c.joinType === 'approval') {
              c.requests = c.requests || {};
              if (Object.keys(c.requests).length < 6) {
                c.requests[uid] = { uid, nickname: npc.nickname, trophies: npc.trophies, charId: npc.charId, requestedAt: nowMs, npc: true };
              }
            } else {
              c.members[uid] = npc;
              c.memberCount = memberCountOf(c);
            }
          }
          store.npcTick[c.id] = nowMs;
          changed = true;
        }
      }
    }
    return changed;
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
      return { ok: true, clan: localPublicView(clan, ident.uid), pending: [] };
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
      store.npcTick[id] = nowMs;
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
      c.requests[ident.uid] = { uid: ident.uid, nickname: ident.nickname, trophies: ident.trophies, charId: ident.charId, requestedAt: nowMs };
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
        lastActiveAt: req.npc ? 0 : nowMs,
        charId: req.charId || 'umbrella_master',
        trophies: Math.max(0, Math.floor(Number(req.trophies) || 0)),
        npc: Boolean(req.npc)
      };
      delete c.requests[targetUid];
      c.memberCount = memberCountOf(c);
      c.updatedAt = nowMs;
      if (!req.npc) {
        removeRequestsFor(store, targetUid, Object.keys((tMs && tMs.pending) || {}), c.id);
        setLocalMembership(store, targetUid, { clanId: c.id, role: 'member', joinedAt: nowMs });
      }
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
      // Only AI members left: the clan keeps running as an AI clan (auto-succession below)
      const realLeft = remaining.filter((k) => !c.members[k].npc);
      if (remaining.length > 0 && realLeft.length === 0) c.npc = true;
      if (remaining.length === 0) {
        Object.keys(c.requests || {}).forEach((r) => {
          const rm = localMembership(store, r);
          if (rm && rm.pending) { delete rm.pending[clanId]; setLocalMembership(store, r, rm); }
        });
        delete store.names[D.normalizeNameKey(c.name)];
        delete store.clans[clanId];
        delete store.npcTick[clanId];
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
      return { ok: true, inClan: true, clanId: ms.clanId, lastActiveAt: nowMs, mutated: true, quiet: true };
    }
  };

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
    const simChanged = runNpcSimulation(store, ident);
    const res = fn(store, ident, body || {}) || fail('unknown');
    if (res.mutated || simChanged) writeStore(store, !(res.quiet && !simChanged));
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
    }
    return res;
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
      syncSaveClanId('');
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
    stopHeartbeat
  });
})();
