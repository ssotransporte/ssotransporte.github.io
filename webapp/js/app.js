// ============================================================
// SSOT Mobile - app.js  (v1.6.0)
// v1.6.0: guias da barra inferior controladas pelo administrador no site
//         (Configurações › Guias visíveis › Mobile)
// ============================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, onValue, update, set, get, query, orderByChild, equalTo } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import {
    getAuth, signInWithEmailAndPassword, signInWithPopup, signInWithRedirect, getRedirectResult,
    GoogleAuthProvider, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import * as cfg from './firebase-config.js';

// Só o banco e o login são usados (sem App Check / reCAPTCHA).
const app = initializeApp(cfg.firebaseConfig);

const db = getDatabase(app);
const auth = getAuth(app);

// ============ CONSTANTES ============
const APP_VERSION = '1.6.0';
const SITE = 'https://ssotransporte.github.io/';
const URL_REQUERIMENTO = SITE + 'requerimento.html';
// Enquanto a estrutura de cadastro do site principal não é confirmada: se o cadastro de quem entra com
// E-MAIL E SENHA não puder ser lido/encontrado, o acesso é liberado (e o perfil aparece como "não verificado").
// Troque para true quando o app já reconhecer corretamente os perfis Setor/Administrador.
// (Login com Google continua sempre rígido.)
const STRICT_ACCESS = false;
const PAGE = 40;   // itens por "página" (evita travar com listas grandes)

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

// Nomes de colunas (o app procura pelo texto do cabeçalho, sem acento/maiúscula)
const K_ODO_INI = ['odometro inicial', 'hodometro inicial', 'km inicial', 'odometro de saida', 'odometro saida'];
const K_ODO_FIM = ['odometro final', 'hodometro final', 'km final', 'odometro de chegada', 'odometro chegada'];
const K_DIST = ['km', 'distancia', 'km rodados', 'km rodado', 'km percorridos'];

// Onde o site principal guarda os cadastros e como identifica o perfil (Setor / Administrador)
const USER_NODES = ['users', 'usuarios'];
const ROLE_KEY_HINTS = ['perfil', 'role', 'tipo', 'type', 'nivel', 'cargo', 'funcao', 'profile', 'acesso', 'permiss'];

// Campos dos formulários de adição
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
        { label: 'Odômetro inicial (km)', type: 'number', step: '0.1', keys: K_ODO_INI, req: true, half: true, role: 'odoIni' },
        { label: 'Odômetro final (km)', type: 'number', step: '0.1', keys: K_ODO_FIM, req: true, half: true, role: 'odoFim' },
        { label: 'Distância percorrida (km)', type: 'calc', keys: K_DIST, role: 'dist', calc: true }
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
    chevron: '<svg viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>',
    chevdown: '<svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>',
    tick: '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>',
    key: '<svg viewBox="0 0 24 24"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>',
    users: '<svg viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    list: '<svg viewBox="0 0 24 24"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>'
};

// ============ ESTADO ============
let currentUser = null;
let isAdmin = false;
let appStarted = false;
let unsubscribers = [];
let currentVehicleId = 'all';
let vehicles = [];
let records = { abastecimentos: [], checklists: [], percursos: [], servicos: [] };
const loaded = { veiculos: false, abastecimentos: false, checklists: false, percursos: false, servicos: false };
let activeTab = 'historico';
let dirty = true;
let lastSync = null;
let deferredInstall = null;
let team = [];
let notifs = [];
let notifSeen = null;
let usersNode = 'users';
let myAccess = null;   // { key, rec, previous }
const shown = { historico: PAGE, abastecimentos: PAGE, checklist: PAGE };
const expandedChk = new Set();

// ---- Preferências (salvas neste aparelho) ----
let prefs = {
    theme: 'light', palette: 'verde', defaultVehicle: 'last', compact: false,
    homeTypes: { abastecimentos: true, percursos: true, servicos: true, checklists: true },
    aliases: {},
    brands: {}   // marca escolhida manualmente por veículo (opcional)
};
try {
    const saved = JSON.parse(localStorage.getItem('ssot_prefs') || '{}');
    prefs = { ...prefs, ...saved, homeTypes: { ...prefs.homeTypes, ...(saved.homeTypes || {}) }, aliases: { ...(saved.aliases || {}) }, brands: { ...(saved.brands || {}) } };
} catch (e) {}
function savePrefs() { try { localStorage.setItem('ssot_prefs', JSON.stringify(prefs)); } catch (e) {} }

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
    const root = document.documentElement;
    root.setAttribute('data-theme', t);
    root.setAttribute('data-palette', prefs.palette || 'verde');
    document.body.classList.toggle('compact', !!prefs.compact);
    // cor da barra do navegador acompanha a paleta
    const cs = getComputedStyle(root);
    let c = cs.getPropertyValue('--header-bg').trim();
    if (!c.startsWith('#')) c = cs.getPropertyValue('--brand').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', c || '#38bd84');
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

// coluna da distância (nunca confunde com "km inicial"/"km final")
function distIndex(headers) {
    const ini = colIndex(headers, K_ODO_INI), fim = colIndex(headers, K_ODO_FIM);
    const h = headers.map(norm);
    for (const k of K_DIST) { const i = h.findIndex((x, idx) => x === k && idx !== ini && idx !== fim); if (i !== -1) return i; }
    for (const k of K_DIST) { const i = h.findIndex((x, idx) => x.includes(k) && idx !== ini && idx !== fim); if (i !== -1) return i; }
    return -1;
}
function percursoKm(r) {
    const i = distIndex(r.headers);
    const v = i === -1 ? 0 : num(r.rowData[i]);
    if (v) return v;
    const d = num(cell(r, K_ODO_FIM)) - num(cell(r, K_ODO_INI));
    return d > 0 ? d : 0;
}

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
    let y, m, day, mt;
    if ((mt = d.match(/^(\d{4})-(\d{2})-(\d{2})/))) { y = +mt[1]; m = +mt[2]; day = +mt[3]; }
    else if ((mt = d.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/))) { day = +mt[1]; m = +mt[2]; y = +mt[3]; if (y < 100) y += 2000; }
    else { const x = new Date(d).getTime(); return isNaN(x) ? 0 : x; }
    const [hh, mm] = String(t || '00:00').split(':').map(n => parseInt(n) || 0);
    return new Date(y, m - 1, day, hh, mm).getTime();
}
const fmtDate = (ts, raw) => ts ? new Date(ts).toLocaleDateString('pt-BR') : (raw || 'Sem data');
const monthLabel = (ts) => ts ? new Date(ts).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : 'Sem data';
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayISO = () => isoOf(new Date());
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

// ============ NOME CURTO DO VEÍCULO ============
const BRANDS = new Set(['fiat', 'volkswagen', 'vw', 'chevrolet', 'gm', 'ford', 'renault', 'citroen', 'peugeot', 'toyota', 'honda', 'hyundai', 'nissan',
    'jeep', 'mitsubishi', 'kia', 'mercedes', 'mercedes-benz', 'bmw', 'audi', 'iveco', 'volvo', 'scania', 'man', 'yamaha', 'suzuki', 'chery', 'caoa', 'byd']);
const TRIMS = new Set(['like', 'drive', 'attractive', 'fire', 'way', 'trekking', 'freedom', 'endurance', 'xsara', 'flex', 'mpi', 'turbo', 'tsi', 'tdi',
    'diesel', 'gasolina', '8v', '16v', '4x4', '4x2', 'at', 'mt', 'aut', 'manual', 'sedan', 'hatch', 'lx', 'ex', 'exl', 'se', 'sl', 'sle', 'ltz', 'lt',
    'ls', 'cd', 'ce', 'cs', 'std', 'basico', 'plus', 'premium', 'top', 'confort', 'comfort', 'new', 'novo', 'grand']);

