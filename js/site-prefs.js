// ============================================================
// SSOT - PREFERÊNCIAS DO SITE (v1.0)
// Cores do site, animações e barra lateral recolhida.
//
// Onde fica salvo:
//   users/{uid}/settings/theme            → escolha PESSOAL (só desta conta)
//   users/{uid}/settings/sidebarCollapsed → barra lateral recolhida (pessoal)
//   users/{uid}/settings/menuDividers     → divisórias do menu (linha + nome da categoria, pessoal)
//   users/{uid}/settings/defaultVehicle   → veículo que já vem escolhido na área Operações (pessoal)
//   siteSettings/theme                    → escolha para TODOS (só administrador)
//   siteSettings/tabAccess/{setor|mobile} → guias ocultas para o perfil Setor e para o
//                                           app Mobile (só administrador altera)
//
// Regra de prioridade: vale a escolha mais recente. Se o administrador
// salvar "para todos" depois da escolha pessoal de alguém, a dele passa a
// valer; se a pessoa escolher de novo depois, a dela volta a valer.
// ============================================================

import {
    ref, onValue, update, set, remove
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

import { showNotification, escapeHtml } from './utils.js';
import { addHistory } from './history.js';

// ============================================================
// PALETAS (as cores em si ficam no style.css, em html[data-palette])
// ============================================================
export const PALETTES = [
    { id: 'azul',         label: 'Azul',         note: 'Padrão',    swatch: 'linear-gradient(135deg,#3498db,#2980b9)' },
    { id: 'laranja',      label: 'Laranja',      note: 'Gradiente', swatch: 'linear-gradient(135deg,#f6a21a 0%,#f26a1b 55%,#e04a2f 100%)' },
    { id: 'lilas-oceano', label: 'Lilás oceano', note: 'Gradiente', swatch: 'linear-gradient(135deg,#b794f4 0%,#7f9cf5 50%,#38bdf8 100%)' },
    { id: 'verde',        label: 'Verde',        note: 'Gradiente', swatch: 'linear-gradient(135deg,#38bd84 0%,#1f9d6a 100%)' },
    { id: 'roxo',         label: 'Roxo',         note: 'Gradiente', swatch: 'linear-gradient(135deg,#4a1d7a 0%,#7b4bc4 58%,#3cc7d8 100%)' },
    { id: 'oceano',       label: 'Oceano',       note: 'Gradiente', swatch: 'linear-gradient(135deg,#0a4f7d 0%,#1a8fc9 60%,#62cbe9 100%)' },
    { id: 'abobora',      label: 'Abóbora',      note: 'Gradiente', swatch: 'linear-gradient(135deg,#a8231c 0%,#e0502f 60%,#f39a52 100%)' },
    { id: 'grafite',      label: 'Grafite',      note: 'Sóbrio',    swatch: 'linear-gradient(135deg,#2d3138,#4b5360)' }
];
const PALETTE_IDS = PALETTES.map(p => p.id);
const DEFAULT_PALETTE = 'azul';

function defaultAnimations() {
    try {
        return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) { return true; }
}

// ============================================================
// ESTADO
// ============================================================
let _db = null;
let _user = null;
let _isAdmin = false;
let _personal = null;          // { palette, animations, setAt }
let _global = null;            // { palette, animations, updatedAt, updatedBy }
let _sidebarCollapsed = false;
let _dividers = {};             // { tabId: 'Nome da categoria' }  (pessoais)
let _hasPersonalDividers = false;
let _globalDividers = {};       // as que o administrador aplicou para TODAS as contas
let _defaultVehicle = '';       // id do veículo padrão (área Operações)
let _tabAccess = {};            // { setor: { hidden: [...] }, mobile: { hidden: [...] } }
let _unsubs = [];
let _draft = null;             // { palette, animations } enquanto a pessoa escolhe
let _toggleBound = false;

export function setSitePrefsContext(db, user, isAdmin) {
    _db = db;
    _user = user;
    _isAdmin = !!isAdmin && user?.role === 'admin';   // "salvar para todos" é só de administrador (igual às regras do banco)
}

// ============================================================
// TEMA — cálculo e aplicação
// ============================================================
function validPalette(id) {
    return PALETTE_IDS.includes(id) ? id : null;
}

function effectiveTheme() {
    let src = null;
    if (_personal && _global) {
        src = Number(_global.updatedAt || 0) > Number(_personal.setAt || 0) ? _global : _personal;
    } else {
        src = _personal || _global;
    }
    return {
        palette: validPalette(src?.palette) || DEFAULT_PALETTE,
        animations: (src && typeof src.animations === 'boolean') ? src.animations : defaultAnimations()
    };
}

export function applyTheme(theme) {
    const t = theme || effectiveTheme();
    const root = document.documentElement;
    root.setAttribute('data-palette', validPalette(t.palette) || DEFAULT_PALETTE);
    root.setAttribute('data-anim', t.animations ? 'on' : 'off');
}

function applyEffective() {
    applyTheme(effectiveTheme());
    refreshThemeUI();
}

// ============================================================
// ASSINATURAS (tempo real)
// ============================================================
export function subscribeSitePrefs() {
    unsubscribeSitePrefs();
    if (!_db || !_user) return Promise.resolve();

    return new Promise((resolve) => {
        const got = { p: false, g: false };
        const timer = setTimeout(resolve, 2500);   // nunca trava a entrada no sistema
        const mark = (k) => {
            if (got[k]) return;
            got[k] = true;
            if (got.p && got.g) { clearTimeout(timer); resolve(); }
        };

        _unsubs.push(onValue(ref(_db, `users/${_user.uid}/settings`), (snap) => {
            const s = snap.val() || {};
            _personal = (s.theme && typeof s.theme === 'object') ? s.theme : null;
            _sidebarCollapsed = s.sidebarCollapsed === true;

            const hadPersonal = _hasPersonalDividers;
            _hasPersonalDividers = !!(s.menuDividers && typeof s.menuDividers === 'object');
            const nextDividers = _hasPersonalDividers ? s.menuDividers : {};
            const dividersChanged = JSON.stringify(nextDividers) !== JSON.stringify(_dividers) || hadPersonal !== _hasPersonalDividers;
            _dividers = nextDividers;
            const nextVehicle = typeof s.defaultVehicle === 'string' ? s.defaultVehicle : '';
            const vehicleChanged = nextVehicle !== _defaultVehicle;
            _defaultVehicle = nextVehicle;

            applyEffective();
            applySidebarState();
            mark('p');

            if (dividersChanged && typeof window.__onMenuDividersChanged === 'function') window.__onMenuDividersChanged();
            if (vehicleChanged && typeof window.__onDefaultVehicleChanged === 'function') window.__onDefaultVehicleChanged();
        }, (err) => {
            console.warn('[SitePrefs] pessoal:', err?.code || err?.message);
            mark('p');
        }));

        // se um administrador mudar o perfil desta conta (ex.: para Setor), avisa o sistema
        _unsubs.push(onValue(ref(_db, `users/${_user.uid}/role`), (snap) => {
            const role = snap.val();
            if (role && typeof window.__onRoleChanged === 'function') window.__onRoleChanged(role);
        }, () => { /* sem permissão de leitura: ignora */ }));

        // guias liberadas para Setor e Mobile (definidas pelo administrador)
        _unsubs.push(onValue(ref(_db, 'siteSettings/tabAccess'), (snap) => {
            _tabAccess = snap.val() || {};
            if (typeof window.__onTabAccessChanged === 'function') window.__onTabAccessChanged();
        }, (err) => console.warn('[SitePrefs] guias:', err?.code || err?.message)));

        // divisórias aplicadas pelo administrador para todas as contas
        _unsubs.push(onValue(ref(_db, 'siteSettings/menuDividers'), (snap) => {
            const v = snap.val();
            _globalDividers = (v && typeof v === 'object') ? v : {};
            if (typeof window.__onMenuDividersChanged === 'function') window.__onMenuDividersChanged();
        }, (err) => console.warn('[SitePrefs] divisórias gerais:', err?.code || err?.message)));

        _unsubs.push(onValue(ref(_db, 'siteSettings/theme'), (snap) => {
            _global = snap.val() || null;
            applyEffective();
            mark('g');
        }, (err) => {
            console.warn('[SitePrefs] geral:', err?.code || err?.message);
            mark('g');
        }));
    });
}

export function unsubscribeSitePrefs() {
    _unsubs.forEach(fn => { try { fn(); } catch (e) {} });
    _unsubs = [];
    _personal = null;
    _global = null;
    _tabAccess = {};
    _draft = null;
    _dividers = {};
    _hasPersonalDividers = false;
    _globalDividers = {};
    _defaultVehicle = '';
}

// ============================================================
// DIVISÓRIAS DO MENU E VEÍCULO PADRÃO (preferências pessoais, salvas na conta)
// ============================================================
// As da própria conta valem primeiro; se a conta não tiver as suas, vale a do administrador
export function getMenuDividers() { return { ...(_hasPersonalDividers ? _dividers : _globalDividers) }; }
export function hasPersonalMenuDividers() { return _hasPersonalDividers; }
export function getGlobalMenuDividers() { return { ..._globalDividers }; }

function cleanDividers(map) {
    const clean = {};
    Object.entries(map || {}).forEach(([tabId, name]) => {
        if (/^[A-Za-z0-9_-]+$/.test(tabId)) clean[tabId] = String(name == null ? '' : name).trim().slice(0, 30);
    });
    return clean;
}

// Administrador: aplica estas divisórias para TODAS as contas (ou remove, se vazio)
export async function saveGlobalMenuDividers(map) {
    if (!_db || !_user) return false;
    const clean = cleanDividers(map);
    try {
        await set(ref(_db, 'siteSettings/menuDividers'), Object.keys(clean).length ? clean : null);
        return true;
    } catch (err) {
        console.warn('[SitePrefs] divisórias gerais:', err?.code || err?.message);
        const denied = err && (err.code === 'PERMISSION_DENIED' || /permission/i.test(err.message || ''));
        showNotification('Erro', denied
            ? 'O banco não permitiu salvar para todos. Libere a escrita de "siteSettings" para administradores nas regras.'
            : 'Não foi possível aplicar para todas as contas.', 'danger');
        return false;
    }
}

export async function saveMenuDividers(map) {
    if (!_db || !_user) return false;
    const clean = {};
    Object.entries(map || {}).forEach(([tabId, name]) => {
        if (/^[A-Za-z0-9_-]+$/.test(tabId)) clean[tabId] = String(name == null ? '' : name).trim().slice(0, 30);
    });
    try {
        await set(ref(_db, `users/${_user.uid}/settings/menuDividers`), Object.keys(clean).length ? clean : null);
        return true;
    } catch (err) {
        console.warn('[SitePrefs] divisórias:', err?.code || err?.message);
        showNotification('Erro', 'Não foi possível salvar as divisórias.', 'danger');
        return false;
    }
}

export function getDefaultVehicle() { return _defaultVehicle; }

export async function saveDefaultVehicle(id) {
    if (!_db || !_user) return false;
    try {
        await update(ref(_db, `users/${_user.uid}/settings`), { defaultVehicle: id || null });
        return true;
    } catch (err) {
        console.warn('[SitePrefs] veículo padrão:', err?.code || err?.message);
        showNotification('Erro', 'Não foi possível salvar o veículo padrão.', 'danger');
        return false;
    }
}

// a Frota (fleet-excel.js) lê o veículo padrão por aqui
window.getDefaultFleetVehicle = () => _defaultVehicle;

// ============================================================
// BARRA LATERAL — recolher / expandir
// ============================================================
function applySidebarState() {
    document.body.classList.toggle('menu-collapsed', _sidebarCollapsed);
    const btn = document.getElementById('sidebar-collapse-btn');
    if (btn) {
        const label = _sidebarCollapsed ? 'Expandir menu' : 'Recolher menu';
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.setAttribute('aria-expanded', String(!_sidebarCollapsed));
    }
}

export function setupSidebarToggle() {
    const header = document.querySelector('.top-menu');
    if (!header) return;

    if (!document.getElementById('sidebar-collapse-btn')) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'sidebar-collapse-btn';
        btn.className = 'sidebar-collapse-btn';
        btn.innerHTML = '<svg class="si"><use href="#i-chevron-l"/></svg>';
        header.appendChild(btn);
    }

    if (!_toggleBound) {
        _toggleBound = true;
        document.getElementById('sidebar-collapse-btn').addEventListener('click', toggleSidebar);
    }
    applySidebarState();
}

