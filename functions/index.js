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
    updates[`clan_run_receipts/${uid}`] = null;
    updates[`clan_reward_claims/${uid}`] = null;
    updates[`clan_wallets/${uid}`] = null;
    updates[`clan_donate_receipts/${uid}`] = null;
    updates[`clan_war_claims/${uid}`] = null;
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
  // Phase 4: keep the current-week clan war entry meta (name / emblem / level / members) in sync
  if (clan) await clanSyncWarEntry(clanId, clan, getKstWeekKey(Date.now()), Date.now()).catch(() => {});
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
    totalDonatedGold: Math.max(0, Math.floor(Number(clan.totalDonatedGold) || 0)),
    unlockedDecos: Object.keys(clan.unlockedDecos || {}),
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

/* =========================================================================
 * 5b. CLAN SYSTEM (Phase 2) - Clan level / XP / weekly shared missions
 * RTDB paths (client writes blocked):
 *   /clans/$clanId/weekly/$weekKey/{progress, memberContrib/$uid, completed, activityScore}
 *   /clan_run_receipts/$uid/$runId   idempotent run receipts (+ _lastAt rate limit)
 *   /clan_reward_claims/$uid/$weekKey_$missionId   one-time mission reward claims
 *   /clan_wallets/$uid/points        server-authoritative clan point wallet
 * Rules MUST stay identical to js/clan-data.js (local fallback backend).
 * ========================================================================= */
const CLAN_WEEKLY_MISSIONS = Object.freeze([
  { id: 'cwm_dist', name: '전국 일주', desc: '클랜 전체 이동 거리 500,000m', metric: 'dist', target: 500000, unit: 'm', icon: 'dist', clanXp: 1600, points: 100 },
  { id: 'cwm_coins', name: '골드 러시', desc: '클랜 전체 코인 100,000개 획득', metric: 'coins', target: 100000, unit: '개', icon: 'coins', clanXp: 1400, points: 80 },
  { id: 'cwm_jumps', name: '점프 축제', desc: '클랜 전체 점프 10,000회', metric: 'jumps', target: 10000, unit: '회', icon: 'jumps', clanXp: 1200, points: 60 },
  { id: 'cwm_weather', name: '재난 극복', desc: '클랜 전체 기상 재난 500회 생존', metric: 'weatherSurvived', target: 500, unit: '회', icon: 'weather', clanXp: 1800, points: 110 },
  { id: 'cwm_comp', name: '경쟁전 원정', desc: '클랜 전체 경쟁전 200회 플레이', metric: 'compPlays', target: 200, unit: '회', icon: 'comp', clanXp: 2000, points: 120 }
]);
const CLAN_WEEKLY_MISSION_MAP = CLAN_WEEKLY_MISSIONS.reduce((m, x) => { m[x.id] = x; return m; }, {});
const CLAN_METRICS = Object.freeze(['dist', 'coins', 'jumps', 'weatherSurvived', 'compPlays']);
const CLAN_RUN_CFG = Object.freeze({
  CAPS: Object.freeze({ dist: 60000, coins: 4000, jumps: 1500, weatherSurvived: 40, compPlay: 1 }),
  RATE: Object.freeze({ dist: 44, coins: 12, jumps: 4, weatherSurvived: 0.25 }),
  GRACE_SEC: 10,
  MAX_WINDOW_SEC: 3600,
  MIN_GAP_MS: 15 * 1000,
  RECEIPT_TTL_MS: 8 * 86400000,
  BASE_XP: 10,
  DIST_PER_XP: 250,
  MAX_BASE_XP: 60
});
const CLAN_ACTIVITY = Object.freeze({ distDiv: 10, coinsDiv: 5, jumps: 1, weatherSurvived: 30, compPlay: 80 });
const CLAN_RUN_ID_RE = /^r[0-9a-z]{10,40}$/;
const CLAN_SESSION_RE = /^[0-9a-f]{24}$/;
const CLAN_WEEK_KEY_RE = /^\d{4}-W\d{2}$/;
const CLAN_MAX_LEVEL = 30;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function clanNeedXp(lv) {
  return lv >= CLAN_MAX_LEVEL ? 0 : Math.round((400 + lv * lv * 55 + lv * 160) / 10) * 10;
}

const CLAN_MAX_TOTAL_XP = (() => {
  let t = 0;
  for (let lv = 1; lv < CLAN_MAX_LEVEL; lv++) t += clanNeedXp(lv);
  return t;
})();

function clanInt(v, max) {
  return Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
}

function clanLevelInfo(totalXp) {
  const xp = clanInt(totalXp, CLAN_MAX_TOTAL_XP);
  let total = 0;
  for (let lv = 1; lv < CLAN_MAX_LEVEL; lv++) {
    const need = clanNeedXp(lv);
    if (xp < total + need) return { level: lv, totalXp: xp, curXp: xp - total, needXp: need, isMax: false };
    total += need;
  }
  return { level: CLAN_MAX_LEVEL, totalXp: xp, curXp: 0, needXp: 0, isMax: true };
}

function clanWeekStartMs(nowMs) {
  const k = new Date(nowMs + KST_OFFSET_MS);
  const day = k.getUTCDay() || 7;
  return Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - (day - 1)) - KST_OFFSET_MS;
}

function clanWeekLabel(weekKey) {
  const m = /^(\d{4})-W(\d{2})$/.exec(String(weekKey || ''));
  return m ? `${m[1]}년 ${Number(m[2])}주차` : String(weekKey || '');
}

function clanSanitizeRun(raw, elapsedSec) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const C = CLAN_RUN_CFG;
  const win = Math.max(0, Math.min(C.MAX_WINDOW_SEC, Number(elapsedSec) || C.MAX_WINDOW_SEC)) + C.GRACE_SEC;
  return {
    dist: clanInt(src.dist, Math.min(C.CAPS.dist, Math.floor(win * C.RATE.dist))),
    coins: clanInt(src.coins, Math.min(C.CAPS.coins, Math.floor(win * C.RATE.coins))),
    jumps: clanInt(src.jumps, Math.min(C.CAPS.jumps, Math.floor(win * C.RATE.jumps))),
    weatherSurvived: clanInt(src.weatherSurvived, Math.min(C.CAPS.weatherSurvived, Math.floor(win * C.RATE.weatherSurvived) + 2)),
    compPlay: clanInt(src.compPlay, C.CAPS.compPlay)
  };
}

function clanRunBaseXp(dist) {
  return Math.min(CLAN_RUN_CFG.MAX_BASE_XP, CLAN_RUN_CFG.BASE_XP + Math.floor(clanInt(dist, 1e9) / CLAN_RUN_CFG.DIST_PER_XP));
}

function clanActivityScore(m) {
  return Math.floor(
    clanInt(m.dist, 1e9) / CLAN_ACTIVITY.distDiv +
    clanInt(m.coins, 1e9) / CLAN_ACTIVITY.coinsDiv +
    clanInt(m.jumps, 1e9) * CLAN_ACTIVITY.jumps +
    clanInt(m.weatherSurvived, 1e9) * CLAN_ACTIVITY.weatherSurvived +
    clanInt(m.compPlay, 1e9) * CLAN_ACTIVITY.compPlay
  );
}

function clanEnsureWeekly(c, weekKey) {
  if (!c.weekly || typeof c.weekly !== 'object') c.weekly = {};
  Object.keys(c.weekly).forEach((k) => {
    if (k !== weekKey && (!CLAN_WEEK_KEY_RE.test(k) || k > weekKey)) delete c.weekly[k];
  });
  const older = Object.keys(c.weekly).filter((k) => k !== weekKey).sort();
  while (older.length > 1) delete c.weekly[older.shift()];
  const w = c.weekly[weekKey] && typeof c.weekly[weekKey] === 'object' ? c.weekly[weekKey] : {};
  w.progress = w.progress && typeof w.progress === 'object' ? w.progress : {};
  w.memberContrib = w.memberContrib && typeof w.memberContrib === 'object' ? w.memberContrib : {};
  w.completed = w.completed && typeof w.completed === 'object' ? w.completed : {};
  w.activityScore = clanInt(w.activityScore, 1e12);
  c.weekly[weekKey] = w;
  return w;
}

