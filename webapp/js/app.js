// ============================================================
// SSOT Mobile - app.js
// ============================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, onValue, update, get, query, orderByChild, equalTo } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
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
let activeTab = 'historico';
let dirty = true;                 // dados mudaram -> reassociar registros aos veículos
let lastSync = null;
let deferredInstall = null;
const PAGE = 40;                  // itens por "página" (evita travar com listas grandes)
const shown = { historico: PAGE, abastecimentos: PAGE, checklist: PAGE };

const APP_VERSION = '1.1';
const SITE = 'https://ssotransporte.github.io/';
const URL_REQUERIMENTO = SITE + 'requerimento.html';

// ---- Ícones (SVG) ----
const ICONS = {
    fuel: '<svg viewBox="0 0 24 24"><path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16"/><path d="M3 21h12"/><path d="M7 9h4"/><path d="M14 8h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V9l-3-3"/></svg>',
    route: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
    service: '<svg viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
    check: '<svg viewBox="0 0 24 24"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/></svg>',
    palette: '<svg viewBox="0 0 24 24"><circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 1 0 0 20 2 2 0 0 0 2-2v-.5a2 2 0 0 1 2-2h1.5A4.5 4.5 0 0 0 22 11.5C22 6 17.5 2 12 2z"/></svg>',
    car: '<svg viewBox="0 0 24 24"><path d="M5 17H3v-5l2-5h14l2 5v5h-2"/><path d="M3 12h18"/><circle cx="7.5" cy="17" r="1.8"/><circle cx="16.5" cy="17" r="1.8"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
    help: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.5 15a9 9 0 1 1-2.1-9.4L23 10"/></svg>',
    chevron: '<svg viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>'
};

// ---- Preferências (salvas neste aparelho) ----
let prefs = { theme: 'light', defaultVehicle: 'last', compact: false, showSummary: true };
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
    abastecimentos: { label: 'Abastecimento', icon: 'fuel',    cls: 'ico-fuel' },
    percursos:      { label: 'Percurso',      icon: 'route',   cls: 'ico-route' },
    servicos:       { label: 'Serviço',       icon: 'service', cls: 'ico-service' },
    checklists:     { label: 'Checklist',     icon: 'check',   cls: 'ico-check' }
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

const alnum = (s) => norm(s).replace(/[^a-z0-9]/g, '');

function fillIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach(el => { if (!el.firstChild) el.innerHTML = ICONS[el.dataset.icon] || ''; });
}