export async function toggleSidebar() {
    _sidebarCollapsed = !_sidebarCollapsed;
    applySidebarState();
    window.dispatchEvent(new Event('resize'));
    if (!_db || !_user) return;
    try {
        await update(ref(_db, `users/${_user.uid}/settings`), { sidebarCollapsed: _sidebarCollapsed });
    } catch (err) {
        console.warn('[SitePrefs] sidebar:', err?.code || err?.message);
    }
}

// ============================================================
// TELA: Configurações › Aparência
// ============================================================
function scopeHint() {
    const el = document.getElementById('theme-scope-hint');
    if (!el) return;
    const saveAll = document.getElementById('theme-save-all')?.checked;
    if (saveAll) {
        el.textContent = 'Será aplicado para TODOS os usuários do sistema.';
    } else if (_global && !_personal) {
        el.textContent = 'Hoje você usa a cor definida pelo administrador. Ao salvar, a sua escolha vale só para esta conta.';
    } else {
        el.textContent = 'A sua escolha fica salva apenas nesta conta.';
    }
}

function refreshThemeUI() {
    const box = document.getElementById('theme-settings-container');
    if (!box || !box.dataset.ready) return;
    if (!_draft) _draft = effectiveTheme();
    box.querySelectorAll('[data-palette-pick]').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-palette-pick') === _draft.palette);
    });
    const anim = document.getElementById('theme-anim');
    if (anim) anim.checked = !!_draft.animations;
    scopeHint();
}

