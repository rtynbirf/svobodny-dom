// tools/probe_sources.mjs — ЖИВОЙ пробой источников интегратора: каждый источник
// берётся из сети и парсится НАШИМ парсером (modules/logic.js). Запуск: node tools/probe_sources.mjs
import { SOURCES } from '../modules/autolists.js';
import { parseList } from '../modules/logic.js';

let ok = 0, bad = 0;
for (const s of SOURCES) {
  const t0 = Date.now();
  try {
    const res = await fetch(s.url, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    const r = parseList(text);
    if (!r.domains.length) throw new Error('парсер взял 0 доменов — источник мёртв или формат чужой');
    ok++;
    console.log(`  PASS ${s.name}: ${r.domains.length} доменов · пропущено ${r.skipped} · мусора в счёт не взято · ${Date.now() - t0} мс`);
  } catch (e) {
    bad++;
    console.log(`  FAIL ${s.name}: ${e && e.message || e}`);
  }
}
console.log(`\nЖИВОЙ ПРОБОЙ ИСТОЧНИКОВ: PASS ${ok} · FAIL ${bad}`);
process.exit(bad ? 2 : 0);
