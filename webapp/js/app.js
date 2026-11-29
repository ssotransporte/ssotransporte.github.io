import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, get, push, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, signInWithEmailAndPassword, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, signOut, updatePassword } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { initializeAppCheck, ReCaptchaV3Provider } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app-check.js";
import { firebaseConfig, RECAPTCHA_SITE_KEY } from './firebase-config.js';

const app = initializeApp(firebaseConfig);
try {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = true; 
    initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(RECAPTCHA_SITE_KEY),
        isTokenAutoRefreshEnabled: true
    });
} catch (e) { console.error("App Check:", e); }

const db = getDatabase(app);
const auth = getAuth(app);

let currentUser = null;
let currentVehicleId = 'all';
let vehicles = [];
const records = { abastecimentos: [], checklists: [], percursos: [], servicos: [] };

// Elementos da UI
const loginScreen = document.getElementById('login-screen');
const appScreen = document.getElementById('app-screen');
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');

// ============ AUTENTICAÇÃO ============
onAuthStateChanged(auth, (user) => {
    if (user) {
        currentUser = user;
        loginScreen.classList.add('hidden');
        appScreen.classList.remove('hidden');
        document.getElementById('config-user-info').innerHTML = `<strong>${user.displayName || 'Usuário'}</strong><p>${user.email}</p>`;
        iniciarApp();
    } else {
        loginScreen.classList.remove('hidden');
        appScreen.classList.add('hidden');
    }
});

loginForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const pass = document.getElementById('login-password').value;
    const btn = document.getElementById('login-btn');
    btn.textContent = 'Entrando...'; btn.disabled = true; loginError.classList.add('hidden');

    signInWithEmailAndPassword(auth, email, pass)
        .catch(() => {
            loginError.textContent = 'E-mail ou senha incorretos.';
            loginError.classList.remove('hidden');
        })
        .finally(() => { btn.textContent = 'Entrar'; btn.disabled = false; });
});

document.getElementById('google-login-btn')?.addEventListener('click', () => {
    signInWithPopup(auth, new GoogleAuthProvider()).catch(() => {
        loginError.textContent = 'Erro ao logar com Google.';
        loginError.classList.remove('hidden');
    });
});

document.getElementById('logout-btn')?.addEventListener('click', () => signOut(auth));
document.getElementById('config-logout')?.addEventListener('click', () => signOut(auth));

// ============ INICIAR APP ============
function iniciarApp() {
    setupNavegacao();
    setupActionSheet();
    setupAddModal();
    setupConfiguracoes();
    
    onValue(ref(db, '.info/connected'), (snap) => {
        const el = document.getElementById('connection-status');
        if (el) {
            el.textContent = snap.val() ? 'Online' : 'Offline';
            el.className = 'status-badge ' + (snap.val() ? 'online' : 'offline');
        }
    });

    carregarVeiculos();
    carregarRegistros();
}

// ============ FUNÇÃO AUXILIAR: Encontrar coluna na planilha ============
function findColIndex(headers, possibilities) {
    if (!headers) return -1;
    const norm = headers.map(h => String(h).toLowerCase().trim());
    for (let p of possibilities) {
        let idx = norm.findIndex(h => h === p);
        if (idx !== -1) return idx;
    }
    for (let p of possibilities) {
        let idx = norm.findIndex(h => h.includes(p));
        if (idx !== -1) return idx;
    }
    return -1;
}

// ============ VEÍCULOS ============
function carregarVeiculos() {
    onValue(ref(db, 'fleet/veiculos'), (snap) => {
        const data = snap.val();
        if (!data) return processarVeiculos([]);

        // Se for uma PLANILHA (tem headers e rows)
        if (data.headers && data.rows) {
            const h = data.headers;
            const idxPlaca = findColIndex(h, ['placa', 'veiculo', 'identificacao']);
            const idxModelo = findColIndex(h, ['modelo', 'marca', 'veiculo']);
            const idxKm = findColIndex(h, ['km', 'odometro', 'quilometragem']);
            
            const lista = data.rows.map((row, i) => ({
                id: row[idxPlaca] || `v${i}`, // Usa a placa como ID
                placa: row[idxPlaca] || 'S/ Placa',
                modelo: row[idxModelo] || '',
                km: idxKm !== -1 ? row[idxKm] : '—'
            }));
            processarVeiculos(lista);
        } else {
            // Se for um OBJETO normal
            const lista = Object.entries(data).map(([id, v]) => ({
                id,
                placa: v.placa || v.plate || id,
                modelo: v.modelo || v.model || '',
                km: v.km || v.odometro || '—'
            }));
            processarVeiculos(lista);
        }
    });
}

