/**
 * Native Capacitor Bridge for Google Play Billing, Apple IAP, Firebase App Check (Play Integrity),
 * and Landscape Screen Orientation Lock.
 *
 * Activates automatically ONLY inside Capacitor native Android/iOS builds.
 * Leaves desktop/mobile web preview behavior completely untouched.
 */
(function () {
  const cap = typeof window !== 'undefined' ? window.Capacitor : null;
  const isNative = Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  const platform = isNative && typeof cap.getPlatform === 'function' ? String(cap.getPlatform()) : 'web';

  window.KWeatherNative = Object.freeze({
    isNative: () => isNative,
    getPlatform: () => platform,
    lockLandscape: async () => {
      if (!isNative) return false;
      try {
        const so = cap.Plugins && cap.Plugins.ScreenOrientation;
        if (so && typeof so.lock === 'function') {
          await so.lock({ orientation: 'landscape' });
          return true;
        }
      } catch {}
      return false;
    }
  });

  if (!isNative) return;

  // 1. Lock native screen orientation to landscape immediately & on app resume
  window.KWeatherNative.lockLandscape();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) window.KWeatherNative.lockLandscape();
  });

  // 2. Firebase App Check (Android Play Integrity / iOS App Attest) Bridge
  let appCheckInitPromise = null;
  function getAppCheckPlugin() {
    return (cap.Plugins && cap.Plugins.FirebaseAppCheck) || null;
  }

  async function ensureAppCheckReady() {
    const plugin = getAppCheckPlugin();
    if (!plugin) return null;
    if (!appCheckInitPromise) {
      appCheckInitPromise = (async () => {
        try {
          if (typeof plugin.initialize === 'function') {
            await plugin.initialize({ debug: false, isTokenAutoRefreshEnabled: true });
          }
        } catch {}
        return plugin;
      })();
    }
    return appCheckInitPromise;
  }

  window.KWeatherAppCheck = Object.freeze({
    isAvailable: () => Boolean(getAppCheckPlugin()),
    getToken: async (forceRefresh = false) => {
      const plugin = await ensureAppCheckReady();
      if (!plugin || typeof plugin.getToken !== 'function') {
        return { token: '' };
      }
      try {
        const res = await plugin.getToken({ forceRefresh: Boolean(forceRefresh) });
        return { token: (res && res.token) ? String(res.token) : '' };
      } catch {
        return { token: '' };
      }
    }
  });

  // 3. Google Play Billing / Apple StoreKit Bridge (cordova-plugin-purchase v13+)
  const DEFAULT_CONSUMABLES = [
    'com.gunhe7.kweathersurvival.gems100',
    'com.gunhe7.kweathersurvival.gems300',
    'com.gunhe7.kweathersurvival.gems500',
    'com.gunhe7.kweathersurvival.gems1000',
    'com.gunhe7.kweathersurvival.gems2000',
    'com.gunhe7.kweathersurvival.gems3000',
    'com.gunhe7.kweathersurvival.gems5000',
    'com.gunhe7.kweathersurvival.gems10000'
  ];
  const DEFAULT_NON_CONSUMABLES = [
    'com.gunhe7.kweathersurvival.goldpass_s1'
  ];

  function collectCatalogIds() {
    const data = window.RUN_DATA;
    const consumables = (data && Array.isArray(data.GEM_PACKS) && data.GEM_PACKS.length)
      ? data.GEM_PACKS.map((p) => p && p.productId).filter(Boolean)
      : DEFAULT_CONSUMABLES;
    const passId = (data && data.SEASON_PASS && data.SEASON_PASS.productId) || DEFAULT_NON_CONSUMABLES[0];
    return {
      consumables: Array.from(new Set(consumables)),
      nonConsumables: Array.from(new Set([passId]))
    };
  }

  let storeInitPromise = null;
  let pendingOrder = null; // { productId, resolve, reject, timer }

  function extractPurchaseToken(transaction) {
    if (!transaction || typeof transaction !== 'object') return '';
    if (transaction.nativePurchase && transaction.nativePurchase.purchaseToken) {
      return String(transaction.nativePurchase.purchaseToken).trim();
    }
    if (transaction.purchaseId) {
      return String(transaction.purchaseId).trim();
    }
    if (transaction.parentReceipt && transaction.parentReceipt.purchaseToken) {
      return String(transaction.parentReceipt.purchaseToken).trim();
    }
    if (transaction.transactionId) {
      return String(transaction.transactionId).trim();
    }
    return '';
  }

  function clearPendingOrder() {
    if (pendingOrder && pendingOrder.timer) {
      clearTimeout(pendingOrder.timer);
    }
    pendingOrder = null;
  }

  async function ensureStoreReady() {
    const cdv = typeof window !== 'undefined' ? window.CdvPurchase : null;
    if (!cdv || !cdv.store) return null;
    if (storeInitPromise) return storeInitPromise;

    storeInitPromise = (async () => {
      const store = cdv.store;
      const storePlatform = platform === 'ios' ? cdv.Platform.APPLE_APPSTORE : cdv.Platform.GOOGLE_PLAY;
      const { consumables, nonConsumables } = collectCatalogIds();

      const regs = [
        ...consumables.map((id) => ({ id, type: cdv.ProductType.CONSUMABLE, platform: storePlatform })),
        ...nonConsumables.map((id) => ({ id, type: cdv.ProductType.NON_CONSUMABLE, platform: storePlatform }))
      ];
      store.register(regs);

      store.when().approved((transaction) => {
        const txProducts = Array.isArray(transaction.products) ? transaction.products : [];
        const matched = pendingOrder && txProducts.some((p) => p && p.id === pendingOrder.productId);
        if (!matched) return;

        const token = extractPurchaseToken(transaction);
        const target = pendingOrder;
        clearPendingOrder();
        target.resolve({
          ok: true,
          cancelled: false,
          productId: target.productId,
          purchaseToken: token,
          orderId: String(transaction.transactionId || ''),
          finish: async () => {
            try {
              if (typeof transaction.finish === 'function') {
                await transaction.finish();
              }
            } catch {}
          }
        });
      });

      store.error((err) => {
        if (!pendingOrder) return;
        const code = err && err.code;
        const isCancel = code === cdv.ErrorCode.PAYMENT_CANCELLED || code === 6777006;
        const target = pendingOrder;
        clearPendingOrder();
        if (isCancel) {
          target.resolve({ ok: false, cancelled: true, productId: target.productId });
        } else {
          target.reject(new Error((err && err.message) || 'store_purchase_failed'));
        }
      });

      await store.initialize([storePlatform]);
      try { await store.update(); } catch {}
      return { cdv, store, storePlatform };
    })();

    return storeInitPromise;
  }

  window.KWeatherIAP = Object.freeze({
    isAvailable: () => Boolean(typeof window !== 'undefined' && window.CdvPurchase && window.CdvPurchase.store),
    getProductPrice: (productId) => {
      try {
        const cdv = window.CdvPurchase;
        if (!cdv || !cdv.store) return '';
        const prod = cdv.store.get(productId);
        return (prod && prod.pricing && prod.pricing.price) ? String(prod.pricing.price) : '';
      } catch {
        return '';
      }
    },
    purchase: async (productId) => {
      const cleanId = String(productId || '').trim();
      if (!cleanId) throw new Error('missing_product_id');

      const ctx = await ensureStoreReady();
      if (!ctx || !ctx.store) {
        throw new Error('native_store_unavailable');
      }
      if (pendingOrder) {
        throw new Error('purchase_already_in_progress');
      }

      const product = ctx.store.get(cleanId, ctx.storePlatform) || ctx.store.get(cleanId);
      const offer = product && typeof product.getOffer === 'function' ? product.getOffer() : null;
      if (!offer) {
        throw new Error('product_offer_unavailable');
      }

      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (pendingOrder && pendingOrder.productId === cleanId) {
            clearPendingOrder();
            reject(new Error('purchase_timeout'));
          }
        }, 120000);

        pendingOrder = { productId: cleanId, resolve, reject, timer };

        Promise.resolve(offer.order()).then((err) => {
          if (err && err.isError && pendingOrder && pendingOrder.productId === cleanId) {
            const isCancel = err.code === ctx.cdv.ErrorCode.PAYMENT_CANCELLED;
            const target = pendingOrder;
            clearPendingOrder();
            if (isCancel) {
              target.resolve({ ok: false, cancelled: true, productId: cleanId });
            } else {
              target.reject(new Error(err.message || 'order_failed'));
            }
          }
        }).catch((err) => {
          if (pendingOrder && pendingOrder.productId === cleanId) {
            const target = pendingOrder;
            clearPendingOrder();
            target.reject(err);
          }
        });
      });
    },
    restorePurchases: async () => {
      const ctx = await ensureStoreReady();
      if (!ctx || !ctx.store) return { ok: false, ownedIds: [] };
      try {
        await ctx.store.restorePurchases();
        const { nonConsumables } = collectCatalogIds();
        const ownedIds = nonConsumables.filter((id) => ctx.store.owned(id));
        return { ok: true, ownedIds };
      } catch {
        return { ok: false, ownedIds: [] };
      }
    }
  });

  // Pre-warm plugins quietly once device finishes booting
  document.addEventListener('deviceready', () => {
    ensureAppCheckReady().catch(() => {});
    ensureStoreReady().catch(() => {});
  }, { once: true });
})();
