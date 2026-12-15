// ============================================================
// SSOT - PORTAL (v1.0)
// Guia "Portal" dos usuários comuns: avisos (mensagens de texto) e links
// publicados pelo administrador.
//   • banco: siteSettings/portal/items/{id}   (leitura: logado · escrita: administrador)
//   • o administrador edita em Configurações > Portal
// ============================================================

import {
    ref, onValue, set, update, remove, push
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

import { escapeHtml, showNotification } from './utils.js';
import { sstConfirm } from './dialogs.js';
import { addHistory } from './history.js';

let _db = null;
let _user = null;
let _items = [];
let _unsub = null;
let _editId = null;       // item em edição no editor
let _kind = 'text';       // tipo do formulário: 'text' | 'link'

export function setPortalContext(db, currentUser) {
    _db = db;
    _user = currentUser;
}

const isOwner = () => _user && _user.role === 'admin';

// ------------------------------------------------------------
// Dados
// ------------------------------------------------------------
export function subscribePortal() {
    if (!_db) return;
    unsubscribePortal();
    _unsub = onValue(ref(_db, 'siteSettings/portal/items'), (snap) => {
        const list = [];
        snap.forEach(ch => {
            const v = ch.val();
            if (v && typeof v === 'object') list.push({ ...v, id: ch.key });
        });
        list.sort((a, b) => (a.order || 0) - (b.order || 0));
        _items = list;
        renderPortalPage();
        renderPortalAdmin();
    }, (err) => console.warn('[Portal]', err?.code || err?.message));
}

export function unsubscribePortal() {
    if (_unsub) { try { _unsub(); } catch (e) {} _unsub = null; }
    _items = [];
}

// Só aceita endereços seguros (http, https, mailto, tel); "www.x.com" vira https://
export function safeUrl(raw) {
    let u = String(raw || '').trim();
    if (!u) return '';
    if (/^(https?:|mailto:|tel:)/i.test(u)) return u;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return '';        // outro esquema (javascript:, data: ...)
    return 'https://' + u.replace(/^\/+/, '');
}

function hostOf(url) {
    try { return new URL(url).host || url; } catch (e) { return url; }
}

// ------------------------------------------------------------
// Página do usuário
// ------------------------------------------------------------
function itemHtml(it) {
    if (it.type === 'link') {
        const url = safeUrl(it.url);
        if (!url) return '';
        return `
            <a class="portal-card portal-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">
                <span class="portal-ico"><svg class="si"><use href="#i-route"/></svg></span>
                <div>
                    <h4>${escapeHtml(it.title || hostOf(url))}</h4>
                    ${it.description ? `<p>${escapeHtml(it.description)}</p>` : ''}
                    <small>${escapeHtml(hostOf(url))}</small>
                </div>
                <span class="portal-go" aria-hidden="true">↗</span>
            </a>`;
    }
    const text = String(it.text || '').trim();
    if (!text && !it.title) return '';
    return `
        <div class="portal-card portal-text">
            <span class="portal-ico"><svg class="si"><use href="#i-bell"/></svg></span>
            <div>
                ${it.title ? `<h4>${escapeHtml(it.title)}</h4>` : ''}
                ${text ? `<p>${escapeHtml(text).replace(/\n/g, '<br>')}</p>` : ''}
            </div>
        </div>`;
}

function portalHtml() {
    const html = _items.map(itemHtml).filter(Boolean).join('');
    if (html) return html;
    return `
        <div class="portal-empty">
            <svg class="si"><use href="#i-info"/></svg>
            <b>Ainda não há nada aqui</b>
            <p>Quando houver avisos ou links para você, eles vão aparecer neste espaço.</p>
        </div>`;
}

export function renderPortalPage() {
    const box = document.getElementById('portal-content');
    if (box) box.innerHTML = portalHtml();
}

// ------------------------------------------------------------
// Editor do administrador (Configurações > Portal)
// ------------------------------------------------------------
export function renderPortalAdmin() {
    const box = document.getElementById('portal-admin-container');
    if (!box) return;

    if (!isOwner()) {
        box.innerHTML = '<p class="notes-empty">Somente o administrador pode editar o Portal.</p>';
        return;
    }

    const editing = _items.find(i => i.id === _editId) || null;
    if (_editId && !editing) _editId = null;
    const kind = editing ? (editing.type === 'link' ? 'link' : 'text') : _kind;

    box.innerHTML = `
        <p class="tv-note">O que for publicado aqui aparece na guia <b>Portal</b> dos usuários comuns.
        Adicione mensagens de texto e links; use as setas para mudar a ordem.</p>

        <div class="pa-form">
            <div class="pa-kind">
                <button type="button" class="btn btn-sm ${kind === 'text' ? 'btn-primary' : 'btn-secondary'}" data-pa-kind="text" ${editing ? 'disabled' : ''}>Mensagem de texto</button>
                <button type="button" class="btn btn-sm ${kind === 'link' ? 'btn-primary' : 'btn-secondary'}" data-pa-kind="link" ${editing ? 'disabled' : ''}>Link</button>
            </div>
            ${kind === 'link' ? `
                <div class="pa-row">
                    <div class="form-group"><label for="pa-title">Nome do link <span class="required">*</span></label>
                        <input id="pa-title" class="form-control" maxlength="80" placeholder="Ex.: Intranet" value="${escapeHtml(editing?.title || '')}"></div>
                    <div class="form-group"><label for="pa-url">Endereço <span class="required">*</span></label>
                        <input id="pa-url" class="form-control" maxlength="500" placeholder="https://..." value="${escapeHtml(editing?.url || '')}"></div>
                </div>
                <div class="form-group"><label for="pa-desc">Descrição (opcional)</label>
                    <input id="pa-desc" class="form-control" maxlength="160" placeholder="Uma frase explicando o link" value="${escapeHtml(editing?.description || '')}"></div>
            ` : `
                <div class="form-group"><label for="pa-title">Título (opcional)</label>
                    <input id="pa-title" class="form-control" maxlength="80" placeholder="Ex.: Aviso importante" value="${escapeHtml(editing?.title || '')}"></div>
                <div class="form-group"><label for="pa-text">Mensagem <span class="required">*</span></label>
                    <textarea id="pa-text" class="form-control" rows="4" maxlength="1200" placeholder="Escreva o recado para os usuários...">${escapeHtml(editing?.text || '')}</textarea></div>
            `}
            <div class="action-buttons">
                <button type="button" class="btn btn-primary btn-sm" data-pa="save">${editing ? 'Salvar alterações' : 'Adicionar ao Portal'}</button>
                ${editing ? '<button type="button" class="btn btn-secondary btn-sm" data-pa="cancel">Cancelar edição</button>' : ''}
            </div>
        </div>

        <div class="pa-list">
            ${_items.length ? _items.map((it, i) => `
                <div class="pa-item">
                    <span class="portal-ico" style="width:34px;height:34px;border-radius:9px;flex:none;display:flex;align-items:center;justify-content:center;background:#eaf4fc;color:#3498db;">
                        <svg class="si"><use href="#${it.type === 'link' ? 'i-route' : 'i-bell'}"/></svg></span>
                    <div class="pa-main">
                        <b>${escapeHtml(it.title || (it.type === 'link' ? hostOf(safeUrl(it.url)) : String(it.text || '').slice(0, 50)) || 'Sem título')}</b>
                        <small>${it.type === 'link' ? escapeHtml(safeUrl(it.url)) : escapeHtml(String(it.text || '').slice(0, 90))}</small>
                    </div>
                    <div class="pa-actions">
                        <button type="button" class="btn btn-secondary btn-sm" title="Subir" data-pa="up" data-id="${it.id}" ${i === 0 ? 'disabled' : ''}>↑</button>
                        <button type="button" class="btn btn-secondary btn-sm" title="Descer" data-pa="down" data-id="${it.id}" ${i === _items.length - 1 ? 'disabled' : ''}>↓</button>
                        <button type="button" class="btn btn-primary btn-sm" title="Editar" data-pa="edit" data-id="${it.id}"><svg class="si"><use href="#i-edit"/></svg></button>
                        <button type="button" class="btn btn-danger btn-sm" title="Excluir" data-pa="del" data-id="${it.id}"><svg class="si"><use href="#i-trash"/></svg></button>
                    </div>
                </div>`).join('') : '<p class="notes-empty">Nada publicado ainda. Os usuários verão "Ainda não há nada aqui".</p>'}
        </div>

        <div class="pa-preview-title">Como os usuários veem</div>
        <div class="portal-content">${portalHtml()}</div>`;

    bindAdmin(box);
}

function bindAdmin(box) {
    box.querySelectorAll('[data-pa-kind]').forEach(b => {
        b.addEventListener('click', () => { _kind = b.getAttribute('data-pa-kind'); renderPortalAdmin(); });
    });
    box.querySelectorAll('[data-pa]').forEach(b => {
        b.addEventListener('click', () => onAdminAction(b.getAttribute('data-pa'), b.getAttribute('data-id')));
    });
}

async function onAdminAction(action, id) {
    if (!isOwner() || !_db) return;

    if (action === 'cancel') { _editId = null; renderPortalAdmin(); return; }

    if (action === 'edit') { _editId = id; renderPortalAdmin(); document.getElementById('pa-title')?.focus(); return; }

    if (action === 'del') {
        const it = _items.find(i => i.id === id);
        if (!it) return;
        const ok = await sstConfirm(`Excluir "${it.title || (it.type === 'link' ? 'este link' : 'esta mensagem')}" do Portal?`, 'Excluir do Portal', 'danger');
        if (!ok) return;
        try {
            await remove(ref(_db, `siteSettings/portal/items/${id}`));
            if (_editId === id) _editId = null;
            await addHistory('Portal Atualizado', '-', `Excluído: ${it.title || it.type}`);
            showNotification('Portal', 'Item removido.', 'success', 2000);
        } catch (err) { portalError(err); }
        return;
    }

    if (action === 'up' || action === 'down') {
        const i = _items.findIndex(x => x.id === id);
        const j = action === 'up' ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= _items.length) return;
        const a = _items[i], b = _items[j];
        const ao = a.order || (i + 1), bo = b.order || (j + 1);
        try {
            await update(ref(_db, 'siteSettings/portal/items'), {
                [`${a.id}/order`]: bo === ao ? bo + (action === 'up' ? -1 : 1) : bo,
                [`${b.id}/order`]: ao
            });
        } catch (err) { portalError(err); }
        return;
    }

    if (action === 'save') await saveItem();
}

