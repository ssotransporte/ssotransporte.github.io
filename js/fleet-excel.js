// ============================================================
// SSOT · FROTA — Cadastro Personalizado + Firebase (v13.0)
// Alterações v13.0:
//  - Guia HISTÓRICO (principal): tudo junto por data/hora mais recente
//    (percursos, abastecimentos, serviços, despesas, leituras e checklist)
//    com o botão Adicionar de 5 tipos
//  - Guia PERCURSOS (antes Viagens): só lista quando um veículo é escolhido
//  - Ao adicionar percurso, pergunta se usa o odômetro final do último como inicial
//  - Removidos "Registros" e "Km rodados" do topo
// Alterações v12.0:
//  - Layout igual ao do webapp: seletor de veículo no topo, lista por mês
//    com ícones coloridos (percurso, abastecimento, serviço, checklist...)
//  - Guia Viagens dividida: lista à esquerda e Lembretes à direita
//  - Filtro por veículo em todas as abas
// Alterações v11.0:
//  - FEAT: Cards de Viagens com "Origem → Destino" em destaque
//  - FEAT: Cálculo de KM por odômetro (inicial → final)
//  - FEAT: Detecção automática de colunas (origem/destino/odômetros)
//  - FEAT: Campos extras aparecem no rodapé do card de viagem
//  - FIX:  Índice correto da linha com busca/ordenação ativas
//  - (herdado v10.0)
// ============================================================

import {
    ref, onValue, set, remove
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

import { showNotification, escapeHtml } from './utils.js';
import { sstConfirm, sstAlert } from './dialogs.js';
import { addHistory } from './history.js';
import { initFleetReports } from './fleet-reports.js';

const FLEET_DB  = 'fleet';
const COLS_KEY  = 'ssot_fleet_visible_cols_v3';
const VIEW_KEY  = 'ssot_fleet_view_mode_v1';
const PAGE_SIZE = 50;

const SHEETS_CONFIG = {
    'Veículos':       { key: 'veiculos',       titleRow: false, icon: 'i-car' },
    'Abastecimentos': { key: 'abastecimentos', titleRow: false, icon: 'i-truck' },
    'Serviços':       { key: 'servicos',       titleRow: false, icon: 'i-cog' },
    'Despesas':       { key: 'despesas',       titleRow: false, icon: 'i-file-text' },
    'Leituras':       { key: 'leituras',       titleRow: false, icon: 'i-clock' },
    'Percursos':      { key: 'percursos',      titleRow: false, icon: 'i-route' },
    'Checklist':      { key: 'checklist',      titleRow: true,  icon: 'i-check-circle' }
};

const ABAS = {
    importar:       { label: 'Importar/Exportar', icon: 'i-upload',       render: 'import' },
    historico:      { label: 'Histórico',         icon: 'i-history',      render: 'history' },
    viagens:        { label: 'Percursos',         icon: 'i-route',        sheetKey: 'percursos',      sheetName: 'Percursos' },
    veiculos:       { label: 'Veículos',          icon: 'i-car',          sheetKey: 'veiculos',       sheetName: 'Veículos' },
    abastecimentos: { label: 'Abastecimentos',    icon: 'i-truck',        sheetKey: 'abastecimentos', sheetName: 'Abastecimentos' },
    servicos:       { label: 'Serviços',          icon: 'i-cog',          sheetKey: 'servicos',       sheetName: 'Serviços' },
    despesas:       { label: 'Despesas',          icon: 'i-file-text',    sheetKey: 'despesas',       sheetName: 'Despesas' },
    leituras:       { label: 'Leituras',          icon: 'i-clock',        sheetKey: 'leituras',       sheetName: 'Leituras' },
    checklist:      { label: 'Checklist',         icon: 'i-check-circle', sheetKey: 'checklist',      sheetName: 'Checklist' },
    relatorios:     { label: 'Relatórios',        icon: 'i-chart-bar',    render: 'reports' }
};

// ============================================================
// ALIASES DE COLUNAS DE VIAGEM (v11.0)
// ============================================================
const VIAGEM_ALIASES = {
    origem:           ['origem', 'origem_viagem', 'partida', 'de', 'local_saida', 'local_de_saida', 'inicio', 'local_partida', 'saida', 'ponto_de_partida'],
    destino:          ['destino', 'destino_viagem', 'para', 'chegada', 'local_chegada', 'local_destino', 'ponto_de_chegada'],
    odometro_inicial: ['odometro_inicial', 'km_inicial', 'km_saida', 'odometro_saida', 'km_ini', 'odometro_de_saida', 'km_inicio', 'odometro_ini', 'km_ini_', 'km_inicial_saida'],
    odometro_final:   ['odometro_final', 'km_final', 'km_chegada', 'km_retorno', 'odometro_chegada', 'km_fim', 'km_termino', 'odometro_fim', 'km_fin', 'km_final_chegada'],
    distancia_km:     ['distancia', 'distancia_km', 'km_percorridos', 'km', 'kms', 'distancia_percorrida', 'km_percorrido'],
    data:             ['data', 'data_viagem', 'data_saida', 'data_de_saida', 'dt', 'data_partida', 'data_do_percurso', 'data_ini'],
    motorista:        ['motorista', 'condutor', 'driver', 'nome_motorista', 'motorista_nome'],
    veiculo:          ['veiculo', 'placa', 'viatura', 'carro', 'veiculo_placa', 'frota'],
    finalidade:       ['finalidade', 'motivo', 'objetivo', 'descricao', 'observacao', 'obs'],
    passageiros:      ['passageiros', 'passageiro', 'qtd_passageiros', 'quantidade_passageiros', 'num_passageiros'],
    setor:            ['setor', 'departamento', 'area', 'unidade', 'centro_custo'],
};

let _db = null;
let _currentUser = null;
let _data = {};
let _visibleCols = {};
let _activeAba = 'historico';
let _initialized = false;
let _searchTerm = '';
let _page = 0;
let _editingKey = null;
let _editingIndex = -1;
let _searchTimer = null;
let _sortCol = -1;
let _sortDir = 1;
let _unsub = null;
let _firebaseReady = false;
let _viewMode = 'cards';
let _optsOpen = false;
let _vehicleKey = 'all';          // veículo escolhido no topo ('all' só quando não há veículos cadastrados)
let _vehMenuOpen = false;
let _addMenuOpen = false;          // menu Adicionar (5 tipos) da guia Histórico
let _histType = 'all';            // filtro de tipo no Histórico ('all' ou sheetKey)
const _expandedChk = new Set();   // checklists com todas as perguntas abertas

// Marcas/logos são opcionais: se js/vehicle-brands.js não carregar, a Frota mostra o ícone do carro
let Brands = {
    detectBrand: () => '',
    brandLogoHtml: () => '<svg class="si"><use href="#i-car"/></svg>',
    vehicleDisplayName: (nome, placa) => String(nome || placa || 'Veículo').trim()
};
import('./vehicle-brands.js')
    .then((m) => {
        Brands = m;
        _vehCache = { src: null, opts: [] };
        if (_initialized) renderActivePanel();
    })
    .catch((err) => console.warn('[FleetExcel] marcas indisponíveis:', err));

// Lembretes são opcionais: se js/fleet-reminders.js não carregar, a Frota segue funcionando
let Reminders = {
    setRemindersContext() {},
    captureReminderDraft() { return null; },
    restoreReminderDraft() {},
    mountReminders(el) {
        if (el) el.innerHTML = '<div class="rem-empty rem-error">Os lembretes não carregaram. Confira se o arquivo js/fleet-reminders.js está na pasta js.</div>';
    }
};
import('./fleet-reminders.js')
    .then((m) => {
        Reminders = m;
        Reminders.setRemindersContext(_db, _currentUser);
        if (_initialized) renderActivePanel();
    })
    .catch((err) => console.warn('[FleetExcel] lembretes indisponíveis:', err));

function openModalSafe(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('hidden');
    if (typeof window.openModal === 'function') {
        try { window.openModal(id); return; } catch (e) {}
    }
    el.classList.add('active');
    el.style.display = 'flex';
}
function closeModalSafe(id) {
    const el = document.getElementById(id);
    if (!el) return;
    if (typeof window.closeModal === 'function') {
        try { window.closeModal(id); return; } catch (e) {}
    }
    el.classList.remove('active');
    el.style.display = 'none';
}

export function setFleetExcelContext(db, currentUser) {
    _db = db || null;
    _currentUser = currentUser || null;
    Reminders.setRemindersContext(_db, _currentUser);
}

export function initFleetExcel(target) {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => initFleetExcel(target), { once: true });
        return;
    }
    const container = findOrCreateMount(target);
    if (!container) { console.error('[FleetExcel] #admin-frota-tab não encontrado.'); return; }

    loadVisibleCols();
    loadViewMode();

    if (!_initialized) { _initialized = true; bindGlobals(); }

    if (!_firebaseReady && _db) {
        subscribeFleet();
        _firebaseReady = true;
    }

    renderActivePanel();
}

function findOrCreateMount(target) {
    let container = target
        ? (typeof target === 'string' ? document.querySelector(target) : target)
        : document.getElementById('admin-frota-tab');
    if (!container) return null;
    if (!document.getElementById('frota-panels')) {
        container.insertAdjacentHTML('beforeend', '<div id="frota-panels"></div>');
    }
    return container;
}

function bindGlobals() {
    window.fleetExcelSwitchTab = switchTab;
    window.fleetExcelSearch    = debounceSearch;
    window.fleetExcelPage      = changePage;
    window.fleetExcelView      = viewRow;
    window.fleetExcelEdit      = editRow;
    window.fleetExcelInsert    = insertRow;
    window.fleetExcelDelete    = deleteRow;
    window.fleetExcelImport    = triggerImport;
    window.fleetExcelExport    = exportFleetExcel;
    window.fleetExcelReset     = resetFleetExcel;
    window.fleetColTogglePanel = toggleColsPanel;
    window.fleetColToggle      = toggleColumn;
    window.fleetColShowAll     = showAllColumns;
    window.fleetColHideAll     = hideAllColumns;
    window.fleetExcelFocusSearch = focusSearch;
    window.fleetExcelSort      = setSort;
    window.fleetExcelSortDir   = setSortDir;
    window.fleetExcelClearSort = clearSort;
    window.fleetExcelSetView   = setViewMode;
    window.getFleetVehicleOptions   = getVehicleOptions;
    window.matchFleetVehicle        = findVehicleOption;
    // o veículo padrão mudou nas Configurações: volta a escolher o padrão
    window.__onDefaultVehicleChanged = function () {
        _vehicleKey = 'all';
        if (document.getElementById('frota-panels')) renderActivePanel();
    };
    window.fleetExcelToggleVehicles = toggleVehicleMenu;
    window.fleetExcelPickVehicle    = pickVehicle;
    window.fleetExcelToggleChk      = toggleChecklist;
    window.fleetExcelToggleAdd      = toggleAddMenu;
    window.fleetExcelAddType        = addByType;
    window.fleetExcelHistType       = setHistType;

    // fecha o menu de veículos ao clicar fora
    document.addEventListener('click', (e) => {
        if (_vehMenuOpen && !e.target.closest('.fleet-hero')) {
            _vehMenuOpen = false;
            document.getElementById('fleet-vehicle-menu')?.classList.add('hidden');
        }
        if (_addMenuOpen && !e.target.closest('.fleet-add-wrap')) {
            _addMenuOpen = false;
            document.getElementById('fleet-add-menu')?.classList.add('hidden');
        }
    });
}

