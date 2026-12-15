// ============================================================
// SSOT - CONTAS: AGRUPAR E TRANSFERIR DADOS (v1.0)
// Botões da guia "Usuários e Cadastros" (Setor e Administrador).
//
//  AGRUPAR CONTAS — liga duas (ou mais) contas da mesma pessoa. As solicitações
//  de todas as contas do grupo aparecem em cada uma delas (informações duplicadas
//  entre os perfis). Nada é movido nem apagado.
//    users/{uid}/linkedAccounts/{outroUid} = { email, name, linkedAt, linkedBy }
//
//  TRANSFERIR DADOS — passa as solicitações da conta antiga para a conta nova, sem
//  apagar nenhuma conta. Somem do histórico individual da conta antiga e passam a
//  aparecer na nova. Setor e Administrador continuam vendo tudo (a solicitação
//  guarda "transferidaDe").
//    requests/{id}/solicitanteUid, solicitanteEmail  → conta nova
//    requests/{id}/transferidaDe = { uid, email, name, at, by }
// ============================================================

import { ref, update } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

import { getUsers } from './users.js';
import { getRequests } from './requests.js';
import { escapeHtml, showNotification } from './utils.js';
import { sstConfirm, sstAlert } from './dialogs.js';
import { addHistory } from './history.js';

const norm = (t) => String(t || '').trim().toLowerCase();
const byName = (a, b) => String(a.name || a.email || '').localeCompare(String(b.name || b.email || ''), 'pt-BR');
const ROLE = { admin: 'Administrador', setor: 'Setor', user: 'Usuário' };

function me() {
    try { return (typeof window.getSsotUser === 'function' ? window.getSsotUser() : null) || {}; } catch (e) { return {}; }
}

const sortedUsers = () => getUsers().slice().sort(byName);
const userByUid = (uid) => getUsers().find(u => u.uid === uid) || null;

function ownedBy(u) {
    if (!u) return [];
    const email = norm(u.email);
    return getRequests().filter(r => r.solicitanteUid === u.uid || (email && norm(r.solicitanteEmail) === email));
}

function optionsHtml(selected) {
    return '<option value="">Selecione...</option>' + sortedUsers().map(u =>
        `<option value="${escapeHtml(u.uid)}" ${u.uid === selected ? 'selected' : ''}>${escapeHtml(u.name || u.email)} — ${escapeHtml(u.email || '')} (${ROLE[u.role] || 'Usuário'})</option>`
    ).join('');
}

// ------------------------------------------------------------
// Janela
// ------------------------------------------------------------
function openModal(id, title, bodyHtml, footerHtml) {
    closeModal(id);
    const ov = document.createElement('div');
    ov.id = id;
    ov.className = 'modal-overlay';
    ov.innerHTML = `
        <div class="modal acc-modal" style="max-width:720px;">
            <div class="modal-header"><h3>${escapeHtml(title)}</h3><button type="button" class="modal-close" data-acc="close">&times;</button></div>
            <div class="modal-body">${bodyHtml}</div>
            <div class="modal-footer">${footerHtml}</div>
        </div>`;
    ov.addEventListener('click', (e) => {
        if (e.target === ov || e.target.closest('[data-acc="close"]')) closeModal(id);
    });
    document.body.appendChild(ov);
    setTimeout(() => ov.classList.add('active'), 10);
    return ov;
}

function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('active');
    setTimeout(() => el.remove(), 200);
}

// ------------------------------------------------------------
// AGRUPAR CONTAS
// ------------------------------------------------------------
// grupos já existentes (componentes ligados por linkedAccounts)
function existingGroups() {
    const users = getUsers();
    const seen = new Set();
    const groups = [];
    users.forEach(u => {
        if (seen.has(u.uid)) return;
        const links = Object.keys(u.linkedAccounts || {});
        if (!links.length) return;
        const stack = [u.uid];
        const members = new Set();
        while (stack.length) {
            const id = stack.pop();
            if (members.has(id)) continue;
            members.add(id);
            const x = userByUid(id);
            Object.keys((x && x.linkedAccounts) || {}).forEach(o => { if (!members.has(o)) stack.push(o); });
        }
        members.forEach(id => seen.add(id));
        groups.push(Array.from(members).map(userByUid).filter(Boolean));
    });
    return groups.filter(g => g.length > 1);
}

