// popup.js — панель щита. Активная вкладка берётся через activeTab (жест пользователя).
const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);

let CURRENT = null;   // {id, url}

function hostOf(url) {
  try { return new URL(url).hostname; } catch { return null; }
}

async function refresh() {
  const st = await send({ type: 'get-state' });
  if (!st || !st.ok) { $('mode-hint').textContent = 'Страж молчит: ' + (st && st.reason || 'нет ответа'); return; }
  const tab = await send({ type: 'get-tab' });
  CURRENT = tab && tab.ok ? tab.tab : null;
  const host = CURRENT ? hostOf(CURRENT.url) : null;

  // режимы
  document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === st.mode));
  const hints = {
    off: 'Щит спит. Паузы и списки тоже не активны.',
    basic: 'Базовый: трекеры 48 + cname 16 = 64 домена (статика) + авто-списки.',
    strict: 'Строгий: + реклама 30 + виджеты 14 = 108 статика + авто-списки.',
  };
  $('mode-hint').textContent = hints[st.mode] || '';

  // авто-списки
  const L = st.lists;
  $('lists-chip').textContent = L.enabled ? `вкл · ${L.total}` : 'выкл';
  $('lists-chip').classList.toggle('on', L.enabled && L.total > 0);
  $('lists-status').textContent = L.enabled
    ? `Правил: ${L.total} из ${L.cap} · обрезано: ${L.trimmed} · синк: ${L.lastSync ? new Date(L.lastSync).toLocaleString('ru') : '—'}`
    : 'Выключено. Включение запросит доступ к сети — без него список из сети не взять (честное ограничение MV3).';
  $('lists-sources').innerHTML = (L.sources || []).map((s) => `
    <div class="src"><span>${s.ok ? '✔' : '✘'} ${s.name}</span>
    <span class="${s.ok ? 'ok' : 'bad'}">${s.ok ? s.domains + ' дом.' + (s.skipped ? ' / проп.' + s.skipped : '') : (s.error || 'отказ')}</span></div>
  `).join('');

  // многоликость
  $('iso-chip').textContent = st.sessions.length ? `${st.sessions.length} сесс.` : '—';
  $('iso-chip').classList.toggle('on', st.sessions.length > 0);
  $('iso-list').innerHTML = st.sessions.map((s) => `
    <div class="session">вкладка #${s.tabId} · доменов: ${s.domains.length} · кук: ${s.cookies} · ${new Date(s.startedAt).toLocaleTimeString('ru')}</div>
  `).join('') || '<div class="hint">Сессий нет.</div>';

  // GPC
  $('gpc').checked = st.gpc;

  // список вкладки
  $('tab-domains').textContent = 'считаю…';
  if (CURRENT && st.mode !== 'off') {
    try {
      const res = await chrome.declarativeNetRequest.getMatchedRules({ tabId: CURRENT.id });
      const hosts = [...new Set(res.rulesMatchedInfo.map((r) => {
        try { return new URL(r.request.url).hostname; } catch { return null; }
      }).filter(Boolean))];
      hosts.sort();
      $('tab-domains').textContent = hosts.length ? hosts.join('\n') : 'чисто — ни одного попадания';
    } catch (e) {
      $('tab-domains').textContent = 'список недоступен в этом браузере (getMatchedRules — только у распакованных расширений); счётчик на иконке работает всегда';
    }
  } else {
    $('tab-domains').textContent = host ? 'щит выключен' : 'нет активной вкладки';
  }

  // паузы текущего сайта
  const pause = host ? st.pauses[host] : null;
  const p = Object.keys(st.pauses || {}).find((d) => host && (host === d || host.endsWith('.' + d)));
  $('mode-hint').textContent += (p ? ` · пауза: ${p} (${st.pauses[p].forever ? 'навсегда' : 'до ' + new Date(st.pauses[p].until).toLocaleTimeString('ru')})` : '');

  $('ver').textContent = 'v' + chrome.runtime.getManifest().version;
}

document.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', async () => {
  await send({ type: 'set-mode', mode: b.dataset.mode });
  refresh();
}));

$('pause-1h').addEventListener('click', async () => {
  const h = CURRENT && hostOf(CURRENT.url); if (h) { await send({ type: 'pause-site', domain: h }); refresh(); }
});
$('pause-forever').addEventListener('click', async () => {
  const h = CURRENT && hostOf(CURRENT.url); if (h) { await send({ type: 'pause-site', domain: h, forever: true }); refresh(); }
});
$('unpause').addEventListener('click', async () => {
  const h = CURRENT && hostOf(CURRENT.url); if (h) { await send({ type: 'unpause-site', domain: h }); refresh(); }
});
$('wipe').addEventListener('click', async () => {
  const h = CURRENT && hostOf(CURRENT.url);
  if (h && confirm(`Стереть cookies, localStorage, IndexedDB, Cache и Service Workers на ${h}? Вас разлогинит.`)) {
    await send({ type: 'wipe-site', origins: [`https://${h}`] });
  }
});
$('copy-list').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('tab-domains').textContent);
  $('copy-list').textContent = 'Скопировано';
  setTimeout(() => { $('copy-list').textContent = 'Копировать список'; }, 1200);
});
$('lists-enable').addEventListener('click', async () => { await send({ type: 'enable-lists' }); refresh(); });
$('lists-sync').addEventListener('click', async () => {
  $('lists-status').textContent = 'тяну списки…';
  const r = await send({ type: 'sync-now' });
  if (!r.ok) $('lists-status').textContent = 'Синк: ' + (r.result && r.result.reason || 'отказ');
  refresh();
});
$('lists-disable').addEventListener('click', async () => { await send({ type: 'disable-lists' }); refresh(); });
$('iso-start').addEventListener('click', async () => {
  if (!CURRENT) return;
  const r = await send({ type: 'iso-start', tabId: CURRENT.id });
  if (!r.ok) alert('Сессия не открылась: ' + (r.reason || '?'));
  refresh();
});
$('iso-stop').addEventListener('click', async () => {
  if (!CURRENT) return;
  await send({ type: 'iso-stop', tabId: CURRENT.id });
  refresh();
});
$('gpc').addEventListener('change', async (e) => {
  if (e.target.checked) {
    const r = await send({ type: 'gpc-set', on: true });
    if (r && !r.ok) e.target.checked = false;
  } else {
    await send({ type: 'gpc-set', on: false });
  }
});
$('open-guide').addEventListener('click', () => chrome.runtime.openOptionsPage());

refresh();
