// ============================================================
// SSOT - MAPA (v2.0)
// Pesquisa de locais e endereços, rota, km, tempo e custo estimado.
//   • Mapa: Leaflet + OpenStreetMap (ruas) / Esri (satélite) — sem chave de API
//   • Busca de endereços: Nominatim (OpenStreetMap)
//   • Rota e distância por ruas: OSRM
// O botão fica no topo do sistema (#map-icon-btn) e vale para as duas áreas.
// ============================================================

import { ref, get } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

const LEAFLET_CSS = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';
const LEAFLET_JS = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const OSRM = 'https://router.project-osrm.org';
const DEFAULT_CENTER = [-22.9068, -43.1729];      // Rio de Janeiro
const DEFAULT_ZOOM = 12;

const state = {
    L: null,
    map: null,
    open: false,
    origin: null,          // { lat, lng, label }
    dest: null,
    stops: [],
    markers: [],
    preview: null,         // marcador de resultado da busca
    routeLayer: null,
    results: [],
    routeSeq: 0,           // evita resposta antiga sobrescrever a nova
    lastRoute: null,
    searching: false,
    placesLoaded: false,
    userMarker: null
};


const svg = (p) => `<svg class="si" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICON_MAP = svg('<polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/>');
const ICON_SEARCH = svg('<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>');
const ICON_ROUTE = svg('<circle cx="6" cy="19" r="3"/><circle cx="18" cy="5" r="3"/><path d="M18 8v7a4 4 0 0 1-4 4H9"/>');
const ICON_FUEL = svg('<path d="M3 22V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v17"/><path d="M15 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3"/><line x1="3" y1="22" x2="15" y2="22"/><line x1="6" y1="8" x2="12" y2="8"/>');
const ICON_RULER = svg('<path d="M21.3 15.3l-6-6a1 1 0 0 0-1.4 0L3.7 19.5a1 1 0 0 0 0 1.4l1.4 1.4a1 1 0 0 0 1.4 0L21.3 16.7a1 1 0 0 0 0-1.4z"/><line x1="7" y1="14" x2="9" y2="16"/><line x1="10" y1="11" x2="12" y2="13"/><line x1="13" y1="8" x2="15" y2="10"/>');

// ------------------------------------------------------------
// Utilidades
// ------------------------------------------------------------
const esc = (t) => String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const nf = (n, d = 1) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const brl = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function fmtDuration(sec) {
    const m = Math.round(sec / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h} h ${String(r).padStart(2, '0')} min` : `${h} h`;
}

function haversineKm(a, b) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
}

function shortLabel(displayName, name) {
    const parts = String(displayName || '').split(',').map(s => s.trim()).filter(Boolean);
    if (name && parts[0] !== name) parts.unshift(name);
    return parts.slice(0, 3).join(', ') || 'Local';
}

function allPoints() {
    return [state.origin, ...state.stops, state.dest].filter(Boolean);
}

function loadScript(src) {
    return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src; s.onload = resolve;
        s.onerror = () => reject(new Error('Falha ao carregar ' + src));
        document.head.appendChild(s);
    });
}

async function ensureLeaflet() {
    if (state.L) return state.L;
    if (!window.L) {
        if (!document.getElementById('mapa-leaflet-css')) {
            const l = document.createElement('link');
            l.id = 'mapa-leaflet-css'; l.rel = 'stylesheet'; l.href = LEAFLET_CSS;
            document.head.appendChild(l);
        }
        await loadScript(LEAFLET_JS);
    }
    state.L = window.L;
    return state.L;
}

