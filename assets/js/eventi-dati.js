/* Eventi per mappa, elenco e festival. Legge il file compatto assets/data/events-web.json
   (generato da scripts/genera_seo.py) e lo riporta al formato di events.json. */
(function () {
    "use strict";
    function espandi(d) {
        var ripetuti = {};
        d.ripetuti.forEach(function (c) { ripetuti[c] = true; });
        return d.righe.map(function (riga) {
            var ev = {};
            d.campi.forEach(function (campo, i) {
                var v = riga[i];
                if (v === undefined || v === null) v = null;
                else if (ripetuti[campo]) v = d.valori[v];
                ev[campo] = Array.isArray(v) ? v.slice() : v;
            });
            ev.artisti = ev.artisti || [];
            ev.genere = ev.genere || [];
            ["nome", "descrizione", "data", "paese", "regione", "citta", "indirizzo", "locale"].forEach(function (c) { if (ev[c] === null) ev[c] = ""; });
            ev.gratuito = !!ev.gratuito;
            ev.sponsorizzato = !!ev.sponsorizzato;
            ev.approvazione = "approvato";
            return ev;
        });
    }
    function leggi(url) {
        return fetch(url).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
    }
    // Se il file compatto manca, si usa quello completo.
    window.DPA_caricaEventi = function () {
        return leggi("assets/data/events-web.json").then(espandi).catch(function () { return leggi("assets/data/events.json"); });
    };
}());
