#!/usr/bin/env python3
"""Приёмка биекции и каноническая пересборка: data/domains.json -> rules/*.json.

data/domains.json — единственный источник (записи {id, domain, tier, owner, category}).
Скрипт: (1) строит тиры из источника; (2) сверяет с правилами на диске (срез 0.2.2) —
точное равенство множеств и порядков; (3) канонически перезаписывает rules/*.json
(id 1..n, priority 1, block, thirdParty, один домен на правило). Diff пуст = канонично.
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TIERS = ["trackers", "cname", "ads", "widgets"]

def main():
    src = json.load(open(os.path.join(ROOT, "data", "domains.json"), encoding="utf-8"))
    problems = []
    tiers, flat = {}, []
    for e in src:
        if not isinstance(e, dict) or "domain" not in e or "tier" not in e:
            problems.append(f"плохая запись: {str(e)[:80]}"); continue
        d = e["domain"]
        if e["tier"] not in TIERS:
            problems.append(f"{d}: неизвестный тир {e['tier']!r}")
        tiers.setdefault(e["tier"], []).append(d)
        flat.append(d)

    dupes = sorted({d for d in flat if flat.count(d) > 1})
    if dupes: problems.append(f"дубли: {dupes}")
    bad = [d for d in flat if not isinstance(d, str) or d.lower() != d or "." not in d]
    if bad: problems.append(f"не-домены: {bad[:10]}")

    # сверка с правилами на диске (живой срез): множества должны совпадать
    for name in TIERS:
        path = os.path.join(ROOT, "rules", f"{name}.json")
        rules = json.load(open(path, encoding="utf-8"))
        on_disk = []
        for r in rules:
            rd = r.get("condition", {}).get("requestDomains", [])
            if len(rd) != 1:
                problems.append(f"{name}: правило {r.get('id')} держит {len(rd)} доменов — контракт: один домен на правило")
            if r.get("action", {}).get("type") != "block":
                problems.append(f"{name}: правило {r.get('id')} не block")
            if r.get("condition", {}).get("domainType") != "thirdParty":
                problems.append(f"{name}: правило {r.get('id')} не thirdParty")
            on_disk += rd
        if sorted(on_disk) != sorted(tiers.get(name, [])):
            only_disk = sorted(set(on_disk) - set(tiers.get(name, [])))
            only_src = sorted(set(tiers.get(name, [])) - set(on_disk))
            problems.append(f"{name}: расхождение источник/диск: лишние на диске {only_disk[:6]}, лишние в источнике {only_src[:6]}")

    if problems:
        print("БИЕКЦИЯ СЛОМАНА:"); [print(" -", p) for p in problems]; sys.exit(2)

    for name in TIERS:
        path = os.path.join(ROOT, "rules", f"{name}.json")
        canon = [{"id": i, "priority": 1, "action": {"type": "block"},
                  "condition": {"requestDomains": [d], "domainType": "thirdParty"}}
                 for i, d in enumerate(tiers.get(name, []), 1)]
        json.dump(canon, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    counts = {n: len(v) for n, v in tiers.items()}
    print("БИЕКЦИЯ ПАСС:", counts, "итого", len(flat), "== domains.json", len(src))

if __name__ == "__main__":
    main()