// ------------------------------------------------------------
// Estilo
// ------------------------------------------------------------
function injectStyle() {
    if (document.getElementById('mapa-style')) return;
    const st = document.createElement('style');
    st.id = 'mapa-style';
    st.textContent = `
    /* Mapa — usa as variáveis e os botões/campos do próprio site */
    .mapa-overlay { position: fixed; inset: 0; z-index: 2600; background: var(--color-bg, #f5f7fa); display: none; flex-direction: column; font-family: inherit; }
    .mapa-overlay.active { display: flex; }

    .mapa-top { display: flex; align-items: center; gap: 14px; padding: 0 18px; height: 54px; background: var(--menu-bg, #1a252f); color: #fff; border-bottom: 1px solid var(--menu-border, #34495e); flex: none; }
    .mapa-brand { display: flex; align-items: center; gap: 10px; font-weight: 800; letter-spacing: 2px; font-size: .9rem; }
    .mapa-brand img { width: 28px; height: 28px; object-fit: contain; background: rgba(255,255,255,.12); border-radius: 6px; padding: 3px; }
    .mapa-sep { width: 1px; height: 24px; background: rgba(255,255,255,.25); }
    .mapa-title { margin: 0; font-size: 1rem; font-weight: 600; display: flex; align-items: center; gap: 8px; flex: 1; }
    .mapa-title .si { width: 18px; height: 18px; }
    .mapa-x { display: inline-flex; align-items: center; gap: 6px; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.2); color: #fff; border-radius: var(--radius-md, 4px); padding: 7px 14px; cursor: pointer; font-size: .85rem; font-weight: 600; font-family: inherit; }
    .mapa-x:hover { background: rgba(255,255,255,.24); }

    .mapa-body { flex: 1; min-height: 0; display: flex; }
    .mapa-panel { width: 400px; max-width: 100%; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 12px; background: var(--color-bg, #f5f7fa); flex: none; }
    .mapa-map-wrap { flex: 1; position: relative; min-width: 0; border-left: 1px solid var(--color-gray-200, #e9ecef); }
    #mapa-map { position: absolute; inset: 0; z-index: 0; isolation: isolate; }

    .mapa-card { background: var(--color-white, #fff); border: 1px solid var(--color-gray-200, #e9ecef); border-radius: var(--radius-lg, 4px); box-shadow: var(--shadow-sm, 0 1px 3px rgba(0,0,0,.06)); }
    .mapa-card-head { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--color-gray-200, #e9ecef); font-size: .85rem; font-weight: 700; color: var(--color-secondary, #2c3e50); }
    .mapa-card-head .si { width: 16px; height: 16px; color: var(--color-primary, #3498db); }
    .mapa-card-body { padding: 12px 14px; }

    .mapa-search { display: flex; gap: 8px; }
    .mapa-search .form-control { flex: 1; min-width: 0; }
    .mapa-hint { font-size: .78rem; color: var(--color-gray-600, #7f8c8d); margin: 8px 0 0; }
    .mapa-results { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .mapa-result { border: 1px solid var(--color-gray-200, #e9ecef); border-radius: var(--radius-md, 4px); padding: 9px 11px; cursor: pointer; background: var(--color-white, #fff); }
    .mapa-result:hover { border-color: var(--color-primary, #3498db); background: var(--color-primary-light, #eaf4fc); }
    .mapa-result b { display: block; font-size: .9rem; color: var(--color-secondary, #2c3e50); }
    .mapa-result small { color: var(--color-gray-600, #7f8c8d); display: block; margin: 2px 0 8px; line-height: 1.3; font-size: .78rem; }
    .mapa-result-actions { display: flex; gap: 6px; flex-wrap: wrap; }

    .mapa-chips-title { margin: 12px 0 6px; font-size: .72rem; text-transform: uppercase; letter-spacing: .5px; color: var(--color-gray-600, #7f8c8d); font-weight: 700; }
    .mapa-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .mapa-chip { border: 1px solid var(--color-gray-300, #dee2e6); background: var(--color-gray-50, #f8f9fa); border-radius: var(--radius-round, 50px); padding: 4px 11px; font-size: .78rem; cursor: pointer; color: var(--color-secondary, #2c3e50); font-family: inherit; }
    .mapa-chip:hover { background: var(--color-primary, #3498db); border-color: var(--color-primary, #3498db); color: #fff; }

    .mapa-points { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .mapa-point { display: flex; align-items: center; gap: 9px; padding: 7px 9px; border: 1px solid var(--color-gray-200, #e9ecef); border-radius: var(--radius-md, 4px); font-size: .86rem; background: var(--color-gray-50, #f8f9fa); }
    .mapa-point .mapa-ptxt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-secondary, #2c3e50); }
    .mapa-badge { width: 24px; height: 24px; border-radius: 50%; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: .75rem; font-weight: 700; flex: none; }
    .mapa-badge.a { background: var(--color-success, #27ae60); } .mapa-badge.b { background: var(--color-danger, #c0392b); } .mapa-badge.s { background: var(--color-primary, #3498db); }
    .mapa-rm { border: 0; background: transparent; color: var(--color-danger, #c0392b); cursor: pointer; font-size: 1rem; line-height: 1; padding: 2px 4px; }
    .mapa-empty { color: var(--color-gray-500, #adb5bd); font-size: .85rem; padding: 2px 0; }
    .mapa-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .mapa-check { display: flex; gap: 8px; align-items: center; font-size: .88rem; color: var(--color-secondary, #2c3e50); cursor: pointer; margin-top: 12px; }
    .mapa-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .mapa-field { display: flex; flex-direction: column; gap: 4px; font-size: .76rem; color: var(--color-gray-600, #7f8c8d); font-weight: 600; }

    .mapa-summary { background: var(--color-primary-light, #eaf4fc); border: 1px solid var(--color-gray-200, #e9ecef); border-left: 4px solid var(--color-primary, #3498db); border-radius: var(--radius-md, 4px); padding: 12px 14px; }
    .mapa-big { font-size: 2rem; font-weight: 800; color: var(--color-secondary, #2c3e50); line-height: 1.1; }
    .mapa-sub { font-size: .85rem; color: var(--color-gray-700, #555); margin-top: 4px; }
    .mapa-legs { margin: 8px 0 0; padding: 0; list-style: none; font-size: .8rem; color: var(--color-gray-700, #555); }
    .mapa-kv { display: flex; justify-content: space-between; gap: 10px; font-size: .86rem; padding: 5px 0; border-top: 1px dashed var(--color-gray-300, #dee2e6); margin-top: 6px; color: var(--color-secondary, #2c3e50); }
    .mapa-error { color: var(--color-danger, #c0392b); font-size: .85rem; }

    .mapa-pin { width: 28px; height: 28px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); display: flex; align-items: center; justify-content: center; border: 2px solid #fff; box-shadow: 0 2px 6px rgba(0,0,0,.4); }
    .mapa-pin span { transform: rotate(45deg); color: #fff; font-weight: 700; font-size: 12px; }
    .mapa-pin--a { background: #27ae60; } .mapa-pin--b { background: #c0392b; } .mapa-pin--s { background: #3498db; } .mapa-pin--p { background: #7f8c8d; }
    .mapa-user { width: 16px; height: 16px; border-radius: 50%; background: #3498db; border: 3px solid #fff; box-shadow: 0 0 0 4px rgba(52,152,219,.3); }
    .mapa-popup { font-family: inherit; }
    .mapa-popup .btn { margin: 6px 4px 0 0; }

    body.dark-theme .mapa-overlay, body.dark-theme .mapa-panel { background: #1b222b; }
    body.dark-theme .mapa-card { background: #222a33; border-color: #313b47; }
    body.dark-theme .mapa-card-head, body.dark-theme .mapa-result b, body.dark-theme .mapa-point .mapa-ptxt, body.dark-theme .mapa-check, body.dark-theme .mapa-big, body.dark-theme .mapa-kv { color: #f1f5f9; }
    body.dark-theme .mapa-card-head { border-color: #313b47; }
    body.dark-theme .mapa-result, body.dark-theme .mapa-point, body.dark-theme .mapa-chip { background: #2a333e; border-color: #3a4655; color: #e2e8f0; }
    body.dark-theme .mapa-summary { background: #2a333e; border-color: #3a4655; }
    body.dark-theme .mapa-sub, body.dark-theme .mapa-legs { color: #cbd5e1; }

    @media (max-width: 820px) {
        .mapa-body { flex-direction: column-reverse; }
        .mapa-panel { width: 100%; height: 55%; }
        .mapa-map-wrap { flex: none; height: 45%; border-left: 0; border-bottom: 1px solid var(--color-gray-200, #e9ecef); }
        .mapa-brand span { display: none; }
    }`;
    document.head.appendChild(st);
}