function autoShortName(v) {
    const original = String(v.nome || v.placa || v.id || '').trim();
    // mantém hífen dentro da palavra (HR-V, Mercedes-Benz); troca só separadores soltos (" - ", "/", "|", ",")
    let name = original.replace(/\(.*?\)/g, ' ').replace(/\b[a-zA-Z]{3}-?\d[a-zA-Z0-9]\d{2}\b/g, ' ').replace(/\s[-–]\s|[|\/,]/g, ' ');
    const words = name.split(/\s+/).filter(Boolean);
    if (!words.length) return original.toUpperCase() || 'Veículo';   // só tinha a placa
    const keep = words.filter(w => { const n = norm(w); return !BRANDS.has(n) && !TRIMS.has(n) && !/^\d+([.,]\d+)?$/.test(n); });
    const w = (keep[0] || words[0] || original);
    if (!w) return 'Veículo';
    return /[\d-]/.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();   // HB20, HR-V em maiúsculas
}
const vName = (v) => (prefs.aliases[v.id] || '').trim() || autoShortName(v);
const findVehicle = (id) => vehicles.find(v => v.id === id);

// ============ MARCA DO VEÍCULO (logo) ============
// Logos carregados da internet (Simple Icons). Se não carregar, aparece o ícone do carro.
const BRANDS_INFO = {
    fiat: { label: 'Fiat', slug: 'fiat', words: ['fiat'] },
    volkswagen: { label: 'Volkswagen', slug: 'volkswagen', words: ['volkswagen', 'vw'] },
    chevrolet: { label: 'Chevrolet', slug: 'chevrolet', words: ['chevrolet', 'gm', 'chevy'] },
    ford: { label: 'Ford', slug: 'ford', words: ['ford'] },
    renault: { label: 'Renault', slug: 'renault', words: ['renault'] },
    citroen: { label: 'Citroën', slug: 'citroen', words: ['citroen'] },
    peugeot: { label: 'Peugeot', slug: 'peugeot', words: ['peugeot'] },
    toyota: { label: 'Toyota', slug: 'toyota', words: ['toyota'] },
    honda: { label: 'Honda', slug: 'honda', words: ['honda'] },
    hyundai: { label: 'Hyundai', slug: 'hyundai', words: ['hyundai'] },
    nissan: { label: 'Nissan', slug: 'nissan', words: ['nissan'] },
    jeep: { label: 'Jeep', slug: 'jeep', words: ['jeep'] },
    mitsubishi: { label: 'Mitsubishi', slug: 'mitsubishi', words: ['mitsubishi'] },
    kia: { label: 'Kia', slug: 'kia', words: ['kia'] },
    mercedes: { label: 'Mercedes-Benz', slug: 'mercedes', words: ['mercedes', 'mercedes benz', 'mb'] },
    bmw: { label: 'BMW', slug: 'bmw', words: ['bmw'] },
    audi: { label: 'Audi', slug: 'audi', words: ['audi'] },
    volvo: { label: 'Volvo', slug: 'volvo', words: ['volvo'] },
    scania: { label: 'Scania', slug: 'scania', words: ['scania'] },
    iveco: { label: 'Iveco', slug: 'iveco', words: ['iveco'] },
    yamaha: { label: 'Yamaha', slug: 'yamaha', words: ['yamaha'] },
    suzuki: { label: 'Suzuki', slug: 'suzuki', words: ['suzuki'] },
    byd: { label: 'BYD', slug: 'byd', words: ['byd'] },
    chery: { label: 'Chery', slug: 'chery', words: ['chery', 'caoa chery'] }
};

// Modelos mais comuns no Brasil: o nome do veículo pode vir só com o modelo (ex.: "Mobi Like")
const BRAND_MODELS = {
    fiat: 'mobi,uno,palio,siena,grand siena,strada,toro,argo,cronos,fiorino,doblo,ducato,pulse,fastback,idea,punto,linea,bravo,stilo,tempra,tipo,marea,freemont,scudo,titano,fullback,elba,premio,oggi,500,147,panorama',
    volkswagen: 'gol,polo,virtus,saveiro,voyage,fox,space fox,spacefox,crossfox,cross fox,nivus,t cross,tcross,taos,taigo,tiguan,amarok,jetta,passat,golf,parati,santana,kombi,fusca,brasilia,variant,touareg,constellation,delivery,worker,quantum,logus,pointer,apollo',
    chevrolet: 'onix,prisma,celta,corsa,classic,cobalt,spin,tracker,s10,montana,cruze,equinox,trailblazer,astra,vectra,zafira,meriva,agile,captiva,camaro,blazer,silverado,kadett,monza,opala,chevette,omega,d20,a20,c10,joy,sonic,bolt',
    ford: 'ka,fiesta,focus,ecosport,ranger,fusion,edge,courier,escort,f250,f 250,f1000,f 1000,f4000,f 4000,transit,territory,maverick,bronco,mustang,belina,corcel,del rey,pampa,cargo,verona,galaxie',
    renault: 'kwid,sandero,logan,duster,oroch,captur,clio,megane,fluence,master,kangoo,symbol,scenic,stepway,twingo,zoe,boreal,kardian,trafic',
    citroen: 'xsara,picasso,xsara picasso,c3,c4,c5,aircross,c3 aircross,berlingo,jumper,jumpy,basalt,ds3,ds4,ds5,cactus,c4 cactus,c4 lounge,c elysee,ax,zx,saxo',
    peugeot: '206,207,208,307,308,408,2008,3008,5008,partner,expert,boxer,106,205,306,405,406,504,hoggar,rcz',
    toyota: 'corolla,hilux,etios,yaris,rav4,rav 4,sw4,camry,prius,bandeirante,land cruiser,fielder,corolla cross,hiace',
    honda: 'civic,fit,city,hr v,hrv,cr v,crv,accord,wr v,wrv,biz,cg,cb,pop,xre,pcx,elite,nxr,bros,titan,cbr,nc 750,sh,adv',
    hyundai: 'hb20,hb20s,hb20x,creta,tucson,ix35,i30,azera,elantra,santa fe,hr,veloster,sonata,kona,hd78',
    nissan: 'kicks,versa,march,sentra,frontier,tiida,livina,note,leaf,grand livina',
    jeep: 'renegade,compass,commander,wrangler,cherokee,gladiator,grand cherokee',
    mitsubishi: 'l200,l 200,triton,pajero,outlander,asx,eclipse cross,lancer,hpe',
    kia: 'sportage,sorento,cerato,picanto,soul,bongo,carnival,stonic,seltos,k2500,optima,rio',
    mercedes: 'sprinter,actros,atego,accelo,axor,1620,1113,1313,classe a,classe c,classe e,classe s',
    bmw: 'x1,x3,x5,320i,118i',
    audi: 'a3,a4,a5,q3,q5,q7',
    volvo: 'fh,fm,xc60,xc90,s60,vm',
    iveco: 'daily,stralis,tector,eurocargo,hi way',
    yamaha: 'fazer,factor,ybr,lander,tenere,xtz,nmax,crosser',
    suzuki: 'intruder,gsx,burgman,v strom,yes'
};
const tokenize = (t) => norm(t).replace(/[^a-z0-9]+/g, ' ').trim();
const BRAND_WORD_MAP = new Map();   // palavra da marca -> chave
const MODEL_MAP = new Map();        // modelo -> chave
Object.entries(BRANDS_INFO).forEach(([k, b]) => b.words.forEach(w => BRAND_WORD_MAP.set(tokenize(w), k)));
Object.entries(BRAND_MODELS).forEach(([k, list]) => list.split(',').forEach(m => { const t = tokenize(m); if (t && !MODEL_MAP.has(t)) MODEL_MAP.set(t, k); }));

