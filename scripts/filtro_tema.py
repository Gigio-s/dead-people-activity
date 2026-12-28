# -*- coding: utf-8 -*-
"""Toglie dagli eventi quello che non c'entra con i generi di Dead People Activity.

Restano rock, punk, metal, indie, alternative, rap/hip-hop, techno/elettronica,
i loro festival e le tribute/cover band (decisione di Luca, 28/12/2026).
Escono: musical e teatro, classica e colonne sonore, comicita, bambini, sport,
pop puro, e i doppioni che sono solo un tipo di biglietto (Premium Suite, Fast Track...).

  python filtro_tema.py            # anteprima: scrive l'elenco, non tocca nulla
  python filtro_tema.py --apply    # applica a events.json
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EVENTI = ROOT / "assets" / "data" / "events.json"

# Generi che da soli bastano a tenere un evento, qualunque sia il titolo.
FORTI = re.compile(r"metal|punk|hardcore|hard rock|goth|industrial|ska\b|emo\b|grunge|shoegaze|new wave|"
                   r"techno|house|drum and bass|jungle|trance|garage|rave|hardstyle|hard dance|dubstep|"
                   r"hip.?hop|\brap\b|trap|grime|tribute", re.I)
# "Electro Pop", "K-Pop", "Pop Vocal"... contengono parole ammesse ma sono pop.
POP = re.compile(r"^(pop|electro pop|international pop|pop vocal|french pop|k-?pop|teen pop|dance pop|"
                 r"a cappella|other|undefined|miscellaneous|theatre|spectacular|family|community/civic|themed|"
                 r"acoustic|chanson francaise|schlager|r&b|soul|disco|1980s|1990s|2000s|comedy|cheesy dance)$", re.I)
TEATRO = re.compile(r"\bmusicals?\b(?! (destruction|distruction))|\bthe musical\b|\bballet\b|\bopera gala\b", re.I)
CLASSICA = re.compile(r"hans zimmer|star wars.*(live in concert|in concert)|in concert.*(film|live to picture)|"
                      r"live to (film|picture)|candlelight|lords of the sound|john williams|ennio morricone|"
                      r"world hits symphony|orchestra concert$|\bphilharmoni[ac]\b(?!.*(rock|metal|queen|floyd))|"
                      r"\bgregorian\b|dark tenor|lord of the rings|harry potter", re.I)
ALTRO = re.compile(r"\bcomedy (club|shutdown|night|show)\b|stand.?up comedy|bingo|\bquiz\b|sing-?along|"
                   r"national circus|cirque du soleil|\bdisney\b|\bbluey\b|peppa pig|\bpodcast\b|linedance|ricky gervais", re.I)
SPORT = re.compile(r"\b(giants|stars|lions|sharks|panthers|steelers|devils|flyers|blaze|storm|tigers|bears|eagles)"
                   r"\b.* vs?\.? .*\b(giants|stars|lions|sharks|panthers|steelers|devils|flyers|blaze|storm|tigers|bears|eagles)\b|"
                   r"\bUFC\b|\bWWE\b|\bNBA\b|\bbasketball\b|\bice hockey\b", re.I)
# Etichettati "pop" dalle biglietterie ma in tema: restano sempre. Aggiungere qui i prossimi.
SEMPRE = re.compile(r"fontaines d\.?c|happy mondays|\bmeute\b|trentem.ller|charlotte wessels|hayley williams|"
                    r"giant rooks|indie fridays|daft funk|^the academic|slow pulp|^meltt|^quivers|^ren$|^r.ry$|"
                    r"charlotte sands|thom rylance|willie j healey|tubular bells|brakence|pop rock night|"
                    r"^the kairos|^sofy$|^daine$|jadu heart|almost monday|nieve ella|bess atwell|"
                    r"queen relived|pink floyd|floyds", re.I)
# Pop da classifica che Ticketmaster mette sotto "Rock": fuori anche con quell'etichetta.
POP_NOTI = re.compile(r"^(venue premium - )?(gracie abrams|olivia rodrigo|teddy swims|backstreet boys|bruno mars|xavier naidoo|"
                      r"xavier.s vip|take that|hilary duff|harry styles|donny osmond|big time rush|jennifer lopez|"
                      r"westlife|john legend|tom jones|mariah carey|robbie williams|eros ramazzotti|nek\b|mod[aà]\b|"
                      r"elisa$|ronan keating|delta goodrem|guus meeuwis|b-brave|andreas gabalier|abbamania|"
                      r"bj.rn again|simply red|james blunt|lukas graham|mika$|charli xcx|sienna spiro|ang.le\b|"
                      r"alex warren|diodato|david garrett|boyzlife|loreen\b|sombr\b|pop divas)|"
                      r"\bk-?pop\b|stray kids|\baespa\b|enhypen|\bateez\b|babymonster", re.I)
# Non sono eventi: sono tipi di biglietto dello stesso concerto.
BIGLIETTO = re.compile(r"\s*(?:\||-|–|:|\()\s*(?=[^|]*\b(premium|vip|fast track|box.?seat|suite|upgrade|package|"
                       r"hospitality|platinum|vinyl room|lounge|extra begeleider|parking|group ticket|early entry|"
                       r"meet (?:&|and) greet)\b)[^|]*$", re.I)


def generi(evento):
    valore = evento.get("genere") or []
    return [valore] if isinstance(valore, str) else [str(g) for g in valore]


def _chiave(evento, nome):
    return (re.sub(r"\W+", " ", nome.lower()).strip(), evento.get("data"), str(evento.get("citta") or "").lower())


def motivo(evento, nomi):
    """Restituisce perche togliere l'evento, oppure None se resta."""
    if str(evento.get("fonte") or "").split(":")[0] in ("community", "demo", "europa", "ra"):
        return None  # community moderata a mano, fonti gia scelte per genere
    nome = str(evento.get("nome") or "")
    if SPORT.search(nome):
        return "sport"
    if re.search(r"tribute", nome, re.I) and not SPORT.search(nome):
        return None  # le tribute band restano
    base = BIGLIETTO.sub("", re.sub(r"^(venue premium|share a suite) - ", "", nome, flags=re.I))
    if base != nome and _chiave(evento, base) in nomi:
        return "doppione biglietto"
    elenco = generi(evento)
    if SEMPRE.search(nome):
        return None
    if POP_NOTI.search(nome) and not re.search("tribute", nome, re.I):
        return "solo pop"
    if any(FORTI.search(g) for g in elenco):
        return "comicita, giochi, bambini" if ALTRO.search(nome) and not re.search("tribute", " ".join(elenco), re.I) else None
    if TEATRO.search(nome):
        return "musical e teatro"
    if CLASSICA.search(nome):
        return "classica e colonne sonore"
    if ALTRO.search(nome):
        return "comicita, giochi, bambini"
    if elenco and all(POP.match(g.strip()) for g in elenco) and str(evento.get("tipo")) != "festival" \
            and not re.search(r"tribute|cover band", nome, re.I):
        return "solo pop"
    return None


def filtra(eventi):
    nomi = {_chiave(e, str(e.get("nome") or "")) for e in eventi}
    tieni, tolti = [], []
    for evento in eventi:
        perche = motivo(evento, nomi)
        if perche:
            tolti.append((perche, evento))
        else:
            tieni.append(evento)
    return tieni, tolti


def main():
    eventi = json.loads(EVENTI.read_text(encoding="utf-8"))
    tieni, tolti = filtra(eventi)
    print(f"Eventi: {len(eventi)}, restano {len(tieni)}, fuori tema {len(tolti)}")
    for perche, quanti in Counter(p for p, _ in tolti).most_common():
        print(f"  {perche}: {quanti}")
    if "--apply" in sys.argv:
        EVENTI.write_text(json.dumps(tieni, ensure_ascii=False, indent=2), encoding="utf-8")
    return tolti


if __name__ == "__main__":
    main()
