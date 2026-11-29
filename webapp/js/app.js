// ============================================================
// SSOT Mobile - app.js
// ============================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, onValue, update } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import {
    getAuth, signInWithEmailAndPassword, signInWithPopup, signInWithRedirect, getRedirectResult,
    GoogleAuthProvider, onAuthStateChanged, signOut, updatePassword
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { initializeAppCheck, ReCaptchaV3Provider } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app-check.js";
import { firebaseConfig, RECAPTCHA_SITE_KEY } from './firebase-config.js';

const app = initializeApp(firebaseConfig);

// App Check: o token de DEBUG só é ativado em ambiente local.
// (No celular ele gerava um token novo não cadastrado e o banco recusava a leitura.)
try {
    if (['localhost', '127.0.0.1'].includes(location.hostname)) self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    initializeAppCheck(app, { provider: new ReCaptchaV3Provider(RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: true });
} catch (e) { console.error('[AppCheck]', e); }

const db = getDatabase(app);
const auth = getAuth(app);

// ============ ESTADO ============
let currentUser = null;
let appStarted = false;
let unsubscribers = [];
let currentVehicleId = 'all';
let currentFilter = 'all';
let vehicles = [];
let records = { abastecimentos: [], checklists: [], percursos: [], servicos: [] };
const loaded = { veiculos: false, abastecimentos: false, checklists: false, percursos: false, servicos: false };

const NODES = {
    abastecimentos: 'fleet/abastecimentos',
    checklists: 'fleet/checklist',
    servicos: 'fleet/servicos',
    percursos: 'fleet/percursos'
};
const ACTION_TO_TYPE = { abastecimento: 'abastecimentos', percurso: 'percursos', servico: 'servicos', checklist: 'checklists' };

const TYPE_META = {
    abastecimentos: { label: 'Abastecimento', emoji: '⛽', cls: 'ico-fuel' },
    percursos:      { label: 'Percurso',      emoji: '📍', cls: 'ico-route' },
    servicos:       { label: 'Serviço',       emoji: '🔧', cls: 'ico-service' },
    checklists:     { label: 'Checklist',     emoji: '✅', cls: 'ico-check' }
};

// Campos do formulário de adição (keys = nomes possíveis da coluna no banco)
const FIELDS = {
    abastecimentos: [
        { label: 'Data', type: 'date', keys: ['data', 'date', 'dia'], def: 'today', req: true, half: true },
        { label: 'Hora', type: 'time', keys: ['hora', 'time'], def: 'now', half: true },
        { label: 'Veículo', type: 'vehicle', keys: ['veiculo', 'placa'], req: true },
        { label: 'Odômetro (km)', type: 'number', keys: ['odometro', 'km'], half: true },
        { label: 'Litros', type: 'number', step: '0.01', keys: ['litros'], req: true, half: true },
        { label: 'Valor total (R$)', type: 'number', step: '0.01', keys: ['valor'], req: true, half: true },
        { label: 'Combustível', type: 'text', keys: ['combustivel'], half: true }
    ],
    percursos: [
        { label: 'Data', type: 'date', keys: ['data', 'date', 'dia'], def: 'today', req: true, half: true },
        { label: 'Hora', type: 'time', keys: ['hora', 'time'], def: 'now', half: true },
        { label: 'Veículo', type: 'vehicle', keys: ['veiculo', 'placa'], req: true },
        { label: 'Origem', type: 'text', keys: ['origem'], req: true },
        { label: 'Destino', type: 'text', keys: ['destino'], req: true },
        { label: 'KM', type: 'number', step: '0.1', keys: ['km'], req: true }
    ],
    servicos: [
        { label: 'Data', type: 'date', keys: ['data', 'date', 'dia'], def: 'today', req: true, half: true },
        { label: 'Hora', type: 'time', keys: ['hora', 'time'], def: 'now', half: true },
        { label: 'Veículo', type: 'vehicle', keys: ['veiculo', 'placa'], req: true },
        { label: 'Descrição', type: 'text', keys: ['descricao', 'servico'], req: true },
        { label: 'Valor (R$)', type: 'number', step: '0.01', keys: ['valor'] }
    ],
    checklists: [
        { label: 'Data', type: 'date', keys: ['data', 'date', 'dia'], def: 'today', req: true, half: true },
        { label: 'Hora', type: 'time', keys: ['hora', 'time'], def: 'now', half: true },
        { label: 'Veículo', type: 'vehicle', keys: ['veiculo', 'placa'], req: true },
        { label: 'Status', type: 'select', options: ['OK', 'Atenção', 'Problema'], keys: ['status'], req: true },
        { label: 'Observação', type: 'textarea', keys: ['observacao', 'obs'] }
    ]
};

// ============ UTILITÁRIOS ============
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function toArray(x) {
    if (x == null) return [];
    if (Array.isArray(x)) return x;
    if (typeof x === 'object') return Object.keys(x).sort((a, b) => a - b).map(k => x[k]);
    return [];
}

function colIndex(headers, keys) {
    if (!headers || !headers.length) return -1;
    const h = headers.map(norm);
    for (const k of keys) { const i = h.indexOf(k); if (i !== -1) return i; }
    for (const k of keys) { const i = h.findIndex(x => x.includes(k)); if (i !== -1) return i; }
    return -1;
}
const cell = (r, keys) => { const i = colIndex(r.headers, keys); return i === -1 ? '' : String(r.rowData[i] ?? '').trim(); };

function num(v) {
    if (typeof v === 'number') return v;
    let s = String(v ?? '').replace(/[^\d,.\-]/g, '');
    if (!s) return 0;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    const n = parseFloat(s);
    return isNaN(n) ? 0 : n;
}
const brl = (n) => 'R$ ' + (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dec = (n, d = 1) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: d });

