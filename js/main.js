// ============================================================
// SSOT - MAIN (v20.8)
// Alterações v20.8:
//  - Divisórias do menu (linha + categoria) e Configurações em divisões
//  - Veículo padrão da área Operações
// Alterações v20.7:
//  - Layout para celular (menu corrigido, tabelas em cartões: mobile.js)
// Alterações v20.6:
//  - Desconexão por inatividade corrigida (session.js) + tela de aviso com botões
// Alterações v20.5:
//  - Login com Google: e-mail sem cadastro mostra aviso "Acesso não autorizado"
//    (Solicitar Cadastro / Sair) e a conta temporária do Google é removida
//  - Login com Google respeita a área (Usuário × Setor)
//  - Botão de Mapa no topo (mapa.js)
// Alterações v20.4:
//  - FIX: goToLoginFn / goToRequerimentoFn / backToSelectFn null-safe
//         (evita "Cannot read properties of null (reading 'classList')"
//          quando screen-requerimento não existe no HTML)
//  - FIX: handler keyup de senha verifica getModifierState antes de chamar
//         (evita "e.getModifierState is not a function")
//  - Herdadas todas as correções v20.3 (App Check removido)
// ============================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, get, ref, set, push } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

import { firebaseConfig } from './firebase-config.js';
import {
    TAB_TITLES, TAB_SUBTITLES, ROLE_LABELS, ADMIN_ROLES,
    SESSION_STORAGE_KEY, SESSION_ACTIVE_KEY,
    FIREBASE_LOAD_TIMEOUT, APP_VERSION,
    ROUTES, TAB_TO_ROUTE, FLEET_TAB_TO_ROUTE,
    MENU_LAYOUT_KEY, HIDDEN_TABS_KEY, DEFAULT_MENU_LAYOUT
} from './config.js';

import { showNotification, showAlert, downloadJSON, getInitials, escapeHtml } from './utils.js';
import { sstAlert, sstConfirm, sstPrompt } from './dialogs.js';

import * as Auth from './auth.js';
import * as Session from './session.js';
import * as History from './history.js';
import * as Users from './users.js';
import * as Signups from './signups.js';
import * as Requests from './requests.js';
import * as Schedule from './schedule.js';
import * as Dashboard from './dashboard.js';
import * as Trash from './trash.js';
import * as FleetExcel from './fleet-excel.js';
import * as Fleet from './fleet.js';
import * as Reports from './reports.js';
import * as Settings from './settings.js';
import * as Notifications from './notifications.js';
import * as Profile from './profile.js';
import * as ScheduleArchive from './schedule-archive.js';
import * as Apresentacao from './apresentacao.js';

// Preferências do site (cores, barra lateral) são opcionais: se o arquivo faltar, o sistema abre igual
let SitePrefs = {
    setSitePrefsContext() {}, async subscribeSitePrefs() {}, unsubscribeSitePrefs() {},
    applyTheme() {}, setupSidebarToggle() {}, renderThemeSettings() {},
    getRoleHiddenTabs() { return []; }, getRoleTabsMeta() { return {}; }, async saveRoleHiddenTabs() { return false; },
    getMenuDividers() { return {}; }, async saveMenuDividers() { return false; },
    getDefaultVehicle() { return ''; }, async saveDefaultVehicle() { return false; },
    hasPersonalMenuDividers() { return false; }, getGlobalMenuDividers() { return {}; }, async saveGlobalMenuDividers() { return false; }
};
const _sitePrefsReady = import('./site-prefs.js')
    .then((m) => { SitePrefs = m; })
    .catch((err) => console.warn('[SSOT] site-prefs.js indisponível:', err));

// ============================================================
// ESTADO GLOBAL
// ============================================================
let app, db, auth;
let currentUser = null;
let isAdmin = false;
let subscribersActive = false;
let isResuming = false;
let _loginInProgress = false;
let _enterSystemDone = false;
let _pendingDeepLink = null;
let _areaMode = null;
let _fleetCurrentTab = 'historico';
let _routerActive = false;

const AREA_KEY = 'ssot_area_';