// Same algorithm as CLAN_DATA.applyWeeklyContribution (local backend)
function clanApplyWeekly(c, weekKey, uid, metrics, baseXp, nowMs) {
  const w = clanEnsureWeekly(c, weekKey);
  const levelBefore = clanLevelInfo(c.xp).level;
  const delta = {
    dist: clanInt(metrics.dist, 1e9),
    coins: clanInt(metrics.coins, 1e9),
    jumps: clanInt(metrics.jumps, 1e9),
    weatherSurvived: clanInt(metrics.weatherSurvived, 1e9),
    compPlays: clanInt(metrics.compPlay, 1e9)
  };
  const activity = clanActivityScore({ ...delta, compPlay: delta.compPlays });
  const mc = w.memberContrib[uid] && typeof w.memberContrib[uid] === 'object' ? w.memberContrib[uid] : {};
  CLAN_METRICS.forEach((k) => {
    w.progress[k] = clanInt(w.progress[k], 1e12) + delta[k];
    mc[k] = clanInt(mc[k], 1e12) + delta[k];
  });
  mc.activity = clanInt(mc.activity, 1e12) + activity;
  mc.runs = clanInt(mc.runs, 1e9) + (metrics.isRun ? 1 : 0);
  w.memberContrib[uid] = mc;
  w.activityScore = clanInt(w.activityScore, 1e12) + activity;

  const contribution = Math.max(1, Math.floor(activity / 10));
  const member = c.members && c.members[uid];
  if (member) {
    member.contribution = clanInt(member.contribution, 1e12) + contribution;
    if (member.weeklyKey !== weekKey) { member.weeklyKey = weekKey; member.weeklyContribution = 0; }
    member.weeklyContribution = clanInt(member.weeklyContribution, 1e12) + contribution;
  }

  let xpGain = clanInt(baseXp, 1e9);
  const completedNow = [];
  CLAN_WEEKLY_MISSIONS.forEach((m) => {
    if (w.completed[m.id]) return;
    if (clanInt(w.progress[m.metric], 1e12) >= m.target) {
      w.completed[m.id] = { at: nowMs, xpGranted: true };
      xpGain += m.clanXp;
      completedNow.push(m.id);
    }
  });
  const xpBefore = clanInt(c.xp, CLAN_MAX_TOTAL_XP);
  c.xp = Math.min(CLAN_MAX_TOTAL_XP, xpBefore + xpGain);
  return { completedNow, xpGained: c.xp - xpBefore, levelBefore, levelAfter: clanLevelInfo(c.xp).level, activity, contribution };
}

function clanMissionsView(clan, weekKey, uid, claims, nowMs, walletPoints) {
  const wk = (clan.weekly && clan.weekly[weekKey]) || {};
  const progress = wk.progress || {};
  const completed = wk.completed || {};
  const mine = (wk.memberContrib && wk.memberContrib[uid]) || {};
  const lv = clanLevelInfo(clan.xp);
  const resetAt = clanWeekStartMs(nowMs) + 7 * 86400000;
  return {
    weekKey,
    weekLabel: clanWeekLabel(weekKey),
    resetAt,
    msLeft: Math.max(0, resetAt - nowMs),
    xp: lv.totalXp,
    level: lv.level,
    curXp: lv.curXp,
    needXp: lv.needXp,
    isMax: lv.isMax,
    activityScore: clanInt(wk.activityScore, 1e12),
    myActivity: clanInt(mine.activity, 1e12),
    myRuns: clanInt(mine.runs, 1e9),
    points: clanInt(walletPoints, 1e9),
    missions: CLAN_WEEKLY_MISSIONS.map((m) => {
      const p = clanInt(progress[m.metric], 1e12);
      const done = Boolean(completed[m.id]);
      const claimed = Boolean(claims && claims[`${weekKey}_${m.id}`]);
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
        myContrib: clanInt(mine[m.metric], 1e12),
        claimed,
        claimable: done && !claimed
      };
    })
  };
}

async function clanReadClaimsAndWallet(uid, weekKey) {
  const [claimSnap, walletSnap] = await Promise.all([
    clanDb().ref(`clan_reward_claims/${uid}`).orderByKey().startAt(`${weekKey}_`).endAt(`${weekKey}_`).once('value'),
    clanDb().ref(`clan_wallets/${uid}/points`).once('value')
  ]);
  return { claims: claimSnap.val() || {}, points: clanInt(walletSnap.val(), 1e9) };
}

async function clanBuildWeeklyFor(uid, clan, nowMs) {
  const weekKey = getKstWeekKey(nowMs);
  const { claims, points } = await clanReadClaimsAndWallet(uid, weekKey);
  return clanMissionsView(clan, weekKey, uid, claims, nowMs, points);
}

/* =========================================================================
 * 5c. CLAN SYSTEM (Phase 3) - Clan points, gold donation, clan shop & equip
 * RTDB paths (client writes blocked):
 *   /clan_wallets/$uid/{points, owned/$itemId, equipped/$category}
 *   /clan_donate_receipts/$uid/{$requestId, _daily:{date, gold}}  idempotency + KST daily cap
 *   /clans/$clanId/{totalDonatedGold, donations/$id, unlockedDecos/$decoId, emblemDeco}
 *   /clans/$clanId/members/$uid/{donatedGold, cosmetics}
 * Rules MUST stay identical to js/clan-data.js + js/clan-service.js (local backend).
 * ========================================================================= */