// ------------------------------------------------------------
// Interface
// ------------------------------------------------------------
function buildUI() {
    if (document.getElementById('mapa-overlay')) return;
    injectStyle();

    const ov = document.createElement('div');
    ov.id = 'mapa-overlay';
    ov.className = 'mapa-overlay';
    ov.innerHTML = `
        <div class="mapa-top">
            <div class="mapa-brand"><img src="favicon.ico" alt="SSOT"><span>SSOT</span></div>
            <span class="mapa-sep"></span>
            <h3 class="mapa-title">${ICON_MAP} Mapa</h3>
            <button type="button" class="mapa-x" data-mapa="close">Fechar ✕</button>
        </div>
        <div class="mapa-body">
            <div class="mapa-panel">
                <div class="mapa-card">
                    <div class="mapa-card-head">${ICON_SEARCH} Pesquisar local ou endereço</div>
                    <div class="mapa-card-body">
                        <form class="mapa-search" id="mapa-search-form">
                            <input type="text" id="mapa-q" class="form-control" placeholder="Ex.: Av. Brasil 500, Hospital Federal ou -22.90, -43.17" autocomplete="off">
                            <button type="submit" class="btn btn-primary" id="mapa-search-btn">Buscar</button>
                        </form>
                        <p class="mapa-hint">Dica: toque no mapa para escolher um ponto, ou digite coordenadas.</p>
                        <ul class="mapa-results" id="mapa-results"></ul>
                        <div id="mapa-places"></div>
                    </div>
                </div>

                <div class="mapa-card">
                    <div class="mapa-card-head">${ICON_ROUTE} Rota</div>
                    <div class="mapa-card-body">
                        <ul class="mapa-points" id="mapa-points"></ul>
                        <div class="mapa-row" style="margin-top:10px;">
                            <button type="button" class="btn btn-secondary btn-sm" data-mapa="swap">⇅ Inverter</button>
                            <button type="button" class="btn btn-secondary btn-sm" data-mapa="clear">Limpar rota</button>
                            <button type="button" class="btn btn-secondary btn-sm" data-mapa="locate">📍 Minha localização</button>
                        </div>
                        <label class="mapa-check">
                            <input type="checkbox" id="mapa-roundtrip"> Ida e volta
                        </label>
                    </div>
                </div>

                <div class="mapa-card">
                    <div class="mapa-card-head">${ICON_FUEL} Estimativa de combustível (opcional)</div>
                    <div class="mapa-card-body">
                        <div class="mapa-fields">
                            <label class="mapa-field">Consumo (km/l)<input type="number" id="mapa-kml" class="form-control" min="1" step="0.1" placeholder="Ex.: 10"></label>
                            <label class="mapa-field">Preço do litro (R$)<input type="number" id="mapa-price" class="form-control" min="0" step="0.01" placeholder="Ex.: 6,10"></label>
                        </div>
                    </div>
                </div>

                <div class="mapa-card">
                    <div class="mapa-card-head">${ICON_RULER} Resultado</div>
                    <div class="mapa-card-body">
                        <div id="mapa-summary"><div class="mapa-empty">Escolha a origem e o destino para calcular a distância.</div></div>
                    </div>
                </div>
            </div>
            <div class="mapa-map-wrap"><div id="mapa-map"></div></div>
        </div>`;
    document.body.appendChild(ov);

    // eventos
    ov.addEventListener('click', onClick);
    ov.querySelector('#mapa-search-form').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
    ov.querySelector('#mapa-roundtrip').addEventListener('change', calcRoute);
    ['mapa-kml', 'mapa-price'].forEach(id => ov.querySelector('#' + id).addEventListener('input', renderSummary));

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && state.open) closeMapa();
    });
}

