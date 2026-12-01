// modules/logic.js — ЧИСТАЯ логика: ни одного вызова chrome.* (гарантия тестируемости).
// Её юнит-тест крутится в Node: tools/tests.mjs. Свидетель — TEST_REPORT.txt.

export const PRIORITIES = {
  PAUSE_ALLOW_ALL: 30,   // пауза сайта (initiatorDomains) — главнее всего
  USER_ALLOW: 25,        // «никогда не блокировать»
  ISO_JAR_COOKIE: 2,     // многоликость: куки из личной банки вкладки
  ISO_EMPTY_COOKIE: 1,   // многоликость: пустая кука на вкладке без банки
  BLOCK: 1,              // блок (статика и авто-списки)
  GPC: 1,                // Sec-GPC заголовок
};

export const DYN = { BLOCK_BASE: 1000000, BLOCK_CAP: 20000 };
// Ограда по живой документации Chrome (проба 2026-11-25):
//   MAX_NUMBER_OF_DYNAMIC_RULES        = 30 000 (безопасные правила, Chrome 121+)
//   MAX_NUMBER_OF_SESSION_RULES        =  5 000
//   MAX_NUMBER_OF_ENABLED_STATIC_RULESETS =    50
// Бюджет динамики 20 000 — в заборе; поэтому minimum_chrome_version = 121.
export const RT = {
  main: ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font',
         'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket',
         'webbundle', 'webtransport', 'other'],
};

const HOST_RE = /^\s*(?:[0-9]{1,3}(?:\.[0-9]{1,3}){3}|::1|::|0\.0\.0\.0)\s+([^\s#]+)/i;
const ABP_RE = /^\|\|([a-z0-9._-]+)\^\s*(?:\$[^!]*)?$/i;
const DOMAIN_RE = /^[a-z0-9._-]+$/i;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const LOCAL_NAMES = new Set(['localhost', 'localhost.localdomain', 'local', 'broadcasthost', 'ip6-localhost', 'ip6-loopback']);

export function normalizeDomain(raw) {
  if (!raw) return null;
  let d = String(raw).trim().toLowerCase().replace(/^\.+/, '').replace(/\.$/, '');
  if (d.startsWith('*.')) d = d.slice(2);       // wildcard: только ведущий "*.домен"
  if (d.includes('/')) return null;
  if (!DOMAIN_RE.test(d)) return null;
  if (IPV4_RE.test(d) || LOCAL_NAMES.has(d) || d.endsWith('.localdomain') || d.endsWith('.local')) return null;
  if (!d.includes('.') || d.length < 4 || d.length > 253) return null;
  return d;
}

// Парсер авто-списков: hosts / ||домен^ / голый домен. Всё прочее — skipped (честный счёт).
export function parseList(text) {
  const domains = [];
  const seen = new Set();
  let skipped = 0;
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const noComment = line.split('#')[0].trim();
    if (!noComment) continue;
    let cand = null;
    const hosts = HOST_RE.exec(noComment);
    if (hosts) cand = hosts[1];
    else {
      const abp = ABP_RE.exec(noComment);
      if (abp) cand = abp[1];
      else if (DOMAIN_RE.test(noComment) && noComment.includes('.')) cand = noComment;
    }
    const d = normalizeDomain(cand);
    if (d && !seen.has(d)) { seen.add(d); domains.push(d); }
    else if (!d) skipped += 1;
  }
  return { domains, skipped };
}

// Детерминированная обрезка под бюджет: порядок источников мажорен, внутри — порядок в файле.
export function trimDomains(lists, cap) {
  const out = [];
  const seen = new Set();
  let trimmed = 0;
  for (const { domains } of lists) {
    for (const d of domains) {
      if (seen.has(d)) continue;
      if (out.length >= cap) { trimmed += 1; continue; }
      seen.add(d); out.push(d);
    }
  }
  return { domains: out, trimmed };
}

export function extractHost(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return null; }
}

// Регистрируемый домен v1: последние два лейбла (без PSL — граница честно заявлена).
export function registrable(hostname) {
  if (!hostname) return null;
  const parts = hostname.split('.');
  if (parts.length <= 2) return parts.join('.');
  return parts.slice(-2).join('.');
}

// Многоликость: банка куки вкладки. set-cookie строка → пары [name, value].
export function parseSetCookie(headerValue) {
  const first = String(headerValue || '').split(';')[0];
  const eq = first.indexOf('=');
  if (eq <= 0) return null;
  const name = first.slice(0, eq).trim();
  const value = first.slice(eq + 1).trim();
  if (!name) return null;
  return [name, value];
}

export function jarSerialize(pairs) {
  return pairs.map(([n, v]) => `${n}=${v}`).join('; ');
}

export function jarMerge(pairs, name, value) {
  const out = pairs.filter(([n]) => n !== name);
  out.push([name, value]);
  return out;
}

// DNR-правило куки вкладки: (tab, domain, jarValue) → session-правило.
export function isoRule(tabId, domain, cookieHeader, id) {
  return {
    id,
    priority: PRIORITIES.ISO_JAR_COOKIE,
    action: { type: 'modifyHeaders', requestHeaders: [
      { header: 'Cookie', operation: 'set', value: cookieHeader } ] },
    condition: { tabIds: [tabId], requestDomains: [domain], resourceTypes: RT.main },
  };
}

export function isoEmptyRule(tabId, id) {
  return {
    id,
    priority: PRIORITIES.ISO_EMPTY_COOKIE,
    action: { type: 'modifyHeaders', requestHeaders: [ { header: 'Cookie', operation: 'set', value: '' } ] },
    condition: { tabIds: [tabId], resourceTypes: RT.main },
  };
}

export function pauseRule(domain, id) {
  return {
    id,
    priority: PRIORITIES.PAUSE_ALLOW_ALL,
    action: { type: 'allowAllRequests' },
    condition: { initiatorDomains: [domain], resourceTypes: RT.main },
  };
}

export function allowRule(domain, id) {
  return {
    id,
    priority: PRIORITIES.USER_ALLOW,
    action: { type: 'allow' },
    condition: { requestDomains: [domain], resourceTypes: RT.main },
  };
}

export function blockRule(domain, id) {
  return {
    id,
    priority: PRIORITIES.BLOCK,
    action: { type: 'block' },
    condition: { requestDomains: [domain], domainType: 'thirdParty' },
  };
}

export function gpcRule(id) {
  return {
    id,
    priority: PRIORITIES.GPC,
    action: { type: 'modifyHeaders', requestHeaders: [ { header: 'Sec-GPC', operation: 'set', value: '1' } ] },
    condition: { resourceTypes: RT.main },
  };
}

// Экспорты щита: домены → четыре формата. Дубли исключены.
export function buildExports(staticDomains, dynamicDomains) {
  const all = [];
  const seen = new Set();
  for (const d of [...staticDomains, ...dynamicDomains]) {
    if (!d || seen.has(d)) continue;
    seen.add(d); all.push(d);
  }
  const nextdns = all.map((d) => `||${d}^$dnsrewrite=REFUSED`).join('\n') + '\n';
  const pihole = all.join('\n') + '\n';
  const ubo = all.map((d) => `||${d}^`).join('\n') + '\n';
  const hosts = all.map((d) => `0.0.0.0 ${d}`).join('\n') + '\n';
  return { count: all.length, nextdns, pihole, ubo, hosts };
}
