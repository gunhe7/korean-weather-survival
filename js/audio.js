window.SFX = (function () {
  let ctx = null;
  let sfxEnabled = true;
  let bgmEnabled = true;
  let sfxVolume = 0.8;
  let bgmVolume = 0.45;

  const BGM_TRACK_URLS = {
    home: 'assets/audio/bgm_home.m4a?v=20261121hd86',
    comp: 'assets/audio/bgm_comp.m4a?v=20261121hd147',
    game: 'assets/audio/bgm_game.m4a?v=20261121hd86'
  };
  const BGM_TRACK_KEYS = ['home', 'comp', 'game'];
  const BGM_SOFT_SCALE = 0.22;
  const bgmTracks = { home: null, comp: null, game: null };
  let activeBgmKey = null;
  let bgmFadeTimer = null;
  let bgmUnlockBound = false;
  let bgmMode = 'menu'; // 'menu' | 'comp' | 'run' | 'fever'
  let bgmStarted = false;
  let studioIntroPlaying = false;
  let activeStudioStop = null;

  // Reusable looping noise buffers (generated lazily once per AudioContext)
  let noiseBuffers = null;

  // Continuous Weather Ambience Engine (rain, flood, dust, gust, heat, ice_road, covid)
  let ambientMasterGain = null;
  let desiredWeather = 'clear';
  let activeWeather = 'clear';
  let ambientPaused = false;
  let activeLayer = null; // { gain, nodes, timers }

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (!ambientMasterGain && ctx) {
      ambientMasterGain = ctx.createGain();
      ambientMasterGain.gain.setValueAtTime(getTargetAmbientMasterGain(), ctx.currentTime);
      ambientMasterGain.connect(ctx.destination);
    }
    return ctx;
  }

  function ensureNoiseBuffers(c) {
    if (noiseBuffers && noiseBuffers.ctx === c) return noiseBuffers;
    const sr = c.sampleRate || 44100;
    const len = Math.floor(sr * 3.0); // 3-second seamless noise loops

    const white = c.createBuffer(1, len, sr);
    const pink = c.createBuffer(1, len, sr);
    const brown = c.createBuffer(1, len, sr);

    const wData = white.getChannelData(0);
    const pData = pink.getChannelData(0);
    const bData = brown.getChannelData(0);

    // Paul Kellet pink noise filter + leaky integrator brown noise
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let lastBrown = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      wData[i] = w;

      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      const pVal = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
      pData[i] = Math.max(-1, Math.min(1, pVal));

      lastBrown = (lastBrown + 0.024 * w) / 1.024;
      bData[i] = Math.max(-1, Math.min(1, lastBrown * 3.2));
    }

    // Crossfade last 256 samples with start for click-free looping
    const fadeN = Math.min(256, Math.floor(len / 8));
    for (let i = 0; i < fadeN; i++) {
      const t = i / fadeN;
      const idx = len - fadeN + i;
      wData[idx] = wData[idx] * (1 - t) + wData[i] * t;
      pData[idx] = pData[idx] * (1 - t) + pData[i] * t;
      bData[idx] = bData[idx] * (1 - t) + bData[i] * t;
    }

    noiseBuffers = { ctx: c, white, pink, brown };
    return noiseBuffers;
  }

  function getTargetAmbientMasterGain() {
    if (!sfxEnabled || sfxVolume <= 0 || ambientPaused) return 0;
    if (typeof document !== 'undefined' && document.hidden) return 0;
    return sfxVolume;
  }

  function updateAmbientMasterGain(fadeSec = 0.16) {
    if (!ctx || !ambientMasterGain) return;
    const now = ctx.currentTime;
    const target = getTargetAmbientMasterGain();
    try {
      ambientMasterGain.gain.cancelScheduledValues(now);
      ambientMasterGain.gain.setValueAtTime(ambientMasterGain.gain.value, now);
      ambientMasterGain.gain.linearRampToValueAtTime(target, now + fadeSec);
    } catch {}
  }

  function tone(freq, dur, type = 'square', gainVal = 0.05, delay = 0, isBgm = false) {
    if (isBgm) {
      if (!bgmEnabled || bgmVolume <= 0) return;
    } else {
      if (!sfxEnabled || sfxVolume <= 0) return;
    }
    const c = ensure();
    if (!c) return;
    const vol = isBgm ? gainVal * bgmVolume : gainVal * sfxVolume;
    if (vol <= 0.0005) return;

    const now = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    osc.connect(g);
    g.connect(c.destination);
    osc.start(now);
    osc.stop(now + dur + 0.015);
  }

  function slideTone(startF, endF, dur, type = 'triangle', gainVal = 0.055, delay = 0) {
    if (!sfxEnabled || sfxVolume <= 0) return;
    const c = ensure();
    if (!c) return;
    const vol = gainVal * sfxVolume;
    if (vol <= 0.0005) return;

    const now = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startF), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endF), now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    osc.connect(g);
    g.connect(c.destination);
    osc.start(now);
    osc.stop(now + dur + 0.015);
  }

  // One-shot filtered noise burst for weather cues, thunder, wind gusts, water splash, gear tactile feedback
  function playNoiseBurst(opts = {}) {
    if (!sfxEnabled || sfxVolume <= 0) return;
    const c = ensure();
    if (!c) return;
    const bufs = ensureNoiseBuffers(c);
    const buf = bufs[opts.bufType || 'pink'] || bufs.pink;
    const dur = Math.max(0.04, opts.dur || 0.35);
    const delay = Math.max(0, opts.delay || 0);
    const attack = Math.min(dur * 0.45, Math.max(0.008, opts.attack || 0.03));
    const onAmbBus = Boolean(opts.useAmbientBus && ambientMasterGain);
    const vol = onAmbBus ? (opts.gainVal || 0.14) : (opts.gainVal || 0.14) * sfxVolume;
    if (vol <= 0.0005) return;

    const now = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = c.createBiquadFilter();
    filter.type = opts.filterType || 'bandpass';
    const fStart = Math.max(40, opts.startFreq || 800);
    const fMid = opts.midFreq ? Math.max(40, opts.midFreq) : null;
    const fEnd = Math.max(40, opts.endFreq || fStart);
    filter.frequency.setValueAtTime(fStart, now);
    if (fMid) {
      filter.frequency.exponentialRampToValueAtTime(fMid, now + dur * 0.42);
      filter.frequency.exponentialRampToValueAtTime(fEnd, now + dur);
    } else if (fEnd !== fStart) {
      filter.frequency.exponentialRampToValueAtTime(fEnd, now + dur);
    }
    if (typeof opts.Q === 'number') filter.Q.setValueAtTime(opts.Q, now);

    const g = c.createGain();
    g.gain.setValueAtTime(0.0005, now);
    g.gain.linearRampToValueAtTime(vol, now + attack);
    g.gain.exponentialRampToValueAtTime(0.0006, now + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(onAmbBus ? ambientMasterGain : c.destination);

    const offset = Math.random() * Math.max(0.1, buf.duration - 0.2);
    src.start(now, offset);
    src.stop(now + dur + 0.03);
  }

  // Authentic Korean Summer Cicada ("매미" 맴-맴-맴-맴~) phrase!
  function playCicadaBurst(delay = 0, dur = 1.45, gainScale = 1.0) {
    if (!sfxEnabled || sfxVolume <= 0 || ambientPaused) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const c = ensure();
    if (!c || !ambientMasterGain) return;
    const bufs = ensureNoiseBuffers(c);
    const baseGain = 0.038 * gainScale;
    if (baseGain <= 0.0005) return;

    const now = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = bufs.white;
    src.loop = true;

    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(4450, now);
    bp.Q.setValueAtTime(6.0, now);

    const toneOsc = c.createOscillator();
    toneOsc.type = 'triangle';
    toneOsc.frequency.setValueAtTime(4380, now);
    const toneMix = c.createGain();
    toneMix.gain.setValueAtTime(0.28, now);

    // Classic cicada amplitude pulse (~14.5Hz "맴-맴-맴-맴")
    const pulseGain = c.createGain();
    pulseGain.gain.setValueAtTime(0.55, now);
    const lfo = c.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(14.5, now);
    const lfoDepth = c.createGain();
    lfoDepth.gain.setValueAtTime(0.45, now);
    lfo.connect(lfoDepth);
    lfoDepth.connect(pulseGain.gain);

    const env = c.createGain();
    env.gain.setValueAtTime(0.0005, now);
    env.gain.linearRampToValueAtTime(baseGain, now + 0.22);
    env.gain.setValueAtTime(baseGain * 0.92, now + Math.max(0.26, dur - 0.36));
    env.gain.exponentialRampToValueAtTime(0.0005, now + dur);

    src.connect(bp);
    bp.connect(pulseGain);
    toneOsc.connect(toneMix);
    toneMix.connect(pulseGain);
    pulseGain.connect(env);
    env.connect(ambientMasterGain);

    src.start(now, Math.random() * 1.5);
    toneOsc.start(now);
    lfo.start(now);
    src.stop(now + dur + 0.04);
    toneOsc.stop(now + dur + 0.04);
    lfo.stop(now + dur + 0.04);
  }

  // Realistic Storm Thunderclap & Rolling Distant Thunder
  function playThunderRumble(intense = false) {
    if (!sfxEnabled || sfxVolume <= 0) return;
    if (intense) {
      // Sharp lightning crack + booming rolling thunder!
      playNoiseBurst({ bufType: 'pink', dur: 0.26, filterType: 'bandpass', startFreq: 1300, endFreq: 260, Q: 0.9, gainVal: 0.26, attack: 0.01 });
      playNoiseBurst({ bufType: 'brown', dur: 1.25, delay: 0.05, filterType: 'lowpass', startFreq: 300, endFreq: 68, Q: 0.8, gainVal: 0.30, attack: 0.04 });
      slideTone(84, 34, 0.55, 'sine', 0.14, 0.02);
    } else {
      if (ambientPaused || (typeof document !== 'undefined' && document.hidden)) return;
      playNoiseBurst({ bufType: 'brown', dur: 1.1, filterType: 'lowpass', startFreq: 210, endFreq: 62, Q: 0.7, gainVal: 0.16, attack: 0.12, useAmbientBus: true });
    }
  }

  // Stop & cleanly fade out active weather ambient layer without clicking
  function stopActiveAmbient(fadeSec = 0.35) {
    if (!activeLayer) {
      activeWeather = 'clear';
      return;
    }
    const old = activeLayer;
    activeLayer = null;
    activeWeather = 'clear';

    if (old.timers) {
      old.timers.forEach((id) => clearInterval(id));
      old.timers.length = 0;
    }

    if (ctx && old.gain) {
      const now = ctx.currentTime;
      try {
        old.gain.gain.cancelScheduledValues(now);
        old.gain.gain.setValueAtTime(old.gain.gain.value, now);
        old.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      } catch {}
    }

    setTimeout(() => {
      if (old.nodes) {
        old.nodes.forEach((n) => {
          try { if (typeof n.stop === 'function') n.stop(); } catch {}
          try { if (typeof n.disconnect === 'function') n.disconnect(); } catch {}
        });
      }
      try { if (old.gain) old.gain.disconnect(); } catch {}
    }, Math.ceil((fadeSec + 0.08) * 1000));
  }

  function addLoopNoise(c, bufs, bufType, filterCfg, gainVal, dest, nodes, lfoCfg = null) {
    const src = c.createBufferSource();
    src.buffer = bufs[bufType] || bufs.pink;
    src.loop = true;

    const filter = c.createBiquadFilter();
    filter.type = filterCfg.type || 'bandpass';
    filter.frequency.setValueAtTime(filterCfg.freq || 1000, c.currentTime);
    if (typeof filterCfg.Q === 'number') filter.Q.setValueAtTime(filterCfg.Q, c.currentTime);

    const g = c.createGain();
    g.gain.setValueAtTime(gainVal, c.currentTime);

    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(c.currentTime, Math.random() * 1.8);
    nodes.push(src, filter, g);

    if (lfoCfg) {
      const lfo = c.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(lfoCfg.rate || 0.3, c.currentTime);
      const lfoG = c.createGain();
      lfoG.gain.setValueAtTime(lfoCfg.depth || 200, c.currentTime);
      lfo.connect(lfoG);
      if (lfoCfg.target === 'gain') {
        lfoG.connect(g.gain);
      } else {
        lfoG.connect(filter.frequency);
      }
      lfo.start(c.currentTime);
      nodes.push(lfo, lfoG);
    }
    return { src, filter, gain: g };
  }

  function startWeatherAmbientLayer(weatherId) {
    if (!weatherId || weatherId === 'clear') {
      stopActiveAmbient(0.38);
      return;
    }
    if (!sfxEnabled || sfxVolume <= 0) {
      stopActiveAmbient(0.2);
      return;
    }
    const c = ensure();
    if (!c || !ambientMasterGain) return;
    if (activeWeather === weatherId && activeLayer) {
      updateAmbientMasterGain(0.16);
      return;
    }

    stopActiveAmbient(0.32);

    const bufs = ensureNoiseBuffers(c);
    const now = c.currentTime;
    const layerGain = c.createGain();
    layerGain.gain.setValueAtTime(0.0005, now);
    layerGain.gain.linearRampToValueAtTime(1.0, now + 0.45);
    layerGain.connect(ambientMasterGain);

    const nodes = [];
    const timers = [];

    if (weatherId === 'rain') {
      // Steady natural pouring rain (warm pink patter + crisp fine raindrop hiss + gentle droplet plinks)
      addLoopNoise(c, bufs, 'pink', { type: 'bandpass', freq: 1550, Q: 0.65 }, 0.17, layerGain, nodes, { rate: 0.22, depth: 180 });
      addLoopNoise(c, bufs, 'white', { type: 'highpass', freq: 3700 }, 0.036, layerGain, nodes);
      timers.push(setInterval(() => {
        if (activeWeather !== 'rain' || ambientPaused || document.hidden || !sfxEnabled) return;
        const dropF = 780 + Math.random() * 520;
        slideTone(dropF, dropF * 0.72, 0.055, 'sine', 0.022);
      }, 540));
    } else if (weatherId === 'flood') {
      // Heavy torrential downpour + rushing floodwater + periodic distant rolling thunder
      addLoopNoise(c, bufs, 'pink', { type: 'bandpass', freq: 1320, Q: 0.55 }, 0.21, layerGain, nodes, { rate: 0.28, depth: 200 });
      addLoopNoise(c, bufs, 'brown', { type: 'lowpass', freq: 360, Q: 0.8 }, 0.22, layerGain, nodes, { rate: 0.36, depth: 95 });
      addLoopNoise(c, bufs, 'white', { type: 'highpass', freq: 3400 }, 0.044, layerGain, nodes);
      timers.push(setInterval(() => {
        if (activeWeather !== 'flood' || ambientPaused || document.hidden || !sfxEnabled) return;
        playThunderRumble(false);
      }, 4200));
    } else if (weatherId === 'dust') {
      // Gritty howling yellow dust / sandstorm wind (swept dry wind + sandy grit hiss + periodic dust gusts)
      addLoopNoise(c, bufs, 'pink', { type: 'bandpass', freq: 560, Q: 2.7 }, 0.20, layerGain, nodes, { rate: 0.27, depth: 250 });
      addLoopNoise(c, bufs, 'white', { type: 'bandpass', freq: 2450, Q: 1.5 }, 0.048, layerGain, nodes, { rate: 0.44, depth: 620 });
      timers.push(setInterval(() => {
        if (activeWeather !== 'dust' || ambientPaused || document.hidden || !sfxEnabled) return;
        playNoiseBurst({ bufType: 'pink', dur: 0.85, filterType: 'bandpass', startFreq: 380, midFreq: 960, endFreq: 420, Q: 3.0, gainVal: 0.11, attack: 0.22, useAmbientBus: true });
      }, 2500));
    } else if (weatherId === 'gust') {
      // Sharp strong gust wind (whistling headwind + pressure surges)
      addLoopNoise(c, bufs, 'pink', { type: 'bandpass', freq: 520, Q: 4.8 }, 0.18, layerGain, nodes, { rate: 0.52, depth: 290 });
      addLoopNoise(c, bufs, 'brown', { type: 'lowpass', freq: 260, Q: 0.9 }, 0.24, layerGain, nodes, { rate: 0.38, depth: 0.08, target: 'gain' });
      timers.push(setInterval(() => {
        if (activeWeather !== 'gust' || ambientPaused || document.hidden || !sfxEnabled) return;
        playNoiseBurst({ bufType: 'pink', dur: 0.72, filterType: 'bandpass', startFreq: 260, midFreq: 1180, endFreq: 340, Q: 4.2, gainVal: 0.13, attack: 0.16, useAmbientBus: true });
      }, 2150));
    } else if (weatherId === 'typhoon') {
      // Colossal churning typhoon vortex roar (deep sub-rumble + fast swirling funnel whistle)
      addLoopNoise(c, bufs, 'brown', { type: 'lowpass', freq: 210, Q: 1.2 }, 0.30, layerGain, nodes, { rate: 0.65, depth: 0.10, target: 'gain' });
      addLoopNoise(c, bufs, 'pink', { type: 'bandpass', freq: 620, Q: 3.8 }, 0.21, layerGain, nodes, { rate: 0.92, depth: 360 });
      timers.push(setInterval(() => {
        if (activeWeather !== 'typhoon' || ambientPaused || document.hidden || !sfxEnabled) return;
        playNoiseBurst({ bufType: 'pink', dur: 0.78, filterType: 'bandpass', startFreq: 240, midFreq: 1460, endFreq: 320, Q: 3.6, gainVal: 0.155, attack: 0.14, useAmbientBus: true });
      }, 1750));
    } else if (weatherId === 'heat') {
      // Scorching Korean summer afternoon: cicada waves ("매미") + soft dry breeze + subtle heat shimmer
      addLoopNoise(c, bufs, 'pink', { type: 'bandpass', freq: 960, Q: 1.1 }, 0.032, layerGain, nodes);
      const drone1 = c.createOscillator();
      const drone2 = c.createOscillator();
      drone1.type = 'sine';
      drone2.type = 'sine';
      drone1.frequency.setValueAtTime(164.81, now);
      drone2.frequency.setValueAtTime(246.94, now);
      const dGain = c.createGain();
      dGain.gain.setValueAtTime(0.014, now);
      drone1.connect(dGain);
      drone2.connect(dGain);
      dGain.connect(layerGain);
      drone1.start(now);
      drone2.start(now);
      nodes.push(drone1, drone2, dGain);

      timers.push(setInterval(() => {
        if (activeWeather !== 'heat' || ambientPaused || document.hidden || !sfxEnabled) return;
        playCicadaBurst(0, 1.55, 0.95);
      }, 2400));
    } else if (weatherId === 'ice_road') {
      // Crisp freezing Arctic wind + frosty whistle + delicate ice-crystal shimmer
      addLoopNoise(c, bufs, 'pink', { type: 'bandpass', freq: 1380, Q: 2.4 }, 0.125, layerGain, nodes, { rate: 0.31, depth: 420 });
      addLoopNoise(c, bufs, 'white', { type: 'bandpass', freq: 2950, Q: 3.4 }, 0.034, layerGain, nodes, { rate: 0.24, depth: 500 });
      timers.push(setInterval(() => {
        if (activeWeather !== 'ice_road' || ambientPaused || document.hidden || !sfxEnabled) return;
        const notes = [1975.5, 2349.3, 2637.0, 3136.0];
        const f = notes[Math.floor(Math.random() * notes.length)];
        tone(f, 0.16, 'sine', 0.022, 0);
        tone(f * 1.25, 0.18, 'sine', 0.016, 0.07);
      }, 2400));
    } else if (weatherId === 'covid') {
      // Tense bio-alert quarantine ambience + subtle radar sonar pulse
      addLoopNoise(c, bufs, 'pink', { type: 'bandpass', freq: 680, Q: 1.6 }, 0.042, layerGain, nodes);
      const hum = c.createOscillator();
      hum.type = 'sine';
      hum.frequency.setValueAtTime(92, now);
      const hGain = c.createGain();
      hGain.gain.setValueAtTime(0.024, now);
      hum.connect(hGain);
      hGain.connect(layerGain);
      hum.start(now);
      nodes.push(hum, hGain);

      timers.push(setInterval(() => {
        if (activeWeather !== 'covid' || ambientPaused || document.hidden || !sfxEnabled) return;
        tone(1046.5, 0.09, 'sine', 0.026, 0);
        tone(783.99, 0.12, 'sine', 0.020, 0.11);
      }, 1750));
    } else {
      try { layerGain.disconnect(); } catch {}
      return;
    }

    activeLayer = { gain: layerGain, nodes, timers };
    activeWeather = weatherId;
    updateAmbientMasterGain(0.18);
  }

  function setWeatherAmbient(weatherId) {
    const next = weatherId || 'clear';
    desiredWeather = next;
    if (next === 'clear') {
      stopActiveAmbient(0.38);
      return;
    }
    startWeatherAmbientLayer(next);
  }

  function setAmbientPaused(isPaused) {
    ambientPaused = Boolean(isPaused);
    if (!ambientPaused && desiredWeather !== 'clear' && sfxEnabled && sfxVolume > 0 && !activeLayer) {
      startWeatherAmbientLayer(desiredWeather);
    }
    updateAmbientMasterGain(0.16);
  }

  // Distinct One-Shot Onset Sound Effects when each Weather/Special Event begins!
  function playWeatherCue(weatherId) {
    if (!sfxEnabled || sfxVolume <= 0) return;
    if (weatherId === 'rain') {
      // Crisp falling raindrops + fresh rain curtain swell
      slideTone(1180, 820, 0.065, 'sine', 0.055, 0.00);
      slideTone(980, 680, 0.070, 'sine', 0.055, 0.07);
      slideTone(1320, 920, 0.075, 'sine', 0.050, 0.14);
      playNoiseBurst({ bufType: 'pink', dur: 0.60, delay: 0.04, filterType: 'bandpass', startFreq: 2100, endFreq: 1350, Q: 0.8, gainVal: 0.18, attack: 0.08 });
    } else if (weatherId === 'flood') {
      // Dramatic thunderclap + heavy rushing water wave
      playThunderRumble(true);
      playNoiseBurst({ bufType: 'brown', dur: 0.85, delay: 0.12, filterType: 'lowpass', startFreq: 520, endFreq: 280, Q: 0.9, gainVal: 0.22, attack: 0.12 });
    } else if (weatherId === 'dust') {
      // Swirling yellow-dust sandstorm whoosh + hazy dust warning chime
      playNoiseBurst({ bufType: 'pink', dur: 0.78, filterType: 'bandpass', startFreq: 280, midFreq: 1280, endFreq: 440, Q: 2.8, gainVal: 0.22, attack: 0.12 });
      playNoiseBurst({ bufType: 'white', dur: 0.55, delay: 0.08, filterType: 'bandpass', startFreq: 2200, endFreq: 3100, Q: 1.6, gainVal: 0.065, attack: 0.10 });
      tone(523.25, 0.10, 'triangle', 0.052, 0.02);
      tone(466.16, 0.16, 'triangle', 0.052, 0.12);
    } else if (weatherId === 'gust') {
      // Sharp strong gust sweep + wind whistle
      playNoiseBurst({ bufType: 'pink', dur: 0.82, filterType: 'bandpass', startFreq: 190, midFreq: 1380, endFreq: 340, Q: 4.5, gainVal: 0.24, attack: 0.10 });
      playNoiseBurst({ bufType: 'brown', dur: 0.70, filterType: 'lowpass', startFreq: 320, endFreq: 160, gainVal: 0.20, attack: 0.08 });
      slideTone(320, 740, 0.24, 'sine', 0.045, 0.04);
      slideTone(740, 380, 0.28, 'sine', 0.040, 0.28);
    } else if (weatherId === 'typhoon') {
      // Dramatic spiraling typhoon onset: deep vortex suction swell + rising storm howl
      playNoiseBurst({ bufType: 'brown', dur: 0.95, filterType: 'lowpass', startFreq: 260, endFreq: 140, gainVal: 0.26, attack: 0.09 });
      playNoiseBurst({ bufType: 'pink', dur: 0.92, filterType: 'bandpass', startFreq: 210, midFreq: 1650, endFreq: 420, Q: 3.4, gainVal: 0.26, attack: 0.11 });
      slideTone(220, 860, 0.34, 'triangle', 0.056, 0.03);
      slideTone(860, 440, 0.34, 'sine', 0.046, 0.34);
    } else if (weatherId === 'heat') {
      // Scorching sun shimmer + unmistakable Korean summer cicada burst!
      tone(659.25, 0.14, 'sine', 0.048, 0.00);
      tone(880.00, 0.18, 'sine', 0.048, 0.06);
      tone(1174.66, 0.22, 'sine', 0.042, 0.12);
      playCicadaBurst(0.10, 1.35, 1.12);
    } else if (weatherId === 'ice_road') {
      // Sparkling frost bells + chilly winter breeze
      [1567.98, 2093.0, 2637.02, 3135.96].forEach((f, i) => tone(f, 0.15, 'sine', 0.048, i * 0.055));
      playNoiseBurst({ bufType: 'pink', dur: 0.55, delay: 0.04, filterType: 'bandpass', startFreq: 2400, endFreq: 1200, Q: 2.4, gainVal: 0.14, attack: 0.08 });
    } else if (weatherId === 'covid') {
      // Bio-alert quarantine two-tone siren
      tone(880, 0.11, 'square', 0.052, 0.00);
      tone(659.25, 0.11, 'square', 0.052, 0.12);
      tone(880, 0.11, 'square', 0.052, 0.24);
      tone(659.25, 0.15, 'square', 0.048, 0.36);
    } else if (weatherId === 'covid_rush') {
      // Urgent virus incoming klaxon (mask timing alert!)
      tone(1174.66, 0.075, 'square', 0.065, 0.00);
      tone(932.33, 0.075, 'square', 0.065, 0.085);
      tone(1174.66, 0.11, 'square', 0.070, 0.17);
    } else if (weatherId === 'hail') {
      // Crystalline falling-ice warning chime (umbrella timing alert!)
      tone(1567.98, 0.08, 'triangle', 0.062, 0.00);
      tone(1174.66, 0.08, 'triangle', 0.062, 0.085);
      tone(1760.00, 0.12, 'sine', 0.068, 0.17);
      playNoiseBurst({ bufType: 'white', dur: 0.18, delay: 0.04, filterType: 'highpass', startFreq: 3200, endFreq: 2200, gainVal: 0.06, attack: 0.02 });
    } else if (weatherId === 'clear') {
      // Gentle bright clear-sky relief chime
      tone(659.25, 0.08, 'sine', 0.040, 0.00);
      tone(880.00, 0.12, 'sine', 0.042, 0.07);
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      updateAmbientMasterGain(0.12);
      syncBgmTrack(false);
    });
  }

  function isStudioIntroBlocking() {
    return Boolean(
      studioIntroPlaying ||
      (typeof window !== 'undefined' && window.StudioIntro && typeof window.StudioIntro.isActive === 'function' && window.StudioIntro.isActive())
    );
  }

  function getBgmTrackKey(mode) {
    if (mode === 'run' || mode === 'fever') return 'game';
    if (mode === 'comp') return 'comp';
    return 'home';
  }

  function getTargetBgmVol() {
    const modeScale = bgmMode === 'fever' ? 1.12 : (bgmMode === 'comp' ? 0.62 : 1.0);
    return Math.max(0, Math.min(0.35, bgmVolume * BGM_SOFT_SCALE * modeScale));
  }

  function routeBgmThroughWebAudio(el) {
    if (!el || el._gainNode || el._mediaFailed) return;
    const c = ctx || ensure();
    if (!c || typeof c.createMediaElementSource !== 'function') return;
    try {
      const src = c.createMediaElementSource(el);
      const gain = c.createGain();
      gain.gain.value = typeof el._curLevel === 'number' ? el._curLevel : 0;
      src.connect(gain);
      gain.connect(c.destination);
      el._gainNode = gain;
      el.volume = 1;
    } catch {
      el._mediaFailed = true;
    }
  }

  function setBgmTrackLevel(el, val) {
    if (!el) return;
    const v = Math.max(0, Math.min(1, Number(val) || 0));
    el._curLevel = v;
    if (el._gainNode) {
      el.volume = 1;
      try { el._gainNode.gain.value = v; } catch {}
    } else {
      el.volume = v;
    }
  }

  function getBgmTrackLevel(el) {
    if (!el) return 0;
    return typeof el._curLevel === 'number' ? el._curLevel : el.volume;
  }

  function ensureBgmAudio(key) {
    const k = BGM_TRACK_URLS[key] ? key : 'home';
    if (bgmTracks[k]) return bgmTracks[k];
    if (typeof Audio === 'undefined') return null;
    const el = new Audio(BGM_TRACK_URLS[k]);
    el.loop = true;
    el.preload = 'auto';
    el.volume = 0;
    el._curLevel = 0;
    try { el.setAttribute('playsinline', ''); } catch {}
    bgmTracks[k] = el;
    return el;
  }

  function bindBgmAutoUnlock() {
    if (bgmUnlockBound || typeof window === 'undefined') return;
    bgmUnlockBound = true;
    const onUnlock = () => {
      bgmUnlockBound = false;
      ['pointerdown', 'touchstart', 'click', 'keydown'].forEach((ev) => {
        window.removeEventListener(ev, onUnlock, true);
      });
      syncBgmTrack(false);
    };
    ['pointerdown', 'touchstart', 'click', 'keydown'].forEach((ev) => {
      window.addEventListener(ev, onUnlock, { capture: true, passive: true });
    });
  }

  function clearBgmFadeTimer() {
    if (bgmFadeTimer) {
      clearInterval(bgmFadeTimer);
      bgmFadeTimer = null;
    }
  }

  function stopAllBgmImmediate() {
    BGM_TRACK_KEYS.forEach((k) => {
      const el = bgmTracks[k];
      if (el) {
        setBgmTrackLevel(el, 0);
        try { if (!el.paused) el.pause(); } catch {}
      }
    });
    activeBgmKey = null;
  }

  function syncBgmTrack(restartOnSwitch = false) {
    clearBgmFadeTimer();
    const isHidden = typeof document !== 'undefined' && document.hidden;
    const shouldPlay = bgmEnabled && bgmStarted && bgmVolume > 0 && !isStudioIntroBlocking() && !isHidden;

    if (!shouldPlay) {
      if (isHidden) {
        stopAllBgmImmediate();
        return;
      }
      const startVols = {};
      let maxStart = 0;
      BGM_TRACK_KEYS.forEach((k) => {
        const lv = getBgmTrackLevel(bgmTracks[k]);
        startVols[k] = lv;
        if (lv > maxStart) maxStart = lv;
      });
      if (maxStart <= 0.002) {
        stopAllBgmImmediate();
        return;
      }
      let step = 0;
      const steps = 10;
      bgmFadeTimer = setInterval(() => {
        step += 1;
        const t = Math.min(1, step / steps);
        BGM_TRACK_KEYS.forEach((k) => {
          setBgmTrackLevel(bgmTracks[k], Math.max(0, startVols[k] * (1 - t)));
        });
        if (step >= steps) {
          clearBgmFadeTimer();
          stopAllBgmImmediate();
        }
      }, 30);
      return;
    }

    const wantKey = getBgmTrackKey(bgmMode);
    const otherKeys = BGM_TRACK_KEYS.filter((k) => k !== wantKey);
    const wantEl = ensureBgmAudio(wantKey);
    const targetVol = getTargetBgmVol();

    if (wantEl) {
      routeBgmThroughWebAudio(wantEl);
      if (restartOnSwitch && activeBgmKey !== wantKey && wantKey === 'game') {
        try { wantEl.currentTime = 0; } catch {}
      }
      if (wantEl.paused) {
        try {
          const p = wantEl.play();
          if (p && typeof p.catch === 'function') {
            p.catch(() => bindBgmAutoUnlock());
          }
        } catch {
          bindBgmAutoUnlock();
        }
      }
    }

    const startWant = getBgmTrackLevel(wantEl);
    const startOthers = {};
    let anyOtherPlaying = false;
    otherKeys.forEach((ok) => {
      const oEl = bgmTracks[ok];
      if (oEl) {
        routeBgmThroughWebAudio(oEl);
        const lv = getBgmTrackLevel(oEl);
        startOthers[ok] = lv;
        if (!oEl.paused || lv > 0.002) anyOtherPlaying = true;
      } else {
        startOthers[ok] = 0;
      }
    });

    const needFade = (wantEl && Math.abs(startWant - targetVol) > 0.004) || anyOtherPlaying;
    activeBgmKey = wantKey;

    if (!needFade) {
      setBgmTrackLevel(wantEl, targetVol);
      otherKeys.forEach((ok) => {
        const oEl = bgmTracks[ok];
        if (oEl) {
          setBgmTrackLevel(oEl, 0);
          try { if (!oEl.paused) oEl.pause(); } catch {}
        }
      });
      return;
    }

    let step = 0;
    const steps = wantKey === 'comp' ? 18 : 12; // gentle ~540ms fade-in for calm comp lobby BGM
    bgmFadeTimer = setInterval(() => {
      step += 1;
      const t = Math.min(1, step / steps);
      if (wantEl) setBgmTrackLevel(wantEl, startWant + (targetVol - startWant) * t);
      otherKeys.forEach((ok) => {
        const oEl = bgmTracks[ok];
        if (oEl) setBgmTrackLevel(oEl, Math.max(0, startOthers[ok] * (1 - t)));
      });
      if (step >= steps) {
        clearBgmFadeTimer();
        setBgmTrackLevel(wantEl, targetVol);
        otherKeys.forEach((ok) => {
          const oEl = bgmTracks[ok];
          if (oEl) {
            setBgmTrackLevel(oEl, 0);
            try { if (!oEl.paused) oEl.pause(); } catch {}
          }
        });
      }
    }, 30);
  }

  function syncAmbientAfterSettingsChange() {
    if (!sfxEnabled || sfxVolume <= 0) {
      updateAmbientMasterGain(0.12);
    } else if (desiredWeather !== 'clear' && !ambientPaused) {
      if (!activeLayer) startWeatherAmbientLayer(desiredWeather);
      else updateAmbientMasterGain(0.14);
    } else {
      updateAmbientMasterGain(0.14);
    }
  }

  let studioWavUrl = null;
  let studioHtmlAudio = null;
  let studioHtmlPlaying = false;
  let studioWavWanted = false;
  let studioWavReqId = 0;

  function buildStudioIntroWavUrl() {
    if (studioWavUrl !== null) return studioWavUrl;
    if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
      studioWavUrl = '';
      return '';
    }
    try {
      const sr = 22050;
      const total = Math.round(sr * 5.45);
      const mix = new Float32Array(total);
      let seed = 0x13572468;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) | 0;
        return ((seed >>> 16) / 32768) - 1;
      };

      const addOsc = (wave, fStart, fEnd, tAt, dur, amp, attFrac = 0.12) => {
        const i0 = Math.max(0, Math.floor(tAt * sr));
        const i1 = Math.min(total, Math.floor((tAt + dur) * sr));
        const len = Math.max(1, i1 - i0);
        const attSamples = Math.max(1, Math.min(Math.floor(0.025 * sr), Math.floor(len * attFrac)));
        let phase = 0;
        for (let i = i0; i < i1; i++) {
          const u = (i - i0) / len;
          const f = fEnd && fEnd !== fStart ? fStart * Math.pow(fEnd / fStart, u) : fStart;
          phase += f / sr;
          phase -= Math.floor(phase);
          const val = wave === 'triangle'
            ? (1 - 4 * Math.abs(phase - 0.5))
            : Math.sin(phase * Math.PI * 2);
          const k = i - i0;
          const env = k < attSamples
            ? (k / attSamples)
            : Math.exp(-5.2 * ((k - attSamples) / Math.max(1, len - attSamples)));
          mix[i] += val * amp * env;
        }
      };

      const addFilteredNoise = (tAt, dur, cutoffStart, cutoffEnd, amp, attSec) => {
        const i0 = Math.max(0, Math.floor(tAt * sr));
        const i1 = Math.min(total, Math.floor((tAt + dur) * sr));
        const len = Math.max(1, i1 - i0);
        const attSamples = Math.max(1, Math.min(len, Math.floor(attSec * sr)));
        let lp = 0;
        let hp = 0;
        for (let i = i0; i < i1; i++) {
          const u = (i - i0) / len;
          const cf = Math.min(sr * 0.42, cutoffStart * Math.pow(cutoffEnd / Math.max(40, cutoffStart), u));
          const a = Math.min(0.85, (2 * Math.PI * cf) / sr);
          const wn = nextRand();
          lp += a * (wn - lp);
          hp += 0.08 * (lp - hp);
          const bp = lp - hp;
          const k = i - i0;
          const env = k < attSamples
            ? (k / attSamples)
            : Math.exp(-4.6 * ((k - attSamples) / Math.max(1, len - attSamples)));
          mix[i] += bp * amp * env;
        }
      };

      // 1. Mark Circular Ring Sweep & Elastic Pop-In (0.15s -> 0.85s)
      addFilteredNoise(0.15, 0.58, 380, 2800, 0.14, 0.36);
      addOsc('sine', 330, 659.25, 0.16, 0.55, 0.068, 0.25);

      // 2. Soft Lavender Shockwave Landing Thump (0.70s)
      addOsc('sine', 165, 62, 0.70, 0.42, 0.24, 0.04);
      addOsc('triangle', 329.63, 493.88, 0.70, 0.26, 0.085, 0.06);
      addFilteredNoise(0.70, 0.28, 1200, 320, 0.14, 0.01);

      // 3. Top-Right 4-Point Star Flare Crystal Twinkle (0.95s -> 1.35s)
      const starNotes = [
        [1318.51, 0.95, 0.68, 0.072],
        [1975.53, 1.00, 0.62, 0.058],
        [2637.02, 1.04, 0.58, 0.048],
        [2959.96, 1.09, 0.52, 0.036]
      ];
      starNotes.forEach(([fq, t0, d, a]) => {
        addOsc('sine', fq, fq, t0, d, a, 0.03);
        addOsc('sine', fq * 2.0, fq * 2.0, t0, d * 0.42, a * 0.24, 0.03);
      });
      addFilteredNoise(0.95, 0.34, 3400, 5600, 0.06, 0.04);

      // 4. "Y-A-G-U-N" 5 Bouncy Ascending Marimba/Celesta Drops (1.26s, +0.085s each)
      const letterNotes = [659.25, 739.99, 830.61, 987.77, 1318.51];
      letterNotes.forEach((fq, idx) => {
        const t0 = 1.26 + idx * 0.085;
        const isLast = idx === letterNotes.length - 1;
        addOsc('triangle', fq * 0.94, fq, t0, isLast ? 0.85 : 0.42, isLast ? 0.125 : 0.092, 0.04);
        addOsc('sine', fq * 2, fq * 2, t0, isLast ? 0.62 : 0.28, isLast ? 0.048 : 0.032, 0.03);
        addOsc('sine', fq * 0.5, fq * 0.5, t0, 0.16, 0.048, 0.05);
      });

      // 5. "STUDIO" Spread Ribbon Whoosh + Dreamy Pastel Emaj9 Pad (1.85s -> 5.35s)
      addFilteredNoise(1.85, 0.62, 680, 3200, 0.095, 0.26);
      [164.81, 246.94, 311.13, 369.99, 415.30, 493.88].forEach((fq) => {
        const i0 = Math.floor(1.82 * sr);
        const i1 = Math.min(total, Math.floor(5.32 * sr));
        const att = Math.floor(0.75 * sr);
        const relStart = i1 - Math.floor(0.85 * sr);
        let ph1 = 0;
        let ph2 = 0;
        const df = fq / 240;
        for (let i = i0; i < i1; i++) {
          ph1 += (fq - df) / sr;
          ph1 -= Math.floor(ph1);
          ph2 += (fq + df) / sr;
          ph2 -= Math.floor(ph2);
          const v = Math.sin(ph1 * Math.PI * 2) * 0.65 + (1 - 4 * Math.abs(ph2 - 0.5)) * 0.35;
          let env = 1;
          if (i - i0 < att) env = (i - i0) / att;
          else if (i > relStart) env = Math.max(0, (i1 - i) / (i1 - relStart));
          mix[i] += v * 0.022 * env;
        }
      });

      // 6. Diagonal Pastel Gloss Sweep (2.30s) & Wordmark Shimmer Glissando (2.45s -> 3.15s)
      addFilteredNoise(2.30, 0.65, 2800, 5800, 0.055, 0.24);
      [987.77, 1244.51, 1318.51, 1661.22, 1975.53, 2637.02].forEach((fq, idx) => {
        const t0 = 2.38 + idx * 0.09;
        addOsc('sine', fq, fq, t0, 0.95, 0.038, 0.08);
      });

      const buf = new ArrayBuffer(44 + total * 2);
      const view = new DataView(buf);
      const writeStr = (off, s) => {
        for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
      };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + total * 2, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, sr, true);
      view.setUint32(28, sr * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, 'data');
      view.setUint32(40, total * 2, true);

      const fadeStartSample = Math.floor(4.60 * sr);
      const fadeEndSample = Math.floor(5.38 * sr);
      for (let i = 0; i < total; i++) {
        let g = 1;
        if (i >= fadeStartSample) {
          g = Math.max(0, 1 - (i - fadeStartSample) / Math.max(1, fadeEndSample - fadeStartSample));
        }
        const s = Math.tanh(mix[i] * g * 1.1);
        view.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(s * 32767))), true);
      }
      const blob = new Blob([buf], { type: 'audio/wav' });
      studioWavUrl = URL.createObjectURL(blob);
      return studioWavUrl;
    } catch {
      studioWavUrl = '';
      return '';
    }
  }

  function ensureStudioHtmlAudio() {
    if (studioHtmlAudio) return studioHtmlAudio;
    if (typeof Audio === 'undefined') return null;
    const url = buildStudioIntroWavUrl();
    if (!url) return null;
    const el = new Audio(url);
    el.preload = 'auto';
    try { el.setAttribute('playsinline', ''); } catch {}
    el.addEventListener('ended', () => {
      studioHtmlPlaying = false;
      if (!activeStudioStop) studioIntroPlaying = false;
    });
    studioHtmlAudio = el;
    return el;
  }

  function stopStudioHtmlAudio() {
    studioWavWanted = false;
    studioWavReqId += 1;
    studioHtmlPlaying = false;
    if (studioHtmlAudio) {
      try { studioHtmlAudio.pause(); } catch {}
      try { studioHtmlAudio.currentTime = 0; } catch {}
    }
    if (!activeStudioStop) studioIntroPlaying = false;
  }

  return {
    applySettings(opts = {}) {
      if (typeof opts.sfxOn === 'boolean') sfxEnabled = opts.sfxOn;
      if (typeof opts.bgmOn === 'boolean') bgmEnabled = opts.bgmOn;
      if (typeof opts.sfxVol === 'number') sfxVolume = Math.max(0, Math.min(1, opts.sfxVol));
      if (typeof opts.bgmVol === 'number') bgmVolume = Math.max(0, Math.min(1, opts.bgmVol));
      syncBgmTrack(false);
      syncAmbientAfterSettingsChange();
    },
    getSettings() {
      return { sfxOn: sfxEnabled, bgmOn: bgmEnabled, sfxVol: sfxVolume, bgmVol: bgmVolume };
    },
    toggle() {
      const next = !(sfxEnabled || bgmEnabled);
      sfxEnabled = next;
      bgmEnabled = next;
      syncBgmTrack(false);
      syncAmbientAfterSettingsChange();
      return next;
    },
    toggleSfx() {
      sfxEnabled = !sfxEnabled;
      syncAmbientAfterSettingsChange();
      return sfxEnabled;
    },
    toggleBgm() {
      bgmEnabled = !bgmEnabled;
      if (bgmEnabled) ensure();
      syncBgmTrack(false);
      return bgmEnabled;
    },
    setBgmMode(mode) {
      const target = (mode === 'run' || mode === 'fever' || mode === 'comp') ? mode : 'menu';
      const prevKey = getBgmTrackKey(bgmMode);
      const nextKey = getBgmTrackKey(target);
      const changed = bgmMode !== target;
      bgmMode = target;
      if (bgmStarted && (changed || activeBgmKey !== nextKey || !bgmTracks[nextKey] || bgmTracks[nextKey].paused)) {
        syncBgmTrack(prevKey !== nextKey);
      }
    },
    startBgm() {
      bgmStarted = true;
      ensure();
      syncBgmTrack(false);
    },
    stopBgm() {
      bgmStarted = false;
      syncBgmTrack(false);
    },
    isEnabled() {
      return sfxEnabled || bgmEnabled;
    },
    setWeatherAmbient,
    setAmbientPaused,
    playWeatherCue,
    umbrellaToggle(isOn) {
      if (isOn) {
        // Crisp umbrella open fabric pop + whoosh!
        playNoiseBurst({ bufType: 'pink', dur: 0.14, filterType: 'bandpass', startFreq: 650, endFreq: 1950, Q: 1.4, gainVal: 0.14, attack: 0.015 });
        slideTone(320, 760, 0.09, 'triangle', 0.055);
      } else {
        playNoiseBurst({ bufType: 'pink', dur: 0.11, filterType: 'bandpass', startFreq: 1500, endFreq: 520, Q: 1.4, gainVal: 0.11, attack: 0.012 });
        slideTone(620, 290, 0.075, 'triangle', 0.045);
      }
    },
    maskToggle(isOn) {
      if (isOn) {
        // Soft clean KF94 mask fit puff + lock chime
        playNoiseBurst({ bufType: 'white', dur: 0.10, filterType: 'bandpass', startFreq: 1600, endFreq: 2600, Q: 1.8, gainVal: 0.06, attack: 0.015 });
        tone(740, 0.055, 'sine', 0.05, 0);
        tone(1046, 0.065, 'sine', 0.045, 0.035);
      } else {
        slideTone(680, 420, 0.065, 'sine', 0.042);
      }
    },
    virusCharge() {
      // Menacing fast dash whoosh as the virus rockets toward the player!
      playNoiseBurst({ bufType: 'pink', dur: 0.32, filterType: 'bandpass', startFreq: 380, endFreq: 1450, Q: 3.0, gainVal: 0.17, attack: 0.03 });
      slideTone(520, 240, 0.24, 'sawtooth', 0.055);
    },
    hailDrop() {
      slideTone(1320, 420, 0.26, 'triangle', 0.062);
      playNoiseBurst({ bufType: 'white', dur: 0.24, filterType: 'bandpass', startFreq: 2600, endFreq: 1400, Q: 2.2, gainVal: 0.12, attack: 0.02 });
    },
    hailBlock() {
      // Crisp icy clink off umbrella canopy!
      tone(1480, 0.055, 'triangle', 0.072, 0.00);
      tone(2093, 0.09, 'sine', 0.062, 0.035);
      playNoiseBurst({ bufType: 'white', dur: 0.09, filterType: 'highpass', startFreq: 2800, endFreq: 4200, gainVal: 0.075, attack: 0.008 });
    },
    typhoonSuctionSwallow(variant = 0) {
      // Soft upward whoosh as a spiraling obstacle gets swallowed into the vortex mouth
      const p = 0.88 + (Math.abs(variant) % 1) * 0.28;
      slideTone(260 * p, 640 * p, 0.11, 'sine', 0.038);
      playNoiseBurst({ bufType: 'pink', dur: 0.10, filterType: 'bandpass', startFreq: 680 * p, endFreq: 1680 * p, Q: 2.1, gainVal: 0.052, attack: 0.012 });
    },
    typhoonEject() {
      // Rising updraft launch burst as the typhoon spits obstacles skyward!
      playNoiseBurst({ bufType: 'pink', dur: 0.56, filterType: 'bandpass', startFreq: 280, endFreq: 2150, Q: 2.0, gainVal: 0.20, attack: 0.045 });
      slideTone(190, 680, 0.34, 'triangle', 0.075);
      slideTone(340, 960, 0.28, 'sine', 0.052, 0.08);
    },
    typhoonDropImpact(variant = 0) {
      // Punchy ground crash thud + debris crunch when a falling obstacle hits the road!
      const p = 0.90 + (Math.abs(variant) % 1) * 0.22;
      slideTone(158 * p, 42 * p, 0.145, 'triangle', 0.135);
      slideTone(96 * p, 34 * p, 0.115, 'sine', 0.125);
      playNoiseBurst({ bufType: 'pink', dur: 0.135, filterType: 'bandpass', startFreq: 940 * p, endFreq: 240 * p, Q: 1.45, gainVal: 0.175, attack: 0.004 });
      playNoiseBurst({ bufType: 'white', dur: 0.085, filterType: 'highpass', startFreq: 1850, endFreq: 900, gainVal: 0.062, attack: 0.006, delay: 0.014 });
    },
    click() { tone(700, 0.04, 'triangle', 0.055); },
    buy() {
      tone(880, 0.055, 'triangle', 0.065, 0);
      tone(1174, 0.09, 'triangle', 0.065, 0.055);
    },
    jump() { slideTone(305, 650, 0.105, 'triangle', 0.068); },
    doubleJump() { slideTone(480, 980, 0.115, 'triangle', 0.072); },
    slide() { slideTone(340, 145, 0.075, 'sine', 0.058); },
    fastFall() { slideTone(520, 180, 0.07, 'triangle', 0.048); },
    land() { tone(138, 0.045, 'sine', 0.036, 0); },
    coin(streak = 0) {
      const mult = Math.min(1.5, 1 + Math.min(6, Math.max(0, streak)) * 0.08);
      tone(1046 * mult, 0.048, 'triangle', 0.052, 0);
      tone(1396 * mult, 0.058, 'triangle', 0.046, 0.038);
    },
    bigCoin() {
      tone(987, 0.06, 'triangle', 0.065, 0);
      tone(1318, 0.06, 'triangle', 0.065, 0.05);
      tone(1568, 0.1, 'triangle', 0.065, 0.1);
    },
    heal() {
      tone(587, 0.07, 'sine', 0.075, 0);
      tone(880, 0.08, 'sine', 0.075, 0.06);
      tone(1174, 0.11, 'sine', 0.075, 0.12);
    },
    guard() {
      tone(900, 0.07, 'triangle', 0.075, 0);
      tone(1350, 0.1, 'triangle', 0.065, 0.05);
    },
    magnet() {
      slideTone(420, 960, 0.14, 'sine', 0.07);
      tone(1244, 0.09, 'triangle', 0.055, 0.09);
    },
    shieldUp() {
      tone(523, 0.07, 'sine', 0.07, 0);
      tone(784, 0.09, 'sine', 0.07, 0.06);
      tone(1046, 0.13, 'triangle', 0.07, 0.12);
    },
    speedBoost() {
      slideTone(340, 1180, 0.18, 'sawtooth', 0.055);
      tone(1318, 0.12, 'triangle', 0.07, 0.12);
    },
    norway() {
      [659, 880, 1174, 1318].forEach((f, i) => tone(f, 0.09, 'sine', 0.065, i * 0.055));
    },
    hit() {
      tone(190, 0.11, 'sawtooth', 0.085, 0);
      tone(110, 0.14, 'square', 0.075, 0.06);
    },
    seasonUp() {
      tone(523, 0.08, 'triangle', 0.065, 0);
      tone(659, 0.09, 'triangle', 0.065, 0.08);
      tone(784, 0.12, 'triangle', 0.065, 0.16);
    },
    yearUp() {
      [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.12, 'triangle', 0.075, i * 0.085));
    },
    trophyTick(dir = 1, ratio = 0.5) {
      const r = Math.max(0, Math.min(1, ratio));
      if (dir >= 0) {
        const freq = 620 + r * 540;
        tone(freq, 0.042, 'triangle', 0.046, 0);
      } else {
        const freq = 470 - r * 195;
        tone(freq, 0.048, 'sine', 0.042, 0);
      }
    },
    tierPromote() {
      // Dramatic Overwatch-style impact + triumphant rising brass/chime fanfare!
      slideTone(220, 78, 0.24, 'triangle', 0.11);
      playNoiseBurst({ bufType: 'white', dur: 0.22, filterType: 'bandpass', startFreq: 1400, endFreq: 3600, Q: 0.9, gainVal: 0.12, attack: 0.01 });
      const notes = [
        [523.25, 0.02, 0.14, 'triangle', 0.085],
        [659.25, 0.10, 0.14, 'triangle', 0.085],
        [783.99, 0.18, 0.15, 'triangle', 0.09],
        [987.77, 0.27, 0.16, 'triangle', 0.09],
        [1046.5, 0.36, 0.48, 'triangle', 0.105],
        [523.25, 0.36, 0.48, 'sine',     0.07],
        [783.99, 0.36, 0.48, 'sine',     0.065],
        [1318.5, 0.42, 0.40, 'sine',     0.06],
        [1567.9, 0.50, 0.35, 'triangle', 0.05]
      ];
      notes.forEach(([f, d, dur, t, g]) => tone(f, dur, t, g, d));
    },
    tierDemote() {
      [440, 392, 330, 262].forEach((f, i) => tone(f, 0.13, 'sawtooth', 0.052, i * 0.095));
    },
    introJingle() {
      const melody = [
        [523.25, 0.00, 0.13, 'triangle', 0.08],
        [659.25, 0.11, 0.13, 'triangle', 0.08],
        [783.99, 0.22, 0.13, 'triangle', 0.085],
        [987.77, 0.33, 0.15, 'triangle', 0.08],
        [1046.5, 0.46, 0.38, 'triangle', 0.095],
        [523.25, 0.46, 0.38, 'sine',     0.06],
        [783.99, 0.46, 0.38, 'sine',     0.055],
        [1318.5, 0.56, 0.28, 'sine',     0.05]
      ];
      melody.forEach(([f, d, dur, t, g]) => tone(f, dur, t, g, d));
    },
    fail() {
      [392, 349, 311, 246].forEach((f, i) => tone(f, 0.15, 'sawtooth', 0.06, i * 0.11));
    },
    umbrellaBreak() {
      playNoiseBurst({ bufType: 'pink', dur: 0.22, filterType: 'bandpass', startFreq: 1600, endFreq: 340, Q: 1.5, gainVal: 0.18, attack: 0.01 });
      tone(440, 0.06, 'sawtooth', 0.085, 0);
      tone(220, 0.14, 'sawtooth', 0.085, 0.06);
      tone(140, 0.16, 'square', 0.075, 0.14);
    },
    splash() {
      playNoiseBurst({ bufType: 'pink', dur: 0.36, filterType: 'bandpass', startFreq: 1650, endFreq: 380, Q: 0.85, gainVal: 0.22, attack: 0.012 });
      slideTone(260, 110, 0.18, 'sawtooth', 0.068);
    },
    acChime() {
      tone(880, 0.11, 'sine', 0.075, 0);
      tone(659.25, 0.18, 'sine', 0.075, 0.11);
    },
    fakeAlert() {
      tone(740, 0.09, 'square', 0.065, 0);
      tone(587, 0.12, 'square', 0.065, 0.10);
    },
    dodge() {
      slideTone(540, 820, 0.07, 'sine', 0.042);
    },
    thunder() {
      playThunderRumble(true);
    },
    feverStart() {
      [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.11, 'triangle', 0.075, i * 0.06));
    },
    levelUp() {
      [587, 740, 880, 1174].forEach((f, i) => tone(f, 0.11, 'triangle', 0.08, i * 0.07));
    },
    reward() {
      tone(880, 0.07, 'triangle', 0.075, 0);
      tone(1174, 0.08, 'triangle', 0.075, 0.06);
      tone(1568, 0.14, 'triangle', 0.08, 0.12);
    },
    chestShake() {
      tone(220, 0.055, 'triangle', 0.075, 0);
      tone(330, 0.05, 'sine', 0.055, 0.035);
    },
    chestOpen() {
      slideTone(340, 1280, 0.22, 'triangle', 0.08);
      [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.13, 'triangle', 0.075, 0.12 + i * 0.055));
    },
    chestJackpot() {
      slideTone(420, 1680, 0.26, 'triangle', 0.085);
      [523, 659, 784, 1046, 1318, 1568, 2093].forEach((f, i) => tone(f, 0.16, 'triangle', 0.085, i * 0.055 + 0.1));
    },
    gachaStagePop(rarity = 'rare') {
      // Crisp celestial temple podium reveal chime for Rare / Epic skins
      const isEpic = rarity === 'epic';
      playNoiseBurst({
        bufType: 'pink',
        dur: isEpic ? 0.28 : 0.20,
        filterType: 'bandpass',
        startFreq: isEpic ? 1200 : 900,
        endFreq: isEpic ? 3400 : 2400,
        Q: 1.4,
        gainVal: isEpic ? 0.11 : 0.085,
        attack: 0.015
      });
      const notes = isEpic
        ? [[523.25, 0.0, 0.22], [659.25, 0.05, 0.22], [783.99, 0.10, 0.26], [1046.5, 0.16, 0.34]]
        : [[523.25, 0.0, 0.18], [659.25, 0.05, 0.20], [783.99, 0.11, 0.26]];
      notes.forEach(([f, d, dur]) => {
        tone(f, dur, 'triangle', isEpic ? 0.075 : 0.062, d);
        tone(f * 2, dur * 0.7, 'sine', 0.025, d + 0.02);
      });
    },
    gachaLightningCrack(isMythic = false) {
      // High-voltage crisp electric arc snap + sub-bass discharge
      playNoiseBurst({
        bufType: 'white',
        dur: isMythic ? 0.18 : 0.13,
        filterType: 'bandpass',
        startFreq: isMythic ? 4600 : 3800,
        endFreq: 950,
        Q: 1.4,
        gainVal: isMythic ? 0.22 : 0.17,
        attack: 0.004
      });
      slideTone(isMythic ? 2400 : 1900, isMythic ? 320 : 280, 0.11, 'sawtooth', isMythic ? 0.055 : 0.042, 0);
      slideTone(isMythic ? 150 : 125, 38, 0.28, 'sine', isMythic ? 0.16 : 0.12, 0.01);
    },
    skinRevealCharge(isMythic = false) {
      // Deep gravity-well energy gathering buildup (2.15s Legendary / 2.75s Mythic) before detonation!
      const totalDur = isMythic ? 2.72 : 2.12;
      // 1. Sub-bass gravitational vortex drone rising steadily into immense tension
      slideTone(isMythic ? 44 : 52, isMythic ? 118 : 98, totalDur * 0.88, 'sine', isMythic ? 0.17 : 0.14, 0);
      slideTone(isMythic ? 66 : 78, isMythic ? 280 : 230, totalDur * 0.90, 'triangle', isMythic ? 0.082 : 0.068, 0.06);
      slideTone(isMythic ? 92 : 112, isMythic ? 520 : 410, totalDur * 0.86, 'sawtooth', isMythic ? 0.036 : 0.028, 0.25);

      // 2. Swirling atmospheric wind & plasma inflow whoosh (2 layered swells)
      playNoiseBurst({
        bufType: 'pink',
        dur: totalDur * 0.62,
        delay: 0.04,
        filterType: 'bandpass',
        startFreq: 180,
        midFreq: isMythic ? 920 : 760,
        endFreq: isMythic ? 2100 : 1650,
        Q: 2.1,
        gainVal: isMythic ? 0.14 : 0.11,
        attack: totalDur * 0.34
      });
      playNoiseBurst({
        bufType: 'pink',
        dur: totalDur * 0.44,
        delay: totalDur * 0.46,
        filterType: 'bandpass',
        startFreq: isMythic ? 680 : 540,
        midFreq: isMythic ? 2600 : 2100,
        endFreq: isMythic ? 4800 : 3800,
        Q: 2.4,
        gainVal: isMythic ? 0.17 : 0.13,
        attack: totalDur * 0.28
      });

      // 3. Slow heartbeat-like energy implosion pulses accelerating toward singularity
      const pulseTimes = isMythic
        ? [0.18, 0.72, 1.22, 1.66, 2.02, 2.30]
        : [0.16, 0.64, 1.08, 1.46, 1.76];
      pulseTimes.forEach((pt, idx) => {
        const prog = idx / Math.max(1, pulseTimes.length - 1);
        slideTone(135 + prog * 110, 56 + prog * 30, 0.24, 'sine', 0.07 + prog * 0.06, pt);
        // Subtle crisp static electric filament crackle
        playNoiseBurst({
          bufType: 'white',
          dur: 0.045 + prog * 0.03,
          delay: pt + 0.04,
          filterType: 'highpass',
          startFreq: 2800 + prog * 1800,
          endFreq: 5200,
          Q: 1.2,
          gainVal: 0.045 + prog * 0.06,
          attack: 0.004
        });
      });

      // 4. Slow celestial harmonic gathering chimes climbing in pitch
      const shimmer = isMythic
        ? [293.66, 369.99, 440.0, 554.37, 659.25, 880.0, 1108.73, 1318.51, 1760.0]
        : [329.63, 440.0, 554.37, 659.25, 880.0, 1108.73, 1318.51];
      shimmer.forEach((f, i) => {
        const d = 0.14 + (i / shimmer.length) * (totalDur * 0.76);
        tone(f, 0.42, 'sine', 0.032 + (i / shimmer.length) * 0.032, d);
        tone(f * 2, 0.26, 'triangle', 0.015 + (i / shimmer.length) * 0.016, d + 0.02);
      });

      // 5. Final vacuum inhale high-crystal convergence shimmer right before impact
      const vacAt = totalDur - 0.26;
      slideTone(isMythic ? 880 : 740, isMythic ? 2480 : 1960, 0.24, 'sine', isMythic ? 0.075 : 0.058, vacAt);
    },
    skinRevealDrop(isMythic = false) {
      // Colossal Orbital Laser + Multi-Bolt Lightning Thunderclap + Royal Fanfare
      slideTone(isMythic ? 220 : 175, 36, 0.52, 'sine', 0.24, 0);
      slideTone(isMythic ? 3100 : 2400, 160, 0.18, 'sawtooth', 0.068, 0);
      // Sharp lightning bolt crack + rolling deep thunder
      playNoiseBurst({
        bufType: 'white',
        dur: 0.24,
        filterType: 'bandpass',
        startFreq: 4800,
        endFreq: 920,
        Q: 1.0,
        gainVal: isMythic ? 0.26 : 0.20,
        attack: 0.004
      });
      playNoiseBurst({
        bufType: 'brown',
        dur: isMythic ? 1.15 : 0.85,
        delay: 0.04,
        filterType: 'lowpass',
        startFreq: 340,
        endFreq: 64,
        Q: 0.85,
        gainVal: isMythic ? 0.28 : 0.22,
        attack: 0.025
      });
      // Secondary restrike snap
      playNoiseBurst({
        bufType: 'white',
        dur: 0.14,
        delay: 0.14,
        filterType: 'highpass',
        startFreq: 2600,
        endFreq: 5600,
        Q: 0.9,
        gainVal: isMythic ? 0.18 : 0.13,
        attack: 0.004
      });
      if (isMythic) {
        const mythicFanfare = [
          [261.63, 0.02, 0.62, 'sawtooth', 0.044],
          [392.00, 0.02, 0.62, 'triangle', 0.074],
          [523.25, 0.04, 0.44, 'triangle', 0.092],
          [659.25, 0.11, 0.40, 'triangle', 0.092],
          [783.99, 0.18, 0.42, 'triangle', 0.096],
          [987.77, 0.25, 0.44, 'triangle', 0.092],
          [1046.5, 0.33, 0.72, 'triangle', 0.11],
          [523.25, 0.33, 0.72, 'sine',     0.078],
          [783.99, 0.33, 0.72, 'sine',     0.072],
          [1318.5, 0.40, 0.56, 'sine',     0.072],
          [1567.9, 0.48, 0.52, 'triangle', 0.064],
          [2093.0, 0.56, 0.48, 'sine',     0.056]
        ];
        mythicFanfare.forEach(([f, d, dur, t, g]) => tone(f, dur, t, g, d));
      } else {
        const legFanfare = [
          [293.66, 0.02, 0.52, 'sawtooth', 0.042],
          [440.00, 0.02, 0.52, 'triangle', 0.074],
          [587.33, 0.04, 0.34, 'triangle', 0.088],
          [739.99, 0.12, 0.34, 'triangle', 0.09],
          [880.00, 0.20, 0.38, 'triangle', 0.094],
          [1174.66, 0.30, 0.60, 'triangle', 0.105],
          [587.33, 0.30, 0.60, 'sine',     0.072],
          [880.00, 0.30, 0.60, 'sine',     0.064],
          [1479.98, 0.38, 0.46, 'sine',    0.062],
          [1760.00, 0.46, 0.40, 'triangle', 0.05]
        ];
        legFanfare.forEach(([f, d, dur, t, g]) => tone(f, dur, t, g, d));
      }
    },
    compVsIntro() {
      // Brawl-style diagonal curtain whoosh + heavy VS impact slam + comic brass power fifth
      playNoiseBurst({ bufType: 'pink', dur: 0.34, filterType: 'bandpass', startFreq: 340, midFreq: 1650, endFreq: 900, Q: 1.4, gainVal: 0.18, attack: 0.12 });
      slideTone(210, 560, 0.28, 'triangle', 0.055, 0.02);
      // Impact at 0.34s
      slideTone(148, 46, 0.36, 'sine', 0.18, 0.34);
      playNoiseBurst({ bufType: 'pink', dur: 0.24, delay: 0.34, filterType: 'lowpass', startFreq: 1800, endFreq: 260, Q: 0.9, gainVal: 0.24, attack: 0.008 });
      [293.66, 440.0, 587.33, 880.0].forEach((f, i) => {
        tone(f, 0.32, i < 2 ? 'sawtooth' : 'triangle', i < 2 ? 0.048 : 0.068, 0.35 + i * 0.018);
      });
    },
    compStartGo() {
      // Punchy Brawl-style READY / curtain tear swoosh
      playNoiseBurst({ bufType: 'white', dur: 0.24, filterType: 'bandpass', startFreq: 1000, endFreq: 3200, Q: 1.2, gainVal: 0.13, attack: 0.015 });
      [
        [523.25, 0.00, 0.11, 'triangle', 0.08],
        [659.25, 0.07, 0.11, 'triangle', 0.08],
        [783.99, 0.14, 0.16, 'triangle', 0.085]
      ].forEach(([f, d, dur, t, g]) => tone(f, dur, t, g, d));
    },
    countdownTick(num = 3) {
      // Crisp arcade 3 -> 2 -> 1 escalating beat
      const freq = num === 1 ? 783.99 : (num === 2 ? 659.25 : 587.33);
      tone(freq, 0.14, 'triangle', 0.095, 0);
      tone(freq * 0.5, 0.11, 'sine', 0.065, 0);
      playNoiseBurst({ bufType: 'white', dur: 0.04, filterType: 'highpass', startFreq: 2400, endFreq: 1800, Q: 1.0, gainVal: 0.055, attack: 0.003 });
    },
    countdownGo() {
      // Energetic GO! takeoff fanfare
      playNoiseBurst({ bufType: 'white', dur: 0.22, filterType: 'bandpass', startFreq: 1200, endFreq: 3800, Q: 1.1, gainVal: 0.14, attack: 0.01 });
      [
        [523.25, 0.00, 0.26, 'sawtooth', 0.045],
        [783.99, 0.00, 0.26, 'triangle', 0.08],
        [1046.5, 0.00, 0.34, 'triangle', 0.105],
        [1318.5, 0.06, 0.28, 'sine',     0.072]
      ].forEach(([f, d, dur, t, g]) => tone(f, dur, t, g, d));
    },
    compMatchFinish(outcome = 'win', isKo = false) {
      if (isKo) {
        // Dramatic KO impact thump + crisp referee whistle flourish
        slideTone(160, 48, 0.32, 'sine', 0.18, 0);
        playNoiseBurst({ bufType: 'pink', dur: 0.24, filterType: 'lowpass', startFreq: 1900, endFreq: 300, Q: 1.0, gainVal: 0.22, attack: 0.006 });
      }
      const d0 = isKo ? 0.14 : 0.02;
      if (outcome === 'win') {
        [
          [523.25, d0 + 0.00, 0.13, 'triangle', 0.085],
          [659.25, d0 + 0.09, 0.13, 'triangle', 0.085],
          [783.99, d0 + 0.18, 0.15, 'triangle', 0.092],
          [1046.5, d0 + 0.28, 0.44, 'triangle', 0.105],
          [783.99, d0 + 0.28, 0.42, 'sine',     0.065],
          [1318.5, d0 + 0.36, 0.36, 'sine',     0.062]
        ].forEach(([f, d, dur, t, g]) => tone(f, dur, t, g, d));
      } else if (outcome === 'loss') {
        slideTone(135, 52, 0.34, 'sine', 0.14, 0);
        [
          [392.0,  d0 + 0.00, 0.16, 'sawtooth', 0.055],
          [349.23, d0 + 0.13, 0.16, 'sawtooth', 0.055],
          [311.13, d0 + 0.26, 0.18, 'sawtooth', 0.058],
          [261.63, d0 + 0.40, 0.38, 'triangle', 0.08]
        ].forEach(([f, d, dur, t, g]) => tone(f, dur, t, g, d));
      } else if (outcome === 'draw') {
        [
          [587.33, d0 + 0.00, 0.13, 'triangle', 0.075],
          [587.33, d0 + 0.14, 0.13, 'triangle', 0.075],
          [783.99, d0 + 0.28, 0.30, 'triangle', 0.085]
        ].forEach(([f, d, dur, t, g]) => tone(f, dur, t, g, d));
      } else {
        // 'wait' (own run finished while others still running)
        [
          [659.25, d0 + 0.00, 0.12, 'triangle', 0.078],
          [880.0,  d0 + 0.11, 0.24, 'triangle', 0.085]
        ].forEach(([f, d, dur, t, g]) => tone(f, dur, t, g, d));
      }
    },
    wishLaunch() {
      // Wuthering Waves inspired deep acoustic sea resonance + crystalline tuning-fork chime + air-tear sweep
      slideTone(58, 112, 0.95, 'sine', 0.12, 0);
      playNoiseBurst({ bufType: 'pink', dur: 0.95, filterType: 'bandpass', startFreq: 220, midFreq: 1180, endFreq: 540, Q: 2.2, gainVal: 0.14, attack: 0.22 });
      // Ethereal crystalline resonance harmonics
      [392.0, 587.33, 783.99, 1174.66, 1567.98].forEach((f, i) => {
        tone(f, 0.52, 'sine', 0.048 - i * 0.005, 0.04 + i * 0.095);
        tone(f * 1.5, 0.30, 'triangle', 0.018, 0.07 + i * 0.095);
      });
    },
    wishColorShift(rarity = 'rare') {
      // Wuthering Waves frequency-portal rarity awakening resonance!
      if (rarity === 'mythic') {
        playNoiseBurst({ bufType: 'white', dur: 0.85, filterType: 'bandpass', startFreq: 680, midFreq: 3200, endFreq: 1650, Q: 2.1, gainVal: 0.17, attack: 0.12 });
        slideTone(110, 220, 0.85, 'sine', 0.15, 0);
        slideTone(440, 1760, 0.72, 'triangle', 0.072, 0.04);
        // Goosebump-inducing prismatic ascending acoustic chord
        [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98, 2093.0, 2637.02].forEach((f, i) => {
          tone(f, 0.55, 'sine', 0.068, i * 0.068);
          tone(f * 0.5, 0.48, 'triangle', 0.036, i * 0.068);
        });
      } else if (rarity === 'legendary') {
        playNoiseBurst({ bufType: 'pink', dur: 0.78, filterType: 'bandpass', startFreq: 540, midFreq: 2550, endFreq: 1280, Q: 2.0, gainVal: 0.16, attack: 0.10 });
        slideTone(98, 196, 0.78, 'sine', 0.14, 0);
        slideTone(392, 1568, 0.65, 'triangle', 0.068, 0.04);
        [440.0, 554.37, 659.25, 880.0, 1108.73, 1318.51, 1760.0].forEach((f, i) => {
          tone(f, 0.48, 'sine', 0.064, i * 0.072);
          tone(f * 0.5, 0.40, 'triangle', 0.032, i * 0.072);
        });
      } else if (rarity === 'epic') {
        playNoiseBurst({ bufType: 'pink', dur: 0.52, filterType: 'bandpass', startFreq: 520, midFreq: 1850, endFreq: 980, Q: 1.9, gainVal: 0.13, attack: 0.06 });
        slideTone(329.63, 1174.66, 0.44, 'sine', 0.062, 0);
        [493.88, 659.25, 880.0, 1174.66, 1318.51].forEach((f, i) => tone(f, 0.34, 'sine', 0.056, i * 0.065));
      } else {
        slideTone(293.66, 880.0, 0.38, 'sine', 0.052, 0);
        [440.0, 587.33, 880.0, 1046.5].forEach((f, i) => tone(f, 0.28, 'sine', 0.048, i * 0.065));
      }
    },
    wishImpact(rarity = 'rare') {
      // Dimensional portal crystalline rupture + deep resonance boom -> seamless whiteout into podium!
      const isBig = rarity === 'mythic' || rarity === 'legendary';
      playNoiseBurst({ bufType: 'white', dur: isBig ? 0.55 : 0.32, filterType: 'bandpass', startFreq: isBig ? 3600 : 2400, endFreq: 480, Q: 1.1, gainVal: isBig ? 0.20 : 0.13, attack: 0.008 });
      playNoiseBurst({ bufType: 'brown', dur: isBig ? 0.95 : 0.52, delay: 0.02, filterType: 'lowpass', startFreq: isBig ? 360 : 260, endFreq: 52, Q: 0.85, gainVal: isBig ? 0.24 : 0.15, attack: 0.015 });
      slideTone(isBig ? 165 : 125, 38, isBig ? 0.52 : 0.36, 'sine', isBig ? 0.20 : 0.12, 0);
      if (rarity === 'mythic') {
        [523.25, 783.99, 1046.5, 1318.51, 1567.98, 2093.0, 2637.02].forEach((f, i) => {
          tone(f, 0.58, i < 3 ? 'triangle' : 'sine', 0.072, i * 0.036);
        });
      } else if (rarity === 'legendary') {
        [440.0, 659.25, 880.0, 1108.73, 1318.51, 1760.0].forEach((f, i) => {
          tone(f, 0.50, 'sine', 0.068, i * 0.042);
        });
      } else if (rarity === 'epic') {
        [440.0, 659.25, 880.0, 1108.73, 1318.51].forEach((f, i) => {
          tone(f, 0.36, 'sine', 0.060, i * 0.045);
        });
      } else {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          tone(f, 0.28, 'sine', 0.052, i * 0.048);
        });
      }
    },
    unlock() {
      const c = ensure();
      if (!c) return null;
      try {
        if (c.state === 'suspended' || c.state === 'interrupted') {
          c.resume().catch(() => {});
        }
        // iOS Safari hardware WebAudio unlock inside synchronous gesture
        const buf = c.createBuffer(1, 1, c.sampleRate || 44100);
        const src = c.createBufferSource();
        src.buffer = buf;
        src.connect(c.destination);
        src.start(0);
      } catch {}
      if (bgmStarted && !isStudioIntroBlocking()) {
        syncBgmTrack(false);
      }
      return c;
    },
    playStudioIntro(offsetSec = 0, fromGesture = false) {
      // YAGUN STUDIO 6-second cinematic intro audio (never overlaps BGM or itself!)
      if (!sfxEnabled || sfxVolume <= 0) return { started: false, stop() {} };
      const c = fromGesture ? this.unlock() : ensure();
      if (studioHtmlPlaying && studioHtmlAudio && !studioHtmlAudio.paused) {
        studioIntroPlaying = true;
        return { started: true, stop: stopStudioHtmlAudio };
      }
      if (!c || c.state !== 'running') {
        const a = ensureStudioHtmlAudio();
        let resumePromise = null;
        if (c) {
          try { resumePromise = c.resume(); } catch {}
        }
        const reqId = ++studioWavReqId;
        studioWavWanted = true;
        let htmlPlayPromise = null;
        if (a && (offsetSec || 0) < 5.20) {
          try {
            a.volume = Math.min(1, sfxVolume * 0.85);
            const targetTime = Math.max(0, Math.min(5.15, offsetSec || 0));
            if (Math.abs((a.currentTime || 0) - targetTime) > 0.12) {
              a.currentTime = targetTime;
            }
            const p = a.play();
            if (p && typeof p.then === 'function') {
              htmlPlayPromise = p.then(
                () => {
                  if (
                    reqId !== studioWavReqId ||
                    !studioWavWanted ||
                    (typeof window !== 'undefined' && window.StudioIntro && !window.StudioIntro.isActive())
                  ) {
                    try { a.pause(); } catch {}
                    return false;
                  }
                  studioHtmlPlaying = true;
                  studioIntroPlaying = true;
                  return true;
                },
                () => {
                  if (reqId === studioWavReqId) studioHtmlPlaying = false;
                  return false;
                }
              );
            }
          } catch {}
        }
        const combinedPromise = (resumePromise || htmlPlayPromise)
          ? new Promise((resolve) => {
              let settled = false;
              const doneWait = (ready) => {
                if (!settled && ready) {
                  settled = true;
                  resolve();
                }
              };
              if (resumePromise && typeof resumePromise.then === 'function') {
                resumePromise.then(() => {
                  if (c && c.state === 'running') doneWait(true);
                }).catch(() => {});
              }
              if (htmlPlayPromise && typeof htmlPlayPromise.then === 'function') {
                htmlPlayPromise.then((ok) => doneWait(Boolean(ok))).catch(() => {});
              }
            })
          : null;
        return { started: false, resumePromise: combinedPromise, stop: stopStudioHtmlAudio };
      }

      stopStudioHtmlAudio();
      if (typeof activeStudioStop === 'function') {
        try { activeStudioStop(); } catch {}
        activeStudioStop = null;
      }
      studioIntroPlaying = true;

      const now = c.currentTime;
      const off = Math.max(0, offsetSec || 0);
      const bufs = ensureNoiseBuffers(c);
      const nodes = [];

      const master = c.createGain();
      const baseVol = Math.min(1, sfxVolume * 0.85);
      master.gain.setValueAtTime(baseVol, now);
      // Smooth luminous fadeout matched to ysStageOut (4.60s -> 5.38s)
      const fadeStart = Math.max(0.05, 4.60 - off);
      const fadeEnd = Math.max(fadeStart + 0.08, 5.38 - off);
      master.gain.setValueAtTime(baseVol, now + fadeStart);
      master.gain.linearRampToValueAtTime(0.0001, now + fadeEnd);
      master.connect(c.destination);
      nodes.push(master);

      const schedOsc = (type, fStart, fEnd, tAt, dur, amp, panVal = 0) => {
        const startRel = tAt - off;
        if (startRel + dur <= 0.01) return;
        const s0 = Math.max(0, startRel);
        const effDur = dur - (s0 - startRel);
        if (effDur <= 0.02) return;
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(Math.max(20, fStart), now + s0);
        if (fEnd && fEnd !== fStart) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, fEnd), now + s0 + effDur);
        }
        g.gain.setValueAtTime(0.0001, now + s0);
        g.gain.linearRampToValueAtTime(amp, now + s0 + Math.min(0.025, effDur * 0.15));
        g.gain.exponentialRampToValueAtTime(0.0001, now + s0 + effDur);
        osc.connect(g);
        if (typeof c.createStereoPanner === 'function' && panVal !== 0) {
          const pan = c.createStereoPanner();
          pan.pan.setValueAtTime(panVal, now + s0);
          g.connect(pan);
          pan.connect(master);
          nodes.push(pan);
        } else {
          g.connect(master);
        }
        osc.start(now + s0);
        osc.stop(now + s0 + effDur + 0.04);
        nodes.push(osc, g);
      };

      const schedNoise = (bufType, filterType, fStart, fEnd, Q, tAt, dur, amp, att = 0.02) => {
        const startRel = tAt - off;
        if (startRel + dur <= 0.01) return;
        const s0 = Math.max(0, startRel);
        const effDur = dur - (s0 - startRel);
        if (effDur <= 0.02) return;
        const src = c.createBufferSource();
        src.buffer = bufs[bufType] || bufs.pink;
        src.loop = true;
        const flt = c.createBiquadFilter();
        flt.type = filterType;
        flt.Q.setValueAtTime(Q, now + s0);
        flt.frequency.setValueAtTime(Math.max(40, fStart), now + s0);
        if (fEnd && fEnd !== fStart) {
          flt.frequency.exponentialRampToValueAtTime(Math.max(40, fEnd), now + s0 + effDur);
        }
        const g = c.createGain();
        g.gain.setValueAtTime(0.0001, now + s0);
        g.gain.linearRampToValueAtTime(amp, now + s0 + Math.min(att, effDur * 0.65));
        g.gain.exponentialRampToValueAtTime(0.0001, now + s0 + effDur);
        src.connect(flt);
        flt.connect(g);
        g.connect(master);
        src.start(now + s0);
        src.stop(now + s0 + effDur + 0.05);
        nodes.push(src, flt, g);
      };

      // 1. Mark Circular Ring Sweep & Elastic Pop-In (0.15s -> 0.85s)
      schedNoise('pink', 'bandpass', 380, 2800, 1.6, 0.15, 0.58, 0.15, 0.36);
      schedOsc('sine', 330, 659.25, 0.16, 0.55, 0.068, -0.22);

      // 2. Soft Lavender Shockwave Landing Pop (0.70s)
      schedOsc('sine', 165, 62, 0.70, 0.42, 0.24, -0.18);
      schedOsc('triangle', 329.63, 493.88, 0.70, 0.26, 0.085, -0.18);
      schedNoise('pink', 'lowpass', 1200, 320, 0.9, 0.70, 0.28, 0.14, 0.008);

      // 3. Top-Right 4-Point Star Flare Crystal Twinkle (0.95s -> 1.35s)
      const starNotes = [
        [1318.51, 0.95, 0.68, 0.072, -0.12],
        [1975.53, 1.00, 0.62, 0.058,  0.04],
        [2637.02, 1.04, 0.58, 0.048,  0.18],
        [2959.96, 1.09, 0.52, 0.036, -0.04]
      ];
      starNotes.forEach(([fq, t0, d, amp, pan]) => {
        schedOsc('sine', fq, fq, t0, d, amp, pan);
        schedOsc('sine', fq * 2.0, fq * 2.0, t0, d * 0.42, amp * 0.24, -pan * 0.6);
      });
      schedNoise('white', 'highpass', 3600, 5600, 1.0, 0.95, 0.32, 0.055, 0.04);

      // 4. "Y-A-G-U-N" 5 Bouncy Ascending Marimba/Celesta Drops (1.26s, +0.085s each, panning L -> R!)
      const letterNotes = [659.25, 739.99, 830.61, 987.77, 1318.51];
      letterNotes.forEach((fq, idx) => {
        const t0 = 1.26 + idx * 0.085;
        const isLast = idx === letterNotes.length - 1;
        const pan = -0.34 + idx * 0.17;
        schedOsc('triangle', fq * 0.94, fq, t0, isLast ? 0.85 : 0.42, isLast ? 0.125 : 0.092, pan);
        schedOsc('sine', fq * 2, fq * 2, t0, isLast ? 0.62 : 0.28, isLast ? 0.048 : 0.032, pan * 0.8);
        schedOsc('sine', fq * 0.5, fq * 0.5, t0, 0.16, 0.048, pan * 0.5);
      });

      // 5. "STUDIO" Spread Ribbon Whoosh + Dreamy Pastel Emaj9 Stereo Pad (1.85s -> 5.35s)
      schedNoise('pink', 'bandpass', 680, 3200, 1.6, 1.85, 0.62, 0.095, 0.26);
      const padStart = Math.max(0, 1.82 - off);
      const padDur = Math.max(0, 3.52 - Math.max(0, off - 1.82));
      if (padDur > 0.2) {
        [164.81, 246.94, 311.13, 369.99, 415.30, 493.88].forEach((fq) => {
          [-1, 1].forEach((side) => {
            const osc = c.createOscillator();
            const g = c.createGain();
            osc.type = side < 0 ? 'sine' : 'triangle';
            osc.frequency.setValueAtTime(fq + side * (fq / 240), now + padStart);
            g.gain.setValueAtTime(0.0001, now + padStart);
            g.gain.linearRampToValueAtTime(0.020, now + padStart + Math.min(0.75, padDur * 0.35));
            g.gain.setValueAtTime(0.020, now + padStart + Math.max(0.76, padDur - 0.85));
            g.gain.exponentialRampToValueAtTime(0.0001, now + padStart + padDur);
            osc.connect(g);
            if (typeof c.createStereoPanner === 'function') {
              const pan = c.createStereoPanner();
              pan.pan.setValueAtTime(side * 0.42, now + padStart);
              g.connect(pan);
              pan.connect(master);
              nodes.push(pan);
            } else {
              g.connect(master);
            }
            osc.start(now + padStart);
            osc.stop(now + padStart + padDur + 0.05);
            nodes.push(osc, g);
          });
        });
      }

      // 6. Diagonal Pastel Gloss Sweep (2.30s) & Wordmark Shimmer Glissando (2.38s -> 3.10s)
      schedNoise('white', 'highpass', 3200, 5800, 1.1, 2.30, 0.65, 0.052, 0.24);
      [987.77, 1244.51, 1318.51, 1661.22, 1975.53, 2637.02].forEach((fq, idx) => {
        const t0 = 2.38 + idx * 0.09;
        const pan = -0.35 + idx * 0.14;
        schedOsc('sine', fq, fq, t0, 0.95, 0.038, pan);
      });

      let stopped = false;
      const clearTimer = setTimeout(() => {
        if (!stopped) {
          studioIntroPlaying = false;
          if (bgmStarted) setTimeout(() => syncBgmTrack(false), 120);
        }
      }, Math.max(80, Math.round((5.48 - off) * 1000)));

      const stopFn = () => {
        if (stopped) return;
        stopped = true;
        studioIntroPlaying = false;
        if (activeStudioStop === stopFn) activeStudioStop = null;
        clearTimeout(clearTimer);
        stopStudioHtmlAudio();
        if (bgmStarted) setTimeout(() => syncBgmTrack(false), 120);
        try {
          const tNow = c.currentTime;
          master.gain.cancelScheduledValues(tNow);
          master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), tNow);
          master.gain.linearRampToValueAtTime(0.0001, tNow + 0.12);
        } catch {}
        setTimeout(() => {
          nodes.forEach((nd) => {
            try { if (typeof nd.stop === 'function') nd.stop(); } catch {}
            try { if (typeof nd.disconnect === 'function') nd.disconnect(); } catch {}
          });
        }, 160);
      };
      activeStudioStop = stopFn;
      return {
        started: true,
        stop: stopFn
      };
    },
    stopStudioIntro() {
      if (typeof activeStudioStop === 'function') {
        try { activeStudioStop(); } catch {}
        activeStudioStop = null;
      }
      stopStudioHtmlAudio();
      studioIntroPlaying = false;
      if (bgmStarted) setTimeout(() => syncBgmTrack(false), 120);
    }
  };
})();