function detectBrand(v) {
    const toks = tokenize(`${v.marca || ''} ${v.nome || ''}`).split(' ').filter(Boolean);
    // 1) a marca aparece escrita no nome
    for (let i = 0; i < toks.length; i++) {
        const two = toks[i] + ' ' + (toks[i + 1] || '');
        if (BRAND_WORD_MAP.has(two.trim())) return BRAND_WORD_MAP.get(two.trim());
        if (BRAND_WORD_MAP.has(toks[i])) return BRAND_WORD_MAP.get(toks[i]);
    }
    // 2) só o modelo (ex.: "Mobi Like" -> Fiat). Lê da esquerda para a direita.
    for (let i = 0; i < toks.length; i++) {
        for (let n = 3; n >= 1; n--) {
            const gram = toks.slice(i, i + n).join(' ');
            if (toks.length - i >= n && MODEL_MAP.has(gram)) return MODEL_MAP.get(gram);
        }
    }
    return '';
}
const brandOf = (v) => (prefs.brands[v.id] && BRANDS_INFO[prefs.brands[v.id]]) ? prefs.brands[v.id] : detectBrand(v);

// HTML do logo; se o endereço falhar, o ouvinte de "error" (abaixo) troca por outra fonte e depois pelo ícone do carro
function brandLogoHtml(key) {
    const b = BRANDS_INFO[key];
    if (!b) return ICONS.car;
    return `<img class="brand-logo" src="https://cdn.simpleicons.org/${b.slug}" alt="${esc(b.label)}" title="${esc(b.label)}" data-slug="${b.slug}" data-step="0" loading="lazy" referrerpolicy="no-referrer" decoding="async">`;
}
document.addEventListener('error', (e) => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.classList.contains('brand-logo')) return;
    if (img.dataset.step === '0') {
        img.dataset.step = '1';
        img.src = `https://cdn.jsdelivr.net/npm/simple-icons@13/icons/${img.dataset.slug}.svg`;
    } else {
        const fb = document.createElement('span');
        fb.className = 'brand-fallback';
        fb.innerHTML = ICONS.car;
        img.replaceWith(fb);
    }
}, true);
const vehicleLabel = (id) => id === 'all' ? 'Todos os veículos' : (findVehicle(id) ? vName(findVehicle(id)) : id);
const vehicleFromValue = (val) => vehicles.find(v => v.placa === val || v.id === val || norm(v.nome) === norm(val));

// ============ AUTENTICAÇÃO E ACESSO ============
let authToken = 0;

const isGoogleOnly = (u) =>
    u.providerData.some(p => p.providerId === 'google.com') && !u.providerData.some(p => p.providerId === 'password');

function loginMsg(msg, info = false) {
    const el = $('login-error');
    el.textContent = msg; el.classList.toggle('info', info); el.classList.remove('hidden');
}

// Lê o perfil do cadastro: procura em campos como "perfil", "tipo", "role"... (ex.: "Setor", "Administrador")
function roleValues(rec) {
    const out = [];
    for (const [k, v] of Object.entries(rec || {})) {
        if (typeof v !== 'string' && typeof v !== 'number') continue;
        const kn = norm(k);
        if (ROLE_KEY_HINTS.some(h => kn.includes(h))) out.push(norm(v));
    }
    return out;
}
const isAdminRec = (rec) => !!rec && (rec.isAdmin === true || rec.admin === true || roleValues(rec).some(v => v.includes('admin')));
const isSetorRec = (rec) => !!rec && roleValues(rec).some(v => v.includes('setor'));
const roleLabel = (rec) => isAdminRec(rec) ? 'Administrador' : isSetorRec(rec) ? 'Setor' : 'Usuário comum';

const withTimeout = (p, ms, label) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado ao ler ' + label)), ms))]);

async function findUserRecord(user) {
    let errors = 0;
    for (const node of USER_NODES) {
        let failed = false;
        const attempts = [
            () => get(ref(db, `${node}/${user.uid}`)),
            () => get(query(ref(db, node), orderByChild('uid'), equalTo(user.uid))),
            ...(user.email ? [...new Set([user.email, user.email.toLowerCase()])].map(m =>
                () => get(query(ref(db, node), orderByChild('email'), equalTo(m)))) : [])
        ];
        for (let i = 0; i < attempts.length; i++) {
            try {
                const snap = await attempts[i]();
                if (!snap.exists()) continue;
                if (i === 0) { usersNode = node; return { key: user.uid, rec: snap.val() }; }
                let found = null;
                snap.forEach(c => { if (!found) found = { key: c.key, rec: c.val() }; });
                if (found) { usersNode = node; return found; }
            } catch (e) { failed = true; console.warn('[Acesso]', node, e.code || e.message); }
        }
        if (failed) errors++;
    }
    if (errors === USER_NODES.length) throw new Error('Sem leitura do cadastro de usuários');
    return null;
}

// Regras: só entra quem tem cadastro aprovado no site principal (mesmo e-mail) e tem perfil
// ADMINISTRADOR ou SETOR. Usuário comum não entra.
async function checkAccess(user) {
    try {
        const found = await withTimeout(findUserRecord(user), 12000, 'o cadastro');
        if (!found || !found.rec || typeof found.rec !== 'object') return { ok: false, reason: 'notfound' };
        const rec = found.rec;
        if (rec.email && norm(rec.email) !== norm(user.email)) return { ok: false, reason: 'notfound' };

        const st = norm(rec.status || rec.situacao || '');
        const blocked = rec.active === false || rec.blocked === true || rec.bloqueado === true ||
            ['pendente', 'recusado', 'recusada', 'rejeitado', 'bloqueado', 'inativo', 'negado', 'aguardando'].includes(st);
        if (blocked) return { ok: false, reason: 'pending' };

        const admin = isAdminRec(rec);
        if (!admin && !isSetorRec(rec)) return { ok: false, reason: 'role', role: roleValues(rec).join(', ') };
        if (!admin && rec.appAccess === false) return { ok: false, reason: 'disabled' };
        return { ok: true, admin, key: found.key, rec };
    } catch (err) {
        console.error('[Acesso]', err);
        return { ok: false, reason: 'error', detail: err.code || err.message || String(err) };
    }
}

async function denyAccess(user, res) {
    // conta criada agora pelo Google (sem cadastro no sistema): remove para não ficar conta solta
    const google = isGoogleOnly(user);
    // só remove conta recém-criada via GOOGLE que realmente não tem cadastro; contas de e-mail/senha NUNCA são apagadas
    if (google && res.reason === 'notfound' && user.metadata && user.metadata.creationTime === user.metadata.lastSignInTime) {
        try { await user.delete(); } catch (e) { console.warn(e); }
    }
    try { await signOut(auth); } catch (e) {}
    $('login-screen').classList.remove('hidden');
    $('app-screen').classList.add('hidden');

    const msgs = {
        error: 'Não foi possível verificar seu acesso agora. Tente novamente em instantes.',
        role: `Este aplicativo é exclusivo para os perfis Setor e Administrador. (Perfil encontrado: ${res.role || 'não identificado'})`,
        disabled: 'Seu acesso ao aplicativo foi desativado por um administrador.',
        pending: 'Seu cadastro ainda não foi aprovado pelo administrador.',
        notfound: 'Não encontramos um cadastro aprovado com este e-mail.'
    };
    const tech = ` [${res.reason}${res.detail ? ': ' + res.detail : ''}]`;
    if (google && (res.reason === 'notfound' || res.reason === 'pending')) {
        loginMsg(msgs[res.reason] + ' Redirecionando para solicitar acesso...');
        setTimeout(() => { location.href = URL_REQUERIMENTO; }, 2200);
    } else {
        loginMsg((msgs[res.reason] || msgs.error) + tech);
    }
}

