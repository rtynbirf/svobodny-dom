#!/usr/bin/env python3
"""МАНИФЕСТ-СТРАЖ: приёмка тела СВОБОДНОГО ДОМА без запуска браузера.

Проверяет: (1) manifest.json — MV3, версия, минимум Chrome 121+, права, ссылки на
файлы (иконки/попап/справка/worker); (2) ES-импорты всех модулей разрешаются в
существующие файлы; (3) DNR-статика: валидный JSON, уникальность id внутри
тира, budget <= 30 000 правил на тир (док Chrome), обязательные поля правила;
(4) PNG-магия у иконок. Любой разрыв — вердикт FAIL и код 2 (fail-closed).
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PERMS_REQUIRED = {"storage", "declarativeNetRequest", "alarms", "browsingData",
                  "activeTab", "tabs", "contextMenus", "scripting"}
ACTION_TYPES = {"block", "allow", "allowAllRequests", "redirect", "modifyHeaders"}
KNOWN_COND = {"requestDomains", "initiatorDomains", "excludedInitiatorDomains",
              "domainType", "tabIds", "resourceTypes", "urlFilter", "regexFilter",
              "excludedRequestDomains", "requestMethods", "domains"}

def fail(msgs, m):
    msgs.append(m)

def main():
    msgs = []
    mp = os.path.join(ROOT, "manifest.json")
    try:
        m = json.load(open(mp, encoding="utf-8"))
    except Exception as e:
        print("МАНИФЕСТ-СТРАЖ: FAIL — manifest.json не читается:", e); sys.exit(2)

    if m.get("manifest_version") != 3: fail(msgs, "manifest_version != 3")
    if not re.fullmatch(r"\d+\.\d+\.\d+", m.get("version", "")): fail(msgs, f"плохая версия: {m.get('version')!r}")
    min_chrome = int(m.get("minimum_chrome_version", "0"))
    if min_chrome < 121: fail(msgs, f"minimum_chrome_version {min_chrome} < 121 (лимит динамики 30 000 — только с 121)")
    have = set(m.get("permissions", []))
    missing = PERMS_REQUIRED - have
    if missing: fail(msgs, "не хватает прав: " + ", ".join(sorted(missing)))
    if "<all_urls>" in have: fail(msgs, "<all_urls> в постоянных правах — контракт семьи: optional-only")

    def exists(rel, what):
        if not os.path.exists(os.path.join(ROOT, rel)): fail(msgs, f"{what}: файла нет: {rel}")

    for k, what in (("service_worker", "background.service_worker"),):
        bg = m.get("background", {})
        if bg.get(k): exists(bg[k], what)
        else: fail(msgs, what + ": не объявлен")
    if bg.get("type") != "module": fail(msgs, "background.type != module (ES-модули семьи)")

    icons = m.get("icons", {})
    for size, rel in icons.items():
        exists(rel, f"icons[{size}]")
        p = os.path.join(ROOT, rel)
        if os.path.exists(p):
            with open(p, "rb") as f:
                if f.read(8)[:8] != b"\x89PNG\r\n\x1a\n": fail(msgs, f"icons[{size}]: не PNG")

    if m.get("action", {}).get("default_popup"): exists(m["action"]["default_popup"], "action.default_popup")
    else: fail(msgs, "action.default_popup не объявлен")
    if m.get("options_page"): exists(m["options_page"], "options_page")
    else: fail(msgs, "options_page не объявлен")

    # ES-импорты: каждый импорт каждого модуля должен разрешаться в файл
    modules_dir = os.path.join(ROOT, "modules")
    js_all = ["service-worker.js"] + [os.path.join("modules", f) for f in sorted(os.listdir(modules_dir)) if f.endswith(".js")]
    imp_re = re.compile(r"""(?:import\s[^'"]*?from\s*|import\s*\(\s*)['"](\.[^'"]+)['"]""")
    for js in js_all:
        text = open(os.path.join(ROOT, js), encoding="utf-8").read()
        for spec in imp_re.findall(text):
            target = os.path.normpath(os.path.join(os.path.dirname(js), spec))
            if not os.path.exists(os.path.join(ROOT, target)):
                fail(msgs, f"{js}: импорт не разрешается: {spec}")

    # DNR-статика. Уникальность id — ВНУТРИ тира (док Chrome: id уникален в рамках
    # своего ruleset; между тирами повторение легально — живой прогон Chrome 157 подтверждает).
    dnr = m.get("declarative_net_request", {}).get("rule_resources", [])
    if not dnr: fail(msgs, "declarative_net_request.rule_resources пуст")
    total = 0
    for rs in dnr:
        exists(rs.get("path", ""), f"ruleset {rs.get('id')}")
        p = os.path.join(ROOT, rs.get("path", ""))
        if not os.path.exists(p): continue
        try:
            rules = json.load(open(p, encoding="utf-8"))
        except Exception as e:
            fail(msgs, f"{rs.get('path')}: не JSON: {e}"); continue
        total += len(rules)
        if len(rules) > 30000: fail(msgs, f"{rs.get('path')}: {len(rules)} > 30 000 (лимит тира)")
        seen_ids = set()
        for r in rules:
            rid = r.get("id")
            if not isinstance(rid, int) or rid < 1: fail(msgs, f"{rs.get('path')}: плохой id {rid!r}")
            if rid in seen_ids: fail(msgs, f"{rs.get('path')}: id {rid} дублируется внутри тира")
            seen_ids.add(rid)
            if r.get("action", {}).get("type") not in ACTION_TYPES:
                fail(msgs, f"{rs.get('path')}: правило {rid}: неизвестный action.type")
            cond = r.get("condition", {})
            unknown = set(cond) - KNOWN_COND
            if unknown: fail(msgs, f"{rs.get('path')}: правило {rid}: неизвестные поля condition: {sorted(unknown)}")
    if total > 30000: fail(msgs, f"статика итого {total} > 30 000")

    if msgs:
        print("МАНИФЕСТ-СТРАЖ: FAIL")
        for x in msgs: print(" -", x)
        sys.exit(2)
    print(f"МАНИФЕСТ-СТРАЖ: ПАСС · MV3 · Chrome>={min_chrome} · права {len(have)} · "
          f"тиры DNR {len(dnr)} · правил статики {total} · модулей {len(js_all)} · импорты целы")

if __name__ == "__main__":
    main()
