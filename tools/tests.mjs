// tools/tests.mjs — юнит-свидетель ЧИСТОЙ логики (modules/logic.js). Запуск: node tools/tests.mjs
import { parseList, trimDomains, normalizeDomain, registrable, parseSetCookie,
         jarSerialize, jarMerge, buildExports, isoRule, isoEmptyRule, pauseRule,
         allowRule, blockRule, gpcRule, DYN } from '../modules/logic.js';

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name); }
}

console.log('1) hosts-парсер');
{
  const txt = `
# комментарий
0.0.0.0 doubleclick.net
127.0.0.1 adnxs.com # инлайн
::1 ipv6.host
0.0.0.0 LOWER.EXAMPLE.COM
0.0.0.0  .bad  127.0.0.1 0.0.0.0/1
justadomain.example
||abp-domain.example^
||abp/path^$script
@@||exception.example^
@@||skip.example^$script
/garbage/
`;
  const r = parseList(txt);
  ok(r.domains.includes('doubleclick.net'), 'hosts: 0.0.0.0 domain');
  ok(r.domains.includes('adnxs.com'), 'hosts: 127.0.0.1 domain');
  ok(r.domains.includes('ipv6.host'), 'hosts: ::1 domain');
  ok(r.domains.includes('lower.example.com'), 'нормализация к нижнему регистру');
  ok(r.domains.includes('justadomain.example'), 'голый домен');
  ok(r.domains.includes('abp-domain.example'), 'ABP ||домен^');
  ok(!r.domains.some((d) => d.includes('/')), 'urlFilter с путём не попал');
  ok(!r.domains.includes('exception.example'), '@@-исключение не блок');
  ok(!r.domains.includes('skip.example'), '@@ с опциями не блок');
  ok(r.skipped >= 5, 'честный счёт пропущенных (>=5), факт: ' + r.skipped);
  ok(new Set(r.domains).size === r.domains.length, 'дубли сняты');
}

console.log('2) нормализация домена');
{
  ok(normalizeDomain('.example.com.') === 'example.com', 'точки по краям сняты');
  ok(normalizeDomain('*.example.com') === 'example.com', 'wildcard снят');
  ok(normalizeDomain('a') === null, 'один лейбл — отказ');
  ok(normalizeDomain('exa mple.com') === null, 'пробел — отказ');
  ok(normalizeDomain('https://x.ru') === null, 'URL — отказ');
  ok(normalizeDomain('0.0.0.0') === null, 'IP-адрес — отказ (шрам живого списка)');
  ok(normalizeDomain('localhost.localdomain') === null, 'локальное имя — отказ');
  ok(normalizeDomain('myhost.local') === null, '.local — отказ');
}

console.log('3) бюджет и детерминизм');
{
  const lists = [
    { domains: ['a.example', 'b.example', 'c.example'] },
    { domains: ['c.example', 'd.example'] },
  ];
  const t = trimDomains(lists, 3);
  ok(t.domains.join(',') === 'a.example,b.example,c.example', 'порядок источников мажорен');
  ok(t.trimmed === 1, 'обрезано ровно 1, факт: ' + t.trimmed);
  const t2 = trimDomains(lists, 3);
  ok(JSON.stringify(t) === JSON.stringify(t2), 'детерминизм: два прогона равны');
  ok(DYN.BLOCK_CAP === 20000 && DYN.BLOCK_BASE === 1000000, 'диапазон динамики в хвосте id-пространства');
  ok(DYN.BLOCK_CAP <= 30000, 'забор динамики в рамках MAX_NUMBER_OF_DYNAMIC_RULES = 30 000 (док, Chrome 121+)');
  // id-пространство без столкновений: gpc 700, allow 5000-5999, pause 9000-9499,
  // динамика 1000000+, многоликость 2000000+.
  const ranges = [[600, 700], [5000, 5999], [9000, 9499],
                  [DYN.BLOCK_BASE, DYN.BLOCK_BASE + DYN.BLOCK_CAP - 1],
                  [2000000, 2000000 + DYN.BLOCK_CAP - 1]];
  const srt = ranges.slice().sort((a, b) => a[0] - b[0]);
  let disjoint = true;
  for (let i = 1; i < srt.length; i++) if (srt[i][0] <= srt[i - 1][1]) disjoint = false;
  ok(disjoint, 'id-диапазоны (gpc/allow/pause/динамика/многоликость) не пересекаются');
}