function subscribeFleet() {
    if (!_db) return;
    if (_unsub) { try { _unsub(); } catch (e) {} }

    _unsub = onValue(ref(_db, FLEET_DB), (snap) => {
        const val = snap.val() || {};
        const newData = {};
        Object.entries(SHEETS_CONFIG).forEach(([name, cfg]) => {
            const sheet = val[cfg.key] || {};
            newData[cfg.key] = {
                headers: toArray(sheet.headers),
                rows: toArray(sheet.rows).map(r => toArray(r))
            };
        });
        _data = newData;
        if (_initialized) renderActivePanel();
    }, (err) => {
        console.error('[FleetExcel] Firebase:', err);
        sstAlert('Não foi possível carregar os dados da frota.', 'Erro de conexão', 'danger');
    });
}

function toArray(v) {
    if (!v) return [];
    if (Array.isArray(v)) return v;
    if (typeof v === 'object') {
        return Object.keys(v)
            .filter(k => /^\d+$/.test(k))
            .map(k => parseInt(k))
            .sort((a, b) => a - b)
            .map(k => v[k]);
    }
    return [];
}

function persistSheet(sheetKey) {
    if (!_db) return Promise.resolve();
    const sd = _data[sheetKey];
    if (!sd) return Promise.resolve();
    return set(ref(_db, `${FLEET_DB}/${sheetKey}`), {
        headers: sd.headers || [],
        rows: sd.rows || []
    }).catch(err => console.error('[FleetExcel] persist:', err));
}

function persistAll() {
    if (!_db) return Promise.resolve();
    const payload = {};
    Object.entries(SHEETS_CONFIG).forEach(([name, cfg]) => {
        const sd = _data[cfg.key];
        if (sd) payload[cfg.key] = { headers: sd.headers || [], rows: sd.rows || [] };
    });
    return set(ref(_db, FLEET_DB), payload).catch(err => console.error('[FleetExcel] persistAll:', err));
}

function loadVisibleCols() {
    try { const raw = localStorage.getItem(COLS_KEY); _visibleCols = raw ? JSON.parse(raw) : {}; }
    catch (e) { _visibleCols = {}; }
}
function saveVisibleCols() {
    try { localStorage.setItem(COLS_KEY, JSON.stringify(_visibleCols)); } catch (e) {}
}
function getVisibleIdx(sheetKey, headersLength) {
    if (!_visibleCols[sheetKey] || !Array.isArray(_visibleCols[sheetKey])) {
        return headersLength ? Array.from({ length: headersLength }, (_, i) => i) : [];
    }
    return _visibleCols[sheetKey].filter(i => i >= 0 && i < headersLength);
}

function loadViewMode() {
    try {
        const v = localStorage.getItem(VIEW_KEY);
        if (v === 'cards' || v === 'table') _viewMode = v;
    } catch (e) {}
}
function saveViewMode() {
    try { localStorage.setItem(VIEW_KEY, _viewMode); } catch (e) {}
}
function setViewMode(mode) {
    if (mode !== 'cards' && mode !== 'table') return;
    _viewMode = mode;
    saveViewMode();
    renderActivePanel();
}

function switchTab(key) {
    if (!ABAS[key]) return;
    _activeAba = key;
    _searchTerm = '';
    _page = 0;
    _sortCol = -1;
    _sortDir = 1;
    renderActivePanel();
}

// Sempre há um veículo escolhido: o padrão das Configurações (ou o primeiro da lista)
function ensureVehicleSelected() {
    const opts = getVehicleOptions();
    if (!opts.length) return;
    if (opts.some(o => o.id === _vehicleKey)) return;
    let pref = '';
    try { pref = typeof window.getDefaultFleetVehicle === 'function' ? (window.getDefaultFleetVehicle() || '') : ''; } catch (e) { /* sem preferência */ }
    const byPref = pref && opts.find(o => o.id === pref || normKey(o.label) === normKey(pref));
    _vehicleKey = (byPref || opts[0]).id;
}

function renderActivePanel() {
    ensureVehicleSelected();
    const container = document.getElementById('frota-panels');
    if (!container) return;
    const aba = ABAS[_activeAba];

    if (aba.render === 'import') {
        container.innerHTML = renderImportPanel();
    } else if (aba.render === 'reports') {
        container.innerHTML = '';
        try {
            initFleetReports(container);
        } catch (e) {
            console.error('[FleetExcel] initFleetReports:', e);
            container.innerHTML = `<div class="fleet-empty-state">
                <svg class="si si-3x"><use href="#i-alert"/></svg>
                <h3>Erro ao carregar relatórios</h3>
                <p>Recarregue a página com Ctrl+F5.</p>
            </div>`;
        }
    } else if (aba.render === 'history' || aba.sheetKey) {
        const hasSide = _activeAba === 'historico' || _activeAba === 'viagens';
        const draft = hasSide ? Reminders.captureReminderDraft() : null;
        container.innerHTML = aba.render === 'history' ? renderHistoryPanel() : renderDataPanel(_activeAba, aba);
        if (hasSide) {
            const side = container.querySelector('#fleet-reminders-panel');
            Reminders.mountReminders(side, () => getVehicleOptions().map(o => o.label));
            Reminders.restoreReminderDraft(draft);
        }
    }
}

function setSort(abaKey, colIdx) {
    if (colIdx === '' || colIdx === null || colIdx === undefined) { clearSort(); return; }
    const idx = parseInt(colIdx);
    if (isNaN(idx)) return;
    if (_sortCol === idx) _sortDir *= -1;
    else { _sortCol = idx; _sortDir = 1; }
    renderActivePanel();
}
function setSortDir(abaKey, dir) {
    _sortDir = parseInt(dir) === -1 ? -1 : 1;
    renderActivePanel();
}
function clearSort() {
    _sortCol = -1;
    _sortDir = 1;
    renderActivePanel();
}

function detectFieldRole(header, value) {
    const h = String(header || '').toLowerCase();
    const v = String(value || '').trim();

    if (/placa|veiculo|veículo|veiculo\/placa/.test(h)) return 'primary';
    if (/nome|motorista|responsavel|responsável|colaborador/.test(h)) return 'primary';
    if (/data|date/.test(h)) return 'date';
    if (/valor|total|custo|preco|preço/.test(h)) return 'value';
    if (/km|odometro|odômetro|quilometragem/.test(h)) return 'km';
    if (/litro|combustivel|combustível/.test(h)) return 'fuel';

    if (/^\d{4}-\d{2}-\d{2}/.test(v) || /^\d{2}\/\d{2}\/\d{4}/.test(v)) return 'date';
    if (/^R\$\s?[\d.,]+$/.test(v)) return 'value';

    return 'default';
}

function formatFieldValue(role, value) {
    const s = String(value ?? '').trim();
    if (!s) return '—';
    if (role === 'date') {
        const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return `${m[3]}/${m[2]}/${m[1]}`;
        return s;
    }
    if (role === 'value') {
        if (/^R\$/.test(s)) return s;
        const n = parseFloat(s.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3})/g, '').replace(',', '.'));
        if (!isNaN(n)) return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        return s;
    }
    return s;
}

function truncateValue(v, max = 80) {
    const s = String(v ?? '');
    return s.length > max ? s.slice(0, max) + '…' : s;
}