function onClick(e) {
    const el = e.target.closest('[data-mapa]');
    if (!el) {
        const row = e.target.closest('[data-result]');
        if (row) focusResult(parseInt(row.getAttribute('data-result'), 10));
        return;
    }
    const act = el.getAttribute('data-mapa');
    const idx = parseInt(el.getAttribute('data-i') || '-1', 10);

    switch (act) {
        case 'close': closeMapa(); break;
        case 'swap': swapPoints(); break;
        case 'clear': clearRoute(); break;
        case 'locate': locateMe(); break;
        case 'copy': copySummary(el); break;
        case 'set-origin': setPointFromResult('origin', idx); break;
        case 'set-dest': setPointFromResult('dest', idx); break;
        case 'add-stop': setPointFromResult('stop', idx); break;
        case 'rm-stop': state.stops.splice(idx, 1); afterPointsChanged(); break;
        case 'rm-origin': state.origin = null; afterPointsChanged(); break;
        case 'rm-dest': state.dest = null; afterPointsChanged(); break;
        case 'chip': {
            const q = el.getAttribute('data-q') || '';
            document.getElementById('mapa-q').value = q;
            runSearch();
            break;
        }
        default: break;
    }
}

// ------------------------------------------------------------
// Abrir / fechar
// ------------------------------------------------------------
export async function openMapa() {
    // o Mapa é só para Setor e Administrador
    if (window.__ssotCanUseMap === false) return;
    buildUI();
    const ov = document.getElementById('mapa-overlay');
    ov.classList.add('active');
    state.open = true;

    try {
        const L = await ensureLeaflet();
        if (!state.map) {
            state.map = L.map('mapa-map', { zoomControl: true }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
            const ruas = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                maxZoom: 19, attribution: '&copy; Colaboradores do OpenStreetMap'
            });
            const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
                maxZoom: 19, attribution: 'Imagens &copy; Esri'
            });
            ruas.addTo(state.map);
            L.control.layers({ 'Ruas': ruas, 'Satélite': sat }, null, { position: 'topright' }).addTo(state.map);
            L.control.scale({ imperial: false }).addTo(state.map);
            state.map.on('click', onMapClick);
        }
        setTimeout(() => state.map && state.map.invalidateSize(), 80);
        redrawMarkers();
        loadPlaces();
    } catch (err) {
        console.error('[Mapa]', err);
        const wrap = document.querySelector('.mapa-map-wrap');
        if (wrap) wrap.innerHTML = '<div class="mapa-error" style="padding:24px;">Não foi possível carregar o mapa. Verifique sua conexão com a internet e tente de novo.</div>';
    }
}

