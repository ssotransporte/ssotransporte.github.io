import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, onValue, update, get } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import {
    getAuth, signInWithEmailAndPassword, signInWithPopup, signInWithRedirect, getRedirectResult,
    GoogleAuthProvider, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { initializeAppCheck, ReCaptchaV3Provider } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app-check.js";
import { firebaseConfig, RECAPTCHA_SITE_KEY } from './firebase-config.js';

const app = initializeApp(firebaseConfig);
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
let vehicles = [];
let records = { abastecimentos: [], checklists: [], percursos: [], servicos: [] };
const loaded = { veiculos: false, abastecimentos: false, checklists: false, percursos: false, servicos: false };
let activeTab = 'historico';
let dirty = true;
let lastSync = null;

const APP_VERSION = '1.2';
const URL_REQUERIMENTO = 'https://ssotransporte.github.io/requerimento.html';

const ICONS = {
    fuel: '<svg viewBox="0 0 24 24"><path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16"/><path d="M3 21h12"/><path d="M7 9h4"/><path d="M14 8h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V9l-3-3"/></svg>',
    route: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
    service: '<svg viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
    check: '<svg viewBox="0 0 24 24"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/></svg>',
    palette: '<svg viewBox="0 0 24 24"><circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 1 0 0 20 2 2 0 0 0 2-2v-.5a2 2 0 0 1 2-2h1.5A4.5 4.5 0 0 0 22 11.5C22 6 17.5 2 12 2z"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.5 15a9 9 0 1 1-2.1-9.4L23 10"/></svg>'
};

let prefs = { 
    theme: 'light', compact: false, 
    showAbast: true, showPerc: true, showServ: true, showCheck: true 
};
try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem('ssot_prefs') || '{}') }; } catch (e) {}
function savePrefs() { try { localStorage.setItem('ssot_prefs', JSON.stringify(prefs)); } catch (e) {} }

const NODES = {
    abastecimentos: 'fleet/abastecimentos',
    checklists: 'fleet/checklist',
    servicos: 'fleet/servicos',
    percursos: 'fleet/percursos'
};
const ACTION_TO_TYPE = { abastecimento: 'abastecimentos', percurso: 'percursos', servico: 'servicos', checklist: 'checklists' };
const TYPE_META = {
    abastecimentos: { label: 'Abastecimento', icon: 'fuel', cls: 'ico-fuel' },
    percursos:      { label: 'Percurso',      icon: 'route', cls: 'ico-route' },
    servicos:       { label: 'Serviço',       icon: 'service', cls: 'ico-service' },
    checklists:     { label: 'Checklist',     icon: 'check', cls: 'ico-check' }
};

