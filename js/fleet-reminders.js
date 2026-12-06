// ============================================================
// SSOT · FROTA — LEMBRETES (v1.0)
// Painel à direita da guia Viagens: lembretes com data e hora para
// serviços, abastecimentos, revisões, documentos etc.
//
// Banco: fleetReminders/{id}
//   { title, kind, vehicle, date:'YYYY-MM-DD', time:'HH:mm'|'', notes,
//     done, doneAt, doneBy, createdBy, createdAt }
// ============================================================

import {
    ref, onValue, push, set, update, remove
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

import { showNotification, escapeHtml } from './utils.js';
import { sstConfirm } from './dialogs.js';
import { addHistory } from './history.js';

const DB_PATH = 'fleetReminders';

const KINDS = [
    { id: 'servico',       label: 'Serviço',                icon: 'i-cog',       cls: 'rem-kind-servico' },
    { id: 'abastecimento', label: 'Abastecimento',          icon: 'i-truck',     cls: 'rem-kind-abastecimento' },
    { id: 'revisao',       label: 'Revisão / troca de óleo', icon: 'i-cog',       cls: 'rem-kind-revisao' },
    { id: 'documento',     label: 'Documento / IPVA',       icon: 'i-file-text', cls: 'rem-kind-documento' },
    { id: 'outro',         label: 'Outro',                  icon: 'i-clock',     cls: 'rem-kind-outro' }
];
const KIND_BY_ID = Object.fromEntries(KINDS.map(k => [k.id, k]));

let _db = null;
let _user = null;
let _list = [];
let _unsub = null;
let _error = '';
let _filter = 'pendentes';      // 'pendentes' | 'concluidos'
let _root = null;               // elemento onde o painel está montado
let _getVehicles = () => [];
let _alertedOverdue = false;

export function setRemindersContext(db, user) {
    _db = db;
    _user = user;
}

// ============================================================
// DATAS
// ============================================================
function dueDate(r) {
    if (!r || !r.date) return null;
    const [y, m, d] = String(r.date).split('-').map(Number);
    if (!y || !m || !d) return null;
    if (r.time && /^\d{2}:\d{2}$/.test(r.time)) {
        const [hh, mm] = r.time.split(':').map(Number);
        return new Date(y, m - 1, d, hh, mm, 0, 0);
    }
    return new Date(y, m - 1, d, 23, 59, 59, 999);   // sem hora: vale até o fim do dia
}

function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function whenInfo(r) {
    if (r.done) return { cls: 'done', text: 'Concluído', rank: 3 };
    const due = dueDate(r);
    if (!due) return { cls: 'soon', text: 'Sem data', rank: 2 };

    const now = new Date();
    if (due < now) {
        const days = Math.max(0, Math.floor((startOfDay(now) - startOfDay(due)) / 86400000));
        return { cls: 'overdue', text: days === 0 ? 'Atrasado' : `Atrasado ${days}d`, rank: 0 };
    }
    const diff = Math.round((startOfDay(due) - startOfDay(now)) / 86400000);
    if (diff === 0) return { cls: 'today', text: 'Hoje', rank: 1 };
    if (diff === 1) return { cls: 'soon', text: 'Amanhã', rank: 2 };
    return { cls: 'soon', text: `Em ${diff} dias`, rank: 2 };
}

function fmtDateBR(dateStr) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

// ============================================================
// ASSINATURA
// ============================================================
export function subscribeReminders() {
    if (!_db) return null;
    if (_unsub) return _unsub;

    _unsub = onValue(ref(_db, DB_PATH), (snap) => {
        _error = '';
        _list = [];
        snap.forEach(child => {
            const v = child.val();
            if (v && typeof v === 'object') _list.push({ ...v, id: child.key });
        });
        renderList();
        maybeAlertOverdue();
    }, (err) => {
        console.warn('[Reminders]', err?.code || err?.message);
        _error = (err?.code === 'PERMISSION_DENIED')
            ? 'O banco não liberou a leitura de "fleetReminders". Veja as regras do Firebase.'
            : 'Não foi possível carregar os lembretes.';
        renderList();
    });

    return _unsub;
}

export function unsubscribeReminders() {
    if (_unsub) { try { _unsub(); } catch (e) {} _unsub = null; }
}

function maybeAlertOverdue() {
    if (_alertedOverdue || !_list.length) return;
    const overdue = _list.filter(r => !r.done && whenInfo(r).cls === 'overdue').length;
    if (overdue > 0) {
        _alertedOverdue = true;
        showNotification('Lembretes da frota',
            `${overdue} lembrete${overdue > 1 ? 's' : ''} atrasado${overdue > 1 ? 's' : ''}.`, 'warning', 6000);
    }
}

// ============================================================
// MONTAGEM DO PAINEL
// ============================================================
export function mountReminders(container, getVehicles) {
    if (!container) return;
    _root = container;
    if (typeof getVehicles === 'function') _getVehicles = getVehicles;

    const vehicles = (_getVehicles() || []).filter(Boolean);
    const today = new Date();
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    container.innerHTML = `
        <div class="rem-head">
            <div class="rem-title">
                <svg class="si si-fw"><use href="#i-clock"/></svg>
                <h3>Lembretes</h3>
            </div>
            <span class="rem-summary" id="rem-summary"></span>
        </div>

        <div class="rem-form" id="rem-form">
            <input type="text" id="rem-title" class="form-control" maxlength="80" placeholder="O que precisa ser feito? (ex.: trocar óleo)">
            <div class="rem-form-row">
                <select id="rem-kind" class="form-control">
                    ${KINDS.map(k => `<option value="${k.id}">${escapeHtml(k.label)}</option>`).join('')}
                </select>
                <select id="rem-vehicle" class="form-control">
                    <option value="">Qualquer veículo</option>
                    ${vehicles.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('')}
                </select>
            </div>
            <div class="rem-form-row">
                <input type="date" id="rem-date" class="form-control" value="${todayKey}" aria-label="Data">
                <input type="time" id="rem-time" class="form-control" aria-label="Hora (opcional)">
            </div>
            <input type="text" id="rem-notes" class="form-control" maxlength="160" placeholder="Observação (opcional)">
            <button type="button" class="btn btn-primary btn-sm rem-add-btn" id="rem-add-btn">
                <svg class="si"><use href="#i-plus-circle"/></svg> Adicionar lembrete
            </button>
        </div>

        <div class="rem-filter" id="rem-filter">
            <button type="button" class="rem-filter-btn ${_filter === 'pendentes' ? 'active' : ''}" data-rem-filter="pendentes">Pendentes</button>
            <button type="button" class="rem-filter-btn ${_filter === 'concluidos' ? 'active' : ''}" data-rem-filter="concluidos">Concluídos</button>
        </div>

        <div class="rem-list" id="rem-list"></div>
    `;

    container.querySelector('#rem-add-btn').addEventListener('click', addReminder);
    container.querySelector('#rem-title').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); addReminder(); }
    });
    container.querySelector('#rem-filter').addEventListener('click', (e) => {
        const b = e.target.closest('[data-rem-filter]');
        if (!b) return;
        _filter = b.getAttribute('data-rem-filter');
        container.querySelectorAll('[data-rem-filter]').forEach(x =>
            x.classList.toggle('active', x === b));
        renderList();
    });
    container.querySelector('#rem-list').addEventListener('click', onListClick);

    subscribeReminders();
    renderList();
}