// a lista de usuários chega do banco logo depois da gravação: atualiza duas vezes
function refreshGroups(ov) {
    const draw = () => { const box = ov.querySelector('#acc-g-groups'); if (box) box.innerHTML = groupsHtml(); };
    setTimeout(draw, 350);
    setTimeout(draw, 1500);
}

function groupsHtml() {
    const groups = existingGroups();
    if (!groups.length) return '<p class="acc-note" style="margin-top:14px;">Nenhum grupo de contas criado ainda.</p>';
    return `<div class="acc-groups"><h4>Grupos de contas</h4>${groups.map((g, i) => `
        <div class="acc-group-row">
            <span>${g.map(u => `<b>${escapeHtml(u.name || u.email)}</b> <small>(${escapeHtml(u.email || '')})</small>`).join(' &nbsp;•&nbsp; ')}</span>
            <button type="button" class="btn btn-danger btn-sm" data-acc="ungroup" data-g="${i}">Desfazer grupo</button>
        </div>`).join('')}</div>`;
}

function openGroupModal() {
    const body = `
        <p class="acc-note">Use quando a pessoa <b>perde o acesso</b> a uma conta e passa a usar outra. As duas contas ficam ligadas:
        as solicitações de uma aparecem também na outra. Nada é apagado nem movido.</p>
        <div class="acc-grid">
            <div class="acc-box"><h4>Conta 1</h4><select id="acc-g-a" class="form-control">${optionsHtml('')}</select><div class="acc-stat" id="acc-g-a-stat"></div></div>
            <div class="acc-box"><h4>Conta 2</h4><select id="acc-g-b" class="form-control">${optionsHtml('')}</select><div class="acc-stat" id="acc-g-b-stat"></div></div>
        </div>
        <div id="acc-g-groups">${groupsHtml()}</div>`;
    const ov = openModal('acc-group-modal', 'Agrupar contas', body,
        '<button type="button" class="btn btn-secondary" data-acc="close">Fechar</button><button type="button" class="btn btn-primary" id="acc-g-save">Agrupar contas</button>');

    const stat = (selId, outId) => {
        const u = userByUid(ov.querySelector('#' + selId).value);
        const out = ov.querySelector('#' + outId);
        if (!u) { out.innerHTML = ''; return; }
        const n = ownedBy(u).length;
        const linked = Object.values(u.linkedAccounts || {}).length;
        out.innerHTML = `<b>${n}</b> solicitação(ões)${linked ? ` · já agrupada com <b>${linked}</b> conta(s)` : ''}`;
    };
    ov.querySelector('#acc-g-a').addEventListener('change', () => stat('acc-g-a', 'acc-g-a-stat'));
    ov.querySelector('#acc-g-b').addEventListener('change', () => stat('acc-g-b', 'acc-g-b-stat'));

    ov.addEventListener('click', async (e) => {
        const un = e.target.closest('[data-acc="ungroup"]');
        if (un) { await ungroup(existingGroups()[parseInt(un.getAttribute('data-g'), 10)], ov); return; }
        if (e.target.closest('#acc-g-save')) await saveGroup(ov);
    });
}