function parseDate(d, t) {
    d = String(d || '').trim();
    if (!d) return 0;
    let y, m, day;
    let mt = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (mt) { y = +mt[1]; m = +mt[2]; day = +mt[3]; }
    else if ((mt = d.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/))) { day = +mt[1]; m = +mt[2]; y = +mt[3]; if (y < 100) y += 2000; }
    else { const x = new Date(d).getTime(); return isNaN(x) ? 0 : x; }
    const [hh, mm] = String(t || '00:00').split(':').map(n => parseInt(n) || 0);
    return new Date(y, m - 1, day, hh, mm).getTime();
}
const fmtDate = (ts, raw) => ts ? new Date(ts).toLocaleDateString('pt-BR') : (raw || 'Sem data');
const monthLabel = (ts) => ts ? new Date(ts).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : 'Sem data';
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

let toastTimer;
function toast(msg, kind = '') {
    const t = $('toast');
    t.textContent = msg; t.className = 'toast ' + kind;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2800);
}

function showSyncError(msg) {
    const el = $('sync-error');
    el.textContent = msg; el.classList.remove('hidden');
    $('global-loading').classList.add('hidden');
}

// ============ AUTENTICAÇÃO ============
onAuthStateChanged(auth, (user) => {
    if (user) {
        currentUser = user;
        $('login-screen').classList.add('hidden');
        $('app-screen').classList.remove('hidden');
        $('config-user-info').innerHTML =
            `<strong>${esc(user.displayName || 'Usuário')}</strong><br><span style="color:var(--text-muted)">${esc(user.email || '')}</span>`;
        iniciarApp();
    } else {
        currentUser = null;
        unsubscribers.forEach(u => { try { u(); } catch (e) {} });
        unsubscribers = [];
        appStarted = false;
        $('login-screen').classList.remove('hidden');
        $('app-screen').classList.add('hidden');
    }
});

function loginError(msg) {
    const el = $('login-error');
    el.textContent = msg; el.classList.remove('hidden');
}

$('login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = $('login-btn');
    btn.textContent = 'Entrando...'; btn.disabled = true;
    $('login-error').classList.add('hidden');
    signInWithEmailAndPassword(auth, $('login-email').value.trim(), $('login-password').value)
        .catch((err) => {
            loginError(err.code === 'auth/too-many-requests' ? 'Muitas tentativas. Tente mais tarde.'
                : err.code === 'auth/network-request-failed' ? 'Sem conexão com a internet.'
                : 'E-mail ou senha incorretos.');
        })
        .finally(() => { btn.textContent = 'Entrar'; btn.disabled = false; });
});

$('google-login-btn').addEventListener('click', () => {
    const provider = new GoogleAuthProvider();
    $('login-error').classList.add('hidden');
    signInWithPopup(auth, provider).catch((err) => {
        // Em celulares o popup costuma ser bloqueado: usa redirecionamento
        if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(err.code)) {
            signInWithRedirect(auth, provider);
        } else if (err.code !== 'auth/popup-closed-by-user') {
            loginError('Erro ao entrar com Google: ' + err.message);
        }
    });
});
getRedirectResult(auth).catch((err) => { if (err && err.code) loginError('Erro ao entrar com Google: ' + err.message); });

