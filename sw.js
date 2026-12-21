const CACHE_NAME = 'k-weather-survival-v20261121hd345';
const ASSET_CACHE_NAME = 'k-weather-survival-assets-v1';
const CORE_ASSETS = [
  './',
  './index.html',
  './style.css',
  './manifest.json',
  './js/data.js',
  './js/ui-icons.js',
  './js/weather-live.js',
  './js/audio.js',
  './js/studio-intro.js',
  './js/native-bridge.js',
  './js/online.js',
  './js/renderer.js',
  './js/clan-data.js',
  './js/clan-service.js',
  './js/clan-ui.js',
  './js/game.js',
  './assets/studio/yagun_mark.webp',
  './assets/ui/cl_jelly_gloss_pill.svg',
  './assets/ui/cl_jelly_gloss_orb.svg',
  './assets/ui/cl_candy_gloss_left.svg',
  './assets/ui/cl_candy_gloss_right.svg',
  './assets/ui/cl_candy_orb.svg',
  './assets/ui/menu_bg_blue.jpg',
  './assets/vault/vault_hdr_emblem.png',
  './assets/vault/vault_ico_hanger.png',
  './assets/vault/vault_laurel_green.png',
  './assets/vault/vault_laurel_silver.png',
  './assets/vault/vault_multi_wood.png',
  './assets/vault/vault_multi_silver.png',
  './assets/vault/vault_multi_gold.png',
  './assets/vault/vault_multi_diamond.png',
  './assets/nav/nav_ico_home.png',
  './assets/nav/nav_ico_shop.png',
  './assets/nav/nav_ico_mission.png',
  './assets/nav/nav_ico_char.png',
  './assets/nav/nav_ico_rank.png',
  './assets/nav/nav_ico_clan.png',
  './assets/clan/ico_clan_point.png',
  './assets/clan/rank_trophy_1.png',
  './assets/clan/rank_trophy_2.png',
  './assets/clan/rank_trophy_3.png',
  './assets/clan/em_crown.png',
  './assets/clan/em_flag.png',
  './assets/clan/em_swords.png',
  './assets/clan/em_shield.png',
  './assets/clan/em_trophy.png',
  './assets/clan/em_wings.png',
  './assets/clan/em_paw.png',
  './assets/clan/em_dragon.png',
  './assets/clan/em_lux_crown.png',
  './assets/clan/em_lux_sword.png',
  './assets/clan/em_lux_dragon.png',
  './assets/clan/em_lux_frost.png',
  './assets/clan/em_lux_storm.png',
  './assets/clan/em_lux_moon.png',
  './assets/clan/em_lux_blossom.png',
  './assets/clan/em_lux_diamond.png',
  './assets/clan/pf_angel.png',
  './assets/clan/pf_dragon.png',
  './assets/clan/pf_phoenix.png',
  './assets/clan/pf_celestial.png',
  './assets/clan/pf_crown_sky.png',
  './assets/clan/pf_moon_cloud.png',
  './assets/clan/pf_laurel_red.png',
  './assets/clan/pf_frost_ice.png',
  './assets/ctrl/btn_jump_up.png',
  './assets/ctrl/btn_jump_down.png',
  './assets/ctrl/btn_slide_up.png',
  './assets/ctrl/btn_slide_down.png',
  './assets/ctrl/btn_left_up.png',
  './assets/ctrl/btn_left_down.png',
  './assets/ctrl/btn_right_up.png',
  './assets/ctrl/btn_right_down.png',
  './assets/ctrl/btn_umbrella_up.png',
  './assets/ctrl/btn_umbrella_down.png',
  './assets/ctrl/btn_mask_up.png',
  './assets/ctrl/btn_mask_down.png',
  './assets/weather/typhoon_vortex.png',
  './assets/weather/typhoon_vortex_0.png',
  './assets/weather/typhoon_vortex_1.png',
  './assets/weather/typhoon_vortex_2.png',
  './assets/weather/typhoon_vortex_3.png',
  './assets/weather/typhoon_vortex_4.png',
  './assets/weather/typhoon_vortex_5.png',
  './assets/weather/typhoon_vortex_6.png',
  './assets/weather/typhoon_vortex_7.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== ASSET_CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  // Let browser handle MP4/Range requests natively (critical for iOS Safari <video> playback!)
  if (event.request.headers.has('range') || /\.(mp4|webm|mov)$/i.test(url.pathname)) return;

  const isCodeOrDoc =
    event.request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    /\.(html|js|css|json)$/i.test(url.pathname);

  if (isCodeOrDoc) {
    // STRICT NETWORK-FIRST (no-store bypasses HTTP & PWA stale cache immediately!)
    event.respondWith(
      fetch(event.request, { cache: 'no-store' })
        .then((resp) => {
          if (resp && resp.status === 200) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return resp;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // PERSISTENT CACHE-FIRST for versioned images & fonts (survives code updates for instant mobile loading!)
  event.respondWith(
    caches.open(ASSET_CACHE_NAME).then((assetCache) =>
      assetCache.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((resp) => {
          if (resp && resp.status === 200) {
            const copy = resp.clone();
            assetCache.put(event.request, copy);
          }
          return resp;
        });
      })
    )
  );
});