onAuthStateChanged(auth, async (user) => {
    const my = ++authToken;
    if (!user) { endSession(); return; }

    $('login-screen').classList.remove('hidden');
    $('app-screen').classList.add('hidden');
    loginMsg('Verificando seu acesso...', true);

    let res;
    try { res = await checkAccess(user); }
    catch (e) { res = { ok: false, reason: 'error', detail: e.code || e.message }; }
    if (my !== authToken) return;
    if (!res.ok && !STRICT_ACCESS && !isGoogleOnly(user) &&
        (res.reason === 'error' || res.reason === 'notfound' || (res.reason === 'role' && !res.role))) {
        console.warn('[Acesso] cadastro não verificado, liberando (modo de transição):', res.reason, res.detail || '');
        res = { ok: true, admin: false, key: null, rec: null, unverified: true };
    }
    if (!res.ok) { await denyAccess(user, res); return; }
    startSession(user, res);
});

function startSession(user, access) {
    currentUser = user;
    isAdmin = !!access.admin;
    myAccess = { key: access.key, rec: access.rec, previous: access.rec?.appUltimoAcesso || '', unverified: !!access.unverified };
    $('login-error').classList.add('hidden');
    $('login-screen').classList.add('hidden');
    $('app-screen').classList.remove('hidden');
    $('cfg-team-card').classList.toggle('hidden', !isAdmin);
    try { renderProfile(user); } catch (e) { console.error('[Perfil]', e); }
    try { iniciarApp(); } catch (e) { console.error('[Iniciar]', e); showSyncError('Erro ao iniciar: ' + e.message); }
    registerAccess(access.key);
}

function endSession() {
    currentUser = null; isAdmin = false; myAccess = null;
    unsubscribers.forEach(u => { try { u(); } catch (e) {} });
    unsubscribers = [];
    appStarted = false;
    records = { abastecimentos: [], checklists: [], percursos: [], servicos: [] };
    vehicles = []; team = []; notifs = []; notifSeen = null;
    Object.keys(loaded).forEach(k => loaded[k] = false);
    $('cfg-team-card').classList.add('hidden');
    try { aplicarGuiasMobile([]); } catch (e) {}
    $('notif-badge').classList.add('hidden');
    $('hero').classList.remove('hidden');
    $('login-screen').classList.remove('hidden');
    $('app-screen').classList.add('hidden');
}

// Guarda quando e de onde a pessoa acessou o app (aparece em Configurações › Acessos)
function deviceLabel() {
    const ua = navigator.userAgent;
    const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iPod/i.test(ua) ? 'iPhone/iPad' : /Windows/i.test(ua) ? 'Windows'
        : /Mac/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Dispositivo';
    const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome'
        : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
    const pwa = matchMedia('(display-mode: standalone)').matches ? ' (app instalado)' : '';
    return os + (br ? ' · ' + br : '') + pwa;
}
async function registerAccess(key) {
    if (!key) return;
    try {
        await update(ref(db, `${usersNode}/${key}`), { appUltimoAcesso: new Date().toISOString(), appDispositivo: deviceLabel() });
    } catch (e) { console.warn('[Acesso] não foi possível registrar o acesso:', e.code || e.message); }
}

function renderProfile(user) {
    const name = user.displayName || (user.email ? user.email.split('@')[0] : 'Usuário');
    $('cfg-name').textContent = name;
    $('cfg-email').textContent = user.email || '';
    $('cfg-provider').textContent = (isAdmin ? 'Administrador · ' : myAccess?.unverified ? 'Perfil não verificado · ' : 'Setor · ') + (isGoogleOnly(user) ? 'Google' : 'E-mail e senha');
    const av = $('cfg-avatar');
    if (user.photoURL) av.innerHTML = `<img src="${esc(user.photoURL)}" alt="" referrerpolicy="no-referrer">`;
    else av.textContent = name.trim().charAt(0).toUpperCase() || '?';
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
            if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(err.code)) {
                signInWithRedirect(auth, provider);   // celulares costumam bloquear popup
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
    carregarNotificacoes();
    carregarGuiasMobile();
    if (isAdmin) carregarEquipe();
}

// ============ GUIAS VISÍVEIS NO MOBILE ============
// O administrador escolhe no site (Configurações › Guias visíveis › Mobile) o que aparece na barra inferior.
// Início e Configurações sempre aparecem. Administradores sempre veem tudo.
const MOBILE_OPTIONAL_TABS = ['abastecimentos', 'checklist', 'fab'];

function aplicarGuiasMobile(hidden) {
    const list = isAdmin ? [] : (Array.isArray(hidden) ? hidden : []);
    MOBILE_OPTIONAL_TABS.forEach((id) => {
        const off = list.includes(id);
        if (id === 'fab') {
            const wrap = $('fab-add') && $('fab-add').closest('.nav-fab-wrapper');
            if (wrap) wrap.classList.toggle('hidden', off);
        } else {
            const btn = document.querySelector(`.nav-item[data-tab="${id}"]`);
            if (btn) btn.classList.toggle('hidden', off);
        }
    });
    // se a guia aberta ficou escondida, volta para o Início
    if (list.includes(activeTab)) {
        const home = document.querySelector('.nav-item[data-tab="historico"]');
        if (home) home.click();
    }
}

function carregarGuiasMobile() {
    try {
        const unsub = onValue(ref(db, 'siteSettings/tabAccess/mobile/hidden'), (snap) => {
            const v = snap.val();
            aplicarGuiasMobile(v ? (Array.isArray(v) ? v : Object.values(v)) : []);
        }, (err) => console.warn('[Guias] sem leitura (regras do banco):', err.code || err.message));
        unsubscribers.push(unsub);
    } catch (e) { console.warn('[Guias]', e); }
}

function onDbError(what) {
    return (err) => {
        console.error('[DB]', what, err);
        const denied = /permission|denied/i.test((err.message || '') + (err.code || ''));
        showSyncError(denied
            ? `Sem permissão para ler "${what}". Verifique as regras do banco de dados.`
            : `Falha ao carregar "${what}": ${err.message}`);
    };
}

// Render agendado: vários listeners do Firebase viram uma única atualização de tela
let renderTimer = null;
function requestRender() {
    dirty = true; lastSync = new Date();
    if (renderTimer) return;
    renderTimer = setTimeout(() => { renderTimer = null; renderAll(); }, 80);
}

// ============ VEÍCULOS ============
let vehKeys = new Map();
let vehiclesSynthesized = false;
let vehSig = '';

