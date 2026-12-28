"""Aggiornamento eventi senza PC (GitHub Actions). Stesse fasi di aggiorna_eventi_auto.bat.

Differenza: se una fonte non risponde si salta e gli eventi gia online restano.
La pubblicazione si blocca se nessuna fonte funziona o se gli eventi crollano.
"""
import json
import os
import subprocess
import sys
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
EVENTS = HERE.parent / "assets" / "data" / "events.json"
INGEST = "coordinate eventi/ingest.py"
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


def main():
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
    obbligatorio("genera_pagine_locali.py")
    obbligatorio("genera_seo.py")


if __name__ == "__main__":
    main()