// ============================================================
// HELPERS DE VIAGEM (v11.0)
// ============================================================
function normalizeHeaderKey(h) {
    return String(h || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

function findColIdx(headers, aliases) {
    if (!Array.isArray(headers)) return -1;
    for (let i = 0; i < headers.length; i++) {
        const key = normalizeHeaderKey(headers[i]);
        if (aliases.includes(key)) return i;
    }
    return -1;
}

function getViagemCols(headers) {
    return {
        origem:           findColIdx(headers, VIAGEM_ALIASES.origem),
        destino:          findColIdx(headers, VIAGEM_ALIASES.destino),
        odometro_inicial: findColIdx(headers, VIAGEM_ALIASES.odometro_inicial),
        odometro_final:   findColIdx(headers, VIAGEM_ALIASES.odometro_final),
        distancia_km:     findColIdx(headers, VIAGEM_ALIASES.distancia_km),
        data:             findColIdx(headers, VIAGEM_ALIASES.data),
        motorista:        findColIdx(headers, VIAGEM_ALIASES.motorista),
        veiculo:          findColIdx(headers, VIAGEM_ALIASES.veiculo),
        finalidade:       findColIdx(headers, VIAGEM_ALIASES.finalidade),
        passageiros:      findColIdx(headers, VIAGEM_ALIASES.passageiros),
        setor:            findColIdx(headers, VIAGEM_ALIASES.setor),
    };
}

function parseNumeric(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && !isNaN(v)) return v;
    const s = String(v).trim();
    if (!s) return null;
    const cleaned = s.replace(/[^\d,.\-]/g, '');
    if (!cleaned) return null;
    let num;
    if (cleaned.includes(',')) {
        num = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
        num = cleaned;
    }
    const n = parseFloat(num);
    return isNaN(n) ? null : n;
}

function computeKm(cols, row) {
    const ini = cols.odometro_inicial >= 0 ? parseNumeric(row[cols.odometro_inicial]) : null;
    const fin = cols.odometro_final   >= 0 ? parseNumeric(row[cols.odometro_final])   : null;
    const dist = cols.distancia_km    >= 0 ? parseNumeric(row[cols.distancia_km])     : null;

    if (dist !== null && dist >= 0) {
        return { total: dist, inicial: ini, final: fin, source: 'distancia' };
    }
    if (ini !== null && fin !== null) {
        if (fin >= ini) return { total: fin - ini, inicial: ini, final: fin, source: 'odometro' };
        return { total: null, inicial: ini, final: fin, source: 'invalido' };
    }
    return { total: null, inicial: ini, final: fin, source: 'incompleto' };
}

function formatKmNumber(n) {
    if (n === null || n === undefined) return '—';
    return n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
}

function formatKm(n) {
    if (n === null || n === undefined) return '—';
    return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`;
}

function isViagensSheet(aba) {
    return aba && (aba.sheetKey === 'percursos' || aba.label === 'Viagens');
}

// ============================================================
// PAINEL IMPORTAR / EXPORTAR
// ============================================================
function renderImportPanel() {
    const total = Object.values(_data).reduce((s, d) => s + (d?.rows?.length || 0), 0);
    const hasData = total > 0;

    const stats = Object.entries(SHEETS_CONFIG).map(([name, cfg]) => {
        const count = _data[cfg.key]?.rows?.length || 0;
        return `<tr>
            <td><svg class="si" style="color:#3498db;vertical-align:-2px;margin-right:6px;"><use href="#${cfg.icon}"/></svg>${escapeHtml(name)}</td>
            <td style="text-align:right;font-weight:700;color:${count > 0 ? '#27ae60' : '#adb5bd'};">${count}</td>
        </tr>`;
    }).join('');

    return `
        <div class="card card-elevated">
            <div class="card-header">
                <div class="card-header-title">
                    <svg class="si si-fw"><use href="#i-upload"/></svg>
                    <h2>Importar / Exportar</h2>
                </div>
                <div class="action-buttons">
                    <button class="btn btn-primary btn-sm" onclick="window.fleetExcelImport()">
                        <svg class="si"><use href="#i-upload"/></svg> Importar Excel
                    </button>
                    <button class="btn btn-success btn-sm" onclick="window.fleetExcelExport()" ${!hasData ? 'disabled' : ''}>
                        <svg class="si"><use href="#i-download"/></svg> Exportar
                    </button>
                    <button class="btn btn-danger btn-sm" onclick="window.fleetExcelReset()" ${!hasData ? 'disabled' : ''}>
                        <svg class="si"><use href="#i-broom"/></svg> Zerar
                    </button>
                </div>
            </div>
            <div class="card-body">
                <input type="file" id="fleet-file-input" accept=".xlsx,.xls" hidden>
                <div class="alert alert-info" style="margin-bottom:14px;font-size:0.85rem;display:flex;gap:8px;align-items:flex-start;">
                    <svg class="si" style="flex-shrink:0;margin-top:2px;"><use href="#i-info"/></svg>
                    <span>Os dados são salvos automaticamente no banco e sincronizados em todos os dispositivos em tempo real.</span>
                </div>
                ${hasData
                    ? `<div class="fleet-import-summary">
                        <div class="fleet-import-stat">
                            <div class="fleet-import-stat-value">${total}</div>
                            <div class="fleet-import-stat-label">Registros</div>
                        </div>
                        <div class="fleet-import-stat">
                            <div class="fleet-import-stat-value">${Object.keys(SHEETS_CONFIG).length}</div>
                            <div class="fleet-import-stat-label">Abas</div>
                        </div>
                        <div class="fleet-import-stat">
                            <div class="fleet-import-stat-value" style="color:#27ae60;">✓</div>
                            <div class="fleet-import-stat-label">Sincronizado</div>
                        </div>
                       </div>`
                    : `<div class="fleet-empty-state">
                        <svg class="si si-3x"><use href="#i-file-excel"/></svg>
                        <h3>Nenhum arquivo importado</h3>
                        <p>Clique em <strong>"Importar Excel"</strong> para carregar o arquivo.<br>
                        Serão lidas ${Object.keys(SHEETS_CONFIG).length} abas automaticamente.</p>
                       </div>`}

                ${hasData ? `
                <div class="section-title">
                    <svg class="si si-fw"><use href="#i-file-excel"/></svg> Registros por Aba
                </div>
                <div class="table-responsive">
                    <table class="table">
                        <thead><tr><th>Aba</th><th style="text-align:right;">Registros</th></tr></thead>
                        <tbody>${stats}</tbody>
                    </table>
                </div>` : ''}
            </div>
        </div>
    `;
}

// ============================================================
// LAYOUT DO WEBAPP — veículos, resumo por tipo e datas (v12.0)
// ============================================================
const VEH_COL_ALIASES = ['veiculo', 'placa', 'viatura', 'carro', 'veiculo_placa', 'frota'];

const TYPE_META = {
    percursos:      { label: 'Percurso',      icon: 'i-route',        cls: 'wl-route' },
    abastecimentos: { label: 'Abastecimento', icon: 'i-truck',        cls: 'wl-fuel' },
    servicos:       { label: 'Serviço',       icon: 'i-cog',          cls: 'wl-service' },
    despesas:       { label: 'Despesa',       icon: 'i-file-text',    cls: 'wl-expense' },
    leituras:       { label: 'Leitura',       icon: 'i-clock',        cls: 'wl-reading' },
    checklist:      { label: 'Checklist',     icon: 'i-check-circle', cls: 'wl-check' },
    veiculos:       { label: 'Veículo',       icon: 'i-car',          cls: 'wl-vehicle' }
};

const CHK_META  = ['data', 'date', 'dia', 'hora', 'time', 'veiculo', 'placa', 'status', 'observacao', 'observacoes', 'obs', 'id'];
const CHK_GOOD  = ['ok', 'sim', 'conforme', 'bom', 'boa', 'normal', 's', 'x', 'true', 'aprovado', 'regular'];
const CHK_BAD   = ['nao', 'ruim', 'problema', 'defeito', 'falha', 'n', 'false', 'reprovado', 'avariado', 'quebrado', 'vazando'];
const QA_PREVIEW = 6;

const MESES_LONGOS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

function normKey(v) {
    return String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
}

// Procura a coluna: primeiro nome exato (na ordem dada), depois "contém"
function colBy(headers, names, loose = true) {
    const keys = (headers || []).map(normalizeHeaderKey);
    for (const n of names) { const i = keys.indexOf(n); if (i >= 0) return i; }
    if (loose) for (const n of names) { const i = keys.findIndex(k => k.includes(n)); if (i >= 0) return i; }
    return -1;
}

function looseDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
    if (typeof v === 'number') {
        if (v > 20000 && v < 80000) {
            const d = new Date(Math.round((v - 25569) * 86400 * 1000));
            return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
        }
        return null;
    }
    const s = String(v).trim();
    const br = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2}))?/.exec(s);
    if (br) {
        let y = parseInt(br[3], 10); if (y < 100) y += 2000;
        const mo = parseInt(br[2], 10), da = parseInt(br[1], 10);
        if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
        const dt = new Date(y, mo - 1, da, parseInt(br[4] || '0', 10), parseInt(br[5] || '0', 10));
        return dt.getMonth() === mo - 1 ? dt : null;
    }
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s);
    if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3], +(iso[4] || 0), +(iso[5] || 0));
    const dt = new Date(s);
    return isNaN(dt.getTime()) ? null : dt;
}

const fmtBR = (d) => d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : '';
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dec = (n, d = 1) => n.toLocaleString('pt-BR', { maximumFractionDigits: d });

// ---- Veículos (cadastro + citados nos registros) ----
let _vehCache = { src: null, opts: [] };

// ---- Reconhecimento do veículo de cada registro ----
// O nome do veículo nos registros nem sempre é igual ao do cadastro (placa com hífen,
// só o modelo, nome mais curto/longo...). Por isso a ligação é feita em etapas:
//   1) igual à placa ou ao nome cadastrado
//   2) a placa aparece dentro do texto
//   3) as palavras do nome batem (uma lista contida na outra) — só vale se for UM veículo
const VEH_STOP = new Set(['de', 'do', 'da', 'dos', 'das', 'e', 'placa', 'veiculo', 'carro', 'viatura', 'vtr', 'hsf']);
const PLATE_RE = /[a-z]{3}\d[a-z0-9]\d{2}/;

function vehTokens(raw) {
    return String(raw ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .split(/[^a-z0-9]+/).filter(t => t.length >= 2 && !VEH_STOP.has(t));
}

function keysMatch(keys, n) {
    return keys.some(k => k && (n === k || (k.length >= 5 && n.includes(k))));
}

function matchAgainst(opts, raw) {
    const n = normKey(raw);
    if (!n || !opts.length) return null;

    // 1) exato
    const exact = opts.filter(o => o.keys.includes(n));
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) return null;

    // 2) placa dentro do texto
    const pm = n.match(PLATE_RE);
    if (pm) {
        const byPlate = opts.filter(o => o.plateKey && o.plateKey === pm[0]);
        if (byPlate.length === 1) return byPlate[0];
    }

    // 3) palavras do nome
    const vt = vehTokens(raw);
    if (vt.length) {
        let best = [], bestShared = 0;
        opts.forEach(o => {
            if (!o.tokens || !o.tokens.size) return;
            const shared = vt.filter(t => o.tokens.has(t)).length;
            if (!shared) return;
            const allRaw = shared === vt.length;                 // tudo que está no registro existe no cadastro
            const allOpt = shared === o.tokens.size;             // tudo que está no cadastro existe no registro
            if (!(allRaw || allOpt)) return;
            if (shared > bestShared) { best = [o]; bestShared = shared; }
            else if (shared === bestShared) best.push(o);
        });
        if (best.length === 1) return best[0];
        if (best.length > 1) return null;                        // ambíguo: não chuta
    }

    // 4) regra antiga (nome do cadastro dentro do texto)
    const loose = opts.filter(o => keysMatch(o.keys, n));
    return loose.length === 1 ? loose[0] : null;
}

let _matchCache = { src: null, map: new Map() };
function findVehicleOption(raw) {
    const n = normKey(raw);
    if (!n) return null;
    if (_matchCache.src !== _data) _matchCache = { src: _data, map: new Map() };
    if (_matchCache.map.has(n)) return _matchCache.map.get(n);
    const o = matchAgainst(getVehicleOptions(), raw);
    _matchCache.map.set(n, o);
    return o;
}

function getVehicleOptions() {
    if (_vehCache.src === _data) return _vehCache.opts;

    const sd = _data.veiculos || { headers: [], rows: [] };
    const h = sd.headers || [];
    const iPlaca = colBy(h, ['placa'], false);
    const iNome = colBy(h, ['nome', 'apelido', 'modelo', 'veiculo', 'descricao', 'marca_modelo', 'modelo_veiculo'], false);
    const iMarca = colBy(h, ['marca', 'fabricante'], false);

    const opts = [];
    const seen = new Set();

    (sd.rows || []).forEach(row => {
        const placa = iPlaca >= 0 ? String(row[iPlaca] ?? '').trim() : '';
        const nome = iNome >= 0 ? String(row[iNome] ?? '').trim() : '';
        const marca = iMarca >= 0 ? String(row[iMarca] ?? '').trim() : '';
        if (!nome && !placa) return;

        // só o nome cadastrado: a placa não aparece na escolha do veículo
        const label = Brands.vehicleDisplayName(nome, placa);
        const keys = [normKey(placa), normKey(nome)].filter(Boolean);
        const id = keys[0] || normKey(label);
        if (seen.has(id)) return;
        seen.add(id);
        opts.push({
            id, label, plate: placa,
            brand: Brands.detectBrand({ marca, nome: nome || label }),
            keys: keys.length ? keys : [normKey(label)],
            plateKey: normKey(placa),
            tokens: new Set(vehTokens(nome || label)),
            registered: true
        });
    });

    // veículos citados nos registros, mas que não estão no cadastro
    ['percursos', 'abastecimentos', 'servicos', 'despesas', 'leituras', 'checklist'].forEach(sk => {
        const d = _data[sk];
        if (!d) return;
        const i = colBy(d.headers || [], VEH_COL_ALIASES, false);
        if (i < 0) return;
        (d.rows || []).forEach(row => {
            const raw = String(row[i] ?? '').trim();
            if (!raw) return;
            const n = normKey(raw);
            if (seen.has(n) || matchAgainst(opts, raw)) return;
            seen.add(n);
            opts.push({ id: n, label: Brands.vehicleDisplayName(raw, raw), plate: '', brand: Brands.detectBrand({ nome: raw }), keys: [n], plateKey: '', tokens: new Set(vehTokens(raw)) });
        });
    });

    // dois veículos com o mesmo nome: só nesse caso a placa entra para diferenciar
    const count = {};
    opts.forEach(o => { const k = normKey(o.label); count[k] = (count[k] || 0) + 1; });
    opts.forEach(o => { if (count[normKey(o.label)] > 1 && o.plate) o.label = `${o.label} (${o.plate})`; });

    // cadastrados primeiro (o primeiro da lista vira o padrão); depois os só citados nos registros
    opts.sort((a, b) => ((b.registered ? 1 : 0) - (a.registered ? 1 : 0)) || a.label.localeCompare(b.label, 'pt-BR'));
    _vehCache = { src: _data, opts };
    return opts;
}

function vehicleLabelFor(raw) {
    if (!normKey(raw)) return '';
    const o = findVehicleOption(raw);
    return o ? o.label : String(raw).trim();
}

function rowMatchesVehicle(sheetKey, headers, row, opt) {
    if (sheetKey === 'veiculos') {
        const iPlaca = colBy(headers, ['placa'], false);
        const iNome = colBy(headers, ['nome', 'apelido', 'modelo', 'veiculo', 'descricao', 'marca_modelo', 'modelo_veiculo'], false);
        const ks = [iPlaca >= 0 ? normKey(row[iPlaca]) : '', iNome >= 0 ? normKey(row[iNome]) : ''].filter(Boolean);
        return ks.some(k => opt.keys.includes(k));
    }
    let i = colBy(headers, VEH_COL_ALIASES, false);
    if (i < 0) i = colBy(headers, ['veiculo', 'placa', 'viatura'], true);
    if (i < 0) return false;
    const found = findVehicleOption(row[i]);
    return !!found && found.id === opt.id;
}

// ---- Resumo de cada registro (título, detalhe, valor, data) ----
function dateIndexFor(sheetKey, headers) {
    if (sheetKey === 'percursos') {
        const c = getViagemCols(headers);
        if (c.data >= 0) return c.data;
    }
    return colBy(headers, ['data', 'data_hora', 'date', 'dia', 'data_abastecimento', 'data_servico', 'data_viagem', 'data_saida'], true);
}

function summarize(sheetKey, headers, row) {
    const pick = (i) => (i >= 0 ? String(row[i] ?? '').trim() : '');
    const meta = TYPE_META[sheetKey] || { label: 'Registro', icon: 'i-file-text', cls: 'wl-expense' };
    const iVeh = colBy(headers, VEH_COL_ALIASES, false);
    const veh = iVeh >= 0 ? vehicleLabelFor(pick(iVeh)) : '';
    const iDate = dateIndexFor(sheetKey, headers);
    const date = iDate >= 0 ? looseDate(row[iDate]) : null;
    const money = () => {
        const i = colBy(headers, ['valor_total', 'valor', 'total', 'custo', 'preco'], true);
        const n = i >= 0 ? parseNumeric(row[i]) : null;
        return n !== null ? brl(n) : '';
    };

    let title = meta.label + (veh ? ` • ${truncateValue(veh, 34)}` : '');
    let detail = '', value = '';

    switch (sheetKey) {
        case 'percursos': {
            const c = getViagemCols(headers);
            const km = computeKm(c, row);
            const o = pick(c.origem), d = pick(c.destino);
            detail = (o || d) ? `${o || '?'} → ${d || '?'}` : (pick(c.finalidade) || 'Percurso');
            if (km.inicial !== null && km.final !== null) {
                detail += ` • ${formatKmNumber(km.inicial)} a ${formatKmNumber(km.final)} km`;
            }
            if (pick(c.motorista)) detail += ` • ${pick(c.motorista)}`;
            value = km.total !== null ? formatKm(km.total) : (km.source === 'invalido' ? 'Odômetro inválido' : '');
            break;
        }
        case 'abastecimentos': {
            const iL = colBy(headers, ['litros', 'litro', 'qtd_litros', 'quantidade_litros'], true);
            const iC = colBy(headers, ['combustivel', 'tipo_combustivel', 'tipo'], true);
            const l = iL >= 0 ? parseNumeric(row[iL]) : null;
            const comb = pick(iC);
            detail = l !== null ? `${dec(l, 2)} litros${comb ? ' • ' + comb : ''}` : (comb || 'Abastecimento');
            value = money();
            break;
        }
        case 'servicos':
            detail = pick(colBy(headers, ['descricao', 'servico', 'tipo_servico', 'tipo', 'observacao'], true)) || 'Serviço';
            value = money();
            break;
        case 'despesas':
            detail = pick(colBy(headers, ['descricao', 'categoria', 'tipo', 'despesa', 'observacao'], true)) || 'Despesa';
            value = money();
            break;
        case 'leituras': {
            const i = colBy(headers, ['odometro', 'km', 'leitura', 'quilometragem', 'km_atual'], true);
            const n = i >= 0 ? parseNumeric(row[i]) : null;
            detail = n !== null ? `Odômetro: ${dec(n, 1)} km` : 'Leitura de odômetro';
            value = n !== null ? `${dec(n, 1)} km` : '';
            break;
        }
        case 'veiculos': {
            const iNome = colBy(headers, ['nome', 'apelido', 'modelo', 'veiculo', 'descricao', 'marca_modelo', 'modelo_veiculo'], false);
            const iPlaca = colBy(headers, ['placa'], false);
            const parts = ['marca', 'ano', 'combustivel', 'cor'].map(k => pick(colBy(headers, [k], false))).filter(Boolean);
            title = pick(iNome) || pick(iPlaca) || 'Veículo';
            detail = parts.join(' • ') || 'Cadastro de veículo';
            value = pick(iPlaca);
            break;
        }
        default: break;
    }

    return { meta, title, detail, value, date, dateText: fmtBR(date) };
}

function checklistView(headers, row) {
    const items = [];
    headers.forEach((h, i) => {
        if (!h || CHK_META.includes(normalizeHeaderKey(h))) return;
        const v = String(row[i] ?? '').trim();
        const n = normKey(v);
        items.push({ q: h, a: v, k: CHK_GOOD.includes(n) ? 'good' : CHK_BAD.includes(n) ? 'bad' : '' });
    });
    let status = String(row[colBy(headers, ['status'], false)] ?? '').trim();
    if (!status && items.length) status = items.some(c => c.k === 'bad') ? 'Problema' : 'OK';
    const sn = normKey(status);
    const sk = CHK_GOOD.includes(sn) ? 'good' : CHK_BAD.includes(sn) || sn === 'problema' ? 'bad' : (/aten/.test(sn) ? 'warn' : '');
    const obs = String(row[colBy(headers, ['observacao', 'observacoes', 'obs'], false)] ?? '').trim();
    return { items, status, sk, obs };
}

function monthTitle(d) {
    return d ? `${MESES_LONGOS[d.getMonth()]} ${d.getFullYear()}` : 'Sem data';
}

function heroStats(sheetKey, headers, filtered) {
    const stats = [];
    const sum = (colNames) => {
        const i = colBy(headers, colNames, true);
        if (i < 0) return null;
        let t = 0, any = false;
        filtered.forEach(it => { const n = parseNumeric(it.row[i]); if (n !== null) { t += n; any = true; } });
        return any ? t : null;
    };

    if (sheetKey === 'abastecimentos') {
        const l = sum(['litros', 'litro', 'qtd_litros', 'quantidade_litros']);
        const v = sum(['valor_total', 'valor', 'total', 'custo']);
        if (l !== null) stats.push({ label: 'Litros', value: dec(l, 1) });
        if (v !== null) stats.push({ label: 'Gasto', value: brl(v) });
    } else if (sheetKey === 'servicos' || sheetKey === 'despesas') {
        const v = sum(['valor_total', 'valor', 'total', 'custo']);
        if (v !== null) stats.push({ label: 'Total', value: brl(v) });
    }
    return stats;
}

function renderHero(sheetKey, headers, filtered) {
    const opts = getVehicleOptions();
    const cur = opts.find(o => o.id === _vehicleKey);
    const name = cur ? cur.label : (opts.length ? 'Selecione' : 'Nenhum veículo cadastrado');
    const stats = heroStats(sheetKey, headers, filtered);

    return `
        <div class="fleet-hero">
            <button type="button" class="fleet-vehicle-picker" onclick="window.fleetExcelToggleVehicles()" aria-haspopup="listbox">
                <span class="fvp-ico${cur && cur.brand ? ' has-logo' : ''}">${cur ? Brands.brandLogoHtml(cur.brand) : '<svg class="si"><use href="#i-car"/></svg>'}</span>
                <span class="fvp-text">
                    <span class="fvp-label">Veículo</span>
                    <span class="fvp-name">${escapeHtml(name)}</span>
                </span>
                <span class="fvp-chev"><svg class="si"><use href="#i-chevron-down"/></svg></span>
            </button>
            ${stats.length ? `<div class="fleet-hero-stats">
                ${stats.map(s => `<div class="fleet-hero-stat"><b>${escapeHtml(s.value)}</b><span>${escapeHtml(s.label)}</span></div>`).join('')}
            </div>` : ''}
            <div class="fleet-vehicle-menu ${_vehMenuOpen ? '' : 'hidden'}" id="fleet-vehicle-menu" role="listbox">
                ${opts.map((o, i) => `
                <button type="button" class="fleet-vehicle-option ${o.id === _vehicleKey ? 'active' : ''}"
                        onclick="window.fleetExcelPickVehicle(${i})">
                    <span class="fvo-logo${o.brand ? ' has-logo' : ''}">${Brands.brandLogoHtml(o.brand)}</span>
                    <span class="fvo-name">${escapeHtml(o.label)}</span>
                </button>`).join('')}
            </div>
        </div>
    `;
}

function toggleVehicleMenu() {
    _vehMenuOpen = !_vehMenuOpen;
    document.getElementById('fleet-vehicle-menu')?.classList.toggle('hidden', !_vehMenuOpen);
}

function pickVehicle(which) {
    const opts = getVehicleOptions();
    if (opts[which]) _vehicleKey = opts[which].id;
    _vehMenuOpen = false;
    _page = 0;
    renderActivePanel();
}

function toggleChecklist(key) {
    if (_expandedChk.has(key)) _expandedChk.delete(key); else _expandedChk.add(key);
    renderActivePanel();
}

// ============================================================
// HISTÓRICO (guia principal) — tudo junto, mais recente primeiro
// ============================================================
const HISTORY_SOURCES = ['viagens', 'abastecimentos', 'servicos', 'despesas', 'leituras', 'checklist'];
const HORA_COLS = ['hora', 'horario', 'hora_saida', 'hora_da_saida', 'hora_inicio', 'hora_chegada'];
const NO_DATE = -1e15;

// Tipos do botão Adicionar da guia Histórico
const ADD_TYPES = [
    { abaKey: 'viagens',        label: 'Percurso' },
    { abaKey: 'abastecimentos', label: 'Abastecimento' },
    { abaKey: 'servicos',       label: 'Serviço' },
    { abaKey: 'checklist',      label: 'Checklist' },
    { abaKey: 'leituras',       label: 'Leituras' }
];

// Data + hora do registro (a hora pode estar na própria data ou numa coluna separada)
function rowTimestamp(row, iDate, iHora) {
    const d = iDate >= 0 ? looseDate(row[iDate]) : null;
    if (!d) return NO_DATE;
    let t = d.getTime();
    const hasTime = d.getHours() !== 0 || d.getMinutes() !== 0;
    if (!hasTime && iHora >= 0) {
        const m = /(\d{1,2})\s*[:h]\s*(\d{2})/.exec(String(row[iHora] ?? ''));
        if (m) t += (+m[1]) * 3600000 + (+m[2]) * 60000;
    }
    return t;
}

function toggleAddMenu() {
    _addMenuOpen = !_addMenuOpen;
    document.getElementById('fleet-add-menu')?.classList.toggle('hidden', !_addMenuOpen);
}

function addByType(abaKey) {
    _addMenuOpen = false;
    document.getElementById('fleet-add-menu')?.classList.add('hidden');
    if (!ABAS[abaKey]) return;
    insertRow(abaKey);
}

function setHistType(t) {
    _histType = t || 'all';
    _page = 0;
    renderActivePanel();
}

function renderPickVehicle() {
    const opts = getVehicleOptions();
    return `
        <div class="fleet-pick-vehicle">
            <div class="fpv-head">
                <svg class="si si-3x"><use href="#i-car"/></svg>
                <h3>Escolha um veículo</h3>
                <p>Os percursos aparecem quando um veículo é selecionado. Para ver tudo junto, use a guia <b>Histórico</b>.</p>
            </div>
            <div class="fpv-grid">
                ${opts.map((o, i) => `
                <button type="button" class="fpv-item" onclick="window.fleetExcelPickVehicle(${i})">
                    <span class="fvo-logo${o.brand ? ' has-logo' : ''}">${Brands.brandLogoHtml(o.brand)}</span>
                    <span class="fvo-name">${escapeHtml(o.label)}</span>
                </button>`).join('')}
            </div>
        </div>`;
}

function renderHistoryPanel() {
    const opt = _vehicleKey !== 'all' ? getVehicleOptions().find(o => o.id === _vehicleKey) : null;
    const term = _searchTerm.trim().toLowerCase();
    let items = [];
    const counts = {};
    let anyHeaders = false;

    HISTORY_SOURCES.forEach((abaKey, order) => {
        const aba = ABAS[abaKey];
        const sd = _data[aba.sheetKey] || { headers: [], rows: [] };
        const headers = sd.headers || [];
        if (!headers.length) return;
        anyHeaders = true;
        const iDate = dateIndexFor(aba.sheetKey, headers);
        const iHora = colBy(headers, HORA_COLS, false);

        (sd.rows || []).forEach((row, origIdx) => {
            if (opt && !rowMatchesVehicle(aba.sheetKey, headers, row, opt)) return;
            if (term && !(row || []).some(c => String(c ?? '').toLowerCase().includes(term))) return;
            counts[aba.sheetKey] = (counts[aba.sheetKey] || 0) + 1;
            items.push({ abaKey, sheetKey: aba.sheetKey, headers, row, origIdx, order, ts: rowTimestamp(row, iDate, iHora) });
        });
    });

    const allCount = items.length;
    items.sort((a, b) => (b.ts - a.ts) || (a.order - b.order) || (b.origIdx - a.origIdx));

    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (_page >= totalPages) _page = 0;
    const pageItems = items.slice(_page * PAGE_SIZE, _page * PAGE_SIZE + PAGE_SIZE);

    // lista agrupada por mês
    let listHtml = '';
    let lastMonth = null;
    pageItems.forEach(it => {
        const sum = summarize(it.sheetKey, it.headers, it.row);
        if (it.ts > NO_DATE) {
            const d = new Date(it.ts);
            const hasTime = d.getHours() !== 0 || d.getMinutes() !== 0;
            sum.date = d;
            sum.dateText = fmtBR(d) + (hasTime ? ` ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '');
        }
        const month = monthTitle(sum.date);
        if (month !== lastMonth) {
            listHtml += `<div class="wl-month">${escapeHtml(month)}</div>`;
            lastMonth = month;
        }
        listHtml += it.sheetKey === 'checklist'
            ? renderChecklistItem(it.abaKey, it.headers, it, sum)
            : renderWebappItem(it.abaKey, it, sum);
    });

    const addMenu = ADD_TYPES.map(t => {
        const meta = TYPE_META[ABAS[t.abaKey].sheetKey];
        return `<button type="button" class="fleet-add-option" onclick="window.fleetExcelAddType('${t.abaKey}')">
            <i class="wl-ico ${meta.cls}"><svg class="si"><use href="#${meta.icon}"/></svg></i><span>${escapeHtml(t.label)}</span>
        </button>`;
    }).join('');

    const body = !anyHeaders
        ? `<div class="fleet-empty-state"><svg class="si si-3x"><use href="#i-history"/></svg><h3>Nenhum dado ainda</h3><p>Importe a planilha da frota para ver o histórico.</p></div>`
        : total === 0
        ? `<div class="fleet-empty-state"><svg class="si si-3x"><use href="#i-history"/></svg><h3>Nenhum registro</h3><p>${(_searchTerm || opt) ? 'Nada encontrado para essa pesquisa ou veículo.' : 'Clique em <strong>Adicionar</strong> para incluir o primeiro registro.'}</p></div>`
        : `<div class="wl-list fleet-road">${listHtml}</div>`;

    const pagination = (totalPages > 1 && total > 0) ? `
        <div class="fleet-pagination">
            <button class="btn btn-secondary btn-sm" ${_page === 0 ? 'disabled' : ''} onclick="window.fleetExcelPage(${_page - 1})">‹ Anterior</button>
            <span>Página <strong>${_page + 1}</strong> de ${totalPages}</span>
            <button class="btn btn-secondary btn-sm" ${_page >= totalPages - 1 ? 'disabled' : ''} onclick="window.fleetExcelPage(${_page + 1})">Próxima ›</button>
        </div>` : '';

    const cardHtml = `
        <div class="card card-elevated">
            <div class="card-header">
                <div class="card-header-title">
                    <svg class="si si-fw"><use href="#i-history"/></svg>
                    <h2>Histórico</h2>
                </div>
                <div class="action-buttons fleet-toolbar">
                    <div class="fleet-add-wrap">
                        <button type="button" class="btn btn-success btn-sm" onclick="window.fleetExcelToggleAdd()" aria-haspopup="menu">
                            <svg class="si"><use href="#i-plus-circle"/></svg> Adicionar <svg class="si"><use href="#i-chevron-down"/></svg>
                        </button>
                        <div class="fleet-add-menu ${_addMenuOpen ? '' : 'hidden'}" id="fleet-add-menu" role="menu">${addMenu}</div>
                    </div>
                </div>
            </div>
            <div class="card-body">
                <div class="filter-bar">
                    <div class="filter-search">
                        <svg class="si si-fw"><use href="#i-search"/></svg>
                        <input type="text" id="fleet-search-input" class="form-control" placeholder="Pesquisar no histórico..."
                               value="${escapeHtml(_searchTerm)}" oninput="window.fleetExcelSearch(this.value)">
                    </div>
                </div>
                ${body}
                ${pagination}
            </div>
        </div>`;

    return `
        <div class="fleet-split">
            <div class="fleet-split-main">${renderHero('historico', [], [])}${cardHtml}</div>
            <aside class="fleet-split-side card card-elevated" id="fleet-reminders-panel"></aside>
        </div>`;
}