console.log('4) многоликость: банка');
{
  const p = parseSetCookie('SID=abc123; HttpOnly; Path=/');
  ok(!!p && p[0] === 'SID' && p[1] === 'abc123', 'Set-Cookie → пара, флаги отброшены');
  ok(parseSetCookie('invalid') === null, 'мусор → null');
  let jar = jarMerge([], 'SID', 'a');
  jar = jarMerge(jar, 'UID', 'b');
  jar = jarMerge(jar, 'SID', 'c');            // перезапись по имени
  ok(jar.length === 2 && jarSerialize(jar) === 'UID=b; SID=c', 'перезапись имени и сериализация');
  const rule = isoRule(42, 'example.com', 'UID=b; SID=c', 2000001);
  ok(rule.condition.tabIds[0] === 42 && rule.condition.requestDomains[0] === 'example.com'
     && rule.action.requestHeaders[0].value === 'UID=b; SID=c', 'isoRule: вкладка+домен+банка');
  ok(isoEmptyRule(42, 2000000).action.requestHeaders[0].value === '', 'isoEmptyRule: пустая банка');
}

console.log('5) DNR-правила: приоритеты');
{
  const p = pauseRule('example.com', 9001);
  ok(p.action.type === 'allowAllRequests' && p.condition.initiatorDomains[0] === 'example.com', 'pause: allowAllRequests по initiator');
  ok(p.priority > blockRule('x.example', 1).priority, 'пауза главнее блока');
  const a = allowRule('x.example', 5001);
  ok(a.priority > blockRule('x.example', 1).priority, 'allow главнее блока');
  const g = gpcRule(700);
  ok(g.action.requestHeaders[0].header === 'Sec-GPC' && g.action.requestHeaders[0].value === '1', 'GPC-заголовок');
}

console.log('6) экспорты');
{
  const ex = buildExports(['a.example', 'b.example'], ['b.example', 'c.example']);
  ok(ex.count === 3, 'дубли сняты: ' + ex.count);
  ok(ex.nextdns.includes('||a.example^$dnsrewrite=REFUSED'), 'NextDNS-формат');
  ok(ex.ubo.includes('||a.example^'), 'uBO-формат');
  ok(ex.hosts.split('\n')[0] === '0.0.0.0 a.example', 'hosts-формат');
  ok(ex.pihole.includes('c.example'), 'Pi-hole-формат');
}

console.log('7) регистрируемый домен');
{
  ok(registrable('client.site.com') === 'site.com', 'поддомен → основа');
  ok(registrable('site.com') === 'site.com', 'осесть — не сломаться');
  ok(registrable(null) === null, 'null — null');
}

console.log('8) источники интегратора');
{
  const { SOURCES } = await import('../modules/autolists.js');
  ok(SOURCES.length >= 4, 'источников >= 4, факт: ' + SOURCES.length);
  ok(SOURCES.every((s) => /^https:\/\//.test(s.url)), 'все источники — живые https');
  ok(SOURCES.every((s) => typeof s.license === 'string' && s.license.length > 10), 'у всех лицензия названа словами');
  ok(SOURCES.map((s) => s.weight).every((w, i, a) => i === 0 || w > a[i - 1]), 'веса строго возрастают (порядок бюджета)');
}

console.log(`\nИТОГ: PASS ${pass} · FAIL ${fail}`);
process.exit(fail ? 2 : 0);