$('logout-btn').addEventListener('click', () => signOut(auth));
$('config-logout').addEventListener('click', () => signOut(auth));

// ============ INICIAR ============
function iniciarApp() {
    if (appStarted) return;
    appStarted = true;
    $('global-loading').classList.remove('hidden');
    $('sync-error').classList.add('hidden');
    try { const v = localStorage.getItem('ssot_vehicle'); if (v) currentVehicleId = v; } catch (e) {}
    setupNavegacao();
    setupActionSheet();
    setupModal();
    setupConfiguracoes();
    renderFilterChips();
    carregarVeiculos();
    carregarRegistros();
}

function onDbError(what) {
    return (err) => {
        console.error('[DB]', what, err);
        const denied = /permission|denied|PERMISSION/i.test(err.message || err.code || '');
        showSyncError(denied
            ? `Sem permissão para ler "${what}". Verifique as regras do banco e o App Check (domínio no reCAPTCHA).`
            : `Falha ao carregar "${what}": ${err.message}`);
    };
}

// ============ VEÍCULOS ============
function carregarVeiculos() {
    const unsub = onValue(ref(db, 'fleet/veiculos'), (snap) => {
        const data = snap.val();
        vehicles = [];
        if (data && data.headers && data.rows) {
            const h = toArray(data.headers);
            const iPlaca = colIndex(h, ['placa']);
            const iNome = colIndex(h, ['modelo', 'apelido', 'marca', 'veiculo']);
            vehicles = toArray(data.rows).map((row, i) => {
                row = toArray(row);
                const placa = iPlaca !== -1 ? String(row[iPlaca] ?? '') : '';
                const nome = iNome !== -1 ? String(row[iNome] ?? '') : '';
                return { id: placa || nome || `ID-${i}`, placa: placa || '—', nome: nome || placa || 'Sem nome' };
            }).filter(v => v.id);
        } else if (data && typeof data === 'object') {
            vehicles = Object.entries(data).map(([id, v]) => ({
                id: String(v.placa || id), placa: String(v.placa || id), nome: String(v.modelo || v.apelido || v.placa || 'Sem nome')
            }));
        }
        vehicles.sort((a, b) => a.nome.localeCompare(b.nome));
        if (currentVehicleId !== 'all' && !vehicles.some(v => v.id === currentVehicleId)) currentVehicleId = 'all';
        loaded.veiculos = true;
        renderVehicleBar();
        renderAll();
    }, onDbError('veículos'));
    unsubscribers.push(unsub);
}

function renderVehicleBar() {
    const bar = $('vehicle-bar');
    const card = (id, nome, placa) => `
        <button class="vehicle-card ${currentVehicleId === id ? 'active' : ''}" data-vehicle="${esc(id)}">
            <span class="v-name">${esc(nome)}</span><span class="v-plate">${esc(placa)}</span>
        </button>`;
    bar.innerHTML = card('all', 'Todos', 'Frota') + vehicles.map(v => card(v.id, v.nome, v.placa)).join('');
    bar.querySelectorAll('.vehicle-card').forEach(b => b.onclick = () => {
        currentVehicleId = b.dataset.vehicle;
        try { localStorage.setItem('ssot_vehicle', currentVehicleId); } catch (e) {}
        renderVehicleBar();
        renderAll();
    });
}

// ============ REGISTROS ============
function carregarRegistros() {
    Object.entries(NODES).forEach(([tipo, node]) => {
        const unsub = onValue(ref(db, node), (snap) => {
            const data = snap.val();
            records[tipo] = [];
            if (data) {
                if (data.headers && data.rows) {
                    const headers = toArray(data.headers).map(h => String(h ?? ''));
                    records[tipo] = toArray(data.rows).map((row, index) => {
                        row = toArray(row);
                        const rowData = headers.map((_, i) => row[i] ?? '');
                        return buildRecord(tipo, index, headers, rowData);
                    });
                }
            }
            loaded[tipo] = true;
            renderAll();
        }, onDbError(TYPE_META[tipo].label));
        unsubscribers.push(unsub);
    });
}

function buildRecord(tipo, index, headers, rowData) {
    const r = { _id: index, _type: tipo, headers, rowData };
    r.vehicleRaw = cell(r, ['veiculo', 'placa']);
    r.date = cell(r, ['data', 'date', 'dia']);
    r.time = cell(r, ['hora', 'time']);
    r.ts = parseDate(r.date, r.time);
    return r;
}