function carregarVeiculos() {
    const unsub = onValue(ref(db, 'fleet/veiculos'), (snap) => {
        const data = snap.val();
        vehicles = []; vehiclesSynthesized = false;
        if (data && data.headers && data.rows) {
            const h = toArray(data.headers);
            const iPlaca = colIndex(h, ['placa']);
            const iNome = colIndex(h, ['modelo', 'apelido', 'marca', 'veiculo']);
            const iMarca = colIndex(h, ['marca', 'fabricante']);
            vehicles = toArray(data.rows).map((row, i) => {
                row = toArray(row);
                const placa = iPlaca !== -1 ? String(row[iPlaca] ?? '').trim() : '';
                const nome = iNome !== -1 ? String(row[iNome] ?? '').trim() : '';
                const marca = iMarca !== -1 ? String(row[iMarca] ?? '').trim() : '';
                return { id: placa || nome || `ID-${i}`, placa: placa || '—', nome: nome || placa || 'Sem nome', marca };
            });
        } else if (data && typeof data === 'object') {
            vehicles = Object.entries(data).filter(([, v]) => v && typeof v === 'object').map(([id, v]) => ({
                id: String(v.placa || id), placa: String(v.placa || id), nome: String(v.modelo || v.apelido || v.placa || 'Sem nome'), marca: String(v.marca || '')
            }));
        }
        vehicles.sort((a, b) => a.nome.localeCompare(b.nome));
        loaded.veiculos = true;
        requestRender();
    }, onDbError('veículos'));
    unsubscribers.push(unsub);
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
        [v.placa, v.id, v.nome, autoShortName(v), prefs.aliases[v.id]].forEach(k => {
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
const resolveRecords = () => Object.values(records).forEach(list => list.forEach(r => { r.vid = resolveVehicleId(r); }));

// ---- Seletor de veículo (topo) ----
function renderVehiclePicker() {
    const nameEl = $('vp-name'), icoEl = $('vp-ico');
    if (nameEl) nameEl.textContent = vehicleLabel(currentVehicleId);
    const v = findVehicle(currentVehicleId);
    const brand = v ? brandOf(v) : '';
    if (icoEl) {
        icoEl.innerHTML = brandLogoHtml(brand);
        icoEl.classList.toggle('has-logo', !!brand);
    }
}

function renderVehicleSheet() {
    const opt = (id, nome, sub, logo) => `
        <button class="vehicle-option ${currentVehicleId === id ? 'active' : ''}" data-vehicle="${esc(id)}">
            <span class="vo-logo ${logo.has ? 'has-logo' : ''}">${logo.html}</span>
            <span class="vo-text"><span class="vo-name">${esc(nome)}</span>${sub ? `<br><span class="vo-plate">${esc(sub)}</span>` : ''}</span>
            <span class="vo-check">${ICONS.tick}</span>
        </button>`;
    $('vehicle-list').innerHTML = opt('all', 'Todos os veículos', `${vehicles.length} veículo(s)`, { html: ICONS.car, has: false }) +
        vehicles.map(v => {
            const brand = brandOf(v);
            return opt(v.id, vName(v), v.placa !== '—' && norm(v.placa) !== norm(vName(v)) ? v.placa : '', { html: brandLogoHtml(brand), has: !!brand });
        }).join('');
}

function selectVehicle(id) {
    currentVehicleId = id;
    try { localStorage.setItem('ssot_vehicle', id); } catch (e) {}
    resetPaging();
    renderVehiclePicker();
    $('vehicle-sheet').classList.add('hidden');
    renderActiveList();
}

function setupVehiclePicker() {
    $('vehicle-picker').onclick = () => { renderVehicleSheet(); $('vehicle-sheet').classList.remove('hidden'); };
    $('vehicle-sheet').querySelector('.action-sheet-overlay').onclick = () => $('vehicle-sheet').classList.add('hidden');
    $('vehicle-list').addEventListener('click', (e) => {
        const b = e.target.closest('.vehicle-option');
        if (b) selectVehicle(b.dataset.vehicle);
    });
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
const matchesVehicle = (r) => currentVehicleId === 'all' || r.vid === currentVehicleId;

// ============ RENDERIZAÇÃO ============
function renderAll() {
    if (dirty) {
        ensureVehicles();
        buildVehicleKeys();
        resolveRecords();
        if (vehicles.length && currentVehicleId !== 'all' && !vehicles.some(v => v.id === currentVehicleId)) currentVehicleId = 'all';
        renderVehiclePicker();
        renderVehicleConfig();
        dirty = false;
    }
    if (Object.values(loaded).every(Boolean)) $('global-loading').classList.add('hidden');
    renderActiveList();
    renderStatus();
}

function renderActiveList() {
    if (activeTab === 'historico') {
        const tipos = Object.keys(TYPE_META).filter(t => prefs.homeTypes[t]);
        renderList('historico', tipos);
    } else if (activeTab === 'abastecimentos') renderList('abastecimentos', ['abastecimentos']);
    else if (activeTab === 'checklist') renderList('checklist', ['checklists']);
}
function resetPaging() { shown.historico = shown.abastecimentos = shown.checklist = PAGE; }

function recordSummary(r) {
    switch (r._type) {
        case 'percursos': {
            const o = cell(r, ['origem']) || '?', d = cell(r, ['destino']) || '?';
            const ini = cell(r, K_ODO_INI), fim = cell(r, K_ODO_FIM);
            const km = percursoKm(r);
            return {
                detail: `${o} → ${d}` + (ini && fim ? ` • ${dec(num(ini), 1)} a ${dec(num(fim), 1)} km` : ''),
                value: km ? `${dec(km, 1)} km` : ''
            };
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

// ---- Checklist: TODAS as perguntas e respostas, sem cortar texto ----
const CHK_META = ['data', 'date', 'dia', 'hora', 'time', 'veiculo', 'placa', 'status', 'observacao', 'observacoes', 'obs', 'id'];
const CHK_GOOD = ['ok', 'sim', 'conforme', 'bom', 'boa', 'normal', 's', 'x', 'true', 'aprovado', 'regular'];
const CHK_BAD = ['nao', 'ruim', 'problema', 'defeito', 'falha', 'n', 'false', 'reprovado', 'avariado', 'quebrado', 'vazando'];
const kindOf = (v) => { const n = norm(v); return CHK_GOOD.includes(n) ? 'good' : CHK_BAD.includes(n) ? 'bad' : ''; };
const QA_PREVIEW = 6;

function checklistView(r) {
    const items = [];
    r.headers.forEach((h, i) => {
        if (!h || CHK_META.includes(norm(h))) return;
        const v = String(r.rowData[i] ?? '').trim();
        items.push({ q: h, a: v, k: kindOf(v) });
    });
    let status = cell(r, ['status']);
    if (!status && items.length) status = items.some(c => c.k === 'bad') ? 'Problema' : 'OK';
    const sk = kindOf(status) || (/aten/.test(norm(status)) ? 'warn' : '');
    return { items, status, sk, obs: cell(r, ['observacao', 'observacoes', 'obs']) };
}

function listItemHtml(r) {
    const meta = TYPE_META[r._type];
    const v = findVehicle(r.vid);
    const who = currentVehicleId === 'all' ? ` • ${esc(v ? vName(v) : (r.vehicleRaw || 'Sem veículo'))}` : '';
    const when = `${esc(fmtDate(r.ts, r.date))}${r.time ? ' ' + esc(r.time) : ''}`;

    if (r._type === 'checklists') {
        const c = checklistView(r);
        const key = `${r._type}:${r._id}`;
        const open = expandedChk.has(key);
        const rows = (open ? c.items : c.items.slice(0, QA_PREVIEW)).map(it =>
            `<div class="qa"><span class="qa-q">${esc(it.q)}</span><span class="qa-a ${it.a ? it.k : 'empty'}">${esc(it.a || '—')}</span></div>`).join('');
        const toggle = c.items.length > QA_PREVIEW
            ? `<button class="qa-toggle" data-toggle="${key}">${open ? 'Mostrar menos' : `Ver todas as ${c.items.length} perguntas`}</button>` : '';
        return `
            <div class="list-item tall" data-type="${r._type}" data-id="${r._id}">
                <div class="row-top">
                    <i class="ico ${meta.cls}">${ICONS[meta.icon]}</i>
                    <div class="item-main"><span class="item-title">${esc(meta.label)}${who}</span><span class="item-date">${when}</span></div>
                    <div class="item-side">${c.status ? `<span class="badge ${c.sk}">${esc(c.status)}</span>` : ''}</div>
                </div>
                ${c.obs ? `<div class="qa-obs">${esc(c.obs)}</div>` : ''}
                ${rows ? `<div class="qa-list">${rows}</div>` : ''}
                ${toggle}
            </div>`;
    }
    const s = recordSummary(r);
    return `
        <div class="list-item" data-type="${r._type}" data-id="${r._id}">
            <i class="ico ${meta.cls}">${ICONS[meta.icon]}</i>
            <div class="item-main">
                <span class="item-title">${esc(meta.label)}${who}</span>
                <span class="item-detail">${esc(s.detail)}</span>
            </div>
            <div class="item-side">
                <span class="item-value">${esc(s.value)}</span>
                <span class="item-date">${when}</span>
            </div>
        </div>`;
}

function renderList(containerId, tipos) {
    const container = $('list-' + containerId);
    if (!container) return;

    if (!tipos.length) {
        container.innerHTML = '<p class="empty-msg">Nenhum tipo de registro selecionado.<br>Escolha em <strong>Config. › Tela principal</strong>.</p>';
        return;
    }
    const all = tipos.flatMap(t => records[t]);
    const list = all.filter(matchesVehicle).sort((a, b) => b.ts - a.ts);

    if (!list.length) {
        let hint = '';
        const semVeiculo = all.filter(r => !r.vid).length;
        if (currentVehicleId !== 'all' && all.length && semVeiculo)
            hint = `<br><small>${semVeiculo} registro(s) não puderam ser ligados a nenhum veículo. Escolha “Todos os veículos” para vê-los.</small>`;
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
            const tg = e.target.closest('[data-toggle]');
            if (tg) { const k = tg.dataset.toggle; expandedChk.has(k) ? expandedChk.delete(k) : expandedChk.add(k); renderActiveList(); return; }
            if (e.target.closest('[data-more]')) { shown[id] += PAGE; renderActiveList(); return; }
            const item = e.target.closest('.list-item');
            if (item) abrirEdicao(item.dataset.type, +item.dataset.id);
        });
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
    const role = f.role ? `data-role="${f.role}"` : '';
    const common = `class="dynamic-input" data-field="${idx}" ${role} ${f.req ? 'required' : ''}`;
    let input;
    if (f.type === 'vehicle') {
        const opts = vehicles.map(v => {
            const val = v.placa !== '—' ? v.placa : v.id;
            const extra = v.placa !== '—' && norm(v.placa) !== norm(vName(v)) ? ` · ${v.placa}` : '';
            return `<option value="${esc(val)}" ${v.id === value || val === value ? 'selected' : ''}>${esc(vName(v) + extra)}</option>`;
        }).join('');
        input = `<select ${common}>${opts || '<option value="">Nenhum veículo cadastrado</option>'}</select>`;
    } else if (f.type === 'select') {
        input = `<select ${common}>${f.options.map(o => `<option ${norm(o) === norm(value) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    } else if (f.type === 'textarea') {
        input = `<textarea ${common} rows="3">${esc(value)}</textarea>`;
    } else if (f.type === 'calc') {
        input = `<input type="text" readonly placeholder="Calculado automaticamente" value="${esc(value)}" ${common}>`;
    } else {
        input = `<input type="${f.type}" ${f.step ? `step="${f.step}"` : ''} ${f.type === 'number' ? 'inputmode="decimal"' : ''} value="${esc(value)}" ${common}>`;
    }
    return `<div class="form-group ${f.half ? 'half' : ''}"><label>${esc(f.label)}</label>${input}</div>`;
}

// Odômetro: distância = final − inicial (calculada na hora)
function wireOdometer(root = document.getElementById('modal-fields')) {
    const ini = root.querySelector('[data-role="odoIni"]');
    const fim = root.querySelector('[data-role="odoFim"]');
    const dist = root.querySelector('[data-role="dist"]');
    if (!ini || !fim || !dist) return;
    const upd = () => {
        if (ini.value !== '' && fim.value !== '') {
            const d = Math.round((num(fim.value) - num(ini.value)) * 10) / 10;
            fim.setCustomValidity(d < 0 ? 'O odômetro final deve ser maior que o inicial' : '');
            dist.value = d >= 0 ? String(d) : '';
        } else { fim.setCustomValidity(''); dist.value = ''; }
    };
    ini.addEventListener('input', () => { ini.dataset.touched = '1'; upd(); });
    fim.addEventListener('input', upd);
    upd();
}

// Odômetro final da ÚLTIMA viagem (percurso) do veículo
function lastTripOdometer(vid) {
    const trips = records.percursos
        .filter(r => r.vid === vid && num(cell(r, K_ODO_FIM)) > 0)
        .sort((a, b) => (b.ts - a.ts) || (b._id - a._id));
    return trips.length ? num(cell(trips[0], K_ODO_FIM)) : 0;
}

// Pergunta se quer usar o odômetro final da última viagem como odômetro inicial
function askUseLastOdometer(root, vid) {
    root.querySelector('.odo-ask')?.remove();
    const ini = root.querySelector('[data-role="odoIni"]');
    if (!ini || ini.value !== '') return;
    const last = vid ? lastTripOdometer(vid) : 0;
    if (!last) return;
    const box = document.createElement('div');
    box.className = 'form-group odo-ask';
    box.innerHTML = `
        <div class="odo-ask-text">Usar o odômetro final da última viagem (<strong>${esc(dec(last, 1))} km</strong>) como odômetro inicial?</div>
        <div class="odo-ask-btns">
            <button type="button" class="btn btn-primary" data-odo="yes">Sim, usar</button>
            <button type="button" class="btn btn-secondary" data-odo="no">Não, digitar</button>
        </div>`;
    ini.closest('.form-group').before(box);
    box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-odo]');
        if (!b) return;
        if (b.dataset.odo === 'yes') { ini.value = String(last); ini.dispatchEvent(new Event('input')); }
        else ini.focus();
        box.remove();
    });
}

function abrirAdicao(tipo) {
    modalType = tipo; editingIndex = -1;
    $('modal-title').textContent = 'Novo ' + TYPE_META[tipo].label.toLowerCase();
    $('modal-delete-btn').classList.add('hidden');

    const selected = findVehicle(currentVehicleId) || vehicles[0];
    $('modal-fields').innerHTML = FIELDS[tipo].map((f, i) => {
        let val = '';
        if (f.def === 'today') val = todayISO();
        if (f.def === 'now') val = nowHM();
        if (f.type === 'vehicle' && selected) val = selected.placa !== '—' ? selected.placa : selected.id;
        return fieldHtml(f, i, val);
    }).join('');

    if (tipo === 'percursos') {
        wireOdometer();
        const root = $('modal-fields');
        const sel = root.querySelector('select[data-field="2"]');
        const ask = () => askUseLastOdometer(root, vehicleFromValue(sel?.value)?.id);
        sel?.addEventListener('change', ask);   // trocou de veículo: pergunta de novo
        ask();
    }
    $('dynamic-modal').classList.remove('hidden');
}

function abrirEdicao(tipo, index) {
    const r = records[tipo].find(x => x._id === index);
    if (!r) return;
    modalType = tipo; editingIndex = index;
    $('modal-title').textContent = 'Editar ' + TYPE_META[tipo].label.toLowerCase();
    $('modal-delete-btn').classList.remove('hidden');

    const iIni = colIndex(r.headers, K_ODO_INI), iFim = colIndex(r.headers, K_ODO_FIM), iDist = distIndex(r.headers);
    const hasOdo = tipo === 'percursos' && iIni !== -1 && iFim !== -1 && iDist !== -1;

    $('modal-fields').innerHTML = r.headers.map((h, i) => {
        const hn = norm(h);
        const raw = String(r.rowData[i] ?? '');
        let type = 'text', val = raw;
        if (['data', 'date', 'dia'].includes(hn)) {
            type = 'date';
            const ts = parseDate(raw);
            val = ts ? isoOf(new Date(ts)) : '';
        } else if (['hora', 'time'].includes(hn)) type = 'time';

        const role = hasOdo ? (i === iIni ? 'odoIni' : i === iFim ? 'odoFim' : i === iDist ? 'dist' : '') : '';
        const long = type === 'text' && (raw.length > 40 || raw.includes('\n'));
        const attrs = `class="dynamic-input" data-col="${i}" ${role ? `data-role="${role}"` : ''} ${role === 'dist' ? 'readonly' : ''}`;
        const field = long
            ? `<textarea ${attrs} rows="3">${esc(raw)}</textarea>`
            : `<input type="${type}" ${role && role !== 'dist' ? 'inputmode="decimal"' : ''} ${attrs} value="${esc(val)}">`;
        const half = type !== 'text' || raw.length <= 14;
        return `<div class="form-group ${half ? 'half' : ''}"><label class="${h.length > 28 ? 'long-label' : ''}">${esc(h)}</label>${field}</div>`;
    }).join('');

    if (hasOdo) wireOdometer();
    $('dynamic-modal').classList.remove('hidden');
}

// ============ SALVAR / EXCLUIR ============
const writeNode = (tipo, headers, rows) => update(ref(db, NODES[tipo]), { headers, rows });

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
                let i = f.role === 'dist' ? distIndex(headers) : colIndex(headers, f.keys);
                if (i === -1) { headers.push(f.label); rows.forEach(rw => rw.push('')); row.push(''); i = headers.length - 1; }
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
            $('hero').classList.toggle('hidden', activeTab === 'configuracoes');   // sem seletor de veículo em Configurações
            window.scrollTo({ top: 0 });
            if (appStarted) renderActiveList();
        };
    });
}

