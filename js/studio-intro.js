window.StudioIntro = (function () {
  const MARK_SRC = 'assets/studio/yagun_mark.webp?v=20261121hd304';

  let active = false;
  let finished = false;
  let finishCb = null;
  let overlayEl = null;
  let stageEl = null;
  let startTimer = 0;
  let safetyTimer = 0;
  let hideTimer = 0;
  let blockEventFn = null;
  let animEndFn = null;

  function isActive() {
    return active;
  }

  function cleanupListeners() {
    if (startTimer) {
      clearTimeout(startTimer);
      startTimer = 0;
    }
    if (safetyTimer) {
      clearTimeout(safetyTimer);
      safetyTimer = 0;
    }
    if (stageEl && animEndFn) {
      try { stageEl.removeEventListener('animationend', animEndFn); } catch {}
      animEndFn = null;
    }
    if (overlayEl && blockEventFn) {
      ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'click'].forEach((ev) => {
        try { overlayEl.removeEventListener(ev, blockEventFn, true); } catch {}
      });
      blockEventFn = null;
    }
  }

  function finish() {
    if (finished || !active) return;
    finished = true;
    cleanupListeners();

    const ov = overlayEl || document.getElementById('studio-splash-overlay');
    const cb = finishCb;
    finishCb = null;

    if (ov) {
      ov.classList.add('leaving');
      hideTimer = setTimeout(() => {
        hideTimer = 0;
        active = false;
        ov.classList.add('hidden');
        ov.classList.remove('leaving');
        try { window.dispatchEvent(new Event('yagun-intro-complete')); } catch {}
        if (typeof window.onYagunIntroComplete === 'function') {
          try { window.onYagunIntroComplete(); } catch {}
        }
        if (typeof cb === 'function') {
          try { cb(false); } catch {}
        }
      }, 340);
    } else {
      active = false;
      try { window.dispatchEvent(new Event('yagun-intro-complete')); } catch {}
      if (typeof cb === 'function') {
        try { cb(false); } catch {}
      }
    }
  }

  function play(onComplete) {
    overlayEl = document.getElementById('studio-splash-overlay');
    stageEl = document.getElementById('ys-intro-stage');
    if (!overlayEl || !stageEl) {
      if (typeof onComplete === 'function') onComplete(false);
      return;
    }

    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = 0;
    }
    cleanupListeners();

    active = true;
    finished = false;
    finishCb = onComplete || null;

    overlayEl.classList.remove('hidden', 'leaving');
    stageEl.classList.remove('ready');

    // Swallow all touch/pointer/click events on the intro overlay so taps NEVER skip or leak through
    blockEventFn = (e) => {
      if (!active) return;
      e.stopPropagation();
    };
    ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'click'].forEach((ev) => {
      overlayEl.addEventListener(ev, blockEventFn, true);
    });

    animEndFn = (e) => {
      if (e.target === stageEl && e.animationName === 'ysStageOut') {
        finish();
      }
    };
    stageEl.addEventListener('animationend', animEndFn);

    let started = false;
    function go() {
      if (started || finished || !active) return;
      started = true;
      if (startTimer) {
        clearTimeout(startTimer);
        startTimer = 0;
      }
      requestAnimationFrame(() => {
        if (!active || finished || !stageEl) return;
        stageEl.classList.add('ready');
        const reduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        // Safety fallback slightly after full 5.4s animation (4.7s hold + 0.7s fade) in case tab was backgrounded
        safetyTimer = setTimeout(finish, reduced ? 450 : 5750);
      });
    }

    const waits = [
      new Promise((res) => {
        const im = new Image();
        im.onload = im.onerror = res;
        im.src = MARK_SRC;
      })
    ];
    if (document.fonts && typeof document.fonts.load === 'function') {
      waits.push(document.fonts.load('1em "Lilita One"').catch(() => {}));
    }
    Promise.all(waits).then(go, go);
    startTimer = setTimeout(go, 1500);
  }

  return {
    play,
    // Non-skippable by design: intro must play through to completion
    skip: function () {},
    isActive
  };
})();
