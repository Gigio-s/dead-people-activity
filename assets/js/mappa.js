/* ==========================================================================
   Dead People Activity - Mappa Eventi (navigazione drill-down)
   Livello EUROPA : solo confini nazionali (no marker). Hover -> rosso.
                    Click su un paese -> zoom dentro il paese.
   Livello PAESE  : mostra gli eventi del paese (eventi principali) +
                    scelta di citta' con raggio di ricerca (km).
   Livello ZONA   : eventi entro N km dalla citta' scelta.
   Confini: GeoJSON caricato da CDN pubblico. Se fallisce -> fallback marker.
   Dati DIMOSTRATIVI, schema pronto per backend/scraper (assets/data/events.json).
   ========================================================================== */
(function () {
    "use strict";

    var ALL = [];
    var map, cluster, countriesLayer = null, bordersOk = false;
    var TELEFONO = window.matchMedia && window.matchMedia("(max-width: 620px)").matches;
    var LIST_PAGE = TELEFONO ? 15 : 40;
    var level = "europa";              // europa | paese | dettaglio | zona
    var country = "", city = "";
    var cityCenters = {};              // "Paese|Citta" -> {lat,lng}
    var countryBounds = {};            // "PaeseIT" -> L.LatLngBounds
    var searchCircle = null;
    var focusedEvent = false;          // true quando si è aperto un evento (mappa zoomata sulla scheda)
    var fallbackPins = null;           // pin per-nazione mostrati se i confini non caricano
    var userPos = null;                // posizione utente (geolocalizzazione), se concessa

    var EUROPE_BOUNDS = [[35, -11], [70, 56]];
    // Confini paesi: piu' fonti in cascata (se una CDN è giù, prova la successiva)
    var BORDERS_URLS = [
        "assets/data/europe.geojson",   // LOCALE (crealo con scripts/scarica_confini.py): niente dipendenza da CDN
        "https://cdn.jsdelivr.net/gh/leakyMirror/map-of-europe@master/GeoJSON/europe.geojson",
        "https://raw.githubusercontent.com/leakyMirror/map-of-europe/master/GeoJSON/europe.geojson"
    ];
    var searchResults = [];  // risultati della barra di ricerca (livello "search")
    // Ricerca arrivata dall'indirizzo (es. link da ramacciatovintage.it):
    // mappa.html?q=Queen  -> eventi con quell'artista (parola intera)
    // mappa.html?q=Queen&tribute=1 -> solo tribute / cover band di quell'artista
    var urlArtist = null, urlTribute = false;
    var soloLocali = false, LOCALI = null, localiCluster = null; // vista "Locali" (assets/data/locali.json)
    var quickFilter = "all"; // tutti | rock | rap | electronic | festival

    function tr(key, fallback, variables) {
        if (window.DPA_I18N) {
            var translated = window.DPA_I18N.t(key, variables);
            if (translated && translated !== key) return translated;
        }
        var value = fallback;
        Object.keys(variables || {}).forEach(function (name) {
            value = value.replace(new RegExp("\\{" + name + "\\}", "g"), String(variables[name]));
        });
        return value;
    }
    function displayCountry(name) {
        var code = Object.keys(CODE2IT).find(function (key) { return CODE2IT[key] === name; });
        var language = window.DPA_I18N ? window.DPA_I18N.getLanguage() : "it";
        if (!code || typeof Intl.DisplayNames !== "function") return name;
        try { return new Intl.DisplayNames([language], { type: "region" }).of(code) || name; }
        catch (e) { return name; }
    }

    // Nomi paese GeoJSON (inglese) -> nostri nomi (italiano)
    var EN2IT = {
        "Italy": "Italia", "Spain": "Spagna", "United Kingdom": "Regno Unito",
        "France": "Francia", "Germany": "Germania", "Russia": "Russia",
        "Portugal": "Portogallo", "Netherlands": "Paesi Bassi", "Belgium": "Belgio",
        "Switzerland": "Svizzera", "Austria": "Austria", "Poland": "Polonia",
        "Czech Republic": "Rep. Ceca", "Czechia": "Rep. Ceca", "Greece": "Grecia",
        "Ireland": "Irlanda", "Denmark": "Danimarca", "Sweden": "Svezia",
        "Norway": "Norvegia", "Finland": "Finlandia", "Hungary": "Ungheria",
        "Romania": "Romania", "Croatia": "Croazia", "Serbia": "Serbia",
        "Ukraine": "Ucraina", "Slovakia": "Slovacchia", "Slovenia": "Slovenia"
    };
    function toIT(name) { return EN2IT[name] || name; }

    // Codice paese ISO -> nome italiano (deve combaciare con i valori di EN2IT).
    // Serve a uniformare gli eventi che arrivano col paese in inglese (es. Ticketmaster).
    var CODE2IT = {
        "IT": "Italia", "ES": "Spagna", "FR": "Francia", "DE": "Germania",
        "GB": "Regno Unito", "IE": "Irlanda", "NL": "Paesi Bassi", "BE": "Belgio",
        "PT": "Portogallo", "AT": "Austria", "CH": "Svizzera", "SE": "Svezia",
        "NO": "Norvegia", "DK": "Danimarca", "FI": "Finlandia", "PL": "Polonia",
        "CZ": "Rep. Ceca", "GR": "Grecia", "RU": "Russia", "HU": "Ungheria",
        "RO": "Romania", "HR": "Croazia", "RS": "Serbia", "UA": "Ucraina",
        "SK": "Slovacchia", "SI": "Slovenia"
    };
    // Uniforma il nome del paese di un evento all'italiano (per codice, poi per nome EN).
    function normalizzaPaese(e) {
        if (e.paese_code && CODE2IT[e.paese_code]) e.paese = CODE2IT[e.paese_code];
        else if (EN2IT[e.paese]) e.paese = EN2IT[e.paese];
        return e;
    }
    function hasCoords(e) {
        return e && Number.isFinite(e.lat) && Number.isFinite(e.lng) &&
            e.lat >= -90 && e.lat <= 90 && e.lng >= -180 && e.lng <= 180 &&
            !(e.lat === 0 && e.lng === 0);
    }

    function genreFamily(genres) {
        var list = Array.isArray(genres) ? genres : [];
        for (var i = 0; i < list.length; i++) {
            var text = String(list[i] || "").toLowerCase();
            if (/hip.?hop|rap|trap|drill|grime/.test(text)) return "rap";
            if (/techno|electro|house|dance|club|trance|ambient|dubstep|drum|dj|rave/.test(text)) return "electronic";
            if (/rock|alternative|noise|shoegaze|grunge|psych|garage|punk|hardcore|crust|d-beat|emo|screamo|metal|grind|doom|deathcore|blackgaze|pop|indie/.test(text)) return "rock";
        }
        return "rock";
    }
    function genreFamilyLabel(group) {
        if (group === "rap") return "Rap / Hip-Hop";
        if (group === "electronic") return tr("map.electronic", "Techno / Elettronica");
        return "Rock / Punk / Metal / Indie";
    }
    function isFestival(ev) {
        if (String(ev && ev.tipo || "").toLowerCase() === "festival") return true;
        return /(^|\W)(festival|fest|openair|open air)(\W|$)/i.test(String(ev && ev.nome || ""));
    }

    document.addEventListener("DOMContentLoaded", init);
    document.addEventListener("dpa:languagechange", function () {
        if (!map) return;
        document.querySelectorAll("#f-paese option").forEach(function (option) {
            if (option.value) option.textContent = displayCountry(option.value);
        });
        var nearButton = document.getElementById("btnNearMe");
        if (nearButton) {
            nearButton.textContent = tr("map.near_me", "📍 Vicino a me");
            nearButton.title = tr("map.near_me_title", "Mostra gli eventi vicino a te");
        }
        refreshCountryLabels();
        updateZonaControls();
        updateBreadcrumb();
        renderList();
        buildChatbot();
        refreshCurrent();
    });

    // Su telefono la spiegazione va sotto l'elenco, cosi la mappa si vede subito.
    function spostaIntro() {
        var intro = document.querySelector(".map-page .map-intro"), layout = document.querySelector(".map-layout");
        if (!TELEFONO || !intro || !layout) return;
        var info = document.createElement("div");
        info.className = "map-info";
        intro.querySelectorAll("p").forEach(function (testo) { info.appendChild(testo); });
        layout.parentNode.insertBefore(info, layout.nextSibling);
    }

    function init() {
        if (!document.getElementById("map")) return;
        spostaIntro();
        loadEvents().then(function (events) {
            ALL = Array.isArray(events) ? events : [];
            ALL.forEach(normalizzaPaese);   // uniforma i nomi paese (inglese -> italiano)
            buildCityCenters();
            buildMap();
            populateFilters();
            wireUI();
            buildChatbot();
            loadBorders().then(function () {
                goEurope();
                if (!openEventFromQuery() && !openSearchFromQuery() && !openChatFiltersFromQuery()) maybeGeolocate();
            });
        });
    }

    function openEventFromQuery() {
        var id = new URLSearchParams(window.location.search).get("evento");
        if (!id) return false;
        var ev = byId(id);
        if (!ev) return false;
        focusEvent(ev, true);
        return true;
    }

    function openSearchFromQuery() {
        var params = new URLSearchParams(window.location.search);
        var q = (params.get("q") || params.get("artista") || "").trim();
        if (q.length < 2) return false;
        var low = q.toLowerCase();
        var safe = low.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        var T = "(tribut\\w*|cover|omaggio|homenaje|hommage|revival)", GAP = "[^a-z0-9]+(?:[a-z0-9\u00c0-\u024f'&/.]+[^a-z0-9]+){0,3}";
        urlArtist = {
            q: low,
            re: new RegExp("(^|[^a-z0-9\u00c0-\u024f])" + safe + "($|[^a-z0-9\u00c0-\u024f])"),
            // tribute: la parola tribute/cover deve stare entro 3 parole dal nome dell'artista
            trib: new RegExp(T + GAP + safe + "|" + safe + GAP + T)
        };
        urlTribute = params.get("tribute") === "1";
        setSel("q-search", q);
        doSearch();
        // nessuna tribute band trovata: mostra comunque gli eventi con il nome dell'artista
        if (urlTribute && !searchResults.length) { urlTribute = false; doSearch(); }
        return true;
    }

    function openChatFiltersFromQuery() {
        var params = new URLSearchParams(window.location.search);
        var genre = params.get("genere") || "";
        var wantedCountry = params.get("paese") || "";
        var wantedCity = params.get("citta") || "";
        if (!genre && !wantedCountry && !wantedCity) return false;
        if (["rock", "rap", "electronic"].indexOf(genre) >= 0) setSel("f-genere", genre);
        if (!wantedCountry && wantedCity) {
            var cityEvent = ALL.find(function (event) {
                return String(event.citta || "").trim().toLowerCase() === String(wantedCity).trim().toLowerCase();
            });
            if (cityEvent) wantedCountry = cityEvent.paese || "";
        }
        if (wantedCountry) {
            wantedCountry = toIT(wantedCountry);
            var matched = uniq(ALL.map(function (e) { return e.paese; })).find(function (name) {
                return String(name || "").trim().toLowerCase() === String(wantedCountry || "").trim().toLowerCase();
            });
            if (matched) {
                selectCountry(matched, countryBounds[matched]);
                if (wantedCity) {
                    var cityMatch = uniq(ALL.filter(function (event) { return event.paese === matched; }).map(function (event) { return event.citta; })).find(function (name) {
                        return String(name || "").trim().toLowerCase() === String(wantedCity).trim().toLowerCase();
                    });
                    if (cityMatch) selectCity(cityMatch);
                }
            }
            else refreshCurrent();
        } else refreshCurrent();
        return true;
    }


    function loadEvents() {
        return window.DPA_caricaEventi();
    }

    function buildCityCenters() {
        var acc = {};
        ALL.forEach(function (e) {
            if (!hasCoords(e) || !e.paese || !e.citta) return;
            var k = e.paese + "|" + e.citta;
            var a = acc[k] || (acc[k] = { lat: 0, lng: 0, n: 0 });
            a.lat += e.lat; a.lng += e.lng; a.n++;
        });
        Object.keys(acc).forEach(function (k) {
            cityCenters[k] = { lat: acc[k].lat / acc[k].n, lng: acc[k].lng / acc[k].n };
        });
    }

    /* ---------- MAPPA ---------- */
    function buildMap() {
        map = L.map("map", { zoomControl: true, minZoom: 3, worldCopyJump: true });
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            className: "dpa-dark-map-tiles",
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        }).addTo(map);
        map.fitBounds(EUROPE_BOUNDS);

        cluster = L.markerClusterGroup({
            showCoverageOnHover: false, maxClusterRadius: 45,
            iconCreateFunction: function (c) {
                return L.divIcon({ html: '<div class="dpa-cluster">' + c.getChildCount() + "</div>", className: "dpa-cluster-wrap", iconSize: [40, 40] });
            }
        });
        // Un click su un gruppo di marker porta visivamente dentro una regione/citta'.
        // MarkerCluster esegue lo zoom da solo: qui registriamo il nuovo livello
        // affinche' Indietro torni prima al paese e soltanto dopo all'Europa.
        cluster.on("clusterclick", function (event) {
            var markers = event && event.layer && event.layer.getAllChildMarkers
                ? event.layer.getAllChildMarkers() : [];
            var counts = {};
            markers.forEach(function (marker) {
                var ev = marker._dpaEvent;
                if (ev && ev.paese) counts[ev.paese] = (counts[ev.paese] || 0) + 1;
            });
            var clickedCountry = Object.keys(counts).sort(function (a, b) {
                return counts[b] - counts[a];
            })[0];
            if (!clickedCountry) return;

            // Il gruppo determina sempre la gerarchia geografica, qualunque fosse
            // la vista di partenza (paese, ricerca, vicino a te o filtri globali).
            country = clickedCountry;
            city = "";
            level = "dettaglio";
            focusedEvent = false;
            setSel("f-paese", country);
            updateCittaOptions(country);
            setSel("f-citta", "");
            updateZonaControls();
            updateBreadcrumb();
            renderList();
        });
    }

    function loadBorders() {
        var i = 0;
        function tryNext() {
            if (i >= BORDERS_URLS.length) {
                bordersOk = false;
                var n = document.getElementById("mapNotice");
                if (n) n.style.display = "block";
                return Promise.resolve();
            }
            var url = BORDERS_URLS[i++];
            return fetch(url)
                .then(function (r) { if (!r.ok) throw new Error("http " + r.status); return r.json(); })
                .then(function (geo) {
                    if (!geo || !geo.features || !geo.features.length) throw new Error("empty");
                    countriesLayer = L.geoJSON(geo, { style: countryStyle, onEachFeature: onCountry });
                    bordersOk = true;
                    var n = document.getElementById("mapNotice");
                    if (n) n.style.display = "none";
                })
                .catch(function () { return tryNext(); });
        }
        return tryNext();
    }

    function countryStyle() {
        return { fillColor: "#16161b", fillOpacity: 0.82, color: "#ffffff", weight: 1, opacity: 0.55, dashArray: "3" };
    }
    function countryHoverStyle() {
        return { fillColor: "#ff2a2a", fillOpacity: 0.75, color: "#ffffff", weight: 2, opacity: 1, dashArray: null };
    }

    function onCountry(feature, layer) {
        var enName = feature.properties && (feature.properties.NAME || feature.properties.name || feature.properties.NAME_EN);
        var itName = toIT(enName);
        countryBounds[itName] = layer.getBounds();
        var count = ALL.filter(function (e) { return e.paese === itName; }).length;
        layer.bindTooltip(displayCountry(itName) + (count ? " &middot; " + tr("map.country_events", "{count} eventi", { count: count }) : ""), { className: "dpa-country-tip", sticky: true });
        layer.on("mouseover", function () { layer.setStyle(countryHoverStyle()); layer.bringToFront(); });
        layer.on("mouseout", function () { if (countriesLayer) countriesLayer.resetStyle(layer); });
        layer.on("click", function () { selectCountry(itName, layer.getBounds()); });
    }

    function refreshCountryLabels() {
        if (!countriesLayer) return;
        countriesLayer.eachLayer(function (layer) {
            var feature = layer.feature || {};
            var properties = feature.properties || {};
            var itName = toIT(properties.NAME || properties.name || properties.NAME_EN);
            var count = ALL.filter(function (event) { return event.paese === itName; }).length;
            var tooltip = layer.getTooltip && layer.getTooltip();
            if (tooltip) tooltip.setContent(displayCountry(itName) + (count ? " &middot; " + tr("map.country_events", "{count} eventi", { count: count }) : ""));
        });
    }

    /* ---------- NAVIGAZIONE A LIVELLI ---------- */
    function goEurope() {
        level = "europa"; country = ""; city = ""; focusedEvent = false;
        setSel("f-paese", ""); setSel("f-citta", "");
        clearCircle();
        if (map.hasLayer(cluster)) map.removeLayer(cluster);
        removeFallbackPins();
        if (bordersOk && countriesLayer && !map.hasLayer(countriesLayer)) map.addLayer(countriesLayer);
        map.flyToBounds(EUROPE_BOUNDS);
        updateZonaControls();
        updateBreadcrumb();
        renderList();
        // Senza confini: pin cliccabili per nazione (drill-down garantito anche se la CDN è giù/bloccata)
        if (!bordersOk) drawCountryPins();
    }

    function selectCountry(itName, bounds) {
        level = "paese"; country = itName; city = ""; focusedEvent = false;
        setSel("f-paese", itName);
        updateCittaOptions(itName); setSel("f-citta", "");
        clearCircle();
        removeFallbackPins();
        if (bordersOk && countriesLayer && map.hasLayer(countriesLayer)) map.removeLayer(countriesLayer);
        if (!map.hasLayer(cluster)) map.addLayer(cluster);

        var evs = countryEvents();
        drawMarkers(evs);
        var b = bounds || countryBounds[itName];
        if (b) map.flyToBounds(b, { maxZoom: 7, padding: [30, 30] });
        else { var vp = ptsOf(evs); if (vp.length) map.flyToBounds(vp, { maxZoom: 8, padding: [40, 40] }); }

        updateZonaControls();
        updateBreadcrumb();
        renderList();
    }

    function selectCity(cityName) {
        if (!cityName) { if (country) selectCountry(country, countryBounds[country]); return; }
        level = "zona"; city = cityName; focusedEvent = false;
        var center = cityCenters[country + "|" + cityName];
        var r = radiusKm();
        clearCircle();
        if (center) {
            if (r > 0) {
                searchCircle = L.circle([center.lat, center.lng], {
                    radius: r * 1000, color: "#ff2a2a", weight: 2, dashArray: "5",
                    fillColor: "#ff2a2a", fillOpacity: 0.08
                }).addTo(map);
                map.flyToBounds(searchCircle.getBounds(), { padding: [40, 40] });
            } else {
                map.flyTo([center.lat, center.lng], 12);
            }
        }
        drawMarkers(zonaEvents());
        updateZonaControls();
        updateBreadcrumb();
        renderList();
    }

    /* ---------- FILTRI / DATASET ---------- */
    function val(id) { var e = document.getElementById(id); return e ? e.value : ""; }
    function checked(id) { var e = document.getElementById(id); return e ? e.checked : false; }
    function radiusKm() { return parseInt(val("f-raggio") || "0", 10) || 0; }

    function baseFilters() {
        return {
            genere: val("f-genere"), tipo: val("f-tipo"),
            data: val("f-data"), dataFine: val("f-data-fine"),
            gratis: checked("f-gratis"),
            q: (val("q-search") || "").trim().toLowerCase()
        };
    }
    function matchesBase(ev, f) {
        if (ev.stato === "BURIED") return false;
        if (quickFilter === "festival" && !isFestival(ev)) return false;
        if (f.genere && genreFamily(ev.genere) !== f.genere) return false;
        if (f.tipo && ev.tipo !== f.tipo) return false;
        if (f.gratis && !ev.gratuito) return false;
        if (f.data && ev.data < f.data) return false;
        if (f.dataFine && ev.data && ev.data > f.dataFine) return false;
        if (f.q) {
            var hay = ((ev.nome || "") + " " + (ev.artisti || []).join(" ") + " " + (ev.genere || []).join(" ")).toLowerCase();
            if (urlArtist && f.q === urlArtist.q) {
                if (!urlArtist.re.test(hay)) return false;
                if (urlTribute && !urlArtist.trib.test(hay)) return false;
            } else if (hay.indexOf(f.q) === -1) return false;
        }
        return true;
    }
    function applyBaseFilters(list) { var f = baseFilters(); return list.filter(function (e) { return matchesBase(e, f); }); }

    function countryEvents() {
        return applyBaseFilters(ALL.filter(function (e) { return e.paese === country; }));
    }
    function zonaEvents() {
        var center = cityCenters[country + "|" + city];
        var r = radiusKm();
        var list = countryEvents();
        if (!center) return list.filter(function (e) { return e.citta === city; });
        if (r <= 0) return list.filter(function (e) { return e.citta === city; });
        return list.filter(function (e) { return haversine(center.lat, center.lng, e.lat, e.lng) <= r; })
            .sort(function (a, b) { return haversine(center.lat, center.lng, a.lat, a.lng) - haversine(center.lat, center.lng, b.lat, b.lng); });
    }

    // Ordinamento "eventi principali": sponsorizzati, poi festival, poi data piu' vicina
    function importanceSort(list) {
        var rank = { festival: 3, showcase: 2, djset: 1 };
        return list.slice().sort(function (a, b) {
            if (!!b.sponsorizzato - !!a.sponsorizzato) return (!!b.sponsorizzato) - (!!a.sponsorizzato);
            var ra = rank[a.tipo] || 0, rb = rank[b.tipo] || 0;
            if (rb - ra) return rb - ra;
            return (a.data + a.ora).localeCompare(b.data + b.ora);
        });
    }

    function currentDataset() {
        if (level === "search") return searchResults;
        if (level === "vicino") return nearEvents();
        if (level === "zona") return zonaEvents();
        if (level === "dettaglio") return importanceSort(countryEvents());
        if (level === "paese") return importanceSort(countryEvents());
        // europa: eventi in evidenza (sponsorizzati / prossimi) tra i filtri base
        return importanceSort(applyBaseFilters(ALL)).slice(0, 12);
    }

    /* ---------- LOCALI ---------- */
    function toggleLocali(on) {
        soloLocali = on;
        var b = document.getElementById("venuesToggle");
        if (b) { b.classList.toggle("active", on); b.setAttribute("aria-pressed", on ? "true" : "false"); }
        if (on && quickFilter === "festival") { quickFilter = "all"; syncQuickFilters(); }
        if (!on) { if (localiCluster) localiCluster.clearLayers(); refreshCurrent(); return; }
        if (LOCALI) { refreshCurrent(); return; }
        fetch("assets/data/locali.json").then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }).then(function (lista) {
            var indice = {};
            lista.forEach(function (l, i) {
                l._i = i; l.paese = CODE2IT[l.paese_code] || l.paese_code; l.prossimi = [];
                l.nomi.forEach(function (n) { var k = l.paese + "|" + n; (indice[k] || (indice[k] = [])).push(l); });
            });
            ALL.forEach(function (e) {
                if (e.stato === "BURIED") return;
                (indice[e.paese + "|" + String(e.locale || "").trim().toLowerCase()] || []).forEach(function (l) {
                    // stesso nome in citta' diverse: conta solo il locale vicino
                    if (hasCoords(e) ? haversine(l.lat, l.lng, e.lat, e.lng) < 1 : e.citta === l.citta) l.prossimi.push(e);
                });
            });
            lista.forEach(function (l) { l.prossimi.sort(function (a, b) { return a.data < b.data ? -1 : 1; }); });
            LOCALI = lista;
            if (soloLocali) refreshCurrent();
        }).catch(function () { toggleLocali(false); });
    }
    function localiVisibili() {
        var q = (val("q-search") || "").trim().toLowerCase(), g = val("f-genere"), centro = cityCenters[country + "|" + city];
        return (LOCALI || []).filter(function (l) {
            if (g && l.generi.indexOf(g) === -1) return false;
            if (level === "search") return (l.nome + " " + l.citta).toLowerCase().indexOf(q) !== -1;
            if (level === "vicino") return userPos && haversine(userPos.lat, userPos.lng, l.lat, l.lng) <= 150;
            if (level === "zona" && centro) return haversine(centro.lat, centro.lng, l.lat, l.lng) <= Math.max(radiusKm(), 15);
            return !country || l.paese === country;
        }).sort(function (a, b) { return b.prossimi.length - a.prossimi.length || b.serate - a.serate; });
    }
    function drawLocali() {
        if (!localiCluster) localiCluster = L.markerClusterGroup({
            showCoverageOnHover: false, maxClusterRadius: 45,
            iconCreateFunction: function (c) { return L.divIcon({ html: '<div class="dpa-cluster venue">' + c.getChildCount() + "</div>", className: "dpa-cluster-wrap", iconSize: [40, 40] }); }
        });
        localiCluster.clearLayers();
        localiVisibili().forEach(function (l) {
            var m = L.marker([l.lat, l.lng], { icon: L.divIcon({ className: "dpa-pin-wrap", html: '<span class="dpa-pin venue genre-' + l.generi[0] + '"></span>', iconSize: [22, 22], iconAnchor: [11, 11] }) });
            m.bindPopup(function () { return popupLocale(l); }, { className: "dpa-popup", minWidth: 220, maxWidth: 270, autoPanPaddingTopLeft: [12, 62], autoPanPaddingBottomRight: [12, 12] });
            l._m = m;
            localiCluster.addLayer(m);
        });
        if (!map.hasLayer(localiCluster)) map.addLayer(localiCluster);
    }
    function popupLocale(l) {
        var box = document.createElement("div");
        box.className = "popup-card";
        box.innerHTML = "<h4>" + esc(l.nome) + "</h4><p>" + esc(l.indirizzo || l.citta) + "</p>" +
            "<p>" + l.generi.map(function (g) { return esc(genreFamilyLabel(g)); }).join(" &middot; ") + "</p>" +
            (l.prossimi.length ? '<p class="popup-provider">' + tr("map.venue_next", "Prossime serate") + ":</p>" + l.prossimi.slice(0, 2).map(function (e, i) {
                return '<button type="button" class="popup-night" data-n="' + i + '">' + fmtDate(e.data) + " &middot; " + esc(e.nome) + "</button>";
            }).join("") : "<p>" + tr("map.venue_none", "Nessuna serata in elenco per ora.") + "</p>") +
            '<a class="popup-detail" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(l.lat + "," + l.lng) + '">' + tr("map.venue_go", "Portami lì ↗") + "</a>";
        box.querySelectorAll(".popup-night").forEach(function (b) {
            b.addEventListener("click", function () { openDetail(l.prossimi[+b.getAttribute("data-n")].id); });
        });
        return box;
    }
    function cardLocale(l) {
        return '<article class="ev-card genre-' + l.generi[0] + '" data-locale="' + l._i + '">' +
            '<h3 class="ev-name">' + esc(l.nome) + '</h3><p class="ev-place">' + esc(l.citta) + (l.citta ? ", " : "") + esc(displayCountry(l.paese)) + "</p>" +
            '<div class="ev-tags genre-color-tags">' + l.generi.map(function (g) { return '<span class="tag">' + esc(genreFamilyLabel(g)) + "</span>"; }).join("") + "</div>" +
            '<div class="ev-foot">' + (l.prossimi.length ? tr("map.venue_next", "Prossime serate") + ": " + l.prossimi.length : tr("map.venue_none", "Nessuna serata in elenco per ora.")) + "</div>" +
            (l.serate ? '<div class="ev-provider">' + tr("map.venue_nights", "{count} serate censite", { count: l.serate }) + "</div>" : "") + "</article>";
    }
    function renderLocali() {
        var list = localiVisibili(), title = document.getElementById("listTitle"), hint = document.getElementById("listHint");
        var count = document.getElementById("listCount"), cont = document.getElementById("eventsList"), mostrati = LIST_PAGE;
        if (title) title.textContent = tr("map.venue_title", "Dove si suona");
        if (hint) hint.textContent = level === "vicino" ? tr("map.near_you", "Vicino a te") : (city || (country ? displayCountry(country) : tr("map.europe", "Europa")));
        if (count) count.textContent = tr(list.length === 1 ? "map.venue_one" : "map.venue_many", list.length === 1 ? "{count} locale" : "{count} locali", { count: list.length });
        if (!cont) return;
        if (!list.length) { cont.innerHTML = '<p class="empty">' + tr("map.venue_empty", "Nessun locale con questi filtri.") + "</p>"; return; }
        (function disegna() {
            cont.innerHTML = list.slice(0, mostrati).map(cardLocale).join("") + (mostrati < list.length ? '<button type="button" class="btn btn-block list-more">' + esc(tr("map.venue_more", "Mostra altri locali ({shown} di {total})", { shown: mostrati, total: list.length })) + "</button>" : "");
            var altri = cont.querySelector(".list-more");
            if (altri) altri.addEventListener("click", function () { var y = cont.scrollTop; mostrati += LIST_PAGE; disegna(); cont.scrollTop = y; });
            cont.querySelectorAll("[data-locale]").forEach(function (el) {
                el.addEventListener("click", function () {
                    var l = LOCALI[+el.getAttribute("data-locale")];
                    map.setView([l.lat, l.lng], 16);
                    document.getElementById("map").scrollIntoView({ behavior: "smooth", block: "center" });
                    localiCluster.zoomToShowLayer(l._m, function () { l._m.openPopup(); });
                });
            });
        }());
    }

    /* ---------- MARKER ---------- */
    function drawMarkers(evs) {
        cluster.clearLayers();
        if (soloLocali) return; // nella vista Locali i pin degli eventi restano spenti
        evs.forEach(function (ev) {
            // Salta eventi senza coordinate valide: L.marker([null,null]) lancerebbe
            // un errore e bloccherebbe lo zoom del paese.
            if (!hasCoords(ev)) return;
            cluster.addLayer(markerFor(ev));
        });
    }
    function markerFor(ev) {
        var cls = ev.stato === "BURIED" ? "dpa-pin buried" : "dpa-pin live genre-" + genreFamily(ev.genere);
        if (ev.sponsorizzato) cls += " spon";
        var icon = L.divIcon({ className: "dpa-pin-wrap", html: '<span class="' + cls + '"></span>', iconSize: [22, 22], iconAnchor: [11, 11] });
        var m = L.marker([ev.lat, ev.lng], { icon: icon });
        // Conserva il riferimento geografico sul marker: serve a capire il
        // paese di un cluster quando l'utente entra in una zona della mappa.
        m._dpaEvent = ev;
        m.bindPopup(popupHtml(ev), { className: "dpa-popup", minWidth: 210 });
        m.on("popupopen", function (e) {
            // Aggancia il click SOLO al bottone del popup appena aperto (non al primo del DOM)
            var el = (e.popup && e.popup.getElement) ? e.popup.getElement() : null;
            var b = el ? el.querySelector(".popup-detail") : null;
            if (b && !b._dpaBound) { b._dpaBound = true; b.addEventListener("click", function () { focusEvent(ev, false); }); }
        });
        return m;
    }
    function pt(e) { return [e.lat, e.lng]; }
    // Solo eventi con coordinate valide (per fitBounds senza errori)
    function ptsOf(evs) {
        return evs.filter(hasCoords).map(pt);
    }

    /* ---------- FALLBACK SENZA CONFINI: un pin cliccabile per nazione ----------
       Se i confini GeoJSON non caricano (CDN giù o bloccata dalla rete/adblocker),
       mostriamo comunque un pin per ogni nazione (calcolato dai dati eventi):
       cliccandolo si entra nella nazione, esattamente come cliccare il paese. */
    function removeFallbackPins() {
        if (fallbackPins && map.hasLayer(fallbackPins)) map.removeLayer(fallbackPins);
        fallbackPins = null;
    }
    function drawCountryPins() {
        removeFallbackPins();
        var acc = {};
        applyBaseFilters(ALL).forEach(function (e) {
            if (!hasCoords(e) || !e.paese) return;
            var a = acc[e.paese] || (acc[e.paese] = { lat: 0, lng: 0, n: 0 });
            a.lat += e.lat; a.lng += e.lng; a.n++;
        });
        fallbackPins = L.layerGroup();
        Object.keys(acc).forEach(function (p) {
            var a = acc[p];
            var icon = L.divIcon({ className: "dpa-cluster-wrap", html: '<div class="dpa-cluster">' + a.n + "</div>", iconSize: [40, 40] });
            var m = L.marker([a.lat / a.n, a.lng / a.n], { icon: icon });
            m.bindTooltip(esc(displayCountry(p)) + " &middot; " + tr("map.country_events", "{count} eventi", { count: a.n }), { className: "dpa-country-tip", direction: "top" });
            m.on("click", function () { selectCountry(p, countryBounds[p]); });
            fallbackPins.addLayer(m);
        });
        fallbackPins.addTo(map);
    }

    /* ---------- VICINO A TE (geolocalizzazione) ---------- */
    function nearEvents() {
        if (!userPos) return [];
        var list = applyBaseFilters(ALL).filter(hasCoords);
        list.forEach(function (e) { e._dist = haversine(userPos.lat, userPos.lng, e.lat, e.lng); });
        list.sort(function (a, b) { return a._dist - b._dist; });
        var near = list.filter(function (e) { return e._dist <= 150; });   // entro 150 km
        return near.length >= 6 ? near : list.slice(0, 20);                // altrimenti i 20 piu' vicini
    }
    function goNearMe() {
        if (!userPos) return;
        level = "vicino"; country = ""; city = ""; focusedEvent = false;
        clearCircle(); removeFallbackPins();
        if (bordersOk && countriesLayer && map.hasLayer(countriesLayer)) map.removeLayer(countriesLayer);
        if (!map.hasLayer(cluster)) map.addLayer(cluster);
        var evs = nearEvents();
        // La modalita' "Vicino a te" deve conservare il livello geografico:
        // ricaviamo il paese dall'evento realmente piu' vicino. In questo modo
        // Indietro segue Vicino a te -> Paese -> Europa.
        if (evs.length && evs[0].paese) {
            country = evs[0].paese;
            setSel("f-paese", country);
            updateCittaOptions(country);
        } else {
            setSel("f-paese", "");
        }
        setSel("f-citta", "");
        drawMarkers(evs);
        var vp = ptsOf(evs);
        if (vp.length) map.flyToBounds(vp, { maxZoom: 11, padding: [40, 40] });
        else map.flyTo([userPos.lat, userPos.lng], 8);
        updateZonaControls(); updateBreadcrumb(); renderList();
    }
    function maybeGeolocate() {
        if (!navigator.geolocation) return;
        var pref = null; try { pref = localStorage.getItem("dpa_geo"); } catch (e) {}
        if (pref === "denied") return;   // ha gia' rifiutato: niente popup automatico (resta il pulsante)
        navigator.geolocation.getCurrentPosition(function (pos) {
            try { localStorage.setItem("dpa_geo", "granted"); } catch (e) {}
            userPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            goNearMe();
        }, function () {
            try { localStorage.setItem("dpa_geo", "denied"); } catch (e) {}
        }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 });
    }
    function requestGeoNow() {
        if (userPos) { goNearMe(); return; }
        if (!navigator.geolocation) { alert(tr("map.geo_unavailable", "Geolocalizzazione non disponibile nel tuo browser.")); return; }
        navigator.geolocation.getCurrentPosition(function (pos) {
            try { localStorage.setItem("dpa_geo", "granted"); } catch (e) {}
            userPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            goNearMe();
        }, function () {
            alert(tr("map.geo_error", "Non riesco a ottenere la posizione. Controlla i permessi di localizzazione del browser."));
        }, { enableHighAccuracy: false, timeout: 8000 });
    }

    /* ---------- LISTA ---------- */
    function renderList() {
        if (soloLocali && LOCALI) { drawLocali(); renderLocali(); return; }
        var list = currentDataset();
        var hint = document.getElementById("listHint");
        var title = document.getElementById("listTitle");
        if (level === "zona") { if (title) title.textContent = tr("map.near_city", "Vicino a {city}", { city: city }); if (hint) hint.textContent = radiusKm() > 0 ? tr("map.within_km", "entro {km} km", { km: radiusKm() }) : tr("map.in_city", "in città"); }
        else if (level === "paese" || level === "dettaglio") { if (title) title.textContent = tr("map.main_events", "Eventi principali"); if (hint) hint.textContent = displayCountry(country); }
        else if (level === "search") { if (title) title.textContent = tr("map.results", "Risultati"); if (hint) hint.textContent = (val("q-search") || ""); }
        else if (level === "vicino") { if (title) title.textContent = tr("map.near_you", "Vicino a te"); if (hint) hint.textContent = tr("map.nearest", "eventi più vicini a te"); }
        else { if (title) title.textContent = tr("map.featured", "In evidenza"); if (hint) hint.textContent = tr("map.choose_country", "scegli un paese sulla mappa"); }

        var countEl = document.getElementById("listCount");
        if (countEl) countEl.textContent = tr(list.length === 1 ? "map.event_one" : "map.event_many", list.length === 1 ? "{count} evento" : "{count} eventi", { count: list.length });

        var cont = document.getElementById("eventsList");
        if (!cont) return;
        if (!list.length) {
            cont.innerHTML = '<p class="empty">' + (level === "europa"
                ? tr("map.click_country", "Clicca un paese sulla mappa per esplorare i suoi eventi.")
                : tr("map.no_events", "Nessun evento con questi filtri.")) + "</p>";
            return;
        }
        // Le schede si aggiungono a blocchi: disegnarne migliaia insieme blocca i telefoni.
        var mostrati = LIST_PAGE;
        function disegna() {
        cont.innerHTML = list.slice(0, mostrati).map(cardHtml).join("") + (mostrati < list.length
            ? '<button type="button" class="btn btn-block list-more">' + esc(tr("ev.more_count", "Mostra altri eventi ({shown} di {total})", { shown: mostrati, total: list.length })) + "</button>" : "");
        var altri = cont.querySelector(".list-more");
        if (altri) altri.addEventListener("click", function () { var y = cont.scrollTop; mostrati += LIST_PAGE; disegna(); cont.scrollTop = y; });
        cont.querySelectorAll("[data-id]").forEach(function (el) {
            el.addEventListener("click", function () {
                var ev = byId(el.getAttribute("data-id"));
                if (!ev) return;
                focusEvent(ev, true);
            });
        });
        }
        disegna();
    }

    /* ---------- CONTROLLI ZONA (citta' + raggio) ---------- */
    function updateZonaControls() {
        var zc = document.getElementById("zonaControls");
        if (zc) zc.style.display = (level === "europa" || level === "vicino") ? "none" : "flex";
        var rl = document.getElementById("raggioVal");
        if (rl) rl.textContent = radiusKm() > 0 ? radiusKm() + " km" : tr("map.unlimited", "illimitato");
    }

    function updateCittaOptions(paese) {
        var src = paese ? ALL.filter(function (e) { return e.paese === paese; }) : ALL;
        var vals = uniq(src.map(function (e) { return e.citta; })).sort(function (a, b) { return a.localeCompare(b); });
        var sel = document.getElementById("f-citta");
        if (!sel) return;
        sel.innerHTML = '<option value="">' + tr("map.all_f", "Tutte") + '</option>' + vals.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + "</option>"; }).join("");
    }

    /* ---------- BREADCRUMB ---------- */
    function updateBreadcrumb() {
        var bc = document.getElementById("breadcrumb");
        if (!bc) return;
        var html = '<button class="crumb crumb-root" data-level="europa">' + tr("map.europe", "Europa") + '</button>';
        if (country) html += '<span class="crumb-sep">/</span><button class="crumb" data-level="paese">' + esc(displayCountry(country)) + "</button>";
        if (level === "vicino") html += '<span class="crumb-sep">/</span><button class="crumb" data-level="vicino">' + tr("map.near_you", "Vicino a te") + '</button>';
        if (city) html += '<span class="crumb-sep">/</span><button class="crumb" data-level="zona">' + esc(city) + "</button>";
        bc.innerHTML = html;
        bc.classList.toggle("is-root", !country && !city && level !== "vicino");
        bc.querySelectorAll(".crumb").forEach(function (c) {
            c.addEventListener("click", function () {
                var lvl = c.getAttribute("data-level");
                if (lvl === "europa") goEurope();
                else if (lvl === "vicino") goNearMe();
                else if (lvl === "paese") selectCountry(country, countryBounds[country]);
            });
        });
        updateBackButton();
    }

    // Tasto "Indietro" sovrapposto alla mappa: sale di un livello
    function updateBackButton() {
        var bb = document.getElementById("mapBack");
        if (!bb) return;
        if (level === "europa" && !focusedEvent) { bb.style.display = "none"; return; }
        bb.style.display = "block";
        var label;
        if (focusedEvent) label = (level === "zona" ? city : (country ? displayCountry(country) : tr("map.europe", "Europa")));
        else label = ((level === "zona" || level === "dettaglio" || level === "vicino") && country ? displayCountry(country) : tr("map.europe", "Europa"));
        bb.innerHTML = "&larr; " + esc(label);
    }
    // Sale di un livello: evento -> dettaglio/citta' -> paese -> Europa
    function goBack() {
        if (focusedEvent) {
            focusedEvent = false;
            toggleDetail(false);
            if (level === "zona") {
                if (searchCircle) { try { map.flyToBounds(searchCircle.getBounds(), { padding: [40, 40] }); } catch (e) {} }
                else selectCity(city);
            } else if (level === "dettaglio" || level === "vicino") {
                // La scheda si chiude mantenendo lo zoom corrente. Un secondo
                // click su Indietro riportera' alla vista completa del paese.
            } else if (level === "paese") {
                if (countryBounds[country]) map.flyToBounds(countryBounds[country], { maxZoom: 7, padding: [30, 30] });
            } else {
                map.flyToBounds(EUROPE_BOUNDS);
            }
            updateBackButton();
            return;
        }
        if ((level === "zona" || level === "dettaglio" || level === "vicino") && country) selectCountry(country, countryBounds[country]);
        else goEurope();
    }

    /* ---------- CARD / POPUP / SCHEDA ---------- */
    function cardHtml(ev) {
        var badge = ev.stato === "BURIED" ? "status-buried" : "status-live";
        var price = ev.gratuito ? tr("map.free", "GRATIS") : (ev.prezzo ? tr("map.from_price", "da {price} €", { price: ev.prezzo }) : tr("map.price_original", "Prezzo sulla pagina originale"));
        var tags = '<span class="tag">' + esc(ev.tipo) + "</span>" +
            (ev.genere || []).slice(0, 2).map(function (g) { return '<span class="tag">' + esc(g) + "</span>"; }).join("") +
            (ev.sponsorizzato ? '<span class="tag tag-spon">' + tr("map.sponsor", "Sponsor") + '</span>' : "");
        return '<article class="ev-card genre-' + genreFamily(ev.genere) + '" data-id="' + ev.id + '">' +
            '<div class="ev-card-top"><span class="ev-date">' + fmtDate(ev.data) + "</span>" +
            '<span class="status-badge ' + badge + '">' + ev.stato + "</span></div>" +
            '<h3 class="ev-name">' + esc(ev.nome) + "</h3>" +
            '<p class="ev-place">' + esc(ev.locale) + ", " + esc(ev.citta) + ", " + esc(displayCountry(ev.paese)) + "</p>" +
            '<div class="ev-tags genre-color-tags">' + tags + "</div>" +
            (price ? '<div class="ev-foot">' + price + "</div>" : "") +
            '<div class="ev-provider">' + tr("map.via", "via {provider}", { provider: fonteLabel(ev.fonte) }) + "</div></article>";
    }
    function popupHtml(ev) {
        var price = ev.gratuito ? tr("map.free", "GRATIS") : (ev.prezzo ? tr("map.from_price", "da {price} €", { price: ev.prezzo }) : tr("map.price_original", "Prezzo sulla pagina originale"));
        return '<div class="popup-card">' +
            '<span class="status-badge ' + (ev.stato === "BURIED" ? "status-buried" : "status-live") + '">' + ev.stato + "</span>" +
            "<h4>" + esc(ev.nome) + "</h4><p>" + fmtDate(ev.data) + " &middot; " + esc(ev.citta) + "</p>" +
            "<p>" + esc(ev.locale) + (price ? " &middot; " + price : "") + "</p>" +
            '<p class="popup-provider">' + tr("map.via", "via {provider}", { provider: fonteLabel(ev.fonte) }) + "</p>" +
            '<button class="popup-detail">' + tr("map.details", "Dettagli →") + '</button></div>';
    }
    // Apre un evento: se si è a livello Europa entra prima nel paese, poi
    // (opzionale) zooma sul punto e mostra la scheda. Così il tasto Indietro
    // riporta: evento -> nazione -> Europa.
    function focusEvent(ev, doZoom) {
        if (!ev) return;
        if ((level === "europa" || level === "search") && ev.paese) {
            // entra nella nazione (con o senza confini: selectCountry usa i punti evento come fallback)
            selectCountry(ev.paese, countryBounds[ev.paese]);
        } else if (ev.paese && !country) {
            country = ev.paese;
            setSel("f-paese", country);
            updateCittaOptions(country);
        }
        if (doZoom && hasCoords(ev)) {
            map.setView([ev.lat, ev.lng], 13);
        }
        focusedEvent = true;
        openDetail(ev.id);
        updateBackButton();
    }
    function openDetail(id) {
        var ev = byId(id); if (!ev) return;
        var price = ev.gratuito ? tr("map.free_entry", "Ingresso gratuito") : (ev.prezzo ? tr("map.from_price", "da {price} €", { price: ev.prezzo }) : tr("map.price_original", "Prezzo sulla pagina originale"));
        var ticketLinks = ticketOptions(ev);
        var providers = uniq(ticketLinks.map(function (item) { return fonteLabel(item.fonte); }));
        var rows = [
            [tr("map.date", "Data"), fmtDate(ev.data) + (ev.ora ? " &middot; " + ev.ora : "")],
            [tr("map.place", "Luogo"), esc(ev.locale)], [tr("map.address", "Indirizzo"), esc(ev.indirizzo || tr("map.not_available", "n/d"))],
            [tr("map.city", "Città"), esc(ev.citta) + ", " + esc(ev.regione || "") + " (" + esc(displayCountry(ev.paese)) + ")"],
            [tr("map.artists", "Artisti"), (ev.artisti || []).map(esc).join(", ") || tr("map.not_available", "n/d")],
            [tr("map.genre", "Genere"), (ev.genere || []).map(esc).join(", ")], [tr("map.type", "Tipologia"), esc(ev.tipo)],
            [tr("map.price", "Prezzo"), price], [tr("map.source", "Fonte"), providers.length ? providers.join(", ") : fonteLabel(ev.fonte)]
        ];
        var biglietti = ticketLinks.length ? '<div class="detail-ticket-choices"><h3>' + tr("map.buy_where", "Scegli dove acquistare") + '</h3>' +
            ticketLinks.map(function (item) {
                var extra = item.gratuito ? " - " + tr("map.free_label", "Gratis") : (item.prezzo != null ? " - " + tr("map.from_price", "da {price} €", { price: esc(item.prezzo) }) : "");
                return '<a class="btn detail-btn" href="' + esc(item.url) + '" target="_blank" rel="noopener sponsored">' +
                    tr("map.tickets_on", "Biglietti su {provider}{extra}", { provider: fonteLabel(item.fonte), extra: extra }) + "</a>";
            }).join("") + "</div>" : "";
        document.getElementById("detailBody").innerHTML =
            '<div class="detail-head"><span class="status-badge ' + (ev.stato === "BURIED" ? "status-buried" : "status-live") + '">' + ev.stato + "</span>" +
            (ev.sponsorizzato ? '<span class="tag tag-spon">' + tr("map.sponsored", "Contenuto sponsorizzato") + '</span>' : "") + "</div>" +
            '<h2 class="detail-title">' + esc(ev.nome) + "</h2>" +
            '<p class="detail-desc">' + esc(ev.descrizione || "") + "</p>" +
            '<table class="detail-table"><tbody>' + rows.map(function (r) { return "<tr><th>" + r[0] + "</th><td>" + r[1] + "</td></tr>"; }).join("") + "</tbody></table>" + biglietti;
        toggleDetail(true);
    }
    function toggleDetail(show) {
        var d = document.getElementById("eventDetail"), o = document.getElementById("detailOverlay");
        if (!d || !o) return;
        d.classList.toggle("open", show); o.classList.toggle("open", show);
        d.setAttribute("aria-hidden", show ? "false" : "true");
    }

    /* ---------- CHATBOT GUIDATO ---------- */
    var chatState = { genere: "", paese: "" };
    function buildChatbot() { renderChatStep(0); }
    function renderChatStep(step) {
        var body = document.getElementById("chatbotBody"); if (!body) return;
        if (step === 0) {
            var generi = ["rock", "rap", "electronic"];
            body.innerHTML = '<p class="bot-msg">' + tr("map.what_music", "Che musica cerchi?") + '</p><div class="bot-opts">' +
                generi.map(function (g) { return '<button class="bot-opt" data-g="' + esc(g) + '">' + esc(genreFamilyLabel(g)) + "</button>"; }).join("") +
                '<button class="bot-opt" data-g="">' + tr("map.any", "Qualsiasi") + '</button></div>';
            body.querySelectorAll(".bot-opt").forEach(function (b) { b.addEventListener("click", function () { chatState.genere = b.getAttribute("data-g"); renderChatStep(1); }); });
        } else if (step === 1) {
            var paesi = uniq(ALL.map(function (e) { return e.paese; })).sort();
            body.innerHTML = '<p class="bot-msg">' + tr("map.what_country", "In che paese?") + '</p><div class="bot-opts">' +
                paesi.map(function (p) { return '<button class="bot-opt" data-p="' + esc(p) + '">' + esc(displayCountry(p)) + "</button>"; }).join("") +
                '<button class="bot-opt" data-p="">' + tr("map.anywhere", "Ovunque") + '</button></div>';
            body.querySelectorAll(".bot-opt").forEach(function (b) { b.addEventListener("click", function () { chatState.paese = b.getAttribute("data-p"); applyChat(); }); });
        }
    }
    function applyChat() {
        setSel("f-genere", chatState.genere);
        if (chatState.paese) selectCountry(chatState.paese, countryBounds[chatState.paese]);
        else goEurope();
        var n = currentDataset().length;
        var body = document.getElementById("chatbotBody");
        body.innerHTML = '<p class="bot-msg">' + tr("map.found", "Ho trovato {count} eventi", { count: '<strong>' + n + '</strong>' }) +
            (chatState.genere ? tr("map.of_genre", " di {genre}", { genre: esc(chatState.genere) }) : "") + (chatState.paese ? tr("map.in_country", " in {country}", { country: esc(chatState.paese) }) : tr("map.in_europe", " in Europa")) + ".</p>" +
            '<button class="bot-opt" id="botRestart">' + tr("map.restart", "Ricomincia") + '</button>';
        var r = document.getElementById("botRestart");
        if (r) r.addEventListener("click", function () { chatState = { genere: "", paese: "" }; renderChatStep(0); });
    }

    /* ---------- UI WIRING ---------- */
    function wireUI() {
        var filtersToggle = document.getElementById("filtersToggle");
        var filtersForm = document.getElementById("mapFilters");
        if (filtersToggle && filtersForm) {
            filtersToggle.addEventListener("click", function () {
                var open = filtersForm.classList.toggle("open");
                filtersToggle.setAttribute("aria-expanded", open ? "true" : "false");
                filtersToggle.textContent = open ? tr("map.close_filters", "Chiudi filtri ▴") : tr("map.filters", "Filtri ▾");
            });
        }

        // Filtri base -> ridisegna il livello corrente
        ["f-genere", "f-tipo", "f-data", "f-data-fine", "f-gratis"].forEach(function (id) {
            var el = document.getElementById(id);
            if (el) el.addEventListener("change", function () {
                if (id === "f-genere") quickFilter = el.value || "all";
                if (id === "f-tipo" && quickFilter === "festival") quickFilter = "all";
                syncQuickFilters();
                refreshCurrent();
            });
        });
        var vt = document.getElementById("venuesToggle");
        if (vt) vt.addEventListener("click", function () { toggleLocali(!soloLocali); });
        document.querySelectorAll("[data-quick-filter]").forEach(function (button) {
            button.addEventListener("click", function () {
                quickFilter = button.getAttribute("data-quick-filter") || "all";
                if (soloLocali && quickFilter === "festival") toggleLocali(false);
                if (quickFilter === "festival" || quickFilter === "all") {
                    setSel("f-genere", "");
                    setSel("f-tipo", "");
                } else {
                    setSel("f-genere", quickFilter);
                    setSel("f-tipo", "");
                }
                syncQuickFilters();
                refreshCurrent();
            });
        });
        // Date: apri il calendarietto nativo cliccando sul campo (niente scrittura a mano)
        ["f-data", "f-data-fine"].forEach(function (id) {
            var el = document.getElementById(id);
            if (el && typeof el.showPicker === "function") {
                var openCal = function () { try { el.showPicker(); } catch (e) {} };
                el.addEventListener("focus", openCal);
                el.addEventListener("click", openCal);
            }
        });
        // Paese dal menu a tendina (alternativa al click sulla mappa)
        var fp = document.getElementById("f-paese");
        if (fp) fp.addEventListener("change", function () { if (fp.value) selectCountry(fp.value, countryBounds[fp.value]); else goEurope(); });
        // Citta'
        var fc = document.getElementById("f-citta");
        if (fc) fc.addEventListener("change", function () { selectCity(fc.value); });
        // Raggio km
        var fr = document.getElementById("f-raggio");
        if (fr) fr.addEventListener("input", function () {
            updateZonaControls();
            if (level === "zona") selectCity(city);
        });

        // Barra di ricerca: artista / band / genere (ricerca globale su tutta Europa)
        var qs = document.getElementById("q-search");
        if (qs) qs.addEventListener("input", doSearch);
        var qc = document.getElementById("q-clear");
        if (qc) qc.addEventListener("click", function () { setSel("q-search", ""); goEurope(); });

        var reset = document.getElementById("btnReset");
        if (reset) reset.addEventListener("click", function () {
            ["f-genere", "f-tipo", "f-data", "f-data-fine", "q-search"].forEach(function (id) { setSel(id, ""); });
            var g = document.getElementById("f-gratis");
            if (g) g.checked = false;
            var r = document.getElementById("f-raggio"); if (r) r.value = 0;
            quickFilter = "all";
            syncQuickFilters();
            goEurope();
        });

        // Tendina eventi: apri/chiudi con un click
        var toggle = document.getElementById("listToggle");
        var reopen = document.getElementById("listReopen");
        var layout = document.querySelector(".map-layout");
        function setCollapsed(c) {
            layout.classList.toggle("list-collapsed", c);
            if (reopen) reopen.style.display = c ? "block" : "none";
            setTimeout(function () { if (map) map.invalidateSize(); }, 260);
        }
        if (toggle && layout) toggle.addEventListener("click", function () { setCollapsed(!layout.classList.contains("list-collapsed")); });
        if (reopen && layout) reopen.addEventListener("click", function () { setCollapsed(false); });

        // Tasto Indietro sulla mappa
        var back = document.getElementById("mapBack");
        if (back) back.addEventListener("click", goBack);

        // Pulsante "Vicino a me" (geolocalizzazione) nella toolbar
        var tbInner = document.querySelector(".map-toolbar-inner");
        if (tbInner && !document.getElementById("btnNearMe")) {
            var nm = document.createElement("button");
            nm.id = "btnNearMe"; nm.type = "button"; nm.className = "view-btn near-btn";
            nm.textContent = tr("map.near_me", "📍 Vicino a me");
            nm.title = tr("map.near_me_title", "Mostra gli eventi vicino a te");
            nm.addEventListener("click", requestGeoNow);
            tbInner.appendChild(nm);
        }

        // Vista Mappa/Elenco/Calendario
        document.querySelectorAll(".view-btn").forEach(function (b) {
            b.addEventListener("click", function () {
                document.querySelectorAll(".view-btn").forEach(function (x) { x.classList.remove("active"); });
                b.classList.add("active");
                var v = b.getAttribute("data-view");
                var lay = document.querySelector(".map-layout");
                lay.classList.remove("view-mappa", "view-elenco", "view-calendario");
                lay.classList.add("view-" + v);
                if (v === "mappa") setTimeout(function () { map.invalidateSize(); }, 50);
                renderList();
            });
        });
        var lay0 = document.querySelector(".map-layout"); if (lay0) lay0.classList.add("view-mappa");

        var dc = document.getElementById("detailClose"), ov = document.getElementById("detailOverlay");
        if (dc) dc.addEventListener("click", function () { toggleDetail(false); });
        if (ov) ov.addEventListener("click", function () { toggleDetail(false); });
        document.addEventListener("keydown", function (e) { if (e.key === "Escape") toggleDetail(false); });

        var fab = document.getElementById("chatbotFab"), panel = document.getElementById("chatbotPanel"), cc = document.getElementById("chatbotClose");
        if (fab && panel) fab.addEventListener("click", function () { var o = panel.classList.toggle("open"); panel.setAttribute("aria-hidden", o ? "false" : "true"); });
        if (cc && panel) cc.addEventListener("click", function () { panel.classList.remove("open"); panel.setAttribute("aria-hidden", "true"); });
    }

    function syncQuickFilters() {
        document.querySelectorAll("[data-quick-filter]").forEach(function (button) {
            var active = button.getAttribute("data-quick-filter") === quickFilter;
            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", active ? "true" : "false");
        });
    }

    function refreshCurrent() {
        if (level === "search") { doSearch(); return; }
        if (level === "vicino") { drawMarkers(nearEvents()); renderList(); }
        else if (level === "zona") selectCity(city);
        else if (level === "dettaglio") { drawMarkers(countryEvents()); renderList(); }
        else if (level === "paese") { drawMarkers(countryEvents()); renderList(); }
        else { renderList(); if (!bordersOk) drawCountryPins(); }
    }

    function doSearch() {
        var q = (val("q-search") || "").trim();
        if (q.length < 2) { if (!q) goEurope(); return; }
        level = "search"; country = ""; city = ""; focusedEvent = false;
        setSel("f-paese", ""); setSel("f-citta", "");
        clearCircle();
        searchResults = applyBaseFilters(ALL);
        if (bordersOk && countriesLayer && map.hasLayer(countriesLayer)) map.removeLayer(countriesLayer);
        if (!map.hasLayer(cluster)) map.addLayer(cluster);
        drawMarkers(searchResults);
        updateZonaControls();
        updateBreadcrumb();
        renderList();
        var vsp = ptsOf(searchResults); if (vsp.length) { try { map.flyToBounds(vsp, { maxZoom: 10, padding: [40, 40] }); } catch (e) {} }
    }

    function populateFilters() {
        fillSelect("f-paese", uniq(ALL.map(function (e) { return e.paese; })));
        fillSelect("f-tipo", uniq(ALL.map(function (e) { return e.tipo; })));
    }
    function fillSelect(id, values) {
        var sel = document.getElementById(id); if (!sel) return;
        var first = sel.querySelector("option");
        sel.innerHTML = ""; if (first) sel.appendChild(first);
        values.sort(function (a, b) { return String(a).localeCompare(String(b)); });
        values.forEach(function (v) { var o = document.createElement("option"); o.value = v; o.textContent = id === "f-paese" ? displayCountry(v) : v; sel.appendChild(o); });
    }

    /* ---------- UTIL ---------- */
    function clearCircle() { if (searchCircle) { map.removeLayer(searchCircle); searchCircle = null; } }
    function byId(id) { for (var i = 0; i < ALL.length; i++) if (ALL[i].id === id || String(ALL[i].id) === String(id)) return ALL[i]; return null; }
    function setSel(id, v) { var e = document.getElementById(id); if (e) e.value = v; }
    function uniq(a) { var s = {}, o = []; a.forEach(function (x) { if (x != null && !s[x]) { s[x] = 1; o.push(x); } }); return o; }
    function flatten(a) { return a.reduce(function (x, y) { return x.concat(y); }, []); }
    function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
    function ticketOptions(ev) {
        var list = Array.isArray(ev.biglietti) ? ev.biglietti.slice() : [];
        if (ev.biglietti_url) list.push({ fonte: ev.fonte, url: ev.biglietti_url, prezzo: ev.prezzo, gratuito: ev.gratuito });
        var seen = {};
        return list.filter(function (item) {
            if (!item || !item.url) return false;
            var url = String(item.url).trim();
            if (!/^https?:\/\//i.test(url) || seen[url]) return false;
            seen[url] = true;
            item.url = url;
            return true;
        });
    }
    // Nome "bello" del provider/fonte, per l'attribuzione su ogni evento
    function fonteLabel(f) {
        var m = { ticketmaster: "Ticketmaster", dice: "DICE", skiddle: "Skiddle", ra: "Resident Advisor", bandsintown: "Bandsintown", community: "Community", demo: "Demo" };
        f = String(f || "").toLowerCase();
        return m[f] || (f ? esc(f) : "n/d");
    }
    function fmtDate(iso) { if (!iso) return ""; var p = iso.split("-"); return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : iso; }
    function haversine(la1, lo1, la2, lo2) {
        var R = 6371, dLa = rad(la2 - la1), dLo = rad(lo2 - lo1);
        var a = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
        return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }
    function rad(d) { return d * Math.PI / 180; }
})();
