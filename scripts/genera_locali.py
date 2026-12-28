# -*- coding: utf-8 -*-
"""Crea assets/data/locali.json: i locali con una storia vera di serate in tema.

Parte da events.json + archivio. Entra chi ha posizione certa, almeno 3 date
diverse e almeno una serata nell'ultimo anno (o in programma). Restano fuori
arene, stadi, teatri lirici, hotel e luoghi segreti.
Si possono aggiungere locali a mano in assets/data/locali_manuali.json:
  [{"nome": "...", "citta": "...", "paese_code": "IT", "lat": 0, "lng": 0,
    "indirizzo": "...", "genere": "rock", "link": "https://..."}]
"""
import json
import math
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path

import filtro_tema

DATI = Path(__file__).resolve().parents[1] / "assets" / "data"
MIN_DATE = 3
ESCLUSI = re.compile(
    r"\b(arena|stadi\w*|estadi\w*|stade|forum|pala\w*|palais des sports|velodrom\w*|hippodrom\w*|ippodromo|hotel|hostel|"
    r"fiera|expo|messe\w*|stadthalle|kongress\w*|conference|racecourse|park|parc|parque|beach|playa|lungomare|"
    r"festival|open air|tba|tbd|tbc|secret|castle|castello|theatre royal|philharmon\w*|filarmonica|auditori\w*|cathedral|"
    r"church|opera|anfiteatro|amphitheat\w*|teatro romano|boat|cruise|various|online|private club|dome|exhibition|estate|barracks|bowl|ahoy|werchter|the o2|sec centre|p&j live|sant jordi|las ventas|"
    r"villa|masseria|spazio cavea|frihamnen|fields?|square|harbour|racetrack|airport|university|castell?o?)\b", re.I)
ARTICOLI = re.compile(r"\b(sala|club|the|le|la|el|discoteca|venue|live|bar)\b")
ZONE = {"all", "north", "south", "east", "west", "central", "north east", "north west", "south east", "south west"}


def norm(testo):
    testo = unicodedata.normalize("NFKD", str(testo or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", testo).strip()


def radice(nome, citta=""):
    """'Sala Razzmatazz 2', 'Razzmatazz Barcelona' -> 'razzmatazz': stesso posto, un punto solo."""
    base = norm(re.sub(r"\([^)]*\)", " ", str(nome))) or norm(nome)
    breve = ARTICOLI.sub(" ", base)
    for parola in norm(citta).split() + ["milano", "roma", "ibiza", "barcelona", "madrid"]:
        breve = re.sub(rf"\b{re.escape(parola)}\b", " ", breve)
    breve = re.sub(r"\b(stage|room|saal)?\s*[1-4]\s*$", " ", breve)
    breve = re.sub(r"\s+", " ", breve).strip()
    return breve if len(breve) > 2 else base


def metri(a, b):
    x = math.radians(b[1] - a[1]) * math.cos(math.radians((a[0] + b[0]) / 2))
    return 6371000 * math.hypot(x, math.radians(b[0] - a[0]))


def famiglia(generi):
    testo = " ".join(generi).lower()
    if re.search(r"hip.?hop|\brap\b|trap|drill|grime", testo):
        return "rap"
    if re.search(r"techno|electro|house|dance|club|trance|ambient|dubstep|drum|rave", testo):
        return "electronic"
    return "rock"


def raggruppa(eventi):
    gruppi = defaultdict(list)  # (paese, radice) -> gruppi vicini tra loro
    for e in eventi:
        nome = str(e.get("locale") or "").strip()
        lat, lng = e.get("lat"), e.get("lng")
        if not nome or not isinstance(lat, (int, float)) or not isinstance(lng, (int, float)) or (lat == 0 and lng == 0):
            continue
        if ESCLUSI.search(nome) or not norm(nome):
            continue
        lista = gruppi[(e.get("paese_code"), radice(nome, e.get("citta")))]
        for gruppo in lista:
            if metri(gruppo["punto"], (lat, lng)) < 300:
                gruppo["eventi"].append(e)
                break
        else:
            lista.append({"punto": (lat, lng), "eventi": [e]})
    return gruppi


def main():
    oggi = date.today()
    anno_fa = (oggi - timedelta(days=365)).isoformat()
    tutti = json.loads((DATI / "events.json").read_text(encoding="utf-8"))
    archivio = DATI / "events_archivio.json"
    if archivio.exists():
        tutti += json.loads(archivio.read_text(encoding="utf-8"))
    tutti, _ = filtro_tema.filtra([e for e in tutti if e.get("data")])
    locali = []
    for (paese, _), lista in raggruppa(tutti).items():
        for gruppo in lista:
            ev = gruppo["eventi"]
            date_serate = {str(e["data"])[:10] for e in ev}
            if len(date_serate) < MIN_DATE or max(date_serate) < anno_fa:
                continue
            piu = lambda campo: Counter(str(e.get(campo) or "").strip() for e in ev if str(e.get(campo) or "").strip()).most_common()
            citta = [c for c, _ in piu("citta") if norm(c) not in ZONE]
            fam = Counter(famiglia([str(g) for g in (e.get("genere") or [])]) for e in ev)
            totale = sum(fam.values())
            locali.append({
                "nome": piu("locale")[0][0], "nomi": sorted({str(e["locale"]).strip().lower() for e in ev}),
                "citta": citta[0] if citta else "", "paese_code": paese,
                "indirizzo": (piu("indirizzo") or [("", 0)])[0][0],
                "lat": round(gruppo["punto"][0], 5), "lng": round(gruppo["punto"][1], 5),
                "generi": [g for g, n in fam.most_common() if n / totale >= 0.2], "serate": len(date_serate)})
    manuali = DATI / "locali_manuali.json"
    if manuali.exists():
        for m in json.loads(manuali.read_text(encoding="utf-8")):
            locali.append({"nome": m["nome"], "nomi": [m["nome"].lower()], "citta": m["citta"],
                           "paese_code": m["paese_code"], "indirizzo": m.get("indirizzo", ""), "lat": m["lat"], "lng": m["lng"],
                           "generi": [m.get("genere") or "rock"], "serate": 0, "link": m.get("link", "")})
    locali.sort(key=lambda x: (-x["serate"], x["nome"]))
    (DATI / "locali.json").write_text(json.dumps(locali, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Locali sulla mappa: {len(locali)}", dict(Counter(x["paese_code"] for x in locali).most_common(8)))


if __name__ == "__main__":
    main()