// ============================================================
// ADICIONAR — veículo escolhido e pergunta do último odômetro (igual ao webapp)
// ============================================================
function lastOdometerFor(rawVehicle) {
    const n = normKey(rawVehicle);
    const sd = _data.percursos;
    if (!n || !sd || !sd.headers?.length) return 0;

    const headers = sd.headers;
    const c = getViagemCols(headers);
    const iVeh = colBy(headers, VEH_COL_ALIASES, false);
    const iFin = c.odometro_final;
    if (iVeh < 0 || iFin < 0) return 0;

    const opt = getVehicleOptions().find(o => keysMatch(o.keys, n));
    const iDate = dateIndexFor('percursos', headers);
    const iHora = colBy(headers, HORA_COLS, false);

    let best = null;
    (sd.rows || []).forEach((row, idx) => {
        const cell = normKey(row[iVeh]);
        const match = opt ? keysMatch(opt.keys, cell) : cell === n;
        if (!match) return;
        const fim = parseNumeric(row[iFin]);
        if (!(fim > 0)) return;
        const ts = rowTimestamp(row, iDate, iHora);
        if (!best || ts > best.ts || (ts === best.ts && idx > best.idx)) best = { ts, idx, fim };
    });
    return best ? best.fim : 0;
}

function askLastOdometer(iIni, iVeh) {
    const fields = document.getElementById('fleet-crud-fields');
    if (!fields) return;
    fields.querySelector('.odo-ask')?.remove();

    const ini = document.getElementById(`fleet-field-${iIni}`);
    if (!ini || String(ini.value).trim() !== '') return;     // só pergunta com o campo vazio

    const raw = iVeh >= 0 ? document.getElementById(`fleet-field-${iVeh}`)?.value : '';
    const last = lastOdometerFor(raw);
    if (!last) return;

    const box = document.createElement('div');
    box.className = 'form-group odo-ask';
    box.innerHTML = `
        <div class="odo-ask-text">Usar o odômetro final da última viagem (<strong>${escapeHtml(dec(last, 1))} km</strong>) como odômetro inicial desta nova viagem?</div>
        <div class="odo-ask-btns">
            <button type="button" class="btn btn-primary btn-sm" data-odo="yes">Sim, usar</button>
            <button type="button" class="btn btn-secondary btn-sm" data-odo="no">Não, digitar</button>
        </div>`;
    ini.closest('.form-group')?.before(box);

    box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-odo]');
        if (!b) return;
        if (b.dataset.odo === 'yes') {
            ini.value = String(last);
            ini.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
            ini.focus();
        }
        box.remove();
    });
}

