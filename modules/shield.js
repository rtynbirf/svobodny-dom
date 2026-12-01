// modules/shield.js — ЩИТ: режимы, счётчик на иконке, паузы, белый список «никогда».
import { pauseRule, allowRule, RT } from './logic.js';

const RANGE_ALLOW = [5000, 5999];   // id белого списка
const RANGE_PAUSE = [9000, 9499];   // id пауз

const hashId = (d, lo, hi) => {
  let h = 7;
  for (const ch of d) h = (h * 131 + ch.charCodeAt(0)) >>> 0;
  return lo + (h % (hi - lo));
};

export const SHIELD = {
  async initBadge() {
    try {
      await chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true });
    } catch (e) { console.warn('[щит] бейдж-счётчик:', e); }
  },

  async setMode(mode) {
    const on = { basic: ['trackers', 'cname'], strict: ['trackers', 'cname', 'ads', 'widgets'], off: [] }[mode];
    if (!on) throw new Error('режим не узнал: ' + mode);
    const all = ['trackers', 'cname', 'ads', 'widgets'];
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds: on,
      disableRulesetIds: all.filter((x) => !on.includes(x)),
    });
    const st = await chrome.storage.local.get('state');
    const state = st.state || {};
    state.mode = mode;
    await chrome.storage.local.set({ state });
    return on;
  },

  async getMode() {
    const st = await chrome.storage.local.get('state');
    return (st.state && st.state.mode) || 'basic';
  },

  // ПАУЗА ПО САЙТУ: allowAllRequests по initiatorDomains; истечение через alarms.
  async pauseSite(domain, forever) {
    const clean = domain.replace(/^www\./, '');
    const id = hashId(clean, RANGE_PAUSE[0], RANGE_PAUSE[1]);
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [id],
      addRules: [pauseRule(clean, id)],
    });
    const st = await chrome.storage.local.get('state');
    const state = st.state || {};
    state.pauses = state.pauses || {};
    if (forever) {
      state.pauses[clean] = { forever: true };
    } else {
      const until = Date.now() + 60 * 60 * 1000;
      state.pauses[clean] = { until };
      chrome.alarms.create('house-pause-' + id, { when: until });
    }
    await chrome.storage.local.set({ state });
    return clean;
  },

  async unpauseSite(domain) {
    const clean = (domain || '').replace(/^www\./, '');
    const st = await chrome.storage.local.get('state');
    const state = st.state || {};
    const rec = state.pauses && state.pauses[clean];
    if (rec && rec.alarmId != null) { /* резерв */ }
    const id = hashId(clean, RANGE_PAUSE[0], RANGE_PAUSE[1]);
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [id] });
    if (state.pauses) delete state.pauses[clean];
    await chrome.storage.local.set({ state });
    return clean;
  },

  async alarmExpired(name) {
    // 'house-pause-<id>' — снимаем паузу по записи с этим id
    const id = Number(name.split('-').pop());
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [id] });
    const st = await chrome.storage.local.get('state');
    const state = st.state || {};
    if (state.pauses) {
      for (const [d, rec] of Object.entries(state.pauses)) {
        if (rec.until && rec.until <= Date.now() + 2000 && hashId(d, RANGE_PAUSE[0], RANGE_PAUSE[1]) === id) {
          delete state.pauses[d];
        }
      }
      await chrome.storage.local.set({ state });
    }
  },

  // «НИКОГДА НЕ БЛОКИРОВАТЬ» — allow по requestDomains.
  async allowDomain(domain) {
    const clean = domain.replace(/^www\./, '');
    const id = hashId(clean, RANGE_ALLOW[0], RANGE_ALLOW[1]);
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [id], addRules: [allowRule(clean, id)],
    });
    const st = await chrome.storage.local.get('state');
    const state = st.state || {};
    state.allowlist = state.allowlist || [];
    if (!state.allowlist.includes(clean)) state.allowlist.push(clean);
    await chrome.storage.local.set({ state });
    return clean;
  },

  async listPauses() {
    const st = await chrome.storage.local.get('state');
    return (st.state && st.state.pauses) || {};
  },

  async wipeSite(origins) {
    return chrome.browsingData.remove({
      origins,
      since: 0,
    }, {
      cookies: true, localStorage: true, indexedDB: true,
      cacheStorage: true, serviceWorkers: true,
    });
  },

  RT,
};