// ============================================================
// ROUTER
// ============================================================
function parseHashRoute() {
    const raw = window.location.hash.replace(/^#\/?/, '');
    if (!raw) return null;
    return ROUTES[raw] || null;
}
function getHashRouteKey() {
    return window.location.hash.replace(/^#\/?/, '');
}
function setHashRoute(routeKey) {
    const desired = `#/${routeKey}`;
    if (window.location.hash === desired) return;
    history.replaceState(null, '', desired);
}
function clearHashRoute() {
    if (window.location.hash) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
    }
}
function updateHashForArea(area) {
    if (area === 'operacoes') {
        const route = FLEET_TAB_TO_ROUTE[_fleetCurrentTab] || 'operacoes/historico';
        setHashRoute(route);
    } else if (area === 'solicitacoes') {
        setHashRoute('solicitacoes/dashboard');
    }
}
function updateHashForTab(tabId) {
    let route = TAB_TO_ROUTE[tabId];
    if (tabId === 'admin-perfil') {
        route = _areaMode === 'operacoes' ? 'operacoes/perfil' : 'solicitacoes/perfil';
    } else if (tabId === 'admin-servicos') {
        route = _areaMode === 'operacoes' ? 'operacoes/configuracoes' : 'solicitacoes/configuracoes';
    }
    if (route) setHashRoute(route);
}
function updateHashForFleetTab(fleetTab) {
    const route = FLEET_TAB_TO_ROUTE[fleetTab];
    if (route) setHashRoute(route);
}

function applyRouteFromHash() {
    if (!_routerActive) return;
    const route = parseHashRoute();
    if (!route) return;

    if (route.type === 'screen') {
        if (currentUser) { navigateToDefaultArea(); return; }
        applyAuthScreen(route.screen, route.mode);
        return;
    }

    if (!currentUser) return;

    if (route.type === 'tab') {
        if (route.area === 'user') {
            if (isAdmin) { navigateToDefaultArea(); return; }
            gotoUserTab(route.tab);
            return;
        }
        if (route.area === 'solicitacoes' || route.area === 'operacoes') {
            if (!isAdmin) { navigateToDefaultArea(); return; }
            if (_areaMode !== route.area) {
                _areaMode = route.area;
                sessionStorage.setItem(AREA_KEY + currentUser.uid, route.area);
                updateAreaChrome(route.area);
                renderAdminMenu();
            }
            gotoAdminTab(route.tab);
            return;
        }
    }

    if (route.type === 'fleet') {
        if (!isAdmin) { navigateToDefaultArea(); return; }
        if (_areaMode !== 'operacoes') {
            _areaMode = 'operacoes';
            sessionStorage.setItem(AREA_KEY + currentUser.uid, 'operacoes');
            updateAreaChrome('operacoes');
            renderAdminMenu();
        }
        activateFleetTab(route.tab);
        return;
    }
}

function applyAuthScreen(screen, mode) {
    if (screen === 'login') goToLoginFn(mode || 'user', true);
    else if (screen === 'requerimento') goToRequerimentoFn(true);
    else if (screen === 'select') backToSelectFn(true);
}

function navigateToDefaultArea() {
    if (!currentUser) return;
    if (isAdmin) {
        const savedArea = sessionStorage.getItem(AREA_KEY + currentUser.uid);
        if (savedArea === 'operacoes' || savedArea === 'solicitacoes') {
            _areaMode = savedArea;
            updateAreaChrome(savedArea);
            renderAdminMenu();
            updateHashForArea(savedArea);
        } else {
            _areaMode = null;
            showAreaSelectModal();
        }
    } else {
        gotoUserTab('user-solicitacoes');
        setHashRoute('user/solicitar');
    }
}

function updateAreaChrome(area) {
    const bc = document.getElementById('breadcrumb-area');
    if (bc) bc.textContent = area === 'operacoes' ? 'Operações' : 'Solicitações';
    const btn = document.getElementById('area-switch-btn');
    if (btn) btn.classList.remove('hidden');
    const importBtn = document.getElementById('import-icon-btn');
    if (importBtn) {
        if (area === 'operacoes') importBtn.classList.remove('hidden');
        else importBtn.classList.add('hidden');
    }
}

window.addEventListener('hashchange', () => applyRouteFromHash());

// ============================================================
// INIT
// ============================================================
function init() {
    console.log(`[SSOT] Inicializando v${APP_VERSION}...`);

    app = initializeApp(firebaseConfig);
    db = getDatabase(app);
    auth = getAuth(app);
    window._db = db;

    Signups.setSignupsContext(db, null, false);
    window._addHistoryInternal = (action, num, details) => History.addHistory(action, num, details).catch(() => {});
    window._getUsersForNotif = () => Users.getUsers();

    const params = new URLSearchParams(window.location.search);
    const reqId = params.get('request');
    if (reqId) _pendingDeepLink = reqId;

    applyMenuLayout(getMenuLayout());

    Settings.setupServices();
    updateNetworkStatus();
    setupEventListeners();
    setupGlobalExports();
    setupFormTabs();
    setupUsersTabs();
    setupMobileSidebar();
    setupScrollLock();

    const safetyTimeout = setTimeout(() => {
        const loading = document.getElementById('conn-loading');
        if (loading && !loading.classList.contains('hidden')) {
            loading.classList.add('hidden');
            document.getElementById('login-page')?.classList.remove('hidden');
        }
    }, FIREBASE_LOAD_TIMEOUT);

    onAuthStateChanged(auth, async (user) => {
        clearTimeout(safetyTimeout);
        if (_loginInProgress) return;
        if (_enterSystemDone && user && currentUser && currentUser.uid === user.uid) return;
        if (user) await handleUserLoggedIn(user);
        else handleUserLoggedOut();
    });
}

// ============================================================
// SCROLL LOCK — bloqueia scroll do body quando overlay estiver ativo
// ============================================================
function setupScrollLock() {
    const targets = document.querySelectorAll('.modal-overlay, .sidebar-overlay');

    const update = () => {
        const hasActive = document.querySelector('.modal-overlay.active, .sidebar-overlay.active');
        document.body.classList.toggle('modal-open', !!hasActive);
    };

    const observer = new MutationObserver(update);
    targets.forEach(el => {
        observer.observe(el, { attributes: true, attributeFilter: ['class'] });
    });

    const bodyObserver = new MutationObserver(() => {
        document.querySelectorAll('.modal-overlay:not([data-sl-bound]), .sidebar-overlay:not([data-sl-bound])')
            .forEach(el => {
                el.setAttribute('data-sl-bound', '1');
                observer.observe(el, { attributes: true, attributeFilter: ['class'] });
            });
        update();
    });
    bodyObserver.observe(document.body, { childList: true, subtree: true });

    update();
}

// ============================================================
// MENU LAYOUT (horizontal / vertical)
// ============================================================
export function getMenuLayout() {
    try {
        const v = localStorage.getItem(MENU_LAYOUT_KEY);
        return (v === 'vertical' || v === 'horizontal') ? v : DEFAULT_MENU_LAYOUT;
    } catch (e) { return DEFAULT_MENU_LAYOUT; }
}

export function applyMenuLayout(layout) {
    const l = (layout === 'vertical') ? 'vertical' : 'horizontal';
    document.body.classList.toggle('menu-vertical', l === 'vertical');
    try { localStorage.setItem(MENU_LAYOUT_KEY, l); } catch (e) {}
    window.dispatchEvent(new Event('resize'));
}

// ============================================================
// HIDDEN TABS
// ============================================================
function _hiddenKey() {
    return HIDDEN_TABS_KEY + '_' + (currentUser?.uid || 'anon');
}
export function getHiddenTabs() {
    try {
        const raw = localStorage.getItem(_hiddenKey());
        if (!raw) return [];
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
}
export function isTabHidden(tabId) {
    // guias que o administrador escondeu para o perfil Setor (Dashboard e Histórico são sempre liberadas)
    if (currentUser?.role === 'setor' && tabId !== 'admin-dashboard' && tabId !== 'historico'
        && SitePrefs.getRoleHiddenTabs('setor').includes(tabId)) return true;

    if (tabId === 'admin-dashboard' || tabId === 'admin-servicos') return false;
    return getHiddenTabs().includes(tabId);
}
export function setTabHidden(tabId, hidden) {
    if (tabId === 'admin-dashboard' || tabId === 'admin-servicos') return;
    const cur = new Set(getHiddenTabs());
    if (hidden) cur.add(tabId); else cur.delete(tabId);
    try { localStorage.setItem(_hiddenKey(), JSON.stringify([...cur])); } catch (e) {}
}

const ALL_ADMIN_TABS = [
    { id: 'admin-dashboard',   label: 'Dashboard',      icon: 'i-chart-line',     area: 'solicitacoes' },
    { id: 'admin-solicitacoes', label: 'Solicitações',  icon: 'i-clipboard',      area: 'solicitacoes' },
    { id: 'admin-agenda',      label: 'Agenda',         icon: 'i-calendar-check', area: 'solicitacoes' },
    { id: 'admin-relatorios',  label: 'Relatórios',     icon: 'i-file-text',      area: 'solicitacoes' },
    { id: 'admin-apresentacao', label: 'Apresentação',  icon: 'i-chart-pie',      area: 'solicitacoes' },
    { id: 'admin-historico',   label: 'Histórico',      icon: 'i-history',        area: 'solicitacoes' },
    { id: 'admin-lixeira',     label: 'Lixeira',        icon: 'i-trash',          area: 'solicitacoes' },
    { id: 'admin-perfil',      label: 'Perfil',         icon: 'i-user',           area: 'both' },
    { id: 'admin-servicos',    label: 'Configurações',  icon: 'i-cog',            area: 'both' },
    { id: 'historico',         label: 'Histórico',      icon: 'i-history',        area: 'operacoes' },
    { id: 'viagens',           label: 'Percursos',      icon: 'i-route',          area: 'operacoes' },
    { id: 'veiculos',          label: 'Veículos',       icon: 'i-car',            area: 'operacoes' },
    { id: 'abastecimentos',    label: 'Abastecimentos', icon: 'i-truck',          area: 'operacoes' },
    { id: 'servicos',          label: 'Serviços',       icon: 'i-cog',            area: 'operacoes' },
    { id: 'despesas',          label: 'Despesas',       icon: 'i-file-text',      area: 'operacoes' },
    { id: 'leituras',          label: 'Leituras',       icon: 'i-clock',          area: 'operacoes' },
    { id: 'checklist',         label: 'Checklist',      icon: 'i-check-circle',   area: 'operacoes' },
    { id: 'relatorios',        label: 'Relatórios',     icon: 'i-chart-bar',      area: 'operacoes' }
];
const PROTECTED_TABS = ['admin-dashboard', 'admin-servicos'];

// Para quem a lista está sendo editada: 'self' (só eu) | 'setor' | 'mobile'
let _visTarget = 'self';

// Guias do aplicativo Mobile (barra inferior). Início e Configurações sempre aparecem.
const MOBILE_TABS = [
    { id: 'historico',      label: 'Início',                icon: 'i-chart-line',   locked: true },
    { id: 'abastecimentos', label: 'Abastecimentos',        icon: 'i-truck' },
    { id: 'checklist',      label: 'Checklist',             icon: 'i-check-circle' },
    { id: 'fab',            label: 'Botão Adicionar (+)',   icon: 'i-plus-circle' },
    { id: 'configuracoes',  label: 'Configurações',         icon: 'i-cog',          locked: true }
];
// Para o perfil Setor, Dashboard e Histórico ficam sempre liberadas (são as telas iniciais)
const ROLE_LOCKED_TABS = ['admin-dashboard', 'historico'];

// ============================================================
// DIVISÓRIAS DO MENU (linha + nome da categoria em cima de uma guia)
// ============================================================
function dividerHtml(tabId) {
    const d = SitePrefs.getMenuDividers ? SitePrefs.getMenuDividers() : {};
    if (!Object.prototype.hasOwnProperty.call(d, tabId)) return '';
    const label = String(d[tabId] || '').trim();
    return `<li class="menu-divider${label ? '' : ' is-plain'}" role="separator">${label ? `<span class="menu-divider-label">${escapeHtml(label)}</span>` : ''}</li>`;
}

// guias da área aberta que aparecem no menu (para escolher onde colocar divisórias)
function currentAreaTabs() {
    const area = _areaMode === 'operacoes' ? 'operacoes' : 'solicitacoes';
    return ALL_ADMIN_TABS.filter(t => (t.area === area || t.area === 'both') && !isTabHidden(t.id));
}

function renderMenuDividersUI() {
    const box = document.getElementById('menu-dividers-container');
    if (!box) return;
    if (!_areaMode) {
        box.innerHTML = '<p class="notes-empty">Abra uma área para configurar as divisórias.</p>';
        return;
    }

    const dividers = SitePrefs.getMenuDividers ? SitePrefs.getMenuDividers() : {};
    const tabs = currentAreaTabs();
    const isOwnerAdmin = !!(currentUser && currentUser.role === 'admin');
    const hasGlobal = !!(SitePrefs.getGlobalMenuDividers && Object.keys(SitePrefs.getGlobalMenuDividers()).length);

    box.innerHTML = `
        <p class="tv-note">Coloque uma linha com o nome de uma categoria em cima de qualquer guia do menu.
        Exemplo: "Gestão" em cima de Histórico e "Sistema" em cima de Configurações.
        Fica salvo na sua conta e vale para ${_areaMode === 'operacoes' ? 'a área Operações' : 'a área Solicitações'}.</p>
        <div class="md-list">
            ${tabs.map(t => {
                const on = Object.prototype.hasOwnProperty.call(dividers, t.id);
                return `
                <div class="md-row${on ? ' is-on' : ''}" data-md-row="${t.id}">
                    <label class="md-toggle">
                        <input type="checkbox" data-md-toggle="${t.id}" ${on ? 'checked' : ''}>
                        <svg class="si"><use href="#${t.icon}"/></svg>
                        <span>Linha em cima de <b>${escapeHtml(t.label)}</b></span>
                    </label>
                    <input type="text" class="form-control md-input" data-md-input="${t.id}" maxlength="30"
                           placeholder="Nome da categoria (opcional)" value="${escapeHtml(on ? (dividers[t.id] || '') : '')}" ${on ? '' : 'disabled'}>
                </div>`;
            }).join('')}
        </div>
        <div class="theme-actions">
            <button type="button" class="btn btn-primary btn-sm" id="md-save"><svg class="si"><use href="#i-save"/></svg> Salvar para mim</button>
            <button type="button" class="btn btn-secondary btn-sm" id="md-clear">Remover as minhas</button>
        </div>
        ${isOwnerAdmin ? `
        <div class="theme-actions" style="margin-top:8px;">
            <button type="button" class="btn btn-success btn-sm" id="md-apply-all"><svg class="si"><use href="#i-users-cog"/></svg> Aplicar para todas as contas</button>
            <button type="button" class="btn btn-danger btn-sm" id="md-clear-all">Remover de todas as contas</button>
        </div>
        <small class="form-hint">${hasGlobal ? 'Há divisórias aplicadas para todas as contas. ' : ''}Contas que salvaram as suas próprias divisórias continuam com as delas.</small>` : ''}`;

    box.querySelectorAll('[data-md-toggle]').forEach(cb => {
        cb.addEventListener('change', () => {
            const id = cb.getAttribute('data-md-toggle');
            const input = box.querySelector(`[data-md-input="${id}"]`);
            box.querySelector(`[data-md-row="${id}"]`)?.classList.toggle('is-on', cb.checked);
            if (input) { input.disabled = !cb.checked; if (cb.checked) input.focus(); }
        });
    });

    const collect = () => {
        // mantém divisórias de guias que não aparecem nesta lista (outra área)
        const map = {};
        const listed = new Set(tabs.map(t => t.id));
        Object.entries(dividers).forEach(([id, name]) => { if (!listed.has(id)) map[id] = name; });
        box.querySelectorAll('[data-md-toggle]').forEach(cb => {
            if (!cb.checked) return;
            const id = cb.getAttribute('data-md-toggle');
            map[id] = box.querySelector(`[data-md-input="${id}"]`)?.value || '';
        });
        return map;
    };

    document.getElementById('md-save')?.addEventListener('click', async () => {
        const ok = await SitePrefs.saveMenuDividers(collect());
        if (ok) showNotification('Salvo', 'Divisórias do menu atualizadas.', 'success', 1800);
    });
    // Administrador: o que está marcado na tela vira o menu de TODAS as contas
    document.getElementById('md-apply-all')?.addEventListener('click', async () => {
        const ok = await sstConfirm('Aplicar estas divisórias para TODAS as contas?\n\nQuem não tiver divisórias próprias passa a ver estas.', 'Aplicar para todas as contas', 'warning');
        if (!ok) return;
        const saved = await SitePrefs.saveGlobalMenuDividers(collect());
        if (!saved) return;
        // a conta do administrador também passa a usar a geral
        await SitePrefs.saveMenuDividers({});
        showNotification('Salvo', 'Divisórias aplicadas para todas as contas.', 'success', 2200);
    });
    document.getElementById('md-clear-all')?.addEventListener('click', async () => {
        const ok = await sstConfirm('Remover as divisórias gerais de TODAS as contas?', 'Remover de todas as contas', 'danger');
        if (!ok) return;
        if (await SitePrefs.saveGlobalMenuDividers({})) showNotification('Salvo', 'Divisórias gerais removidas.', 'success', 2200);
    });
    document.getElementById('md-clear')?.addEventListener('click', async () => {
        const keep = {};
        const listed = new Set(tabs.map(t => t.id));
        Object.entries(dividers).forEach(([id, name]) => { if (!listed.has(id)) keep[id] = name; });
        const ok = await SitePrefs.saveMenuDividers(keep);
        if (ok) showNotification('Salvo', 'Divisórias removidas.', 'success', 1800);
    });
}

// o menu se refaz sozinho quando as divisórias mudam (inclusive vindas de outro aparelho)
window.__onMenuDividersChanged = function () {
    if (!currentUser) return;
    try {
        if (_areaMode) renderAdminMenu();
        renderMenuDividersUI();
    } catch (e) { console.warn('[SSOT] divisórias:', e); }
};

// ============================================================
// CONFIGURAÇÕES EM DIVISÕES (abas internas)
// ============================================================
function renderDefaultVehicleUI() {
    const box = document.getElementById('default-vehicle-container');
    if (!box) return;
    const opts = typeof window.getFleetVehicleOptions === 'function' ? window.getFleetVehicleOptions() : [];
    const cur = SitePrefs.getDefaultVehicle ? SitePrefs.getDefaultVehicle() : '';

    if (!opts.length) {
        box.innerHTML = '<p class="notes-empty">Nenhum veículo encontrado ainda. Abra a área Operações e cadastre os veículos na guia Veículos.</p>';
        return;
    }

    box.innerHTML = `
        <div class="form-group">
            <label for="default-vehicle-select">Veículo que já vem selecionado</label>
            <select id="default-vehicle-select" class="form-control">
                <option value="">Primeiro da lista</option>
                ${opts.map(o => `<option value="${escapeHtml(o.id)}" ${o.id === cur ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
            </select>
            <small class="form-hint">Vale para as guias Histórico e Percursos da área Operações. Fica salvo na sua conta.</small>
        </div>`;

    box.querySelector('select').addEventListener('change', async (e) => {
        const ok = await SitePrefs.saveDefaultVehicle(e.target.value);
        if (ok) showNotification('Salvo', 'Veículo padrão atualizado.', 'success', 1800);
    });
}

function showSettingsPane(name) {
    const nav = document.getElementById('settings-tabs');
    if (!nav) return;
    let target = name;
    const btn = nav.querySelector(`[data-settings-pane="${target}"]`);
    if (!btn || btn.classList.contains('hidden')) target = 'aparencia';

    nav.querySelectorAll('[data-settings-pane]').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-settings-pane') === target);
    });
    document.querySelectorAll('.settings-pane').forEach(p => {
        p.classList.toggle('active', p.getAttribute('data-settings-pane-content') === target);
    });
    try { sessionStorage.setItem('ssot_settings_pane', target); } catch (e) {}

    if (target === 'frota') renderDefaultVehicleUI();
    if (target === 'menu') renderMenuDividersUI();
    if (target === 'portal') {
        import('./portal.js').then((mod) => { mod.setPortalContext(db, currentUser); mod.renderPortalAdmin(); }).catch(() => {});
    }
}

function openSettingsPanes() {
    const nav = document.getElementById('settings-tabs');
    if (!nav) return;
    if (!nav.dataset.bound) {
        nav.dataset.bound = '1';
        nav.addEventListener('click', (e) => {
            const b = e.target.closest('[data-settings-pane]');
            if (b) showSettingsPane(b.getAttribute('data-settings-pane'));
        });
    }
    // "Frota" só faz sentido na área Operações
    nav.querySelector('[data-settings-pane="frota"]')?.classList.toggle('hidden', _areaMode !== 'operacoes');
    // "Portal": só o administrador edita (as regras do banco também exigem isso)
    nav.querySelector('[data-settings-pane="portal"]')?.classList.toggle('hidden', !(currentUser && currentUser.role === 'admin'));

    let last = 'aparencia';
    try { last = sessionStorage.getItem('ssot_settings_pane') || last; } catch (e) {}
    showSettingsPane(last);
}

function renderTabsVisibilityUI() {
    const container = document.getElementById('tabs-visibility-container');
    if (!container) return;

    const isAdminUser = currentUser?.role === 'admin';
    if (!isAdminUser) _visTarget = 'self';

    const checkbox = (attr, id, label, icon, checked, locked) => `
        <label class="tabs-visibility-item${locked ? ' is-locked' : ''}">
            <input type="checkbox" ${attr}="${id}" ${checked ? 'checked' : ''} ${locked ? 'disabled' : ''}>
            <svg class="si"><use href="#${icon}"/></svg>
            <span>${label}</span>
            ${locked ? '<span class="tabs-visibility-lock" title="Sempre visível">🔒</span>' : ''}
        </label>`;
    const group = (title, items) => `
        <div class="tabs-visibility-group">
            <div class="tabs-visibility-group-title">${title}</div>
            ${items.join('')}
        </div>`;

    const targets = [['self', 'Minhas guias']];
    if (isAdminUser) targets.push(['setor', 'Perfil Setor'], ['mobile', 'Mobile']);
    const bar = targets.length > 1
        ? `<div class="tabs-inner tv-targets">${targets.map(([k, l]) =>
            `<button type="button" class="tab-inner ${_visTarget === k ? 'active' : ''}" data-vis-target="${k}">${l}</button>`).join('')}</div>`
        : '';

    let note = '', body = '', footer = '';

    if (_visTarget === 'self') {
        const hidden = getHiddenTabs();
        const sol = ALL_ADMIN_TABS.filter(t => t.area === 'solicitacoes' || t.area === 'both');
        const ope = ALL_ADMIN_TABS.filter(t => t.area === 'operacoes' || t.area === 'both');
        const mk = (tabs) => tabs.map(t => {
            const locked = PROTECTED_TABS.includes(t.id);
            return checkbox('data-tab-visibility', t.id, t.label, t.icon, locked ? true : !hidden.includes(t.id), locked);
        });
        note = '<p class="tv-note">Vale só para você, neste navegador.</p>';
        body = group('Solicitações', mk(sol)) + group('Operações', mk(ope));
    } else if (_visTarget === 'setor') {
        const hidden = SitePrefs.getRoleHiddenTabs('setor');
        const sol = ALL_ADMIN_TABS.filter(t => t.area === 'solicitacoes' || t.area === 'both');
        const ope = ALL_ADMIN_TABS.filter(t => t.area === 'operacoes');
        const mk = (tabs) => tabs.map(t => {
            const locked = ROLE_LOCKED_TABS.includes(t.id);
            return checkbox('data-role-tab', t.id, t.label, t.icon, locked ? true : !hidden.includes(t.id), locked);
        });
        note = '<p class="tv-note">Marque as guias que aparecem para usuários com perfil <b>Setor</b>. Administradores sempre veem todas. A mudança vale na hora para quem já está conectado.</p>';
        body = group('Solicitações', mk(sol)) + group('Operações', mk(ope));
        const meta = SitePrefs.getRoleTabsMeta('setor');
        if (meta.updatedBy) footer = `<div class="tv-saved-by">Última alteração por ${meta.updatedBy}.</div>`;
    } else {
        const hidden = SitePrefs.getRoleHiddenTabs('mobile');
        note = '<p class="tv-note">Marque o que aparece no aplicativo <b>Mobile</b> (barra inferior). Administradores sempre veem tudo no app.</p>';
        body = group('Aplicativo Mobile', MOBILE_TABS.map(t =>
            checkbox('data-role-tab', t.id, t.label, t.icon, t.locked ? true : !hidden.includes(t.id), !!t.locked)));
        const meta = SitePrefs.getRoleTabsMeta('mobile');
        if (meta.updatedBy) footer = `<div class="tv-saved-by">Última alteração por ${meta.updatedBy}.</div>`;
    }

    container.innerHTML = bar + note + body + footer;

    container.querySelectorAll('[data-vis-target]').forEach(btn => {
        btn.addEventListener('click', () => {
            _visTarget = btn.getAttribute('data-vis-target');
            renderTabsVisibilityUI();
        });
    });

    // ---- Minhas guias (só neste navegador) ----
    container.querySelectorAll('[data-tab-visibility]').forEach(cb => {
        if (cb.disabled) return;
        cb.addEventListener('change', function () {
            const tabId = this.getAttribute('data-tab-visibility');
            setTabHidden(tabId, !this.checked);
            if (_areaMode) renderAdminMenu();
            if (!this.checked && _fleetCurrentTab === tabId) activateFleetTab('historico', true);
            if (!this.checked && document.getElementById(tabId + '-tab')?.classList.contains('active')) {
                gotoAdminTab(_areaMode === 'operacoes' ? 'admin-frota' : 'admin-dashboard');
            }
            showNotification('Salvo', 'Preferência de guia atualizada.', 'success', 1500);
        });
    });

    // ---- Perfil Setor / Mobile (salvo no banco, vale para todos desse perfil) ----
    container.querySelectorAll('[data-role-tab]').forEach(cb => {
        if (cb.disabled) return;
        cb.addEventListener('change', async () => {
            const hiddenNow = Array.from(container.querySelectorAll('[data-role-tab]'))
                .filter(x => !x.disabled && !x.checked)
                .map(x => x.getAttribute('data-role-tab'));
            const ok = await SitePrefs.saveRoleHiddenTabs(_visTarget, hiddenNow);
            if (ok) showNotification('Salvo', `Guias do ${_visTarget === 'setor' ? 'perfil Setor' : 'Mobile'} atualizadas.`, 'success', 1800);
            else renderTabsVisibilityUI();   // volta ao que está salvo
        });
    });
}

// Alguém (administrador) mudou as guias de Setor/Mobile: o menu se ajusta na hora
window.__onTabAccessChanged = function () {
    if (!currentUser) return;
    try {
        if (_areaMode) renderAdminMenu();
        if (_areaMode === 'operacoes') {
            if (isTabHidden(_fleetCurrentTab)) activateFleetTab('historico', true);
        } else if (_areaMode) {
            const cur = document.querySelector('#admin-area .tab-content.active')?.id?.replace(/-tab$/, '');
            if (cur && isTabHidden(cur)) gotoAdminTab('admin-dashboard');
        }
        const box = document.getElementById('tabs-visibility-container');
        if (box && box.children.length) renderTabsVisibilityUI();
        renderMenuDividersUI();
    } catch (e) { console.warn('[SSOT] guias:', e); }
};

// ============================================================
// MOBILE / MODAIS
// ============================================================
function setupMobileSidebar() {
    const t = document.getElementById('mobile-menu-toggle');
    const n = document.getElementById('main-nav');
    const o = document.getElementById('sidebar-overlay');
    if (t && n && o) {
        t.addEventListener('click', () => { n.classList.toggle('active'); o.classList.toggle('active'); });
        o.addEventListener('click', () => { n.classList.remove('active'); o.classList.remove('active'); });
    }
}
function closeMobileSidebar() {
    document.getElementById('main-nav')?.classList.remove('active');
    document.getElementById('sidebar-overlay')?.classList.remove('active');
}
window.openModal = (id) => document.getElementById(id)?.classList.add('active');
window.closeModal = (id) => document.getElementById(id)?.classList.remove('active');

function setupFormTabs() {
    document.querySelectorAll('.form-tab').forEach(tab => {
        tab.addEventListener('click', function () {
            const tgt = this.getAttribute('data-form-tab');
            document.querySelectorAll('.form-tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.form-tab-content').forEach(c => c.classList.remove('active'));
            this.classList.add('active');
            document.querySelector(`[data-form-content="${tgt}"]`)?.classList.add('active');
        });
    });
}
window.goToFormTab = function (t) {
    document.querySelectorAll('.form-tab').forEach(x => x.classList.remove('active'));
    document.querySelectorAll('.form-tab-content').forEach(x => x.classList.remove('active'));
    document.querySelector(`[data-form-tab="${t}"]`)?.classList.add('active');
    document.querySelector(`[data-form-content="${t}"]`)?.classList.add('active');
    document.getElementById('user-request-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

function setupUsersTabs() {
    document.addEventListener('click', function (e) {
        const tab = e.target.closest('[data-users-tab]');
        if (!tab) return;
        const target = tab.getAttribute('data-users-tab');
        document.querySelectorAll('[data-users-tab]').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('[data-users-content]').forEach(c => { c.classList.remove('active'); c.style.display = 'none'; });
        tab.classList.add('active');
        const content = document.querySelector(`[data-users-content="${target}"]`);
        if (content) { content.classList.add('active'); content.style.display = 'block'; }
        if (target === 'pendentes' || target === 'recusados') Signups.subscribeSignups();
    });
}

// ============================================================
// IMPRESSÃO DE SOLICITAÇÕES
// ============================================================
function openPrintWindow(data) {
    const now = new Date().toLocaleString('pt-BR');
    const user = currentUser?.name || 'Sistema';
    const area = _areaMode === 'operacoes' ? 'Operações' : 'Solicitações';

    const rowsHtml = data.map(r => `
        <tr>
            <td>${escapeHtml(r.numero)}</td>
            <td>${escapeHtml(r.solicitante)}</td>
            <td>${escapeHtml(r.setor)}</td>
            <td>${escapeHtml(r.destino)}</td>
            <td>${escapeHtml(r.saida)}</td>
            <td>${escapeHtml(r.prioridade)}</td>
            <td>${escapeHtml(r.status)}</td>
        </tr>
    `).join('');

    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<title>Solicitações - SSOT</title>
<style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px; color: #2c3e50; }
    header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #3498db; padding-bottom: 8px; margin-bottom: 8px; }
    h1 { font-size: 18px; margin: 0; color: #2c3e50; }
    .meta { font-size: 11px; color: #7f8c8d; margin-bottom: 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { padding: 8px 10px; border-bottom: 1px solid #e1e8ed; text-align: left; vertical-align: top; }
    th { background: #f5f7fa; font-weight: 600; text-transform: uppercase; font-size: 10px; letter-spacing: 0.5px; color: #34495e; }
    tr:nth-child(even) td { background: #fafbfc; }
    .footer { margin-top: 24px; font-size: 10px; color: #95a5a6; text-align: center; }
    @media print { body { padding: 12px; } th { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style>
</head>
<body>
    <header>
        <h1>SSOT — Solicitações de Transporte</h1>
        <div style="font-size: 11px; color: #7f8c8d;">${escapeHtml(area)}</div>
    </header>
    <div class="meta">
        Gerado em ${escapeHtml(now)} · Por ${escapeHtml(user)} · Total: <strong>${data.length}</strong>
    </div>
    <table>
        <thead>
            <tr>
                <th>Nº</th><th>Solicitante</th><th>Setor</th><th>Destino</th>
                <th>Saída</th><th>Prioridade</th><th>Status</th>
            </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
    </table>
    <div class="footer">Documento gerado automaticamente pelo SSOT</div>
    <script>window.onload = () => setTimeout(() => window.print(), 300);<\/script>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=1000,height=720');
    if (!win) {
        showNotification('Popup bloqueado', 'Permita pop-ups para imprimir.', 'danger');
        return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
}

window.printAdminRequests = function () {
    if (!isAdmin) return;
    const tbody = document.getElementById('admin-requests-table');
    if (!tbody) return;
    const rows = tbody.querySelectorAll('tr');
    if (!rows.length || rows[0].querySelector('.table-empty')) {
        showNotification('Vazio', 'Nenhuma solicitação para imprimir.', 'warning');
        return;
    }
    const data = [];
    rows.forEach(tr => {
        const cells = tr.querySelectorAll('td');
        if (cells.length < 7) return;
        data.push({
            numero:       cells[0].textContent.trim(),
            solicitante:  cells[1].textContent.trim(),
            setor:        cells[2].textContent.trim(),
            destino:      cells[3].textContent.trim(),
            saida:        cells[4].textContent.trim(),
            prioridade:   cells[5].textContent.trim(),
            status:       cells[6].textContent.trim()
        });
    });
    if (!data.length) {
        showNotification('Vazio', 'Nenhuma solicitação para imprimir.', 'warning');
        return;
    }
    openPrintWindow(data);
};

// ============================================================
// EXPORTS GLOBAIS
// ============================================================
function setupGlobalExports() {
    window.goToLogin = goToLoginFn;
    window.goToRequerimento = goToRequerimentoFn;
    window.backToSelect = backToSelectFn;
    window.gotoAdminTab = gotoAdminTab;
    window.gotoUserTab = gotoUserTab;
    window.__gotoAdminTab = gotoAdminTab;
    window.__setRequestsHighlight = (id) => Requests.setRequestsHighlight(id);
    window.closeViewModal = () => Requests.closeViewModal();
    window.closePasswordConfirm = () => Trash.closePasswordConfirm();
    window.closeUserModal = () => Users.closeUserModal();
    window.sstAlert = sstAlert;
    window.sstConfirm = sstConfirm;
    window.sstPrompt = sstPrompt;
    window.showNotification = showNotification;
    window.showAlert = showAlert;
    window.downloadJSON = downloadJSON;
    window.togglePass = togglePassFn;
    window.openNotifModal = () => Notifications.openNotifModal();
    window.closeNotifModal = () => Notifications.closeNotifModal();
    window.openNotifViewModal = () => Notifications.openNotifViewModal();
    window.closeNotifViewModal = () => Notifications.closeNotifViewModal();
    window.openNotifAdminModal = () => Notifications.openNotifAdminModal();
    window.closeNotifAdminModal = () => Notifications.closeNotifAdminModal();
    window.openProfileTab = openProfileTab;
    window.selectArea = selectArea;
    window.switchArea = switchArea;
    window.updateArchiveBadge = updateArchiveBadge;
    window.printAdminRequests = window.printAdminRequests;
    window.applyMenuLayout = applyMenuLayout;

    if (typeof window.openManageOrigins !== 'function') {
        window.openManageOrigins = () => Fleet.openManageOrigins();
    }
    if (typeof window.openManageDestinations !== 'function') {
        window.openManageDestinations = () => Fleet.openManageDestinations();
    }
}

// ============================================================
// ÁREA
// ============================================================
function showAreaSelectModal() {
    const btn = document.getElementById('area-switch-btn');
    if (btn) btn.classList.add('hidden');
    const importBtn = document.getElementById('import-icon-btn');
    if (importBtn) importBtn.classList.add('hidden');
    window.openModal('area-select-modal');
    setHashRoute('auth/selecao');
}

function selectArea(mode) {
    if (mode !== 'operacoes' && mode !== 'solicitacoes') return;
    if (!currentUser) return;
    _areaMode = mode;
    sessionStorage.setItem(AREA_KEY + currentUser.uid, mode);
    window.closeModal('area-select-modal');
    updateAreaChrome(mode);
    renderAdminMenu();
    updateHashForArea(mode);
}

function switchArea() {
    if (!currentUser) return;
    sessionStorage.removeItem(AREA_KEY + currentUser.uid);
    _areaMode = null;
    showAreaSelectModal();
}

// ============================================================
// LOGIN / LOGOUT
// ============================================================
async function handleUserLoggedIn(user) {
    try {
        if (currentUser && currentUser.uid === user.uid) return;
        const snap = await get(ref(db, 'users/' + user.uid));
        if (!snap.exists()) {
            await Auth.logoutUser();
            showNotification('Acesso negado', 'Seu usuário não está cadastrado.', 'danger');
            showLoginPage(); return;
        }
        const data = snap.val();
        if (data.active === false) {
            await Auth.logoutUser();
            showNotification('Conta desativada', 'Contate o administrador.', 'danger');
            showLoginPage(); return;
        }
        const wasLogged = sessionStorage.getItem(SESSION_ACTIVE_KEY) === user.uid;
        if (wasLogged && !isResuming) {
            isResuming = true;
            document.getElementById('conn-loading')?.classList.add('hidden');
            showResumeModal(user, data); return;
        }
        currentUser = buildUser(user, data);
        isAdmin = ADMIN_ROLES.includes(currentUser.role);
        await enterSystem();
    } catch (err) { console.error('[SSOT]', err); showLoginPage(); }
}

function handleUserLoggedOut() {
    if (currentUser) return;
    sessionStorage.removeItem(SESSION_ACTIVE_KEY);
    document.getElementById('conn-loading')?.classList.add('hidden');
    document.getElementById('login-page')?.classList.remove('hidden');
    document.getElementById('app-container')?.classList.add('hidden');
    document.getElementById('import-icon-btn')?.classList.add('hidden');
    document.getElementById('users-icon-btn')?.classList.add('hidden');

    const route = parseHashRoute();
    if (route && route.type !== 'screen') setHashRoute('auth/selecao');
}

function buildUser(fbUser, data) {
    return {
        uid: fbUser.uid, username: fbUser.email, email: data.email || fbUser.email,
        name: data.name || fbUser.displayName || fbUser.email, role: data.role || 'user',
        setor: data.setor || '', ramal: data.ramal || '', cargo: data.cargo || '',
        phone: data.phone || '', provider: data.provider || 'password', photo: data.photo || null, isGuest: false,
        linkedAccounts: (data.linkedAccounts && typeof data.linkedAccounts === 'object') ? data.linkedAccounts : {}
    };
}

function showLoginPage() {
    _enterSystemDone = false;
    document.getElementById('login-page')?.classList.remove('hidden');
    document.getElementById('app-container')?.classList.add('hidden');
    document.getElementById('conn-loading')?.classList.add('hidden');
    document.getElementById('import-icon-btn')?.classList.add('hidden');
    document.getElementById('users-icon-btn')?.classList.add('hidden');
    document.getElementById('map-icon-btn')?.classList.add('hidden');
    window.__ssotCanUseMap = false;
    try { if (window.__portalStop) window.__portalStop(); } catch (e) {}

    const route = parseHashRoute();
    if (route && route.type === 'screen') {
        applyAuthScreen(route.screen, route.mode);
    } else {
        backToSelectFn(true);
        setHashRoute('auth/selecao');
    }
}

function showResumeModal(fbUser, data) {
    const modal = document.getElementById('resume-modal'); if (!modal) return;
    modal.classList.add('active');
    document.getElementById('resume-yes-btn').onclick = async () => {
        modal.classList.remove('active');
        currentUser = buildUser(fbUser, data);
        isAdmin = ADMIN_ROLES.includes(currentUser.role);
        await enterSystem();
    };
    document.getElementById('resume-no-btn').onclick = async () => {
        modal.classList.remove('active');
        sessionStorage.removeItem(SESSION_ACTIVE_KEY);
        try { await Auth.logoutUser(); } catch (e) {}
        currentUser = null; isAdmin = false; isResuming = false; showLoginPage();
    };
}

// ============================================================
// PERFIL ALTERADO POR UM ADMINISTRADOR (ex.: virou Setor)
// ============================================================
window.__onRoleChanged = function (newRole) {
    if (!currentUser || !newRole || currentUser.role === newRole) return;
    const wasAdmin = ADMIN_ROLES.includes(currentUser.role);
    const nowAdmin = ADMIN_ROLES.includes(newRole);
    currentUser.role = newRole;

    const label = ROLE_LABELS[newRole] || 'Usuário';
    const el = document.getElementById('user-role');
    if (el) el.textContent = label;

    if (wasAdmin !== nowAdmin) {
        showNotification('Perfil alterado', `Seu perfil agora é ${label}. Saia e entre novamente para liberar as novas áreas.`, 'warning', 10000);
    } else {
        showNotification('Perfil alterado', `Seu perfil agora é ${label}.`, 'info', 6000);
    }
};

// ============================================================
// ENTER SYSTEM
// ============================================================
async function enterSystem() {
    _enterSystemDone = true;
    await _sitePrefsReady;
    SitePrefs.setSitePrefsContext(db, currentUser, isAdmin);
    try { await SitePrefs.subscribeSitePrefs(); } catch (e) { console.warn('[SSOT] preferências:', e); }
    document.getElementById('current-user').textContent = currentUser.name;
    document.getElementById('user-role').textContent = ROLE_LABELS[currentUser.role] || 'Usuário';
    const avatarEl = document.getElementById('user-avatar');
    if (avatarEl) {
        if (currentUser.photo) avatarEl.innerHTML = `<img src="${currentUser.photo}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`;
        else avatarEl.textContent = getInitials(currentUser.name);
    }
    document.getElementById('login-page').classList.add('hidden');
    document.getElementById('conn-loading').classList.add('hidden');
    document.getElementById('app-container').classList.remove('hidden');
    sessionStorage.setItem(SESSION_ACTIVE_KEY, currentUser.uid);

    applyMenuLayout(getMenuLayout());
    SitePrefs.setupSidebarToggle();

    Users.setUsersContext(db, currentUser);
    Requests.setRequestsContext(db, currentUser);
    Schedule.setScheduleContext(db, currentUser);
    History.setHistoryContext(db, currentUser, isAdmin);
    Trash.setTrashContext(db, currentUser, isAdmin);
    FleetExcel.setFleetExcelContext(db, currentUser);
    Fleet.setFleetContext(db, currentUser);
    Dashboard.setDashboardContext(currentUser);
    Reports.setReportsContext([], currentUser);
    Settings.setSettingsContext(currentUser);
    Signups.setSignupsContext(db, currentUser, isAdmin);
    Notifications.setNotificationsContext(db, currentUser, isAdmin);
    Profile.setProfileContext(db, currentUser, isAdmin);
    Apresentacao.setApresentacaoContext(db, currentUser);

    // Mapa: só Setor e Administrador (usuário comum não vê o botão)
    window.__ssotCanUseMap = !!isAdmin;
    window.getSsotUser = () => currentUser;
    document.getElementById('map-icon-btn')?.classList.toggle('hidden', !isAdmin);

    if (isAdmin) {
        document.getElementById('user-area').classList.add('hidden');
        document.getElementById('admin-area').classList.remove('hidden');
        document.getElementById('users-icon-btn')?.classList.remove('hidden');
    } else {
        document.getElementById('admin-area').classList.add('hidden');
        document.getElementById('user-area').classList.remove('hidden');
        document.getElementById('area-switch-btn')?.classList.add('hidden');
        document.getElementById('users-icon-btn')?.classList.add('hidden');
        document.getElementById('import-icon-btn')?.classList.add('hidden');
    }

    // Portal (todos leem; o administrador edita em Configurações > Portal)
    import('./portal.js')
        .then((mod) => { mod.setPortalContext(db, currentUser); mod.subscribePortal(); })
        .catch((err) => console.warn('[SSOT] portal.js indisponível:', err));

    activateSubscribers();
    Session.startSessionWatch((reason) => doLogout(reason));
    _routerActive = true;

    const route = parseHashRoute();
    if (route) applyRouteFromHash();
    else navigateToDefaultArea();

    if (_pendingDeepLink) {
        const id = _pendingDeepLink; _pendingDeepLink = null;
        const url = new URL(window.location.href); url.searchParams.delete('request'); window.history.replaceState({}, '', url.toString());
        let attempts = 0;
        const tryOpen = () => {
            const reqs = Requests.getRequests();
            if (reqs.length > 0 || attempts > 30) {
                const req = reqs.find(r => r.id === id);
                if (req) { Requests.viewRequest(id, isAdmin); showNotification('Solicitação aberta', `Solicitação ${req.numero}`, 'info'); }
                else showNotification('Não encontrada', 'A solicitação pode ter sido removida.', 'warning');
            } else { attempts++; setTimeout(tryOpen, 400); }
        };
        setTimeout(tryOpen, 500);
    }

    const loginAction = currentUser.provider === 'google' ? 'Login com Google' : 'Login';
    await History.addHistory(loginAction, '-', `Usuário ${currentUser.name} acessou`);
    showNotification('Bem-vindo(a)', `Olá, ${currentUser.name}!`, 'success');
}

// ============================================================
// SUBSCRIBERS
// ============================================================
function activateSubscribers() {
    if (subscribersActive) return;
    subscribersActive = true;
    Users.subscribeUsers();
    Requests.subscribeRequests((requests) => {
        Dashboard.setDashboardData(requests);
        Reports.setReportsContext(requests, currentUser);
    });
    Schedule.subscribeSlots();
    Notifications.subscribeNotifications();
    Fleet.subscribeFleet();
    if (isAdmin) {
        History.subscribeHistory();
        Trash.subscribeTrash();
        Signups.subscribeSignups();
    }
}
function deactivateSubscribers() {
    if (!subscribersActive) return;
    subscribersActive = false;
    Users.unsubscribeUsers();
    Requests.unsubscribeRequests();
    Schedule.unsubscribeSlots();
    History.unsubscribeHistory();
    Trash.unsubscribeTrash();
    Signups.unsubscribeSignups();
    Notifications.unsubscribeNotifications();
    Fleet.unsubscribeFleet();
    Dashboard.destroyDashboardCharts();
}

// ============================================================
// USER MENU
// ============================================================
function renderUserMenu() {
    const menu = document.getElementById('top-menu-list');
    menu.innerHTML = `
        <li><a href="#" class="active" data-tab="user-solicitacoes"><svg class="si si-fw"><use href="#i-car"/></svg><span class="menu-label">Solicitar</span></a></li>
        <li><a href="#" data-tab="user-portal"><svg class="si si-fw"><use href="#i-route"/></svg><span class="menu-label">Portal</span></a></li>
        <li><a href="#" data-tab="user-perfil"><svg class="si si-fw"><use href="#i-user"/></svg><span class="menu-label">Perfil</span></a></li>
    `;
    menu.querySelectorAll('a').forEach(a => {
        a.addEventListener('click', e => {
            e.preventDefault(); gotoUserTab(a.getAttribute('data-tab')); closeMobileSidebar();
        });
    });
    gotoUserTab('user-solicitacoes');
}

function gotoUserTab(tabId) {
    if (!tabId) return;
    document.querySelectorAll('#user-area .tab-content').forEach(c => c.classList.remove('active'));
    const target = document.getElementById(tabId + '-tab');
    if (target) target.classList.add('active');
    document.querySelectorAll('#top-menu-list a').forEach(a => {
        a.classList.remove('active');
        if (a.getAttribute('data-tab') === tabId) a.classList.add('active');
    });
    document.getElementById('page-title').textContent = TAB_TITLES[tabId] || 'SSOT';
    const sub = TAB_SUBTITLES[tabId];
    const subtitle = document.getElementById('page-subtitle');
    if (sub) { subtitle.textContent = sub; subtitle.classList.remove('hidden'); }
    else subtitle.classList.add('hidden');
    if (tabId === 'user-perfil') { Profile.refreshProfileState(); Profile.populateProfileForm(); }
    updateHashForTab(tabId);
}

// ============================================================
// ADMIN MENU — OPERAÇÕES
// ============================================================
function renderOperacoesMenu() {
    const menu = document.getElementById('top-menu-list');
    if (!menu) return;

    const defs = [
        { id: 'historico',      icon: 'i-history',      label: 'Histórico' },
        { id: 'viagens',        icon: 'i-route',        label: 'Percursos' },
        { id: 'veiculos',       icon: 'i-car',          label: 'Veículos' },
        { id: 'abastecimentos', icon: 'i-truck',        label: 'Abastecimentos' },
        { id: 'servicos',       icon: 'i-cog',          label: 'Serviços' },
        { id: 'despesas',       icon: 'i-file-text',    label: 'Despesas' },
        { id: 'leituras',       icon: 'i-clock',        label: 'Leituras' },
        { id: 'checklist',      icon: 'i-check-circle', label: 'Checklist' },
        { id: 'relatorios',     icon: 'i-chart-bar',    label: 'Relatórios' },
        { id: 'admin-perfil',   icon: 'i-user',         label: 'Perfil',         isTab: true },
        { id: 'admin-servicos', icon: 'i-cog',          label: 'Configurações',  isTab: true }
    ];

    const visible = defs.filter(t => !isTabHidden(t.id));

    menu.innerHTML = visible.map(t => {
        const attr = t.isTab ? `data-tab="${t.id}"` : `data-fleet-tab="${t.id}"`;
        return dividerHtml(t.id) + `<li><a href="#" ${attr} title="${t.label}"><svg class="si si-fw"><use href="#${t.icon}"/></svg><span class="menu-label">${t.label}</span></a></li>`;
    }).join('');

    menu.querySelectorAll('[data-fleet-tab]').forEach(a => {
        a.addEventListener('click', (e) => {
            e.preventDefault();
            activateFleetTab(a.getAttribute('data-fleet-tab'));
            closeMobileSidebar();
        });
    });
    menu.querySelectorAll('[data-tab]').forEach(a => {
        a.addEventListener('click', e => {
            e.preventDefault();
            gotoAdminTab(a.getAttribute('data-tab'));
            closeMobileSidebar();
        });
    });

    if (isTabHidden(_fleetCurrentTab)) _fleetCurrentTab = 'historico';

    if (_fleetCurrentTab === 'importar') activateFleetTab('importar', true);
    else activateFleetTab(_fleetCurrentTab, true);
}

function activateFleetTab(tabKey, silent) {
    if (!tabKey) return;
    if (isTabHidden(tabKey) && tabKey !== 'importar') tabKey = 'historico';
    _fleetCurrentTab = tabKey;

    const menu = document.getElementById('top-menu-list');
    if (menu) {
        menu.querySelectorAll('a').forEach(l => l.classList.remove('active'));
        const link = menu.querySelector(`[data-fleet-tab="${tabKey}"]`);
        if (link) link.classList.add('active');
    }

    document.querySelectorAll('#admin-area .tab-content').forEach(c => c.classList.remove('active'));
    document.getElementById('admin-frota-tab')?.classList.add('active');
    document.getElementById('users-icon-btn')?.classList.remove('active');

    const importBtn = document.getElementById('import-icon-btn');
    if (importBtn) {
        if (_areaMode === 'operacoes') {
            importBtn.classList.remove('hidden');
            if (tabKey === 'importar') importBtn.classList.add('active');
            else importBtn.classList.remove('active');
        } else {
            importBtn.classList.add('hidden');
        }
    }

    try { FleetExcel.initFleetExcel(); } catch (err) { console.error(err); }
    if (typeof window.fleetExcelSwitchTab === 'function') window.fleetExcelSwitchTab(tabKey);

    const titles = {
        historico: 'Histórico', viagens: 'Percursos', veiculos: 'Veículos', abastecimentos: 'Abastecimentos',
        servicos: 'Serviços', despesas: 'Despesas', leituras: 'Leituras',
        checklist: 'Checklist', relatorios: 'Relatórios', importar: 'Importar/Exportar'
    };
    const title = document.getElementById('page-title');
    const subtitle = document.getElementById('page-subtitle');
    if (title) title.textContent = titles[tabKey] || 'Frota';
    if (subtitle) subtitle.classList.add('hidden');

    if (!silent) updateHashForFleetTab(tabKey);
}

// ============================================================
// ADMIN MENU — SOLICITAÇÕES (FIX: sempre ativa uma guia)
// ============================================================
function renderAdminMenu() {
    const menu = document.getElementById('top-menu-list');
    if (!menu) return;

    if (_areaMode === 'operacoes') {
        renderOperacoesMenu();
        document.querySelectorAll('#admin-area .tab-content').forEach(c => c.classList.remove('active'));
        document.getElementById('admin-frota-tab')?.classList.add('active');
        const title = document.getElementById('page-title');
        if (title) title.textContent = 'Frota';
        return;
    }

    // ---- Área: Solicitações ----
    const defs = [
        { id: 'admin-dashboard',   icon: 'i-chart-line',     label: 'Dashboard' },
        { id: 'admin-solicitacoes', icon: 'i-clipboard',     label: 'Solicitações' },
        { id: 'admin-agenda',      icon: 'i-calendar-check', label: 'Agenda' },
        { id: 'admin-relatorios',  icon: 'i-file-text',      label: 'Relatórios' },
        { id: 'admin-apresentacao', icon: 'i-chart-pie',     label: 'Apresentação' },
        { id: 'admin-historico',   icon: 'i-history',        label: 'Histórico' },
        { id: 'admin-lixeira',     icon: 'i-trash',          label: 'Lixeira' },
        { id: 'admin-perfil',      icon: 'i-user',           label: 'Perfil' },
        { id: 'admin-servicos',    icon: 'i-cog',            label: 'Configurações' }
    ];
    const visible = defs.filter(t => !isTabHidden(t.id));

    menu.innerHTML = visible.map(t =>
        dividerHtml(t.id) +
        `<li><a href="#" data-tab="${t.id}" title="${t.label}"><svg class="si si-fw"><use href="#${t.icon}"/></svg><span class="menu-label">${t.label}</span></a></li>`
    ).join('');

    menu.querySelectorAll('a').forEach(a => {
        a.addEventListener('click', e => {
            e.preventDefault();
            gotoAdminTab(a.getAttribute('data-tab'));
            closeMobileSidebar();
        });
    });

    document.getElementById('import-icon-btn')?.classList.add('hidden');

    const wasOnUsers = document.getElementById('admin-usuarios-tab')?.classList.contains('active');
    if (wasOnUsers) {
        gotoAdminTab('admin-usuarios');
        return;
    }

    const currentTabId = document.querySelector('#admin-area .tab-content.active')?.id?.replace(/-tab$/, '');
    const targetTab = (!currentTabId || isTabHidden(currentTabId)) ? 'admin-dashboard' : currentTabId;
    gotoAdminTab(targetTab);
}

// ============================================================
// GOTO ADMIN TAB
// ============================================================
export function gotoAdminTab(tabId) {
    if (!tabId) return;
    const solicitacoesOnly = ['admin-solicitacoes', 'admin-usuarios', 'admin-agenda', 'admin-historico', 'admin-lixeira', 'admin-dashboard', 'admin-relatorios', 'admin-apresentacao'];
    if (_areaMode === 'operacoes' && solicitacoesOnly.includes(tabId)) tabId = 'admin-frota';
    if (_areaMode === 'solicitacoes' && tabId === 'admin-frota') tabId = 'admin-dashboard';

    if (isTabHidden(tabId)) {
        tabId = _areaMode === 'operacoes' ? 'admin-frota' : 'admin-dashboard';
        if (_areaMode === 'operacoes') { activateFleetTab('historico'); return; }
    }

    document.querySelectorAll('#admin-area .tab-content').forEach(c => c.classList.remove('active'));
    document.getElementById(tabId + '-tab')?.classList.add('active');

    document.querySelectorAll('#top-menu-list a').forEach(a => {
        a.classList.remove('active');
        if (a.getAttribute('data-tab') === tabId) a.classList.add('active');
    });

    const usersIcon = document.getElementById('users-icon-btn');
    if (usersIcon) {
        if (tabId === 'admin-usuarios') usersIcon.classList.add('active');
        else usersIcon.classList.remove('active');
    }

    const importBtn = document.getElementById('import-icon-btn');
    if (importBtn) {
        if (_areaMode === 'operacoes') importBtn.classList.remove('hidden');
        else importBtn.classList.add('hidden');
        importBtn.classList.remove('active');
    }

    const title = document.getElementById('page-title');
    const subtitle = document.getElementById('page-subtitle');
    if (title) title.textContent = TAB_TITLES[tabId] || 'Painel';
    if (subtitle) {
        const sub = TAB_SUBTITLES[tabId];
        if (sub) { subtitle.textContent = sub; subtitle.classList.remove('hidden'); }
        else subtitle.classList.add('hidden');
    }
    if (currentUser) sessionStorage.setItem(SESSION_STORAGE_KEY + '_' + currentUser.uid, tabId);

    switch (tabId) {
        case 'admin-dashboard':
            setTimeout(() => {
                Dashboard.updateDashboardCharts();
                History.renderRecentActivityWidget();
                Requests.renderTodayRequestsWidget();
                Schedule.renderUpcomingSlotsWidget();
            }, 100);
            break;
        case 'admin-agenda':
            Schedule.renderSlotsAdmin();
            updateArchiveBadge();
            break;
        case 'admin-apresentacao': Apresentacao.initApresentacao(); break;
        case 'admin-historico': History.refreshHistory(); break;
        case 'admin-lixeira': Trash.updateTrashTable(); break;
        case 'admin-usuarios': Users.updateUsersTable(); Signups.subscribeSignups(); break;
        case 'admin-perfil': Profile.refreshProfileState(); Profile.populateProfileForm(); break;
        case 'admin-servicos':
            updateNetworkStatus();
            try { Settings.renderDashboardSettings(); } catch (e) {}
            const sel = document.getElementById('menu-layout-selector');
            if (sel) sel.value = getMenuLayout();
            renderTabsVisibilityUI();
            try { SitePrefs.renderThemeSettings(); } catch (e) { console.error('[SSOT] cores:', e); }
            openSettingsPanes();
            break;
        case 'admin-frota':
            try { FleetExcel.initFleetExcel(); } catch (e) { console.error('[SSOT] Frota Excel:', e); }
            break;
    }

    updateHashForTab(tabId);
}

// ============================================================
// ARCHIVE BADGE
// ============================================================
async function updateArchiveBadge() {
    const btn = document.getElementById('archive-past-slots');
    if (!btn) return;
    try {
        const count = await ScheduleArchive.countPastSlots(db);
        let badge = btn.querySelector('.archive-badge');
        if (count > 0) {
            if (!badge) { badge = document.createElement('span'); badge.className = 'archive-badge'; btn.appendChild(badge); }
            badge.textContent = count;
            btn.classList.add('has-archive');
        } else {
            if (badge) badge.remove();
            btn.classList.remove('has-archive');
        }
    } catch (e) {}
}

// ============================================================
// PERFIL / PREFILL
// ============================================================
function openProfileTab() {
    if (!isAdmin) gotoUserTab('user-perfil');
    else gotoAdminTab('admin-perfil');
}

function prefillUserForm() {
    if (!currentUser) return;
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
    set('u-solicitante', currentUser.name); set('u-email', currentUser.email);
    set('u-ramal', currentUser.ramal); set('u-setor', currentUser.setor); set('u-cargo', currentUser.cargo);
}

// ============================================================
// LOGOUT
// ============================================================
async function doLogout(reason = 'manual') {
    const wasTimeout = reason === 'timeout';
    const prevMode = isAdmin ? 'admin' : 'user';

    if (currentUser && !currentUser.isGuest) {
        try { await History.addHistory('Logout', '-', `Usuário ${currentUser.name}${wasTimeout ? ' (inatividade)' : ''}`); } catch (e) {}
    }
    if (currentUser) sessionStorage.removeItem(AREA_KEY + currentUser.uid);
    _areaMode = null;
    _routerActive = false;
    Session.stopSessionWatch();
    deactivateSubscribers();
    SitePrefs.unsubscribeSitePrefs();
    SitePrefs.applyTheme({ palette: 'azul', animations: true });
    document.body.classList.remove('menu-collapsed');
    sessionStorage.removeItem(SESSION_ACTIVE_KEY);
    currentUser = null; isAdmin = false; isResuming = false;
    _loginInProgress = false; _enterSystemDone = false;
    try { await Auth.logoutUser(); } catch (e) {}

    document.getElementById('app-container')?.classList.add('hidden');
    document.getElementById('conn-loading')?.classList.add('hidden');
    document.getElementById('users-icon-btn')?.classList.add('hidden');
    document.getElementById('import-icon-btn')?.classList.add('hidden');
    showLoginPage();
    setHashRoute('auth/selecao');

    if (wasTimeout) showSessionExpiredScreen(prevMode);
}

// ============================================================
// AVISO DE INATIVIDADE (tela branca depois de desconectar)
// ============================================================
let _expiredMode = 'user';

function showSessionExpiredScreen(mode) {
    _expiredMode = mode === 'admin' ? 'admin' : 'user';
    // fecha avisos que possam ter ficado abertos
    document.getElementById('session-modal')?.classList.remove('active');
    document.getElementById('session-expired-screen')?.classList.remove('hidden');
    document.getElementById('session-expired-home')?.focus();
}

function hideSessionExpiredScreen() {
    document.getElementById('session-expired-screen')?.classList.add('hidden');
}

window.sessionExpiredHome = function () {
    hideSessionExpiredScreen();
    backToSelectFn();
};

window.sessionExpiredLogin = function () {
    hideSessionExpiredScreen();
    goToLoginFn(_expiredMode);
};

// ============================================================
// AUTH SCREENS (FIX v20.4 — null-safe)
// ============================================================
function goToLoginFn(mode, silent) {
    window._loginMode = mode || 'user';
    document.getElementById('screen-select')?.classList.add('hidden');
    document.getElementById('screen-login')?.classList.remove('hidden');
    document.getElementById('screen-requerimento')?.classList.add('hidden');

    const title = document.getElementById('login-title');
    const subtitle = document.getElementById('login-subtitle');
    if (mode === 'admin') {
        if (title) title.textContent = 'Entrar como Setor';
        if (subtitle) subtitle.textContent = 'Acesso administrativo';
    } else {
        if (title) title.textContent = 'Entrar como Usuário';
        if (subtitle) subtitle.textContent = 'Acesse suas solicitações';
    }
    document.getElementById('login-error')?.classList.add('hidden');
    document.getElementById('login-info')?.classList.add('hidden');
    const u = document.getElementById('username');
    const p = document.getElementById('password');
    if (u) u.value = '';
    if (p) p.value = '';
    u?.focus();
    if (!silent) setHashRoute(mode === 'admin' ? 'auth/login-setor' : 'auth/login');
}
window.goToLogin = (mode) => goToLoginFn(mode, false);

function goToRequerimentoFn(silent) {
    document.getElementById('screen-select')?.classList.add('hidden');
    document.getElementById('screen-login')?.classList.add('hidden');
    document.getElementById('screen-requerimento')?.classList.remove('hidden');
    document.getElementById('requerimento-error')?.classList.add('hidden');
    document.getElementById('requerimento-success')?.classList.add('hidden');
    document.getElementById('requerimento-form')?.reset();
    document.getElementById('r-nome')?.focus();
    if (!silent) setHashRoute('auth/requerimento');
}
window.goToRequerimento = () => goToRequerimentoFn(false);

function backToSelectFn(silent) {
    document.getElementById('screen-select')?.classList.remove('hidden');
    document.getElementById('screen-login')?.classList.add('hidden');
    document.getElementById('screen-requerimento')?.classList.add('hidden');
    document.getElementById('login-error')?.classList.add('hidden');
    document.getElementById('login-info')?.classList.add('hidden');
    document.getElementById('requerimento-error')?.classList.add('hidden');
    document.getElementById('requerimento-success')?.classList.add('hidden');
    if (!silent) setHashRoute('auth/selecao');
}
window.backToSelect = () => backToSelectFn(false);

function togglePassFn(id, el) {
    const p = document.getElementById(id); if (!p) return;
    const use = el.querySelector('use');
    if (p.type === 'password') { p.type = 'text'; if (use) use.setAttribute('href', '#i-eye-off'); }
    else { p.type = 'password'; if (use) use.setAttribute('href', '#i-eye'); }
}

// ============================================================
// EVENT LISTENERS
// ============================================================
function setupEventListeners() {
    document.getElementById('login-form')?.addEventListener('submit', handleLoginSubmit);
    document.getElementById('google-login-btn')?.addEventListener('click', handleGoogleLogin);
    document.getElementById('requerimento-form')?.addEventListener('submit', handleSignupSubmit);
    document.getElementById('user-request-form')?.addEventListener('submit', handleRequestSubmit);

    document.getElementById('admin-print-requests')?.addEventListener('click', () => window.printAdminRequests());

    document.getElementById('menu-layout-selector')?.addEventListener('change', function () {
        applyMenuLayout(this.value);
        showNotification('Salvo', 'Posição do menu atualizada.', 'success', 2000);
    });

    document.getElementById('users-icon-btn')?.addEventListener('click', () => {
        if (!isAdmin) return;
        if (_areaMode !== 'solicitacoes') {
            _areaMode = 'solicitacoes';
            sessionStorage.setItem(AREA_KEY + currentUser.uid, 'solicitacoes');
            updateAreaChrome('solicitacoes');
            renderAdminMenu();
        }
        gotoAdminTab('admin-usuarios');
    });

    document.getElementById('import-icon-btn')?.addEventListener('click', () => {
        if (!isAdmin) return;
        if (_areaMode !== 'operacoes') return;
        activateFleetTab('importar');
    });

    document.getElementById('admin-new-request-btn')?.addEventListener('click', () => {
        document.getElementById('admin-request-form')?.reset();
        const saidaSelect = document.getElementById('ar-saida');
        if (saidaSelect) {
            saidaSelect.innerHTML = '<option value="">Selecione...</option>';
            const userSelect = document.getElementById('u-saida');
            if (userSelect) {
                Array.from(userSelect.children).forEach(child => {
                    if (child.tagName === 'OPTGROUP') {
                        const grp = document.createElement('optgroup');
                        grp.label = child.label;
                        Array.from(child.children).forEach(opt => {
                            const newOpt = document.createElement('option');
                            newOpt.value = opt.value; newOpt.textContent = opt.textContent;
                            grp.appendChild(newOpt);
                        });
                        saidaSelect.appendChild(grp);
                    } else if (child.value) {
                        const newOpt = document.createElement('option');
                        newOpt.value = child.value; newOpt.textContent = child.textContent;
                        saidaSelect.appendChild(newOpt);
                    }
                });
            }
        }
        window.openModal('admin-new-request-modal');
    });
    document.getElementById('admin-request-form')?.addEventListener('submit', handleAdminRequestSubmit);
    document.getElementById('logout-btn')?.addEventListener('click', async () => {
        const ok = await sstConfirm('Deseja realmente sair?', 'Sair', 'warning');
        if (ok) doLogout('manual');
    });
    document.getElementById('toggle-password')?.addEventListener('click', function () { togglePassFn('password', this); });

    // FIX v20.4: null-safe + feature detection para getModifierState
    document.getElementById('password')?.addEventListener('keyup', function (e) {
        const warn = document.getElementById('capslock-warning');
        if (!warn) return;
        if (!e || typeof e.getModifierState !== 'function') return;
        warn.style.display = e.getModifierState('CapsLock') ? 'block' : 'none';
    });
    document.getElementById('password')?.addEventListener('blur', () => {
        document.getElementById('capslock-warning')?.style.setProperty('display', 'none');
    });
    document.getElementById('user-info-trigger')?.addEventListener('click', () => openProfileTab());

    window.openForgotPassword = async function (e) {
        e.preventDefault();
        const email = await sstPrompt('Digite seu e-mail para receber o link:', '', 'Redefinir Senha');
        if (!email) return;
        try { await Auth.sendReset(email); showNotification('E-mail enviado', 'Verifique sua caixa.', 'success'); }
        catch (err) { showNotification('Erro', 'Não foi possível enviar.', 'danger'); }
    };
    document.getElementById('notif-bell-btn')?.addEventListener('click', () => {
        if (isAdmin) Notifications.openNotifAdminModal(); else Notifications.openNotifViewModal();
    });
    document.getElementById('send-notif-btn')?.addEventListener('click', handleSendNotification);
    document.getElementById('new-user-btn')?.addEventListener('click', () => Users.openUserModal());
    document.getElementById('save-user-btn')?.addEventListener('click', () => Users.saveUser());
    document.getElementById('refresh-users')?.addEventListener('click', () => {
        Users.updateUsersTable(); Signups.subscribeSignups();
        showNotification('Atualizado', 'Lista atualizada.', 'success', 2000);
    });
    Users.setupUserFilters();

    document.getElementById('user-photo-input')?.addEventListener('change', function (e) {
        const f = e.target.files?.[0]; if (f) Users.handlePhotoSelect(f);
    });
    document.getElementById('user-photo-remove')?.addEventListener('click', () => Users.handlePhotoRemove());
    document.getElementById('ap-photo-input')?.addEventListener('change', function (e) {
        const f = e.target.files?.[0]; if (f) Profile.handleProfilePhotoSelect(f);
    });
    document.getElementById('ap-photo-remove')?.addEventListener('click', () => Profile.handleProfilePhotoRemove());
    document.getElementById('ap-save-btn')?.addEventListener('click', () => Profile.saveProfile());
    document.getElementById('up-photo-input')?.addEventListener('change', function (e) {
        const f = e.target.files?.[0]; if (f) Profile.handleProfilePhotoSelect(f);
    });
    document.getElementById('up-photo-remove')?.addEventListener('click', () => Profile.handleProfilePhotoRemove());
    document.getElementById('up-save-btn')?.addEventListener('click', () => Profile.saveProfile());

    Requests.setupRequestFilters(); History.setupHistoryFilters();

    document.getElementById('user-refresh')?.addEventListener('click', () => { Requests.updateUserTable(); showNotification('Atualizado', 'Lista atualizada.', 'success', 2000); });
    document.getElementById('admin-refresh')?.addEventListener('click', () => { Requests.updateAdminTable(); showNotification('Atualizado', 'Lista atualizada.', 'success', 2000); });
    document.getElementById('historico-refresh')?.addEventListener('click', () => { History.refreshHistory(); showNotification('Atualizado', 'Histórico atualizado.', 'success', 2000); });
    document.getElementById('historico-clear')?.addEventListener('click', () => History.clearAllHistory());

    document.getElementById('add-slot-block')?.addEventListener('click', async () => {
        await Schedule.addSlotBlock(document.getElementById('slot-date')?.value, document.getElementById('slot-start')?.value, document.getElementById('slot-end')?.value);
    });
    document.getElementById('add-single-slot')?.addEventListener('click', async () => {
        await Schedule.addSingleSlot(document.getElementById('single-slot-date')?.value, document.getElementById('single-slot-time')?.value);
    });
    document.getElementById('refresh-slots')?.addEventListener('click', () => {
        Schedule.renderSlotsAdmin();
        updateArchiveBadge();
        showNotification('Atualizado', 'Agenda atualizada.', 'success', 2000);
    });

    document.getElementById('archive-past-slots')?.addEventListener('click', async () => {
        await ScheduleArchive.openArchiveCalendar(db);
    });
    document.getElementById('archive-confirm-btn')?.addEventListener('click', async () => {
        await ScheduleArchive.archivePastSlots(db, () => {
            try { Schedule.renderSlotsAdmin(); } catch (e) {}
            updateArchiveBadge();
            ScheduleArchive.closeArchiveModal();
        });
    });

    document.getElementById('lixeira-clear')?.addEventListener('click', () => Trash.emptyTrash());
    document.getElementById('generate-report')?.addEventListener('click', () => Reports.generateReport());
    document.getElementById('export-excel')?.addEventListener('click', () => Reports.exportReportExcel());
    document.getElementById('export-pdf')?.addEventListener('click', () => Reports.exportReportPDF(false));
    document.getElementById('preview-pdf')?.addEventListener('click', () => Reports.exportReportPDF(true));
    document.getElementById('admin-export-pdf')?.addEventListener('click', () => Reports.exportReportPDF(false));
    document.getElementById('admin-export-excel')?.addEventListener('click', () => Reports.exportReportExcel());

    Dashboard.setupChartDownloads(); Dashboard.setupChartFilters();
    Settings.setupBackupButtons(handleBackup, handleImportBackup);

    document.getElementById('close-view-modal')?.addEventListener('click', () => Requests.closeViewModal());
    document.getElementById('close-pdf-modal')?.addEventListener('click', closePdfModal);
    document.getElementById('close-pdf-modal-btn')?.addEventListener('click', closePdfModal);
    document.getElementById('download-pdf')?.addEventListener('click', () => { Reports.exportReportPDF(false); setTimeout(closePdfModal, 1500); });

    document.querySelectorAll('.modal-overlay').forEach(m => {
        m.addEventListener('click', function (e) {
            if (e.target === this) {
                if (this.id === 'session-modal' || this.id === 'resume-modal' || this.id === 'area-select-modal') return;
                this.classList.remove('active');
            }
        });
    });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
            document.querySelectorAll('.modal-overlay.active').forEach(m => {
                if (m.id !== 'session-modal' && m.id !== 'resume-modal' && m.id !== 'area-select-modal' && m.id !== 'google-unauthorized-modal') m.classList.remove('active');
            });
        }
    });
    window.addEventListener('online', updateNetworkStatus);
    window.addEventListener('offline', updateNetworkStatus);

    // Mapa (botão no topo, nas duas áreas). Opcional: sem o arquivo o sistema abre igual.
    import('./mapa.js')
        .then((mod) => mod.initMapa())
        .catch((err) => console.warn('[SSOT] mapa.js indisponível:', err));

    // Agrupar contas e transferir dados (Usuários e Cadastros)
    import('./account-tools.js')
        .then((mod) => mod.initAccountTools())
        .catch((err) => console.warn('[SSOT] account-tools.js indisponível:', err));

    // Tabelas em cartões no celular (mobile.js)
    import('./mobile.js')
        .then((mod) => mod.initMobile())
        .catch((err) => console.warn('[SSOT] mobile.js indisponível:', err));
}