// Configuração dos campos do formulário
const FIELDS = {
    abastecimentos: [
        { label: 'Data', type: 'date', keys: ['data', 'date'], def: 'today', req: true, half: true },
        { label: 'Hora', type: 'time', keys: ['hora', 'time'], def: 'now', half: true },
        { label: 'Veículo', type: 'vehicle', keys: ['veiculo', 'placa'], req: true },
        { label: 'Odômetro (km)', type: 'number', keys: ['odometro', 'km'], half: true },
        { label: 'Litros', type: 'number', step: '0.01', keys: ['litros'], req: true, half: true },
        { label: 'Valor total (R$)', type: 'number', step: '0.01', keys: ['valor'], req: true, half: true }
    ],
    percursos: [
        { label: 'Data', type: 'date', keys: ['data', 'date'], def: 'today', req: true, half: true },
        { label: 'Hora', type: 'time', keys: ['hora', 'time'], def: 'now', half: true },
        { label: 'Veículo', type: 'vehicle', keys: ['veiculo', 'placa'], req: true },
        { label: 'Origem', type: 'text', keys: ['origem'], req: true },
        { label: 'Destino', type: 'text', keys: ['destino'], req: true },
        { label: 'Odômetro Inicial', type: 'number', step: '0.1', keys: ['odometro_inicial', 'km_ini'], req: true, half: true },
        { label: 'Odômetro Final', type: 'number', step: '0.1', keys: ['odometro_final', 'km_fim'], req: true, half: true },
        { label: 'KM Rodados', type: 'number', step: '0.1', keys: ['km'], req: true, readOnly: true }
    ],
    servicos: [
        { label: 'Data', type: 'date', keys: ['data', 'date'], def: 'today', req: true, half: true },
        { label: 'Hora', type: 'time', keys: ['hora', 'time'], def: 'now', half: true },
        { label: 'Veículo', type: 'vehicle', keys: ['veiculo', 'placa'], req: true },
        { label: 'Descrição', type: 'text', keys: ['descricao', 'servico'], req: true },
        { label: 'Valor (R$)', type: 'number', step: '0.01', keys: ['valor'] }
    ],
    checklists: [
        { label: 'Data', type: 'date', keys: ['data', 'date'], def: 'today', req: true, half: true },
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
const alnum = (s) => norm(s).replace(/[^a-z0-9]/g, '');

function fillIcons() { document.querySelectorAll('[data-icon]').forEach(el => { if (!el.firstChild) el.innerHTML = ICONS[el.dataset.icon] || ''; }); }

// Abreviação do nome do veículo (MOBI LIKE -> MOBI, XSARA PICASSO -> PICASSO)
function formatVehicleName(name) {
    if (!name || name === 'Sem nome' || name === 'Todos') return name;
    const words = name.trim().split(/\s+/);
    if (words.length === 1) return name;
    // Remove sufixos comuns ou pega a palavra mais representativa
    const ignore = ['LIKE', 'CROSS', 'WAY', 'ACTIVE', 'DRIVE'];
    const filtered = words.filter(w => !ignore.includes(w.toUpperCase()));
    if (filtered.length > 1 && filtered[0].toUpperCase() === 'XSARA') return filtered[1]; 
    return filtered[0];
}

function applyPrefs() {
    let t = prefs.theme;
    if (t === 'auto') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    document.body.classList.toggle('compact', !!prefs.compact);
}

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
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    return parseFloat(s) || 0;
}
const brl = (n) => 'R$ ' + (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dec = (n, d = 1) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: d });