const CLAN_SHOP_ITEMS = Object.freeze([
  { id: 'cs_skin_storm_knight', cat: 'skin', cost: 480, minClanLevel: 3 },
  { id: 'cs_skin_aurora_guard', cat: 'skin', cost: 900, minClanLevel: 12 },
  { id: 'cs_border_sky', cat: 'profile_border', cost: 180, minClanLevel: 1 },
  { id: 'cs_border_gold', cat: 'profile_border', cost: 380, minClanLevel: 10 },
  { id: 'cs_border_aurora', cat: 'profile_border', cost: 650, minClanLevel: 20 },
  { id: 'cs_color_cyan', cat: 'name_color', cost: 120, minClanLevel: 1 },
  { id: 'cs_color_gold', cat: 'name_color', cost: 200, minClanLevel: 5 },
  { id: 'cs_color_crimson', cat: 'name_color', cost: 200, minClanLevel: 5 },
  { id: 'cs_color_aurora', cat: 'name_color', cost: 520, minClanLevel: 18 },
  { id: 'cs_fx_petal', cat: 'char_effect', cost: 300, minClanLevel: 5 },
  { id: 'cs_fx_spark', cat: 'char_effect', cost: 520, minClanLevel: 14 },
  { id: 'cs_fx_aurora', cat: 'char_effect', cost: 780, minClanLevel: 22 },
  { id: 'cs_title_rain', cat: 'title', cost: 120, minClanLevel: 1 },
  { id: 'cs_title_sun', cat: 'title', cost: 220, minClanLevel: 5 },
  { id: 'cs_title_storm', cat: 'title', cost: 420, minClanLevel: 16 },
  { id: 'ring_gold', cat: 'emblem_deco', cost: 260, minClanLevel: 5 },
  { id: 'ring_sapphire', cat: 'emblem_deco', cost: 260, minClanLevel: 5 },
  { id: 'ring_flame', cat: 'emblem_deco', cost: 420, minClanLevel: 16 },
  { id: 'ring_rainbow', cat: 'emblem_deco', cost: 700, minClanLevel: 26 }
]);
// Free clan-level rewards (same as CLAN_DATA.LEVEL_REWARDS title / border / bg)
const CLAN_LEVEL_ITEMS = Object.freeze([
  { id: 'ct_rookie', cat: 'title', minClanLevel: 2 },
  { id: 'cb_sky', cat: 'profile_border', minClanLevel: 4 },
  { id: 'cbg_spring', cat: 'clan_bg', minClanLevel: 7 },
  { id: 'ct_storm', cat: 'title', minClanLevel: 8 },
  { id: 'cb_emerald', cat: 'profile_border', minClanLevel: 11 },
  { id: 'cbg_summer', cat: 'clan_bg', minClanLevel: 13 },
  { id: 'ct_veteran', cat: 'title', minClanLevel: 14 },
  { id: 'cb_orchid', cat: 'profile_border', minClanLevel: 17 },
  { id: 'cbg_autumn', cat: 'clan_bg', minClanLevel: 18 },
  { id: 'ct_guardian', cat: 'title', minClanLevel: 19 },
  { id: 'cb_crimson', cat: 'profile_border', minClanLevel: 22 },
  { id: 'cbg_winter', cat: 'clan_bg', minClanLevel: 23 },
  { id: 'ct_legend', cat: 'title', minClanLevel: 24 },
  { id: 'cb_gold', cat: 'profile_border', minClanLevel: 27 },
  { id: 'cbg_aurora', cat: 'clan_bg', minClanLevel: 28 },
  { id: 'ct_sky_ruler', cat: 'title', minClanLevel: 29 },
  { id: 'cb_rainbow', cat: 'profile_border', minClanLevel: 30 }
]);
// Phase 4: clan war exclusive titles (never sold; unlocked by claimWarReward). Same as CLAN_DATA.WAR_ITEMS
const CLAN_WAR_ITEMS = Object.freeze([
  { id: 'ct_war_1', cat: 'title', minClanLevel: 1 },
  { id: 'ct_war_2', cat: 'title', minClanLevel: 1 },
  { id: 'ct_war_3', cat: 'title', minClanLevel: 1 },
  { id: 'ct_war_top10', cat: 'title', minClanLevel: 1 }
]);
const CLAN_ITEM_MAP = (() => {
  const m = {};
  CLAN_SHOP_ITEMS.forEach((it) => { m[it.id] = { ...it, source: 'shop' }; });
  CLAN_LEVEL_ITEMS.forEach((it) => { m[it.id] = { ...it, cost: 0, source: 'level' }; });
  CLAN_WAR_ITEMS.forEach((it) => { m[it.id] = { ...it, cost: 0, source: 'war' }; });
  return m;
})();
const CLAN_EQUIP_CATEGORIES = Object.freeze(['skin', 'profile_border', 'name_color', 'char_effect', 'title', 'emblem_deco', 'clan_bg']);
const CLAN_DONATION_TIERS = Object.freeze({
  don_s: { id: 'don_s', gold: 500, clanXp: 40, points: 15, contribution: 20 },
  don_m: { id: 'don_m', gold: 2000, clanXp: 180, points: 65, contribution: 85 },
  don_l: { id: 'don_l', gold: 5000, clanXp: 480, points: 175, contribution: 220 }
});
const CLAN_DONATION_CFG = Object.freeze({ DAILY_CAP: 10000, LOG_MAX: 30, RECEIPT_TTL_MS: 8 * 86400000 });
const CLAN_DONATE_REQ_RE = /^d[0-9a-z]{10,40}$/;

function clanGetItem(id) {
  const key = String(id || '');
  return Object.prototype.hasOwnProperty.call(CLAN_ITEM_MAP, key) ? CLAN_ITEM_MAP[key] : null;
}

function clanDonationXpBonusPct(level) {
  if (level >= 21) return 10;
  if (level >= 10) return 5;
  return 0;
}

// Same algorithm as CLAN_DATA.applyDonation (local backend)
function clanApplyDonation(c, uid, nickname, tier, requestId, nowMs) {
  const member = c.members && c.members[uid];
  if (!member) throw clanError('not_clan_member', 403);
  const levelBefore = clanLevelInfo(c.xp).level;
  const xpGain = Math.floor((tier.clanXp * (100 + clanDonationXpBonusPct(levelBefore))) / 100);
  const xpBefore = clanInt(c.xp, CLAN_MAX_TOTAL_XP);
  c.xp = Math.min(CLAN_MAX_TOTAL_XP, xpBefore + xpGain);
  const xpGained = c.xp - xpBefore;
  c.totalDonatedGold = clanInt(c.totalDonatedGold, 1e12) + tier.gold;
  member.contribution = clanInt(member.contribution, 1e12) + tier.contribution;
  member.donatedGold = clanInt(member.donatedGold, 1e12) + tier.gold;
  const weekKey = getKstWeekKey(nowMs);
  if (member.weeklyKey !== weekKey) { member.weeklyKey = weekKey; member.weeklyContribution = 0; }
  member.weeklyContribution = clanInt(member.weeklyContribution, 1e12) + tier.contribution;
  const w = clanEnsureWeekly(c, weekKey);
  w.activityScore = clanInt(w.activityScore, 1e12) + tier.contribution;
  const mc = w.memberContrib[uid] && typeof w.memberContrib[uid] === 'object' ? w.memberContrib[uid] : {};
  mc.activity = clanInt(mc.activity, 1e12) + tier.contribution;
  mc.donatedGold = clanInt(mc.donatedGold, 1e12) + tier.gold;
  w.memberContrib[uid] = mc;
  const logs = c.donations && typeof c.donations === 'object' ? c.donations : {};
  logs[requestId] = {
    id: requestId,
    uid,
    nickname: sanitizeText(nickname || member.nickname || '날씨러너', 12) || '날씨러너',
    gold: tier.gold,
    xpGained,
    pointsGained: tier.points,
    at: nowMs
  };
  const keys = Object.keys(logs).sort((a, b) => (Number(logs[b] && logs[b].at) || 0) - (Number(logs[a] && logs[a].at) || 0));
  keys.slice(CLAN_DONATION_CFG.LOG_MAX).forEach((k) => { delete logs[k]; });
  c.donations = logs;
  const levelAfter = clanLevelInfo(c.xp).level;
  return { xpGained, levelBefore, levelAfter, leveledUp: levelAfter > levelBefore };
}

function clanListDonations(clan) {
  const logs = clan && clan.donations && typeof clan.donations === 'object' ? clan.donations : {};
  return Object.keys(logs).map((k) => logs[k]).filter((x) => x && typeof x === 'object')
    .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0)).slice(0, CLAN_DONATION_CFG.LOG_MAX)
    .map((x) => ({
      id: String(x.id || ''),
      uid: String(x.uid || ''),
      nickname: String(x.nickname || '날씨러너'),
      gold: clanInt(x.gold, 1e9),
      xpGained: clanInt(x.xpGained, 1e9),
      pointsGained: clanInt(x.pointsGained, 1e9),
      at: Number(x.at) || 0
    }));
}