export function renderThemeSettings() {
    const box = document.getElementById('theme-settings-container');
    if (!box) return;

    _draft = effectiveTheme();

    box.innerHTML = `
        <div class="theme-palette-grid">
            ${PALETTES.map(p => `
                <button type="button" class="theme-swatch" data-palette-pick="${p.id}" title="${escapeHtml(p.label)}">
                    <i style="background:${p.swatch};"></i>
                    <span>${escapeHtml(p.label)}</span>
                    <small>${escapeHtml(p.note)}</small>
                </button>`).join('')}
        </div>

        <label class="theme-switch-row">
            <span>
                <strong>Animações</strong>
                <small>Brilho em movimento nos botões e transições suaves. Desligue se preferir um site mais parado.</small>
            </span>
            <input type="checkbox" id="theme-anim" class="theme-switch">
        </label>

        ${_isAdmin ? `
        <label class="theme-switch-row theme-admin-row">
            <span>
                <strong>Salvar para todos</strong>
                <small>Só administradores. Aplica esta cor e este modo de animação para todas as contas.</small>
            </span>
            <input type="checkbox" id="theme-save-all" class="theme-switch">
        </label>` : ''}

        <div class="theme-actions">
            <button type="button" class="btn btn-primary btn-sm" id="theme-save-btn">
                <svg class="si"><use href="#i-save"/></svg> Salvar cores
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="theme-reset-btn">
                <svg class="si"><use href="#i-refresh"/></svg> Voltar ao padrão do site
            </button>
        </div>
        <small class="form-hint" id="theme-scope-hint"></small>
    `;
    box.dataset.ready = '1';

    box.querySelectorAll('[data-palette-pick]').forEach(btn => {
        btn.addEventListener('click', () => {
            _draft.palette = btn.getAttribute('data-palette-pick');
            applyTheme(_draft);          // pré-visualização na hora
            refreshThemeUI();
        });
    });

    document.getElementById('theme-anim')?.addEventListener('change', (e) => {
        _draft.animations = e.target.checked;
        applyTheme(_draft);
        refreshThemeUI();
    });
    document.getElementById('theme-save-all')?.addEventListener('change', scopeHint);
    document.getElementById('theme-save-btn')?.addEventListener('click', saveThemeFromUI);
    document.getElementById('theme-reset-btn')?.addEventListener('click', resetMyTheme);

    refreshThemeUI();
}