// ============ EQUIPE (somente administradores) ============
function carregarEquipe() {
    const unsub = onValue(ref(db, usersNode), (snap) => {
        team = [];
        snap.forEach(c => {
            const v = c.val();
            if (!v || typeof v !== 'object') return;
            team.push({
                key: c.key,
                name: v.name || v.nome || v.displayName || '(sem nome)',
                email: v.email || '',
                admin: isAdminRec(v),
                setor: isSetorRec(v),
                appAccess: v.appAccess !== false,
                lastAccess: v.appUltimoAcesso || '',
                device: v.appDispositivo || '',
                self: c.key === currentUser?.uid || c.key === myAccess?.key
            });
        });
        const rank = (m) => m.admin ? 0 : m.setor ? 1 : 2;
        team.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
        renderTeam();
    }, (err) => {
        console.error('[Equipe]', err);
        $('team-list').innerHTML = '<p class="hint">Não foi possível carregar a equipe (verifique as regras do banco).</p>';
    });
    unsubscribers.push(unsub);
}

function renderTeam() {
    if (!team.length) { $('team-list').innerHTML = '<p class="hint">Nenhum usuário encontrado.</p>'; return; }
    $('team-list').innerHTML = team.map(m => {
        const tag = m.admin ? '<span class="role-tag admin">Administrador</span>'
            : m.setor ? '<span class="role-tag setor">Setor</span>' : '<span class="role-tag">Usuário comum · sem acesso</span>';
        const canToggle = m.setor && !m.admin && !m.self;
        return `
            <div class="team-row">
                <div class="team-avatar">${esc((m.name || '?').charAt(0).toUpperCase())}</div>
                <div class="team-info"><div class="team-name">${esc(m.name)}</div><div class="team-mail">${esc(m.email)}</div>${tag}</div>
                ${m.admin || m.setor ? `<input type="checkbox" class="switch" data-team="${esc(m.key)}" ${m.appAccess ? 'checked' : ''} ${canToggle ? '' : 'disabled'} aria-label="Acesso ao app">` : ''}
            </div>`;
    }).join('');
}