function processarVeiculos(lista) {
    vehicles = lista;
    vehicles.sort((a, b) => String(a.placa).localeCompare(String(b.placa)));
    renderVehicleBar();
    renderLeituras();
}

// ============ REGISTROS ============
function carregarRegistros() {
    const mapNos = {
        abastecimentos: 'fleet/abastecimentos',
        checklists: 'fleet/checklist',
        servicos: 'fleet/servicos',
        percursos: 'fleet/percursos'
    };

    Object.entries(mapNos).forEach(([tipo, no]) => {
        onValue(ref(db, no), (snap) => {
            const data = snap.val() || {};
            records[tipo] = [];

            if (data.headers && data.rows) {
                // É PLANILHA
                const h = data.headers;
                const idxVeiculo = findColIndex(h, ['veiculo', 'placa', 'idveiculo']);
                const idxData = findColIndex(h, ['data', 'date', 'dia']);
                const idxHora = findColIndex(h, ['hora', 'time']);
                
                records[tipo] = data.rows.map((row, i) => ({
                    id: i.toString(),
                    _type: tipo,
                    vehicleId: idxVeiculo !== -1 ? String(row[idxVeiculo]) : '',
                    date: idxData !== -1 ? row[idxData] : '',
                    time: idxHora !== -1 ? row[idxHora] : '',
                    rawRow: row,
                    headers: h
                }));
            } else {
                // É OBJETO
                records[tipo] = Object.entries(data).map(([id, r]) => ({
                    id,
                    _type: tipo,
                    vehicleId: String(r.vehicleId || r.placa || r.veiculo || ''),
                    date: r.date || r.data || '',
                    time: r.time || r.hora || '',
                    rawObj: r
                }));
            }
            renderAllLists();
        });
    });
}

// ============ RENDERIZAÇÃO ============
function renderVehicleBar() {
    const bar = document.getElementById('vehicle-bar');
    if (!bar) return;
    bar.innerHTML = '';
    bar.innerHTML += `<button class="vehicle-card ${currentVehicleId === 'all' ? 'active' : ''}" onclick="selecionarVeiculo('all')">Todos</button>`;
    
    vehicles.forEach(v => {
        bar.innerHTML += `<button class="vehicle-card ${String(currentVehicleId) === String(v.placa) ? 'active' : ''}" onclick="selecionarVeiculo('${v.placa}')">
            <span class="plate">${v.placa}</span>
        </button>`;
    });
}

window.selecionarVeiculo = (id) => {
    currentVehicleId = String(id);
    renderVehicleBar();
    renderAllLists();
};

function getFilteredRecords(tipo) {
    let list = tipo ? [...records[tipo]] : Object.values(records).flat();
    if (currentVehicleId !== 'all') {
        list = list.filter(r => String(r.vehicleId) === String(currentVehicleId));
    }
    list.sort((a, b) => {
        const strA = (a.date || '') + (a.time ? 'T'+a.time : '');
        const strB = (b.date || '') + (b.time ? 'T'+b.time : '');
        return new Date(strB).getTime() - new Date(strA).getTime();
    });
    return list;
}

function renderAllLists() {
    document.getElementById('global-loading')?.classList.add('hidden');
    renderList('historico', null);
    renderList('checklist', 'checklists');
    renderList('abastecimentos', 'abastecimentos');
}

function renderList(tabId, tipo) {
    const container = document.getElementById('list-' + tabId);
    if (!container) return;
    
    const list = getFilteredRecords(tipo);
    if (!list.length) {
        container.innerHTML = '<p class="empty-msg">Nenhum registro encontrado.</p>';
        return;
    }
    container.innerHTML = list.map(r => renderRecordCard(r)).join('');
}