// ============================================================
// RASCUNHO — preserva o que a pessoa já digitou quando o painel é redesenhado
// (a Frota se redesenha sempre que chegam dados novos do banco)
// ============================================================
const DRAFT_FIELDS = ['rem-title', 'rem-kind', 'rem-vehicle', 'rem-date', 'rem-time', 'rem-notes'];

export function captureReminderDraft() {
    if (!_root || !_root.isConnected) return null;
    const draft = { values: {}, focus: null, filter: _filter };
    DRAFT_FIELDS.forEach(id => {
        const el = _root.querySelector('#' + id);
        if (el) draft.values[id] = el.value;
    });
    const active = document.activeElement;
    if (active && active.id && DRAFT_FIELDS.includes(active.id)) draft.focus = active.id;
    return draft;
}

export function restoreReminderDraft(draft) {
    if (!draft || !_root) return;
    DRAFT_FIELDS.forEach(id => {
        const el = _root.querySelector('#' + id);
        if (el && draft.values[id] !== undefined) el.value = draft.values[id];
    });
    if (draft.focus) _root.querySelector('#' + draft.focus)?.focus();
}

// ============================================================
// LISTA
// ============================================================
function renderList() {
    if (!_root || !_root.isConnected) return;
    const listEl = _root.querySelector('#rem-list');
    const sumEl = _root.querySelector('#rem-summary');
    if (!listEl) return;

    if (_error) {
        listEl.innerHTML = `<div class="rem-empty rem-error">${escapeHtml(_error)}</div>`;
        if (sumEl) sumEl.textContent = '';
        return;
    }

    const pending = _list.filter(r => !r.done);
    const overdue = pending.filter(r => whenInfo(r).cls === 'overdue').length;
    const todayCount = pending.filter(r => whenInfo(r).cls === 'today').length;

    if (sumEl) {
        const parts = [];
        if (overdue) parts.push(`<span class="rem-pill overdue">${overdue} atrasado${overdue > 1 ? 's' : ''}</span>`);
        if (todayCount) parts.push(`<span class="rem-pill today">${todayCount} hoje</span>`);
        sumEl.innerHTML = parts.join('') || `<span class="rem-pill neutral">${pending.length} pendente${pending.length !== 1 ? 's' : ''}</span>`;
    }

    let items;
    if (_filter === 'concluidos') {
        items = _list.filter(r => r.done)
            .sort((a, b) => String(b.doneAt || '').localeCompare(String(a.doneAt || '')));
    } else {
        items = pending.slice().sort((a, b) => {
            const da = dueDate(a), db = dueDate(b);
            return (da ? da.getTime() : Infinity) - (db ? db.getTime() : Infinity);
        });
    }

    if (!items.length) {
        listEl.innerHTML = `<div class="rem-empty">${_filter === 'concluidos'
            ? 'Nenhum lembrete concluído ainda.'
            : 'Nenhum lembrete pendente.<br><small>Use o formulário acima para criar o primeiro.</small>'}</div>`;
        return;
    }

    listEl.innerHTML = items.map(r => {
        const kind = KIND_BY_ID[r.kind] || KIND_BY_ID.outro;
        const w = whenInfo(r);
        const when = `${fmtDateBR(r.date)}${r.time ? ' às ' + escapeHtml(r.time) : ''}`;
        const sub = [r.vehicle, r.notes].filter(Boolean).map(escapeHtml).join(' · ');
        return `
        <div class="rem-item ${w.cls}${r.done ? ' is-done' : ''}" data-id="${escapeHtml(r.id)}">
            <div class="rem-icon ${kind.cls}"><svg class="si"><use href="#${kind.icon}"/></svg></div>
            <div class="rem-main">
                <div class="rem-item-title">${escapeHtml(r.title || kind.label)}</div>
                <div class="rem-item-when">${when} <span class="rem-badge ${w.cls}">${escapeHtml(w.text)}</span></div>
                ${sub ? `<div class="rem-item-sub">${sub}</div>` : ''}
            </div>
            <div class="rem-actions">
                <button type="button" class="rem-btn rem-btn-ok" data-rem-act="toggle" title="${r.done ? 'Reabrir' : 'Marcar como feito'}">
                    <svg class="si"><use href="#${r.done ? 'i-undo' : 'i-check-circle'}"/></svg>
                </button>
                <button type="button" class="rem-btn rem-btn-del" data-rem-act="delete" title="Excluir">
                    <svg class="si"><use href="#i-trash"/></svg>
                </button>
            </div>
        </div>`;
    }).join('');
}

