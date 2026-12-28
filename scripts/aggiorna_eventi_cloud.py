"""Aggiornamento eventi senza PC (GitHub Actions). Stesse fasi di aggiorna_eventi_auto.bat.

Differenza: se una fonte non risponde si salta e gli eventi gia online restano.
La pubblicazione si blocca se nessuna fonte funziona o se gli eventi crollano.
"""
import json
import os
import subprocess
import sys
import time
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
EVENTS = HERE.parent / "assets" / "data" / "events.json"
INGEST = "coordinate eventi/ingest.py"
AREE_RA = HERE / "ra_aree.txt"  # numeri delle citta di Resident Advisor, si crea da solo
SOGLIA = 0.6  # sotto il 60% degli eventi futuri di partenza non si pubblica


def esegui(*args, minuti=90):
    print("\n---", " ".join(args), flush=True)
    try:
        return subprocess.run([sys.executable, *args], cwd=HERE, timeout=minuti * 60).returncode == 0
    except subprocess.TimeoutExpired:
        print("Tempo scaduto", flush=True)
        return False


def futuri():
    oggi = date.today().isoformat()
    eventi = json.loads(EVENTS.read_text(encoding="utf-8"))
    return sum(1 for e in eventi if str(e.get("data") or "")[:10] >= oggi)


def obbligatorio(*args, minuti=90):
    if not esegui(*args, minuti=minuti):
        sys.exit("ERRORE in " + " ".join(args) + ": niente pubblicazione.")


def prepara_aree_ra():
    """Sul PC le citta stanno in config.bat. Qui si leggono da ra_aree.txt o si cercano una volta."""
    if os.environ.get("RA_AREAS"):
        return True
    if not AREE_RA.exists():
        import ra_trova_aree as ra
        gte = date.today().isoformat() + "T00:00:00.000Z"
        lte = date.fromordinal(date.today().toordinal() + 120).isoformat() + "T00:00:00.000Z"
        if not ra.interroga_area(13, gte, lte, 0.6):  # 13 = Londra: se tace, la fonte e bloccata
            return False
        trovate, inizio = [], time.monotonic()
        for area in range(1, 701):
            if time.monotonic() - inizio > 45 * 60:
                print("Ricerca citta interrotta per tempo: non salvo un elenco parziale.", flush=True)
                return False
            esito = ra.interroga_area(area, gte, lte, 0.6, tentativi=2)
            if esito and esito[1] in ra.PAESI_EU_DEFAULT:
                trovate.append(area)
                print(f"  RA {area}: {esito[0]} ({esito[1]})", flush=True)
        if not trovate:
            return False
        AREE_RA.write_text(",".join(map(str, trovate)) + "\n", encoding="utf-8")
    os.environ["RA_AREAS"] = AREE_RA.read_text(encoding="utf-8").strip()
    print("Citta Resident Advisor:", os.environ["RA_AREAS"], flush=True)
    return True


def main():
    os.environ["DPA_GEOCODIFICA_DOPO"] = "1"
    prima = futuri()
    fonti = {
        "Ticketmaster": [[INGEST], [INGEST, "--approva-fonte", "ticketmaster"]],
        "Dice": [["dice.py"], ["arricchisci_genere.py", "--max", "400"], ["dice.py", "--approva"]],
        "Skiddle": [["skiddle.py"], ["skiddle.py", "--approva"]],
        "Resident Advisor": [["residentadvisor.py"], ["residentadvisor.py", "--approva"]],
        "Festival e promoter": [
            ["fonti_europee.py", "--concert-only", "--enqueue-events", "--max-pages", "30", "--delay", "1.5",
             "--output", "../assets/data/events_concerti_europei_pending.json"],
            [INGEST, "--approva-prefisso", "europa:"]],
    }
    chiavi = {"Ticketmaster": "TM_API_KEY", "Skiddle": "SKIDDLE_KEY"}
    esito = {}
    for nome, passi in fonti.items():
        if nome in chiavi and not os.environ.get(chiavi[nome]):
            esito[nome] = "saltata: manca la chiave " + chiavi[nome]
            continue
        if nome == "Resident Advisor" and not prepara_aree_ra():
            esito[nome] = "NON disponibile da questo server"
            continue
        inizio = futuri()
        ok = all(esegui(*passo, minuti=60) for passo in passi)
        esito[nome] = ("ok" if ok else "NON disponibile") + f", {futuri() - inizio:+d} eventi"

    obbligatorio(INGEST, "--archivia-passati")
    obbligatorio("filtro_tema.py", "--apply")
    obbligatorio("coordinate eventi/coordinate_eventi.py", "--apply")
    if not esegui("coordinate eventi/geocodifica_coordinate.py", "--apply", "--limit", "1500",
                  "--delay", "1.5", "--retry-incerti-giorni", "30", "--max-minuti", "100", minuti=120):
        esito["Coordinate"] = "saltate, si riprova la prossima settimana"
    dopo = futuri()
    righe = [f"Eventi futuri: {prima} -> {dopo}"] + [f"{k}: {v}" for k, v in esito.items()]
    print("\n" + "\n".join(righe), flush=True)
    riepilogo = os.environ.get("GITHUB_STEP_SUMMARY")
    if riepilogo:
        Path(riepilogo).write_text("\n".join("- " + r for r in righe) + "\n", encoding="utf-8")
    if not any(v.startswith("ok") for v in esito.values()):
        sys.exit("Nessuna fonte ha funzionato: niente pubblicazione.")
    if dopo < prima * SOGLIA:
        sys.exit("Eventi crollati: niente pubblicazione, serve un controllo.")
    esegui("genera_locali.py")  # locali sulla mappa: se fallisce resta l'elenco precedente
    obbligatorio("genera_pagine_locali.py")
    obbligatorio("genera_seo.py")


if __name__ == "__main__":
    main()