function parseDate(d, t) {
    d = String(d || '').trim();
    if (!d) return 0;
    let y, m, day, mt;
    if ((mt = d.match(/^(\d{4})-(\d{2})-(\d{2})/))) { y = +mt[1]; m = +mt[2]; day = +mt[3]; }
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

// ============ AUTENTICAÇÃO RESTRITA (Admin/Setor) ============
let authToken = 0;
function loginMsg(msg, info = false) {
    const el = $('login-error');
    el.textContent = msg; el.classList.toggle('info', info); el.classList.remove('hidden');
}

// Verifica no banco de dados se o usuário é admin/setor
async function checkUserRole(user) {
    try {
        const snap = await get(ref(db, 'users/' + user.uid));
        if (snap.exists()) {
            const data = snap.val();
            if (data.role === 'admin' || data.role === 'setor' || data.role === 'administrador') {
                return { ok: true, role: data.role };
            }
        }
        // Se não achar pelo UID, tenta pelo email (padrão SSOT)
        const usersSnap = await get(ref(db, 'users'));
        if (usersSnap.exists()) {
            const users = usersSnap.val();
            for (const key in users) {
                if (users[key].email && norm(users[key].email) === norm(user.email)) {
                    if (users[key].role === 'admin' || users[key].role === 'setor' || users[key].role === 'administrador') {
                        return { ok: true, role: users[key].role };
                    }
                }
            }
        }
        return { ok: false };
    } catch (e) {
        console.error(e);
        return { ok: false, error: true };
    }
}

onAuthStateChanged(auth, async (user) => {
    const my = ++authToken;
    if (!user) { endSession(); return; }

    $('login-screen').classList.remove('hidden');
    $('app-screen').classList.add('hidden');
    loginMsg('Verificando permissões...', true);

    const res = await checkUserRole(user);
    if (my !== authToken) return;

    if (!res.ok) {
        try { await signOut(auth); } catch (e) {}
        $('login-screen').classList.remove('hidden');
        $('app-screen').classList.add('hidden');
        loginMsg('Acesso negado. Apenas Administradores e Setores podem usar este aplicativo.');
        return;
    }

    startSession(user, res.role);
});

function startSession(user, role) {
    currentUser = { ...user, role };
    $('login-error').classList.add('hidden');
    $('login-screen').classList.add('hidden');
    $('app-screen').classList.remove('hidden');
    renderProfile(user, role);
    iniciarApp();
}

function endSession() {
    currentUser = null;
    unsubscribers.forEach(u => { try { u(); } catch (e) {} });
    unsubscribers = [];
    appStarted = false;
    records = { abastecimentos: [], checklists: [], percursos: [], servicos: [] };
    vehicles = [];
    Object.keys(loaded).forEach(k => loaded[k] = false);
    $('login-screen').classList.remove('hidden');
    $('app-screen').classList.add('hidden');
}

function renderProfile(user, role) {
    const name = user.displayName || (user.email ? user.email.split('@')[0] : 'Usuário');
    $('cfg-name').textContent = name;
    $('cfg-email').textContent = user.email || '';
    $('cfg-provider').textContent = role === 'admin' ? 'Administrador' : 'Setor';
    
    const av = $('cfg-avatar');
    if (user.photoURL) { av.innerHTML = `<img src="${esc(user.photoURL)}" alt="" referrerpolicy="no-referrer">`; }
    else { av.textContent = name.trim().charAt(0).toUpperCase() || '?'; }

    // Exibe configurações de equipe apenas para gestores
    $('team-settings-card').classList.remove('hidden');
}

function setupAuthUI() {
    $('login-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const btn = $('login-btn');
        btn.textContent = 'Entrando...'; btn.disabled = true;
        $('login-error').classList.add('hidden');
        signInWithEmailAndPassword(auth, $('login-email').value.trim(), $('login-password').value)
            .catch((err) => { loginMsg('E-mail ou senha incorretos.'); })
            .finally(() => { btn.textContent = 'Entrar'; btn.disabled = false; });
    });

    $('google-login-btn').addEventListener('click', () => {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        $('login-error').classList.add('hidden');
        signInWithPopup(auth, provider).catch((err) => {
            if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(err.code)) {
                signInWithRedirect(auth, provider);
            } else if (err.code !== 'auth/popup-closed-by-user') {
                loginMsg('Erro ao entrar com Google.');
            }
        });
    });
    getRedirectResult(auth).catch((err) => { if (err && err.code) loginMsg('Erro ao entrar com Google.'); });

    $('logout-btn').addEventListener('click', () => signOut(auth));
    $('config-logout').addEventListener('click', () => signOut(auth));
}

// ============ INICIAR APP ============
function iniciarApp() {
    if (appStarted) return;
    appStarted = true;
    $('global-loading').classList.remove('hidden');

    carregarVeiculos();
    carregarRegistros();
}

function onDbError(what) {
    return (err) => {
        $('sync-error').textContent = `Erro ao carregar ${what}: ${err.message}`;
        $('sync-error').classList.remove('hidden');
        $('global-loading').classList.add('hidden');
    };
}

let renderTimer = null;
function requestRender() {
    dirty = true; lastSync = new Date();
    if (renderTimer) return;
    renderTimer = setTimeout(() => { renderTimer = null; renderAll(); }, 80);
}

// ============ VEÍCULOS ============
let vehKeys = new Map();
let vehiclesSynthesized = false;

function carregarVeiculos() {
    onValue(ref(db, 'fleet/veiculos'), (snap) => {
        const data = snap.val();
        vehicles = []; vehiclesSynthesized = false;
        if (data && data.headers && data.rows) {
            const h = toArray(data.headers);
            const iPlaca = colIndex(h, ['placa']);
            const iNome = colIndex(h, ['modelo', 'apelido', 'marca', 'veiculo']);
            vehicles = toArray(data.rows).map((row, i) => {
                row = toArray(row);
                const placa = iPlaca !== -1 ? String(row[iPlaca] ?? '').trim() : '';
                const nome = iNome !== -1 ? String(row[iNome] ?? '').trim() : '';
                return { id: placa || nome || `ID-${i}`, placa: placa || '—', nome: nome || placa || 'Sem nome' };
            });
        }
        loaded.veiculos = true;
        requestRender();
    }, onDbError('veículos'));
}