function setupTeam() {
    $('team-list').addEventListener('change', async (e) => {
        const sw = e.target.closest('[data-team]');
        if (!sw) return;
        try {
            await update(ref(db, `${usersNode}/${sw.dataset.team}`), { appAccess: sw.checked });
            toast(sw.checked ? 'Acesso ao app liberado' : 'Acesso ao app bloqueado', 'success');
        } catch (err) {
            sw.checked = !sw.checked;
            toast('Não foi possível alterar: ' + (err.message || err), 'error');
        }
    });

    // "Configurar Equipe": abre a pergunta, mas as duas opções AINDA NÃO fazem nada.
    const sheet = $('team-sheet');
    $('btn-team-config').onclick = () => sheet.classList.remove('hidden');
    sheet.querySelector('.action-sheet-overlay').onclick = () => sheet.classList.add('hidden');
    $('team-cancel').onclick = () => sheet.classList.add('hidden');
    $('team-edit-nick').onclick = () => { /* sem funcionalidade por enquanto */ };
    $('team-delete-all').onclick = () => { /* sem funcionalidade por enquanto */ };
}

// ============ NOTIFICAÇÕES (enviadas pelo site principal) ============
const NOTIF_TYPES = { info: 'Info', success: 'Sucesso', warning: 'Aviso', danger: 'Urgente' };
const notifRead = (n) => !!(n.readBy && currentUser && n.readBy[currentUser.uid]);

function fmtDateTime(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function carregarNotificacoes() {
    const unsub = onValue(ref(db, 'notifications'), (snap) => {
        const list = [];
        snap.forEach(c => { const v = c.val(); if (v && typeof v === 'object') list.push({ ...v, id: c.key }); });
        notifs = list
            .filter(n => n.active !== false && (n.target === 'all' || n.target === currentUser?.uid))
            .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

        // aviso rápido quando chega uma notificação nova com o app aberto
        if (notifSeen) notifs.filter(n => !notifSeen.has(n.id) && !notifRead(n)).forEach(n => toast('Nova notificação: ' + (n.title || '')));
        notifSeen = new Set(notifs.map(n => n.id));

        updateNotifBadge();
        if (!$('notif-sheet').classList.contains('hidden')) renderNotifList();
    }, (err) => console.warn('[Notificações]', err.code || err.message));
    unsubscribers.push(unsub);
}

function updateNotifBadge() {
    const n = notifs.filter(x => !notifRead(x)).length;
    const b = $('notif-badge');
    b.textContent = n > 99 ? '99+' : String(n);
    b.classList.toggle('hidden', n === 0);
}

function renderNotifList() {
    const box = $('notif-list');
    if (!notifs.length) { box.innerHTML = '<p class="empty-msg">Nenhuma notificação.</p>'; return; }
    box.innerHTML = notifs.map(n => {
        const type = NOTIF_TYPES[n.type] ? n.type : 'info';
        return `
            <div class="notif-card ${type} ${notifRead(n) ? '' : 'unread'}">
                <div class="notif-top">
                    <div class="notif-title">${esc(n.title || 'Sem título')}</div>
                    <span class="notif-type ${type}">${NOTIF_TYPES[type]}</span>
                </div>
                <div class="notif-msg">${esc(n.message || '')}</div>
                <div class="notif-foot"><span>Enviado por ${esc(n.senderName || 'Admin')}</span><span>${esc(fmtDateTime(n.timestamp))}</span></div>
            </div>`;
    }).join('');
}

function openNotifs() {
    renderNotifList();
    $('notif-sheet').classList.remove('hidden');
    // marca como lidas (igual ao site principal)
    notifs.filter(n => !notifRead(n)).forEach(n => {
        set(ref(db, `notifications/${n.id}/readBy/${currentUser.uid}`), true).catch(e => console.warn('[Notificações]', e.code || e.message));
    });
}

function setupNotifs() {
    $('notif-btn').onclick = openNotifs;
    $('notif-close').onclick = () => $('notif-sheet').classList.add('hidden');
    $('notif-sheet').addEventListener('click', (e) => { if (e.target.id === 'notif-sheet') $('notif-sheet').classList.add('hidden'); });
}

// ============ ACESSOS ============
function fmtWhen(iso) {
    if (!iso) return 'Nunca acessou';
    const d = new Date(iso);
    if (isNaN(d)) return '—';
    const min = Math.floor((Date.now() - d) / 60000);
    if (min < 1) return 'Agora';
    if (min < 60) return `há ${min} min`;
    const hm = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === new Date().toDateString()) return `Hoje ${hm}`;
    if (d.toDateString() === new Date(Date.now() - 864e5).toDateString()) return `Ontem ${hm}`;
    return d.toLocaleDateString('pt-BR') + ' ' + hm;
}