function setupAddForm(aba, headers) {
    const iVeh = colBy(headers, VEH_COL_ALIASES, false);
    const vInput = iVeh >= 0 ? document.getElementById(`fleet-field-${iVeh}`) : null;

    if (vInput) {
        // escolher o veículo na lista (ou digitar): lista de nomes com a placa de apoio
        const opts = getVehicleOptions();
        const dl = document.createElement('datalist');
        dl.id = 'fleet-vehicle-list';
        dl.innerHTML = opts.map(o => `<option value="${escapeHtml(o.plate || o.label)}" label="${escapeHtml(o.label)}"></option>`).join('');
        vInput.setAttribute('list', 'fleet-vehicle-list');
        vInput.insertAdjacentElement('afterend', dl);

        const cur = _vehicleKey !== 'all' ? opts.find(o => o.id === _vehicleKey) : null;
        if (cur && !String(vInput.value).trim()) vInput.value = cur.plate || cur.label;
    }

    if (aba.sheetKey !== 'percursos') return;
    const iIni = getViagemCols(headers).odometro_inicial;
    if (iIni < 0) return;

    const ask = () => askLastOdometer(iIni, iVeh);
    vInput?.addEventListener('change', ask);     // trocou de veículo: pergunta de novo
    ask();
}

function renderDataPanel(key, aba) {
    const sheetData = _data[aba.sheetKey] || { headers: [], rows: [] };
    const headers = sheetData.headers || [];
    const rows = sheetData.rows || [];
    const hasHeaders = headers.length > 0;

    // ⬇️ FIX v11.0: carrega cada linha com seu índice ORIGINAL,
    // para que editar/excluir/ver funcionem mesmo com filtros ativos.
    let filtered = rows.map((row, origIdx) => ({ row, origIdx }));

    if (_searchTerm.trim()) {
        const s = _searchTerm.toLowerCase();
        filtered = filtered.filter(item =>
            (item.row || []).some(c => String(c ?? '').toLowerCase().includes(s))
        );
    }

    if (_vehicleKey !== 'all') {
        const opt = getVehicleOptions().find(o => o.id === _vehicleKey);
        if (opt) filtered = filtered.filter(item => rowMatchesVehicle(aba.sheetKey, headers, item.row, opt));
    }

    if (_sortCol < 0 && hasHeaders) {
        // padrão do webapp: mais recentes primeiro (registros sem data ficam no fim)
        const iDate = dateIndexFor(aba.sheetKey, headers);
        if (iDate >= 0) {
            filtered.forEach(it => { const d = looseDate(it.row[iDate]); it.ts = d ? d.getTime() : -Infinity; });
            filtered.sort((a, b) => (b.ts - a.ts) || (b.origIdx - a.origIdx));
        }
    }

    if (_sortCol >= 0 && _sortCol < headers.length) {
        filtered.sort((a, b) => {
            const va = String(a.row[_sortCol] ?? '').toLowerCase();
            const vb = String(b.row[_sortCol] ?? '').toLowerCase();
            if (va < vb) return -_sortDir;
            if (va > vb) return _sortDir;
            return 0;
        });
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (_page >= totalPages) _page = 0;
    const start = _page * PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PAGE_SIZE);

    const visibleIdx = getVisibleIdx(aba.sheetKey, headers.length);
    const colsToShow = visibleIdx.length > 0 ? visibleIdx : headers.map((_, i) => i);

    const colsMenu = headers.map((h, i) => `
        <label class="fleet-col-check ${colsToShow.includes(i) ? 'checked' : ''}">
            <input type="checkbox" ${colsToShow.includes(i) ? 'checked' : ''}
                   onchange="window.fleetColToggle('${key}', ${i}, this.checked)">
            <span>${escapeHtml(h) || '(sem nome)'}</span>
        </label>
    `).join('');

    const sortOptions = headers.map((h, i) =>
        `<option value="${i}" ${_sortCol === i ? 'selected' : ''}>${escapeHtml(h) || '(sem nome)'}</option>`
    ).join('');

    // Percursos só mostra os dados quando um veículo específico está escolhido
    const needsVehicle = key === 'viagens' && _vehicleKey === 'all' && getVehicleOptions().length > 0;

    const sortActive = _sortCol >= 0;
    const sortDirLabel = _sortDir === 1 ? '↑ Asc' : '↓ Desc';

    const cardHtml = `
        <div class="card card-elevated">
            <div class="card-header">
                <div class="card-header-title">
                    <svg class="si si-fw"><use href="#${aba.icon}"/></svg>
                    <h2>${escapeHtml(aba.label)}</h2>
                </div>
                <div class="action-buttons fleet-toolbar">
                    <div class="fleet-view-toggle">
                        <button class="btn btn-sm ${_viewMode === 'cards' ? 'btn-primary' : 'btn-secondary'}"
                                onclick="window.fleetExcelSetView('cards')" title="Lista">
                            <svg class="si"><use href="#i-menu"/></svg>
                        </button>
                        <button class="btn btn-sm ${_viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}"
                                onclick="window.fleetExcelSetView('table')" title="Tabela">
                            <svg class="si"><use href="#i-file-text"/></svg>
                        </button>
                    </div>
                    <button class="btn btn-success btn-sm" onclick="window.fleetExcelInsert('${key}')"
                            ${!hasHeaders ? 'disabled title="Importe dados primeiro"' : ''}>
                        <svg class="si"><use href="#i-plus-circle"/></svg> Adicionar
                    </button>
                </div>
            </div>
            <div class="card-body">

                ${hasHeaders ? `
                <div class="fleet-cols-panel ${_optsOpen ? '' : 'hidden'}" id="fleet-cols-panel">
                    <div class="op-sort-row">
                        <select class="form-control filter-select" onchange="window.fleetExcelSort('${key}', this.value)">
                            <option value="">Ordenar por...</option>
                            ${sortOptions}
                        </select>
                        ${sortActive ? `
                            <button class="btn btn-primary btn-sm" onclick="window.fleetExcelSortDir('${key}', ${_sortDir === 1 ? -1 : 1})" title="Alternar direção">${sortDirLabel}</button>
                            <button class="btn btn-secondary btn-sm" onclick="window.fleetExcelClearSort('${key}')" title="Limpar ordenação">✕</button>
                        ` : ''}
                    </div>
                    <div class="fleet-cols-header">
                        <strong>Colunas exibidas na tabela e nos detalhes</strong>
                        <div class="action-buttons">
                            <button class="btn btn-secondary btn-sm" onclick="window.fleetColShowAll('${key}')">Mostrar todas</button>
                            <button class="btn btn-secondary btn-sm" onclick="window.fleetColHideAll('${key}')">Ocultar todas</button>
                        </div>
                    </div>
                    <div class="fleet-cols-list">${colsMenu}</div>
                </div>

                <div class="filter-bar">
                    <div class="filter-search">
                        <svg class="si si-fw"><use href="#i-search"/></svg>
                        <input type="text" id="fleet-search-input" class="form-control"
                               placeholder="Pesquisar em ${escapeHtml(aba.sheetName)}..."
                               value="${escapeHtml(_searchTerm)}"
                               oninput="window.fleetExcelSearch(this.value)">
                    </div>
                    <button class="btn btn-secondary btn-sm" onclick="window.fleetColTogglePanel()" title="Ordenar e escolher colunas">
                        <svg class="si"><use href="#i-filter"/></svg> Opções
                    </button>
                </div>
                ` : ''}

                ${!hasHeaders
                    ? `<div class="fleet-empty-state">
                        <svg class="si si-3x"><use href="#${aba.icon}"/></svg>
                        <h3>Nenhum dado em "${escapeHtml(aba.sheetName)}"</h3>
                        <p>Importe um arquivo Excel para começar.</p>
                       </div>`
                    : needsVehicle
                    ? renderPickVehicle()
                    : total === 0
                    ? `<div class="fleet-empty-state">
                        <svg class="si si-3x"><use href="#${aba.icon}"/></svg>
                        <h3>Nenhum registro</h3>
                        <p>${_searchTerm ? 'Nenhum resultado para a busca.' : 'Clique em <strong>Adicionar</strong> para incluir o primeiro registro.'}</p>
                       </div>`
                    : _viewMode === 'cards'
                        ? renderCardsView(key, aba, headers, pageItems, colsToShow)
                        : renderTableView(key, aba, headers, pageItems, colsToShow)
                }

                ${(totalPages > 1 && hasHeaders && total > 0) ? `
                    <div class="fleet-pagination">
                        <button class="btn btn-secondary btn-sm"
                                ${_page === 0 ? 'disabled' : ''}
                                onclick="window.fleetExcelPage(${_page - 1})">‹ Anterior</button>
                        <span>Página <strong>${_page + 1}</strong> de ${totalPages}</span>
                        <button class="btn btn-secondary btn-sm"
                                ${_page >= totalPages - 1 ? 'disabled' : ''}
                                onclick="window.fleetExcelPage(${_page + 1})">Próxima ›</button>
                    </div>
                ` : ''}
            </div>
        </div>
    `;

    const heroHtml = renderHero(aba.sheetKey, headers, filtered);

    if (key === 'viagens') {
        return `
            <div class="fleet-split">
                <div class="fleet-split-main">${heroHtml}${cardHtml}</div>
                <aside class="fleet-split-side card card-elevated" id="fleet-reminders-panel"></aside>
            </div>
        `;
    }
    return heroHtml + cardHtml;
}