function ensureVehicles() {
    if (vehicles.length && !vehiclesSynthesized) return;
    const seen = new Map();
    Object.values(records).flat().forEach(r => {
        const raw = String(r.vehicleRaw || '').trim();
        if (raw && !seen.has(alnum(raw))) seen.set(alnum(raw), { id: raw, placa: raw, nome: raw });
    });
    if (seen.size) { vehicles = [...seen.values()]; vehiclesSynthesized = true; }
}

function buildVehicleKeys() {
    vehKeys = new Map();
    vehicles.forEach(v => {
        [v.placa, v.id, v.nome].forEach(k => {
            const a = alnum(k);
            if (a.length >= 3 && !vehKeys.has(a)) vehKeys.set(a, v.id);
        });
    });
}

function resolveVehicleId(r) {
    const raw = alnum(r.vehicleRaw);
    if (raw) {
        if (vehKeys.has(raw)) return vehKeys.get(raw);
        for (const [k, id] of vehKeys) if (k.length >= 5 && raw.includes(k)) return id;
    }
    for (const c of r.rowData) {
        const a = alnum(c);
        if (a.length >= 3 && vehKeys.has(a)) return vehKeys.get(a);
    }
    return null;
}

function resolveRecords() {
    Object.values(records).forEach(list => list.forEach(r => { r.vid = resolveVehicleId(r); }));
}

// ============ SELETOR DE VEÍCULO ============
function renderVehicleSelector() {
    const activeV = vehicles.find(v => v.id === currentVehicleId);
    $('cv-name').textContent = activeV ? formatVehicleName(activeV.nome) : 'Todos';
    $('cv-plate').textContent = activeV ? activeV.placa : 'Frota';

    const list = $('vehicle-list');
    let html = `<button class="vehicle-option ${currentVehicleId === 'all' ? 'active' : ''}" data-id="all">
        <span>Todos</span><small>Frota</small>
    </button>`;
    vehicles.forEach(v => {
        html += `<button class="vehicle-option ${currentVehicleId === v.id ? 'active' : ''}" data-id="${esc(v.id)}">
            <span>${esc(formatVehicleName(v.nome))}</span><small>${esc(v.placa)}</small>
        </button>`;
    });
    list.innerHTML = html;
}

// ============ REGISTROS ============
function carregarRegistros() {
    Object.entries(NODES).forEach(([tipo, node]) => {
        onValue(ref(db, node), (snap) => {
            const data = snap.val();
            records[tipo] = [];
            if (data && data.headers && data.rows) {
                const headers = toArray(data.headers).map(h => String(h ?? ''));
                records[tipo] = toArray(data.rows).map((row, index) => {
                    row = toArray(row);
                    return buildRecord(tipo, index, headers, headers.map((_, i) => row[i] ?? ''));
                });
            }
            loaded[tipo] = true;
            requestRender();
        }, onDbError(TYPE_META[tipo].label));
    });
}

function buildRecord(tipo, index, headers, rowData) {
    const r = { _id: index, _type: tipo, headers, rowData, vid: null };
    r.vehicleRaw = cell(r, ['veiculo', 'placa']);
    r.date = cell(r, ['data', 'date']);
    r.time = cell(r, ['hora', 'time']);
    r.ts = parseDate(r.date, r.time);
    return r;
}

const findVehicle = (id) => vehicles.find(v => v.id === id);
const matchesVehicle = (r) => currentVehicleId === 'all' || r.vid === currentVehicleId;

// ============ RENDERIZAÇÃO ============
function renderAll() {
    if (dirty) {
        ensureVehicles();
        buildVehicleKeys();
        resolveRecords();
        if (vehicles.length && currentVehicleId !== 'all' && !vehicles.some(v => v.id === currentVehicleId)) currentVehicleId = 'all';
        renderVehicleSelector();
        dirty = false;
    }
    if (Object.values(loaded).every(Boolean)) $('global-loading').classList.add('hidden');
    renderActiveList();
}