// Same payload as CLAN_DATA.buildDonationView
function clanDonationView(clan, uid, dailyGold, nowMs) {
  const members = clan.members || {};
  const me = members[uid] || {};
  const lv = clanLevelInfo(clan.xp).level;
  const today = clanInt(dailyGold, 1e9);
  const ranking = Object.keys(members).map((k) => ({
    uid: k,
    nickname: String(members[k].nickname || '날씨러너'),
    role: members[k].role || 'member',
    donatedGold: clanInt(members[k].donatedGold, 1e12),
    contribution: clanInt(members[k].contribution, 1e12)
  })).filter((m) => m.donatedGold > 0)
    .sort((a, b) => (b.donatedGold - a.donatedGold) || (b.contribution - a.contribution)).slice(0, 10);
  return {
    totalDonatedGold: clanInt(clan.totalDonatedGold, 1e12),
    myDonatedGold: clanInt(me.donatedGold, 1e12),
    myContribution: clanInt(me.contribution, 1e12),
    dailyDate: getKstDateKey(nowMs),
    dailyDonatedGold: today,
    dailyCap: CLAN_DONATION_CFG.DAILY_CAP,
    dailyRemaining: Math.max(0, CLAN_DONATION_CFG.DAILY_CAP - today),
    level: lv,
    xpBonusPct: clanDonationXpBonusPct(lv),
    ranking,
    donations: clanListDonations(clan)
  };
}

async function clanReadDailyDonated(uid, nowMs) {
  const snap = await clanDb().ref(`clan_donate_receipts/${uid}/_daily`).once('value');
  const d = snap.val();
  return d && d.date === getKstDateKey(nowMs) ? clanInt(d.gold, 1e9) : 0;
}

async function clanReadWallet(uid) {
  const snap = await clanDb().ref(`clan_wallets/${uid}`).once('value');
  const w = snap.val();
  return w && typeof w === 'object' ? w : {};
}

// Same payload as CLAN_DATA.buildShopView
function clanShopView(clan, uid, wallet) {
  const owned = wallet.owned && typeof wallet.owned === 'object' ? wallet.owned : {};
  const equipped = wallet.equipped && typeof wallet.equipped === 'object' ? wallet.equipped : {};
  const lv = clanLevelInfo(clan && clan.xp).level;
  const me = clan && clan.members ? clan.members[uid] : null;
  const role = me ? me.role : '';
  const eq = {};
  CLAN_EQUIP_CATEGORIES.forEach((c) => { eq[c] = typeof equipped[c] === 'string' ? equipped[c] : ''; });
  return {
    points: clanInt(wallet.points, 1e9),
    level: lv,
    myRole: role,
    canSetClanDeco: role === 'leader' || role === 'co_leader',
    clanEmblemDeco: (clan && clan.emblemDeco) || 'none',
    unlockedDecos: Object.keys((clan && clan.unlockedDecos) || {}),
    ownedItems: Object.keys(owned).filter((k) => clanGetItem(k)),
    equipped: eq,
    items: Object.keys(CLAN_ITEM_MAP).map((k) => {
      const it = CLAN_ITEM_MAP[k];
      return {
        id: it.id,
        cat: it.cat,
        cost: it.cost,
        minClanLevel: it.minClanLevel,
        source: it.source,
        owned: it.source === 'level' ? lv >= it.minClanLevel : Boolean(owned[it.id]),
        unlocked: lv >= it.minClanLevel,
        equipped: eq[it.cat] === it.id
      };
    })
  };
}

// Same as CLAN_DATA.buildCosmetics (public member-list snapshot)
function clanBuildCosmetics(equipped) {
  const e = equipped && typeof equipped === 'object' ? equipped : {};
  const pick = (cat) => {
    const it = clanGetItem(e[cat]);
    return it && it.cat === cat ? it.id : '';
  };
  return { title: pick('title'), border: pick('profile_border'), nameColor: pick('name_color'), fx: pick('char_effect'), deco: pick('emblem_deco') };
}

/* =========================================================================
 * 5d. CLAN SYSTEM (Phase 4) - Weekly clan war (ranking by weekly activity score)
 * RTDB paths (client writes blocked):
 *   /clan_wars/$weekKey/$clanId      { clanId, name, emblemId, emblemDeco, level, memberCount, activityScore, updatedAt }
 *   /clan_war_claims/$uid/$weekKey   one-time war reward claim per user per finished week
 *   /clans/$clanId/warEmblems/$emblemId = true      permanent special emblems (1st-3rd)
 *   /clans/$clanId/warHistory/$weekKey = { weekKey, rank, activityScore, at }
 *   /clan_wallets/$uid/owned/$titleId              permanent special war titles
 * Designed so a future season / direct-match war can add /clan_wars/$seasonKey or
 * /clan_matches/$matchId without touching the weekly board.
 * Rules MUST stay identical to js/clan-data.js (buildWarEntry / rankWarEntries / buildWarView)
 * and js/clan-service.js (local backend getClanWar / claimWarReward).
 * ========================================================================= */
const CLAN_WAR_REWARDS = Object.freeze([
  { id: 'war_1', rankFrom: 1, rankTo: 1, label: '1위', points: 600, gems: 300, emblem: 'em_typhoon', titleId: 'ct_war_1', titleName: '칭호: 대항전 챔피언' },
  { id: 'war_2', rankFrom: 2, rankTo: 2, label: '2위', points: 450, gems: 200, emblem: 'em_star', titleId: 'ct_war_2', titleName: '칭호: 대항전 준우승' },
  { id: 'war_3', rankFrom: 3, rankTo: 3, label: '3위', points: 350, gems: 150, emblem: 'em_shield', titleId: 'ct_war_3', titleName: '칭호: 대항전 3위' },
  { id: 'war_top10', rankFrom: 4, rankTo: 10, label: '4~10위', points: 220, gems: 80, emblem: '', titleId: 'ct_war_top10', titleName: '칭호: 대항전 정예' },
  { id: 'war_top50', rankFrom: 11, rankTo: 50, label: '11~50위', points: 120, gems: 30, emblem: '', titleId: '', titleName: '' },
  { id: 'war_join', rankFrom: 51, rankTo: 999999, label: '참가 보상', points: 50, gems: 0, emblem: '', titleId: '', titleName: '' }
]);
const CLAN_WAR_CFG = Object.freeze({ BOARD_LIMIT: 50, HISTORY_VIEW: 6, HISTORY_KEEP: 12, CLAIM_WEEKS: 4, CONTRIB_LIMIT: 30 });
const CLAN_ALL_EMBLEMS = Object.freeze(CLAN_BASE_EMBLEMS.concat(Object.keys(CLAN_LEVEL_EMBLEMS), CLAN_WAR_EMBLEMS));
const CLAN_DECO_IDS = Object.freeze(['none', 'ring_gold', 'ring_sapphire', 'ring_rainbow', 'ring_flame']);

function clanWarRewardForRank(rank) {
  const r = Math.floor(Number(rank) || 0);
  if (r < 1) return null;
  return CLAN_WAR_REWARDS.find((w) => r >= w.rankFrom && r <= w.rankTo) || null;
}

function clanPrevWeekKey(nowMs) {
  return getKstWeekKey(clanWeekStartMs(nowMs) - 1);
}

function clanPastWeekKeys(nowMs, count) {
  const out = [];
  let t = clanWeekStartMs(nowMs);
  for (let i = 0; i < count; i++) {
    t -= 1;
    out.push(getKstWeekKey(t));
    t = clanWeekStartMs(t);
  }
  return out;
}

// Same as CLAN_DATA.buildWarEntry
function clanBuildWarEntry(prev, clan, weekKey, nowMs) {
  if (!clan || !clan.id) return null;
  const p = prev && typeof prev === 'object' ? prev : null;
  const wk = clan.weekly && clan.weekly[weekKey];
  const score = clanInt(wk && wk.activityScore, 1e12);
  const prevScore = p ? clanInt(p.activityScore, 1e12) : 0;
  if (!p && score <= 0) return null;
  const next = Math.max(score, prevScore);
  return {
    clanId: String(clan.id),
    name: String(clan.name || '').slice(0, CLAN_CFG.MAX_NAME),
    emblemId: CLAN_ALL_EMBLEMS.includes(clan.emblemId) ? clan.emblemId : CLAN_BASE_EMBLEMS[0],
    emblemDeco: CLAN_DECO_IDS.includes(clan.emblemDeco) ? clan.emblemDeco : 'none',
    level: clanLevelInfo(clan.xp).level,
    memberCount: Object.keys(clan.members || {}).length,
    activityScore: next,
    updatedAt: next > prevScore ? nowMs : (Number(p && p.updatedAt) || nowMs)
  };
}