async function saveGroup(ov) {
    const a = userByUid(ov.querySelector('#acc-g-a').value);
    const b = userByUid(ov.querySelector('#acc-g-b').value);
    if (!a || !b) { await sstAlert('Escolha as duas contas.', 'Agrupar contas', 'warning'); return; }
    if (a.uid === b.uid) { await sstAlert('Escolha duas contas diferentes.', 'Agrupar contas', 'warning'); return; }

    // todas as contas já ligadas a uma ou outra entram no mesmo grupo
    const members = new Map();
    [a, b].forEach(u => {
        members.set(u.uid, u);
        Object.keys(u.linkedAccounts || {}).forEach(id => { const x = userByUid(id); if (x) members.set(x.uid, x); });
    });
    const list = Array.from(members.values());

    const ok = await sstConfirm(
        `Agrupar ${list.length} contas?\n\n${list.map(u => `• ${u.name || u.email} (${u.email})`).join('\n')}\n\nAs solicitações de todas elas passam a aparecer em cada uma. Nada é apagado.`,
        'Agrupar contas', 'info');
    if (!ok) return;

    const now = new Date().toISOString();
    const by = me().name || 'Administrador';
    const updates = {};
    list.forEach(x => list.forEach(y => {
        if (x.uid === y.uid) return;
        updates[`users/${x.uid}/linkedAccounts/${y.uid}`] = { email: y.email || '', name: y.name || '', linkedAt: now, linkedBy: by };
    }));

    try {
        await update(ref(window._db), updates);
        await addHistory('Contas Agrupadas', '-', list.map(u => u.email).join(' + '));
        showNotification('Contas agrupadas', `${list.length} contas ligadas.`, 'success');
        refreshGroups(ov);
    } catch (err) {
        console.error('[Contas]', err);
        await sstAlert('Não foi possível agrupar as contas.\n\nVerifique as regras do banco.', 'Erro', 'danger');
    }
}

async function ungroup(group, ov) {
    if (!group || group.length < 2) return;
    const ok = await sstConfirm(`Desfazer o grupo?\n\n${group.map(u => `• ${u.name || u.email}`).join('\n')}\n\nCada conta volta a mostrar só as suas solicitações.`, 'Desfazer grupo', 'warning');
    if (!ok) return;
    const updates = {};
    group.forEach(x => group.forEach(y => { if (x.uid !== y.uid) updates[`users/${x.uid}/linkedAccounts/${y.uid}`] = null; }));
    try {
        await update(ref(window._db), updates);
        await addHistory('Grupo de Contas Desfeito', '-', group.map(u => u.email).join(' + '));
        showNotification('Grupo desfeito', 'As contas foram separadas.', 'success');
        refreshGroups(ov);
    } catch (err) {
        console.error('[Contas]', err);
        await sstAlert('Não foi possível desfazer o grupo.', 'Erro', 'danger');
    }
}

// ------------------------------------------------------------
// TRANSFERIR DADOS
// ------------------------------------------------------------
function openTransferModal() {
    const body = `
        <p class="acc-note">Passa as solicitações da <b>conta antiga</b> para a <b>conta nova</b>. Nenhuma conta é apagada.</p>
        <div class="acc-grid">
            <div class="acc-box"><h4>Conta antiga (sai)</h4><select id="acc-t-from" class="form-control">${optionsHtml('')}</select><div class="acc-stat" id="acc-t-from-stat"></div></div>
            <div class="acc-box"><h4>Conta nova (recebe)</h4><select id="acc-t-to" class="form-control">${optionsHtml('')}</select><div class="acc-stat" id="acc-t-to-stat"></div></div>
        </div>
        <div class="custom-checkbox" style="margin-top:14px;"><input type="checkbox" id="acc-t-disable"><span class="checkmark"></span><label for="acc-t-disable">Desativar a conta antiga depois de transferir (não apaga)</label></div>
        <div class="acc-warn">
            • As solicitações <b>somem do histórico individual</b> da conta antiga e passam a aparecer na conta nova.<br>
            • <b>Setor e Administrador continuam vendo tudo</b>, com a indicação de que a solicitação foi transferida.<br>
            • A conta antiga continua existindo e pode ser reutilizada.
        </div>`;
    const ov = openModal('acc-transfer-modal', 'Transferir dados entre contas', body,
        '<button type="button" class="btn btn-secondary" data-acc="close">Cancelar</button><button type="button" class="btn btn-warning" id="acc-t-save">Transferir dados</button>');

    const refresh = () => {
        const f = userByUid(ov.querySelector('#acc-t-from').value);
        const t = userByUid(ov.querySelector('#acc-t-to').value);
        ov.querySelector('#acc-t-from-stat').innerHTML = f ? `<b>${ownedBy(f).length}</b> solicitação(ões) serão passadas` : '';
        ov.querySelector('#acc-t-to-stat').innerHTML = t ? `Hoje tem <b>${ownedBy(t).length}</b> solicitação(ões)` : '';
    };
    ov.querySelector('#acc-t-from').addEventListener('change', refresh);
    ov.querySelector('#acc-t-to').addEventListener('change', refresh);
    ov.addEventListener('click', async (e) => { if (e.target.closest('#acc-t-save')) await doTransfer(ov); });
}

