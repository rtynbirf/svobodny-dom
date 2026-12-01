// modules/gpc.js — GPC (Sec-GPC: 1) — только после выдачи сети (optional <all_urls>).
import { gpcRule } from './logic.js';

const GPC_ID = 700;

export async function setGpc(on) {
  const st = await chrome.storage.local.get('state');
  const s = st.state || {};
  s.gpc = !!on;
  await chrome.storage.local.set({ state: s });
  if (on) {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [GPC_ID],
      addRules: [gpcRule(GPC_ID)],
    });
  } else {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [GPC_ID] });
  }
  return s.gpc;
}

export async function getGpc() {
  const st = await chrome.storage.local.get('state');
  return !!(st.state && st.state.gpc);
}