// Atomic upsert of /clan_wars/$weekKey/$clanId from the committed clan snapshot (score never decreases)
async function clanSyncWarEntry(clanId, clan, weekKey, nowMs) {
  if (!clan || !CLAN_WEEK_KEY_RE.test(weekKey)) return null;
  const src = { ...clan, id: clan.id || clanId };
  const tx = await clanDb().ref(`clan_wars/${weekKey}/${clanId}`).transaction((cur) => {
    const next = clanBuildWarEntry(cur, src, weekKey, nowMs);
    if (!next) return undefined;
    if (cur && JSON.stringify(cur) === JSON.stringify(next)) return undefined;
    return next;
  });
  return tx && tx.snapshot ? tx.snapshot.val() : null;
}

// Migration safety: a finished week with clan activity but no war entry (pre-Phase-4 data) is backfilled once
async function clanBackfillPrevWar(clanId, clan, prevWeekKey, nowMs) {
  const wk = clan && clan.weekly && clan.weekly[prevWeekKey];
  if (!wk || clanInt(wk.activityScore, 1e12) <= 0) return;
  const src = { ...clan, id: clan.id || clanId };
  await clanDb().ref(`clan_wars/${prevWeekKey}/${clanId}`).transaction((cur) => {
    if (cur) return undefined;
    return clanBuildWarEntry(null, src, prevWeekKey, clanWeekStartMs(nowMs) - 1);
  });
}

// Same as CLAN_DATA.rankWarEntries
function clanRankWar(map) {
  const src = map && typeof map === 'object' ? map : {};
  return Object.keys(src).map((k) => src[k]).filter((e) => e && typeof e === 'object' && clanInt(e.activityScore, 1e12) > 0)
    .map((e) => ({
      clanId: String(e.clanId || ''),
      name: String(e.name || ''),
      emblemId: String(e.emblemId || CLAN_BASE_EMBLEMS[0]),
      emblemDeco: String(e.emblemDeco || 'none'),
      level: Math.max(1, Math.min(CLAN_MAX_LEVEL, Math.floor(Number(e.level) || 1))),
      memberCount: clanInt(e.memberCount, CLAN_CFG.MAX_MEMBERS),
      activityScore: clanInt(e.activityScore, 1e12),
      updatedAt: Number(e.updatedAt) || 0
    }))
    .sort((a, b) => (b.activityScore - a.activityScore) || (a.updatedAt - b.updatedAt) || (a.clanId < b.clanId ? -1 : (a.clanId > b.clanId ? 1 : 0)))
    .map((e, i) => ({ ...e, rank: i + 1 }));
}

function clanWarRewardView(rw) {
  if (!rw) return null;
  return { id: rw.id, label: rw.label, points: rw.points, gems: rw.gems, emblem: rw.emblem || '', titleId: rw.titleId || '', titleName: rw.titleName || '' };
}

