// service-worker.js — оркестратор СВОБОДНОГО ДОМА (MV3, ES-модуль).
import { SHIELD } from './modules/shield.js';
import { scheduleSync, onAlarm as onListAlarm, enableAutolists, disableAutolists, syncNow, status as listStatus, allDomains } from './modules/autolists.js';
import { buildMenus, onClick } from './modules/menus.js';
import { startSession, stopSession, listSessions, onTabRemoved, ensureJarRule, hasAllUrls, requestAllUrls } from './modules/isolation.js';
import { setGpc, getGpc } from './modules/gpc.js';

chrome.runtime.onInstalled.addListener(async () => {
  const st = await chrome.storage.local.get('state');
  const s = st.state || {};
  if (!s.mode) s.mode = 'basic';           // НА АВТОМАТЕ: щит включён с рождения
  if (!s.autolists) {
    s.autolists = { enabled: false, sources: [], total: 0, trimmed: 0, domains: [] }; // сеть — по явному слову
  }
  s.iso = s.iso || { sessions: {}, nextRuleId: 2000000 };
  await chrome.storage.local.set({ state: s });
  await SHIELD.setMode(s.mode);
  await SHIELD.initBadge();
  await buildMenus();
  await scheduleSync();
});

chrome.runtime.onStartup.addListener(async () => {
  await SHIELD.initBadge();
  await buildMenus();
  const mode = await SHIELD.getMode();
  await SHIELD.setMode(mode);
  await scheduleSync();
});

chrome.contextMenus.onClicked.addListener((info, tab) => { onClick(info, tab); });

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name.startsWith('house-pause-')) SHIELD.alarmExpired(a.name);
  else if (a.name === 'house-sync') onListAlarm(a.name);
});

chrome.tabs.onRemoved.addListener((tabId) => { onTabRemoved(tabId); });

// Вкладка с открытой сессией уезжает на другой домен → банка под него появится при первом запросе.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.url) ensureJarRule(tabId, info.url);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      switch (msg && msg.type) {
        case 'get-state': {
          const mode = await SHIELD.getMode();
          const pauses = await SHIELD.listPauses();
          const lists = await listStatus();
          const gpc = await getGpc();
          const sessions = await listSessions();
          const net = await hasAllUrls();
          sendResponse({ ok: true, mode, pauses, lists, gpc, sessions, net });
          break;
        }
        case 'set-mode':      sendResponse({ ok: true, mode: await SHIELD.setMode(msg.mode) }); break;
        case 'enable-lists': {
          const granted = await requestAllUrls();
          if (!granted) { sendResponse({ ok: false, reason: 'сеть не выдана' }); break; }
          await enableAutolists();
          sendResponse({ ok: true, lists: await listStatus() });
          break;
        }
        case 'disable-lists': await disableAutolists(); sendResponse({ ok: true, lists: await listStatus() }); break;
        case 'sync-now':      sendResponse({ ok: true, result: await syncNow() }); break;
        case 'pause-site':    sendResponse({ ok: true, domain: await SHIELD.pauseSite(msg.domain, !!msg.forever) }); break;
        case 'unpause-site':  sendResponse({ ok: true, domain: await SHIELD.unpauseSite(msg.domain) }); break;
        case 'wipe-site':     await SHIELD.wipeSite(msg.origins); sendResponse({ ok: true }); break;
        case 'gpc-set':       sendResponse({ ok: true, gpc: await setGpc(!!msg.on) }); break;
        case 'iso-start':     sendResponse(await startSession(msg.tabId)); break;
        case 'iso-stop':      sendResponse(await stopSession(msg.tabId)); break;
        case 'iso-list':      sendResponse({ ok: true, sessions: await listSessions() }); break;
        case 'get-domains':   sendResponse({ ok: true, ...(await allDomains()) }); break;
        case 'get-tab': {
          const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
          sendResponse({ ok: true, tab: tabs[0] ? { id: tabs[0].id, url: tabs[0].url } : null });
          break;
        }
        default: sendResponse({ ok: false, reason: 'нет такого приказа' });
      }
    } catch (e) {
      sendResponse({ ok: false, reason: String(e && e.message || e) });
    }
  })();
  return true; // асинхронный ответ
});
