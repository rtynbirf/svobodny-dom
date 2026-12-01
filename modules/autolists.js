// modules/autolists.js — ИНТЕГРАТОР: авто-списки из сети, на автомате (alarms), честные счётчики.
import { parseList, trimDomains, blockRule, DYN } from './logic.js';

// Источники: живые, публичные, hosts/домен-формат, лицензия указана. Порядок = приоритет бюджета.
// Живой пробой всего списка: node tools/probe_sources.mjs
export const SOURCES = [
  { name: 'StevenBlack hosts (базовый)', url: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts', license: 'MIT © StevenBlack и контрибьюторы', weight: 1 },
  { name: 'Peter Lowe: adservers', url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext', license: 'Блок-лист Питера Лоу (pgl.yoyo.org), свободное использование с указанием источника', weight: 2 },
  { name: 'anudeepND blacklist: adservers', url: 'https://raw.githubusercontent.com/anudeepND/blacklist/master/adservers.txt', license: 'MIT © anudeepND', weight: 3 },
  { name: 'AdAway default blocklist', url: 'https://adaway.org/hosts.txt', license: 'CC Attribution 3.0 © AdAway (adaway.org, лицензия в шапке файла)', weight: 4 },
];

const SYNC_ALARM = 'house-sync';

async function fetchText(url, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally { clearTimeout(t); }
}

// Первичная настройка расписания — «на автомате».
export async function scheduleSync() {
  const st = await chrome.storage.local.get('state');
  const enabled = st.state?.autolists?.enabled;
  if (enabled) {
    chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 360, delayInMinutes: 1 });
  } else {
    chrome.alarms.clear(SYNC_ALARM);
  }
}

export async function enableAutolists() {
  const st = await chrome.storage.local.get('state');
  const state = st.state || {};
  state.autolists = state.autolists || { enabled: false, sources: [], total: 0, trimmed: 0, domains: [] };
  state.autolists.enabled = true;
  await chrome.storage.local.set({ state });
  await scheduleSync();
  await syncNow(true);
}

export async function disableAutolists() {
  const st = await chrome.storage.local.get('state');
  const state = st.state || {};
  if (state.autolists) { state.autolists.enabled = false; state.autolists.sources = []; state.autolists.total = 0; state.autolists.domains = []; }
  await chrome.storage.local.set({ state });
  await clearDynamicBlocks();
  await scheduleSync();
}

async function clearDynamicBlocks() {
  const ids = [];
  for (let i = 0; i < DYN.BLOCK_CAP; i++) ids.push(DYN.BLOCK_BASE + i);
  // снимать все сразу нельзя без знания живых id — снимаем по известному диапазону по частям
  while (ids.length) {
    const part = ids.splice(0, 4999);
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: part });
  }
}

export async function syncNow(isFirst = false) {
  const st = await chrome.storage.local.get('state');
  const state = st.state || {};
  if (!state.autolists?.enabled) return { ok: false, reason: 'выключено' };

  const results = [];
  const lists = [];
  for (const src of SOURCES) {
    const rec = { name: src.name, license: src.license };
    try {
      const text = await fetchText(src.url);
      const parsed = parseList(text);
      rec.domains = parsed.domains.length;
      rec.skipped = parsed.skipped;
      rec.ok = true;
      rec.at = new Date().toISOString();
      lists.push({ weight: src.weight, domains: parsed.domains });
    } catch (e) {
      rec.ok = false;
      rec.error = String(e && e.message || e);
      rec.at = new Date().toISOString();
    }
    results.push(rec);
  }

  const staticSet = new Set(await getStaticDomains());
  // исключаем статику из динамики: экономия бюджета, без дублей
  for (const l of lists) l.domains = l.domains.filter((d) => !staticSet.has(d));

  const { domains, trimmed } = trimDomains(lists, DYN.BLOCK_CAP);
  const rules = domains.map((d, i) => blockRule(d, DYN.BLOCK_BASE + i));

  // полная замена динамики: снимаем прошлый диапазон, ставим новый
  const oldCount = state.autolists?.total || 0;
  const removeIds = [];
  for (let i = 0; i < Math.max(oldCount, 0); i++) removeIds.push(DYN.BLOCK_BASE + i);
  while (removeIds.length) {
    const part = removeIds.splice(0, 4999);
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: part });
  }
  while (rules.length) {
    const part = rules.splice(0, 4999);
    await chrome.declarativeNetRequest.updateDynamicRules({ addRules: part });
  }

  state.autolists.sources = results;
  state.autolists.total = domains.length;
  state.autolists.trimmed = trimmed;
  state.autolists.domains = domains;
  state.autolists.lastSync = new Date().toISOString();
  await chrome.storage.local.set({ state });
  return { ok: true, total: domains.length, trimmed, sources: results, isFirst };
}

let _staticCache = null;
export async function getStaticDomains() {
  if (_staticCache) return _staticCache;
  const url = chrome.runtime.getURL('data/domains.json');
  const res = await fetch(url);
  _staticCache = await res.json();
  return _staticCache;
}

export async function onAlarm(name) {
  if (name === SYNC_ALARM) await syncNow(false);
}

export async function status() {
  const st = await chrome.storage.local.get('state');
  const a = st.state?.autolists || { enabled: false };
  return {
    enabled: !!a.enabled,
    total: a.total || 0,
    trimmed: a.trimmed || 0,
    lastSync: a.lastSync || null,
    sources: a.sources || [],
    cap: DYN.BLOCK_CAP,
  };
}

// Все домены щита: статика + динамика (для экспортов).
export async function allDomains() {
  const st = await chrome.storage.local.get('state');
  const dyn = (st.state?.autolists?.domains) || [];
  return { static: await getStaticDomains(), dynamic: dyn };
}