function renderLeituras() {
    const container = document.getElementById('list-leituras');
    if (!container) return;
    if (!vehicles.length) {
        container.innerHTML = '<p class="empty-msg">Nenhum veículo cadastrado.</p>';
        return;
    }
    container.innerHTML = vehicles.map(v => `
        <div class="list-item">
            <div class="item-header">
                <span class="item-type" style="color:var(--accent);">Veículo</span>
            </div>
            <span class="item-title">${v.placa}</span>
            <span class="item-detail">${v.modelo ? 'Modelo: ' + v.modelo : ''}</span>
            <span class="item-detail"><strong>KM:</strong> ${v.km}</span>
        </div>
    `).join('');
}

function renderRecordCard(r) {
    const labels = { abastecimentos: '⛽ Abastecimento', checklists: '✅ Checklist', percursos: '📍 Percurso', servicos: '🔧 Serviço' };
    const colors = { abastecimentos: '#f59e0b', checklists: '#22c55e', percursos: '#3b82f6', servicos: '#ef4444' };
    
    let detail1 = '', detail2 = '';

    if (r.rawRow) {
        // Pega os dados da planilha dinamicamente buscando pelas colunas
        const h = r.headers;
        if (r._type === 'percursos') {
            const o = r.rawRow[findColIndex(h, ['origem', 'origin'])];
            const d = r.rawRow[findColIndex(h, ['destino', 'destination'])];
            detail1 = `${o || '?'} → ${d || '?'}`;
        } else if (r._type === 'abastecimentos') {
            const l = r.rawRow[findColIndex(h, ['litros', 'quantidade'])];
            const v = r.rawRow[findColIndex(h, ['valor', 'total', 'custo'])];
            detail1 = `${l || '0'} L • R$ ${v || '0,00'}`;
        } else if (r._type === 'checklist') {
            const s = r.rawRow[findColIndex(h, ['status'])];
            detail1 = `Status: ${s || 'N/A'}`;
        } else if (r._type === 'servicos') {
            const d = r.rawRow[findColIndex(h, ['descricao', 'servico'])];
            const v = r.rawRow[findColIndex(h, ['valor', 'custo'])];
            detail1 = `${d || 'Serviço'} • R$ ${v || '0,00'}`;
        }
    } else {
        // Objeto normal
        const o = r.rawObj;
        if (r._type === 'percursos') detail1 = `${o.origem || '?'} → ${o.destino || '?'}`;
        else if (r._type === 'abastecimentos') detail1 = `${o.litros || 0} L • R$ ${o.valor || '0,00'}`;
        else if (r._type === 'checklists') detail1 = `Status: ${o.status || 'N/A'}`;
        else if (r._type === 'servicos') detail1 = `${o.descricao || 'Serviço'} • R$ ${o.valor || '0,00'}`;
    }

    const dateStr = r.date ? (r.date + (r.time ? ' às ' + r.time : '')) : '—';

    return `
        <div class="list-item">
            <div class="item-header">
                <span class="item-type" style="color:${colors[r._type]};">${labels[r._type]}</span>
                <span class="item-date">${dateStr}</span>
            </div>
            <span class="item-title">${r.vehicleId}</span>
            <span class="item-detail">${detail1}</span>
        </div>
    `;
}

// ============ NAVEGAÇÃO E CONFIGURAÇÕES ============
function setupNavegacao() {
    document.querySelectorAll('.nav-item[data-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.dataset.tab;
            document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
            document.getElementById('tab-' + tab)?.classList.add('active');
        });
    });
}

function setupActionSheet() {
    const fab = document.getElementById('fab-historico');
    const sheet = document.getElementById('action-sheet');
    fab.addEventListener('click', () => sheet.classList.remove('hidden'));
    sheet.querySelector('.action-sheet-overlay').addEventListener('click', () => sheet.classList.add('hidden'));
    document.getElementById('action-cancel').addEventListener('click', () => sheet.classList.add('hidden'));
    sheet.querySelectorAll('.action-item').forEach(item => {
        item.addEventListener('click', () => {
            sheet.classList.add('hidden');
            abrirFormulario(item.dataset.action);
        });
    });
}