function applyPrefs() {
    let t = prefs.theme;
    if (t === 'auto') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#101822' : '#2c3e50');
    document.body.classList.toggle('compact', !!prefs.compact);
    $('summary').classList.toggle('hidden', !prefs.showSummary);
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
let authToken = 0;

const isGoogleOnly = (u) =>
    u.providerData.some(p => p.providerId === 'google.com') && !u.providerData.some(p => p.providerId === 'password');

function loginMsg(msg, info = false) {
    const el = $('login-error');
    el.textContent = msg; el.classList.toggle('info', info); el.classList.remove('hidden');
}

// Login com Google só vale para quem já tem conta criada e aprovada no site principal (mesmo e-mail).
// ATENÇÃO: estrutura assumida no banco -> nó "users" (por uid ou com campo "email"), campos "status"/"active".
async function checkApproved(user) {
    try {
        let rec = null;
        const byUid = await get(ref(db, 'users/' + user.uid));
        if (byUid.exists()) rec = byUid.val();

        if (!rec && user.email) {
            for (const mail of [...new Set([user.email, user.email.toLowerCase()])]) {
                const q = await get(query(ref(db, 'users'), orderByChild('email'), equalTo(mail)));
                if (q.exists()) { q.forEach(c => { if (!rec) rec = c.val(); }); }
                if (rec) break;
            }
        }
        if (!rec || typeof rec !== 'object') return { ok: false, reason: 'notfound' };
        if (rec.email && norm(rec.email) !== norm(user.email)) return { ok: false, reason: 'notfound' };

        const st = norm(rec.status || rec.situacao || '');
        const blocked = rec.active === false || rec.blocked === true || rec.bloqueado === true ||
            ['pendente', 'recusado', 'recusada', 'rejeitado', 'bloqueado', 'inativo', 'negado', 'aguardando'].includes(st);
        return blocked ? { ok: false, reason: 'pending' } : { ok: true };
    } catch (err) {
        console.error('[Acesso]', err);
        return { ok: false, reason: 'error' };
    }
}

async function denyAccess(user, res) {
    // conta criada agora pelo Google (sem cadastro no sistema): remove para não ficar conta solta
    if (user.metadata && user.metadata.creationTime === user.metadata.lastSignInTime) {
        try { await user.delete(); } catch (e) { console.warn(e); }
    }
    try { await signOut(auth); } catch (e) {}
    $('login-screen').classList.remove('hidden');
    $('app-screen').classList.add('hidden');
    if (res.reason === 'error') {
        loginMsg('Não foi possível verificar seu acesso agora. Tente novamente ou entre com e-mail e senha.');
        return;
    }
    loginMsg('Esta conta Google ainda não tem acesso aprovado. Redirecionando para solicitar acesso...');
    setTimeout(() => { location.href = URL_REQUERIMENTO; }, 2200);
}

onAuthStateChanged(auth, async (user) => {
    const my = ++authToken;
    if (!user) { endSession(); return; }

    if (isGoogleOnly(user)) {
        $('login-screen').classList.remove('hidden');
        $('app-screen').classList.add('hidden');
        loginMsg('Verificando seu acesso...', true);
        const res = await checkApproved(user);
        if (my !== authToken) return;
        if (!res.ok) { await denyAccess(user, res); return; }
    }
    startSession(user);
});

function startSession(user) {
    currentUser = user;
    $('login-error').classList.add('hidden');
    $('login-screen').classList.add('hidden');
    $('app-screen').classList.remove('hidden');
    renderProfile(user);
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

function renderProfile(user) {
    const name = user.displayName || (user.email ? user.email.split('@')[0] : 'Usuário');
    $('cfg-name').textContent = name;
    $('cfg-email').textContent = user.email || '';
    $('cfg-provider').textContent = isGoogleOnly(user) ? 'Conta Google' : 'E-mail e senha';
    const av = $('cfg-avatar');
    if (user.photoURL) { av.innerHTML = `<img src="${esc(user.photoURL)}" alt="" referrerpolicy="no-referrer">`; }
    else { av.textContent = name.trim().charAt(0).toUpperCase() || '?'; }
}

function setupAuthUI() {
    $('login-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const btn = $('login-btn');
        btn.textContent = 'Entrando...'; btn.disabled = true;
        $('login-error').classList.add('hidden');
        signInWithEmailAndPassword(auth, $('login-email').value.trim(), $('login-password').value)
            .catch((err) => {
                loginMsg(err.code === 'auth/too-many-requests' ? 'Muitas tentativas. Tente mais tarde.'
                    : err.code === 'auth/network-request-failed' ? 'Sem conexão com a internet.'
                    : 'E-mail ou senha incorretos.');
            })
            .finally(() => { btn.textContent = 'Entrar'; btn.disabled = false; });
    });

    $('google-login-btn').addEventListener('click', () => {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        $('login-error').classList.add('hidden');
        signInWithPopup(auth, provider).catch((err) => {
            // Em celulares o popup costuma ser bloqueado: usa redirecionamento
            if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(err.code)) {
                signInWithRedirect(auth, provider);
            } else if (err.code !== 'auth/popup-closed-by-user') {
                loginMsg('Erro ao entrar com Google: ' + err.message);
            }
        });
    });
    getRedirectResult(auth).catch((err) => { if (err && err.code) loginMsg('Erro ao entrar com Google: ' + err.message); });

    $('logout-btn').addEventListener('click', () => signOut(auth));
    $('config-logout').addEventListener('click', () => signOut(auth));
}

// ============ INICIAR ============
function iniciarApp() {
    if (appStarted) return;
    appStarted = true;
    $('global-loading').classList.remove('hidden');
    $('sync-error').classList.add('hidden');

    if (prefs.defaultVehicle === 'last') {
        try { currentVehicleId = localStorage.getItem('ssot_vehicle') || 'all'; } catch (e) { currentVehicleId = 'all'; }
    } else {
        currentVehicleId = prefs.defaultVehicle || 'all';
    }
    carregarVeiculos();
    carregarRegistros();
}