// ============================================================
// LOGIN HANDLERS
// ============================================================
async function handleLoginSubmit(e) {
    e.preventDefault();
    const email = document.getElementById('username')?.value.trim() || '';
    const password = document.getElementById('password')?.value || '';
    const btn = document.getElementById('login-submit-btn');
    const errBox = document.getElementById('login-error');
    const infoBox = document.getElementById('login-info');
    _loginInProgress = true;
    errBox?.classList.add('hidden'); infoBox?.classList.add('hidden');
    if (btn) { btn.disabled = true; btn.textContent = 'Entrando...'; }
    try {
        const user = await Auth.loginUser(email, password);
        const snap = await get(ref(db, 'users/' + user.uid));
        if (!snap.exists()) {
            const sc = await Signups.checkSignupByEmail(email);
            await Auth.logoutUser();
            if (sc.exists && sc.status === 'pendente') throw new Error('Sua solicitação está PENDENTE.');
            else if (sc.exists && sc.status === 'recusado') throw new Error('Sua solicitação foi RECUSADA.');
            else throw new Error('Usuário não cadastrado.');
        }
        const data = snap.val();
        if (data.active === false) { await Auth.logoutUser(); throw new Error('Conta desativada.'); }
        const mode = window._loginMode || 'user';
        const userRole = data.role || 'user';
        const isAdminRole = ADMIN_ROLES.includes(userRole);
        if (mode === 'admin' && !isAdminRole) { await Auth.logoutUser(); throw new Error('Sem acesso administrativo.'); }
        if (mode === 'user' && isAdminRole) { await Auth.logoutUser(); throw new Error('Use "Sou Setor".'); }
        currentUser = buildUser(user, data); isAdmin = isAdminRole; _loginInProgress = false;
        await enterSystem();
    } catch (err) {
        _loginInProgress = false;
        try { await Auth.logoutUser(); } catch (e) {}
        const msg = err.code ? Auth.getAuthErrorMessage(err) : err.message;
        if (errBox) { errBox.textContent = msg; errBox.classList.remove('hidden'); }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Entrar'; }
    }
}