let currentActionType = '';
function abrirFormulario(action) {
    if (currentVehicleId === 'all') return alert('Selecione um veículo primeiro!');
    currentActionType = action;
    const modal = document.getElementById('add-modal');
    const fields = document.getElementById('add-form-fields');
    document.getElementById('add-modal-title').textContent = { percurso: 'Novo Percurso', abastecimento: 'Novo Abastecimento', checklist: 'Novo Checklist', servico: 'Novo Serviço' }[action];
    
    let html = '';
    if (action === 'percurso') html = `<div class="form-group"><label>Origem</label><input type="text" id="f-origem" class="form-control" required></div><div class="form-group"><label>Destino</label><input type="text" id="f-destino" class="form-control" required></div><div class="form-group"><label>KM</label><input type="number" id="f-km" class="form-control"></div>`;
    else if (action === 'abastecimento') html = `<div class="form-group"><label>Litros</label><input type="number" id="f-litros" class="form-control" required></div><div class="form-group"><label>Valor (R$)</label><input type="number" id="f-valor" class="form-control" required></div>`;
    else if (action === 'servico') html = `<div class="form-group"><label>Descrição</label><input type="text" id="f-desc" class="form-control" required></div><div class="form-group"><label>Valor (R$)</label><input type="number" id="f-valor" class="form-control"></div>`;
    else if (action === 'checklist') html = `<div class="form-group"><label>Status</label><select id="f-status" class="form-control"><option value="Aprovado">Aprovado</option><option value="Com Pendências">Com Pendências</option></select></div>`;
    
    fields.innerHTML = html;
    modal.classList.remove('hidden');
}

function setupAddModal() {
    const modal = document.getElementById('add-modal');
    const close = () => modal.classList.add('hidden');
    document.getElementById('add-modal-close').addEventListener('click', close);
    document.getElementById('add-modal-cancel').addEventListener('click', close);

    document.getElementById('add-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const btn = document.getElementById('add-submit-btn');
        btn.textContent = 'Salvando...'; btn.disabled = true;

        const date = new Date().toISOString().split('T')[0];
        const time = new Date().toTimeString().split(' ')[0].substring(0, 5);
        
        let payload = { veiculo: currentVehicleId, data: date, hora: time };
        let targetNode = '';

        if (currentActionType === 'percurso') {
            targetNode = 'fleet/percursos';
            payload.origem = document.getElementById('f-origem').value;
            payload.destino = document.getElementById('f-destino').value;
            payload.km = document.getElementById('f-km').value;
        } else if (currentActionType === 'abastecimento') {
            targetNode = 'fleet/abastecimentos';
            payload.litros = document.getElementById('f-litros').value;
            payload.valor = document.getElementById('f-valor').value;
        } else if (currentActionType === 'servico') {
            targetNode = 'fleet/servicos';
            payload.descricao = document.getElementById('f-desc').value;
            payload.valor = document.getElementById('f-valor').value;
        } else if (currentActionType === 'checklist') {
            targetNode = 'fleet/checklist';
            payload.status = document.getElementById('f-status').value;
        }

        push(ref(db, targetNode), payload).then(() => {
            close();
            document.getElementById('add-form').reset();
            alert('Salvo com sucesso!');
        }).catch(err => alert('Erro: ' + err.message))
          .finally(() => { btn.textContent = 'Salvar'; btn.disabled = false; });
    });
}

function setupConfiguracoes() {
    const btn = document.getElementById('btn-change-password');
    const msg = document.getElementById('password-msg');
    const input = document.getElementById('new-password');
    btn?.addEventListener('click', () => {
        if (input.value.length < 6) return msg.textContent = 'Mínimo 6 caracteres.';
        btn.textContent = 'Atualizando...'; btn.disabled = true;
        updatePassword(currentUser, input.value)
            .then(() => { msg.textContent = 'Senha atualizada!'; msg.style.color = '#22c55e'; input.value = ''; })
            .catch(err => { msg.textContent = 'Erro: ' + err.message; msg.style.color = '#ef4444'; })
            .finally(() => { btn.textContent = 'Atualizar Senha'; btn.disabled = false; });
    });
}