export function closeMapa() {
    document.getElementById('mapa-overlay')?.classList.remove('active');
    state.open = false;
    state.map?.closePopup();
}

// ------------------------------------------------------------
// Busca (Nominatim)
// ------------------------------------------------------------
function parseCoords(q) {
    const m = /^\s*(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)\s*$/.exec(q);
    if (!m) return null;
    const lat = parseFloat(m[1].replace(',', '.')), lng = parseFloat(m[2].replace(',', '.'));
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat, lng };
}

async function runSearch() {
    if (state.searching) return;
    const q = (document.getElementById('mapa-q').value || '').trim();
    const box = document.getElementById('mapa-results');
    if (!q) { box.innerHTML = ''; return; }

    const c = parseCoords(q);
    if (c) {
        state.results = [{ lat: c.lat, lng: c.lng, label: `${nf(c.lat, 5)}, ${nf(c.lng, 5)}`, detail: 'Coordenadas' }];
        renderResults();
        focusResult(0);
        return;
    }

    state.searching = true;
    const btn = document.getElementById('mapa-search-btn');
    btn.disabled = true; btn.textContent = 'Buscando...';
    box.innerHTML = '<li class="mapa-empty">Buscando...</li>';

    try {
        const url = `${NOMINATIM}/search?format=jsonv2&addressdetails=0&limit=6&countrycodes=br&accept-language=pt-BR&q=${encodeURIComponent(q)}`;
        const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        state.results = data.map(r => ({
            lat: parseFloat(r.lat), lng: parseFloat(r.lon),
            label: shortLabel(r.display_name, r.name),
            detail: r.display_name
        }));
        renderResults();
        if (state.results.length) focusResult(0, true);
    } catch (err) {
        console.error('[Mapa] busca:', err);
        box.innerHTML = '<li class="mapa-error">Não foi possível pesquisar agora. Tente de novo em instantes.</li>';
    } finally {
        state.searching = false;
        btn.disabled = false; btn.textContent = 'Buscar';
    }
}

function renderResults() {
    const box = document.getElementById('mapa-results');
    if (!state.results.length) {
        box.innerHTML = '<li class="mapa-empty">Nenhum resultado. Tente incluir a cidade ou o bairro.</li>';
        return;
    }
    box.innerHTML = state.results.map((r, i) => `
        <li class="mapa-result" data-result="${i}">
            <b>${esc(r.label)}</b>
            <small>${esc(r.detail)}</small>
            <div class="mapa-result-actions">
                <button type="button" class="btn btn-success btn-sm" data-mapa="set-origin" data-i="${i}">Origem</button>
                <button type="button" class="btn btn-secondary btn-sm" data-mapa="add-stop" data-i="${i}">+ Parada</button>
                <button type="button" class="btn btn-danger btn-sm" data-mapa="set-dest" data-i="${i}">Destino</button>
            </div>
        </li>`).join('');
}