// ============================================================
// AÇÕES
// ============================================================
async function addReminder() {
    if (!_db) { showNotification('Erro', 'Sistema não conectado.', 'danger'); return; }
    const g = (id) => _root?.querySelector('#' + id);
    const title = (g('rem-title')?.value || '').trim();
    const date = g('rem-date')?.value || '';

    if (!title) {
        showNotification('Atenção', 'Escreva o que precisa ser feito.', 'warning');
        g('rem-title')?.focus();
        return;
    }
    if (!date) {
        showNotification('Atenção', 'Escolha a data do lembrete.', 'warning');
        g('rem-date')?.focus();
        return;
    }

    const btn = g('rem-add-btn');
    if (btn) btn.disabled = true;

    try {
        const newRef = push(ref(_db, DB_PATH));
        await set(newRef, {
            title,
            kind: g('rem-kind')?.value || 'outro',
            vehicle: g('rem-vehicle')?.value || '',
            date,
            time: g('rem-time')?.value || '',
            notes: (g('rem-notes')?.value || '').trim(),
            done: false,
            createdBy: _user?.name || 'Sistema',
            createdAt: new Date().toISOString()
        });

        try { await addHistory('Lembrete da Frota', '-', `${title} · ${fmtDateBR(date)}`); } catch (e) {}

        if (g('rem-title')) g('rem-title').value = '';
        if (g('rem-notes')) g('rem-notes').value = '';
        if (g('rem-time')) g('rem-time').value = '';
        showNotification('Lembrete criado', title, 'success', 2500);
    } catch (err) {
        console.error('[Reminders] add:', err);
        const denied = err?.code === 'PERMISSION_DENIED' || /permission/i.test(err?.message || '');
        showNotification('Erro',
            denied ? 'O banco não permitiu salvar. Libere "fleetReminders" nas regras do Firebase.'
                   : 'Não foi possível salvar o lembrete.',
            'danger', 7000);
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function onListClick(e) {
    const btn = e.target.closest('[data-rem-act]');
    if (!btn) return;
    const item = btn.closest('[data-id]');
    const id = item?.getAttribute('data-id');
    const r = _list.find(x => x.id === id);
    if (!r) return;

    if (btn.getAttribute('data-rem-act') === 'toggle') {
        try {
            await update(ref(_db, `${DB_PATH}/${id}`), r.done
                ? { done: false, doneAt: null, doneBy: null }
                : { done: true, doneAt: new Date().toISOString(), doneBy: _user?.name || 'Sistema' });
        } catch (err) {
            console.error('[Reminders] toggle:', err);
            showNotification('Erro', 'Não foi possível atualizar.', 'danger');
        }
        return;
    }

    if (btn.getAttribute('data-rem-act') === 'delete') {
        const ok = await sstConfirm(`Excluir o lembrete "${r.title}"?`, 'Excluir lembrete', 'warning');
        if (!ok) return;
        try {
            await remove(ref(_db, `${DB_PATH}/${id}`));
        } catch (err) {
            console.error('[Reminders] delete:', err);
            showNotification('Erro', 'Não foi possível excluir.', 'danger');
        }
    }
}