async function handleGoogleLogin() {
    const btn = document.getElementById('google-login-btn');
    const errBox = document.getElementById('login-error');
    const infoBox = document.getElementById('login-info');
    _loginInProgress = true;
    errBox?.classList.add('hidden'); infoBox?.classList.add('hidden');
    if (btn) btn.disabled = true;
    try {
        const result = await Auth.loginWithGoogle();
        const googleUser = result.user;
        const email = (googleUser.email || '').toLowerCase();
        const snap = await get(ref(db, 'users/' + googleUser.uid));
        if (snap.exists()) {
            const data = snap.val();
            if (data.email && data.email.toLowerCase() !== email) { await Auth.logoutUser(); throw new Error('E-mail do Google diferente.'); }
            if (data.active === false) { await Auth.logoutUser(); throw new Error('Conta desativada.'); }

            // entra só na área certa (mesma regra do login com e-mail e senha)
            const mode = window._loginMode || 'user';
            const isAdminRole = ADMIN_ROLES.includes(data.role || 'user');
            if (mode === 'admin' && !isAdminRole) { await Auth.logoutUser(); throw new Error('Sem acesso administrativo.'); }
            if (mode === 'user' && isAdminRole) { await Auth.logoutUser(); throw new Error('Use "Sou Setor".'); }

            currentUser = buildUser(googleUser, data);
            isAdmin = isAdminRole;
            _loginInProgress = false;
            await enterSystem(); return;
        }

        // Conta do Google sem cadastro no SSOT: não fica logada e a conta temporária é removida
        const sc = await Signups.checkSignupByEmail(email);
        await Auth.discardUnregisteredAccount();
        _loginInProgress = false;

        if (sc.exists && sc.status === 'pendente') {
            if (infoBox) { infoBox.innerHTML = '<strong>Solicitação pendente</strong><p>Aguarde aprovação.</p>'; infoBox.classList.remove('hidden'); }
            return;
        }
        if (sc.exists && sc.status === 'recusado') {
            if (errBox) { errBox.textContent = 'Sua solicitação foi recusada.'; errBox.classList.remove('hidden'); }
            return;
        }

        // Nenhum cadastro: avisa antes de levar a pessoa para o requerimento
        showGoogleUnauthorized({ email, name: googleUser.displayName || '' });
    } catch (err) {
        _loginInProgress = false;
        try { await Auth.logoutUser(); } catch (e) {}
        const msg = err.code ? Auth.getAuthErrorMessage(err) : (err.message || 'Erro.');
        if (errBox) { errBox.textContent = msg; errBox.classList.remove('hidden'); }
    } finally { if (btn) btn.disabled = false; }
}