function focusResult(i, silent) {
    const r = state.results[i];
    if (!r || !state.map) return;
    const L = state.L;
    if (state.preview) state.map.removeLayer(state.preview);
    state.preview = L.marker([r.lat, r.lng], { icon: pinIcon('p', '•') }).addTo(state.map);
    state.map.flyTo([r.lat, r.lng], Math.max(state.map.getZoom(), 15), { duration: silent ? 0.6 : 0.8 });
}

function setPointFromResult(kind, i) {
    const r = state.results[i];
    if (!r) return;
    setPoint(kind, { lat: r.lat, lng: r.lng, label: r.label });
}

function setPoint(kind, p) {
    if (kind === 'origin') state.origin = p;
    else if (kind === 'dest') state.dest = p;
    else state.stops.push(p);
    if (state.preview && state.map) { state.map.removeLayer(state.preview); state.preview = null; }
    afterPointsChanged();
}

// ------------------------------------------------------------
// Clique no mapa (com endereço)
// ------------------------------------------------------------
async function onMapClick(e) {
    const L = state.L;
    const { lat, lng } = e.latlng;
    const popup = L.popup({ closeButton: true }).setLatLng(e.latlng)
        .setContent('<div class="mapa-popup">Buscando endereço...</div>').openOn(state.map);

    let label = `${nf(lat, 5)}, ${nf(lng, 5)}`;
    try {
        const res = await fetch(`${NOMINATIM}/reverse?format=jsonv2&zoom=18&accept-language=pt-BR&lat=${lat}&lon=${lng}`);
        if (res.ok) {
            const d = await res.json();
            if (d && d.display_name) label = shortLabel(d.display_name, d.name);
        }
    } catch (_) { /* usa as coordenadas */ }

    const html = document.createElement('div');
    html.className = 'mapa-popup';
    html.innerHTML = `<b style="font-size:.85rem">${esc(label)}</b><br>
        <button type="button" class="btn btn-success btn-sm" data-k="origin">Origem</button>
        <button type="button" class="btn btn-secondary btn-sm" data-k="stop">+ Parada</button>
        <button type="button" class="btn btn-danger btn-sm" data-k="dest">Destino</button>`;
    html.addEventListener('click', (ev) => {
        const k = ev.target.getAttribute('data-k');
        if (!k) return;
        setPoint(k, { lat, lng, label });
        state.map.closePopup();
    });
    popup.setContent(html);
}

// ------------------------------------------------------------
// Pontos da rota
// ------------------------------------------------------------
function pinIcon(kind, text) {
    return state.L.divIcon({
        className: '',
        html: `<div class="mapa-pin mapa-pin--${kind}"><span>${esc(text)}</span></div>`,
        iconSize: [28, 28], iconAnchor: [14, 28]
    });
}

function redrawMarkers() {
    if (!state.map) return;
    state.markers.forEach(m => state.map.removeLayer(m));
    state.markers = [];
    const L = state.L;
    const add = (p, kind, text) => state.markers.push(L.marker([p.lat, p.lng], { icon: pinIcon(kind, text), title: p.label }).addTo(state.map));
    if (state.origin) add(state.origin, 'a', 'A');
    state.stops.forEach((p, i) => add(p, 's', String(i + 1)));
    if (state.dest) add(state.dest, 'b', 'B');
}

function renderPoints() {
    const ul = document.getElementById('mapa-points');
    if (!ul) return;
    const rows = [];
    const row = (cls, badge, label, act, i) => rows.push(`
        <li class="mapa-point">
            <span class="mapa-badge ${cls}">${badge}</span>
            <span class="mapa-ptxt" title="${esc(label)}">${esc(label)}</span>
            <button type="button" class="mapa-rm" title="Remover" data-mapa="${act}" data-i="${i}">✕</button>
        </li>`);
    if (state.origin) row('a', 'A', state.origin.label, 'rm-origin', 0);
    else rows.push('<li class="mapa-empty">Origem: pesquise um local e toque em "Origem".</li>');
    state.stops.forEach((p, i) => row('s', i + 1, p.label, 'rm-stop', i));
    if (state.dest) row('b', 'B', state.dest.label, 'rm-dest', 0);
    else rows.push('<li class="mapa-empty">Destino: pesquise um local e toque em "Destino".</li>');
    ul.innerHTML = rows.join('');
}