function renderActiveList() {
    if (activeTab === 'historico') renderList('historico', null);
    else if (activeTab === 'abastecimentos') renderList('abastecimentos', 'abastecimentos');
    else if (activeTab === 'checklist') renderList('checklist', 'checklists');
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
            return { detail: l ? `${dec(num(l), 2)} litros` : 'Abastecimento', value: v ? brl(num(v)) : '' };
        }
        default: {
            const v = cell(r, ['valor']);
            return { detail: cell(r, ['descricao', 'servico']) || 'Serviço', value: v ? brl(num(v)) : '' };
        }
    }
}

// Checklist: exibe todas as colunas sem cortar
function checklistView(r) {
    const chips = [];
    const ignore = ['data', 'date', 'hora', 'time', 'veiculo', 'placa', 'status', 'observacao', 'obs', 'id'];
    r.headers.forEach((h, i) => {
        const v = String(r.rowData[i] ?? '').trim();
        if (!v || ignore.includes(norm(h))) return;
        const n = norm(v);
        const kind = ['ok', 'sim', 'conforme', 'bom'].includes(n) ? 'good' : ['nao', 'ruim', 'problema', 'defeito'].includes(n) ? 'bad' : '';
        chips.push({ h, v, k: kind });
    });
    let status = cell(r, ['status']);
    const sk = /ok|sim/i.test(status) ? 'good' : /atencao|aten/i.test(status) ? 'warn' : status ? 'bad' : '';
    const obs = cell(r, ['observacao', 'obs']);
    
    const chipsHtml = chips.map(c => `<span class="chk-chip ${c.k}">${esc(c.h)}: <b>${esc(c.v)}</b></span>`).join('');
    return { status, sk, obs, chipsHtml };
}

function listItemHtml(r) {
    const meta = TYPE_META[r._type];
    const v = findVehicle(r.vid);
    const vName = v ? formatVehicleName(v.nome) : (r.vehicleRaw || 'Sem veículo');
    const when = `${esc(fmtDate(r.ts, r.date))}${r.time ? ' ' + esc(r.time) : ''}`;

    if (r._type === 'checklists') {
        const c = checklistView(r);
        return `
            <div class="list-item tall" data-type="${r._type}" data-id="${r._id}">
                <i class="ico ${meta.cls}">${ICONS[meta.icon]}</i>
                <div class="item-main">
                    <span class="item-title">${esc(meta.label)} • ${esc(vName)}</span>
                    ${c.obs ? `<span class="item-detail">${esc(c.obs)}</span>` : ''}
                    ${c.chipsHtml ? `<div class="chk-chips">${c.chipsHtml}</div>` : ''}
                </div>
                <div class="item-side">
                    ${c.status ? `<span class="badge ${c.sk}">${esc(c.status)}</span>` : ''}
                    <span class="item-date">${when}</span>
                </div>
            </div>`;
    }
    
    const s = recordSummary(r);
    return `
        <div class="list-item" data-type="${r._type}" data-id="${r._id}">
            <i class="ico ${meta.cls}">${ICONS[meta.icon]}</i>
            <div class="item-main">
                <span class="item-title">${esc(meta.label)} • ${esc(vName)}</span>
                <span class="item-detail">${esc(s.detail)}</span>
            </div>
            <div class="item-side">
                <span class="item-value">${esc(s.value)}</span>
                <span class="item-date">${when}</span>
            </div>
        </div>`;
}

function renderList(containerId, tipo) {
    const container = $('list-' + containerId);
    if (!container) return;

    let list = tipo ? records[tipo].filter(matchesVehicle) : Object.values(records).flat().filter(matchesVehicle);
    
    // Filtro de Tela Inicial
    if (containerId === 'historico') {
        list = list.filter(r => {
            if (r._type === 'abastecimentos') return prefs.showAbast;
            if (r._type === 'percursos') return prefs.showPerc;
            if (r._type === 'servicos') return prefs.showServ;
            if (r._type === 'checklists') return prefs.showCheck;
            return true;
        });
    }

    list.sort((a, b) => b.ts - a.ts);

    if (!list.length) {
        container.innerHTML = `<p class="empty-msg">Nenhum registro encontrado.<br>Toque em <strong>+</strong> para adicionar.</p>`;
        return;
    }

    let html = '', lastMonth = '';
    for (const r of list) {
        const m = monthLabel(r.ts);
        if (m !== lastMonth) { html += `<div class="month-title">${esc(m)}</div>`; lastMonth = m; }
        html += listItemHtml(r);
    }
    container.innerHTML = html;
}