function onDbError(what) {
    return (err) => {
        console.error('[DB]', what, err);
        const denied = /permission|denied/i.test((err.message || '') + (err.code || ''));
        showSyncError(denied
            ? `Sem permissão para ler "${what}". Verifique as regras do banco e o App Check (domínio no reCAPTCHA).`
            : `Falha ao carregar "${what}": ${err.message}`);
    };
}

// ============ RENDER AGENDADO (evita travar com vários listeners) ============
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
    const unsub = onValue(ref(db, 'fleet/veiculos'), (snap) => {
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
        } else if (data && typeof data === 'object') {
            vehicles = Object.entries(data).filter(([, v]) => v && typeof v === 'object').map(([id, v]) => ({
                id: String(v.placa || id), placa: String(v.placa || id), nome: String(v.modelo || v.apelido || v.placa || 'Sem nome')
            }));
        }
        loaded.veiculos = true;
        requestRender();
    }, onDbError('veículos'));
    unsubscribers.push(unsub);
}

// Se a lista de veículos estiver vazia, monta a partir dos registros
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
        for (const [k, id] of vehKeys) if (k.length >= 5 && raw.includes(k)) return id;   // ex.: "Uno - ABC1234"
    }
    // última tentativa: qualquer célula da linha igual à placa/nome de um veículo
    for (const c of r.rowData) {
        const a = alnum(c);
        if (a.length >= 3 && vehKeys.has(a)) return vehKeys.get(a);
    }
    return null;
}

function resolveRecords() {
    Object.values(records).forEach(list => list.forEach(r => { r.vid = resolveVehicleId(r); }));
}

function renderVehicleBar() {
    const bar = $('vehicle-bar');
    const card = (id, nome, placa) => `
        <button class="vehicle-card ${currentVehicleId === id ? 'active' : ''}" data-vehicle="${esc(id)}">
            <span class="v-name">${esc(nome)}</span><span class="v-plate">${esc(placa)}</span>
        </button>`;
    bar.innerHTML = card('all', 'Todos', 'Frota') + vehicles.map(v => card(v.id, v.nome, v.placa)).join('');

    const sel = $('cfg-vehicle');
    if (sel) {
        sel.innerHTML = `<option value="last">Último usado</option><option value="all">Todos</option>` +
            vehicles.map(v => `<option value="${esc(v.id)}">${esc(v.nome)} (${esc(v.placa)})</option>`).join('');
        sel.value = prefs.defaultVehicle;
        if (sel.value !== prefs.defaultVehicle) sel.value = 'last';
    }
}