function afterPointsChanged() {
    renderPoints();
    redrawMarkers();
    const pts = allPoints();
    if (pts.length === 1 && state.map) {
        state.map.flyTo([pts[0].lat, pts[0].lng], Math.max(state.map.getZoom(), 14), { duration: 0.6 });
    }
    calcRoute();
}

function swapPoints() {
    [state.origin, state.dest] = [state.dest, state.origin];
    state.stops.reverse();
    afterPointsChanged();
}

function clearRoute() {
    state.origin = null; state.dest = null; state.stops = [];
    state.lastRoute = null;
    if (state.routeLayer && state.map) { state.map.removeLayer(state.routeLayer); state.routeLayer = null; }
    if (state.preview && state.map) { state.map.removeLayer(state.preview); state.preview = null; }
    renderPoints(); redrawMarkers(); renderSummary();
}

function locateMe() {
    if (!navigator.geolocation) { alert('Este navegador não permite localizar você.'); return; }
    navigator.geolocation.getCurrentPosition((pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        const L = state.L;
        if (state.userMarker) state.map.removeLayer(state.userMarker);
        state.userMarker = L.marker([lat, lng], { icon: L.divIcon({ className: '', html: '<div class="mapa-user"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(state.map);
        state.map.flyTo([lat, lng], 15);
        state.results = [{ lat, lng, label: 'Minha localização', detail: `${nf(lat, 5)}, ${nf(lng, 5)}` }];
        renderResults();
    }, () => alert('Não consegui obter a sua localização. Verifique a permissão do navegador.'), { enableHighAccuracy: true, timeout: 10000 });
}

// ------------------------------------------------------------
// Rota (OSRM)
// ------------------------------------------------------------
async function calcRoute() {
    const seq = ++state.routeSeq;
    if (state.routeLayer && state.map) { state.map.removeLayer(state.routeLayer); state.routeLayer = null; }
    state.lastRoute = null;

    if (!state.origin || !state.dest) { renderSummary(); return; }

    const round = document.getElementById('mapa-roundtrip')?.checked;
    const seq_pts = [state.origin, ...state.stops, state.dest];
    if (round) seq_pts.push(state.origin);

    const straight = seq_pts.slice(1).reduce((a, p, i) => a + haversineKm(seq_pts[i], p), 0);
    renderSummary('loading');

    try {
        const coords = seq_pts.map(p => `${p.lng},${p.lat}`).join(';');
        const res = await fetch(`${OSRM}/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (seq !== state.routeSeq) return;                       // chegou resposta antiga
        if (data.code !== 'Ok' || !data.routes?.length) throw new Error(data.code || 'sem rota');

        const r = data.routes[0];
        state.lastRoute = {
            km: r.distance / 1000, sec: r.duration, straight, round,
            legs: (r.legs || []).map(l => ({ km: l.distance / 1000, sec: l.duration })),
            points: seq_pts
        };

        const L = state.L;
        const latlngs = r.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
        state.routeLayer = L.polyline(latlngs, { color: '#2f6fb5', weight: 5, opacity: 0.85 }).addTo(state.map);
        state.map.fitBounds(state.routeLayer.getBounds(), { padding: [40, 40] });
        renderSummary();
    } catch (err) {
        if (seq !== state.routeSeq) return;
        console.error('[Mapa] rota:', err);
        state.lastRoute = { failed: true, straight, round, points: seq_pts };
        renderSummary();
    }
}

function legLabel(i, pts, round) {
    const n = pts.length;
    const name = (k) => (k === 0 ? 'A' : (k === n - 1 ? (round ? 'A' : 'B') : (round && k === n - 2 ? 'B' : String(k))));
    return `${name(i)} → ${name(i + 1)}`;
}

function renderSummary(mode) {
    const box = document.getElementById('mapa-summary');
    if (!box) return;

    if (mode === 'loading') { box.innerHTML = '<div class="mapa-empty">Calculando a rota...</div>'; return; }

    const r = state.lastRoute;
    if (!r) {
        box.innerHTML = '<div class="mapa-empty">Escolha a origem e o destino para calcular a distância.</div>';
        return;
    }

    if (r.failed) {
        box.innerHTML = `
            <div class="mapa-summary">
                <div class="mapa-error">Não foi possível calcular a rota por ruas agora.</div>
                <div class="mapa-big" style="margin-top:6px;">${nf(r.straight)} km</div>
                <div class="mapa-sub">distância em linha reta (aproximada)</div>
                <div style="margin-top:8px;"><button type="button" class="btn btn-primary btn-sm" data-mapa="retry">Tentar de novo</button></div>
            </div>`;
        box.querySelector('[data-mapa="retry"]')?.addEventListener('click', calcRoute);
        return;
    }

    const kml = parseFloat(document.getElementById('mapa-kml')?.value);
    const price = parseFloat(document.getElementById('mapa-price')?.value);
    const liters = kml > 0 ? r.km / kml : null;
    const cost = liters != null && price > 0 ? liters * price : null;

    const legs = r.legs.length > 1
        ? `<ul class="mapa-legs">${r.legs.map((l, i) => `<li>${legLabel(i, r.points, r.round)}: ${nf(l.km)} km · ${fmtDuration(l.sec)}</li>`).join('')}</ul>` : '';

    box.innerHTML = `
        <div class="mapa-summary">
            <div class="mapa-big">${nf(r.km)} km</div>
            <div class="mapa-sub">${r.round ? 'ida e volta' : 'distância por ruas'} · ${fmtDuration(r.sec)} de viagem</div>
            ${legs}
            <div class="mapa-kv"><span>Em linha reta</span><b>${nf(r.straight)} km</b></div>
            ${liters != null ? `<div class="mapa-kv"><span>Combustível estimado</span><b>${nf(liters)} L</b></div>` : ''}
            ${cost != null ? `<div class="mapa-kv"><span>Custo estimado</span><b>${brl(cost)}</b></div>` : ''}
            <div style="margin-top:10px;"><button type="button" class="btn btn-primary btn-sm" data-mapa="copy">Copiar resumo</button></div>
        </div>`;
}

function copySummary(btn) {
    const r = state.lastRoute;
    if (!r || r.failed) return;
    const names = r.points.map((p, i) => `${i === 0 ? 'A' : (i === r.points.length - 1 && !r.round ? 'B' : i)}: ${p.label}`);
    const kml = parseFloat(document.getElementById('mapa-kml')?.value);
    const price = parseFloat(document.getElementById('mapa-price')?.value);
    const lines = [
        'Rota' + (r.round ? ' (ida e volta)' : ''),
        ...names,
        `Distância: ${nf(r.km)} km`,
        `Tempo estimado: ${fmtDuration(r.sec)}`
    ];
    if (kml > 0) {
        const l = r.km / kml;
        lines.push(`Combustível estimado: ${nf(l)} L`);
        if (price > 0) lines.push(`Custo estimado: ${brl(l * price)}`);
    }
    const text = lines.join('\n');

    const done = () => { const o = btn.textContent; btn.textContent = 'Copiado ✓'; setTimeout(() => { btn.textContent = o; }, 1500); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    else fallbackCopy(text, done);
}

function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (_) { /* sem permissão */ }
    ta.remove();
}

// ------------------------------------------------------------
// Locais cadastrados na Frota (origens e destinos) — atalhos de pesquisa
// ------------------------------------------------------------
async function loadPlaces() {
    const box = document.getElementById('mapa-places');
    const db = window._db;
    if (!box || !db || state.placesLoaded) return;
    state.placesLoaded = true;

    try {
        const names = new Set();
        for (const node of ['fleetOrigins', 'fleetDestinations']) {
            const snap = await get(ref(db, node));
            snap.forEach(ch => { const n = String(ch.val()?.name || '').trim(); if (n) names.add(n); });
        }
        const list = Array.from(names).sort((a, b) => a.localeCompare(b, 'pt-BR')).slice(0, 30);
        if (!list.length) return;
        box.innerHTML = `<div class="mapa-chips-title">Locais cadastrados</div>
            <div class="mapa-chips">${list.map(n => `<button type="button" class="mapa-chip" data-mapa="chip" data-q="${esc(n)}">${esc(n)}</button>`).join('')}</div>`;
    } catch (err) {
        state.placesLoaded = false;
        console.warn('[Mapa] locais cadastrados indisponíveis:', err?.code || err?.message);
    }
}

// ------------------------------------------------------------
// Inicialização
// ------------------------------------------------------------
let _bound = false;
export function initMapa() {
    window.openMapa = openMapa;
    window.closeMapa = closeMapa;
    if (_bound) return;
    _bound = true;
    document.getElementById('map-icon-btn')?.addEventListener('click', openMapa);
}