async function saveThemeFromUI() {
    if (!_db || !_user || !_draft) return;
    const btn = document.getElementById('theme-save-btn');
    const original = btn?.innerHTML;
    if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }

    const now = Date.now();
    const payload = { palette: _draft.palette, animations: !!_draft.animations };
    const saveAll = _isAdmin && document.getElementById('theme-save-all')?.checked;

    try {
        if (saveAll) {
            await set(ref(_db, 'siteSettings/theme'), {
                ...payload, updatedAt: now, updatedBy: _user.name || 'Administrador'
            });
        }
        await update(ref(_db, `users/${_user.uid}/settings`), { theme: { ...payload, setAt: now } });

        try {
            await addHistory('Cores do Site', '-',
                `${saveAll ? 'Para todos' : 'Só para a conta'}: ${_draft.palette} | Animações: ${_draft.animations ? 'sim' : 'não'}`);
        } catch (e) { /* histórico é opcional */ }

        showNotification('Cores salvas',
            saveAll ? 'A nova cor foi aplicada para todos os usuários.' : 'A cor foi salva nesta conta.', 'success');
    } catch (err) {
        console.error('[SitePrefs] salvar:', err);
        const denied = err?.code === 'PERMISSION_DENIED' || /permission/i.test(err?.message || '');
        showNotification('Erro',
            denied && saveAll
                ? 'O banco não permitiu salvar para todos. Libere a escrita de "siteSettings" para administradores nas regras.'
                : 'Não foi possível salvar as cores.',
            'danger', 7000);
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = original; }
    }
}