// ============================================================
// CARDS VIEW — dispatcher (detecta viagens e usa renderizador próprio)
// ============================================================
function renderCardsView(key, aba, headers, pageItems, colsToShow) {
    // v12.0: lista no estilo do webapp para todos os tipos conhecidos
    if (TYPE_META[aba.sheetKey]) {
        return renderWebappList(key, aba, headers, pageItems);
    }
    return renderGenericCards(key, headers, pageItems, colsToShow);
}

function renderWebappList(key, aba, headers, pageItems) {
    const sheetKey = aba.sheetKey;
    let html = '';
    let lastMonth = null;
    const grouped = dateIndexFor(sheetKey, headers) >= 0;   // abas sem data (ex.: Veículos) não têm títulos de mês

    pageItems.forEach(item => {
        const sum = summarize(sheetKey, headers, item.row);
        const month = monthTitle(sum.date);
        if (grouped && month !== lastMonth) {
            html += `<div class="wl-month">${escapeHtml(month)}</div>`;
            lastMonth = month;
        }
        html += sheetKey === 'checklist'
            ? renderChecklistItem(key, headers, item, sum)
            : renderWebappItem(key, item, sum);
    });

    return `<div class="wl-list${sheetKey === 'percursos' ? ' fleet-road' : ''}">${html}</div>`;
}