function setupLists() {
    ['historico', 'abastecimentos', 'checklist'].forEach(id => {
        $('list-' + id).addEventListener('click', (e) => {
            const item = e.target.closest('.list-item');
            if (item) abrirEdicao(item.dataset.type, +item.dataset.id);
        });
    });

    // Eventos do Seletor de Veículo
    $('current-vehicle-btn').addEventListener('click', () => $('vehicle-sheet').classList.remove('hidden'));
    $('vehicle-sheet-cancel').addEventListener('click', () => $('vehicle-sheet').classList.add('hidden'));
    $('vehicle-sheet').querySelector('.action-sheet-overlay').addEventListener('click', () => $('vehicle-sheet').classList.add('hidden'));
    
    $('vehicle-list').addEventListener('click', (e) => {
        const btn = e.target.closest('.vehicle-option');
        if (btn) {
            currentVehicleId = btn.dataset.id;
            $('vehicle-sheet').classList.add('hidden');
            renderVehicleSelector();
            renderActiveList();
        }
    });
}

// ============ AÇÃO DE ADICIONAR ============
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
    const common = `class="dynamic-input" data-field="${idx}" ${f.req ? 'required' : ''} ${f.readOnly ? 'readonly style="background:#e2e8f0;color:#64748b;"' : ''}`;
    let input;
    if (f.type === 'vehicle') {
        const opts = vehicles.map(v => {
            const val = v.placa !== '—' ? v.placa : v.id;
            return `<option value="${esc(val)}" ${v.id === value || val === value ? 'selected' : ''}>${esc(formatVehicleName(v.nome))} (${esc(v.placa)})</option>`;
        }).join('');
        input = `<select ${common}>${opts || '<option value="">Nenhum veículo</option>'}</select>`;
    } else if (f.type === 'select') {
        input = `<select ${common}>${f.options.map(o => `<option ${norm(o) === norm(value) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    } else if (f.type === 'textarea') {
        input = `<textarea ${common} rows="3">${esc(value)}</textarea>`;
    } else {
        input = `<input type="${f.type}" ${f.step ? `step="${f.step}"` : ''} ${f.type === 'number' ? 'inputmode="decimal"' : ''} value="${esc(value)}" ${common}>`;
    }
    return `<div class="form-group ${f.half ? 'half' : ''}"><label>${esc(f.label)}</label>${input}</div>`;
}

// Gerencia o cálculo de KM no percurso
function attachPercursoListeners() {
    const inputs = document.querySelectorAll('#modal-fields .dynamic-input');
    let odoStart = null, odoEnd = null, kmInput = null;

    inputs.forEach(inp => {
        const f = FIELDS.percursos[+inp.dataset.field];
        if (!f) return;
        if (f.keys.includes('odometro_inicial')) odoStart = inp;
        if (f.keys.includes('odometro_final')) odoEnd = inp;
        if (f.keys.includes('km')) kmInput = inp;
    });

    const calc = () => {
        if (!odoStart || !odoEnd || !kmInput) return;
        const s = parseFloat(odoStart.value) || 0;
        const e = parseFloat(odoEnd.value) || 0;
        if (e >= s) kmInput.value = (e - s).toFixed(1);
    };

    if (odoStart) odoStart.addEventListener('input', calc);
    if (odoEnd) odoEnd.addEventListener('input', calc);
}

