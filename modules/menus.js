// modules/menus.js — ПКМ-привязка (в честь исходной претензии: «И ПРИВЯЖИ К ПКМ»).
import { SHIELD } from './shield.js';

const IDS = {
  'house-pause-1h':   { title: '🛡 Пауза щита на этом сайте (1 час)', ctx: 'page' },
  'house-pause-forever': { title: '🛡 Пауза щита на этом сайте (навсегда)', ctx: 'page' },
  'house-unpause':    { title: '🛡 Снять паузу с этого сайта', ctx: 'page' },
  'house-allow':      { title: '🛡 Никогда не блокировать этот домен', ctx: 'page' },
  'house-wipe':       { title: '🧹 Стереть данные этого сайта', ctx: 'page' },
  'house-guide':      { title: '📖 Справка и план на 7 дней', ctx: ['action'] },
  'house-sep1':       { type: 'separator', ctx: 'page' },
  'house-sep2':       { type: 'separator', ctx: 'page' },
};

export async function buildMenus() {
  await chrome.contextMenus.removeAll();
  for (const [id, def] of Object.entries(IDS)) {
    chrome.contextMenus.create({
      id,
      title: def.title,
      type: def.type || 'normal',
      contexts: def.ctx || def.contexts,
    });
  }
}

export async function onClick(info, tab) {
  const id = info.menuItemId;
  if (id === 'house-guide') {
    chrome.runtime.openOptionsPage();
    return { ok: true };
  }
  let host = null;
  try {
    const url = (info.pageUrl || (tab && tab.url) || '').trim();
    if (url) host = new URL(url).hostname;
  } catch { host = null; }
  if (!host && id !== 'house-guide') return { ok: false, reason: 'нет адреса' };

  switch (id) {
    case 'house-pause-1h':    await SHIELD.pauseSite(host, false); break;
    case 'house-pause-forever': await SHIELD.pauseSite(host, true); break;
    case 'house-unpause':     await SHIELD.unpauseSite(host); break;
    case 'house-allow':       await SHIELD.allowDomain(host); break;
    case 'house-wipe': {
      if (tab && tab.id != null) {
        // Живой добив: sessionStorage/localStorage страницы — browsingData их не берёт.
        // activeTab выдан ПКМ-жестом, поэтому scripting легален без постоянных прав.
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => { try { sessionStorage.clear(); localStorage.clear(); } catch {} },
          });
        } catch { /* внутренние страницы браузера — не наша земля */ }
        await chrome.tabs.sendMessage(tab.id, { type: 'house-wipe-please' }).catch(() => {});
      }
      await SHIELD.wipeSite([`https://${host}`]);
      break;
    }
    default: return { ok: false };
  }
  return { ok: true, id, host };
}