function renderWebappItem(key, item, sum) {
    return `
        <div class="wl-item" onclick="window.fleetExcelView('${key}', ${item.origIdx})">
            <i class="wl-ico ${sum.meta.cls}"><svg class="si"><use href="#${sum.meta.icon}"/></svg></i>
            <div class="wl-main">
                <span class="wl-title" title="${escapeHtml(sum.title)}">${escapeHtml(sum.title)}</span>
                <span class="wl-detail">${escapeHtml(sum.detail)}</span>
            </div>
            <div class="wl-side">
                <span class="wl-value">${escapeHtml(sum.value)}</span>
                <span class="wl-date">${escapeHtml(sum.dateText)}</span>
            </div>
            ${opActions(key, item.origIdx)}
        </div>
    `;
}

function renderChecklistItem(key, headers, item, sum) {
    const c = checklistView(headers, item.row);
    const ckey = `${key}:${item.origIdx}`;
    const open = _expandedChk.has(ckey);
    const rows = (open ? c.items : c.items.slice(0, QA_PREVIEW)).map(it => `
        <div class="wl-qa"><span class="wl-qa-q">${escapeHtml(it.q)}</span><span class="wl-qa-a ${it.a ? it.k : 'empty'}">${escapeHtml(it.a || '—')}</span></div>`).join('');
    const toggle = c.items.length > QA_PREVIEW
        ? `<button type="button" class="wl-qa-toggle" onclick="event.stopPropagation();window.fleetExcelToggleChk('${ckey}')">${open ? 'Mostrar menos' : `Ver todas as ${c.items.length} perguntas`}</button>` : '';

    return `
        <div class="wl-item wl-tall" onclick="window.fleetExcelView('${key}', ${item.origIdx})">
            <div class="wl-row-top">
                <i class="wl-ico ${sum.meta.cls}"><svg class="si"><use href="#${sum.meta.icon}"/></svg></i>
                <div class="wl-main">
                    <span class="wl-title">${escapeHtml(sum.title)}</span>
                    <span class="wl-date">${escapeHtml(sum.dateText)}</span>
                </div>
                <div class="wl-side">${c.status ? `<span class="wl-badge ${c.sk}">${escapeHtml(c.status)}</span>` : ''}</div>
                ${opActions(key, item.origIdx)}
            </div>
            ${c.obs ? `<div class="wl-qa-obs">${escapeHtml(c.obs)}</div>` : ''}
            ${rows ? `<div class="wl-qa-list">${rows}</div>` : ''}
            ${toggle}
        </div>
    `;
}

// ============================================================
// ✨ CARDS DE VIAGEM (v11.0)
// ============================================================
function renderViagensGrid(key, headers, pageItems, colsToShow, cols) {
    return `
        <div class="op-list">
            ${pageItems.map(item => renderViagemCard(key, item.row, item.origIdx, headers, colsToShow, cols)).join('')}
        </div>
    `;
}

function renderViagemCard(key, row, realIndex, headers, colsToShow, cols) {
    const pick = (i) => (i >= 0 ? String(row[i] ?? '').trim() : '');
    const origem = pick(cols.origem);
    const destino = pick(cols.destino);
    const km = computeKm(cols, row);

    const data = pick(cols.data) ? formatFieldValue('date', row[cols.data]) : '';
    const titulo = (origem || destino) ? `${origem || '—'} → ${destino || '—'}` : 'Viagem';
    const sub = [data, pick(cols.veiculo), pick(cols.motorista)].filter(Boolean).join(' · ');

    let lado = '';
    if (km.total !== null) {
        lado = `<div class="op-item-value">${formatKm(km.total)}</div>`;
    } else if (km.source === 'invalido') {
        lado = `<div class="op-item-warn" title="Odômetro final menor que o inicial">Odômetro inválido</div>`;
    }

    return `
        <div class="op-item" onclick="window.fleetExcelView('${key}', ${realIndex})">
            <div class="op-item-icon op-icon-viagens"><svg class="si"><use href="#i-route"/></svg></div>
            <div class="op-item-main">
                <div class="op-item-title" title="${escapeHtml(titulo)}">${escapeHtml(titulo)}</div>
                ${sub ? `<div class="op-item-sub">${escapeHtml(sub)}</div>` : ''}
            </div>
            <div class="op-item-side">${lado}</div>
            ${opActions(key, realIndex)}
        </div>
    `;
}

function opActions(key, realIndex) {
    return `
        <div class="op-item-actions" onclick="event.stopPropagation()">
            <button class="op-btn" title="Editar" onclick="window.fleetExcelEdit('${key}', ${realIndex})">
                <svg class="si"><use href="#i-edit"/></svg>
            </button>
            <button class="op-btn op-btn-danger" title="Excluir" onclick="window.fleetExcelDelete('${key}', ${realIndex})">
                <svg class="si"><use href="#i-trash"/></svg>
            </button>
        </div>
    `;
}

// ============================================================
// CARDS GENÉRICOS (demais abas)
// ============================================================
function renderGenericCards(key, headers, pageItems, colsToShow) {
    const icon = (ABAS[key] && ABAS[key].icon) || 'i-file-text';

    return `
        <div class="op-list">
            ${pageItems.map((item) => {
                const row = item.row;
                const fields = colsToShow
                    .map(j => ({
                        header: headers[j],
                        role: detectFieldRole(headers[j], row[j]),
                        raw: String(row[j] ?? '').trim()
                    }))
                    .filter(f => f.raw !== '');

                const primaries = fields.filter(f => f.role === 'primary');
                const dates     = fields.filter(f => f.role === 'date');
                const values    = fields.filter(f => ['value', 'km', 'fuel'].includes(f.role));
                const others    = fields.filter(f => f.role === 'default');

                const titleField = primaries[0] || others[0] || fields[0];
                const titulo = titleField ? formatFieldValue(titleField.role, titleField.raw) : '—';

                const subParts = [];
                if (dates[0]) subParts.push(formatFieldValue('date', dates[0].raw));
                primaries.slice(1, 2).forEach(f => subParts.push(f.raw));
                others.filter(f => f !== titleField).slice(0, 1).forEach(f => subParts.push(f.raw));
                const sub = subParts.map(p => truncateValue(p, 40)).join(' · ');

                const destaque = values[0]
                    ? `<div class="op-item-value">${escapeHtml(formatFieldValue(values[0].role, values[0].raw))}</div>`
                    : '';

                return `
                    <div class="op-item" onclick="window.fleetExcelView('${key}', ${item.origIdx})">
                        <div class="op-item-icon op-icon-${key}"><svg class="si"><use href="#${icon}"/></svg></div>
                        <div class="op-item-main">
                            <div class="op-item-title" title="${escapeHtml(titulo)}">${escapeHtml(truncateValue(titulo, 60))}</div>
                            ${sub ? `<div class="op-item-sub">${escapeHtml(sub)}</div>` : ''}
                        </div>
                        <div class="op-item-side">${destaque}</div>
                        ${opActions(key, item.origIdx)}
                    </div>
                `;
            }).join('')}
        </div>
    `;
}