async function resetMyTheme() {
    if (!_db || !_user) return;
    try {
        await remove(ref(_db, `users/${_user.uid}/settings/theme`));
        _personal = null;
        _draft = null;
        applyEffective();
        showNotification('Cores', _global ? 'Voltou para a cor definida pelo administrador.' : 'Voltou para o azul padrão.', 'info');
    } catch (err) {
        console.error('[SitePrefs] reset:', err);
        showNotification('Erro', 'Não foi possível restaurar.', 'danger');
    }
}


// ============================================================
// GUIAS VISÍVEIS POR PERFIL (Setor e Mobile)
// ============================================================
export function getRoleHiddenTabs(role) {
    const raw = _tabAccess?.[role]?.hidden;
    if (!raw) return [];
    return (Array.isArray(raw) ? raw : Object.values(raw)).filter(x => typeof x === 'string');
}

export function getRoleTabsMeta(role) {
    const n = _tabAccess?.[role] || {};
    return { updatedAt: n.updatedAt || null, updatedBy: n.updatedBy || '' };
}

export async function saveRoleHiddenTabs(role, hidden) {
    if (!_db || !_user || !_isAdmin) {
        showNotification('Atenção', 'Só administradores podem alterar as guias de outros perfis.', 'warning');
        return false;
    }
    if (role !== 'setor' && role !== 'mobile') return false;

    const list = Array.from(new Set(hidden || []));
    try {
        await update(ref(_db, `siteSettings/tabAccess/${role}`), {
            hidden: list.length ? list : null,
            updatedAt: Date.now(),
            updatedBy: _user.name || 'Administrador'
        });
        try {
            await addHistory('Guias Visíveis', '-', `${role === 'setor' ? 'Perfil Setor' : 'Mobile'}: ${list.length} guia(s) oculta(s)`);
        } catch (e) { /* histórico é opcional */ }
        return true;
    } catch (err) {
        console.error('[SitePrefs] guias:', err);
        const denied = err?.code === 'PERMISSION_DENIED' || /permission/i.test(err?.message || '');
        showNotification('Erro',
            denied ? 'O banco não permitiu salvar. Libere "siteSettings" para administradores nas regras.' : 'Não foi possível salvar as guias.',
            'danger', 7000);
        return false;
    }
}
