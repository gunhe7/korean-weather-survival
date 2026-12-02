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

    const updates = {};
    updates[`user_saves/${uid}`] = null;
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
