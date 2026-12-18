'use strict';

const crypto = require('crypto');
const admin = require('firebase-admin');
const { onRequest } = require('firebase-functions/v2/https');
const { google } = require('googleapis');

admin.initializeApp();

const REGION = 'asia-southeast1';
const PACKAGE_NAME = 'com.gunhe7.kweathersurvival';
const ALLOWED_ORIGINS = new Set([
  'https://gunhe7.github.io',
  'https://localhost',
  'capacitor://localhost',
  'http://localhost',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5500'
]);

// Set ENFORCE_APP_CHECK=true in Firebase Functions environment once Play Integrity App Check is enabled
const ENFORCE_APP_CHECK = String(process.env.ENFORCE_APP_CHECK || 'false').toLowerCase() === 'true';

// Authoritative Server-Side Product Catalog (100% synced with js/data.js GEM_PACKS & SEASON_PASS)
const PRODUCT_CATALOG = Object.freeze({
  'com.gunhe7.kweathersurvival.gems100':     { type: 'gems', gems: 100,   consumable: true },
  'com.gunhe7.kweathersurvival.gems300':     { type: 'gems', gems: 300,   consumable: true },
  'com.gunhe7.kweathersurvival.gems500':     { type: 'gems', gems: 500,   consumable: true },
  'com.gunhe7.kweathersurvival.gems1000':    { type: 'gems', gems: 1000,  consumable: true },
  'com.gunhe7.kweathersurvival.gems2000':    { type: 'gems', gems: 2000,  consumable: true },
  'com.gunhe7.kweathersurvival.gems3000':    { type: 'gems', gems: 3000,  consumable: true },
  'com.gunhe7.kweathersurvival.gems5000':    { type: 'gems', gems: 5000,  consumable: true },
  'com.gunhe7.kweathersurvival.gems10000':   { type: 'gems', gems: 10000, consumable: true },
  'com.gunhe7.kweathersurvival.goldpass_s1': { type: 'gold_pass', seasonId: 's1', bonusXp: 300, consumable: false }
});

function applyCors(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.has(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
  }
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Firebase-AppCheck');
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return true;
  }
  return false;
}

async function verifyCaller(req) {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    const err = new Error('Missing Firebase Auth Bearer token');
    err.status = 401;
    throw err;
  }
  const idToken = authHeader.slice(7).trim();
  const decoded = await admin.auth().verifyIdToken(idToken, true);
  if (!decoded || !decoded.uid) {
    const err = new Error('Invalid Firebase ID token');
    err.status = 401;
    throw err;
  }

  if (ENFORCE_APP_CHECK) {
    const appCheckToken = String(req.headers['x-firebase-appcheck'] || '').trim();
    if (!appCheckToken) {
      const err = new Error('Missing Firebase App Check token');
      err.status = 401;
      throw err;
    }
    await admin.appCheck().verifyToken(appCheckToken);
  }
  return decoded;
}

