// modules/isolation.js — МНОГОЛИКОСТЬ v1: личная банка куки на вкладку (из Multi-Login, упрощённо и честно).
// Исходящие куки вкладки переписываются DNR-сессиями: пусто на новой банке, своё — на своей.
// Входящие Set-Cookie ловятся webRequest (наблюдатель) и ложатся в банку.
// ГРАНИЦА (заявлена честно): document.cookie страницы видит реальное хранилище — JS-слой не изолирован.
import { extractHost, registrable, parseSetCookie, jarSerialize, jarMerge, isoRule, isoEmptyRule, RT } from './logic.js';

const SESSION_PREFIX = 'house-iso-';
let _watching = new Set(); // tabId → listener active
let _emptyRuleDone = new Set();

async function state() {
  const st = await chrome.storage.local.get('state');
  const s = st.state || {};
  s.iso = s.iso || { sessions: {}, nextRuleId: 2000000 };
  return s;
}
async function saveState(s) { await chrome.storage.local.set({ state: s }); }

function listenerFor(tabId) {
  return (details) => onCaptured(tabId, details);
}

async function onCaptured(tabId, details) {
  if (!details.responseHeaders) return;
  const setCookies = details.responseHeaders.filter((h) => h.name.toLowerCase() === 'set-cookie');
  if (!setCookies.length) return;
  const urlHost = extractHost(details.url);
  if (!urlHost) return;
  const dom = registrable(urlHost);
  const s = await state();
  const sess = s.iso.sessions[tabId];
  if (!sess) return;
  sess.jars = sess.jars || {};
  let pairs = sess.jars[dom] || [];
  for (const h of setCookies) {
    const p = parseSetCookie(h.value);
    if (p) pairs = jarMerge(pairs, p[0], p[1]);
  }
  sess.jars[dom] = pairs;
  sess.domains = Object.keys(sess.jars);
  await saveState(s);
  await pushJarRule(tabId, dom, pairs, s);
}

async function pushJarRule(tabId, dom, pairs, s) {
  const id = s.iso.sessions[tabId]?.ruleIds?.[dom];
  if (!id) return;
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [isoRule(tabId, dom, jarSerialize(pairs), id)],
  });
}

export async function startSession(tabId) {
  const s = await state();
  if (s.iso.sessions[tabId]) return { ok: false, reason: 'сессия уже открыта' };
  const emptyId = s.iso.nextRuleId++;
  await chrome.declarativeNetRequest.updateSessionRules({
    addRules: [isoEmptyRule(tabId, emptyId)],
  });
  s.iso.sessions[tabId] = { startedAt: new Date().toISOString(), jars: {}, domains: [], ruleIds: {}, emptyId };
  await saveState(s);
  if (!_watching.has(tabId)) {
    const cb = listenerFor(tabId);
    chrome.webRequest.onHeadersReceived.addListener(cb, { tabIds: [tabId] }, ['responseHeaders']);
    _watching.set(tabId, cb);
  }
  return { ok: true, emptyId };
}

export async function stopSession(tabId) {
  const s = await state();
  const sess = s.iso.sessions[tabId];
  if (!sess) return { ok: false, reason: 'нет сессии' };
  const ids = [sess.emptyId, ...Object.values(sess.ruleIds || {})];
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids });
  delete s.iso.sessions[tabId];
  await saveState(s);
  const cb = _watching.get(tabId);
  if (cb) { chrome.webRequest.onHeadersReceived.removeListener(cb); _watching.delete(tabId); }
  return { ok: true };
}

// Гарантируем правило банки для домена (вызывается при первом запросе домена в сессии).
export async function ensureJarRule(tabId, url) {
  const s = await state();
  const sess = s.iso.sessions[tabId];
  if (!sess) return;
  const dom = registrable(extractHost(url));
  if (!dom) return;
  if (sess.ruleIds[dom]) return;
  const id = s.iso.nextRuleId++;
  sess.ruleIds[dom] = id;
  await saveState(s);
  await chrome.declarativeNetRequest.updateSessionRules({
    addRules: [isoRule(tabId, dom, jarSerialize(sess.jars[dom] || []), id)],
  });
}

export async function onTabRemoved(tabId) {
  if (chrome.runtime.lastError) return;
  if (await hasSession(tabId)) await stopSession(tabId);
}

async function hasSession(tabId) {
  const s = await state();
  return !!s.iso.sessions[tabId];
}

export async function listSessions() {
  const s = await state();
  return Object.entries(s.iso.sessions).map(([tabId, sess]) => ({
    tabId: Number(tabId),
    startedAt: sess.startedAt,
    domains: sess.domains || [],
    cookies: Object.values(sess.jars || {}).reduce((n, p) => n + p.length, 0),
  }));
}

// Проверка, что сети-разрешение выдано (иначе веб-наблюдатель молчит — честно скажем).
export async function hasAllUrls() {
  return chrome.permissions.contains({ origins: ['<all_urls>'] });
}

export async function requestAllUrls() {
  return chrome.permissions.request({ origins: ['<all_urls>'] });
}

export { RT };