// ============================================================
// TABLE VIEW
// ============================================================
function renderTableView(key, aba, headers, pageItems, colsToShow) {
    return `
        <div class="frota-table-container">
            <table class="frota-data-table">
                <thead>
                    <tr>
                        ${colsToShow.map(i => `<th>${escapeHtml(headers[i])}</th>`).join('')}
                        <th class="fleet-actions-col">Ações</th>
                    </tr>
                </thead>
                <tbody>
                    ${pageItems.map(item => {
                        const row = item.row;
                        const realIndex = item.origIdx;
                        return `
                            <tr>
                                ${colsToShow.map(j => {
                                    const raw = row[j] ?? '';
                                    const role = detectFieldRole(headers[j], raw);
                                    const display = formatFieldValue(role, raw);
                                    const short = String(display).length > 60
                                        ? String(display).slice(0, 60) + '…'
                                        : display;
                                    return `<td title="${escapeHtml(raw)}">${escapeHtml(short)}</td>`;
                                }).join('')}
                                <td class="fleet-actions-col">
                                    <div class="fleet-row-actions">
                                        <button class="btn btn-primary btn-sm" title="Ver"
                                                onclick="window.fleetExcelView('${key}', ${realIndex})">
                                            <svg class="si"><use href="#i-eye"/></svg>
                                        </button>
                                        <button class="btn btn-warning btn-sm" title="Editar"
                                                onclick="window.fleetExcelEdit('${key}', ${realIndex})">
                                            <svg class="si"><use href="#i-edit"/></svg>
                                        </button>
                                        <button class="btn btn-danger btn-sm" title="Excluir"
                                                onclick="window.fleetExcelDelete('${key}', ${realIndex})">
                                            <svg class="si"><use href="#i-trash"/></svg>
                                        </button>
                                    </div>
                                </td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
        </div>
    `;
}

function focusSearch() {
    const input = document.getElementById('fleet-search-input');
    if (input) {
        input.focus();
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
        showNotification('Pesquisa', 'Importe dados primeiro para habilitar a busca.', 'warning');
    }
}

function toggleColsPanel() {
    _optsOpen = !_optsOpen;
    document.getElementById('fleet-cols-panel')?.classList.toggle('hidden', !_optsOpen);
}

function toggleColumn(abaKey, idx, checked) {
    const aba = ABAS[abaKey]; if (!aba?.sheetKey) return;
    const headers = _data[aba.sheetKey]?.headers || [];
    const all = Array.from({ length: headers.length }, (_, i) => i);
    let cur = getVisibleIdx(aba.sheetKey, headers.length);
    if (cur.length === 0) cur = all.slice();
    if (checked) { if (!cur.includes(idx)) cur.push(idx); }
    else { cur = cur.filter(i => i !== idx); }
    cur.sort((a, b) => a - b);
    _visibleCols[aba.sheetKey] = cur;
    saveVisibleCols();
    renderActivePanel();
    document.getElementById('fleet-cols-panel')?.classList.remove('hidden');
}
function showAllColumns(abaKey) {
    const aba = ABAS[abaKey]; if (!aba?.sheetKey) return;
    const headers = _data[aba.sheetKey]?.headers || [];
    _visibleCols[aba.sheetKey] = Array.from({ length: headers.length }, (_, i) => i);
    saveVisibleCols();
    renderActivePanel();
    document.getElementById('fleet-cols-panel')?.classList.remove('hidden');
}
function hideAllColumns(abaKey) {
    const aba = ABAS[abaKey]; if (!aba?.sheetKey) return;
    _visibleCols[aba.sheetKey] = [0];
    saveVisibleCols();
    renderActivePanel();
    document.getElementById('fleet-cols-panel')?.classList.remove('hidden');
}

function debounceSearch(value) {
    _searchTerm = value || '';
    _page = 0;
    clearTimeout(_searchTimer);
    _searchTimer = setTimeout(() => {
        renderActivePanel();
        const input = document.getElementById('fleet-search-input');
        if (input) {
            input.focus();
            const len = input.value.length;
            try { input.setSelectionRange(len, len); } catch (e) {}
        }
    }, 400);
}
function changePage(p) {
    if (p < 0) return;
    _page = p;
    renderActivePanel();
}

function viewRow(abaKey, index) {
    const aba = ABAS[abaKey];
    const sheetData = _data[aba.sheetKey];
    const row = sheetData?.rows?.[index]; if (!row) return;
    const headers = sheetData.headers || [];
    const title = document.getElementById('fleet-view-title');
    if (title) title.textContent = `Visualizar — ${aba.label}`;
    const content = document.getElementById('fleet-view-content');
    if (content) {
        content.innerHTML = `<div class="fleet-view-grid">` +
            headers.map((h, i) => {
                const role = detectFieldRole(h, row[i]);
                return `
                <div class="fleet-view-item">
                    <div class="fleet-view-label">${escapeHtml(h)}</div>
                    <div class="fleet-view-value">${escapeHtml(formatFieldValue(role, row[i])) || '—'}</div>
                </div>
            `; }).join('') + `</div>`;
    }
    openModalSafe('fleet-view-modal');
}

function editRow(abaKey, index) {
    _editingKey = abaKey;
    _editingIndex = index;
    openCrudModal('editar', abaKey, index);
}
function insertRow(abaKey) {
    _editingKey = abaKey;
    _editingIndex = -1;
    openCrudModal('incluir', abaKey, -1);
}

function openCrudModal(mode, abaKey, index) {
    const aba = ABAS[abaKey];
    const sheetData = _data[aba.sheetKey];
    if (!sheetData) return;
    const headers = sheetData.headers || [];
    if (headers.length === 0) {
        sstAlert('Importe um arquivo primeiro.', 'Aba vazia', 'warning');
        return;
    }
    const row = index >= 0 ? (sheetData.rows[index] || []) : [];
    const title = document.getElementById('fleet-crud-title');
    if (title) title.textContent = mode === 'incluir' ? `Incluir — ${aba.label}` : `Editar — ${aba.label}`;
    const fields = document.getElementById('fleet-crud-fields');
    if (!fields) return;
    fields.innerHTML = headers.map((h, i) => {
        const value = row[i] ?? '';
        const fieldId = `fleet-field-${i}`;
        const role = detectFieldRole(h, value);
        let inputType = 'text';
        if (role === 'date') inputType = 'date';
        if (role === 'km' || role === 'fuel') inputType = 'number';

        let inputValue = value;
        if (role === 'date') {
            const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
            if (m) inputValue = `${m[1]}-${m[2]}-${m[3]}`;
            else {
                const dm = String(value).match(/^(\d{2})\/(\d{2})\/(\d{4})/);
                if (dm) inputValue = `${dm[3]}-${dm[2]}-${dm[1]}`;
            }
        }

        return `<div class="form-group">
            <label for="${fieldId}">${escapeHtml(h)}</label>
            <input type="${inputType}" class="form-control" id="${fieldId}" value="${escapeHtml(inputValue)}">
        </div>`;
    }).join('');
    const form = document.getElementById('fleet-crud-form');
    if (form && !form.dataset.bound) {
        form.dataset.bound = 'true';
        form.addEventListener('submit', handleCrudSubmit);
    }
    if (mode === 'incluir') setupAddForm(aba, headers);
    openModalSafe('fleet-crud-modal');
}

async function handleCrudSubmit(e) {
    e.preventDefault();
    if (!_editingKey) return;
    const aba = ABAS[_editingKey];
    const sheetData = _data[aba.sheetKey];
    const headers = sheetData.headers || [];
    const newRow = headers.map((h, i) => {
        const input = document.getElementById(`fleet-field-${i}`);
        if (!input) return '';
        const role = detectFieldRole(h, input.value);
        if (role === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(input.value)) {
            const [y, m, d] = input.value.split('-');
            return `${d}/${m}/${y}`;
        }
        return input.value;
    });

    if (_editingIndex >= 0) {
        sheetData.rows[_editingIndex] = newRow;
        showNotification('Atualizado', 'Registro atualizado.', 'success');
        addHistory('Frota Edição', '-', `${aba.label} editado`).catch(() => {});
    } else {
        sheetData.rows.push(newRow);
        showNotification('Adicionado', 'Novo registro incluído.', 'success');
        addHistory('Frota Inclusão', '-', `${aba.label} incluído`).catch(() => {});
    }

    await persistSheet(aba.sheetKey);
    closeModalSafe('fleet-crud-modal');
    _editingKey = null;
    _editingIndex = -1;
    renderActivePanel();
}

async function deleteRow(abaKey, index) {
    const aba = ABAS[abaKey];
    const sheetData = _data[aba.sheetKey];
    const row = sheetData?.rows?.[index]; if (!row) return;
    const firstCell = row[0] ?? 'registro';
    const ok = await sstConfirm(`Excluir o registro "${firstCell}" de ${aba.label}?`, 'Confirmar exclusão', 'danger');
    if (!ok) return;

    sheetData.rows.splice(index, 1);
    await persistSheet(aba.sheetKey);
    showNotification('Excluído', 'Registro removido.', 'success');
    addHistory('Frota Exclusão', '-', `${aba.label} removido`).catch(() => {});
    renderActivePanel();
}

function triggerImport() {
    let input = document.getElementById('fleet-file-input');
    if (!input) {
        input = document.createElement('input');
        input.type = 'file';
        input.id = 'fleet-file-input';
        input.accept = '.xlsx,.xls';
        input.hidden = true;
        document.body.appendChild(input);
    }
    input.value = '';
    input.onchange = handleFileImport;
    input.click();
}

async function handleFileImport(e) {
    const file = e.target.files?.[0]; if (!file) return;
    if (typeof window.XLSX === 'undefined') {
        sstAlert('Biblioteca XLSX não carregada. Recarregue a página.', 'Erro', 'danger');
        return;
    }
    try {
        showNotification('Processando', `Lendo "${file.name}"...`, 'info');
        const buffer = await file.arrayBuffer();
        const workbook = window.XLSX.read(buffer, { type: 'array', cellDates: true });
        const newData = {};
        let totalRows = 0;
        const notFound = [];

        for (const [sheetName, cfg] of Object.entries(SHEETS_CONFIG)) {
            let sheet = workbook.Sheets[sheetName];
            if (!sheet) {
                const norm = normalizeName(sheetName);
                const found = workbook.SheetNames.find(n => normalizeName(n) === norm);
                if (found) sheet = workbook.Sheets[found];
            }
            if (!sheet) {
                notFound.push(sheetName);
                newData[cfg.key] = { headers: [], rows: [] };
                continue;
            }
            const parsed = window.XLSX.utils.sheet_to_json(sheet, {
                header: 1, defval: '', raw: false, blankrows: false
            });
            if (parsed.length === 0) {
                newData[cfg.key] = { headers: [], rows: [] };
                continue;
            }
            let headers = parsed[0];
            let rows = parsed.slice(1);
            if (cfg.titleRow) {
                headers = parsed[1] || parsed[0];
                rows = parsed.slice(2);
            }
            headers = headers.map(h => String(h ?? '').trim()).filter(h => h.length > 0);
            rows = rows.map(r => headers.map((_, i) => String(r[i] ?? '').trim()))
                       .filter(r => r.some(c => c !== ''));
            newData[cfg.key] = { headers, rows };
            totalRows += rows.length;
        }

        if (totalRows === 0) {
            sstAlert('Nenhuma linha de dados encontrada.', 'Arquivo vazio', 'warning');
            return;
        }

        _data = newData;
        _visibleCols = {};
        saveVisibleCols();

        await persistAll();

        showNotification('Importado', `${totalRows} registro(s) salvos no banco.`, 'success');
        addHistory('Frota Importação', '-', `${totalRows} registros de ${file.name}`).catch(() => {});

        if (notFound.length > 0) {
            sstAlert(`Abas não encontradas: ${notFound.join(', ')}`, 'Aviso', 'warning');
        }

        const firstWithData = Object.entries(ABAS).find(
            ([k, a]) => a.sheetKey && (newData[a.sheetKey]?.rows?.length || 0) > 0
        );
        if (firstWithData) _activeAba = firstWithData[0];
        renderActivePanel();
    } catch (err) {
        console.error('[FleetExcel] Import error:', err);
        sstAlert(`Erro ao importar: ${err.message}`, 'Falha', 'danger');
    } finally {
        e.target.value = '';
    }
}

function normalizeName(name) {
    return String(name)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, '')
        .toLowerCase();
}

async function exportFleetExcel() {
    const total = Object.values(_data).reduce((s, d) => s + (d?.rows?.length || 0), 0);
    if (total === 0) {
        sstAlert('Não há dados para exportar.', 'Vazio', 'warning');
        return;
    }
    if (typeof window.XLSX === 'undefined') {
        sstAlert('Biblioteca XLSX não carregada.', 'Erro', 'danger');
        return;
    }
    try {
        const wb = window.XLSX.utils.book_new();
        for (const [sheetName, cfg] of Object.entries(SHEETS_CONFIG)) {
            const sd = _data[cfg.key];
            if (!sd || !sd.headers?.length) continue;
            const aoa = [sd.headers, ...sd.rows];
            const ws = window.XLSX.utils.aoa_to_sheet(aoa);
            window.XLSX.utils.book_append_sheet(wb, ws, sheetName.substring(0, 31));
        }
        const fileName = `frota_ssot_${new Date().toISOString().slice(0, 10)}.xlsx`;
        window.XLSX.writeFile(wb, fileName);
        showNotification('Exportado', fileName, 'success');
        addHistory('Frota Exportação', '-', fileName).catch(() => {});
    } catch (err) {
        sstAlert(`Erro ao exportar: ${err.message}`, 'Erro', 'danger');
    }
}

async function resetFleetExcel() {
    const ok = await sstConfirm(
        'Zerar TODOS os dados da frota NO BANCO? Esta ação é sincronizada com todos os dispositivos e não pode ser desfeita.',
        'Zerar dados da frota',
        'danger'
    );
    if (!ok) return;

    _data = {};
    _visibleCols = {};
    _activeAba = 'viagens';
    _searchTerm = '';
    _page = 0;
    _sortCol = -1;
    _sortDir = 1;
    try { localStorage.removeItem(COLS_KEY); } catch (e) {}

    if (_db) {
        try { await remove(ref(_db, FLEET_DB)); } catch (e) {}
    }

    showNotification('Zerado', 'Dados da frota removidos do banco.', 'success');
    addHistory('Frota Reset', '-', 'Dados zerados').catch(() => {});
    renderActivePanel();
}

Object.defineProperty(window, '_fleetDataForCharts', {
    get: () => _data,
    configurable: true
});