// Aviso no meio da tela: e-mail do Google que não existe na base do SSOT
function showGoogleUnauthorized({ email, name }) {
    document.getElementById('google-unauthorized-modal')?.remove();

    const overlay = document.createElement('div');
    overlay.id = 'google-unauthorized-modal';
    overlay.className = 'modal-overlay';
    overlay.style.zIndex = '4000';
    overlay.innerHTML = `
        <div class="modal modal-small" role="alertdialog" aria-modal="true" aria-labelledby="gua-title">
            <div class="modal-header modal-header-danger">
                <h3 id="gua-title">Acesso não autorizado</h3>
            </div>
            <div class="modal-body">
                <p style="color:#555;line-height:1.6;font-size:0.95rem;margin:0 0 10px;">
                    Não foi possível encontrar a conta <strong style="word-break:break-all;">${escapeHtml(email || 'informada')}</strong>
                    na base de dados do <strong>Sistema de Solicitações e Operações de Transporte</strong>.
                </p>
                <p style="color:#777;line-height:1.5;font-size:0.85rem;margin:0;">
                    Para usar o sistema, solicite o seu cadastro. Quando um administrador aprovar, você poderá entrar com o Google.
                </p>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn btn-secondary" data-gua="leave">Sair</button>
                <button type="button" class="btn btn-success" data-gua="signup">Solicitar Cadastro</button>
            </div>
        </div>`;

    const close = () => {
        overlay.classList.remove('active');
        setTimeout(() => overlay.remove(), 200);
    };

    overlay.addEventListener('click', (e) => {
        const act = e.target.closest('[data-gua]')?.getAttribute('data-gua');
        if (act === 'leave') {
            close();
            backToSelectFn();
        } else if (act === 'signup') {
            const q = new URLSearchParams();
            if (name) q.set('nome', name);
            if (email) q.set('email', email);
            window.location.href = 'requerimento.html' + (q.toString() ? '?' + q.toString() : '');
        }
    });

    document.body.appendChild(overlay);
    setTimeout(() => {
        overlay.classList.add('active');
        overlay.querySelector('[data-gua="signup"]')?.focus();
    }, 10);
}