async function doTransfer(ov) {
    const from = userByUid(ov.querySelector('#acc-t-from').value);
    const to = userByUid(ov.querySelector('#acc-t-to').value);
    if (!from || !to) { await sstAlert('Escolha a conta antiga e a conta nova.', 'Transferir dados', 'warning'); return; }
    if (from.uid === to.uid) { await sstAlert('Escolha contas diferentes.', 'Transferir dados', 'warning'); return; }

    const list = ownedBy(from);
    if (!list.length) { await sstAlert(`${from.name || from.email} não tem solicitações para transferir.`, 'Nada a transferir', 'info'); return; }
    const disable = !!ov.querySelector('#acc-t-disable').checked;

    const ok = await sstConfirm(
        `Transferir ${list.length} solicitação(ões)?\n\nDe: ${from.name || from.email} (${from.email})\nPara: ${to.name || to.email} (${to.email})\n\nElas somem do histórico individual da conta antiga e passam a aparecer na conta nova. Setor e Administrador continuam vendo tudo.${disable ? '\n\nA conta antiga será desativada (não apagada).' : ''}`,
        'Transferir dados', 'warning');
    if (!ok) return;

    const btn = ov.querySelector('#acc-t-save');
    if (btn) { btn.disabled = true; btn.textContent = 'Transferindo...'; }

    const now = new Date().toISOString();
    const by = me().name || 'Administrador';
    const mark = { uid: from.uid, email: from.email || '', name: from.name || '', at: now, by };

    try {
        // em lotes, para não montar uma gravação gigante
        for (let i = 0; i < list.length; i += 80) {
            const updates = {};
            list.slice(i, i + 80).forEach(r => {
                updates[`requests/${r.id}/solicitanteUid`] = to.uid;
                updates[`requests/${r.id}/solicitanteEmail`] = to.email || '';
                updates[`requests/${r.id}/transferidaDe`] = mark;
            });
            await update(ref(window._db), updates);
        }

        const extra = {};
        extra[`users/${from.uid}/transferredTo`] = { uid: to.uid, email: to.email || '', name: to.name || '', at: now, by, count: list.length };
        extra[`users/${to.uid}/transferredFrom/${from.uid}`] = { email: from.email || '', name: from.name || '', at: now, by, count: list.length };
        if (disable) extra[`users/${from.uid}/active`] = false;
        await update(ref(window._db), extra);

        await addHistory('Dados Transferidos', '-', `${list.length} solicitação(ões): ${from.email} → ${to.email}${disable ? ' (conta antiga desativada)' : ''}`);
        showNotification('Dados transferidos', `${list.length} solicitação(ões) passaram para ${to.name || to.email}.`, 'success', 6000);
        closeModal('acc-transfer-modal');
    } catch (err) {
        console.error('[Contas]', err);
        await sstAlert('Não foi possível transferir os dados.\n\n' + (err?.message || ''), 'Erro', 'danger');
        if (btn) { btn.disabled = false; btn.textContent = 'Transferir dados'; }
    }
}

// ------------------------------------------------------------
// Inicialização (botões ficam na guia Usuários e Cadastros)
// ------------------------------------------------------------
let _bound = false;
export function initAccountTools() {
    if (_bound) return;
    _bound = true;
    document.addEventListener('click', (e) => {
        if (e.target.closest('#group-accounts-btn')) openGroupModal();
        else if (e.target.closest('#transfer-data-btn')) openTransferModal();
    });
                                     }