function findVehicle(raw) {
    const k = norm(raw);
    return vehicles.find(v => norm(v.id) === k || norm(v.placa) === k || norm(v.nome) === k);
}
function matchesVehicle(r) {
    if (currentVehicleId === 'all') return true;
    const v = findVehicle(r.vehicleRaw);
    return v ? v.id === currentVehicleId : norm(r.vehicleRaw) === norm(currentVehicleId);
}

// ============ RENDERIZAÇÃO ============
function renderAll() {
    const ready = Object.values(loaded).every(Boolean);
    if (ready) $('global-loading').classList.add('hidden');
    renderSummary();
    renderList('historico', currentFilter === 'all' ? null : currentFilter);
    renderList('checklist', 'checklists');
    renderList('abastecimentos', 'abastecimentos');
}

function renderSummary() {
    const f = (t) => records[t].filter(matchesVehicle);
    const abast = f('abastecimentos'), serv = f('servicos'), perc = f('percursos');

    const litros = abast.reduce((s, r) => s + num(cell(r, ['litros'])), 0);
    const gastoComb = abast.reduce((s, r) => s + num(cell(r, ['valor'])), 0);
    const gastoServ = serv.reduce((s, r) => s + num(cell(r, ['valor'])), 0);
    const kmPerc = perc.reduce((s, r) => s + num(cell(r, ['km'])), 0);

    // Consumo médio (km/l) pelo odômetro dos abastecimentos de um único veículo
    let consumo = null;
    if (currentVehicleId !== 'all') {
        const pts = abast.map(r => ({ ts: r.ts, km: num(cell(r, ['odometro'])), l: num(cell(r, ['litros'])) }))
            .filter(p => p.km > 0 && p.l > 0).sort((a, b) => a.ts - b.ts);
        if (pts.length >= 2) {
            const dist = pts[pts.length - 1].km - pts[0].km;
            const lit = pts.slice(1).reduce((s, p) => s + p.l, 0);
            if (dist > 0 && lit > 0) consumo = dist / lit;
        }
    }

    const stat = (l, v) => `<div class="stat"><div class="stat-label">${l}</div><div class="stat-value">${v}</div></div>`;
    $('summary').innerHTML =
        stat('Gasto total', brl(gastoComb + gastoServ)) +
        stat('Combustível', `${dec(litros, 1)} L`) +
        stat(consumo !== null ? 'Consumo médio' : 'KM em percursos', consumo !== null ? `${dec(consumo, 1)} km/l` : `${dec(kmPerc, 1)} km`) +
        stat('Registros', dec(abast.length + serv.length + perc.length + f('checklists').length, 0));
}

function renderFilterChips() {
    const opts = [['all', 'Todos'], ['abastecimentos', '⛽ Abastec.'], ['percursos', '📍 Percursos'], ['servicos', '🔧 Serviços'], ['checklists', '✅ Checklists']];
    const box = $('filter-chips');
    box.innerHTML = opts.map(([k, l]) => `<button class="chip ${currentFilter === k ? 'active' : ''}" data-filter="${k}">${l}</button>`).join('');
    box.querySelectorAll('.chip').forEach(b => b.onclick = () => { currentFilter = b.dataset.filter; renderFilterChips(); renderAll(); });
}

function recordSummary(r) {
    switch (r._type) {
        case 'percursos': {
            const o = cell(r, ['origem']) || '?', d = cell(r, ['destino']) || '?';
            const km = cell(r, ['km']);
            return { detail: `${o} → ${d}`, value: km ? `${dec(num(km), 1)} km` : '' };
        }
        case 'abastecimentos': {
            const l = cell(r, ['litros']), v = cell(r, ['valor']);
            return { detail: l ? `${dec(num(l), 2)} litros` + (cell(r, ['combustivel']) ? ' • ' + cell(r, ['combustivel']) : '') : 'Abastecimento', value: v ? brl(num(v)) : '' };
        }
        case 'checklists':
            return { detail: cell(r, ['observacao', 'obs']) || 'Sem observações', value: cell(r, ['status']) || 'OK' };
        default: {
            const v = cell(r, ['valor']);
            return { detail: cell(r, ['descricao', 'servico']) || 'Serviço', value: v ? brl(num(v)) : '' };
        }
    }
}