async function handleSignupSubmit(e) {
    e.preventDefault();
    const nome = document.getElementById('r-nome')?.value.trim() || '';
    const email = document.getElementById('r-email')?.value.trim().toLowerCase() || '';
    const ramal = document.getElementById('r-ramal')?.value.trim() || '';
    const setor = document.getElementById('r-setor')?.value.trim() || '';
    const cargo = document.getElementById('r-cargo')?.value.trim() || '';
    const senha = document.getElementById('r-senha')?.value || '';
    const senha2 = document.getElementById('r-senha2')?.value || '';
    const justificativa = document.getElementById('r-justificativa')?.value.trim() || '';
    const errBox = document.getElementById('requerimento-error');
    const successBox = document.getElementById('requerimento-success');
    errBox?.classList.add('hidden'); successBox?.classList.add('hidden');
    if (!nome || !email || !ramal || !setor) { errBox.textContent = 'Preencha os campos.'; errBox.classList.remove('hidden'); return; }
    if (!senha || senha.length < 6) { errBox.textContent = 'Senha mínima 6 caracteres.'; errBox.classList.remove('hidden'); return; }
    if (senha !== senha2) { errBox.textContent = 'Senhas não coincidem.'; errBox.classList.remove('hidden'); return; }
    const btn = document.getElementById('requerimento-submit-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }
    try {
        await Signups.createSignup({ nome, email, ramal, setor, cargo, justificativa, senha, origin: 'form' });
        successBox.innerHTML = '<strong>Solicitação enviada!</strong><p>Aguarde aprovação.</p>';
        successBox.classList.remove('hidden');
        document.getElementById('requerimento-form')?.reset();
        setTimeout(() => backToSelectFn(), 6000);
    } catch (err) { errBox.textContent = err.message || 'Erro.'; errBox.classList.remove('hidden'); }
    finally { if (btn) { btn.disabled = false; btn.textContent = 'Enviar Solicitação'; } }
}

async function handleRequestSubmit(e) {
    e.preventDefault();
    const formData = {
        solicitante: document.getElementById('u-solicitante')?.value.trim(), email: document.getElementById('u-email')?.value.trim(),
        ramal: document.getElementById('u-ramal')?.value.trim(), setor: document.getElementById('u-setor')?.value.trim(),
        cargo: document.getElementById('u-cargo')?.value.trim() || '', destino: document.getElementById('u-destino')?.value.trim(),
        origem: document.getElementById('u-origem')?.value.trim() || '', finalidade: document.getElementById('u-finalidade')?.value.trim(),
        prioridade: document.getElementById('u-prioridade')?.value || 'normal', saida: document.getElementById('u-saida')?.value,
        retorno: document.getElementById('u-retorno')?.value || '', passageiros: document.getElementById('u-passageiros')?.value || '1',
        necessidades: document.getElementById('u-necessidades')?.value.trim() || '',
        nomesPassageiros: document.getElementById('u-nomes-passageiros')?.value.trim() || '',
        observacoes: document.getElementById('u-observacoes')?.value.trim() || ''
    };
    const required = ['solicitante', 'email', 'ramal', 'setor', 'destino', 'finalidade', 'saida'];
    for (const field of required) {
        if (!formData[field]) {
            showAlert('Preencha todos os campos obrigatórios.', 'danger');
            const fieldMap = { solicitante:'solicitante', email:'solicitante', ramal:'solicitante', setor:'solicitante', destino:'viagem', finalidade:'viagem', saida:'viagem' };
            window.goToFormTab(fieldMap[field] || 'solicitante'); return;
        }
    }
    try {
        const created = await Requests.createRequest(formData);
        if (formData.saida && formData.saida.includes('T')) {
            const [date, time] = formData.saida.split('T');
            if (date && time) try { await Schedule.reserveSlot(date, time, created.numero); } catch (e) {}
        }
        ['u-destino','u-origem','u-finalidade','u-saida','u-retorno','u-necessidades','u-nomes-passageiros','u-observacoes'].forEach(id => {
            const el = document.getElementById(id); if (el) el.value = '';
        });
        const p = document.getElementById('u-passageiros'); if (p) p.value = 1;
        const pr = document.getElementById('u-prioridade'); if (pr) pr.value = 'normal';
        window.goToFormTab('solicitante');
        showNotification('Enviada', `Solicitação ${created.numero} registrada!`, 'success');
    } catch (err) { showAlert('Erro: ' + (err.message || ''), 'danger'); }
}

async function handleAdminRequestSubmit(e) {
    e.preventDefault();
    const formData = {
        solicitante: document.getElementById('ar-solicitante')?.value.trim(), email: document.getElementById('ar-email')?.value.trim(),
        ramal: document.getElementById('ar-ramal')?.value.trim(), setor: document.getElementById('ar-setor')?.value.trim(),
        cargo: document.getElementById('ar-cargo')?.value.trim() || '', destino: document.getElementById('ar-destino')?.value.trim(),
        origem: document.getElementById('ar-origem')?.value.trim() || '', finalidade: document.getElementById('ar-finalidade')?.value.trim(),
        prioridade: document.getElementById('ar-prioridade')?.value || 'normal', saida: document.getElementById('ar-saida')?.value,
        retorno: document.getElementById('ar-retorno')?.value || '', passageiros: document.getElementById('ar-passageiros')?.value || '1',
        necessidades: document.getElementById('ar-necessidades')?.value.trim() || '',
        nomesPassageiros: document.getElementById('ar-nomes-passageiros')?.value.trim() || '',
        observacoes: document.getElementById('ar-observacoes')?.value.trim() || ''
    };
    const required = ['solicitante', 'email', 'ramal', 'setor', 'destino', 'finalidade', 'saida'];
    for (const field of required) { if (!formData[field]) { showAlert('Preencha os campos.', 'danger'); return; } }
    const btn = e.target.querySelector('button[type="submit"]');
    const original = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }
    try {
        const created = await Requests.createAdminRequest(formData);
        if (formData.saida && formData.saida.includes('T')) {
            const [date, time] = formData.saida.split('T');
            if (date && time) try { await Schedule.reserveSlot(date, time, created.numero); } catch (e) {}
        }
        window.closeModal('admin-new-request-modal');
        showNotification('Enviada', `Solicitação ${created.numero}!`, 'success');
    } catch (err) { showAlert('Erro: ' + (err.message || ''), 'danger'); }
    finally { if (btn) { btn.disabled = false; btn.textContent = original; } }
}

