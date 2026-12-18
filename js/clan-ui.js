/* =========================================================================
   CLAN UI (Phase 1) - window.ClanUI
   Unjoined: search / filter / refresh / create (2,000G) / clan cards.
   Joined: summary banner + 6 sub tabs (info, members, missions, war, shop,
   donate). Phase 1 fully implements info + members (approve / reject /
   promote / demote / transfer / kick). Tabs 3-6 are clean mount containers.
   No Unicode emojis: all glyphs are inline SVG.
   ========================================================================= */
window.ClanUI = (function () {
  'use strict';

  const D = window.CLAN_DATA;
  const S = window.ClanService;
  const POLL_MS = 20000;

  const SUB_TABS = [
    { id: 'info', name: '클랜 정보' },
    { id: 'members', name: '클랜원' },
    { id: 'missions', name: '주간 미션' },
    { id: 'war', name: '클랜 대항전' },
    { id: 'shop', name: '클랜 상점' },
    { id: 'donate', name: '클랜 기부' }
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
    refreshSeq: 0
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
    people: '<svg viewBox="0 0 24 20" width="15" height="13" aria-hidden="true"><circle cx="8.4" cy="6.4" r="3.6" fill="#eaf4ff" stroke="#000116" stroke-width="1.8"/><path d="M2.4 18c.5-3.6 2.8-5.6 6-5.6s5.5 2 6 5.6z" fill="#57ddfd" stroke="#000116" stroke-width="1.8" stroke-linejoin="round"/><circle cx="16.4" cy="7.2" r="2.9" fill="#ffe54a" stroke="#000116" stroke-width="1.6"/><path d="M13.6 17.6c.4-2.8 1.8-4.4 3.8-4.4 2.4 0 3.8 1.6 4.2 4.4z" fill="#ffc114" stroke="#000116" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    lock: '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><rect x="4" y="9" width="12" height="9" rx="2.2" fill="#b0cef5" stroke="#000116" stroke-width="1.8"/><path d="M6.8 9V6.6a3.2 3.2 0 0 1 6.4 0V9" fill="none" stroke="#000116" stroke-width="1.8"/></svg>',
    check: '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><path d="M4.4 10.4l3.6 3.6 7.6-8" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    trophy: '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><path d="M5.6 2.6h8.8v4.4a4.4 4.4 0 0 1-8.8 0z" fill="#ffc114" stroke="#000116" stroke-width="1.6"/><path d="M8.6 11.2h2.8v3H8.6zM6 17.4c0-1.6 1.2-2.8 2.8-2.8h2.4c1.6 0 2.8 1.2 2.8 2.8z" fill="#f59000" stroke="#000116" stroke-width="1.5" stroke-linejoin="round"/></svg>',
    star: '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><path d="M10 2.4l2.3 4.9 5.3.6-3.9 3.6 1 5.3L10 14.2l-4.7 2.6 1-5.3-3.9-3.6 5.3-.6z" fill="#ffe54a" stroke="#000116" stroke-width="1.5" stroke-linejoin="round"/></svg>',
    gear: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 8.4a3.6 3.6 0 1 1 0 7.2 3.6 3.6 0 0 1 0-7.2z" fill="none" stroke="#ffffff" stroke-width="2.6"/><path d="M12 2.6v3M12 18.4v3M2.6 12h3M18.4 12h3M5.4 5.4l2.1 2.1M16.5 16.5l2.1 2.1M5.4 18.6l2.1-2.1M16.5 7.5l2.1-2.1" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/></svg>',
    door: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M13 4H6v16h7" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="round"/><path d="M11 12h9M16.6 8.4L20.2 12l-3.6 3.6" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    gift: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="3.6" y="9" width="16.8" height="11.4" rx="2" fill="#dc82ff" stroke="#000116" stroke-width="1.8"/><rect x="2.6" y="6.4" width="18.8" height="4" rx="1.4" fill="#f0c4ff" stroke="#000116" stroke-width="1.8"/><path d="M12 6.4v14" stroke="#ffe54a" stroke-width="2.6"/><path d="M12 6.2c-1.6-3.4-5.4-3.4-5.4-1.2 0 1.4 2.6 1.4 5.4 1.2zM12 6.2c1.6-3.4 5.4-3.4 5.4-1.2 0 1.4-2.6 1.4-5.4 1.2z" fill="#ffe54a" stroke="#000116" stroke-width="1.4"/></svg>'
  };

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
      res = await S.getMyClan();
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
    if (state.myClan) {
      state.loading = false;
      renderClanMode();
    } else {
      await loadList(seq);
    }
    updateTopbar();
  }

  async function loadList(seqIn) {
    const seq = seqIn || ++state.refreshSeq;
    let res = null;
    try {
      res = await S.listClans({ query: state.query, joinType: state.filter });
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
    const g = $('clan-gold-amt');
    if (g) g.textContent = fmt(getGold());
    const pill = $('clan-backend-pill');
    if (pill) {
      const be = S.getBackend();
      pill.textContent = be === 'server' ? '서버 동기화' : '기기 저장';
      pill.classList.toggle('is-server', be === 'server');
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
      ? `<div class="clan-guest-note"><span>게스트 모드에서는 클랜 데이터가 이 기기에 저장돼요. Google/Apple 로그인 시 서버 클랜을 이용할 수 있어요.</span><button class="clan-btn clan-btn-sm cl-f-sky" type="button" data-act="login">로그인</button></div>`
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
      listEl.innerHTML = `<div class="clan-empty">${state.query ? '검색 결과가 없어요. 다른 이름으로 찾아보세요.' : '아직 등록된 클랜이 없어요. 첫 번째 클랜을 만들어 보세요!'}</div>`;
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
            ${c.npc ? '<span class="clan-chip is-ai">AI 클랜</span>' : ''}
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
    root.innerHTML = `
      <div class="clan-joined">
        <div class="clan-banner">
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
        </div>
        <div class="clan-subtabs" role="tablist" aria-label="클랜 메뉴">
          ${SUB_TABS.map((t) => `<button class="clan-btn clan-btn-sm clan-subtab ${state.subTab === t.id ? 'cl-f-sky is-active' : 'cl-f-navy'}" type="button" role="tab" aria-selected="${state.subTab === t.id}" data-act="subtab" data-sub="${t.id}">${esc(t.name)}${t.id === 'members' && reqCnt ? `<span class="clan-tab-dot">${reqCnt > 9 ? '9+' : reqCnt}</span>` : ''}</button>`).join('')}
        </div>
        <div id="clan-panel" class="clan-panel" role="tabpanel"></div>
      </div>`;
    renderPanel();
  }

  function renderPanel() {
    const panel = $('clan-panel');
    const c = state.myClan;
    if (!panel || !c) return;
    if (state.subTab === 'info') panel.innerHTML = renderInfoPanel(c);
    else if (state.subTab === 'members') panel.innerHTML = renderMembersPanel(c);
    else panel.innerHTML = renderMountPanel(state.subTab, c);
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
      else if (rw) art = `<span class="clan-rw-ico type-${esc(rw.type)}" aria-hidden="true">${rw.type === 'title' ? ICON.star : (rw.type === 'perk' ? ICON.check : ICON.gift)}</span>`;
      else art = '<span class="clan-rw-ico type-start" aria-hidden="true"></span>';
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
          <p class="clan-section-note">클랜 경험치는 주간 미션, 기부, 클랜 대항전으로 모을 수 있어요. (2~4단계 오픈 예정)</p>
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
          ${reqs.length ? reqs.map((r) => `
            <div class="clan-req-row">
              <div class="clan-req-who">
                <span class="clan-avatar" aria-hidden="true">${esc(String(r.nickname || '?').slice(0, 1))}</span>
                <span class="clan-req-name">${esc(r.nickname || '날씨러너')}${r.npc ? '<span class="clan-chip is-ai sm">AI</span>' : ''}</span>
                <span class="clan-req-meta">${ICON.trophy}<span>${fmt(r.trophies)}</span><span class="clan-sep"></span><span>${esc(D.formatAgo(r.requestedAt, nowMs) === '접속 중' ? '방금 신청' : `${D.formatAgo(r.requestedAt, nowMs)} 신청`)}</span></span>
              </div>
              <div class="clan-req-acts">
                <button class="clan-btn clan-btn-sm cl-f-green" type="button" data-act="approve" data-uid="${esc(r.uid)}">승인</button>
                <button class="clan-btn clan-btn-sm cl-f-red" type="button" data-act="reject" data-uid="${esc(r.uid)}">거절</button>
              </div>
            </div>`).join('') : '<div class="clan-empty sm">대기 중인 가입 신청이 없어요.</div>'}
        </div>`;
    }
    const rows = sortedMembers(c).map((m) => {
      const online = D.isOnline(m.lastActiveAt, nowMs);
      const isMe = m.uid === ident.uid;
      const acts = memberActions(c.myRole, m, ident.uid);
      return `
        <div class="clan-member-row${isMe ? ' is-me' : ''}">
          <span class="clan-dot ${online ? 'on' : 'off'}" title="${online ? '접속 중' : '오프라인'}" aria-hidden="true"></span>
          <span class="clan-avatar" aria-hidden="true">${esc(String(m.nickname || '?').slice(0, 1))}</span>
          <div class="clan-member-main">
            <div class="clan-member-top">
              ${roleBadge(m.role)}
              <span class="clan-member-name">${esc(m.nickname || '날씨러너')}</span>
              ${isMe ? '<span class="clan-chip is-me sm">나</span>' : ''}
              ${m.npc ? '<span class="clan-chip is-ai sm">AI</span>' : ''}
            </div>
            <div class="clan-member-meta">
              <span class="clan-presence ${online ? 'on' : ''}">${esc(D.formatAgo(m.lastActiveAt, nowMs))}</span>
              <span class="clan-sep"></span>
              <span class="clan-stat">${ICON.trophy}<span>${fmt(m.trophies)}</span></span>
            </div>
          </div>
          <div class="clan-member-contrib"><span>기여도</span><strong>${fmt(m.contribution)}</strong></div>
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

  function renderMountPanel(tabId, c) {
    const lv = D.getLevelInfo(c.xp).level;
    let preview = '';
    let title = '';
    let phase = 2;
    if (tabId === 'missions') {
      title = '주간 미션';
      phase = 2;
      preview = D.WEEKLY_MISSIONS.map((m) => `
        <div class="clan-preview-row">
          <span class="clan-preview-name">${esc(m.name)}</span>
          <span class="clan-preview-desc">${esc(m.desc)}</span>
          <span class="clan-chip">+${fmt(m.clanXp)} XP</span>
          <span class="clan-chip is-gold">+${fmt(m.points)} 클랜 포인트</span>
        </div>`).join('');
    } else if (tabId === 'war') {
      title = '클랜 대항전';
      phase = 4;
      preview = D.WAR_REWARDS.map((w) => `
        <div class="clan-preview-row">
          <span class="clan-preview-name">${esc(w.label)}</span>
          <span class="clan-preview-desc">${w.emblem ? `한정 엠블럼 ${esc((D.EMBLEM_MAP[w.emblem] || {}).name || '')}` : '주간 순위 보상'}</span>
          <span class="clan-chip is-gold">+${fmt(w.points)} 클랜 포인트</span>
          ${w.gems ? `<span class="clan-chip is-gem">+${fmt(w.gems)} 젬</span>` : ''}
        </div>`).join('');
    } else if (tabId === 'shop') {
      title = '클랜 상점';
      phase = 3;
      preview = D.SHOP_CATEGORIES.map((cat) => {
        const items = D.SHOP_ITEMS.filter((it) => it.cat === cat.id);
        return `
          <div class="clan-preview-row">
            <span class="clan-preview-name">${esc(cat.name)}</span>
            <span class="clan-preview-desc">${items.map((it) => esc(it.name)).join(' · ')}</span>
            <span class="clan-chip">${items.length}종</span>
          </div>`;
      }).join('');
    } else {
      title = '클랜 기부';
      phase = 3;
      preview = D.DONATION_TIERS.map((t) => `
        <div class="clan-preview-row">
          <span class="clan-preview-name">${esc(t.name)}</span>
          <span class="clan-preview-desc">${fmt(t.gold)}G 기부 · 기여도 +${fmt(t.contribution)}</span>
          <span class="clan-chip">+${fmt(t.clanXp)} XP</span>
          <span class="clan-chip is-gold">+${fmt(t.points)} 클랜 포인트</span>
        </div>`).join('') + `<div class="clan-preview-foot">하루 최대 ${fmt(D.DONATION_DAILY_CAP_GOLD)}G까지 기부할 수 있어요.</div>`;
    }
    return `
      <div id="clan-mount-${esc(tabId)}" class="clan-mount" data-phase="${phase}" data-clan-level="${lv}">
        <div class="clan-mount-hdr">
          <strong>${esc(title)}</strong>
          <span class="clan-chip is-soon">${phase}단계 오픈 예정</span>
        </div>
        <div class="clan-preview-list">${preview}</div>
      </div>`;
  }

  // ===================== CREATE MODAL =====================
  function openCreateModal() {
    const ident = S.getIdentity();
    if (state.myClan) return;
    sfx('click');
    state.createJoin = 'open';
    state.createEmblem = D.BASE_EMBLEM_IDS[0];
    $('clan-create-name').value = '';
    $('clan-create-desc').value = '';
    $('clan-create-name-hint').textContent = ident.provider === 'guest' ? '게스트 모드: 이 기기에 저장되는 클랜이 만들어져요.' : '';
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
    $('clan-member-title').textContent = `${m.nickname || '날씨러너'} 관리`;
    $('clan-member-body').innerHTML = `
      <div class="clan-mm-profile">
        <span class="clan-avatar lg" aria-hidden="true">${esc(String(m.nickname || '?').slice(0, 1))}</span>
        <div class="clan-mm-info">
          <div class="clan-member-top">${roleBadge(m.role)}<span class="clan-member-name">${esc(m.nickname || '날씨러너')}</span>${m.npc ? '<span class="clan-chip is-ai sm">AI</span>' : ''}</div>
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
        if (state.subTab === btn.dataset.sub) return;
        sfx('click');
        state.subTab = btn.dataset.sub;
        document.querySelectorAll('#clan-root .clan-subtab').forEach((b) => {
          const on = b.dataset.sub === state.subTab;
          b.classList.toggle('is-active', on);
          b.classList.toggle('cl-f-sky', on);
          b.classList.toggle('cl-f-navy', !on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        renderPanel();
        break;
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
      default:
        break;
    }
  }

  // ===================== LIFECYCLE =====================
  function bindStatic() {
    const root = $('clan-root');
    if (root) root.addEventListener('click', onRootClick);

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
      const anyModal = Array.from(document.querySelectorAll('.clan-modal-overlay')).some((ov) => !ov.classList.contains('hidden'));
      if (anyModal) return;
      if (state.mode === 'clan' || state.pending.length) refresh({ silent: true });
    }, POLL_MS);
  }

  function onTabEnter() {
    if (!state.inited) init();
    const ident = S.getIdentity();
    if (state.lastUid && state.lastUid !== ident.uid) {
      state.myClan = null;
      state.mode = '';
      const root = $('clan-root');
      if (root) root.innerHTML = '';
    }
    state.lastUid = ident.uid;
    updateTopbar();
    const scroll = $('clan-scroll-body');
    if (scroll) scroll.scrollTop = 0;
    refresh({ silent: state.mode === 'clan' || state.mode === 'browse' });
    S.heartbeat().catch(() => {});
  }

  function onMenusRefresh() {
    updateTopbar();
    const ident = S.getIdentity();
    if (state.lastUid && state.lastUid !== ident.uid && isActive()) onTabEnter();
    const ov = $('clan-create-overlay');
    if (ov && !ov.classList.contains('hidden')) updateCreateGold();
  }

  function init() {
    if (state.inited) return;
    if (!D || !S) return;
    state.inited = true;
    bindStatic();
    startPolling();
    S.onChange((evt) => {
      if (!evt || evt.type !== 'remote_change') return;
      if (isActive() && !state.busy) refresh({ silent: true });
    });
  }

  return Object.freeze({
    init,
    onTabEnter,
    onMenusRefresh,
    refresh,
    openCreateModal
  });
})();