function renderList(containerId, tipo) {
    const container = $('list-' + containerId);
    if (!container) return;

    let list = tipo ? [...records[tipo]] : Object.values(records).flat();
    list = list.filter(matchesVehicle).sort((a, b) => b.ts - a.ts);

    if (!list.length) {
        container.innerHTML = '<p class="empty-msg">Nenhum registro encontrado.<br>Toque em <strong>+</strong> para adicionar.</p>';
        return;
    }

    let html = '', lastMonth = '';
    for (const r of list) {
        const m = monthLabel(r.ts);
        if (m !== lastMonth) { html += `<div class="month-title">${esc(m)}</div>`; lastMonth = m; }
        const meta = TYPE_META[r._type];
        const v = findVehicle(r.vehicleRaw);
        const vName = v ? v.nome : (r.vehicleRaw || 'Sem veículo');
        const s = recordSummary(r);
        html += `
            <div class="list-item" data-type="${r._type}" data-id="${r._id}">
                <i class="ico ${meta.cls}">${meta.emoji}</i>
                <div class="item-main">
                    <span class="item-title">${esc(meta.label)} • ${esc(vName)}</span>
                    <span class="item-detail">${esc(s.detail)}</span>
                </div>
                <div class="item-side">
                    <span class="item-value">${esc(s.value)}</span>
                    <span class="item-date">${esc(fmtDate(r.ts, r.date))}${r.time ? ' ' + esc(r.time) : ''}</span>
                </div>
            </div>`;
    }
    container.innerHTML = html;
    container.querySelectorAll('.list-item').forEach(el => el.onclick = () => abrirEdicao(el.dataset.type, +el.dataset.id));
}

// ============ FOLHA DE AÇÕES ============
function setupActionSheet() {
    const sheet = $('action-sheet');
    $('fab-add').onclick = () => sheet.classList.remove('hidden');
    sheet.querySelector('.action-sheet-overlay').onclick = () => sheet.classList.add('hidden');
    $('action-cancel').onclick = () => sheet.classList.add('hidden');
    sheet.querySelectorAll('.action-item').forEach(btn => btn.onclick = () => {
        sheet.classList.add('hidden');
        abrirAdicao(ACTION_TO_TYPE[btn.dataset.action]);
    });
}

// ============ MODAL ============
let modalType = '';
let editingIndex = -1;

function closeModal() { $('dynamic-modal').classList.add('hidden'); }

function setupModal() {
    $('modal-close').onclick = closeModal;
    $('modal-cancel').onclick = closeModal;
    $('dynamic-modal').addEventListener('click', (e) => { if (e.target.id === 'dynamic-modal') closeModal(); });
    $('dynamic-form').onsubmit = (e) => { e.preventDefault(); salvar(); };
    $('modal-delete-btn').onclick = excluir;
}

function fieldHtml(f, idx, value) {
    const common = `class="dynamic-input" data-field="${idx}" ${f.req ? 'required' : ''}`;
    let input;
    if (f.type === 'vehicle') {
        const opts = vehicles.map(v => `<option value="${esc(v.placa !== '—' ? v.placa : v.id)}" ${value && (norm(value) === norm(v.placa) || norm(value) === norm(v.id) || norm(value) === norm(v.nome)) ? 'selected' : ''}>${esc(v.nome)} (${esc(v.placa)})</option>`).join('');
        input = `<select ${common}>${opts || '<option value="">Nenhum veículo cadastrado</option>'}</select>`;
    } else if (f.type === 'select') {
        input = `<select ${common}>${f.options.map(o => `<option ${norm(o) === norm(value) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    } else if (f.type === 'textarea') {
        input = `<textarea ${common} rows="3">${esc(value)}</textarea>`;
    } else {
        input = `<input type="${f.type}" ${f.step ? `step="${f.step}"` : ''} ${f.type === 'number' ? 'inputmode="decimal"' : ''} value="${esc(value)}" ${common}>`;
    }
    return `<div class="form-group ${f.half ? 'half' : ''}"><label>${esc(f.label)}</label>${input}</div>`;
}

function abrirAdicao(tipo) {
    modalType = tipo; editingIndex = -1;
    $('modal-title').textContent = 'Novo ' + TYPE_META[tipo].label.toLowerCase();
    $('modal-delete-btn').classList.add('hidden');

    const selected = vehicles.find(v => v.id === currentVehicleId);
    $('modal-fields').innerHTML = FIELDS[tipo].map((f, i) => {
        let val = '';
        if (f.def === 'today') val = todayISO();
        if (f.def === 'now') val = nowHM();
        if (f.type === 'vehicle' && selected) val = selected.placa !== '—' ? selected.placa : selected.id;
        return fieldHtml(f, i, val);
    }).join('');
    $('dynamic-modal').classList.remove('hidden');
}

function abrirEdicao(tipo, index) {
    const r = records[tipo].find(x => x._id === index);
    if (!r) return;
    modalType = tipo; editingIndex = index;
    $('modal-title').textContent = 'Editar ' + TYPE_META[tipo].label.toLowerCase();
    $('modal-delete-btn').classList.remove('hidden');

    $('modal-fields').innerHTML = r.headers.map((h, i) => {
        const hn = norm(h);
        let type = 'text';
        if (['data', 'date', 'dia'].includes(hn)) type = 'date';
        else if (['hora', 'time'].includes(hn)) type = 'time';
        const raw = String(r.rowData[i] ?? '');
        // converte dd/mm/aaaa -> aaaa-mm-dd para o campo de data
        let val = raw;
        if (type === 'date') { const ts = parseDate(raw); val = ts ? (() => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })() : ''; }
        return `<div class="form-group ${type !== 'text' ? 'half' : ''}"><label>${esc(h)}</label>
            <input type="${type}" class="dynamic-input" data-col="${i}" value="${esc(val)}"></div>`;
    }).join('');
    $('dynamic-modal').classList.remove('hidden');
}