// ============ REGISTROS ============
function carregarRegistros() {
    Object.entries(NODES).forEach(([tipo, node]) => {
        const unsub = onValue(ref(db, node), (snap) => {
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
        unsubscribers.push(unsub);
    });
}

function buildRecord(tipo, index, headers, rowData) {
    const r = { _id: index, _type: tipo, headers, rowData, vid: null };
    r.vehicleRaw = cell(r, ['veiculo', 'placa']);
    r.date = cell(r, ['data', 'date', 'dia']);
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
        renderVehicleBar();
        dirty = false;
    }
    if (Object.values(loaded).every(Boolean)) $('global-loading').classList.add('hidden');
    renderSummary();
    renderActiveList();
    renderStatus();
}

function renderActiveList() {
    if (activeTab === 'historico') renderList('historico', currentFilter === 'all' ? null : currentFilter);
    else if (activeTab === 'abastecimentos') renderList('abastecimentos', 'abastecimentos');
    else if (activeTab === 'checklist') renderList('checklist', 'checklists');
}

function resetPaging() { shown.historico = shown.abastecimentos = shown.checklist = PAGE; }

function renderSummary() {
    if (!prefs.showSummary) return;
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
    const opts = [['all', 'Todos'], ['abastecimentos', 'Abastecimentos'], ['percursos', 'Percursos'], ['servicos', 'Serviços'], ['checklists', 'Checklists']];
    $('filter-chips').innerHTML = opts.map(([k, l]) => `<button class="chip ${currentFilter === k ? 'active' : ''}" data-filter="${k}">${l}</button>`).join('');
}

function recordSummary(r) {
    switch (r._type) {
        case 'percursos': {
            const o = cell(r, ['origem']) || '?', d = cell(r, ['destino']) || '?';
            const km = cell(r, ['km']);
            return { detail: `${o} → ${d}`, value: km ? `${dec(num(km), 1)} km` : '' };
        }
        case 'abastecimentos': {
            const l = cell(r, ['litros']), v = cell(r, ['valor']), comb = cell(r, ['combustivel']);
            return { detail: l ? `${dec(num(l), 2)} litros` + (comb ? ' • ' + comb : '') : (comb || 'Abastecimento'), value: v ? brl(num(v)) : '' };
        }
        default: {
            const v = cell(r, ['valor']);
            return { detail: cell(r, ['descricao', 'servico']) || 'Serviço', value: v ? brl(num(v)) : '' };
        }
    }
}

// ---- Checklist: mostra TODOS os itens da linha ----
const CHK_META = ['data', 'date', 'dia', 'hora', 'time', 'veiculo', 'placa', 'status', 'observacao', 'obs', 'id'];
const CHK_GOOD = ['ok', 'sim', 'conforme', 'bom', 'boa', 'normal', 's', 'x', 'true', 'aprovado', 'regular'];
const CHK_BAD = ['nao', 'ruim', 'problema', 'defeito', 'falha', 'n', 'false', 'reprovado', 'avariado', 'quebrado', 'vazando'];
const kindOf = (v) => { const n = norm(v); return CHK_GOOD.includes(n) ? 'good' : CHK_BAD.includes(n) ? 'bad' : ''; };

function checklistView(r) {
    const chips = [];
    r.headers.forEach((h, i) => {
        const v = String(r.rowData[i] ?? '').trim();
        if (!v || CHK_META.includes(norm(h))) return;
        chips.push({ h, v, k: kindOf(v) });
    });
    let status = cell(r, ['status']);
    if (!status && chips.length) status = chips.some(c => c.k === 'bad') ? 'Problema' : 'OK';
    const sk = kindOf(status) || (/atencao|aten/.test(norm(status)) ? 'warn' : '');
    const obs = cell(r, ['observacao', 'obs']);
    const MAX = 12;
    const chipsHtml = chips.slice(0, MAX).map(c => `<span class="chk-chip ${c.k}">${esc(c.h)}: <b>${esc(c.v)}</b></span>`).join('') +
        (chips.length > MAX ? `<span class="chk-chip">+${chips.length - MAX}</span>` : '');
    return { status, sk, obs, chipsHtml };
}

function listItemHtml(r) {
    const meta = TYPE_META[r._type];
    const v = findVehicle(r.vid);
    const vName = v ? v.nome : (r.vehicleRaw || 'Sem veículo');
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
    list.sort((a, b) => b.ts - a.ts);

    if (!list.length) {
        let hint = '';
        if (currentVehicleId !== 'all') {
            const total = tipo ? records[tipo].length : Object.values(records).flat().length;
            const semVeiculo = (tipo ? records[tipo] : Object.values(records).flat()).filter(r => !r.vid).length;
            if (total && semVeiculo) hint = `<br><small>${semVeiculo} registro(s) não puderam ser ligados a nenhum veículo. Toque em “Todos” para vê-los.</small>`;
        }
        container.innerHTML = `<p class="empty-msg">Nenhum registro encontrado.${hint}<br>Toque em <strong>+</strong> para adicionar.</p>`;
        return;
    }

    const limit = shown[containerId] || PAGE;
    let html = '', lastMonth = '';
    for (const r of list.slice(0, limit)) {
        const m = monthLabel(r.ts);
        if (m !== lastMonth) { html += `<div class="month-title">${esc(m)}</div>`; lastMonth = m; }
        html += listItemHtml(r);
    }
    if (list.length > limit) html += `<button class="btn btn-secondary btn-more" data-more="${containerId}">Mostrar mais (${list.length - limit})</button>`;
    container.innerHTML = html;
}

function setupLists() {
    ['historico', 'abastecimentos', 'checklist'].forEach(id => {
        $('list-' + id).addEventListener('click', (e) => {
            const more = e.target.closest('[data-more]');
            if (more) { shown[id] += PAGE; renderActiveList(); return; }
            const item = e.target.closest('.list-item');
            if (item) abrirEdicao(item.dataset.type, +item.dataset.id);
        });
    });
    $('vehicle-bar').addEventListener('click', (e) => {
        const b = e.target.closest('.vehicle-card');
        if (!b) return;
        currentVehicleId = b.dataset.vehicle;
        try { localStorage.setItem('ssot_vehicle', currentVehicleId); } catch (err) {}
        resetPaging();
        renderVehicleBar();
        renderSummary();
        renderActiveList();
    });
    $('filter-chips').addEventListener('click', (e) => {
        const b = e.target.closest('.chip');
        if (!b) return;
        currentFilter = b.dataset.filter;
        resetPaging();
        renderFilterChips();
        renderActiveList();
    });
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
        const opts = vehicles.map(v => {
            const val = v.placa !== '—' ? v.placa : v.id;
            return `<option value="${esc(val)}" ${v.id === value || val === value ? 'selected' : ''}>${esc(v.nome)} (${esc(v.placa)})</option>`;
        }).join('');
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

    const selected = findVehicle(currentVehicleId);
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
        const raw = String(r.rowData[i] ?? '');
        let type = 'text', val = raw;
        if (['data', 'date', 'dia'].includes(hn)) {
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
function renderStatus() {
    const online = navigator.onLine;
    const net = $('cfg-net');
    net.textContent = online ? 'Online' : 'Offline';
    net.className = 'info-value ' + (online ? 'online' : 'offline');
    $('cfg-sync').textContent = lastSync ? lastSync.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
    $('cfg-version').textContent = 'v' + APP_VERSION;
    $('cfg-count').textContent = dec(Object.values(records).reduce((s, l) => s + l.length, 0), 0);
}

async function refreshApp() {
    toast('Atualizando...');
    try {
        const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
        for (const r of regs) await r.unregister();
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
    } catch (e) { console.warn(e); }
    location.reload();
}

function setupConfiguracoes() {
    $('cfg-theme').value = prefs.theme;
    $('cfg-compact').checked = !!prefs.compact;
    $('cfg-summary').checked = !!prefs.showSummary;

    $('cfg-theme').onchange = (e) => { prefs.theme = e.target.value; savePrefs(); applyPrefs(); };
    $('cfg-compact').onchange = (e) => { prefs.compact = e.target.checked; savePrefs(); applyPrefs(); };
    $('cfg-summary').onchange = (e) => { prefs.showSummary = e.target.checked; savePrefs(); applyPrefs(); if (prefs.showSummary) renderSummary(); };
    $('cfg-vehicle').onchange = (e) => { prefs.defaultVehicle = e.target.value; savePrefs(); toast('Preferência salva', 'success'); };
    $('cfg-refresh').onclick = refreshApp;

    window.addEventListener('online', renderStatus);
    window.addEventListener('offline', renderStatus);
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault(); deferredInstall = e;
        $('cfg-install').classList.remove('hidden');
    });
    $('cfg-install').onclick = async () => {
        if (!deferredInstall) return;
        deferredInstall.prompt();
        await deferredInstall.userChoice.catch(() => {});
        deferredInstall = null;
        $('cfg-install').classList.add('hidden');
    };
    window.addEventListener('appinstalled', () => $('cfg-install').classList.add('hidden'));
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (prefs.theme === 'auto') applyPrefs(); });
}

// ============ INICIALIZAÇÃO ÚNICA ============
function init() {
    fillIcons();
    applyPrefs();
    renderFilterChips();
    setupAuthUI();
    setupNavegacao();
    setupLists();
    setupActionSheet();
    setupModal();
    setupConfiguracoes();
    renderStatus();
}
init();

// ============ SERVICE WORKER ============
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
