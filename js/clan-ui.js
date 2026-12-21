/* =========================================================================
   CLAN UI (Phase 1 + 2 + 3 + 4) - window.ClanUI
   Phase 4: live clan war tab (week hero + countdown + my clan rank badge,
   last week result + one-time reward claim, TOP 50 board with gold/silver/
   bronze medals, member contribution, war history, reward guide) and war
   exclusive titles in the clan shop.
   Phase 3: live clan shop (6 categories + free level rewards, buy / equip /
   unequip) and clan donation tab (3 tiers, daily cap bar, TOP donors, log).
   Phase 2: live weekly missions tab (level / XP / points / 5 mission cards /
   one-time claim), live info + member contribution, 13s polling on tab enter.
   Unjoined: search / filter / refresh / create (2,000G) / clan cards.
   Joined: summary banner + 6 sub tabs (info, members, missions, war, shop,
   donate). Phase 1 implements info + members (approve / reject /
   promote / demote / transfer / kick); Phases 2-4 complete the other 4 tabs.
   No Unicode emojis: all glyphs are inline SVG.
   ========================================================================= */
window.ClanUI = (function () {
  'use strict';

  const D = window.CLAN_DATA;
  const S = window.ClanService;
  const POLL_MS = 10000;

  const SUB_TABS = [
    { id: 'info', name: '클랜 정보' },
    { id: 'chat', name: '클랜 채팅' },
    { id: 'members', name: '클랜원' },
    { id: 'missions', name: '주간 미션' },
    { id: 'war', name: '클랜 대항전' },
    { id: 'shop', name: '클랜 상점' },
    { id: 'donate', name: '클랜 기부' }
  ];

  const CHAT_QUICK_PHRASES = [
    '안녕하세요!',
    '같이 달려요!',
    '미션 화이팅!',
    '감사합니다!'
  ];

  const state = {
    inited: false,
    mode: '',
    subTab: 'info',
    query: '',
    filter: 'all',
    list: [],
    pending: [],
    myClan: null,
    loading: false,
    busy: false,
    lastUid: '',
    createJoin: 'open',
    createEmblem: D.BASE_EMBLEM_IDS[0],
    settingsDraft: null,
    memberTargetUid: '',
    confirmResolve: null,
    pollTimer: null,
    searchTimer: null,
    nameCheckTimer: null,
    refreshSeq: 0,
    weekly: null,
    claiming: '',
    renderSig: '',
    countdownTimer: null,
    shop: null,
    shopCat: 'all',
    shopBusy: '',
    donations: null,
    donating: '',
    war: null,
    warSig: '',
    warClaiming: false,
    chat: [],
    chatLoaded: false,
    chatSig: '',
    chatSending: false,
    chatLastSeenAt: 0
  };

  // ===================== HELPERS =====================
  function $(id) {
    return document.getElementById(id);
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function bridge() {
    return window.ClanGameBridge || null;
  }

  function toast(msg) {
    const b = bridge();
    if (b && b.showToast) b.showToast(msg);
  }

  function sfx(name) {
    const b = bridge();
    if (b && b.playSfx) b.playSfx(name);
  }

  function getGold() {
    const b = bridge();
    const sv = b && b.getSave ? b.getSave() : null;
    return Math.max(0, Math.floor(Number(sv && sv.gold) || 0));
  }

  function fmt(n) {
    return Math.max(0, Math.floor(Number(n) || 0)).toLocaleString('ko-KR');
  }

  function isActive() {
    const v = $('view-clan');
    return Boolean(v && v.classList.contains('active'));
  }

  function roleBadge(role) {
    const r = D.ROLES[role] || D.ROLES.member;
    return `<span class="clan-role-badge role-${esc(r.id)}">${esc(r.name)}</span>`;
  }

  const ICON = {
    search: '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><circle cx="8.6" cy="8.6" r="5.6" fill="none" stroke="#ffffff" stroke-width="2.6"/><path d="M13 13l4.4 4.4" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.35-5.65L20 8.7" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 4.2v4.6h-4.6" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M10 4v12M4 10h12" stroke="#ffffff" stroke-width="3.4" stroke-linecap="round"/></svg>',
    people: '<img src="assets/nav/nav_ico_clan.png?v=20261121hd329" alt="" class="clan-ui-img-ico" aria-hidden="true" draggable="false" />',
    lock: '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><rect x="4" y="9" width="12" height="9" rx="2.2" fill="#b0cef5" stroke="#000116" stroke-width="1.8"/><path d="M6.8 9V6.6a3.2 3.2 0 0 1 6.4 0V9" fill="none" stroke="#000116" stroke-width="1.8"/></svg>',
    check: '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><path d="M4.4 10.4l3.6 3.6 7.6-8" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    trophy: '<img src="assets/icons/ico_trophy.png?v=20261121hd156" alt="" class="clan-ui-img-ico" aria-hidden="true" draggable="false" />',
    star: '<img src="assets/design/item_star.png?v=20261121hd41" alt="" class="clan-ui-img-ico" aria-hidden="true" draggable="false" />',
    crown: '<img src="assets/ui/cd_ai_crown.png?v=20261121hd313" alt="" class="clan-ui-img-ico lg" aria-hidden="true" draggable="false" />',
    gear: '<img src="assets/ui/btn_settings_gear.png?v=20261121hd290" alt="" class="clan-ui-img-ico" aria-hidden="true" draggable="false" />',
    door: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M13 4H6v16h7" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="round"/><path d="M11 12h9M16.6 8.4L20.2 12l-3.6 3.6" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    gift: '<img src="assets/icons/ico_chest.png?v=20261121hd156" alt="" class="clan-ui-img-ico lg" aria-hidden="true" draggable="false" />',
    clock: '<svg viewBox="0 0 20 20" width="13" height="13" aria-hidden="true"><circle cx="10" cy="10" r="7.4" fill="#eaf4ff" stroke="#000116" stroke-width="1.8"/><path d="M10 5.6V10l3 2" fill="none" stroke="#0a245e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    cpoint: '<img src="assets/clan/ico_clan_point.png?v=20261121hd334" alt="" class="clan-pt-ico" aria-hidden="true" draggable="false" />'
  };

  // Weekly mission icons (high-res game PNG icons matching Mission tab .bsq-emblem-img)
  const MISSION_ICON_URL = Object.freeze({
    dist: 'assets/icons/ico_quest_dist.png?v=20261121hd156',
    coins: 'assets/design/item_coin.png?v=20261121hd41',
    jumps: 'assets/icons/ico_quest_jump.png?v=20261121hd156',
    weather: 'assets/weather/w_hero_storm.png?v=20261121hd290',
    comp: 'assets/ui/mode_ico_comp.png?v=20261121hd290'
  });
  const MISSION_ICON = {
    dist: `<img src="${MISSION_ICON_URL.dist}" alt="" class="clan-wm-art-img" aria-hidden="true" draggable="false" />`,
    coins: `<img src="${MISSION_ICON_URL.coins}" alt="" class="clan-wm-art-img" aria-hidden="true" draggable="false" />`,
    jumps: `<img src="${MISSION_ICON_URL.jumps}" alt="" class="clan-wm-art-img" aria-hidden="true" draggable="false" />`,
    weather: `<img src="${MISSION_ICON_URL.weather}" alt="" class="clan-wm-art-img" aria-hidden="true" draggable="false" />`,
    comp: `<img src="${MISSION_ICON_URL.comp}" alt="" class="clan-wm-art-img" aria-hidden="true" draggable="false" />`
  };

  // Home-matched profile visual helpers (keeps Clan profiles identical to Home profile widget)
  function getMyProfileVis() {
    const b = bridge();
    if (b && typeof b.getMyProfileVisual === 'function') {
      const v = b.getMyProfileVisual();
      if (v) return v;
    }
    const ident = S.getIdentity();
    return {
      avatarSrc: 'assets/chars/port_yellow.png?v=20261121hd192',
      avatarFilter: '',
      nickname: ident.nickname || '날씨러너',
      nameColor: '#ffffff',
      isAuroraName: false,
      nameFrame: 'none',
      nameFrameImg: ''
    };
  }

  function getMemberProfileVis(member, isMe) {
    if (isMe) return getMyProfileVis();
    const b = bridge();
    if (b && typeof b.getMemberProfileVisual === 'function') {
      const v = b.getMemberProfileVisual(member);
      if (v) return v;
    }
    return {
      avatarSrc: 'assets/chars/port_yellow.png?v=20261121hd192',
      avatarFilter: '',
      nickname: (member && member.nickname) || '날씨러너'
    };
  }

  function homeAvatarHtml(vis, borderId, opts) {
    const o = opts || {};
    const sizeCls = o.size ? ` is-${o.size}` : '';
    const src = (vis && vis.avatarSrc) || 'assets/chars/port_yellow.png?v=20261121hd192';
    const flt = (vis && vis.avatarFilter) ? ` style="filter:${esc(vis.avatarFilter)};"` : '';
    const hasB = Boolean(borderId && D.BORDER_STYLES[borderId]);
    const decoHtml = o.decoHtml || '';
    return `<span class="clan-home-avatar-orb${sizeCls}${hasB ? ' has-clan-border' : ''}"${hasB ? borderStyleAttr(borderId) : ''} aria-hidden="true">` +
      `<img class="clan-home-avatar-img" src="${esc(src)}" alt=""${flt} draggable="false" />` +
      `${hasB ? ringHtml(borderId) : ''}` +
      `${decoHtml}` +
      '</span>';
  }

  function memberNickAttr(vis, cos, isMe) {
    if (isMe && vis) {
      if (vis.isAuroraName) return { cls: ' nick-clan-aurora', style: '' };
      if (vis.nameColor === 'rainbow') return { cls: ' nick-rainbow-text', style: '' };
      if (vis.nameColor && vis.nameColor !== '#ffffff') {
        return { cls: ' has-clan-color', style: ` style="color:${esc(vis.nameColor)};"` };
      }
    }
    return nameColorAttr(cos && cos.nameColor);
  }

  // ===================== MODAL HELPERS =====================
  function openModal(id) {
    const ov = $(id);
    if (!ov) return;
    ov.classList.remove('hidden');
    ov.classList.remove('is-closing');
    void ov.offsetWidth;
    ov.classList.add('is-open');
  }

  function closeModal(id) {
    const ov = $(id);
    if (!ov || ov.classList.contains('hidden')) return;
    ov.classList.remove('is-open');
    ov.classList.add('hidden');
    if (id === 'clan-confirm-overlay' && state.confirmResolve) {
      const r = state.confirmResolve;
      state.confirmResolve = null;
      r(false);
    }
  }

  function confirmDialog(title, message, okLabel, okFamily) {
    return new Promise((resolve) => {
      if (state.confirmResolve) {
        const prev = state.confirmResolve;
        state.confirmResolve = null;
        prev(false);
      }
      state.confirmResolve = resolve;
      $('clan-confirm-title').textContent = title || '확인';
      $('clan-confirm-msg').textContent = message || '';
      const ok = $('clan-confirm-ok');
      ok.textContent = okLabel || '확인';
      ok.className = `clan-btn ${okFamily || 'cl-f-red'}`;
      openModal('clan-confirm-overlay');
    });
  }

  // ===================== DATA LOADING =====================
  async function refresh(opts = {}) {
    const seq = ++state.refreshSeq;
    state.loading = true;
    if (!opts.silent) renderLoadingIfEmpty();
    let res = null;
    try {
      res = await S.getMyClan(true);
    } catch {
      res = { ok: false, error: 'offline', message: S.errorMessage('offline') };
    }
    if (seq !== state.refreshSeq) return;
    if (!res || !res.ok) {
      state.loading = false;
      renderError((res && res.message) || S.errorMessage('offline'));
      return;
    }
    state.myClan = res.clan || null;
    state.pending = res.pending || [];
    state.weekly = state.myClan ? (res.weekly || S.getCachedWeekly() || state.weekly) : null;
    syncXpFromWeekly();
    if (state.myClan) {
      state.loading = false;
      renderClanMode();
    } else {
      await loadList(seq, false);
    }
    updateTopbar();
  }

  // ----- Phase 2: weekly missions / live XP sync -----
  function syncXpFromWeekly() {
    const c = state.myClan;
    const w = state.weekly;
    if (!c || !w || !Number.isFinite(Number(w.xp))) return;
    c.xp = Math.max(0, Math.floor(Number(w.xp) || 0));
    c.level = D.getLevelInfo(c.xp).level;
  }

  function anyModalOpen() {
    return Array.from(document.querySelectorAll('.clan-modal-overlay')).some((ov) => !ov.classList.contains('hidden'));
  }

  function liveSignature() {
    const c = state.myClan;
    const w = state.weekly;
    if (!c) return '';
    return JSON.stringify([
      c.xp, c.memberCount, c.myRole, c.requestCount, c.emblemId, c.emblemDeco, c.joinType, c.desc, c.totalDonatedGold,
      (c.members || []).map((m) => [m.uid, m.role, m.contribution, m.weeklyContribution, m.weeklyKey, m.donatedGold, m.cosmetics || null, D.isOnline(m.lastActiveAt, Date.now())]),
      w ? [w.weekKey, w.points, w.activityScore, w.myActivity, (w.missions || []).map((m) => [m.progress, m.myContrib, m.completed, m.claimed])] : null
    ]);
  }

  // Re-render only when live data actually changed (keeps scroll / no flicker)
  function rerenderIfChanged(force) {
    if (state.mode !== 'clan' || !state.myClan || !isActive()) return;
    if (state.busy || anyModalOpen()) return;
    if (state.subTab === 'chat') {
      const inp = $('clan-chat-input');
      if (inp && document.activeElement === inp) return;
    }
    const sig = liveSignature();
    if (!force && sig === state.renderSig) return;
    const scroll = $('clan-scroll-body');
    const top = scroll ? scroll.scrollTop : 0;
    renderClanMode();
    if (scroll) scroll.scrollTop = top;
  }

  async function loadMissions(force) {
    if (!state.myClan) return;
    let res = null;
    try {
      res = await S.getClanMissions(Boolean(force));
    } catch {
      res = null;
    }
    if (!res || !res.ok) return;
    if (res.clan) state.myClan = res.clan;
    state.weekly = res.weekly || state.weekly;
    syncXpFromWeekly();
    rerenderIfChanged(false);
  }

  function weekKeyNow() {
    return D.getKstWeekKey(Date.now());
  }

  function memberWeekly(m) {
    return m && m.weeklyKey === weekKeyNow() ? Math.max(0, Math.floor(Number(m.weeklyContribution) || 0)) : 0;
  }

  function resetLeftText(w) {
    const ms = w && w.resetAt ? Math.max(0, Number(w.resetAt) - Date.now()) : D.getKstNextResetMs(Date.now()) - Date.now();
    return D.formatRemain(ms);
  }

  function startCountdown() {
    if (state.countdownTimer) return;
    state.countdownTimer = setInterval(() => {
      if (!isActive()) return;
      const el = $('clan-wm-reset');
      if (el) el.textContent = resetLeftText(state.weekly);
      // New KST week started while the tab is open -> refetch the fresh board
      if (state.weekly && state.weekly.resetAt && Date.now() >= Number(state.weekly.resetAt)) {
        state.weekly = null;
        loadMissions(true);
      }
      // Phase 4: clan war countdown + live board refresh while the war tab is open
      const wr = $('clan-war-reset');
      if (wr && state.war) wr.textContent = resetLeftText(state.war);
      if (state.war && state.war.resetAt && Date.now() >= Number(state.war.resetAt)) {
        state.war = null;
        state.warSig = '';
        if (state.subTab === 'war' && state.mode === 'clan') renderPanel();
      } else if (state.subTab === 'war' && state.mode === 'clan' && document.visibilityState !== 'hidden') {
        const b = bridge();
        if (!(b && b.isRunActive && b.isRunActive())) loadWar(true);
      }
    }, 30000);
  }

  function stopCountdown() {
    if (state.countdownTimer) clearInterval(state.countdownTimer);
    state.countdownTimer = null;
  }

  function fmtMetric(n, unit) {
    return `${fmt(n)}${unit || ''}`;
  }

  function renderMissionsPanel(c) {
    const w = state.weekly;
    if (!w) {
      return '<div class="clan-loading"><span class="clan-spinner" aria-hidden="true"></span><span>주간 미션을 불러오는 중...</span></div>';
    }
    const lv = D.getLevelInfo(w.xp != null ? w.xp : c.xp);
    const missions = w.missions || [];
    const doneCnt = missions.filter((m) => m.completed).length;
    const claimableMissions = missions.filter((m) => m.claimable);
    const ordered = missions.map((m, idx) => ({
      m,
      idx,
      rank: m.claimed ? 2 : (m.completed ? 0 : 1)
    })).sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx));

    const cards = ordered.map(({ m }) => {
      const pct = Math.max(0, Math.min(100, Number(m.pct) || 0));
      const isClaimed = Boolean(m.claimed);
      const isDone = Boolean(m.completed);
      const isReady = isDone && !isClaimed;
      const busy = state.claiming === m.id || state.claiming === '__all__';
      const icoUrl = MISSION_ICON_URL[m.icon] || MISSION_ICON_URL.dist;
      const ribbonTone = isClaimed ? 'normal' : (isDone ? 'hard' : 'normal');
      const statusHtml = isClaimed
        ? `<span class="bsq-state-chip done">${ICON.check}<span>완료</span></span>`
        : (isReady
          ? `<span class="bsq-state-chip claim">${busy ? '수령 중' : '받기!'}</span>`
          : '');
      const cardAttr = isReady && !busy
        ? ` role="button" tabindex="0" data-act="claim-mission" data-mission="${esc(m.id)}"`
        : '';
      return `
        <div class="bs-quest-card bsq-card has-ribbon clan-wm-qcard${isClaimed ? ' claimed' : (isReady ? ' ready' : '')}" data-mission-card="${esc(m.id)}"${cardAttr}>
          <div class="bsq-ribbon tier-${ribbonTone}">
            <span class="bsq-ribbon-txt">내 기여 ${esc(fmtMetric(m.myContrib, m.unit))}</span>
          </div>
          <div class="bsq-surface">
            <div class="bsq-top">
              <div class="bsq-emblem" aria-hidden="true">
                <img src="${icoUrl}" alt="" class="bsq-emblem-img" draggable="false" />
              </div>
              <div class="bsq-copy">
                <div class="bsq-title">${esc(m.name)}</div>
                <div class="bsq-sub">${esc(m.desc)}</div>
              </div>
              <div class="bsq-top-actions">${statusHtml}</div>
            </div>
            <div class="bsq-foot">
              <div class="bsq-bar-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct.toFixed(0)}">
                <div class="bsq-bar-fill${isDone ? ' is-full' : ''}" style="width:${pct.toFixed(1)}%"></div>
                <span class="bsq-bar-txt">${esc(fmtMetric(Math.min(m.progress, m.target), m.unit))} / ${esc(fmtMetric(m.target, m.unit))}</span>
              </div>
              <div class="bsq-reward-clan">
                <span class="bsq-reward-xp"><span class="bsq-xp-tag">XP</span><span class="bsq-xp-val">${fmt(m.clanXp)}</span></span>
                <span class="bsq-reward-cpoint">${ICON.cpoint}<span class="bsq-rw-val">${fmt(m.points)}</span></span>
              </div>
            </div>
          </div>
        </div>`;
    }).join('');

    const claimAllBtn = claimableMissions.length >= 2
      ? `<button class="bsq-gold-cta clan-wm-claim-all" type="button" data-act="claim-all-missions"${state.claiming ? ' disabled' : ''}><span class="bsq-cta-txt">${state.claiming === '__all__' ? '수령 중...' : `모두 받기 (${claimableMissions.length})`}</span></button>`
      : '';

    return `
      <div class="clan-wm bsq-view clan-wm-bsq">
        <div class="bsq-toolbar clan-wm-toolbar">
          <div class="bsq-tabs clan-wm-tabs">
            <img src="assets/nav/nav_ico_mission.png?v=20261121hd314" alt="" class="clan-wm-nav-ico" aria-hidden="true" draggable="false" />
            <span class="clan-wm-tab-pill"><span>클랜 주간 미션</span></span>
            <span class="clan-wm-week-chip">${esc(w.weekLabel || '')}</span>
            <span class="clan-wm-done-pill${doneCnt >= missions.length && missions.length ? ' is-all' : ''}">달성 ${doneCnt}/${missions.length}</span>
          </div>
          <div class="clan-wm-toolbar-right">
            ${claimAllBtn}
            <span class="clan-wm-lv-pill">Lv.${lv.level}${lv.isMax ? ' MAX' : ` · ${Math.round(lv.pct)}%`}</span>
          </div>
        </div>
        <div class="bsq-status-strip clan-wm-strip">
          <span class="bsq-cd-pill">초기화까지 <b id="clan-wm-reset">${esc(resetLeftText(w))}</b></span>
          <span class="bsq-banner-copy">클랜 활동 <b>${fmt(w.activityScore)}</b> · 내 활동 <b>${fmt(w.myActivity)}</b> · 내 플레이 <b>${fmt(w.myRuns)}회</b> · 달성된 카드를 눌러 보상을 받으세요</span>
        </div>
        <div class="bsq-board clan-wm-board">${cards}</div>
        <p class="clan-section-note clan-wm-note">일반/오늘의 날씨/경쟁전 플레이 기록이 클랜 전체 진행도에 실시간 합산돼요. 미션 달성 시 클랜 XP가 1회 적립되고, 클랜원마다 클랜 포인트 보상을 1회 받을 수 있어요. (매주 월요일 00:00 KST 초기화)</p>
      </div>`;
  }

  async function doClaimAllMissions() {
    if (state.busy || state.claiming) return;
    const list = (state.weekly && state.weekly.missions ? state.weekly.missions : []).filter((m) => m.claimable);
    if (!list.length) return;
    state.claiming = '__all__';
    renderPanel();
    let count = 0;
    let totalPts = 0;
    for (const m of list) {
      let res = null;
      try { res = await S.claimMissionReward(m.id); } catch { res = null; }
      if (res && res.ok) {
        if (res.weekly) state.weekly = res.weekly;
        count += 1;
        totalPts += Math.max(0, Math.floor(Number(res.pointsGained) || 0));
      }
    }
    state.claiming = '';
    syncXpFromWeekly();
    if (count > 0) {
      sfx('reward');
      toast(`클랜 주간 미션 ${count}개 일괄 수령! 클랜 포인트 +${fmt(totalPts)}`);
    } else {
      sfx('fail');
      toast('수령할 수 있는 보상이 없어요.');
      loadMissions(true);
    }
    rerenderIfChanged(true);
    refreshGameMenus();
  }

  async function doClaimMission(missionId) {
    if (state.busy || state.claiming) return;
    const m = state.weekly && (state.weekly.missions || []).find((x) => x.id === missionId);
    if (!m || !m.claimable) return;
    state.claiming = missionId;
    renderPanel();
    let res = null;
    try {
      res = await S.claimMissionReward(missionId);
    } catch {
      res = null;
    }
    state.claiming = '';
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      loadMissions(true);
      renderPanel();
      return;
    }
    if (res.weekly) state.weekly = res.weekly;
    syncXpFromWeekly();
    sfx('reward');
    toast(`'${m.name}' 보상 수령! 클랜 포인트 +${fmt(res.pointsGained)}`);
    rerenderIfChanged(true);
    refreshGameMenus();
  }

  async function loadList(seqIn, forceFetch) {
    const seq = seqIn || ++state.refreshSeq;
    let res = null;
    try {
      res = await S.listClans({ query: state.query, joinType: state.filter, force: forceFetch !== false });
    } catch {
      res = { ok: false, error: 'offline', message: S.errorMessage('offline') };
    }
    if (seq !== state.refreshSeq) return;
    state.loading = false;
    if (!res || !res.ok) {
      ensureBrowseShell();
      const listEl = $('clan-list');
      if (listEl) listEl.innerHTML = `<div class="clan-empty">${esc((res && res.message) || S.errorMessage('offline'))}</div>`;
      return;
    }
    if (res.myClanId) {
      // Joined meanwhile (e.g. approved in another tab)
      refresh({ silent: true });
      return;
    }
    state.list = res.clans || [];
    state.pending = res.pending || [];
    renderBrowseMode();
  }

  // ===================== TOP BAR =====================
  function updateTopbar() {
    const pt = $('clan-point-amt');
    if (pt) pt.textContent = fmt(myPoints());
    const pill = $('clan-backend-pill');
    if (pill) {
      const be = S.getBackend();
      const online = be === 'rtdb' || be === 'server';
      pill.textContent = online ? '실시간 동기화' : '로그인 필요';
      pill.classList.toggle('is-server', online);
    }
  }

  // ===================== GENERIC STATES =====================
  function renderLoadingIfEmpty() {
    const root = $('clan-root');
    if (!root || root.childElementCount) return;
    root.innerHTML = '<div class="clan-loading"><span class="clan-spinner" aria-hidden="true"></span><span>클랜 정보를 불러오는 중...</span></div>';
  }

  function renderError(msg) {
    const root = $('clan-root');
    if (!root) return;
    state.mode = 'error';
    root.innerHTML = `<div class="clan-error-card"><p>${esc(msg)}</p><button class="clan-btn cl-f-sky" type="button" data-act="retry">${ICON.refresh}<span>다시 시도</span></button></div>`;
  }

  // ===================== BROWSE MODE (UNJOINED) =====================
  function ensureBrowseShell() {
    const root = $('clan-root');
    if (!root) return;
    if (state.mode === 'browse' && $('clan-list')) return;
    state.mode = 'browse';
    const ident = S.getIdentity();
    const guestNote = ident.provider === 'guest'
      ? `<div class="clan-guest-note"><span>클랜 생성과 가입은 Google/Apple 계정 로그인 후 이용할 수 있어요. 로그인하면 모든 유저·기기와 실시간 공유돼요.</span><button class="clan-btn clan-btn-sm cl-f-sky" type="button" data-act="login">로그인</button></div>`
      : '';
    root.innerHTML = `
      <div class="clan-browse">
        <div class="clan-hero-card">
          <div class="clan-hero-copy">
            <strong>함께 달릴 클랜을 찾아보세요</strong>
            <span>클랜에 가입하면 주간 미션, 클랜 대항전, 클랜 상점과 기부 보상을 함께 누릴 수 있어요. (최대 ${D.MAX_MEMBERS}명)</span>
          </div>
          <button id="clan-open-create" class="clan-btn cl-f-gold clan-create-cta" type="button" data-act="open-create">${ICON.plus}<span>클랜 생성 (${fmt(D.CREATE_COST_GOLD)}G)</span></button>
        </div>
        ${guestNote}
        <div class="clan-browse-bar">
          <label class="clan-search" for="clan-search-input">
            ${ICON.search}
            <input id="clan-search-input" class="clan-search-input" type="search" maxlength="24" autocomplete="off" spellcheck="false" placeholder="클랜 이름 검색" value="${esc(state.query)}" />
          </label>
          <div class="clan-filter-seg" role="tablist" aria-label="가입 방식 필터">
            ${[['all', '전체'], ['open', '공개 가입'], ['approval', '가입 승인']].map(([id, label]) =>
              `<button class="clan-btn clan-btn-sm ${state.filter === id ? 'cl-f-sky is-active' : 'cl-f-navy'}" type="button" role="tab" aria-selected="${state.filter === id}" data-act="filter" data-filter="${id}">${label}</button>`
            ).join('')}
          </div>
          <button class="clan-btn clan-btn-sm cl-f-teal clan-refresh-btn" type="button" data-act="refresh" aria-label="새로고침">${ICON.refresh}<span>새로고침</span></button>
        </div>
        <div id="clan-pending-strip" class="clan-pending-strip hidden"></div>
        <div id="clan-list" class="clan-list"></div>
      </div>`;
    const input = $('clan-search-input');
    if (input) {
      input.addEventListener('input', () => {
        state.query = input.value.replace(/[<>]/g, '').slice(0, 24);
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(() => loadList(), 280);
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          clearTimeout(state.searchTimer);
          loadList();
        }
      });
    }
  }

  function renderBrowseMode() {
    ensureBrowseShell();
    // Sync filter buttons
    document.querySelectorAll('#clan-root [data-act="filter"]').forEach((btn) => {
      const on = btn.dataset.filter === state.filter;
      btn.classList.toggle('is-active', on);
      btn.classList.toggle('cl-f-sky', on);
      btn.classList.toggle('cl-f-navy', !on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    const strip = $('clan-pending-strip');
    if (strip) {
      strip.classList.toggle('hidden', !state.pending.length);
      strip.textContent = state.pending.length
        ? `가입 신청 대기 중 ${state.pending.length}/${D.MAX_PENDING_REQUESTS} · 승인되면 자동으로 클랜에 입장해요.`
        : '';
    }

    const listEl = $('clan-list');
    if (!listEl) return;
    if (!state.list.length) {
      listEl.innerHTML = `<div class="clan-empty">${state.query ? '검색 결과가 없어요. 다른 이름으로 찾아보세요.' : '아직 생성된 클랜이 없습니다. 첫 번째 클랜을 직접 만들어 보세요!'}</div>`;
      return;
    }
    listEl.innerHTML = state.list.map((c) => renderClanCard(c)).join('');
  }

  function renderClanCard(c) {
    const full = (c.memberCount || 0) >= D.MAX_MEMBERS;
    const isPending = state.pending.includes(c.id);
    let action = '';
    if (isPending) {
      action = `<button class="clan-btn clan-btn-sm cl-f-navy" type="button" data-act="cancel-request" data-clan="${esc(c.id)}">신청 취소</button>`;
    } else if (full) {
      action = '<button class="clan-btn clan-btn-sm cl-f-navy" type="button" disabled>인원 마감</button>';
    } else if (c.joinType === 'approval') {
      action = `<button class="clan-btn clan-btn-sm cl-f-sky" type="button" data-act="join" data-clan="${esc(c.id)}">가입 신청</button>`;
    } else {
      action = `<button class="clan-btn clan-btn-sm cl-f-green" type="button" data-act="join" data-clan="${esc(c.id)}">즉시 가입</button>`;
    }
    return `
      <div class="clan-card${isPending ? ' is-pending' : ''}">
        <div class="clan-card-emblem">${D.renderEmblemSvg(c.emblemId, c.emblemDeco, 54)}</div>
        <div class="clan-card-main">
          <div class="clan-card-top">
            <span class="clan-card-name">${esc(c.name)}</span>
            <span class="clan-lv-badge">Lv.${esc(c.level)}</span>
          </div>
          <div class="clan-card-meta">
            <span class="clan-chip">${ICON.people}<span>${fmt(c.memberCount)}/${D.MAX_MEMBERS}</span></span>
            <span class="clan-chip join-${c.joinType === 'approval' ? 'approval' : 'open'}">${esc(D.JOIN_TYPE_LABELS[c.joinType] || D.JOIN_TYPE_LABELS.open)}</span>
            ${isPending ? '<span class="clan-chip is-wait">승인 대기</span>' : ''}
          </div>
          <p class="clan-card-desc">${esc(c.desc || '소개글이 없어요.')}</p>
        </div>
        <div class="clan-card-act">${action}</div>
      </div>`;
  }

  // ===================== CLAN MODE (JOINED) =====================
  function renderClanMode() {
    const root = $('clan-root');
    const c = state.myClan;
    if (!root || !c) return;
    if (!SUB_TABS.some((t) => t.id === state.subTab)) state.subTab = 'info';
    const nowMs = Date.now();
    const onlineCnt = (c.members || []).filter((m) => D.isOnline(m.lastActiveAt, nowMs)).length;
    const lv = D.getLevelInfo(c.xp);
    const reqCnt = D.canApproveJoin(c.myRole) ? (c.requests || []).length : 0;
    state.mode = 'clan';
    const mine = myCosmetics();
    const myBg = D.CLAN_BG_STYLES[equippedNow().bg || ''];
    const bannerBg = myBg ? ` has-clan-bg" style="--clan-bg-a:${myBg.a};--clan-bg-b:${myBg.b};` : '';
    const myVis = getMyProfileVis();
    const myNc = memberNickAttr(myVis, mine, true);
    const myBannerProfile = `
      <button class="clan-banner-myprof" type="button" data-act="open-profile" title="프로필 꾸미기 열기">
        ${homeAvatarHtml(myVis, mine.border, { size: 'sm' })}
        <span class="clan-banner-myprof-txt">
          <span class="clan-banner-myprof-row">
            <strong class="clan-banner-myprof-name${myNc.cls}"${myNc.style}>${esc(myVis.nickname || '날씨러너')}</strong>
          </span>
          <span class="clan-banner-myprof-sub">${esc(D.getRoleName(c.myRole))}</span>
        </span>
      </button>`;
    root.innerHTML = `
      <div class="clan-joined">
        <div class="clan-banner${bannerBg}">
          <div class="clan-banner-emblem">${D.renderEmblemSvg(c.emblemId, c.emblemDeco, 66)}</div>
          <div class="clan-banner-main">
            <div class="clan-banner-top">
              <span class="clan-banner-name">${esc(c.name)}</span>
              <span class="clan-lv-badge is-lg">Lv.${lv.level}</span>
              ${roleBadge(c.myRole)}
            </div>
            <div class="clan-banner-meta">
              <span class="clan-chip">${ICON.people}<span>${fmt(c.memberCount)}/${D.MAX_MEMBERS}</span></span>
              <span class="clan-chip is-online"><span class="clan-dot on" aria-hidden="true"></span><span>접속 ${onlineCnt}명</span></span>
              <span class="clan-chip join-${c.joinType === 'approval' ? 'approval' : 'open'}">${esc(D.JOIN_TYPE_LABELS[c.joinType] || '')}</span>
            </div>
            <div class="clan-xp-bar sm" aria-label="클랜 경험치">
              <span class="clan-xp-fill" style="width:${lv.pct.toFixed(1)}%"></span>
              <span class="clan-xp-txt">${lv.isMax ? 'MAX LEVEL' : `${fmt(lv.curXp)} / ${fmt(lv.needXp)} XP`}</span>
            </div>
          </div>
          ${myBannerProfile}
        </div>
        <div class="clan-subtabs dyn-seg-bar" data-seg-key="clan-subtabs">
          <div class="dyn-seg-track" role="tablist" aria-label="클랜 메뉴">
            <span class="dyn-seg-thumb" aria-hidden="true"></span>
            ${SUB_TABS.map((t) => {
              const unread = t.id === 'chat' && hasUnreadChat();
              return `<button class="clan-subtab dyn-seg-btn${state.subTab === t.id ? ' is-active' : ''}" type="button" role="tab" aria-selected="${state.subTab === t.id}" data-act="subtab" data-sub="${t.id}"><span>${esc(t.name)}</span>${t.id === 'members' && reqCnt ? `<span class="clan-tab-dot">${reqCnt > 9 ? '9+' : reqCnt}</span>` : ''}${unread ? '<span class="clan-tab-dot is-chat" aria-label="새 메시지">N</span>' : ''}</button>`;
            }).join('')}
          </div>
        </div>
        <div id="clan-panel" class="clan-panel" role="tabpanel"></div>
      </div>`;
    if (window.LiquidSegSwitch) {
      const subTrack = root.querySelector('.clan-subtabs .dyn-seg-track');
      if (subTrack) {
        window.LiquidSegSwitch.attach(subTrack, {
          key: 'clan-subtabs',
          btnSelector: '.clan-subtab',
          activeClass: 'is-active',
          onSelect: (b) => { if (b) switchClanSubTab(b.dataset.sub); }
        });
      }
    }
    renderPanel();
    state.renderSig = liveSignature();
  }

  function switchClanSubTab(nextSub) {
    if (!nextSub || state.subTab === nextSub) return;
    sfx('click');
    state.subTab = nextSub;
    document.querySelectorAll('#clan-root .clan-subtab').forEach((b) => {
      const on = b.dataset.sub === state.subTab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (window.LiquidSegSwitch) window.LiquidSegSwitch.sync('clan-subtabs', false);
    if (state.subTab === 'chat') {
      markChatSeen();
      S.startChatPolling(4000);
    } else {
      S.stopChatPolling();
    }
    renderPanel();
    if (state.subTab === 'chat') loadChat(true, true);
    else if (state.subTab === 'shop') loadShop(true);
    else if (state.subTab === 'donate') loadDonations(true);
    else if (state.subTab === 'war') loadWar(true);
  }

  function renderPanel() {
    updateTopbar();
    const panel = $('clan-panel');
    const c = state.myClan;
    if (!panel || !c) return;
    if (state.subTab === 'info') panel.innerHTML = renderInfoPanel(c);
    else if (state.subTab === 'chat') {
      panel.innerHTML = renderChatPanel(c);
      bindChatInput();
      scrollChatToBottom(true);
      if (!state.chatLoaded) loadChat(true, true);
    } else if (state.subTab === 'members') panel.innerHTML = renderMembersPanel(c);
    else if (state.subTab === 'missions') {
      panel.innerHTML = renderMissionsPanel(c);
      if (!state.weekly) loadMissions(false);
    } else if (state.subTab === 'shop') {
      panel.innerHTML = renderShopPanel(c);
      if (window.LiquidSegSwitch) {
        const shopTrack = panel.querySelector('.clan-shop-chips .dyn-seg-track');
        if (shopTrack) {
          window.LiquidSegSwitch.attach(shopTrack, {
            key: 'clan-shop-cats',
            btnSelector: '[data-act="shop-cat"]',
            activeClass: 'is-active',
            onSelect: (b) => { if (b) switchClanShopCat(b.dataset.cat); }
          });
        }
      }
      if (!state.shop) loadShop(false);
    } else if (state.subTab === 'donate') {
      panel.innerHTML = renderDonatePanel(c);
      if (!state.donations) loadDonations(false);
    } else if (state.subTab === 'war') {
      panel.innerHTML = renderWarPanel(c);
      if (!state.war) loadWar(false);
    }
    if (state.subTab === 'info') {
      const cur = panel.querySelector('.clan-reward-node.is-current');
      const track = panel.querySelector('.clan-reward-track');
      if (cur && track) track.scrollLeft = Math.max(0, cur.offsetLeft - 40);
    }
  }

  function renderInfoPanel(c) {
    const lv = D.getLevelInfo(c.xp);
    const canManage = D.canManageSettings(c.myRole);
    const soloMember = (c.memberCount || (c.members || []).length) <= 1;
    const created = c.createdAt ? new Date(c.createdAt) : null;
    const createdTxt = created ? `${created.getFullYear()}.${String(created.getMonth() + 1).padStart(2, '0')}.${String(created.getDate()).padStart(2, '0')}` : '-';
    const track = [];
    for (let i = 1; i <= D.MAX_LEVEL; i++) {
      const rw = D.LEVEL_REWARDS[i];
      const unlocked = lv.level >= i;
      const cls = `${unlocked ? 'is-unlocked' : 'is-locked'}${lv.level === i ? ' is-current' : ''}`;
      let art = '';
      if (rw && rw.type === 'emblem') art = D.renderEmblemSvg(rw.id, 'none', 34);
      else if (rw && rw.type === 'border') art = `<span class="clan-rw-border-mini"${borderStyleAttr(rw.id)} aria-hidden="true">${ringHtml(rw.id)}</span>`;
      else if (rw && rw.type === 'bg') {
        const bgSt = D.CLAN_BG_STYLES[rw.id] || {};
        art = `<span class="clan-rw-bg-mini" style="--clan-bg-a:${bgSt.a || '#57ddfd'};--clan-bg-b:${bgSt.b || '#003eeb'};" aria-hidden="true"></span>`;
      } else if (rw) art = `<span class="clan-rw-ico type-${esc(rw.type)}" aria-hidden="true">${rw.type === 'title' ? ICON.star : (rw.type === 'perk' ? ICON.crown : ICON.gift)}</span>`;
      else art = `<span class="clan-rw-ico type-start" aria-hidden="true">${ICON.people}</span>`;
      track.push(`
        <div class="clan-reward-node ${cls}">
          <span class="clan-rw-lv">Lv.${i}</span>
          <span class="clan-rw-art">${art}${unlocked ? '' : `<span class="clan-rw-lock">${ICON.lock}</span>`}</span>
          <span class="clan-rw-name">${esc(rw ? rw.name : '클랜 창설')}</span>
        </div>`);
    }
    return `
      <div class="clan-info-grid">
        <div class="clan-info-card">
          <div class="clan-info-head">
            <div class="clan-info-emblem">${D.renderEmblemSvg(c.emblemId, c.emblemDeco, 88)}</div>
            <div class="clan-info-title">
              <span class="clan-info-name">${esc(c.name)}</span>
              <span class="clan-info-sub">클랜장 ${esc(c.leaderName || '-')} · 창설 ${esc(createdTxt)}</span>
            </div>
          </div>
          <div class="clan-info-level">
            <div class="clan-info-level-row"><strong>Lv.${lv.level}</strong><span>${lv.isMax ? '최고 레벨 달성' : `다음 레벨까지 ${fmt(lv.needXp - lv.curXp)} XP`}</span></div>
            <div class="clan-xp-bar"><span class="clan-xp-fill" style="width:${lv.pct.toFixed(1)}%"></span><span class="clan-xp-txt">${lv.isMax ? 'MAX' : `${fmt(lv.curXp)} / ${fmt(lv.needXp)}`}</span></div>
          </div>
          <dl class="clan-info-stats">
            <div><dt>인원</dt><dd>${fmt(c.memberCount)} / ${D.MAX_MEMBERS}</dd></div>
            <div><dt>가입 방식</dt><dd>${esc(D.JOIN_TYPE_LABELS[c.joinType] || '')}</dd></div>
            <div><dt>누적 경험치</dt><dd>${fmt(lv.totalXp)} XP</dd></div>
            <div><dt>내 직책</dt><dd>${esc(D.getRoleName(c.myRole))}</dd></div>
          </dl>
          <p class="clan-info-desc">${esc(c.desc || '소개글이 없어요.')}</p>
          <div class="clan-info-actions">
            ${canManage ? `<button class="clan-btn cl-f-sky" type="button" data-act="open-settings">${ICON.gear}<span>클랜 설정</span></button>` : ''}
            <button class="clan-btn cl-f-red" type="button" data-act="leave">${ICON.door}<span>${soloMember ? '클랜 해산' : '클랜 탈퇴'}</span></button>
          </div>
        </div>
        <div class="clan-info-card clan-reward-card">
          <div class="clan-section-hdr"><strong>레벨 해금 보상</strong><span>Lv.1 ~ Lv.${D.MAX_LEVEL}</span></div>
          <div class="clan-reward-track">${track.join('')}</div>
          <p class="clan-section-note">클랜 경험치는 클랜원의 플레이 기록, 주간 미션 달성, 클랜 기부로 실시간 적립돼요. 해금된 테두리·배경은 클랜 상점에서 무료로 장착할 수 있어요. 주간 클랜 대항전 1~3위 클랜은 특별 엠블럼을 영구 해금해요.</p>
        </div>
      </div>`;
  }

  function sortedMembers(c) {
    return (c.members || []).slice().sort((a, b) =>
      (D.roleRank(b.role) - D.roleRank(a.role)) ||
      ((b.contribution || 0) - (a.contribution || 0)) ||
      ((a.joinedAt || 0) - (b.joinedAt || 0))
    );
  }

  function memberActions(myRole, target, myUid) {
    if (!target || target.uid === myUid) return [];
    const acts = [];
    if (D.canPromote(myRole, target.role)) acts.push('promote');
    if (D.canDemote(myRole, target.role)) acts.push('demote');
    if (D.canTransferLeader(myRole)) acts.push('transfer');
    if (D.canKick(myRole, target.role)) acts.push('kick');
    return acts;
  }

  function renderMembersPanel(c) {
    const ident = S.getIdentity();
    const nowMs = Date.now();
    const canApprove = D.canApproveJoin(c.myRole);
    let reqHtml = '';
    if (canApprove) {
      const reqs = c.requests || [];
      reqHtml = `
        <div class="clan-req-card">
          <div class="clan-section-hdr"><strong>가입 승인 대기</strong><span>${reqs.length}명</span></div>
          ${reqs.length ? reqs.map((r) => {
            const rVis = getMemberProfileVis(r, r.uid === ident.uid);
            return `
            <div class="clan-req-row">
              <div class="clan-req-who">
                ${homeAvatarHtml(rVis, '', { size: 'sm' })}
                <span class="clan-req-name">${esc(r.nickname || '날씨러너')}</span>
                <span class="clan-req-meta">${ICON.trophy}<span>${fmt(r.trophies)}</span><span class="clan-sep"></span><span>${esc(D.formatAgo(r.requestedAt, nowMs) === '접속 중' ? '방금 신청' : `${D.formatAgo(r.requestedAt, nowMs)} 신청`)}</span></span>
              </div>
              <div class="clan-req-acts">
                <button class="clan-btn clan-btn-sm cl-f-green" type="button" data-act="approve" data-uid="${esc(r.uid)}">승인</button>
                <button class="clan-btn clan-btn-sm cl-f-red" type="button" data-act="reject" data-uid="${esc(r.uid)}">거절</button>
              </div>
            </div>`;
          }).join('') : '<div class="clan-empty sm">대기 중인 가입 신청이 없어요.</div>'}
        </div>`;
    }
    const rows = sortedMembers(c).map((m) => {
      const online = D.isOnline(m.lastActiveAt, nowMs);
      const isMe = m.uid === ident.uid;
      const acts = memberActions(c.myRole, m, ident.uid);
      // My own row uses the live Home profile + local equip state; others use member snapshot
      const cos = isMe ? myCosmetics() : (m.cosmetics || {});
      const vis = getMemberProfileVis(m, isMe);
      const nc = memberNickAttr(vis, cos, isMe);
      const decoMini = cos.deco ? `<span class="clan-member-deco" aria-hidden="true">${D.renderEmblemSvg(c.emblemId, cos.deco, 18)}</span>` : '';
      return `
        <div class="clan-member-row${isMe ? ' is-me' : ''}">
          <span class="clan-dot ${online ? 'on' : 'off'}" title="${online ? '접속 중' : '오프라인'}" aria-hidden="true"></span>
          ${homeAvatarHtml(vis, cos.border, { size: 'md', decoHtml: decoMini })}
          <div class="clan-member-main">
            <div class="clan-member-top">
              ${roleBadge(m.role)}
              <span class="clan-member-name${nc.cls}"${nc.style}>${esc((isMe && vis.nickname) || m.nickname || '날씨러너')}</span>
              ${isMe ? '<span class="clan-chip is-me sm">나</span>' : ''}
            </div>
            <div class="clan-member-meta">
              <span class="clan-presence ${online ? 'on' : ''}">${esc(D.formatAgo(m.lastActiveAt, nowMs))}</span>
              <span class="clan-sep"></span>
              <span class="clan-stat">${ICON.trophy}<span>${fmt(m.trophies)}</span></span>
            </div>
          </div>
          <div class="clan-member-contrib"><span>기여도</span><strong>${fmt(m.contribution)}</strong><em>이번 주 +${fmt(memberWeekly(m))}</em></div>
          ${acts.length ? `<button class="clan-btn clan-btn-sm cl-f-purple clan-manage-btn" type="button" data-act="manage" data-uid="${esc(m.uid)}">관리</button>` : '<span class="clan-manage-spacer" aria-hidden="true"></span>'}
        </div>`;
    }).join('');
    return `
      ${reqHtml}
      <div class="clan-member-card">
        <div class="clan-section-hdr"><strong>클랜원</strong><span>${fmt(c.memberCount)}/${D.MAX_MEMBERS} · 직책 · 기여도 순</span></div>
        <div class="clan-member-list">${rows}</div>
      </div>`;
  }

  // ===================== CLAN CHAT =====================
  function hasUnreadChat() {
    if (state.subTab === 'chat' || !state.chat || !state.chat.length) return false;
    const myUid = S.getIdentity().uid;
    const latestOther = state.chat.slice().reverse().find((m) => m && m.uid !== myUid);
    return Boolean(latestOther && (Number(latestOther.at) || 0) > (state.chatLastSeenAt || 0));
  }

  function markChatSeen() {
    const last = state.chat && state.chat.length ? state.chat[state.chat.length - 1] : null;
    state.chatLastSeenAt = Math.max(state.chatLastSeenAt || 0, Number(last && last.at) || Date.now());
    const dot = document.querySelector('#clan-root .clan-subtab[data-sub="chat"] .clan-tab-dot');
    if (dot) dot.remove();
  }

  function fmtChatTime(ts) {
    const t = Number(ts) || 0;
    if (!t) return '';
    const diff = Date.now() - t;
    if (diff < 60000) return '방금 전';
    const d = new Date(t);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (diff < 86400000 && d.getDate() === new Date().getDate()) return `${hh}:${mm}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
  }

  function renderChatRowsHtml() {
    const list = state.chat || [];
    if (!state.chatLoaded && !list.length) {
      return '<div class="clan-empty sm">채팅을 불러오는 중...</div>';
    }
    if (!list.length) {
      return '<div class="clan-empty sm">아직 클랜 채팅이 없어요. 클랜원들에게 첫 인사를 남겨보세요!</div>';
    }
    const ident = S.getIdentity();
    const mineCos = myCosmetics();
    return list.map((m) => {
      const isMe = m.uid === ident.uid;
      const cos = isMe ? mineCos : (m.cosmetics || {});
      const vis = getMemberProfileVis(m, isMe);
      const nc = memberNickAttr(vis, cos, isMe);
      const nick = (isMe && vis && vis.nickname) || m.nickname || '날씨러너';
      return `
        <div class="clan-chat-row${isMe ? ' is-me' : ''}">
          ${!isMe ? homeAvatarHtml(vis, cos.border, { size: 'sm' }) : ''}
          <div class="clan-chat-col">
            <div class="clan-chat-meta">
              ${!isMe ? roleBadge(m.role) : ''}
              <span class="clan-chat-nick${nc.cls}"${nc.style}>${esc(nick)}</span>
              ${isMe ? roleBadge(m.role) : ''}
              <span class="clan-chat-time">${esc(fmtChatTime(m.at))}</span>
            </div>
            <div class="clan-chat-bubble">${esc(m.text)}</div>
          </div>
          ${isMe ? homeAvatarHtml(vis, cos.border, { size: 'sm' }) : ''}
        </div>`;
    }).join('');
  }

  function renderChatPanel(c) {
    const countTxt = `${(state.chat || []).length}개 메시지 · 실시간 공유`;
    return `
      <div class="clan-chat">
        <div class="clan-chat-card">
          <div class="clan-section-hdr">
            <strong>${esc(c.name)} 채팅</strong>
            <span id="clan-chat-count">${esc(countTxt)}</span>
          </div>
          <div id="clan-chat-list" class="clan-chat-list" role="log" aria-live="polite">${renderChatRowsHtml()}</div>
          <div class="clan-chat-quick" aria-label="빠른 인사">
            ${CHAT_QUICK_PHRASES.map((p) => `<button class="clan-chat-qbtn" type="button" data-act="chat-quick" data-msg="${esc(p)}">${esc(p)}</button>`).join('')}
          </div>
          <div class="clan-chat-form">
            <input id="clan-chat-input" class="clan-input clan-chat-input" type="text" maxlength="120" autocomplete="off" spellcheck="false" placeholder="클랜원에게 메시지를 보내세요... (최대 120자)" />
            <button id="clan-chat-send" class="clan-btn clan-btn-sm cl-f-sky clan-chat-send-btn" type="button" data-act="chat-send"${state.chatSending ? ' disabled' : ''}>${state.chatSending ? '전송 중' : '전송'}</button>
          </div>
        </div>
      </div>`;
  }

  function scrollChatToBottom(force) {
    const list = $('clan-chat-list');
    if (!list) return;
    const nearBottom = (list.scrollHeight - list.scrollTop - list.clientHeight) < 80;
    if (force || nearBottom) {
      list.scrollTop = list.scrollHeight;
    }
  }

  function updateChatListOnly(forceScroll) {
    const list = $('clan-chat-list');
    if (!list) return;
    const nearBottom = (list.scrollHeight - list.scrollTop - list.clientHeight) < 80;
    list.innerHTML = renderChatRowsHtml();
    const cnt = $('clan-chat-count');
    if (cnt) cnt.textContent = `${(state.chat || []).length}개 메시지 · 실시간 공유`;
    if (forceScroll || nearBottom) list.scrollTop = list.scrollHeight;
  }

  function bindChatInput() {
    const inp = $('clan-chat-input');
    if (!inp || inp.dataset.bound) return;
    inp.dataset.bound = '1';
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        doSendChat();
      }
    });
  }

  async function loadChat(force, forceScroll) {
    if (!state.myClan) return;
    let res = null;
    try { res = await S.getClanChat(Boolean(force)); } catch { res = null; }
    state.chatLoaded = true;
    if (!res || !res.ok) return;
    const msgs = Array.isArray(res.messages) ? res.messages : [];
    const sig = JSON.stringify(msgs.map((m) => [m.id, m.at]));
    const changed = sig !== state.chatSig;
    state.chat = msgs;
    state.chatSig = sig;
    if (state.subTab === 'chat' && state.mode === 'clan' && isActive()) {
      markChatSeen();
      if (changed || forceScroll) updateChatListOnly(Boolean(forceScroll));
    }
  }

  async function doSendChat(quickText) {
    if (state.chatSending || !state.myClan) return;
    const inp = $('clan-chat-input');
    const raw = quickText !== undefined ? String(quickText) : (inp ? inp.value : '');
    const text = raw.replace(/[\r\n\t]+/g, ' ').replace(/[<>]/g, '').trim().slice(0, 120);
    if (!text) {
      if (inp) inp.focus();
      return;
    }
    state.chatSending = true;
    const sendBtn = $('clan-chat-send');
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = '전송 중'; }
    if (quickText === undefined && inp) inp.value = '';
    const res = await S.sendClanChat(text);
    state.chatSending = false;
    const sendBtnAfter = $('clan-chat-send');
    if (sendBtnAfter) { sendBtnAfter.disabled = false; sendBtnAfter.textContent = '전송'; }
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      if (quickText === undefined && inp && !inp.value) inp.value = text;
      return;
    }
    sfx('click');
    if (Array.isArray(res.messages)) {
      state.chat = res.messages;
      state.chatLoaded = true;
      state.chatSig = JSON.stringify(state.chat.map((m) => [m.id, m.at]));
    }
    markChatSeen();
    updateChatListOnly(true);
    if (quickText === undefined && inp) inp.focus();
  }

  // ===================== PHASE 4: CLAN WAR =====================
  const MEDAL_IMG = Object.freeze({
    1: 'assets/clan/rank_trophy_1.png?v=20261121hd340',
    2: 'assets/clan/rank_trophy_2.png?v=20261121hd340',
    3: 'assets/clan/rank_trophy_3.png?v=20261121hd340'
  });

  function medalSvg(rank, size) {
    const src = MEDAL_IMG[rank];
    if (!src) return '';
    const s = Number(size) || 30;
    return `<span class="clan-medal-badge rank-${rank}" style="width:${s}px;height:${s}px;" aria-hidden="true">` +
      `<img src="${src}" alt="" class="clan-medal-img" draggable="false" />` +
      `<em class="clan-medal-num">${rank}</em>` +
      '</span>';
  }

  const GEM_SVG = '<img src="assets/gacha/ico_gacha_gem.png?v=20261121hd307" alt="" class="clan-ui-img-ico" aria-hidden="true" draggable="false" />';

  async function loadWar(force) {
    if (!state.myClan) return;
    let res = null;
    try { res = await S.getClanWar(Boolean(force)); } catch { res = null; }
    if (!res || !res.ok || !res.war) {
      if (res && !res.ok && state.subTab === 'war' && !state.war) {
        const panel = $('clan-panel');
        if (panel) panel.innerHTML = `<div class="clan-empty">${esc(res.message || S.errorMessage('offline'))}</div>`;
      }
      return;
    }
    const { msLeft, ...rest } = res.war;
    const sig = JSON.stringify(rest);
    const changed = sig !== state.warSig;
    state.war = res.war;
    state.warSig = sig;
    if (changed && state.subTab === 'war' && state.mode === 'clan' && !state.busy && !anyModalOpen() && isActive()) {
      const scroll = $('clan-scroll-body');
      const top = scroll ? scroll.scrollTop : 0;
      renderPanel();
      if (scroll) scroll.scrollTop = top;
    }
  }

  function warRewardChips(rw, opts) {
    if (!rw) return '';
    const o = opts || {};
    const em = rw.emblem && D.EMBLEM_MAP[rw.emblem];
    return `
      <span class="clan-chip is-gold">${ICON.cpoint}<span>+${fmt(rw.points)}P</span></span>
      ${rw.gems ? `<span class="clan-chip is-gem">${GEM_SVG}<span>보석 +${fmt(rw.gems)}</span></span>` : ''}
      ${em ? `<span class="clan-war-emb-chip" title="${esc(em.name)}">${D.renderEmblemSvg(em.id, 'none', o.emblemSize || 26)}<span>${esc(em.name)}</span></span>` : ''}`;
  }

  function renderWarPanel(c) {
    const w = state.war;
    if (!w) {
      return '<div class="clan-loading"><span class="clan-spinner" aria-hidden="true"></span><span>클랜 대항전 순위를 불러오는 중...</span></div>';
    }
    const ident = S.getIdentity();
    const p = w.prev || {};
    const curRw = w.myRank ? D.getWarRewardForRank(w.myRank) : null;
    const rankCls = w.myRank ? (w.myRank <= 3 ? ` rank-${w.myRank}` : (w.myRank <= 10 ? ' rank-top10' : ' rank-ranked')) : ' is-none';

    // ----- Hero -----
    const hero = `
      <div class="clan-war-hero">
        <div class="clan-war-hero-week">
          <span class="clan-war-kicker">${MISSION_ICON.comp}<span>주간 클랜 대항전</span></span>
          <strong>${esc(w.weekLabel || '')}</strong>
          <span class="clan-wm-reset-row">${ICON.clock}<span>종료까지</span><b id="clan-war-reset">${esc(resetLeftText(w))}</b></span>
        </div>
        <div class="clan-war-rank-badge${rankCls}">
          ${w.myRank && w.myRank <= 3 ? `<span class="clan-war-rank-medal">${medalSvg(w.myRank, 30)}</span>` : ''}
          <span class="clan-war-rank-lbl">우리 클랜 순위</span>
          <strong>${w.myRank ? `#${fmt(w.myRank)}위` : '미집계'}</strong>
          <em>${fmt(w.totalClans)}개 클랜 경쟁 중</em>
        </div>
        <div class="clan-war-hero-stats">
          <div class="clan-war-stat is-score"><span>주간 달린 거리</span><strong>${fmt(w.myScore)}m</strong></div>
          <div class="clan-war-stat"><span>내 주간 달린 거리</span><strong>${fmt(w.myActivity)}m</strong><em>이번 주 플레이 ${fmt(w.myRuns)}회</em></div>
          <div class="clan-war-stat is-reward"><span>현재 순위 예상 보상</span><div class="clan-war-stat-chips">${curRw ? warRewardChips(curRw, { emblemSize: 22 }) : '<em>플레이하면 순위에 집계돼요</em>'}</div></div>
        </div>
      </div>`;

    // ----- Last week result + claim -----
    let btn = '';
    if (p.claimed) {
      btn = `<button class="clan-btn cl-f-teal clan-war-claim-btn is-claimed" type="button" disabled>${ICON.check}<span>수령 완료</span></button>`;
    } else if (p.claimable) {
      btn = `<button class="clan-btn cl-f-gold clan-war-claim-btn is-claimable" type="button" data-act="claim-war" data-week="${esc(p.weekKey)}"${state.warClaiming ? ' disabled' : ''}>${ICON.gift}<span>${state.warClaiming ? '수령 중...' : '보상 받기'}</span></button>`;
    } else {
      btn = `<button class="clan-btn cl-f-navy clan-war-claim-btn" type="button" disabled><span>지난 주 기록 없음</span></button>`;
    }
    const prevState = p.claimed ? ' is-claimed' : (p.claimable ? ' is-claimable' : (p.participated ? '' : ' is-empty'));
    const prevCard = `
      <div class="clan-war-prev${prevState}">
        <div class="clan-war-prev-info">
          <span class="clan-war-kicker">지난 주 결과 · ${esc(p.weekLabel || '')}</span>
          ${p.participated ? `
            <div class="clan-war-prev-rank">
              ${p.rank <= 3 ? medalSvg(p.rank, 34) : `<span class="clan-war-prev-no">${fmt(p.rank)}</span>`}
              <div><strong>${fmt(p.rank)}위</strong><span>${fmt(p.totalClans)}개 클랜 중 · 총 ${fmt(p.activityScore)}m</span></div>
            </div>` : '<p class="clan-war-prev-none">지난 주에는 우리 클랜의 대항전 참가 기록이 없어요. 이번 주에 게임을 플레이해 달린 거리를 쌓고 순위에 도전해 보세요!</p>'}
        </div>
        <div class="clan-war-prev-reward">
          ${p.reward ? `<span class="clan-war-prev-tier">${esc(p.reward.label)} 보상</span><div class="clan-war-chip-row">${warRewardChips(p.reward, { emblemSize: 26 })}</div>` : '<span class="clan-war-prev-tier is-dim">받을 보상이 없어요</span>'}
        </div>
        <div class="clan-war-prev-act">${btn}</div>
      </div>`;

    // ----- Weekly board -----
    const board = w.board || [];
    const rowHtml = (e) => `
      <div class="clan-war-row${e.isMine ? ' is-mine' : ''}${e.rank <= 3 ? ` medal-${e.rank}` : ''}">
        <span class="clan-war-medal">${e.rank <= 3 ? medalSvg(e.rank, 26) : `<span class="clan-war-no">${fmt(e.rank)}</span>`}</span>
        <span class="clan-war-emb">${D.renderEmblemSvg(e.emblemId, e.emblemDeco, 34)}</span>
        <div class="clan-war-row-main">
          <div class="clan-war-row-top"><strong class="clan-war-name">${esc(e.name)}</strong>${e.isMine ? '<span class="clan-chip is-me sm">우리 클랜</span>' : ''}</div>
          <div class="clan-war-row-meta"><span class="clan-lv-badge">Lv.${fmt(e.level)}</span><span class="clan-stat">${ICON.people}<span>${fmt(e.memberCount)}명</span></span></div>
        </div>
        <span class="clan-war-score"><b>${fmt(e.activityScore)}m</b><em>주간 합산 거리</em></span>
      </div>`;
    let boardHtml = board.map(rowHtml).join('');
    if (w.myRank && !board.some((e) => e.isMine)) {
      boardHtml += `<div class="clan-war-gap" aria-hidden="true"></div>${rowHtml({
        rank: w.myRank, isMine: true, name: c.name, emblemId: c.emblemId, emblemDeco: c.emblemDeco,
        level: D.getLevelInfo(c.xp).level, memberCount: c.memberCount, activityScore: w.myScore
      })}`;
    }

    // ----- Member contribution -----
    const memberByUid = {};
    (c.members || []).forEach((x) => { memberByUid[x.uid] = x; });
    const contrib = (w.contributors || []).map((m) => {
      const isMe = m.uid === ident.uid;
      const fullM = memberByUid[m.uid] || m;
      const cos = isMe ? myCosmetics() : (fullM.cosmetics || {});
      const vis = getMemberProfileVis(fullM, isMe);
      const nc = memberNickAttr(vis, cos, isMe);
      return `
        <div class="clan-don-rank-row clan-war-contrib-row${m.rank <= 3 ? ` top-${m.rank}` : ''}${isMe ? ' is-me' : ''}">
          <span class="clan-don-rank-no">${m.rank}</span>
          ${homeAvatarHtml(vis, cos.border, { size: 'xs' })}
          ${roleBadge(m.role)}
          <span class="clan-don-rank-name${nc.cls}"${nc.style}>${esc((isMe && vis.nickname) || m.nickname)}</span>
          ${isMe ? '<span class="clan-chip is-me sm">나</span>' : ''}
          <span class="clan-don-rank-gold">${fmt(m.activity)}m</span>
          <span class="clan-don-rank-contrib">플레이 ${fmt(m.runs)}회</span>
        </div>`;
    }).join('');

    // ----- History + reward guide -----
    const hist = (w.history || []).map((h) => `
      <div class="clan-war-hist-row">
        <span class="clan-war-hist-week">${esc(h.weekLabel)}</span>
        <span class="clan-war-hist-rank">${h.rank <= 3 ? medalSvg(h.rank, 20) : ''}<b>${fmt(h.rank)}위</b></span>
        <span class="clan-chip sm">${esc(h.tier || '-')}</span>
        <span class="clan-war-hist-score">${fmt(h.activityScore)}m</span>
      </div>`).join('');
    const guide = D.WAR_REWARDS.map((rw) => {
      const em = rw.emblem && D.EMBLEM_MAP[rw.emblem];
      const mine = curRw && curRw.id === rw.id;
      return `
        <div class="clan-war-guide-row${mine ? ' is-current' : ''}">
          <span class="clan-war-guide-rank">${rw.rankTo <= 3 ? medalSvg(rw.rankFrom, 22) : ''}<b>${esc(rw.label)}</b></span>
          <span class="clan-chip is-gold">${ICON.cpoint}<span>+${fmt(rw.points)}P</span></span>
          <span class="clan-chip is-gem${rw.gems ? '' : ' is-zero'}">${rw.gems ? `보석 +${fmt(rw.gems)}` : '보석 없음'}</span>
          <span class="clan-war-guide-emb">${em ? `${D.renderEmblemSvg(em.id, 'none', 26)}<span>${esc(em.name)}</span>` : '<span class="is-dim">특별 엠블럼 없음</span>'}</span>
        </div>`;
    }).join('');

    return `
      <div class="clan-war">
        ${hero}
        ${prevCard}
        <div class="clan-war-grid">
          <div class="clan-war-card clan-war-board-card">
            <div class="clan-section-hdr"><strong>주간 클랜 대항전 순위</strong><span>달린 거리 순 · TOP ${D.WAR_BOARD_LIMIT}</span></div>
            <div class="clan-war-board">${boardHtml || '<div class="clan-empty sm">아직 이번 주 대항전에 집계된 클랜이 없어요. 첫 번째로 순위에 올라 보세요!</div>'}</div>
          </div>
          <div class="clan-war-card">
            <div class="clan-section-hdr"><strong>우리 클랜원 거리 기여</strong><span>이번 주 달린 거리 순</span></div>
            <div class="clan-don-rank clan-war-contrib">${contrib || '<div class="clan-empty sm">클랜원 정보가 없어요.</div>'}</div>
          </div>
        </div>
        <div class="clan-war-grid">
          <div class="clan-war-card">
            <div class="clan-section-hdr"><strong>최근 대항전 기록</strong><span>최근 6주</span></div>
            <div class="clan-war-hist">${hist || '<div class="clan-empty sm">아직 완료된 대항전 기록이 없어요.</div>'}</div>
          </div>
          <div class="clan-war-card clan-war-guide-card">
            <div class="clan-section-hdr"><strong>순위별 보상 안내</strong><span>주간 종료 후 1회 수령</span></div>
            <div class="clan-war-guide">${guide}</div>
          </div>
        </div>
        <p class="clan-section-note">클랜원들이 게임을 플레이하며 달린 거리(m)를 주간 합산해 모든 클랜이 경쟁해요. 동점이면 먼저 도달한 클랜이 앞서요. 매주 월요일 00:00(KST)에 순위가 확정되고, 지난 주 순위 보상은 클랜원마다 1회(최대 4주 이내) 받을 수 있어요. 특별 엠블럼은 클랜 설정에서 장착할 수 있어요.</p>
      </div>`;
  }

  async function doClaimWar(weekKey) {
    if (state.busy || state.warClaiming) return;
    const p = state.war && state.war.prev;
    if (!p || !p.claimable) return;
    state.warClaiming = true;
    renderPanel();
    let res = null;
    try { res = await S.claimWarReward(weekKey || p.weekKey); } catch { res = null; }
    state.warClaiming = false;
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      await loadWar(true);
      renderPanel();
      return;
    }
    if (res.war) {
      state.war = res.war;
      const { msLeft, ...rest } = res.war;
      state.warSig = JSON.stringify(rest);
    }
    if (res.clan) state.myClan = res.clan;
    if (res.shop) state.shop = res.shop;
    if (state.weekly) state.weekly = { ...state.weekly, points: res.points };
    syncXpFromWeekly();
    sfx('levelUp');
    const parts = [`클랜 포인트 +${fmt(res.reward && res.reward.points)}`];
    if (res.gems) parts.push(`보석 +${fmt(res.gems)}`);
    toast(`${D.weekLabel(res.weekKey)} 대항전 ${fmt(res.rank)}위 보상 수령! ${parts.join(' · ')}`);
    const extra = [];
    if (res.unlockedEmblem && D.EMBLEM_MAP[res.unlockedEmblem]) extra.push(`특별 엠블럼 '${D.EMBLEM_MAP[res.unlockedEmblem].name}' 해금 (클랜 설정에서 장착)`);
    if (extra.length) setTimeout(() => toast(extra.join(' · ')), 2400);
    renderClanMode();
    refreshGameMenus();
  }

  // ===================== PHASE 3: COSMETIC HELPERS =====================
  function equippedNow() {
    const b = bridge();
    return (b && b.getClanEquipped) ? (b.getClanEquipped() || {}) : {};
  }

  function borderStyleAttr(borderId) {
    const st = D.BORDER_STYLES[borderId];
    if (!st) return '';
    return ` data-clan-border="${esc(borderId)}" style="--clan-b1:${st.c1};--clan-b2:${st.c2};--clan-glow:${st.glow};"`;
  }

  function ringHtml(borderId) {
    const st = D.BORDER_STYLES[borderId];
    if (!st) return '';
    if (st.img) {
      return `<span class="clan-pf-ring is-img-frame" style="--pf-scale:${esc(st.scale || '164%')};" aria-hidden="true"><img class="clan-pf-frame-img" src="${esc(st.img)}" alt="" draggable="false" /></span>`;
    }
    return `<span class="clan-pf-ring${st.rainbow ? ' is-rainbow' : ''}${st.aurora ? ' is-aurora' : ''}" aria-hidden="true"></span>`;
  }

  function nameColorAttr(colorId) {
    const it = D.getNameColorItem(colorId);
    if (!it) return { cls: '', style: '' };
    if (it.gradient === 'aurora') return { cls: ' nick-clan-aurora', style: '' };
    return { cls: ' has-clan-color', style: ` style="color:${it.color};"` };
  }

  function fmtWhen(ts) {
    const t = Number(ts) || 0;
    if (!t) return '';
    const diff = Math.max(0, Date.now() - t);
    const min = Math.floor(diff / 60000);
    if (min < 1) return '방금 전';
    if (min < 60) return `${min}분 전`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}시간 전`;
    return `${Math.floor(hr / 24)}일 전`;
  }

  function myCosmetics() {
    const eq = equippedNow();
    return { border: eq.border || '', nameColor: eq.nameColor || '', deco: eq.deco || '' };
  }

  function myPoints() {
    if (state.shop && Number.isFinite(Number(state.shop.points))) return Math.max(0, Math.floor(Number(state.shop.points)));
    const b = bridge();
    const sv = b && b.getSave ? b.getSave() : null;
    return Math.max(0, Math.floor(Number(sv && sv.clan && sv.clan.clanPoints) || 0));
  }

  // ===================== PHASE 3: CLAN SHOP =====================
  async function loadShop(force) {
    if (!state.myClan) return;
    let res = null;
    try { res = await S.getClanShop(Boolean(force)); } catch { res = null; }
    if (!res || !res.ok || !res.shop) {
      if (res && !res.ok && state.subTab === 'shop' && !state.shop) {
        const panel = $('clan-panel');
        if (panel) panel.innerHTML = `<div class="clan-empty">${esc(res.message || S.errorMessage('offline'))}</div>`;
      }
      return;
    }
    state.shop = res.shop;
    if (state.subTab === 'shop' && state.mode === 'clan' && !state.busy) renderPanel();
  }

  function shopItemArt(it, c) {
    const b = bridge();
    const myVis = getMyProfileVis();
    switch (it.cat) {
      case 'skin': {
        const src = b && b.getSkinAvatarUrl ? b.getSkinAvatarUrl(it.skinId) : '';
        return `<img class="clan-shop-skin-img" src="${esc(src || myVis.avatarSrc)}" alt="" draggable="false" />`;
      }
      case 'profile_border': {
        const st = D.BORDER_STYLES[it.id] || {};
        const flt = myVis.avatarFilter ? ` style="filter:${esc(myVis.avatarFilter)};"` : '';
        return `<span class="clan-shop-border-prev${st.rainbow ? ' is-rainbow' : ''}${st.aurora ? ' is-aurora' : ''}"${borderStyleAttr(it.id)}>` +
          `<img class="clan-home-avatar-img" src="${esc(myVis.avatarSrc)}" alt=""${flt} draggable="false" />` +
          `${ringHtml(it.id)}` +
          '</span>';
      }
      case 'name_color': {
        const nc = nameColorAttr(it.id);
        const isAur = it.gradient === 'aurora';
        const glowCol = isAur ? '#7af7ff' : (it.color || '#4ef2ff');
        const sampleNick = String(myVis.nickname || '닉네임').slice(0, 8);
        return `<span class="clan-shop-color-prev${isAur ? ' is-aurora' : ''}" style="--prism-col:${esc(glowCol)};">` +
          `<span class="clan-shop-swatch${isAur ? ' is-aurora' : ''}"${isAur ? '' : ` style="background:radial-gradient(circle at 32% 28%, #ffffff 0%, ${esc(it.color)} 48%, ${esc(it.color)} 100%);"`}></span>` +
          `<span class="clan-shop-nick${nc.cls}"${nc.style}>${esc(sampleNick)}</span>` +
          '</span>';
      }
      case 'emblem_deco':
        return D.renderEmblemSvg(c.emblemId, it.id, 66);
      case 'clan_bg': {
        const bg = D.CLAN_BG_STYLES[it.id] || {};
        return `<span class="clan-shop-bg-prev" style="--clan-bg-a:${bg.a || '#57ddfd'};--clan-bg-b:${bg.b || '#003eeb'};"></span>`;
      }
      default:
        return '';
    }
  }

  function shopCardGlowStyle(it) {
    if (it.cat === 'profile_border') {
      const st = D.BORDER_STYLES[it.id];
      if (st) return ` style="--shop-glow:${st.glow};--shop-c1:${st.c1};--shop-c2:${st.c2};"`;
    }
    if (it.cat === 'name_color') {
      const col = it.gradient === 'aurora' ? '#86f7ff' : (it.color || '#4ef2ff');
      return ` style="--shop-glow:${col};--shop-c1:${col};--shop-c2:#6d4aff;"`;
    }
    if (it.cat === 'emblem_deco') {
      const dc = D.EMBLEM_DECOS && D.EMBLEM_DECOS[it.id];
      if (dc) return ` style="--shop-c1:${dc.c1 || '#fff79c'};--shop-c2:${dc.c2 || '#f59000'};--shop-glow:${dc.glow || '#ffc114'};"`;
    }
    if (it.cat === 'clan_bg') {
      const bg = D.CLAN_BG_STYLES[it.id];
      if (bg) return ` style="--shop-c1:${bg.a};--shop-c2:${bg.b};--shop-glow:${bg.a};"`;
    }
    return '';
  }

  function isItemEquipped(it, eq) {
    const b = bridge();
    if (it.cat === 'skin') {
      const sv = b && b.getSave ? b.getSave() : null;
      return Boolean(sv && sv.equippedSkins && sv.equippedSkins[it.charId] === it.skinId);
    }
    const key = { profile_border: 'border', name_color: 'nameColor', emblem_deco: 'deco', clan_bg: 'bg' }[it.cat];
    return Boolean(key && eq[key] === it.id);
  }

  function renderShopPanel(c) {
    const shop = state.shop;
    if (!shop) {
      return '<div class="clan-loading"><span class="clan-spinner" aria-hidden="true"></span><span>클랜 상점을 불러오는 중...</span></div>';
    }
    const lv = Math.max(Number(shop.level) || 1, D.getLevelInfo(c.xp).level);
    const owned = new Set(shop.ownedItems || []);
    const eq = equippedNow();
    const pts = myPoints();
    const cats = [{ id: 'all', name: '전체' }].concat(D.SHOP_CATEGORIES);
    const items = D.ALL_ITEMS.filter((it) => state.shopCat === 'all' || it.cat === state.shopCat);
    const canSetDeco = c.myRole === 'leader' || c.myRole === 'co_leader';
    const cards = items.map((it) => {
      const isLevel = it.source === 'level';
      const isWar = it.source === 'war';
      const unlocked = lv >= it.minClanLevel;
      const has = isLevel ? unlocked : owned.has(it.id);
      const isEq = has && isItemEquipped(it, eq);
      const busy = state.shopBusy === it.id;
      let btn = '';
      if (isWar && !has) {
        btn = `<button class="clan-btn clan-btn-sm cl-f-navy clan-shop-btn" type="button" disabled>${ICON.lock}<span>대항전 ${esc(it.warRank || '')} 보상</span></button>`;
      } else if (!unlocked && !(has && !isLevel)) {
        btn = `<button class="clan-btn clan-btn-sm cl-f-navy clan-shop-btn" type="button" disabled>${ICON.lock}<span>Lv.${it.minClanLevel} 필요</span></button>`;
      } else if (!has) {
        const short = pts < it.cost;
        btn = `<button class="clan-btn clan-btn-sm cl-f-gold clan-shop-btn${short ? ' is-short' : ''}" type="button" data-act="shop-buy" data-item="${esc(it.id)}"${busy || short ? ' disabled' : ''}>${ICON.cpoint}<span>${busy ? '구매 중...' : `${fmt(it.cost)} 구매`}</span></button>`;
      } else if (isEq) {
        btn = `<button class="clan-btn clan-btn-sm cl-f-sky clan-shop-btn is-equipped" type="button" data-act="shop-unequip" data-item="${esc(it.id)}"${busy ? ' disabled' : ''}>${ICON.check}<span>${busy ? '처리 중...' : '장착 중 (해제)'}</span></button>`;
      } else {
        btn = `<button class="clan-btn clan-btn-sm cl-f-green clan-shop-btn" type="button" data-act="shop-equip" data-item="${esc(it.id)}"${busy ? ' disabled' : ''}><span>${busy ? '장착 중...' : '장착'}</span></button>`;
      }
      const catName = (D.SHOP_CATEGORIES.find((x) => x.id === it.cat) || { name: it.cat === 'clan_bg' ? '클랜 배경' : '' }).name;
      let sub = isLevel ? `클랜 Lv.${it.minClanLevel} 보상 · 무료` : `${fmt(it.cost)} 포인트 · Lv.${it.minClanLevel}+`;
      if (it.cat === 'skin') {
        const b = bridge();
        const charName = b && b.getCharName ? b.getCharName(it.charId) : '';
        if (charName) sub = `${charName} 전용 · ${sub}`;
      }
      if (it.cat === 'emblem_deco' && canSetDeco) sub += ' · 클랜 대표 엠블럼 적용';
      const isPrismCard = it.cat === 'profile_border' || it.cat === 'name_color' || it.cat === 'emblem_deco';
      return `
        <div class="clan-shop-card cat-${esc(it.cat)}${isPrismCard ? ' is-prism' : ''}${has ? ' is-owned' : ''}${isEq ? ' is-equipped' : ''}${unlocked && !(isWar && !has) ? '' : ' is-locked'}${isWar ? ' is-war' : ''}"${shopCardGlowStyle(it)}>
          <span class="clan-shop-cat">${esc(catName)}${isLevel ? '<em>레벨 보상</em>' : ''}${isWar ? '<em class="is-war">대항전</em>' : ''}</span>
          <div class="clan-shop-art${isPrismCard ? ' is-prism' : ''}">${shopItemArt(it, c)}${unlocked && !(isWar && !has) ? '' : `<span class="clan-shop-lock">${ICON.lock}</span>`}</div>
          <strong class="clan-shop-name">${esc(it.name)}</strong>
          <span class="clan-shop-sub">${esc(sub)}</span>
          <div class="clan-shop-act">${btn}</div>
        </div>`;
    }).join('');
    return `
      <div class="clan-shop">
        <div class="clan-shop-head">
          <div class="clan-shop-points">${ICON.cpoint}<div><strong>${fmt(pts)}</strong><span>보유 클랜 포인트</span></div></div>
          <div class="clan-shop-level"><span class="clan-lv-badge is-lg">Lv.${lv}</span><span>클랜 레벨이 오를수록 더 많은 아이템이 해금돼요. 레벨 보상은 무료로 장착할 수 있어요.</span></div>
        </div>
        <div class="clan-shop-chips dyn-seg-bar" data-seg-key="clan-shop-cats">
          <div class="dyn-seg-track" role="tablist" aria-label="상점 카테고리">
            <span class="dyn-seg-thumb" aria-hidden="true"></span>
            ${cats.map((ct) => `<button class="clan-shop-cat-btn dyn-seg-btn${state.shopCat === ct.id ? ' is-active' : ''}" type="button" role="tab" aria-selected="${state.shopCat === ct.id}" data-act="shop-cat" data-cat="${esc(ct.id)}"><span>${esc(ct.name)}</span></button>`).join('')}
          </div>
        </div>
        <div class="clan-shop-grid">${cards || '<div class="clan-empty">표시할 아이템이 없어요.</div>'}</div>
        <p class="clan-section-note">클랜 포인트는 주간 미션 보상과 클랜 기부로 모을 수 있어요. 구매한 아이템은 계정에 영구 보관되고, 장착 즉시 홈/프로필/캐릭터/인게임에 반영돼요.</p>
      </div>`;
  }

  async function doShopBuy(itemId) {
    if (state.busy || state.shopBusy) return;
    const it = D.getItem(itemId);
    if (!it) return;
    const ok = await confirmDialog('클랜 상점 구매', `'${it.name}'을(를) ${fmt(it.cost)} 클랜 포인트로 구매할까요?`, '구매', 'cl-f-gold');
    if (!ok) return;
    state.shopBusy = it.id;
    renderPanel();
    let res = null;
    try { res = await S.buyClanShopItem(it.id); } catch { res = null; }
    state.shopBusy = '';
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      loadShop(true);
      renderPanel();
      return;
    }
    if (res.shop) state.shop = res.shop;
    if (res.clan) state.myClan = res.clan;
    if (state.weekly) state.weekly = { ...state.weekly, points: res.points };
    sfx('reward');
    toast(`'${it.name}' 구매 완료! 클랜 포인트 -${fmt(it.cost)} (잔액 ${fmt(res.points)})`);
    renderClanMode();
    refreshGameMenus();
  }

  async function doShopEquip(itemId, unequip) {
    if (state.busy || state.shopBusy) return;
    const it = D.getItem(itemId);
    if (!it) return;
    state.shopBusy = it.id;
    renderPanel();
    let res = null;
    try { res = await S.equipClanItem(it.cat, unequip ? '' : it.id); } catch { res = null; }
    state.shopBusy = '';
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      renderPanel();
      return;
    }
    if (res.shop) state.shop = res.shop;
    if (res.clan) state.myClan = res.clan;
    sfx(unequip ? 'click' : 'reward');
    toast(unequip ? `'${it.name}' 장착을 해제했어요.` : `'${it.name}' 장착 완료!`);
    renderClanMode();
  }

  // ===================== PHASE 3: CLAN DONATION =====================
  async function loadDonations(force) {
    if (!state.myClan) return;
    let res = null;
    try { res = await S.getClanDonations(Boolean(force)); } catch { res = null; }
    if (!res || !res.ok || !res.donations) {
      if (res && !res.ok && state.subTab === 'donate' && !state.donations) {
        const panel = $('clan-panel');
        if (panel) panel.innerHTML = `<div class="clan-empty">${esc(res.message || S.errorMessage('offline'))}</div>`;
      }
      return;
    }
    state.donations = res.donations;
    if (state.subTab === 'donate' && state.mode === 'clan' && !state.busy) renderPanel();
  }

  function renderDonatePanel(c) {
    const v = state.donations;
    if (!v) {
      return '<div class="clan-loading"><span class="clan-spinner" aria-hidden="true"></span><span>기부 현황을 불러오는 중...</span></div>';
    }
    const gold = getGold();
    const lv = D.getLevelInfo(c.xp).level;
    const bonus = D.donationXpBonusPct(lv);
    const today = Math.max(0, Number(v.dailyDonatedGold) || 0);
    const cap = Number(v.dailyCap) || D.DONATION_DAILY_CAP_GOLD;
    const remaining = Math.max(0, cap - today);
    const pct = Math.max(0, Math.min(100, (today / cap) * 100));
    const tiers = D.DONATION_TIERS.map((t, i) => {
      const xp = D.donationXpFor(t, lv);
      const busy = state.donating === t.id;
      const noGold = gold < t.gold;
      const capped = remaining < t.gold;
      const label = busy ? '기부 중...' : (capped ? '오늘 한도 초과' : (noGold ? '골드 부족' : `${fmt(t.gold)}G 기부`));
      return `
        <div class="clan-don-tier tier-${i + 1}${noGold || capped ? ' is-disabled' : ''}">
          <span class="clan-don-coin" aria-hidden="true">${MISSION_ICON.coins}</span>
          <strong class="clan-don-name">${esc(t.name)}</strong>
          <span class="clan-don-gold">${fmt(t.gold)}G</span>
          <div class="clan-don-rewards">
            <span class="clan-chip">+${fmt(xp)} XP${bonus ? ` <em>(+${bonus}%)</em>` : ''}</span>
            <span class="clan-chip is-gold">${ICON.cpoint}<span>+${fmt(t.points)}P</span></span>
            <span class="clan-chip is-contrib">기여도 +${fmt(t.contribution)}</span>
          </div>
          <button class="clan-btn ${i === 2 ? 'cl-f-blaze' : 'cl-f-gold'} clan-don-btn" type="button" data-act="donate" data-tier="${esc(t.id)}"${busy || noGold || capped || state.donating ? ' disabled' : ''}><span>${label}</span></button>
        </div>`;
    }).join('');
    const donIdent = S.getIdentity();
    const donMemberMap = {};
    (c.members || []).forEach((x) => { donMemberMap[x.uid] = x; });
    const ranking = (v.ranking || []).map((m, i) => {
      const isMe = m.uid === donIdent.uid;
      const fullM = donMemberMap[m.uid] || m;
      const cos = isMe ? myCosmetics() : (fullM.cosmetics || {});
      const vis = getMemberProfileVis(fullM, isMe);
      const nc = memberNickAttr(vis, cos, isMe);
      return `
      <div class="clan-don-rank-row${i < 3 ? ` top-${i + 1}` : ''}${isMe ? ' is-me' : ''}">
        <span class="clan-don-rank-no">${i + 1}</span>
        ${homeAvatarHtml(vis, cos.border, { size: 'xs' })}
        ${roleBadge(m.role)}
        <span class="clan-don-rank-name${nc.cls}"${nc.style}>${esc((isMe && vis.nickname) || m.nickname)}</span>
        <span class="clan-don-rank-gold">${fmt(m.donatedGold)}G</span>
        <span class="clan-don-rank-contrib">기여도 ${fmt(m.contribution)}</span>
      </div>`;
    }).join('');
    const logs = (v.donations || []).map((d) => `
      <div class="clan-don-log-row">
        <span class="clan-don-log-name">${esc(d.nickname)}</span>
        <span class="clan-don-log-gold">${fmt(d.gold)}G</span>
        <span class="clan-chip">+${fmt(d.xpGained)} XP</span>
        <span class="clan-don-log-when">${esc(fmtWhen(d.at))}</span>
      </div>`).join('');
    return `
      <div class="clan-don">
        <div class="clan-don-head">
          <div class="clan-don-stat is-total"><span>클랜 누적 기부</span><strong>${fmt(v.totalDonatedGold)}G</strong></div>
          <div class="clan-don-stat"><span>내 총 기부</span><strong>${fmt(v.myDonatedGold)}G</strong><em>기여도 ${fmt(v.myContribution)}</em></div>
          <div class="clan-don-today">
            <div class="clan-don-today-row"><span>오늘 기부</span><b>${fmt(today)} / ${fmt(cap)}G</b>${bonus ? `<span class="clan-chip is-bonus">Lv.${lv} 기부 XP +${bonus}%</span>` : '<span class="clan-chip is-soon">Lv.10 기부 XP +5%</span>'}</div>
            <div class="clan-xp-bar"><span class="clan-xp-fill is-gold" style="width:${pct.toFixed(1)}%"></span><span class="clan-xp-txt">남은 한도 ${fmt(remaining)}G</span></div>
          </div>
        </div>
        <div class="clan-don-tiers">${tiers}</div>
        <div class="clan-don-lists">
          <div class="clan-don-card">
            <div class="clan-section-hdr"><strong>기부왕 TOP</strong><span>누적 기부 골드 순</span></div>
            <div class="clan-don-rank">${ranking || '<div class="clan-empty sm">아직 기부 기록이 없어요. 첫 기부자가 되어 보세요!</div>'}</div>
          </div>
          <div class="clan-don-card">
            <div class="clan-section-hdr"><strong>최근 기부 내역</strong><span>최신 ${D.DONATION_LOG_MAX}건</span></div>
            <div class="clan-don-log">${logs || '<div class="clan-empty sm">최근 기부 내역이 없어요.</div>'}</div>
          </div>
        </div>
        <p class="clan-section-note">기부한 골드는 클랜 경험치와 내 기여도로 전환되고, 클랜 포인트를 즉시 받아요. 하루 최대 ${fmt(D.DONATION_DAILY_CAP_GOLD)}G까지 기부할 수 있으며 매일 00:00(KST)에 초기화돼요.</p>
      </div>`;
  }

  async function doDonate(tierId) {
    if (state.busy || state.donating) return;
    const t = D.DONATION_TIER_MAP[tierId];
    if (!t) return;
    if (getGold() < t.gold) {
      toast(S.errorMessage('insufficient_gold_donate'));
      sfx('fail');
      return;
    }
    state.donating = t.id;
    renderPanel();
    let res = null;
    try { res = await S.donateGold(t.id); } catch { res = null; }
    state.donating = '';
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      loadDonations(true);
      renderPanel();
      updateTopbar();
      return;
    }
    if (res.donations) state.donations = res.donations;
    if (res.clan) state.myClan = res.clan;
    if (state.weekly && res.clan) state.weekly = { ...state.weekly, xp: res.clan.xp, points: Number(res.points) || state.weekly.points };
    if (state.shop) state.shop = { ...state.shop, points: Number(res.points) || state.shop.points, level: res.clan ? res.clan.level : state.shop.level };
    syncXpFromWeekly();
    sfx('reward');
    toast(res.duplicate
      ? '이미 처리된 기부예요. 최신 상태로 갱신했어요.'
      : `${fmt(t.gold)}G 기부 완료! 클랜 XP +${fmt(res.xpGained)} · 클랜 포인트 +${fmt(res.pointsGained)} · 기여도 +${fmt(res.contributionGained)}`);
    if (res.leveledUp) {
      setTimeout(() => { sfx('levelUp'); toast(`클랜 레벨 업! Lv.${res.levelAfter} 달성!`); }, 1800);
    }
    updateTopbar();
    renderClanMode();
    refreshGameMenus();
  }

  // ===================== CREATE MODAL =====================
  function openCreateModal() {
    const ident = S.getIdentity();
    if (state.myClan) return;
    if (ident.provider === 'guest') {
      sfx('fail');
      toast(S.errorMessage('login_required'));
      const b = bridge();
      if (b && b.openAccountModal) b.openAccountModal();
      return;
    }
    sfx('click');
    state.createJoin = 'open';
    state.createEmblem = D.BASE_EMBLEM_IDS[0];
    $('clan-create-name').value = '';
    $('clan-create-desc').value = '';
    $('clan-create-name-hint').textContent = '';
    $('clan-create-name-hint').className = 'clan-field-hint';
    updateCreateCounters();
    renderCreateJoinSeg();
    renderCreateEmblems();
    updateCreateGold();
    openModal('clan-create-overlay');
    setTimeout(() => { try { $('clan-create-name').focus(); } catch {} }, 80);
  }

  function updateCreateGold() {
    const gold = getGold();
    const el = $('clan-create-gold');
    if (el) {
      el.textContent = `${fmt(gold)}G`;
      el.classList.toggle('is-short', gold < D.CREATE_COST_GOLD);
    }
    const btn = $('clan-create-submit');
    if (btn) btn.disabled = state.busy || gold < D.CREATE_COST_GOLD;
  }

  function updateCreateCounters() {
    const n = $('clan-create-name').value.trim().length;
    const d = $('clan-create-desc').value.length;
    $('clan-create-name-count').textContent = `${n}/${D.MAX_NAME_LEN}`;
    $('clan-create-desc-count').textContent = `${d}/${D.MAX_DESC_LEN}`;
  }

  function renderCreateJoinSeg() {
    document.querySelectorAll('#clan-create-jointype [data-join]').forEach((btn) => {
      const on = btn.dataset.join === state.createJoin;
      btn.classList.toggle('is-active', on);
      btn.classList.toggle('cl-f-sky', on);
      btn.classList.toggle('cl-f-navy', !on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function renderEmblemGrid(container, selectedId, allowedIds, showLocked) {
    if (!container) return;
    const list = showLocked ? D.EMBLEMS : D.EMBLEMS.filter((e) => allowedIds.includes(e.id));
    container.innerHTML = list.map((e) => {
      const unlocked = allowedIds.includes(e.id);
      const lockTxt = e.unlock === 'level' ? `Lv.${e.level}` : (e.unlock === 'war' ? '대항전' : '');
      return `<button class="clan-emblem-choice${e.id === selectedId ? ' is-selected' : ''}${unlocked ? '' : ' is-locked'}" type="button" role="radio" aria-checked="${e.id === selectedId}" aria-label="${esc(e.name)}${unlocked ? '' : ' (잠김)'}" title="${esc(e.name)}" data-emblem="${esc(e.id)}" ${unlocked ? '' : 'disabled'}>
        ${D.renderEmblemSvg(e.id, 'none', 46)}
        ${unlocked ? '' : `<span class="clan-emblem-lock">${ICON.lock}<span>${esc(lockTxt)}</span></span>`}
      </button>`;
    }).join('');
  }

  function renderCreateEmblems() {
    renderEmblemGrid($('clan-create-emblems'), state.createEmblem, D.BASE_EMBLEM_IDS, false);
  }

  function checkCreateName() {
    const input = $('clan-create-name');
    const hint = $('clan-create-name-hint');
    const v = D.validateClanName(input.value);
    if (!input.value.trim()) {
      hint.textContent = '';
      hint.className = 'clan-field-hint';
      return;
    }
    if (!v.ok) {
      hint.textContent = v.error;
      hint.className = 'clan-field-hint is-bad';
      return;
    }
    hint.textContent = '이름 중복 확인 중...';
    hint.className = 'clan-field-hint';
    clearTimeout(state.nameCheckTimer);
    const nameAtCheck = v.name;
    state.nameCheckTimer = setTimeout(async () => {
      const res = await S.listClans({ query: nameAtCheck, joinType: 'all' });
      if (D.validateClanName(input.value).name !== nameAtCheck) return;
      if (!res || !res.ok) {
        hint.textContent = '중복 여부는 생성 시 다시 확인돼요.';
        hint.className = 'clan-field-hint';
        return;
      }
      const key = D.normalizeNameKey(nameAtCheck);
      const taken = (res.clans || []).some((c) => D.normalizeNameKey(c.name) === key);
      hint.textContent = taken ? '이미 사용 중인 클랜 이름이에요.' : '사용할 수 있는 이름이에요.';
      hint.className = `clan-field-hint ${taken ? 'is-bad' : 'is-good'}`;
    }, 360);
  }

  async function submitCreate() {
    if (state.busy) return;
    const name = $('clan-create-name').value;
    const desc = $('clan-create-desc').value;
    const v = D.validateClanName(name);
    if (!v.ok) {
      const hint = $('clan-create-name-hint');
      hint.textContent = v.error;
      hint.className = 'clan-field-hint is-bad';
      sfx('fail');
      return;
    }
    if (getGold() < D.CREATE_COST_GOLD) {
      toast(S.errorMessage('insufficient_gold'));
      sfx('fail');
      return;
    }
    const ok = await confirmDialog('클랜 생성', `'${v.name}' 클랜을 생성할까요? ${fmt(D.CREATE_COST_GOLD)}G가 소모돼요.`, '생성하기', 'cl-f-gold');
    if (!ok) return;
    setBusy(true);
    const res = await S.createClan({ name: v.name, desc, joinType: state.createJoin, emblemId: state.createEmblem });
    setBusy(false);
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      if (res && res.error === 'name_taken') {
        const hint = $('clan-create-name-hint');
        hint.textContent = res.message;
        hint.className = 'clan-field-hint is-bad';
      }
      sfx('fail');
      updateCreateGold();
      return;
    }
    closeModal('clan-create-overlay');
    sfx('levelUp');
    toast(`'${v.name}' 클랜이 창설됐어요!`);
    state.myClan = res.clan;
    state.subTab = 'info';
    refreshGameMenus();
    renderClanMode();
    updateTopbar();
  }

  // ===================== SETTINGS MODAL =====================
  function openSettingsModal() {
    const c = state.myClan;
    if (!c || !D.canManageSettings(c.myRole)) return;
    sfx('click');
    state.settingsDraft = { desc: c.desc || '', joinType: c.joinType === 'approval' ? 'approval' : 'open', emblemId: c.emblemId };
    const allowed = D.getUnlockedEmblemIds(D.getLevelInfo(c.xp).level, c.warEmblems);
    $('clan-settings-body').innerHTML = `
      <label class="clan-field" for="clan-settings-desc">
        <span class="clan-field-lbl">소개글 <em id="clan-settings-desc-count">${state.settingsDraft.desc.length}/${D.MAX_DESC_LEN}</em></span>
        <textarea id="clan-settings-desc" class="clan-input clan-textarea" maxlength="${D.MAX_DESC_LEN}" rows="2">${esc(state.settingsDraft.desc)}</textarea>
      </label>
      <div class="clan-field">
        <span class="clan-field-lbl">가입 방식</span>
        <div id="clan-settings-jointype" class="clan-seg">
          <button type="button" class="clan-btn clan-btn-sm" data-sjoin="open">공개 가입</button>
          <button type="button" class="clan-btn clan-btn-sm" data-sjoin="approval">가입 승인</button>
        </div>
      </div>
      <div class="clan-field">
        <span class="clan-field-lbl">엠블럼 <em>${allowed.length}/${D.EMBLEMS.length} 해금</em></span>
        <div id="clan-settings-emblems" class="clan-emblem-grid is-wide"></div>
      </div>`;
    syncSettingsUI(allowed);
    const ta = $('clan-settings-desc');
    ta.addEventListener('input', () => {
      state.settingsDraft.desc = ta.value;
      $('clan-settings-desc-count').textContent = `${ta.value.length}/${D.MAX_DESC_LEN}`;
    });
    openModal('clan-settings-overlay');
  }

  function syncSettingsUI(allowedIn) {
    const c = state.myClan;
    if (!c || !state.settingsDraft) return;
    const allowed = allowedIn || D.getUnlockedEmblemIds(D.getLevelInfo(c.xp).level, c.warEmblems);
    document.querySelectorAll('#clan-settings-jointype [data-sjoin]').forEach((btn) => {
      const on = btn.dataset.sjoin === state.settingsDraft.joinType;
      btn.classList.toggle('is-active', on);
      btn.classList.toggle('cl-f-sky', on);
      btn.classList.toggle('cl-f-navy', !on);
    });
    renderEmblemGrid($('clan-settings-emblems'), state.settingsDraft.emblemId, allowed, true);
  }

  async function saveSettings() {
    if (state.busy || !state.settingsDraft) return;
    const c = state.myClan;
    if (!c) return;
    const draft = state.settingsDraft;
    const body = {};
    if (D.sanitizeDesc(draft.desc) !== (c.desc || '')) body.desc = draft.desc;
    if (draft.joinType !== c.joinType) body.joinType = draft.joinType;
    if (draft.emblemId !== c.emblemId) body.emblemId = draft.emblemId;
    if (!Object.keys(body).length) {
      closeModal('clan-settings-overlay');
      return;
    }
    setBusy(true);
    const res = await S.updateClanSettings(body);
    setBusy(false);
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      return;
    }
    closeModal('clan-settings-overlay');
    sfx('reward');
    toast('클랜 설정이 저장됐어요.');
    state.myClan = res.clan;
    renderClanMode();
  }

  // ===================== MEMBER MANAGEMENT =====================
  function openMemberModal(uid) {
    const c = state.myClan;
    if (!c) return;
    const m = (c.members || []).find((x) => x.uid === uid);
    if (!m) return;
    const ident = S.getIdentity();
    const acts = memberActions(c.myRole, m, ident.uid);
    if (!acts.length) return;
    sfx('click');
    state.memberTargetUid = uid;
    const nowMs = Date.now();
    const joined = m.joinedAt ? new Date(m.joinedAt) : null;
    const joinedTxt = joined ? `${joined.getFullYear()}.${String(joined.getMonth() + 1).padStart(2, '0')}.${String(joined.getDate()).padStart(2, '0')}` : '-';
    const btns = [];
    if (acts.includes('promote')) btns.push(`<button class="clan-btn cl-f-green" type="button" data-mact="promote">승급 (${esc(D.getRoleName(D.ROLE_UP[m.role]))})</button>`);
    if (acts.includes('demote')) btns.push(`<button class="clan-btn cl-f-navy" type="button" data-mact="demote">강등 (${esc(D.getRoleName(D.ROLE_DOWN[m.role]))})</button>`);
    if (acts.includes('transfer')) btns.push('<button class="clan-btn cl-f-gold" type="button" data-mact="transfer">클랜장 위임</button>');
    if (acts.includes('kick')) btns.push('<button class="clan-btn cl-f-red" type="button" data-mact="kick">추방</button>');
    const mCos = m.cosmetics || {};
    const mVis = getMemberProfileVis(m, false);
    const mNc = memberNickAttr(mVis, mCos, false);
    $('clan-member-title').textContent = `${m.nickname || '날씨러너'} 관리`;
    $('clan-member-body').innerHTML = `
      <div class="clan-mm-profile">
        ${homeAvatarHtml(mVis, mCos.border, { size: 'lg' })}
        <div class="clan-mm-info">
          <div class="clan-member-top">${roleBadge(m.role)}<span class="clan-member-name${mNc.cls}"${mNc.style}>${esc(m.nickname || '날씨러너')}</span></div>
          <div class="clan-member-meta">
            <span class="clan-presence ${D.isOnline(m.lastActiveAt, nowMs) ? 'on' : ''}">${esc(D.formatAgo(m.lastActiveAt, nowMs))}</span>
            <span class="clan-sep"></span><span class="clan-stat">${ICON.trophy}<span>${fmt(m.trophies)}</span></span>
            <span class="clan-sep"></span><span>기여도 ${fmt(m.contribution)}</span>
            <span class="clan-sep"></span><span>가입 ${esc(joinedTxt)}</span>
          </div>
        </div>
      </div>
      <div class="clan-mm-actions">${btns.join('')}</div>
      <p class="clan-section-note">내 직책(${esc(D.getRoleName(c.myRole))}) 권한으로 가능한 작업만 표시돼요.</p>`;
    openModal('clan-member-overlay');
  }

  async function runMemberAction(act) {
    const c = state.myClan;
    const uid = state.memberTargetUid;
    if (!c || !uid || state.busy) return;
    const m = (c.members || []).find((x) => x.uid === uid);
    if (!m) return;
    const name = m.nickname || '날씨러너';
    let ok = false;
    if (act === 'promote') ok = await confirmDialog('승급', `${name} 님을 ${D.getRoleName(D.ROLE_UP[m.role])}(으)로 승급할까요?`, '승급', 'cl-f-green');
    else if (act === 'demote') ok = await confirmDialog('강등', `${name} 님을 ${D.getRoleName(D.ROLE_DOWN[m.role])}(으)로 강등할까요?`, '강등', 'cl-f-navy');
    else if (act === 'transfer') ok = await confirmDialog('클랜장 위임', `${name} 님에게 클랜장을 위임할까요? 나는 부클랜장이 돼요.`, '위임', 'cl-f-gold');
    else if (act === 'kick') ok = await confirmDialog('클랜원 추방', `${name} 님을 클랜에서 추방할까요?`, '추방', 'cl-f-red');
    if (!ok) return;
    setBusy(true);
    let res = null;
    if (act === 'promote') res = await S.promoteMember(uid);
    else if (act === 'demote') res = await S.demoteMember(uid);
    else if (act === 'transfer') res = await S.transferLeadership(uid);
    else if (act === 'kick') res = await S.kickMember(uid);
    setBusy(false);
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      return;
    }
    closeModal('clan-member-overlay');
    const msg = {
      promote: `${name} 님이 ${D.getRoleName(res.role)}(으)로 승급했어요.`,
      demote: `${name} 님이 ${D.getRoleName(res.role)}(으)로 강등됐어요.`,
      transfer: `${name} 님이 새 클랜장이 됐어요.`,
      kick: `${name} 님을 추방했어요.`
    }[act];
    toast(msg);
    sfx(act === 'kick' ? 'fail' : 'reward');
    if (res.clan) {
      state.myClan = res.clan;
      renderClanMode();
    } else {
      refresh({ silent: true });
    }
  }

  // ===================== ACTIONS =====================
  function setBusy(on) {
    state.busy = Boolean(on);
    const root = $('clan-root');
    if (root) root.classList.toggle('is-busy', state.busy);
    document.querySelectorAll('.clan-modal-overlay').forEach((ov) => ov.classList.toggle('is-busy', state.busy));
    const sub = $('clan-create-submit');
    if (sub) sub.disabled = state.busy || getGold() < D.CREATE_COST_GOLD;
  }

  function refreshGameMenus() {
    const b = bridge();
    if (b && b.refreshAllMenus) b.refreshAllMenus();
  }

  async function doJoin(clanId) {
    if (state.busy) return;
    const c = state.list.find((x) => x.id === clanId);
    setBusy(true);
    const res = await S.joinClan(clanId);
    setBusy(false);
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      if (res && res.error === 'login_required') {
        const b = bridge();
        if (b && b.openAccountModal) b.openAccountModal();
        return;
      }
      loadList();
      return;
    }
    if (res.joined) {
      sfx('levelUp');
      toast(`${c ? `'${c.name}' ` : ''}클랜에 가입했어요!`);
      state.myClan = res.clan;
      state.subTab = 'info';
      renderClanMode();
    } else {
      sfx('reward');
      toast('가입 신청을 보냈어요. 승인되면 자동으로 입장해요.');
      if (!state.pending.includes(clanId)) state.pending.push(clanId);
      renderBrowseMode();
    }
  }

  async function doCancelRequest(clanId) {
    if (state.busy) return;
    setBusy(true);
    const res = await S.cancelJoinRequest(clanId);
    setBusy(false);
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      return;
    }
    sfx('click');
    toast('가입 신청을 취소했어요.');
    state.pending = state.pending.filter((x) => x !== clanId);
    renderBrowseMode();
  }

  async function doReview(uid, approve) {
    if (state.busy || !state.myClan) return;
    const r = (state.myClan.requests || []).find((x) => x.uid === uid);
    const name = (r && r.nickname) || '날씨러너';
    if (!approve) {
      const ok = await confirmDialog('가입 거절', `${name} 님의 가입 신청을 거절할까요?`, '거절', 'cl-f-red');
      if (!ok) return;
    }
    setBusy(true);
    const res = await S.reviewJoinRequest(uid, approve);
    setBusy(false);
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      refresh({ silent: true });
      return;
    }
    sfx(approve ? 'reward' : 'click');
    toast(approve ? `${name} 님의 가입을 승인했어요.` : `${name} 님의 가입 신청을 거절했어요.`);
    if (res.clan) {
      state.myClan = res.clan;
      renderClanMode();
    } else {
      refresh({ silent: true });
    }
  }

  async function doLeave() {
    const c = state.myClan;
    if (!c || state.busy) return;
    const solo = (c.memberCount || (c.members || []).length) <= 1;
    let msg = `'${c.name}' 클랜에서 탈퇴할까요?`;
    if (solo) msg = `마지막 클랜원이 탈퇴하면 '${c.name}' 클랜이 해산돼요. 계속할까요? (생성 비용은 환불되지 않아요)`;
    else if (c.myRole === 'leader') msg = `클랜장이 탈퇴하면 부클랜장 > 운영진 > 최장기 일반 회원 순으로 클랜장이 자동 승계돼요. 탈퇴할까요?`;
    const ok = await confirmDialog(solo ? '클랜 해산' : '클랜 탈퇴', msg, solo ? '해산' : '탈퇴', 'cl-f-red');
    if (!ok) return;
    setBusy(true);
    const res = await S.leaveClan();
    setBusy(false);
    if (!res || !res.ok) {
      toast((res && res.message) || S.errorMessage('unknown'));
      sfx('fail');
      return;
    }
    sfx('click');
    toast(res.dissolved ? '클랜이 해산됐어요.' : '클랜에서 탈퇴했어요.');
    state.myClan = null;
    state.mode = '';
    refreshGameMenus();
    refresh();
  }

  function switchClanShopCat(nextCat) {
    const cat = nextCat || 'all';
    if (state.shopCat === cat) return;
    sfx('click');
    state.shopCat = cat;
    renderPanel();
  }

  function onRootClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    if (state.busy && act !== 'subtab') return;
    switch (act) {
      case 'retry':
      case 'refresh':
        sfx('click');
        refresh();
        break;
      case 'login': {
        sfx('click');
        const b = bridge();
        if (b && b.openAccountModal) b.openAccountModal();
        break;
      }
      case 'filter':
        if (state.filter === btn.dataset.filter) return;
        sfx('click');
        state.filter = btn.dataset.filter || 'all';
        renderBrowseMode();
        loadList();
        break;
      case 'open-create':
        openCreateModal();
        break;
      case 'join':
        doJoin(btn.dataset.clan);
        break;
      case 'cancel-request':
        doCancelRequest(btn.dataset.clan);
        break;
      case 'subtab':
        switchClanSubTab(btn.dataset.sub);
        break;
      case 'open-profile': {
        sfx('click');
        const b = bridge();
        if (b && typeof b.openProfileModal === 'function') b.openProfileModal();
        break;
      }
      case 'open-settings':
        openSettingsModal();
        break;
      case 'leave':
        doLeave();
        break;
      case 'approve':
        doReview(btn.dataset.uid, true);
        break;
      case 'reject':
        doReview(btn.dataset.uid, false);
        break;
      case 'manage':
        openMemberModal(btn.dataset.uid);
        break;
      case 'claim-mission':
        doClaimMission(btn.dataset.mission);
        break;
      case 'claim-all-missions':
        doClaimAllMissions();
        break;
      case 'shop-cat':
        switchClanShopCat(btn.dataset.cat);
        break;
      case 'shop-buy':
        doShopBuy(btn.dataset.item);
        break;
      case 'shop-equip':
        doShopEquip(btn.dataset.item, false);
        break;
      case 'shop-unequip':
        doShopEquip(btn.dataset.item, true);
        break;
      case 'donate':
        doDonate(btn.dataset.tier);
        break;
      case 'claim-war':
        doClaimWar(btn.dataset.week);
        break;
      case 'chat-send':
        doSendChat();
        break;
      case 'chat-quick':
        doSendChat(btn.dataset.msg || '');
        break;
      default:
        break;
    }
  }

  // ===================== LIFECYCLE =====================
  function bindStatic() {
    const root = $('clan-root');
    if (root) {
      root.addEventListener('click', onRootClick);
      root.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const card = e.target && e.target.closest ? e.target.closest('.clan-wm-qcard[data-act="claim-mission"]') : null;
        if (!card) return;
        e.preventDefault();
        doClaimMission(card.dataset.mission);
      });
    }

    document.querySelectorAll('[data-clan-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sfx('click');
        closeModal(btn.dataset.clanClose);
      });
    });
    document.querySelectorAll('.clan-modal-overlay').forEach((ov) => {
      ov.addEventListener('click', (e) => {
        if (e.target === ov && !state.busy) closeModal(ov.id);
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const order = ['clan-confirm-overlay', 'clan-member-overlay', 'clan-settings-overlay', 'clan-create-overlay'];
      for (const id of order) {
        const ov = $(id);
        if (ov && !ov.classList.contains('hidden')) {
          closeModal(id);
          break;
        }
      }
    });

    const nameIn = $('clan-create-name');
    const descIn = $('clan-create-desc');
    if (nameIn) {
      nameIn.addEventListener('input', () => {
        updateCreateCounters();
        checkCreateName();
      });
    }
    if (descIn) descIn.addEventListener('input', updateCreateCounters);
    const seg = $('clan-create-jointype');
    if (seg) {
      seg.addEventListener('click', (e) => {
        const b = e.target.closest('[data-join]');
        if (!b) return;
        sfx('click');
        state.createJoin = b.dataset.join === 'approval' ? 'approval' : 'open';
        renderCreateJoinSeg();
      });
    }
    const grid = $('clan-create-emblems');
    if (grid) {
      grid.addEventListener('click', (e) => {
        const b = e.target.closest('[data-emblem]');
        if (!b || b.disabled) return;
        sfx('click');
        state.createEmblem = b.dataset.emblem;
        renderCreateEmblems();
      });
    }
    const submit = $('clan-create-submit');
    if (submit) submit.addEventListener('click', submitCreate);

    const sBody = $('clan-settings-body');
    if (sBody) {
      sBody.addEventListener('click', (e) => {
        if (!state.settingsDraft) return;
        const j = e.target.closest('[data-sjoin]');
        if (j) {
          sfx('click');
          state.settingsDraft.joinType = j.dataset.sjoin === 'approval' ? 'approval' : 'open';
          syncSettingsUI();
          return;
        }
        const em = e.target.closest('[data-emblem]');
        if (em && !em.disabled) {
          sfx('click');
          state.settingsDraft.emblemId = em.dataset.emblem;
          syncSettingsUI();
        }
      });
    }
    const sSave = $('clan-settings-save');
    if (sSave) sSave.addEventListener('click', saveSettings);

    const mBody = $('clan-member-body');
    if (mBody) {
      mBody.addEventListener('click', (e) => {
        const b = e.target.closest('[data-mact]');
        if (!b || state.busy) return;
        runMemberAction(b.dataset.mact);
      });
    }

    const okBtn = $('clan-confirm-ok');
    const cancelBtn = $('clan-confirm-cancel');
    if (okBtn) {
      okBtn.addEventListener('click', () => {
        const r = state.confirmResolve;
        state.confirmResolve = null;
        closeModal('clan-confirm-overlay');
        if (r) r(true);
      });
    }
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        sfx('click');
        closeModal('clan-confirm-overlay');
      });
    }
  }

  function startPolling() {
    if (state.pollTimer) return;
    state.pollTimer = setInterval(() => {
      if (!isActive() || state.busy || document.visibilityState === 'hidden') return;
      if (anyModalOpen()) return;
      if (state.mode === 'browse') {
        const inp = $('clan-search-input');
        if (inp && document.activeElement === inp) return;
        refresh({ silent: true });
      }
    }, POLL_MS);
  }

  function onServiceEvent(evt) {
    if (!evt) return;
    if (evt.type === 'remote_change') {
      if (isActive() && !state.busy) refresh({ silent: true });
      return;
    }
    if (evt.type === 'clan_lost') {
      if (isActive() && state.mode === 'clan') refresh({ silent: true });
      return;
    }
    if (evt.type === 'left') {
      state.shop = null;
      state.donations = null;
      state.war = null;
      state.warSig = '';
      state.chat = [];
      state.chatLoaded = false;
      state.chatSig = '';
      S.stopChatPolling();
      return;
    }
    if (evt.type === 'chat' && Array.isArray(evt.messages)) {
      const sig = JSON.stringify(evt.messages.map((m) => [m.id, m.at]));
      const changed = sig !== state.chatSig;
      state.chat = evt.messages;
      state.chatLoaded = true;
      state.chatSig = sig;
      if (state.subTab === 'chat' && state.mode === 'clan' && isActive()) {
        markChatSeen();
        if (changed) updateChatListOnly(false);
      }
      return;
    }
    if ((evt.type === 'run_reported' || evt.type === 'donated') && state.myClan && state.subTab === 'war' && isActive()) {
      loadWar(true);
    }
    if (evt.type === 'missions' || evt.type === 'run_reported') {
      if (!state.myClan) return;
      const cached = S.getCached().myClan;
      if (evt.type === 'missions' && cached && cached.id === state.myClan.id) state.myClan = cached;
      state.weekly = (evt.type === 'missions' && evt.weekly) ? evt.weekly : (S.getCachedWeekly() || state.weekly);
      syncXpFromWeekly();
      rerenderIfChanged(false);
    }
  }

  function onTabEnter() {
    if (!state.inited) init();
    const ident = S.getIdentity();
    if (state.lastUid && state.lastUid !== ident.uid) {
      state.myClan = null;
      state.mode = '';
      state.shop = null;
      state.donations = null;
      state.war = null;
      state.warSig = '';
      state.chat = [];
      state.chatLoaded = false;
      state.chatSig = '';
      const root = $('clan-root');
      if (root) root.innerHTML = '';
    }
    state.lastUid = ident.uid;
    updateTopbar();
    const scroll = $('clan-scroll-body');
    if (scroll) scroll.scrollTop = 0;
    refresh({ silent: state.mode === 'clan' || state.mode === 'browse' });
    if (state.myClan && state.subTab === 'chat') {
      loadChat(true, true);
      S.startChatPolling(4000);
    } else if (state.myClan && state.subTab === 'shop') loadShop(true);
    else if (state.myClan && state.subTab === 'donate') loadDonations(true);
    else if (state.myClan && state.subTab === 'war') loadWar(true);
    S.heartbeat().catch(() => {});
    S.startMissionPolling(13000);
    startCountdown();
  }

  function onTabLeave() {
    if (!state.inited) return;
    S.stopMissionPolling();
    S.stopChatPolling();
    stopCountdown();
  }

  function onMenusRefresh() {
    updateTopbar();
    const ident = S.getIdentity();
    if (state.lastUid && state.lastUid !== ident.uid && isActive()) {
      onTabEnter();
      return;
    }
    if (state.mode === 'clan' && state.myClan && isActive() && !state.busy && !anyModalOpen()) {
      const scroll = $('clan-scroll-body');
      const top = scroll ? scroll.scrollTop : 0;
      renderClanMode();
      if (scroll) scroll.scrollTop = top;
    }
    const ov = $('clan-create-overlay');
    if (ov && !ov.classList.contains('hidden')) updateCreateGold();
  }

  function init() {
    if (state.inited) return;
    if (!D || !S) return;
    state.inited = true;
    bindStatic();
    startPolling();
    S.onChange(onServiceEvent);
  }

  // Deep-link into a joined-clan sub tab (e.g. character skins modal -> clan shop "skin" filter)
  function openSubTab(sub, shopCat) {
    if (!SUB_TABS.some((t) => t.id === sub)) return;
    state.subTab = sub;
    if (sub === 'shop') {
      const cat = String(shopCat || 'all');
      state.shopCat = cat === 'all' || D.SHOP_CATEGORIES.some((x) => x.id === cat) ? cat : 'all';
    }
    if (state.mode === 'clan' && state.myClan && isActive()) {
      renderClanMode();
      if (sub === 'shop') loadShop(true);
      else if (sub === 'donate') loadDonations(true);
      else if (sub === 'war') loadWar(true);
    }
  }

  return Object.freeze({
    init,
    onTabEnter,
    onTabLeave,
    onMenusRefresh,
    refresh,
    openCreateModal,
    openSubTab
  });
})();