// ============ SALVAR / EXCLUIR ============
function writeNode(tipo, headers, rows) {
    return update(ref(db, NODES[tipo]), { headers, rows });
}

async function salvar() {
    const btn = $('modal-save-btn');
    btn.textContent = 'Salvando...'; btn.disabled = true;
    try {
        const tipo = modalType;
        const current = records[tipo];
        let headers = current.length ? [...current[0].headers] : [];
        const rows = current.map(r => [...r.rowData]);
        const inputs = [...document.querySelectorAll('#modal-fields .dynamic-input')];

        if (editingIndex === -1) {
            const defs = FIELDS[tipo];
            if (!headers.length) headers = defs.map(f => f.label);
            const row = headers.map(() => '');
            inputs.forEach(inp => {
                const f = defs[+inp.dataset.field];
                let i = colIndex(headers, f.keys);
                if (i === -1) { headers.push(f.label); rows.forEach(r => r.push('')); row.push(''); i = headers.length - 1; }
                row[i] = inp.value;
            });
            rows.push(row);
        } else {
            const row = [...rows[editingIndex]];
            inputs.forEach(inp => { row[+inp.dataset.col] = inp.value; });
            rows[editingIndex] = row;
        }

        await writeNode(tipo, headers, rows);
        closeModal();
        toast('Salvo com sucesso!', 'success');
    } catch (err) {
        console.error(err);
        toast('Erro ao salvar: ' + (err.message || err), 'error');
    } finally {
        btn.textContent = 'Salvar'; btn.disabled = false;
    }
}

async function excluir() {
    if (editingIndex < 0) return;
    if (!confirm('Excluir este registro?')) return;
    try {
        const current = records[modalType];
        const headers = [...current[0].headers];
        const rows = current.filter(r => r._id !== editingIndex).map(r => [...r.rowData]);
        await writeNode(modalType, headers, rows);
        closeModal();
        toast('Registro excluído.', 'success');
    } catch (err) {
        console.error(err);
        toast('Erro ao excluir: ' + (err.message || err), 'error');
    }
}

// ============ NAVEGAÇÃO / CONFIG ============
function setupNavegacao() {
    document.querySelectorAll('.nav-item[data-tab]').forEach(btn => {
        btn.onclick = () => {
            document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
            $('tab-' + btn.dataset.tab).classList.add('active');
            window.scrollTo({ top: 0 });
        };
    });
}

function setupConfiguracoes() {
    const btn = $('btn-change-password'), msg = $('password-msg');
    btn.onclick = () => {
        const pass = $('new-password').value;
        msg.style.color = 'var(--danger)';
        if (pass.length < 6) { msg.textContent = 'Mínimo 6 caracteres.'; return; }
        btn.textContent = 'Atualizando...'; btn.disabled = true;
        updatePassword(currentUser, pass)
            .then(() => { msg.textContent = 'Senha atualizada!'; msg.style.color = 'var(--success)'; $('new-password').value = ''; })
            .catch(err => {
                msg.textContent = err.code === 'auth/requires-recent-login'
                    ? 'Por segurança, saia e entre novamente antes de trocar a senha.'
                    : 'Erro: ' + err.message;
            })
            .finally(() => { btn.textContent = 'Atualizar senha'; btn.disabled = false; });
    };
}

// ============ SERVICE WORKER ============
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
