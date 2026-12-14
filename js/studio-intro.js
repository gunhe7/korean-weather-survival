window.StudioIntro = (function () {
  const MARK_SRC = 'assets/studio/yagun_mark.webp?v=20261121hd304';
  const TOTAL_DUR = 5.4;

  let active = false;
  let finished = false;
  let finishCb = null;
  let stopAudioFn = null;
  let overlayEl = null;
  let stageEl = null;
  let startTimer = 0;
  let safetyTimer = 0;
  let hideTimer = 0;
  let blockEventFn = null;
  let unlockKeyFn = null;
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
    if (unlockKeyFn) {
      try { window.removeEventListener('keydown', unlockKeyFn, true); } catch {}
      unlockKeyFn = null;
    }
  }

  function finish() {
    if (finished || !active) return;
    finished = true;
    cleanupListeners();

    if (typeof stopAudioFn === 'function') {
      try { stopAudioFn(); } catch {}
      stopAudioFn = null;
    }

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

    let audioStarted = false;
    let audioPending = false;
    let animStartMs = 0;

    function tryStartStudioAudio(fromGesture = false) {
      if (audioStarted || !active || finished) return;
      if (!fromGesture && audioPending) return;
      if (window.SFX && typeof window.SFX.playStudioIntro === 'function') {
        try {
          const elapsed = animStartMs > 0 ? Math.max(0, (performance.now() - animStartMs) / 1000) : 0;
          if (elapsed >= TOTAL_DUR - 0.25) return;
          const handle = window.SFX.playStudioIntro(elapsed, fromGesture);
          if (handle && handle.started) {
            audioStarted = true;
            audioPending = false;
            stopAudioFn = handle.stop;
          } else if (handle && handle.resumePromise && typeof handle.resumePromise.then === 'function') {
            audioPending = true;
            handle.resumePromise.then(() => {
              audioPending = false;
              if (!audioStarted && active && !finished) tryStartStudioAudio(false);
            }).catch(() => {
              audioPending = false;
            });
          }
        } catch {
          audioPending = false;
        }
      }
    }

    // Swallow all taps/clicks so user NEVER skips or triggers title behind splash;
    // if browser blocked autoplay before gesture, unlock & sync studio intro audio on touch/key.
    blockEventFn = (e) => {
      if (!active) return;
      e.stopPropagation();
      if (!audioStarted && animStartMs > 0) {
        tryStartStudioAudio(true);
      }
    };
    ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'click'].forEach((ev) => {
      overlayEl.addEventListener(ev, blockEventFn, true);
    });

    unlockKeyFn = () => {
      if (!active || audioStarted || animStartMs <= 0) return;
      tryStartStudioAudio(true);
    };
    window.addEventListener('keydown', unlockKeyFn, true);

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
        animStartMs = performance.now();
        stageEl.classList.add('ready');
        tryStartStudioAudio(false);
        const reduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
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
