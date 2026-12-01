// guide.js — справка: версия + экспорты всех доменов щита.
const $ = (id) => document.getElementById(id);
$('ver').textContent = chrome.runtime.getManifest().version;

function download(name, text) {
  const blob = new Blob([text], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function buildExport(kind, fname) {
  const r = await chrome.runtime.sendMessage({ type: 'get-domains' });
  if (!r || !r.ok) { $('exp-note').textContent = 'Домены не получены: ' + (r && r.reason || '?'); return; }
  // buildExports лежит в чистой логике — импорт в страницу опций легален (тот же корпус)
  const { buildExports } = await import('../modules/logic.js');
  const ex = buildExports(r.static, r.dynamic);
  download(fname, ex[kind]);
  $('exp-note').textContent = `Выгружено ${ex.count} доменов (статика ${r.static.length} + динамика ${r.dynamic.length}, дубли исключены) → ${fname}`;
}

$('exp-nextdns').addEventListener('click', () => buildExport('nextdns', 'free-house-nextdns.txt'));
$('exp-pihole').addEventListener('click', () => buildExport('pihole', 'free-house-pihole.txt'));
$('exp-ubo').addEventListener('click', () => buildExport('ubo', 'free-house-ubo.txt'));
$('exp-hosts').addEventListener('click', () => buildExport('hosts', 'free-house-hosts.txt'));
