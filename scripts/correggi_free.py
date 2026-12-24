# -*- coding: utf-8 -*-
"""Toglie FREE dagli eventi Resident Advisor e Skiddle senza prezzo, gia' raccolti.
Si lancia una volta: python correggi_free.py  (dalla cartella scripts). Non cancella eventi."""
import json, re, html
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
FONTI = ("ra", "skiddle")

# Gratis solo se lo dice il titolo, e senza orari o biglietti di mezzo
RE_GRATIS = re.compile(r"\b(free\s+(entry|entrance|admission|party)|ingresso\s+(libero|gratuito)|entrada\s+(libre|gratuita)|entr[eé]e\s+(libre|gratuite)|eintritt\s+frei)\b", re.I)
RE_LIMITI = re.compile(r"\b(before|until|till|til|bis|fino|antes|avant|tickets?)\b|\d{1,2}[:.]\d{2}", re.I)


def titolo_gratis(nome):
    nome = str(nome or "")
    return bool(RE_GRATIS.search(nome)) and not RE_LIMITI.search(nome)


def correggi(ev):
    tocca = False
    if titolo_gratis(ev.get("nome")) and ev.get("prezzo") in (None, ""):
        if not ev.get("gratuito"):
            ev["gratuito"] = True
            tocca = True
        return tocca
    if ev.get("gratuito") and ev.get("prezzo") in (None, "") and (ev.get("fonte") in FONTI or str(ev.get("id", "")).startswith(("ra-", "skiddle-"))):
        ev["gratuito"] = False
        tocca = True
    for b in ev.get("biglietti") or []:
        if isinstance(b, dict) and b.get("gratuito") and b.get("prezzo") in (None, "") and b.get("fonte") in FONTI:
            b["gratuito"] = False
            tocca = True
    return tocca


tot = 0
for nome in ("events.json", "events_archivio.json", "drunk-events.json"):
    p = ROOT / "assets" / "data" / nome
    if not p.exists():
        continue
    grezzo = p.read_text(encoding="utf-8")
    dati = json.loads(grezzo)
    lista = dati if isinstance(dati, list) else next(v for v in dati.values() if isinstance(v, list))
    n = sum(correggi(e) for e in lista)
    if n:
        compatto = "\n" not in grezzo.strip()
        testo = json.dumps(dati, ensure_ascii=False, separators=(",", ":")) if compatto else json.dumps(dati, ensure_ascii=False, indent=2)
        p.write_text(testo + ("\n" if grezzo.endswith("\n") else ""), encoding="utf-8", newline="\n")
    print(nome, n)
    if nome == "events.json":
        js = ROOT / "assets" / "js" / "events-data.js"
        t = js.read_text(encoding="utf-8")
        i = t.index("window.DPA_EVENTS_FALLBACK = ")
        js.write_text(t[:i] + "window.DPA_EVENTS_FALLBACK = " + json.dumps(dati, ensure_ascii=False, indent=2) + ";\n", encoding="utf-8", newline="\n")

VERSIONI = {"i18n.js?v=8": "i18n.js?v=30", "mappa.js?v=21": "mappa.js?v=30", "eventi.js?v=8": "eventi.js?v=30", "i18n.js?v=10": "i18n.js?v=30", "drunk.js?v=1": "drunk.js?v=30", "i18n.js?v=9": "i18n.js?v=30", "local-pages.js?v=1": "local-pages.js?v=30"}
pagine = 0
for p in ROOT.rglob("*.html"):
    if any(x in p.parts for x in ("backup", "Pagine non usate", ".git")):
        continue
    t = p.read_text(encoding="utf-8")
    n = t
    for a, b in VERSIONI.items():
        n = n.replace(a + '"', b + '"')
    if n != t:
        p.write_text(n, encoding="utf-8", newline="\n")
for lingua in ("it", "en", "es", "ca", "de", "fr"):
    for p in (ROOT / lingua).rglob("*.html"):
        t = p.read_text(encoding="utf-8")

        def uno(m):
            ev = json.loads(html.unescape(m.group(1)))
            if not correggi(ev):
                return m.group(0)
            return 'data-event="' + html.escape(json.dumps(ev, ensure_ascii=False, separators=(",", ":")), quote=True) + '"'
        n = re.sub(r'data-event="([^"]*)"', uno, t)
        if n != t:
            p.write_text(n, encoding="utf-8", newline="\n")
            pagine += 1
print("pagine per citta' corrette", pagine)