function getKstWeekKey(nowMs = Date.now()) {
  const kstNow = new Date(nowMs + 9 * 60 * 60 * 1000);
  const tmp = new Date(Date.UTC(kstNow.getUTCFullYear(), kstNow.getUTCMonth(), kstNow.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getKstDateKey(nowMs = Date.now()) {
  const d = new Date(nowMs + 9 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function sanitizeText(str, maxLen = 24) {
  return String(str == null ? '' : str).replace(/[<>]/g, '').trim().slice(0, maxLen);
}

/**
 * 1. Google Play Billing Server-Side Receipt Verification
 * Grants gems or Season 1 Gold Pass ONLY after verifying the purchaseToken
 * against Google Play Developer API and atomically locking against replay.
 */
exports.verifyPlayPurchase = onRequest({ region: REGION, cors: false }, async (req, res) => {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method_not_allowed' });

  try {
    const user = await verifyCaller(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const productId = String(body.productId || '').trim();
    const purchaseToken = String(body.purchaseToken || '').trim();
    const product = PRODUCT_CATALOG[productId];

    if (!product) {
      return res.status(400).json({ ok: false, error: 'invalid_product' });
    }
    if (!purchaseToken || purchaseToken.length < 16 || purchaseToken.length > 512) {
      return res.status(400).json({ ok: false, error: 'invalid_purchase_token' });
    }

    // Verify receipt with Google Play Developer API (androidpublisher v3)
    const authClient = new google.auth.GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/androidpublisher']
    });
    const androidPublisher = google.androidpublisher({ version: 'v3', auth: authClient });
    const receiptResp = await androidPublisher.purchases.products.get({
      packageName: PACKAGE_NAME,
      productId,
      token: purchaseToken
    });
    const receipt = receiptResp && receiptResp.data;
    // purchaseState: 0 = Purchased, 1 = Canceled, 2 = Pending
    if (!receipt || Number(receipt.purchaseState) !== 0) {
      return res.status(402).json({ ok: false, error: 'purchase_not_completed' });
    }

    // Atomic replay protection keyed by SHA-256 hash of purchaseToken
    const tokenHash = crypto.createHash('sha256').update(purchaseToken).digest('hex');
    const lockRef = admin.database().ref(`verified_purchases/${tokenHash}`);
    const lockTx = await lockRef.transaction((cur) => {
      if (cur !== null) return; // Abort: already redeemed!
      return {
        uid: user.uid,
        productId,
        orderId: String(receipt.orderId || ''),
        verifiedAt: Date.now()
      };
    });
    if (!lockTx.committed) {
      return res.status(409).json({ ok: false, error: 'purchase_already_redeemed' });
    }

    // Grant entitlement via Firebase Admin SDK transaction
    const saveRef = admin.database().ref(`user_saves/${user.uid}`);
    let updatedGems = 0;
    let updatedPassXp = 0;
    let goldUnlocked = false;

    await saveRef.transaction((cur) => {
      const next = (cur && typeof cur === 'object') ? { ...cur } : {};
      if (product.type === 'gems') {
        next.gems = Math.max(0, Math.floor(Number(next.gems) || 0)) + product.gems;
        updatedGems = next.gems;
      } else if (product.type === 'gold_pass') {
        const sp = (next.seasonPass && typeof next.seasonPass === 'object') ? { ...next.seasonPass } : { seasonId: product.seasonId, xp: 0 };
        if (!sp.goldUnlocked) {
          sp.goldUnlocked = true;
          sp.xp = Math.max(0, Math.floor(Number(sp.xp) || 0)) + (product.bonusXp || 300);
        }
        next.seasonPass = sp;
        goldUnlocked = true;
        updatedPassXp = sp.xp;
      }
      next.cloudUpdatedAt = Date.now();
      return next;
    });

    // Acknowledge / consume purchase on Google Play so it won't auto-refund after 3 days
    try {
      if (product.consumable) {
        await androidPublisher.purchases.products.consume({
          packageName: PACKAGE_NAME,
          productId,
          token: purchaseToken
        });
      } else if (Number(receipt.acknowledgementState) !== 1) {
        await androidPublisher.purchases.products.acknowledge({
          packageName: PACKAGE_NAME,
          productId,
          token: purchaseToken
        });
      }
    } catch (ackErr) {
      console.warn('Play acknowledge/consume warning:', ackErr && ackErr.message);
    }

    return res.status(200).json({
      ok: true,
      productId,
      type: product.type,
      gemsAdded: product.type === 'gems' ? product.gems : 0,
      gemsTotal: updatedGems,
      goldUnlocked,
      seasonPassXp: updatedPassXp
    });
  } catch (err) {
    console.error('verifyPlayPurchase error:', err);
    return res.status(err.status || 500).json({ ok: false, error: err.message || 'verification_failed' });
  }
});

/**
 * 2. Issue Anti-Cheat Run Session Token
 * Records authoritative server start timestamp before a ranked run begins.
 */
exports.startRunSession = onRequest({ region: REGION, cors: false }, async (req, res) => {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method_not_allowed' });

  try {
    const user = await verifyCaller(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const mode = ['normal', 'today_weather', 'competitive'].includes(body.mode) ? body.mode : 'normal';
    const sessionId = crypto.randomBytes(12).toString('hex');
    const startedAt = Date.now();

    await admin.database().ref(`run_sessions/${user.uid}/${sessionId}`).set({
      mode,
      startedAt,
      used: false
    });
    return res.status(200).json({ ok: true, sessionId, startedAt });
  } catch (err) {
    return res.status(err.status || 500).json({ ok: false, error: err.message || 'session_start_failed' });
  }
});

/**
 * 3. Server-Verified Ranked Score Submission (Anti-Cheat Physics Bounds)
 * Verifies wall-clock run duration against claimed distance, year, and score
 * before updating weekly or daily-weather leaderboards.
 */
exports.submitVerifiedRunScore = onRequest({ region: REGION, cors: false }, async (req, res) => {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method_not_allowed' });

  try {
    const user = await verifyCaller(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sessionId = sanitizeText(body.sessionId, 40);
    const score = Math.floor(Number(body.score) || 0);
    const dist = Math.floor(Number(body.dist) || 0);
    const year = Math.max(1, Math.floor(Number(body.year) || 1));

    if (!sessionId || score <= 0 || score >= 5000000 || dist < 0) {
      return res.status(400).json({ ok: false, error: 'invalid_score_payload' });
    }

    const sessRef = admin.database().ref(`run_sessions/${user.uid}/${sessionId}`);
    const sessSnap = await sessRef.once('value');
    const sess = sessSnap.val();
    if (!sess || sess.used) {
      return res.status(403).json({ ok: false, error: 'invalid_or_used_session' });
    }

    const nowMs = Date.now();
    const serverElapsedSec = Math.max(1, (nowMs - Number(sess.startedAt || nowMs)) / 1000);
    // Physical anti-cheat ceilings (generous enough for max-level + fever + boosters, impossible for instant score hacks)
    const maxPlausibleDist = (serverElapsedSec + 8) * 44;
    const maxPlausibleScore = (serverElapsedSec + 8) * 520 + 25000;
    const maxPlausibleYear = Math.floor((serverElapsedSec + 12) / 28) + 2;

    if (dist > maxPlausibleDist || score > maxPlausibleScore || year > maxPlausibleYear) {
      await sessRef.update({ used: true, flagged: true, checkedAt: nowMs });
      return res.status(422).json({ ok: false, error: 'score_rejected_anticheat' });
    }

    await sessRef.update({ used: true, score, dist, year, finishedAt: nowMs });

    const boardKey = sess.mode === 'today_weather'
      ? `daily_${getKstDateKey(nowMs)}`
      : getKstWeekKey(nowMs);
    const entryRef = admin.database().ref(`weekly_boards/${boardKey}/${user.uid}`);
    const curSnap = await entryRef.once('value');
    const cur = curSnap.val() || {};

    if (score >= (Number(cur.score) || 0)) {
      const provider = body.provider === 'apple' ? 'apple' : 'google';
      const entry = {
        uid: user.uid,
        nickname: sanitizeText(body.nickname || cur.nickname || '날씨러너', 12) || '날씨러너',
        provider,
        score,
        dist,
        year,
        charId: sanitizeText(body.charId || cur.charId || 'umbrella_master', 40),
        skinId: sanitizeText(body.skinId || '', 60),
        profileCharId: sanitizeText(body.profileCharId || body.charId || 'umbrella_master', 40),
        profileSkinId: sanitizeText(body.profileSkinId || '', 60),
        nameColor: sanitizeText(body.nameColor || '#ffffff', 12),
        nameFrame: ['none', 'rank_1', 'rank_2', 'rank_3'].includes(body.nameFrame) ? body.nameFrame : 'none',
        platform: ['pc', 'android', 'ios', 'ipad'].includes(body.platform) ? body.platform : 'android',
        platformLabel: sanitizeText(body.platformLabel || 'Android', 12),
        cityName: sanitizeText(body.cityName || '서울', 12),
        weatherTag: sanitizeText(body.weatherTag || '', 24),
        updatedAt: nowMs
      };
      await entryRef.set(entry);
    }

    return res.status(200).json({ ok: true, accepted: true, boardKey, score });
  } catch (err) {
    console.error('submitVerifiedRunScore error:', err);
    return res.status(err.status || 500).json({ ok: false, error: err.message || 'score_submit_failed' });
  }
});

/**
 * 4. Google Play Mandatory Full Account & Cloud Data Deletion
 * Permanently erases all RTDB user records and deletes the Firebase Auth account.
 */
exports.deleteUserAccountData = onRequest({ region: REGION, cors: false }, async (req, res) => {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method_not_allowed' });

  try {
    const user = await verifyCaller(req);
    const uid = user.uid;
    const nowMs = Date.now();
    const weekKey = getKstWeekKey(nowMs);
    const dayKey = getKstDateKey(nowMs);

    // Leave clan first (auto-succession / dissolve) so no orphan member remains
    try { await clanLeaveInternal(uid); } catch (clanErr) { /* not in a clan */ }

    const updates = {};
    updates[`user_saves/${uid}`] = null;
    updates[`clan_memberships/${uid}`] = null;
    updates[`run_sessions/${uid}`] = null;
    updates[`friends_dir/${uid}`] = null;
    updates[`weekly_boards/${weekKey}/${uid}`] = null;
    updates[`weekly_boards_v2/${weekKey}/${uid}`] = null;
    updates[`weekly_boards/daily_${dayKey}/${uid}`] = null;
    updates[`weekly_boards_v2/daily_${dayKey}/${uid}`] = null;
    updates[`weekly_boards/trophy_season_v1/${uid}`] = null;
    updates[`weekly_boards_v2/trophy_season_v1/${uid}`] = null;
    updates[`weekly_boards/friends_v1/${uid}`] = null;
    updates[`weekly_boards_v2/friends_v1/${uid}`] = null;

    await admin.database().ref().update(updates);
    await admin.auth().deleteUser(uid);

    return res.status(200).json({ ok: true, deletedUid: uid });
  } catch (err) {
    console.error('deleteUserAccountData error:', err);
    return res.status(err.status || 500).json({ ok: false, error: err.message || 'account_delete_failed' });
  }
});

/* =========================================================================
 * 5. CLAN SYSTEM (Phase 1) - Server-authoritative clan actions
 * RTDB paths (client writes blocked by database.rules*.json):
 *   /clans/$clanId              full clan record (members + requests)
 *   /clan_directory/$clanId     public summary for browsing
 *   /clan_names/$nameKey        unique name lock -> clanId
 *   /clan_memberships/$uid      { clanId, role, joinedAt, pending: { clanId: ts } }
 * Every mutation is an RTDB .transaction() on the authoritative node with
 * compensating rollback of the per-user locks when a later step aborts.
 * ========================================================================= */
const CLAN_CFG = Object.freeze({
  MAX_MEMBERS: 30,
  CREATE_COST_GOLD: 2000,
  MIN_NAME: 2,
  MAX_NAME: 12,
  MAX_DESC: 60,
  MAX_CO_LEADERS: 3,
  MAX_PENDING: 5,
  MAX_REQUESTS: 50,
  LIST_LIMIT: 60
});
const CLAN_ROLE_ORDER = Object.freeze({ leader: 4, co_leader: 3, officer: 2, member: 1 });
const CLAN_ROLE_UP = Object.freeze({ member: 'officer', officer: 'co_leader' });
const CLAN_ROLE_DOWN = Object.freeze({ co_leader: 'officer', officer: 'member' });
const CLAN_BASE_EMBLEMS = Object.freeze(['em_sun', 'em_cloud', 'em_rain', 'em_snow', 'em_bolt', 'em_leaf']);
const CLAN_LEVEL_EMBLEMS = Object.freeze({ em_umbrella: 3, em_wind: 6, em_moon: 9, em_flame: 12, em_wave: 15, em_rainbow: 20, em_mountain: 25 });
const CLAN_WAR_EMBLEMS = Object.freeze(['em_typhoon', 'em_star', 'em_shield']);
const CLAN_NAME_RE = /^[0-9A-Za-zㄱ-ㆎ가-힣 _\-]+$/;
const CLAN_ID_RE = /^c[0-9a-f]{12}$/;
const UID_RE = /^[A-Za-z0-9_\-]{6,128}$/;

function clanError(code, status = 400) {
  const err = new Error(code);
  err.status = status;
  err.clanCode = code;
  return err;
}

function clanRoleRank(role) {
  return CLAN_ROLE_ORDER[role] || 0;
}

function clanCanApprove(role) {
  return clanRoleRank(role) >= CLAN_ROLE_ORDER.officer;
}

function clanCanManage(role) {
  return clanRoleRank(role) >= CLAN_ROLE_ORDER.co_leader;
}

function clanCanPromote(actor, target) {
  return Boolean(CLAN_ROLE_UP[target]) && clanRoleRank(actor) > clanRoleRank(target) + 1;
}

function clanCanDemote(actor, target) {
  return Boolean(CLAN_ROLE_DOWN[target]) && clanRoleRank(actor) > clanRoleRank(target);
}

function clanCanKick(actor, target) {
  return target !== 'leader' && clanRoleRank(actor) >= CLAN_ROLE_ORDER.officer && clanRoleRank(actor) > clanRoleRank(target);
}

function clanLevelFromXp(totalXp) {
  let total = 0;
  const xp = Math.max(0, Math.floor(Number(totalXp) || 0));
  for (let lv = 1; lv < 30; lv++) {
    const need = Math.round((400 + lv * lv * 55 + lv * 160) / 10) * 10;
    if (xp < total + need) return lv;
    total += need;
  }
  return 30;
}

function clanEmblemUnlocked(emblemId, clan) {
  if (CLAN_BASE_EMBLEMS.includes(emblemId)) return true;
  const lv = clanLevelFromXp(clan && clan.xp);
  if (CLAN_LEVEL_EMBLEMS[emblemId]) return lv >= CLAN_LEVEL_EMBLEMS[emblemId];
  if (CLAN_WAR_EMBLEMS.includes(emblemId)) return Boolean(clan && clan.warEmblems && clan.warEmblems[emblemId]);
  return false;
}

function clanValidateName(raw) {
  const name = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  if (name.length < CLAN_CFG.MIN_NAME || name.length > CLAN_CFG.MAX_NAME || !CLAN_NAME_RE.test(name)) {
    throw clanError('invalid_clan_name');
  }
  return name;
}

function clanNameKey(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function clanSanitizeDesc(raw) {
  return String(raw == null ? '' : raw).replace(/[<>]/g, '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, CLAN_CFG.MAX_DESC);
}

function clanCleanId(raw) {
  const id = String(raw || '').trim();
  if (!CLAN_ID_RE.test(id)) throw clanError('invalid_clan_id');
  return id;
}

function clanCleanUid(raw) {
  const id = String(raw || '').trim();
  if (!UID_RE.test(id)) throw clanError('invalid_target');
  return id;
}

function clanDb() {
  return admin.database();
}

async function clanReadProfile(uid) {
  const base = clanDb().ref(`user_saves/${uid}`);
  const [nickSnap, trophySnap, charSnap] = await Promise.all([
    base.child('auth/nickname').once('value'),
    base.child('trophies').once('value'),
    base.child('selectedChar').once('value')
  ]);
  return {
    nickname: sanitizeText(nickSnap.val() || '날씨러너', 12) || '날씨러너',
    trophies: Math.max(0, Math.min(50000, Math.floor(Number(trophySnap.val()) || 0))),
    charId: sanitizeText(charSnap.val() || 'umbrella_master', 40) || 'umbrella_master'
  };
}

function clanNewMember(uid, profile, role, nowMs) {
  return {
    uid,
    nickname: profile.nickname,
    role,
    joinedAt: nowMs,
    contribution: 0,
    weeklyContribution: 0,
    lastActiveAt: nowMs,
    charId: profile.charId,
    trophies: profile.trophies
  };
}

function clanSummary(clan) {
  const members = (clan && clan.members) || {};
  const leader = members[clan.leaderUid] || {};
  return {
    id: clan.id,
    name: clan.name,
    desc: clan.desc || '',
    joinType: clan.joinType === 'approval' ? 'approval' : 'open',
    emblemId: clan.emblemId || CLAN_BASE_EMBLEMS[0],
    emblemDeco: clan.emblemDeco || 'none',
    xp: Math.max(0, Math.floor(Number(clan.xp) || 0)),
    level: clanLevelFromXp(clan.xp),
    memberCount: Object.keys(members).length,
    leaderName: leader.nickname || '',
    createdAt: clan.createdAt || 0,
    updatedAt: Date.now()
  };
}

async function clanSyncDirectory(clanId, clan) {
  await clanDb().ref(`clan_directory/${clanId}`).set(clan ? clanSummary(clan) : null);
}

function clanPublicView(clan, viewerUid) {
  const members = clan.members || {};
  const me = members[viewerUid];
  const myRole = me ? me.role : '';
  const list = Object.keys(members).map((k) => ({ ...members[k], uid: k }));
  const requests = clanCanApprove(myRole)
    ? Object.keys(clan.requests || {}).map((k) => ({ ...clan.requests[k], uid: k })).sort((a, b) => (a.requestedAt || 0) - (b.requestedAt || 0))
    : [];
  return {
    ...clanSummary(clan),
    leaderUid: clan.leaderUid,
    members: list,
    requests,
    requestCount: Object.keys(clan.requests || {}).length,
    warEmblems: clan.warEmblems || {},
    myRole
  };
}

function clanPickSuccessor(members, excludeUid) {
  const pool = Object.keys(members || {}).filter((k) => k !== excludeUid).map((k) => ({ ...members[k], uid: k }));
  for (const role of ['co_leader', 'officer', 'member']) {
    const cands = pool.filter((m) => m.role === role).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
    if (cands.length) return cands[0].uid;
  }
  return '';
}

async function clanGetMembership(uid) {
  const snap = await clanDb().ref(`clan_memberships/${uid}`).once('value');
  return snap.val() || null;
}

async function clanRemoveRequestsFor(uid, clanIds, keepClanId) {
  const tasks = (clanIds || []).filter((cid) => cid && cid !== keepClanId).map((cid) =>
    clanDb().ref(`clans/${cid}/requests/${uid}`).remove().catch(() => {})
  );
  await Promise.all(tasks);
}

// ----- Clan transaction helper: runs mutate(clan) on /clans/$clanId -----
async function clanMutate(clanId, mutate) {
  const ref = clanDb().ref(`clans/${clanId}`);
  let failure = null;
  let ctx = {};
  const tx = await ref.transaction((cur) => {
    failure = null;
    ctx = {};
    if (cur === null) return null;
    try {
      const next = JSON.parse(JSON.stringify(cur));
      const out = mutate(next, ctx);
      return out === undefined ? next : out;
    } catch (e) {
      failure = e;
      return undefined;
    }
  });
  if (failure) throw failure;
  if (!tx.committed) throw clanError('clan_busy', 409);
  if (!tx.snapshot.exists() && !ctx.dissolved) throw clanError('clan_not_found', 404);
  return { clan: tx.snapshot.val(), ctx };
}

function clanRequireMember(clan, uid) {
  const me = clan.members && clan.members[uid];
  if (!me) throw clanError('not_clan_member', 403);
  return me;
}

async function clanRequireMyClanId(uid) {
  const ms = await clanGetMembership(uid);
  if (!ms || !ms.clanId) throw clanError('not_in_clan', 403);
  return ms.clanId;
}

async function clanLeaveInternal(uid) {
  const clanId = await clanRequireMyClanId(uid);
  const { clan, ctx } = await clanMutate(clanId, (c, cx) => {
    const me = clanRequireMember(c, uid);
    delete c.members[uid];
    const remaining = Object.keys(c.members || {});
    if (remaining.length === 0) {
      cx.dissolved = true;
      cx.nameKey = clanNameKey(c.name);
      cx.requesters = Object.keys(c.requests || {});
      return null;
    }
    if (me.role === 'leader') {
      const succ = clanPickSuccessor(c.members, uid);
      c.members[succ].role = 'leader';
      c.leaderUid = succ;
      cx.successor = succ;
    }
    c.memberCount = remaining.length;
    c.updatedAt = Date.now();
    return c;
  });

  await clanDb().ref(`clan_memberships/${uid}`).transaction((cur) => {
    if (!cur) return cur;
    if (cur.clanId !== clanId) return cur;
    return cur.pending ? { pending: cur.pending } : null;
  });

  if (ctx.dissolved) {
    const updates = {};
    updates[`clan_names/${ctx.nameKey}`] = null;
    updates[`clan_directory/${clanId}`] = null;
    (ctx.requesters || []).forEach((r) => { updates[`clan_memberships/${r}/pending/${clanId}`] = null; });
    await clanDb().ref().update(updates);
    return { dissolved: true, clanId };
  }
  if (ctx.successor) {
    await clanDb().ref(`clan_memberships/${ctx.successor}`).transaction((cur) => {
      if (!cur || cur.clanId !== clanId) return cur;
      return { ...cur, role: 'leader' };
    });
  }
  await clanSyncDirectory(clanId, clan);
  return { dissolved: false, clanId, successorUid: ctx.successor || '' };
}

async function clanSetMemberRole(targetUid, clanId, role) {
  await clanDb().ref(`clan_memberships/${targetUid}`).transaction((cur) => {
    if (!cur || cur.clanId !== clanId) return cur;
    return { ...cur, role };
  });
}

const CLAN_ACTIONS = {
  async listClans(uid, body) {
    const query = clanNameKey(sanitizeText(body.query || '', 24));
    const joinType = ['open', 'approval'].includes(body.joinType) ? body.joinType : 'all';
    const [dirSnap, ms] = await Promise.all([
      clanDb().ref('clan_directory').once('value'),
      clanGetMembership(uid)
    ]);
    const dir = dirSnap.val() || {};
    let list = Object.keys(dir).map((k) => ({ ...dir[k], id: k }));
    if (query) list = list.filter((c) => clanNameKey(c.name).includes(query));
    if (joinType !== 'all') list = list.filter((c) => c.joinType === joinType);
    list.sort((a, b) => (b.level - a.level) || (b.memberCount - a.memberCount) || ((b.xp || 0) - (a.xp || 0)));
    return {
      clans: list.slice(0, CLAN_CFG.LIST_LIMIT),
      myClanId: (ms && ms.clanId) || '',
      pending: Object.keys((ms && ms.pending) || {})
    };
  },

  async getMyClan(uid) {
    const ms = await clanGetMembership(uid);
    const pending = Object.keys((ms && ms.pending) || {});
    if (!ms || !ms.clanId) return { clan: null, pending };
    const snap = await clanDb().ref(`clans/${ms.clanId}`).once('value');
    const clan = snap.val();
    if (!clan || !clan.members || !clan.members[uid]) {
      await clanDb().ref(`clan_memberships/${uid}`).set(ms.pending ? { pending: ms.pending } : null);
      return { clan: null, pending, staleCleared: true };
    }
    return { clan: clanPublicView(clan, uid), pending: [] };
  },

  async createClan(uid, body) {
    const name = clanValidateName(body.name);
    const desc = clanSanitizeDesc(body.desc);
    const joinType = body.joinType === 'approval' ? 'approval' : 'open';
    const emblemId = CLAN_BASE_EMBLEMS.includes(body.emblemId) ? body.emblemId : CLAN_BASE_EMBLEMS[0];
    const nameKey = clanNameKey(name);
    const profile = await clanReadProfile(uid);
    const clanId = `c${crypto.randomBytes(6).toString('hex')}`;
    const nowMs = Date.now();

    // 1) One-clan-per-user lock
    let prevPending = null;
    let lockFail = '';
    const msRef = clanDb().ref(`clan_memberships/${uid}`);
    const lockTx = await msRef.transaction((cur) => {
      lockFail = '';
      if (cur && cur.clanId) { lockFail = 'already_in_clan'; return undefined; }
      prevPending = (cur && cur.pending) || null;
      return { clanId, role: 'leader', joinedAt: nowMs };
    });
    if (!lockTx.committed) throw clanError(lockFail || 'clan_busy', 409);

    const rollbackLock = () => msRef.transaction((cur) => {
      if (!cur || cur.clanId !== clanId) return cur;
      return prevPending ? { pending: prevPending } : null;
    }).catch(() => {});

    // 2) Unique name lock
    const nameRef = clanDb().ref(`clan_names/${nameKey}`);
    const nameTx = await nameRef.transaction((cur) => {
      if (cur) return undefined;
      return clanId;
    });
    if (!nameTx.committed) {
      await rollbackLock();
      throw clanError('name_taken', 409);
    }

    // 3) Server-side gold charge on the cloud save
    let goldFail = '';
    let goldAfter = 0;
    const goldRef = clanDb().ref(`user_saves/${uid}/gold`);
    const goldTx = await goldRef.transaction((cur) => {
      goldFail = '';
      if (cur === null) return null;
      const g = Math.floor(Number(cur) || 0);
      if (g < CLAN_CFG.CREATE_COST_GOLD) { goldFail = 'insufficient_gold'; return undefined; }
      goldAfter = g - CLAN_CFG.CREATE_COST_GOLD;
      return goldAfter;
    });
    if (!goldTx.committed || goldTx.snapshot.val() === null || goldFail) {
      await nameRef.transaction((cur) => (cur === clanId ? null : cur)).catch(() => {});
      await rollbackLock();
      throw clanError('insufficient_gold', 402);
    }

    // 4) Create the clan record
    const clan = {
      id: clanId,
      name,
      desc,
      joinType,
      emblemId,
      emblemDeco: 'none',
      xp: 0,
      createdAt: nowMs,
      createdBy: uid,
      leaderUid: uid,
      memberCount: 1,
      updatedAt: nowMs,
      members: { [uid]: clanNewMember(uid, profile, 'leader', nowMs) }
    };
    await clanDb().ref(`clans/${clanId}`).set(clan);
    await clanSyncDirectory(clanId, clan);
    await clanRemoveRequestsFor(uid, Object.keys(prevPending || {}), '');

    return { clan: clanPublicView(clan, uid), goldCharged: CLAN_CFG.CREATE_COST_GOLD, goldAfter };
  },

  async joinClan(uid, body) {
    const clanId = clanCleanId(body.clanId);
    const profile = await clanReadProfile(uid);
    const dirSnap = await clanDb().ref(`clan_directory/${clanId}/joinType`).once('value');
    if (!dirSnap.exists()) throw clanError('clan_not_found', 404);
    const joinType = dirSnap.val() === 'approval' ? 'approval' : 'open';
    const nowMs = Date.now();
    const msRef = clanDb().ref(`clan_memberships/${uid}`);

    if (joinType === 'open') {
      let prev = null;
      let lockFail = '';
      const lockTx = await msRef.transaction((cur) => {
        lockFail = '';
        if (cur && cur.clanId) { lockFail = 'already_in_clan'; return undefined; }
        prev = cur || null;
        return { clanId, role: 'member', joinedAt: nowMs };
      });
      if (!lockTx.committed) throw clanError(lockFail || 'clan_busy', 409);
      try {
        const { clan } = await clanMutate(clanId, (c) => {
          if (c.joinType === 'approval') throw clanError('approval_required', 409);
          c.members = c.members || {};
          if (Object.keys(c.members).length >= CLAN_CFG.MAX_MEMBERS) throw clanError('clan_full', 409);
          c.members[uid] = clanNewMember(uid, profile, 'member', nowMs);
          if (c.requests) delete c.requests[uid];
          c.memberCount = Object.keys(c.members).length;
          c.updatedAt = nowMs;
          return c;
        });
        await clanSyncDirectory(clanId, clan);
        await clanRemoveRequestsFor(uid, Object.keys((prev && prev.pending) || {}), clanId);
        return { joined: true, clan: clanPublicView(clan, uid) };
      } catch (err) {
        await msRef.transaction((cur) => {
          if (!cur || cur.clanId !== clanId) return cur;
          return prev && prev.pending ? { pending: prev.pending } : null;
        }).catch(() => {});
        throw err;
      }
    }

    // Approval clan: register a pending request (max 5 outstanding)
    let reqFail = '';
    const pendTx = await msRef.transaction((cur) => {
      reqFail = '';
      if (cur && cur.clanId) { reqFail = 'already_in_clan'; return undefined; }
      const pending = { ...((cur && cur.pending) || {}) };
      if (pending[clanId]) { reqFail = 'already_requested'; return undefined; }
      if (Object.keys(pending).length >= CLAN_CFG.MAX_PENDING) { reqFail = 'too_many_requests'; return undefined; }
      pending[clanId] = nowMs;
      return { ...(cur || {}), pending };
    });
    if (!pendTx.committed) throw clanError(reqFail || 'clan_busy', 409);
    try {
      await clanMutate(clanId, (c) => {
        if (c.members && c.members[uid]) throw clanError('already_in_clan', 409);
        if (Object.keys(c.members || {}).length >= CLAN_CFG.MAX_MEMBERS) throw clanError('clan_full', 409);
        c.requests = c.requests || {};
        if (Object.keys(c.requests).length >= CLAN_CFG.MAX_REQUESTS) throw clanError('requests_full', 409);
        c.requests[uid] = { uid, nickname: profile.nickname, trophies: profile.trophies, charId: profile.charId, requestedAt: nowMs };
        return c;
      });
    } catch (err) {
      await msRef.child(`pending/${clanId}`).remove().catch(() => {});
      throw err;
    }
    return { joined: false, requested: true, clanId };
  },

  async cancelJoinRequest(uid, body) {
    const clanId = clanCleanId(body.clanId);
    await Promise.all([
      clanDb().ref(`clans/${clanId}/requests/${uid}`).remove(),
      clanDb().ref(`clan_memberships/${uid}/pending/${clanId}`).remove()
    ]);
    return { canceled: true, clanId };
  },

  async reviewJoinRequest(uid, body) {
    const targetUid = clanCleanUid(body.targetUid);
    const approve = Boolean(body.approve);
    const clanId = await clanRequireMyClanId(uid);
    const nowMs = Date.now();

    if (!approve) {
      const { clan } = await clanMutate(clanId, (c) => {
        const me = clanRequireMember(c, uid);
        if (!clanCanApprove(me.role)) throw clanError('no_permission', 403);
        if (!c.requests || !c.requests[targetUid]) throw clanError('request_not_found', 404);
        delete c.requests[targetUid];
        return c;
      });
      await clanDb().ref(`clan_memberships/${targetUid}/pending/${clanId}`).remove().catch(() => {});
      return { approved: false, clan: clanPublicView(clan, uid) };
    }

    // Lock target membership first (one-clan-per-user)
    const tRef = clanDb().ref(`clan_memberships/${targetUid}`);
    let prev = null;
    let lockFail = '';
    const lockTx = await tRef.transaction((cur) => {
      lockFail = '';
      if (cur && cur.clanId) { lockFail = 'target_in_other_clan'; return undefined; }
      prev = cur || null;
      return { clanId, role: 'member', joinedAt: nowMs };
    });
    if (!lockTx.committed) {
      if (lockFail === 'target_in_other_clan') {
        await clanDb().ref(`clans/${clanId}/requests/${targetUid}`).remove().catch(() => {});
      }
      throw clanError(lockFail || 'clan_busy', 409);
    }
    try {
      const { clan } = await clanMutate(clanId, (c) => {
        const me = clanRequireMember(c, uid);
        if (!clanCanApprove(me.role)) throw clanError('no_permission', 403);
        const reqd = c.requests && c.requests[targetUid];
        if (!reqd) throw clanError('request_not_found', 404);
        if (Object.keys(c.members || {}).length >= CLAN_CFG.MAX_MEMBERS) throw clanError('clan_full', 409);
        c.members[targetUid] = clanNewMember(targetUid, {
          nickname: sanitizeText(reqd.nickname || '날씨러너', 12) || '날씨러너',
          trophies: Math.max(0, Math.floor(Number(reqd.trophies) || 0)),
          charId: sanitizeText(reqd.charId || 'umbrella_master', 40)
        }, 'member', nowMs);
        delete c.requests[targetUid];
        c.memberCount = Object.keys(c.members).length;
        c.updatedAt = nowMs;
        return c;
      });
      await clanSyncDirectory(clanId, clan);
      await clanRemoveRequestsFor(targetUid, Object.keys((prev && prev.pending) || {}), clanId);
      return { approved: true, clan: clanPublicView(clan, uid) };
    } catch (err) {
      await tRef.transaction((cur) => {
        if (!cur || cur.clanId !== clanId) return cur;
        return prev && prev.pending ? { pending: prev.pending } : null;
      }).catch(() => {});
      throw err;
    }
  },

  async leaveClan(uid) {
    return clanLeaveInternal(uid);
  },

  async promoteMember(uid, body) {
    const targetUid = clanCleanUid(body.targetUid);
    const clanId = await clanRequireMyClanId(uid);
    const { clan, ctx } = await clanMutate(clanId, (c, cx) => {
      const me = clanRequireMember(c, uid);
      const t = c.members[targetUid];
      if (!t || targetUid === uid) throw clanError('target_not_member', 404);
      if (!clanCanPromote(me.role, t.role)) throw clanError('no_permission', 403);
      const nextRole = CLAN_ROLE_UP[t.role];
      if (nextRole === 'co_leader') {
        const coCount = Object.values(c.members).filter((m) => m.role === 'co_leader').length;
        if (coCount >= CLAN_CFG.MAX_CO_LEADERS) throw clanError('co_leader_limit', 409);
      }
      t.role = nextRole;
      cx.role = nextRole;
      c.updatedAt = Date.now();
      return c;
    });
    await clanSetMemberRole(targetUid, clanId, ctx.role);
    return { role: ctx.role, clan: clanPublicView(clan, uid) };
  },

  async demoteMember(uid, body) {
    const targetUid = clanCleanUid(body.targetUid);
    const clanId = await clanRequireMyClanId(uid);
    const { clan, ctx } = await clanMutate(clanId, (c, cx) => {
      const me = clanRequireMember(c, uid);
      const t = c.members[targetUid];
      if (!t || targetUid === uid) throw clanError('target_not_member', 404);
      if (!clanCanDemote(me.role, t.role)) throw clanError('no_permission', 403);
      t.role = CLAN_ROLE_DOWN[t.role];
      cx.role = t.role;
      c.updatedAt = Date.now();
      return c;
    });
    await clanSetMemberRole(targetUid, clanId, ctx.role);
    return { role: ctx.role, clan: clanPublicView(clan, uid) };
  },

  async kickMember(uid, body) {
    const targetUid = clanCleanUid(body.targetUid);
    const clanId = await clanRequireMyClanId(uid);
    const { clan } = await clanMutate(clanId, (c) => {
      const me = clanRequireMember(c, uid);
      const t = c.members[targetUid];
      if (!t || targetUid === uid) throw clanError('target_not_member', 404);
      if (!clanCanKick(me.role, t.role)) throw clanError('no_permission', 403);
      delete c.members[targetUid];
      c.memberCount = Object.keys(c.members).length;
      c.updatedAt = Date.now();
      return c;
    });
    await clanDb().ref(`clan_memberships/${targetUid}`).transaction((cur) => {
      if (!cur || cur.clanId !== clanId) return cur;
      return cur.pending ? { pending: cur.pending } : null;
    });
    await clanSyncDirectory(clanId, clan);
    return { kicked: true, clan: clanPublicView(clan, uid) };
  },

  async transferLeadership(uid, body) {
    const targetUid = clanCleanUid(body.targetUid);
    const clanId = await clanRequireMyClanId(uid);
    const { clan } = await clanMutate(clanId, (c) => {
      const me = clanRequireMember(c, uid);
      if (me.role !== 'leader') throw clanError('no_permission', 403);
      const t = c.members[targetUid];
      if (!t || targetUid === uid) throw clanError('target_not_member', 404);
      me.role = 'co_leader';
      t.role = 'leader';
      c.leaderUid = targetUid;
      c.updatedAt = Date.now();
      return c;
    });
    await Promise.all([
      clanSetMemberRole(targetUid, clanId, 'leader'),
      clanSetMemberRole(uid, clanId, 'co_leader')
    ]);
    await clanSyncDirectory(clanId, clan);
    return { transferred: true, clan: clanPublicView(clan, uid) };
  },

  async updateClanSettings(uid, body) {
    const clanId = await clanRequireMyClanId(uid);
    const { clan } = await clanMutate(clanId, (c) => {
      const me = clanRequireMember(c, uid);
      if (!clanCanManage(me.role)) throw clanError('no_permission', 403);
      if (body.desc !== undefined) c.desc = clanSanitizeDesc(body.desc);
      if (body.joinType !== undefined) c.joinType = body.joinType === 'approval' ? 'approval' : 'open';
      if (body.emblemId !== undefined) {
        if (!clanEmblemUnlocked(String(body.emblemId), c)) throw clanError('emblem_locked', 403);
        c.emblemId = String(body.emblemId);
      }
      c.updatedAt = Date.now();
      return c;
    });
    await clanSyncDirectory(clanId, clan);
    return { clan: clanPublicView(clan, uid) };
  },

  async heartbeat(uid) {
    const ms = await clanGetMembership(uid);
    if (!ms || !ms.clanId) return { inClan: false };
    const profile = await clanReadProfile(uid);
    const nowMs = Date.now();
    await clanDb().ref(`clans/${ms.clanId}/members/${uid}`).transaction((cur) => {
      if (cur === null) return null;
      return { ...cur, lastActiveAt: nowMs, nickname: profile.nickname, trophies: profile.trophies, charId: profile.charId };
    });
    return { inClan: true, clanId: ms.clanId, lastActiveAt: nowMs };
  }
};

exports.clanAction = onRequest({ region: REGION, cors: false }, async (req, res) => {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method_not_allowed' });

  try {
    const user = await verifyCaller(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const action = String(body.action || '');
    const handler = Object.prototype.hasOwnProperty.call(CLAN_ACTIONS, action) ? CLAN_ACTIONS[action] : null;
    if (!handler) return res.status(400).json({ ok: false, error: 'unknown_clan_action' });
    const result = await handler(user.uid, body);
    return res.status(200).json({ ok: true, action, serverTime: Date.now(), ...result });
  } catch (err) {
    if (!err.clanCode) console.error('clanAction error:', err);
    return res.status(err.status || 500).json({ ok: false, error: err.clanCode || err.message || 'clan_action_failed' });
  }
});