async function saveItem() {
    const editing = _items.find(i => i.id === _editId) || null;
    const kind = editing ? (editing.type === 'link' ? 'link' : 'text') : _kind;
    const val = (id) => (document.getElementById(id)?.value || '').trim();

    let data;
    if (kind === 'link') {
        const title = val('pa-title');
        const url = safeUrl(val('pa-url'));
        if (!title) { showNotification('Atenção', 'Informe o nome do link.', 'warning'); return; }
        if (!url) { showNotification('Atenção', 'Informe um endereço válido (https://...).', 'warning'); return; }
        data = { type: 'link', title, url, description: val('pa-desc') };
    } else {
        const text = val('pa-text');
        if (!text) { showNotification('Atenção', 'Escreva a mensagem.', 'warning'); return; }
        data = { type: 'text', title: val('pa-title'), text };
    }

    try {
        if (editing) {
            await update(ref(_db, `siteSettings/portal/items/${editing.id}`), {
                ...data, updatedAt: new Date().toISOString(), updatedBy: _user?.name || 'Administrador'
            });
            await addHistory('Portal Atualizado', '-', `Editado: ${data.title || data.type}`);
            _editId = null;
        } else {
            const order = (_items.reduce((m, i) => Math.max(m, i.order || 0), 0)) + 1;
            const nr = push(ref(_db, 'siteSettings/portal/items'));
            await set(nr, { ...data, order, createdAt: new Date().toISOString(), createdBy: _user?.name || 'Administrador' });
            await addHistory('Portal Atualizado', '-', `Adicionado: ${data.title || data.type}`);
        }
        showNotification('Portal', 'Salvo! Os usuários já veem a alteração.', 'success', 2200);
    } catch (err) { portalError(err); }
}

function portalError(err) {
    console.warn('[Portal]', err?.code || err?.message);
    const denied = err && (err.code === 'PERMISSION_DENIED' || /permission/i.test(err.message || ''));
    showNotification('Erro', denied
        ? 'O banco não permitiu salvar. Libere a escrita de "siteSettings" para administradores nas regras.'
        : 'Não foi possível salvar o Portal.', 'danger');
}

window.__portalStop = unsubscribePortal;