function abrirAdicao(tipo) {
    modalType = tipo; editingIndex = -1;
    $('modal-title').textContent = 'Novo ' + TYPE_META[tipo].label.toLowerCase();
    $('modal-delete-btn').classList.add('hidden');

    const selected = findVehicle(currentVehicleId);
    $('modal-fields').innerHTML = FIELDS[tipo].map((f, i) => {
        let val = '';
        if (f.def === 'today') val = todayISO();
        if (f.def === 'now') val = nowHM();
        if (f.type === 'vehicle' && selected) val = selected.placa !== '—' ? selected.placa : selected.id;
        return fieldHtml(f, i, val);
    }).join('');

    if (tipo === 'percursos') attachPercursoListeners();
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
        const raw = String(r.rowData[i] ?? '');
        let type = 'text', val = raw;
        if (['data', 'date'].includes(hn)) {
            type = 'date';
            const ts = parseDate(raw);
            if (ts) { const d = new Date(ts); val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; } else val = '';
        } else if (['hora', 'time'].includes(hn)) type = 'time';

        const long = type === 'text' && (raw.length > 40 || raw.includes('\n'));
        const field = long
            ? `<textarea class="dynamic-input" data-col="${i}" rows="3">${esc(raw)}</textarea>`
            : `<input type="${type}" class="dynamic-input" data-col="${i}" value="${esc(val)}">`;
        const half = type !== 'text' || raw.length <= 14;
        return `<div class="form-group ${half ? 'half' : ''}"><label>${esc(h)}</label>${field}</div>`;
    }).join('');

    if (tipo === 'percursos') attachPercursoListeners();
    $('dynamic-modal').classList.remove('hidden');
}

// ============ SALVAR / EXCLUIR ============
function writeNode(tipo, headers, rows) { return update(ref(db, NODES[tipo]), { headers, rows }); }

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
        toast('Erro ao salvar.', 'error');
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
        toast('Erro ao excluir.', 'error');
    }
}

// ============ NAVEGAÇÃO ============
function setupNavegacao() {
    document.querySelectorAll('.nav-item[data-tab]').forEach(btn => {
        btn.onclick = () => {
            document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
            $('tab-' + btn.dataset.tab).classList.add('active');
            activeTab = btn.dataset.tab;
            window.scrollTo({ top: 0 });
            if (appStarted) renderActiveList();
        };
    });
}

// ============ CONFIGURAÇÕES ============
function setupConfiguracoes() {
    $('cfg-theme').value = prefs.theme;
    $('cfg-compact').checked = !!prefs.compact;
    
    $('cfg-show-abast').checked = prefs.showAbast;
    $('cfg-show-perc').checked = prefs.showPerc;
    $('cfg-show-serv').checked = prefs.showServ;
    $('cfg-show-check').checked = prefs.showCheck;

    $('cfg-theme').onchange = (e) => { prefs.theme = e.target.value; savePrefs(); applyPrefs(); };
    $('cfg-compact').onchange = (e) => { prefs.compact = e.target.checked; savePrefs(); applyPrefs(); };
    
    // Toggles da tela inicial
    $('cfg-show-abast').onchange = (e) => { prefs.showAbast = e.target.checked; savePrefs(); renderActiveList(); };
    $('cfg-show-perc').onchange = (e) => { prefs.showPerc = e.target.checked; savePrefs(); renderActiveList(); };
    $('cfg-show-serv').onchange = (e) => { prefs.showServ = e.target.checked; savePrefs(); renderActiveList(); };
    $('cfg-show-check').onchange = (e) => { prefs.showCheck = e.target.checked; savePrefs(); renderActiveList(); };

    $('cfg-refresh').onclick = async () => {
        toast('Atualizando...');
        try {
            const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
            for (const r of regs) await r.unregister();
            const keys = await caches.keys();
            await Promise.all(keys.map(k => caches.delete(k)));
        } catch (e) {}
        location.reload();
    };

    window.addEventListener('online', () => $('cfg-net').textContent = 'Online');
    window.addEventListener('offline', () => $('cfg-net').textContent = 'Offline');
}

// ============ INICIALIZAÇÃO ============
function init() {
    fillIcons();
    applyPrefs();
    setupAuthUI();
    setupNavegacao();
    setupLists();
    setupActionSheet();
    setupModal();
    setupConfiguracoes();
    $('cfg-sync').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
init();

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