// Same payload as CLAN_DATA.buildWarView
function clanWarView(clan, uid, curMap, prevMap, prevClaimed, nowMs) {
  const clanId = String((clan && clan.id) || '');
  const weekKey = getKstWeekKey(nowMs);
  const prevWeekKey = clanPrevWeekKey(nowMs);
  const resetAt = clanWeekStartMs(nowMs) + 7 * 86400000;
  const cur = clanRankWar(curMap);
  const prev = clanRankWar(prevMap);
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
      activity: clanInt(c.activity, 1e12),
      runs: clanInt(c.runs, 1e9),
      donatedGold: clanInt(c.donatedGold, 1e12),
      npc: Boolean(members[k].npc)
    };
  }).sort((a, b) => (b.activity - a.activity) || (b.runs - a.runs) || (a.uid < b.uid ? -1 : (a.uid > b.uid ? 1 : 0)))
    .slice(0, CLAN_WAR_CFG.CONTRIB_LIMIT)
    .map((m, i) => ({ ...m, rank: i + 1 }));
  const myMc = mc[uid] || {};
  const prevReward = minePrev ? clanWarRewardView(clanWarRewardForRank(minePrev.rank)) : null;
  const claimed = Boolean(prevClaimed);
  const hist = clan && clan.warHistory && typeof clan.warHistory === 'object' ? { ...clan.warHistory } : {};
  if (minePrev && !hist[prevWeekKey]) hist[prevWeekKey] = { weekKey: prevWeekKey, rank: minePrev.rank, activityScore: minePrev.activityScore };
  const history = Object.keys(hist).filter((k) => CLAN_WEEK_KEY_RE.test(k) && k < weekKey).sort().reverse().slice(0, CLAN_WAR_CFG.HISTORY_VIEW).map((k) => {
    const h = hist[k] || {};
    const rank = Math.max(0, Math.floor(Number(h.rank) || 0));
    const rw = clanWarRewardForRank(rank);
    return { weekKey: k, weekLabel: clanWeekLabel(k), rank, activityScore: clanInt(h.activityScore, 1e12), tier: rw ? rw.label : '' };
  });
  return {
    weekKey,
    weekLabel: clanWeekLabel(weekKey),
    resetAt,
    msLeft: Math.max(0, resetAt - nowMs),
    totalClans: cur.length,
    board: cur.slice(0, CLAN_WAR_CFG.BOARD_LIMIT).map((e) => ({ ...e, isMine: e.clanId === clanId })),
    myRank: mineCur ? mineCur.rank : 0,
    myScore: Math.max(clanInt(wk.activityScore, 1e12), mineCur ? mineCur.activityScore : 0),
    myActivity: clanInt(myMc.activity, 1e12),
    myRuns: clanInt(myMc.runs, 1e9),
    contributors,
    prev: {
      weekKey: prevWeekKey,
      weekLabel: clanWeekLabel(prevWeekKey),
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

async function clanBuildWarFor(uid, clanId, clan, nowMs) {
  const weekKey = getKstWeekKey(nowMs);
  const prevWeekKey = clanPrevWeekKey(nowMs);
  const [curSnap, prevSnap, claimSnap] = await Promise.all([
    clanDb().ref(`clan_wars/${weekKey}`).once('value'),
    clanDb().ref(`clan_wars/${prevWeekKey}`).once('value'),
    clanDb().ref(`clan_war_claims/${uid}/${prevWeekKey}`).once('value')
  ]);
  return clanWarView({ ...clan, id: clan.id || clanId }, uid, curSnap.val() || {}, prevSnap.val() || {}, claimSnap.exists(), nowMs);
}

async function clanLoadMemberClan(uid) {
  const clanId = await clanRequireMyClanId(uid);
  const snap = await clanDb().ref(`clans/${clanId}`).once('value');
  const clan = snap.val();
  if (!clan) throw clanError('clan_not_found', 404);
  clanRequireMember(clan, uid);
  return { clanId, clan };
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
    const weekly = await clanBuildWeeklyFor(uid, clan, Date.now());
    return { clan: clanPublicView(clan, uid), pending: [], weekly };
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

  // ----- Phase 2: run report -> weekly progress / contribution / clan XP -----
  async reportRun(uid, body) {
    const runId = String(body.runId || '').trim();
    if (!CLAN_RUN_ID_RE.test(runId)) throw clanError('invalid_run');
    const clanId = await clanRequireMyClanId(uid);
    const nowMs = Date.now();

    // 1) Idempotent receipt + rate limit (one transaction on the user's receipt bucket)
    let rFail = '';
    let duplicate = false;
    let prevLastAt = 0;
    const rRef = clanDb().ref(`clan_run_receipts/${uid}`);
    const rTx = await rRef.transaction((cur) => {
      rFail = '';
      duplicate = false;
      const next = cur && typeof cur === 'object' ? { ...cur } : {};
      if (next[runId]) { duplicate = true; return undefined; }
      const lastAt = Number(next._lastAt) || 0;
      if (lastAt && nowMs - lastAt < CLAN_RUN_CFG.MIN_GAP_MS) { rFail = 'run_rate_limited'; return undefined; }
      prevLastAt = lastAt;
      Object.keys(next).forEach((k) => {
        if (k === '_lastAt') return;
        const at = Number(next[k] && next[k].at) || 0;
        if (nowMs - at > CLAN_RUN_CFG.RECEIPT_TTL_MS) delete next[k];
      });
      next[runId] = { at: nowMs, clanId };
      next._lastAt = nowMs;
      return next;
    });
    if (duplicate) {
      const snap = await clanDb().ref(`clans/${clanId}`).once('value');
      const clan = snap.val();
      const weekly = clan ? await clanBuildWeeklyFor(uid, clan, nowMs) : null;
      return { duplicate: true, applied: null, completedNow: [], xpGained: 0, levelUp: false, weekly };
    }
    if (rFail) throw clanError(rFail, 429);
    if (!rTx.committed) throw clanError('clan_busy', 409);

    // 2) Server-side sanitize (hard caps + per-second ceiling since the previous report)
    const sinceLastSec = prevLastAt ? (nowMs - prevLastAt) / 1000 : CLAN_RUN_CFG.MAX_WINDOW_SEC;
    const clientSec = Number(body.durationSec) || 0;
    const elapsedSec = clientSec > 0 ? Math.min(sinceLastSec, clientSec) : sinceLastSec;
    const applied = clanSanitizeRun({
      dist: body.dist,
      coins: body.coins,
      jumps: body.jumps,
      weatherSurvived: body.weatherSurvived,
      compPlay: body.compPlay ? 1 : 0
    }, elapsedSec);
    const baseXp = clanRunBaseXp(applied.dist);
    const weekKey = getKstWeekKey(nowMs);

    // 3) Clan transaction: weekly progress + member contribution + XP (capped at Lv.30)
    let clan = null;
    let ctx = {};
    try {
      const out = await clanMutate(clanId, (c, cx) => {
        const me = clanRequireMember(c, uid);
        const r = clanApplyWeekly(c, weekKey, uid, { ...applied, isRun: true }, baseXp, nowMs);
        me.lastActiveAt = nowMs;
        c.updatedAt = nowMs;
        Object.assign(cx, r);
        return c;
      });
      clan = out.clan;
      ctx = out.ctx;
    } catch (err) {
      // Let the client retry the same runId if the clan write itself failed
      await rRef.child(runId).remove().catch(() => {});
      throw err;
    }
    // Directory (level) + Phase 4 war entry (weekly activity score) from the committed clan snapshot
    if (ctx.xpGained > 0) await clanSyncDirectory(clanId, clan).catch(() => {});
    else await clanSyncWarEntry(clanId, clan, weekKey, nowMs).catch(() => {});
    const weekly = await clanBuildWeeklyFor(uid, clan, nowMs);
    return {
      duplicate: false,
      applied,
      baseXp,
      completedNow: ctx.completedNow || [],
      xpGained: ctx.xpGained || 0,
      levelBefore: ctx.levelBefore || 1,
      levelAfter: ctx.levelAfter || 1,
      levelUp: (ctx.levelAfter || 1) > (ctx.levelBefore || 1),
      contribution: ctx.contribution || 0,
      weekly
    };
  },

  // ----- Phase 2: one-time weekly mission reward claim -> server clan point wallet -----
  async claimMissionReward(uid, body) {
    const missionId = String(body.missionId || '');
    const mission = Object.prototype.hasOwnProperty.call(CLAN_WEEKLY_MISSION_MAP, missionId) ? CLAN_WEEKLY_MISSION_MAP[missionId] : null;
    if (!mission) throw clanError('invalid_mission');
    const clanId = await clanRequireMyClanId(uid);
    const nowMs = Date.now();
    const weekKey = getKstWeekKey(nowMs);
    const snap = await clanDb().ref(`clans/${clanId}`).once('value');
    const clan = snap.val();
    if (!clan) throw clanError('clan_not_found', 404);
    clanRequireMember(clan, uid);
    const done = clan.weekly && clan.weekly[weekKey] && clan.weekly[weekKey].completed && clan.weekly[weekKey].completed[missionId];
    if (!done) throw clanError('mission_not_completed', 409);

    const claimKey = `${weekKey}_${missionId}`;
    let already = false;
    const cTx = await clanDb().ref(`clan_reward_claims/${uid}/${claimKey}`).transaction((cur) => {
      already = false;
      if (cur) { already = true; return undefined; }
      return { at: nowMs, clanId, missionId, weekKey, points: mission.points };
    });
    if (already) throw clanError('already_claimed', 409);
    if (!cTx.committed) throw clanError('clan_busy', 409);

    const wTx = await clanDb().ref(`clan_wallets/${uid}/points`).transaction((cur) =>
      Math.min(1e9, clanInt(cur, 1e9) + mission.points)
    );
    const walletPoints = clanInt(wTx.snapshot.val(), 1e9);
    const weekly = await clanBuildWeeklyFor(uid, clan, nowMs);
    return { claimed: true, missionId, pointsGained: mission.points, walletPoints, weekly };
  },

  // ----- Phase 2: current-week mission board -----
  async getClanMissions(uid) {
    const clanId = await clanRequireMyClanId(uid);
    const snap = await clanDb().ref(`clans/${clanId}`).once('value');
    const clan = snap.val();
    if (!clan) throw clanError('clan_not_found', 404);
    clanRequireMember(clan, uid);
    const weekly = await clanBuildWeeklyFor(uid, clan, Date.now());
    return { clanId, weekly, clan: clanPublicView(clan, uid) };
  },

  // ----- Phase 3: gold donation (idempotent requestId + KST daily cap + server gold charge) -----
  async donateGold(uid, body) {
    const tierId = String(body.tierId || '');
    const tier = Object.prototype.hasOwnProperty.call(CLAN_DONATION_TIERS, tierId) ? CLAN_DONATION_TIERS[tierId] : null;
    if (!tier) throw clanError('invalid_donation');
    const requestId = String(body.requestId || '').trim();
    if (!CLAN_DONATE_REQ_RE.test(requestId)) throw clanError('invalid_request');
    const clanId = await clanRequireMyClanId(uid);
    const profile = await clanReadProfile(uid);
    const nowMs = Date.now();
    const dateKey = getKstDateKey(nowMs);

    // 1) Receipt + daily cap reservation (single transaction on the user's receipt bucket)
    let rFail = '';
    let duplicate = false;
    let dailyAfter = 0;
    const rRef = clanDb().ref(`clan_donate_receipts/${uid}`);
    const rTx = await rRef.transaction((cur) => {
      rFail = '';
      duplicate = false;
      const next = cur && typeof cur === 'object' ? { ...cur } : {};
      if (next[requestId]) { duplicate = true; return undefined; }
      const d = next._daily && next._daily.date === dateKey ? clanInt(next._daily.gold, 1e9) : 0;
      if (d + tier.gold > CLAN_DONATION_CFG.DAILY_CAP) { rFail = 'donate_daily_cap'; return undefined; }
      Object.keys(next).forEach((k) => {
        if (k === '_daily') return;
        if (nowMs - (Number(next[k] && next[k].at) || 0) > CLAN_DONATION_CFG.RECEIPT_TTL_MS) delete next[k];
      });
      next[requestId] = { at: nowMs, clanId, tierId, gold: tier.gold, status: 'pending' };
      dailyAfter = d + tier.gold;
      next._daily = { date: dateKey, gold: dailyAfter };
      return next;
    });
    const rollbackReceipt = () => rRef.transaction((cur) => {
      if (!cur || !cur[requestId]) return cur;
      const next = { ...cur };
      delete next[requestId];
      if (next._daily && next._daily.date === dateKey) {
        next._daily = { date: dateKey, gold: Math.max(0, clanInt(next._daily.gold, 1e9) - tier.gold) };
      }
      return next;
    }).catch(() => {});

    if (duplicate) {
      const [snap, wSnap, daily] = await Promise.all([
        clanDb().ref(`clans/${clanId}`).once('value'),
        clanDb().ref(`clan_wallets/${uid}/points`).once('value'),
        clanReadDailyDonated(uid, nowMs)
      ]);
      const clan = snap.val();
      const view = clan ? clanDonationView(clan, uid, daily, nowMs) : null;
      return {
        duplicate: true,
        points: clanInt(wSnap.val(), 1e9),
        dailyDonatedGold: daily,
        dailyRemaining: Math.max(0, CLAN_DONATION_CFG.DAILY_CAP - daily),
        clan: clan ? clanPublicView(clan, uid) : null,
        donations: view
      };
    }
    if (rFail) throw clanError(rFail, 409);
    if (!rTx.committed) throw clanError('clan_busy', 409);

    // 2) Server-side gold charge on the cloud save (fails -> nothing granted)
    let goldFail = '';
    let goldAfter = 0;
    const goldRef = clanDb().ref(`user_saves/${uid}/gold`);
    const goldTx = await goldRef.transaction((cur) => {
      goldFail = '';
      if (cur === null) return null;
      const g = Math.floor(Number(cur) || 0);
      if (g < tier.gold) { goldFail = 'insufficient_gold_donate'; return undefined; }
      goldAfter = g - tier.gold;
      return goldAfter;
    });
    if (!goldTx.committed || goldTx.snapshot.val() === null || goldFail) {
      await rollbackReceipt();
      throw clanError('insufficient_gold_donate', 402);
    }

    // 3) Clan transaction: XP (Lv.30 cap) + total + member contribution + weekly activity + donation log
    let clan = null;
    let ctx = {};
    try {
      const out = await clanMutate(clanId, (c, cx) => {
        const r = clanApplyDonation(c, uid, profile.nickname, tier, requestId, nowMs);
        c.members[uid].lastActiveAt = nowMs;
        c.updatedAt = nowMs;
        Object.assign(cx, r);
        return c;
      });
      clan = out.clan;
      ctx = out.ctx;
    } catch (err) {
      // Refund the exact gold charge and release the receipt so the user can retry
      await goldRef.transaction((cur) => (cur === null ? cur : Math.min(50000000, Math.floor(Number(cur) || 0) + tier.gold))).catch(() => {});
      await rollbackReceipt();
      throw err;
    }

    // 4) Server clan point wallet
    const wTx = await clanDb().ref(`clan_wallets/${uid}/points`).transaction((cur) => Math.min(1e9, clanInt(cur, 1e9) + tier.points));
    const points = clanInt(wTx.snapshot.val(), 1e9);
    await rRef.child(requestId).update({ status: 'done', xpGained: ctx.xpGained || 0, points: tier.points }).catch(() => {});
    if ((ctx.xpGained || 0) > 0) await clanSyncDirectory(clanId, clan).catch(() => {});
    else await clanSyncWarEntry(clanId, clan, getKstWeekKey(nowMs), nowMs).catch(() => {});

    return {
      duplicate: false,
      tierId,
      goldCharged: tier.gold,
      gold: goldAfter,
      goldAfter,
      points,
      pointsGained: tier.points,
      xpGained: ctx.xpGained || 0,
      contributionGained: tier.contribution,
      dailyDonatedGold: dailyAfter,
      dailyRemaining: Math.max(0, CLAN_DONATION_CFG.DAILY_CAP - dailyAfter),
      leveledUp: Boolean(ctx.leveledUp),
      levelBefore: ctx.levelBefore || 1,
      levelAfter: ctx.levelAfter || 1,
      clan: clanPublicView(clan, uid),
      donations: clanDonationView(clan, uid, dailyAfter, nowMs)
    };
  },

  async getClanDonations(uid) {
    const { clanId, clan } = await clanLoadMemberClan(uid);
    const nowMs = Date.now();
    const daily = await clanReadDailyDonated(uid, nowMs);
    return { clanId, donations: clanDonationView(clan, uid, daily, nowMs) };
  },

  // ----- Phase 3: clan shop -----
  async getClanShop(uid) {
    const { clanId, clan } = await clanLoadMemberClan(uid);
    const wallet = await clanReadWallet(uid);
    return { clanId, shop: clanShopView(clan, uid, wallet) };
  },

  async buyClanShopItem(uid, body) {
    const item = clanGetItem(body.itemId);
    if (!item) throw clanError('invalid_item');
    if (item.source !== 'shop' || !(item.cost > 0)) throw clanError('item_not_for_sale', 409);
    const { clanId, clan } = await clanLoadMemberClan(uid);
    const lv = clanLevelInfo(clan.xp).level;
    if (lv < item.minClanLevel) throw clanError('clan_level_low', 403);
    const nowMs = Date.now();

    // Atomic: balance check + exact deduction + ownership record (no duplicate purchase)
    let wFail = '';
    const wRef = clanDb().ref(`clan_wallets/${uid}`);
    const wTx = await wRef.transaction((cur) => {
      wFail = '';
      const next = cur && typeof cur === 'object' ? { ...cur } : {};
      const owned = next.owned && typeof next.owned === 'object' ? { ...next.owned } : {};
      if (owned[item.id]) { wFail = 'already_owned'; return undefined; }
      const pts = clanInt(next.points, 1e9);
      if (pts < item.cost) { wFail = 'insufficient_points'; return undefined; }
      owned[item.id] = nowMs;
      next.owned = owned;
      next.points = pts - item.cost;
      return next;
    });
    if (wFail) throw clanError(wFail, 409);
    if (!wTx.committed) throw clanError('clan_busy', 409);
    const wallet = wTx.snapshot.val() || {};

    // Leader / co-leader deco purchases also unlock the deco for the clan emblem
    const me = clan.members[uid];
    let clanOut = clan;
    if (item.cat === 'emblem_deco' && (me.role === 'leader' || me.role === 'co_leader')) {
      try {
        const out = await clanMutate(clanId, (c) => {
          const m = clanRequireMember(c, uid);
          if (m.role !== 'leader' && m.role !== 'co_leader') return c;
          c.unlockedDecos = c.unlockedDecos && typeof c.unlockedDecos === 'object' ? c.unlockedDecos : {};
          c.unlockedDecos[item.id] = true;
          return c;
        });
        clanOut = out.clan;
      } catch (e) { /* personal ownership already recorded */ }
    }
    const shop = clanShopView(clanOut, uid, wallet);
    return { item: { id: item.id, cat: item.cat, cost: item.cost }, points: shop.points, ownedItems: shop.ownedItems, shop, clan: clanPublicView(clanOut, uid) };
  },

  async equipClanItem(uid, body) {
    const category = String(body.category || '');
    if (!CLAN_EQUIP_CATEGORIES.includes(category)) throw clanError('invalid_category');
    const itemId = String(body.itemId || '');
    const { clanId, clan } = await clanLoadMemberClan(uid);
    const lv = clanLevelInfo(clan.xp).level;
    let item = null;
    if (itemId) {
      item = clanGetItem(itemId);
      if (!item || item.cat !== category) throw clanError('invalid_item');
    }

    let eFail = '';
    const wRef = clanDb().ref(`clan_wallets/${uid}`);
    const wTx = await wRef.transaction((cur) => {
      eFail = '';
      const next = cur && typeof cur === 'object' ? { ...cur } : {};
      const owned = next.owned && typeof next.owned === 'object' ? next.owned : {};
      if (item) {
        const has = item.source === 'level' ? lv >= item.minClanLevel : Boolean(owned[item.id]);
        if (!has) { eFail = item.source === 'level' ? 'clan_level_low' : 'item_not_owned'; return undefined; }
      }
      const equipped = next.equipped && typeof next.equipped === 'object' ? { ...next.equipped } : {};
      if (item) equipped[category] = item.id;
      else delete equipped[category];
      next.equipped = equipped;
      next.points = clanInt(next.points, 1e9);
      return next;
    });
    if (eFail) throw clanError(eFail, 403);
    if (!wTx.committed) throw clanError('clan_busy', 409);
    const wallet = wTx.snapshot.val() || {};
    const cosmetics = clanBuildCosmetics(wallet.equipped);

    const out = await clanMutate(clanId, (c) => {
      const m = clanRequireMember(c, uid);
      m.cosmetics = cosmetics;
      if (category === 'emblem_deco' && (m.role === 'leader' || m.role === 'co_leader')) {
        c.emblemDeco = item ? item.id : 'none';
        if (item) {
          c.unlockedDecos = c.unlockedDecos && typeof c.unlockedDecos === 'object' ? c.unlockedDecos : {};
          c.unlockedDecos[item.id] = true;
        }
      }
      return c;
    });
    if (category === 'emblem_deco') await clanSyncDirectory(clanId, out.clan).catch(() => {});
    return { category, itemId: item ? item.id : '', cosmetics, shop: clanShopView(out.clan, uid, wallet), clan: clanPublicView(out.clan, uid) };
  },

  // ----- Phase 4: weekly clan war board + last week result -----
  async getClanWar(uid) {
    const { clanId, clan } = await clanLoadMemberClan(uid);
    const nowMs = Date.now();
    const weekKey = getKstWeekKey(nowMs);
    await clanSyncWarEntry(clanId, clan, weekKey, nowMs).catch(() => {});
    await clanBackfillPrevWar(clanId, clan, clanPrevWeekKey(nowMs), nowMs).catch(() => {});
    const war = await clanBuildWarFor(uid, clanId, clan, nowMs);
    return { clanId, war };
  },

  // ----- Phase 4: one-time war reward claim for a finished week (default: last week) -----
  async claimWarReward(uid, body) {
    const nowMs = Date.now();
    const curWeek = getKstWeekKey(nowMs);
    const prevWeek = clanPrevWeekKey(nowMs);
    const weekKey = body.weekKey ? String(body.weekKey).trim() : prevWeek;
    if (!CLAN_WEEK_KEY_RE.test(weekKey)) throw clanError('invalid_week');
    if (weekKey >= curWeek) throw clanError('war_in_progress', 409);
    if (!clanPastWeekKeys(nowMs, CLAN_WAR_CFG.CLAIM_WEEKS).includes(weekKey)) throw clanError('war_claim_expired', 409);
    const { clanId, clan } = await clanLoadMemberClan(uid);
    if (weekKey === prevWeek) await clanBackfillPrevWar(clanId, clan, prevWeek, nowMs).catch(() => {});

    // 1) Real rank of my clan from the finished week's board snapshot
    const warSnap = await clanDb().ref(`clan_wars/${weekKey}`).once('value');
    const ranked = clanRankWar(warSnap.val() || {});
    const entry = ranked.find((e) => e.clanId === clanId);
    if (!entry) throw clanError('war_not_participated', 409);
    const rank = entry.rank;
    const reward = clanWarRewardForRank(rank);
    if (!reward) throw clanError('war_not_participated', 409);

    // 2) One-time claim lock (no double payout, ever)
    let already = false;
    const cRef = clanDb().ref(`clan_war_claims/${uid}/${weekKey}`);
    const cTx = await cRef.transaction((cur) => {
      already = false;
      if (cur) { already = true; return undefined; }
      return { at: nowMs, clanId, weekKey, rank, points: reward.points, gems: reward.gems, titleId: reward.titleId || '', emblem: reward.emblem || '' };
    });
    if (already) throw clanError('war_already_claimed', 409);
    if (!cTx.committed) throw clanError('clan_busy', 409);

    // 3) Clan point wallet + permanent special title ownership (atomic)
    let wallet = {};
    try {
      const wTx = await clanDb().ref(`clan_wallets/${uid}`).transaction((cur) => {
        const next = cur && typeof cur === 'object' ? { ...cur } : {};
        next.points = Math.min(1e9, clanInt(next.points, 1e9) + reward.points);
        if (reward.titleId) {
          const owned = next.owned && typeof next.owned === 'object' ? { ...next.owned } : {};
          if (!owned[reward.titleId]) owned[reward.titleId] = nowMs;
          next.owned = owned;
        }
        return next;
      });
      if (!wTx.committed) throw clanError('clan_busy', 409);
      wallet = wTx.snapshot.val() || {};
    } catch (err) {
      await cRef.remove().catch(() => {});
      throw err;
    }

    // 4) Gems on the cloud save (client mirrors the same amount locally)
    let gemsAfter = null;
    if (reward.gems > 0) {
      try {
        const gTx = await clanDb().ref(`user_saves/${uid}/gems`).transaction((cur) => {
          if (cur === null) return null;
          return Math.min(5000000, Math.max(0, Math.floor(Number(cur) || 0)) + reward.gems);
        });
        if (gTx.committed && gTx.snapshot.val() !== null) gemsAfter = clanInt(gTx.snapshot.val(), 5000000);
      } catch (e) { /* cloud save missing: client local save still receives the gems */ }
    }

    // 5) Clan: permanent special emblem (1st-3rd) + war history record
    let clanOut = clan;
    try {
      const out = await clanMutate(clanId, (c) => {
        if (reward.emblem && CLAN_WAR_EMBLEMS.includes(reward.emblem)) {
          c.warEmblems = c.warEmblems && typeof c.warEmblems === 'object' ? c.warEmblems : {};
          c.warEmblems[reward.emblem] = true;
        }
        const hist = c.warHistory && typeof c.warHistory === 'object' ? c.warHistory : {};
        if (!hist[weekKey]) hist[weekKey] = { weekKey, rank, activityScore: entry.activityScore, at: nowMs };
        Object.keys(hist).filter((k) => !CLAN_WEEK_KEY_RE.test(k)).forEach((k) => { delete hist[k]; });
        Object.keys(hist).sort().reverse().slice(CLAN_WAR_CFG.HISTORY_KEEP).forEach((k) => { delete hist[k]; });
        c.warHistory = hist;
        return c;
      });
      clanOut = out.clan;
    } catch (e) { /* personal rewards already granted */ }

    const war = await clanBuildWarFor(uid, clanId, clanOut, nowMs);
    return {
      weekKey,
      rank,
      reward: clanWarRewardView(reward),
      points: clanInt(wallet.points, 1e9),
      gems: reward.gems,
      gemsAfter,
      unlockedTitle: reward.titleId || '',
      unlockedEmblem: reward.emblem || '',
      war,
      shop: clanShopView(clanOut, uid, wallet),
      clan: clanPublicView(clanOut, uid)
    };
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