async function handleSendNotification() {
    const target = document.getElementById('notif-target')?.value || 'all';
    const type = document.getElementById('notif-type')?.value || 'info';
    const title = document.getElementById('notif-title')?.value || '';
    const message = document.getElementById('notif-message')?.value || '';
    const btn = document.getElementById('send-notif-btn');
    const originalText = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }
    try {
        await Notifications.sendNotification({ target, type, title, message });
        Notifications.closeNotifModal();
        showNotification('Enviada', 'Notificação enviada.', 'success');
    } catch (err) { showAlert(err.message || 'Erro.', 'danger'); }
    finally { if (btn) { btn.disabled = false; btn.textContent = originalText; } }
}

function handleBackup() {
    const backup = {
        meta: { app: 'SSOT', version: APP_VERSION, timestamp: new Date().toISOString(), createdBy: currentUser?.name || 'Sistema' },
        data: { requests: Requests.getRequests(), users: Users.getUsers(), trash: Trash.getTrash(), signups: Signups.getSignups(), notifications: Notifications.getNotifications() }
    };
    downloadJSON(backup, `backup_ssot_${new Date().toISOString().slice(0, 10)}`);
    History.addHistory('Backup Realizado', '-', `Por: ${currentUser?.name}`);
    showNotification('Backup', 'Arquivo gerado!', 'success');
}