function openAccess() {
    const box = $('access-list');
    if (isAdmin && team.length) {
        // administrador vê todos os usuários e quando acessaram o app pela última vez
        const rows = [...team].sort((a, b) => new Date(b.lastAccess || 0) - new Date(a.lastAccess || 0));
        box.innerHTML = rows.map(m => {
            const allowed = (m.admin || m.setor) && m.appAccess;
            const perfil = m.admin ? 'Administrador' : m.setor ? 'Setor' : 'Usuário comum';
            const estado = allowed ? 'Com acesso ao app' : (m.admin || m.setor) ? 'Acesso bloqueado' : 'Sem acesso ao app';
            return `
                <div class="access-row">
                    <span class="access-state ${allowed ? 'on' : 'off'}"></span>
                    <div class="access-info">
                        <div class="access-name">${esc(m.name)}${m.self ? ' (você)' : ''}</div>
                        <div class="access-meta">${esc(perfil)} · ${esc(estado)}${m.device ? '<br>' + esc(m.device) : ''}</div>
                    </div>
                    <div class="access-when">${esc(fmtWhen(m.lastAccess))}</div>
                </div>`;
        }).join('');
    } else {
        // usuário de setor vê o próprio acesso
        const name = currentUser?.displayName || currentUser?.email || 'Você';
        box.innerHTML = `
            <div class="access-row">
                <span class="access-state on"></span>
                <div class="access-info">
                    <div class="access-name">${esc(name)} (você)</div>
                    <div class="access-meta">Setor · Com acesso ao app<br>${esc(deviceLabel())}${myAccess?.previous ? '<br>Acesso anterior: ' + esc(fmtWhen(myAccess.previous)) : ''}</div>
                </div>
                <div class="access-when">Agora</div>
            </div>`;
    }
    $('access-sheet').classList.remove('hidden');
}

function setupAccess() {
    $('btn-access').onclick = openAccess;
    $('access-close').onclick = () => $('access-sheet').classList.add('hidden');
    $('access-sheet').querySelector('.action-sheet-overlay').onclick = () => $('access-sheet').classList.add('hidden');
}

// ============ CONFIGURAÇÕES ============
function renderStatus() {
    const net = $('cfg-net');
    net.textContent = navigator.onLine ? 'Online' : 'Offline';
    net.className = 'info-value ' + (navigator.onLine ? 'online' : 'offline');
    $('cfg-sync').textContent = lastSync ? lastSync.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
    $('cfg-version').textContent = 'v' + APP_VERSION;
    $('cfg-count').textContent = dec(Object.values(records).reduce((s, l) => s + l.length, 0), 0);
}

function renderVehicleConfig() {
    const sig = vehicles.map(v => v.id + v.nome).join('|');
    const sel = $('cfg-vehicle');
    sel.innerHTML = `<option value="last">Último usado</option><option value="all">Todos os veículos</option>` +
        vehicles.map(v => `<option value="${esc(v.id)}">${esc(vName(v))}</option>`).join('');
    sel.value = prefs.defaultVehicle;
    if (sel.value !== prefs.defaultVehicle) sel.value = 'last';

    if (sig === vehSig) return;   // não refaz os campos de nome enquanto a pessoa digita
    vehSig = sig;
    renderAliasList();
}

function renderAliasList() {
    const brandOptions = (cur) => `<option value="">Marca: automática</option>` +
        Object.entries(BRANDS_INFO).map(([k, b]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${esc(b.label)}</option>`).join('');
    $('alias-list').innerHTML = vehicles.map(v => {
        const auto = detectBrand(v);
        const shown = brandOf(v);
        return `
        <div class="alias-row">
            <div class="alias-head"><span class="alias-logo ${shown ? 'has-logo' : ''}">${brandLogoHtml(shown)}</span>
                <small>${esc(v.nome)}${v.placa !== '—' ? ' · ' + esc(v.placa) : ''}</small></div>
            <input type="text" maxlength="24" data-alias="${esc(v.id)}" placeholder="${esc(autoShortName(v))}" value="${esc(prefs.aliases[v.id] || '')}">
            <select data-brand="${esc(v.id)}" aria-label="Marca">${brandOptions(prefs.brands[v.id] || '')}</select>
            ${!auto && !prefs.brands[v.id] ? '<small class="hint" style="margin:-6px 0 6px">Marca não reconhecida: escolha acima para mostrar o logo.</small>' : ''}
        </div>`;
    }).join('') || '<p class="hint">Nenhum veículo cadastrado.</p>';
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
    const markPalette = () => document.querySelectorAll('#palette-grid .swatch')
        .forEach(b => b.classList.toggle('active', b.dataset.palette === (prefs.palette || 'verde')));
    $('palette-grid').addEventListener('click', (e) => {
        const b = e.target.closest('[data-palette]');
        if (!b) return;
        prefs.palette = b.dataset.palette; savePrefs(); applyPrefs(); markPalette();
    });
    markPalette();
    document.querySelectorAll('[data-home]').forEach(cb => {
        cb.checked = !!prefs.homeTypes[cb.dataset.home];
        cb.onchange = () => { prefs.homeTypes[cb.dataset.home] = cb.checked; savePrefs(); resetPaging(); renderActiveList(); };
    });

    $('cfg-theme').onchange = (e) => { prefs.theme = e.target.value; savePrefs(); applyPrefs(); };
    $('cfg-compact').onchange = (e) => { prefs.compact = e.target.checked; savePrefs(); applyPrefs(); };
    $('cfg-vehicle').onchange = (e) => { prefs.defaultVehicle = e.target.value; savePrefs(); toast('Preferência salva', 'success'); };
    $('alias-list').addEventListener('change', (e) => {
        const bsel = e.target.closest('[data-brand]');
        if (bsel) {   // marca escolhida manualmente
            if (bsel.value) prefs.brands[bsel.dataset.brand] = bsel.value; else delete prefs.brands[bsel.dataset.brand];
            savePrefs();
            renderAliasList(); renderVehiclePicker(); renderVehicleSheet();
            return;
        }
        const inp = e.target.closest('[data-alias]');
        if (!inp) return;
        const val = inp.value.trim();
        if (val) prefs.aliases[inp.dataset.alias] = val; else delete prefs.aliases[inp.dataset.alias];
        savePrefs();
        renderVehiclePicker(); renderVehicleSheet(); renderActiveList();
        const sel = $('cfg-vehicle'); const cur = sel.value;
        sel.innerHTML = `<option value="last">Último usado</option><option value="all">Todos os veículos</option>` +
            vehicles.map(v => `<option value="${esc(v.id)}">${esc(vName(v))}</option>`).join('');
        sel.value = cur;
    });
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

// Qualquer erro inesperado aparece na tela de login (ajuda a achar o problema)
window.addEventListener('error', (e) => {
    if (!$('login-screen').classList.contains('hidden') && e.message) loginMsg('Erro no aplicativo: ' + e.message);
});
window.addEventListener('unhandledrejection', (e) => {
    if (!$('login-screen').classList.contains('hidden')) loginMsg('Erro: ' + (e.reason?.message || e.reason || 'desconhecido'));
});

// ============ INICIALIZAÇÃO ÚNICA ============
function init() {
    fillIcons();
    applyPrefs();
    setupAuthUI();
    setupNavegacao();
    setupLists();
    setupVehiclePicker();
    setupActionSheet();
    setupModal();
    setupConfiguracoes();
    setupTeam();
    setupNotifs();
    setupAccess();
    renderStatus();
}
init();

// ============ SERVICE WORKER ============
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