async function handleImportBackup(file) {
    if (!file) return;
    const ok = await sstConfirm('Importar? Os dados serão MANTIDOS.', 'Importar Backup');
    if (!ok) return;
    try {
        const text = await file.text(); const data = JSON.parse(text); const payload = data.data || data;
        let imported = 0;
        const importCollection = async (col, items, idField) => {
            if (!Array.isArray(items)) return;
            for (const item of items) {
                const id = item[idField] || item.id; if (!id) continue;
                const copy = { ...item }; delete copy[idField]; delete copy.id;
                await set(ref(db, col + '/' + id), copy); imported++;
            }
        };
        await importCollection('requests', payload.requests, 'id');
        await importCollection('users', payload.users, 'uid');
        await History.addHistory('Backup Importado', '-', `${imported} registros`);
        showNotification('Importado', `${imported} registros.`, 'success');
    } catch (err) { showAlert('Erro ao importar.', 'danger'); }
}

function closePdfModal() { document.getElementById('pdf-modal')?.classList.remove('active'); }

function updateNetworkStatus() {
    const el = document.getElementById('servicos-network-status'); if (!el) return;
    el.textContent = navigator.onLine ? 'Online' : 'Offline';
    el.style.color = navigator.onLine ? '#27ae60' : '#c0392b';
}

document.addEventListener('DOMContentLoaded', init);
console.log(`[SSOT] v${APP_VERSION} · Firebase: ssot-ed9b1`);
