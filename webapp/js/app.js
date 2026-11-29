// ============================================================
// app.js (Diagnóstico e Correção Definitiva)
// ============================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, get, push, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, signInWithEmailAndPassword, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, signOut, updatePassword } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { initializeAppCheck, ReCaptchaV3Provider } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app-check.js";
import { firebaseConfig, RECAPTCHA_SITE_KEY } from './firebase-config.js';

// 1. Inicializa o App
const app = initializeApp(firebaseConfig);

// 2. Inicializa o App Check
try {
    // Se estiver rodando no computador (localhost), força o modo debug
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
        self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }
    
    initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(RECAPTCHA_SITE_KEY),
        isTokenAutoRefreshEnabled: true
    });
    console.log("✅ [APP] App Check inicializado com sucesso.");
} catch (e) {
    console.error("❌ [APP] App Check falhou:", e);
}

const db = getDatabase(app);
const auth = getAuth(app);

// ============ ESTADO GLOBAL ============
let currentUser = null;
let currentVehicleId = 'all';
let vehicles = [];
const records = { abastecimentos: [], checklists: [], percursos: [], servicos: [] };

// ============ UI / DOM ============
const loginScreen = document.getElementById('login-screen');
const appScreen = document.getElementById('app-screen');
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');

// ============ AUTENTICAÇÃO ============
onAuthStateChanged(auth, (user) => {
    if (user) {
        console.log("✅ [AUTH] Usuário logado:", user.email);
        currentUser = user;
        loginScreen.classList.add('hidden');
        appScreen.classList.remove('hidden');
        
        const userInfo = document.getElementById('config-user-info');
        if (userInfo) {
            userInfo.innerHTML = `<strong>${user.displayName || 'Usuário'}</strong><p>${user.email}</p>`;
        }

        iniciarApp();
    } else {
        console.log("⚠️ [AUTH] Usuário deslogado.");
        loginScreen.classList.remove('hidden');
        appScreen.classList.add('hidden');
    }
});

loginForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const pass = document.getElementById('login-password').value;
    const btn = document.getElementById('login-btn');
    
    btn.textContent = 'Entrando...';
    btn.disabled = true;
    loginError.classList.add('hidden');

    signInWithEmailAndPassword(auth, email, pass)
        .catch(err => {
            loginError.textContent = 'E-mail ou senha incorretos.';
            loginError.classList.remove('hidden');
        })
        .finally(() => {
            btn.textContent = 'Entrar';
            btn.disabled = false;
        });
});

document.getElementById('google-login-btn')?.addEventListener('click', () => {
    const provider = new GoogleAuthProvider();
    signInWithPopup(auth, provider).catch(err => {
        loginError.textContent = 'Erro ao logar com Google.';
        loginError.classList.remove('hidden');
    });
});

document.getElementById('logout-btn')?.addEventListener('click', () => signOut(auth));
document.getElementById('config-logout')?.addEventListener('click', () => signOut(auth));

// ============ INICIAR APP E LER DADOS ============
function iniciarApp() {
    setupNavegacao();
    setupActionSheet();
    setupAddModal();
    setupConfiguracoes();
    
    onValue(ref(db, '.info/connected'), (snap) => {
        const statusEl = document.getElementById('connection-status');
        if (statusEl) {
            statusEl.textContent = snap.val() ? 'Online' : 'Offline';
            statusEl.className = 'status-badge ' + (snap.val() ? 'online' : 'offline');
        }
    });

    carregarVeiculos();
    carregarRegistros();
}

// ============ VEÍCULOS ============
function carregarVeiculos() {
    console.log("🔍 [DB] Buscando veículos no nó: /vehicles");
    const vRef = ref(db, 'vehicles');
    
    onValue(vRef, (snap) => {
        const data = snap.val();
        console.log("📦 [DB] Resposta de /vehicles:", data);
        
        if (!data) {
            console.warn("⚠️ [DB] O nó /vehicles está vazio ou não existe no Firebase.");
            // Tenta o fallback caso o banco use português
            console.log("🔍 [DB] Tentando fallback no nó: /veiculos");
            get(ref(db, 'veiculos')).then(snap2 => {
                if (snap2.exists()) {
                    console.log("✅ [DB] Encontrado dados em /veiculos!");
                    processarVeiculos(snap2.val());
                } else {
                    console.error("❌ [DB] /veiculos também está vazio.");
                }
            });
            return;
        }
        
        processarVeiculos(data);
    }, (error) => {
        console.error("❌ [DB] ERRO DE PERMISSÃO ao ler veículos:", error);
        alert("O Firebase bloqueou a leitura dos veículos. Verifique as regras no console do Firebase.");
    });
}

function processarVeiculos(data) {
    vehicles = Object.entries(data).map(([id, v]) => ({
        id,
        placa: v.placa || v.plate || id,
        modelo: v.modelo || v.model || '',
        marca: v.marca || '',
        ano: v.ano || '',
        km: v.km || v.odometro || v.kilometragem || '—'
    }));
    
    vehicles.sort((a, b) => String(a.placa).localeCompare(String(b.placa)));
    renderVehicleBar();
    renderLeituras();
}

// ============ REGISTROS ============
function carregarRegistros() {
    // Nomes dos nós exatamente como o seu fleet.js original usa
    const mapNos = {
        abastecimentos: 'abastecimentos',
        checklists: 'checklists',
        servicos: 'servicos',
        percursos: 'fleetTrips' 
    };

    Object.entries(mapNos).forEach(([tipo, no]) => {
        console.log(`🔍 [DB] Buscando registros de ${tipo} no nó: /${no}`);
        onValue(ref(db, no), (snap) => {
            const data = snap.val();
            if (data) {
                console.log(`📦 [DB] Resposta de /${no}:`, Object.keys(data).length, "registros.");
            } else {
                console.warn(`⚠️ [DB] O nó /${no} está vazio.`);
            }

            records[tipo] = Object.entries(data || {}).map(([id, r]) => ({
                id,
                _type: tipo,
                // Tenta pegar o ID do veículo de todas as formas possíveis
                vehicleId: r.vehicleId || r.veiculoId || r.veiculo || r.vehicle_id || r.placa || r.idVeiculo || '',
                date: r.date || r.data || r.timestamp || r.createdAt || null,
                time: r.time || '',
                raw: r
            }));
            renderAllLists();
        }, (error) => {
            console.error(`❌ [DB] ERRO DE PERMISSÃO ao ler /${no}:`, error);
        });
    });
}

// ============ RENDERIZAÇÃO ============
function renderVehicleBar() {
    const bar = document.getElementById('vehicle-bar');
    if (!bar) return;
    bar.innerHTML = '';

    const allCard = document.createElement('button');
    allCard.type = 'button';
    allCard.className = 'vehicle-card' + (currentVehicleId === 'all' ? ' active' : '');
    allCard.textContent = 'Todos';
    allCard.onclick = () => selecionarVeiculo('all');
    bar.appendChild(allCard);

    vehicles.forEach(v => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'vehicle-card' + (String(currentVehicleId) === String(v.id) ? ' active' : '');
        card.innerHTML = `<span class="plate">${v.placa}</span>` + (v.modelo ? `<span class="model">${v.modelo}</span>` : '');
        card.onclick = () => selecionarVeiculo(v.id);
        bar.appendChild(card);
    });
}

function selecionarVeiculo(id) {
    currentVehicleId = String(id);
    renderVehicleBar();
    renderAllLists();
}

function getFilteredRecords(tipo) {
    let list = tipo ? [...records[tipo]] : Object.values(records).flat();

    if (currentVehicleId !== 'all') {
        const vAtual = vehicles.find(v => String(v.id) === String(currentVehicleId));
        // Verifica se o ID salvo bate com o ID do Firebase OU com a Placa
        list = list.filter(r => 
            String(r.vehicleId) === String(currentVehicleId) || 
            (vAtual && String(r.vehicleId) === String(vAtual.placa))
        );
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
    container.innerHTML = list.map(renderRecordCard).join('');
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
            <span class="item-title">${v.placa} ${v.modelo ? '- ' + v.modelo : ''}</span>
            <span class="item-detail">
                ${v.marca ? v.marca + ' ' : ''} ${v.ano ? '• Ano ' + v.ano : ''}
                <br><strong>KM/Odômetro:</strong> ${v.km}
            </span>
        </div>
    `).join('');
}

function renderRecordCard(r) {
    const labels = { abastecimentos: '⛽ Abastecimento', checklists: '✅ Checklist', percursos: '📍 Percurso', servicos: '🔧 Serviço' };
    const colors = { abastecimentos: '#f59e0b', checklists: '#22c55e', percursos: '#3b82f6', servicos: '#ef4444' };
    
    const d = r.raw;
    let detail = '';
    if (r._type === 'abastecimentos') detail = `${d.litros || 0} L • R$ ${d.valor || '0,00'}`;
    else if (r._type === 'percursos') detail = `${d.origem || d.origin || '?'} → ${d.destino || d.destination || '?'}`;
    else if (r._type === 'servicos') detail = `${d.descricao || 'Serviço'} • R$ ${d.valor || '0,00'}`;
    else if (r._type === 'checklists') detail = `Status: ${d.status || 'N/A'}`;

    const vLabel = getVehicleLabel(r.vehicleId);
    const dateStr = r.date ? (r.date + (r.time ? ' ' + r.time : '')) : '—';

    return `
        <div class="list-item">
            <div class="item-header">
                <span class="item-type" style="color:${colors[r._type] || '#333'};">${labels[r._type] || r._type}</span>
                <span class="item-date">${dateStr}</span>
            </div>
            <span class="item-title">${vLabel}</span>
            <span class="item-detail">${detail}</span>
        </div>
    `;
}

function getVehicleLabel(id) {
    if (!id) return 'Veículo não informado';
    const v = vehicles.find(x => String(x.id) === String(id) || String(x.placa) === String(id));
    return v ? (v.modelo ? v.placa + ' - ' + v.modelo : v.placa) : 'Veículo ' + id;
}

// ============ NAVEGAÇÃO ============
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

    document.getElementById('refresh-data-btn')?.addEventListener('click', (e) => {
        const btn = e.currentTarget;
        btn.classList.add('spinning');
        document.getElementById('global-loading').classList.remove('hidden');
        setTimeout(() => {
            renderAllLists();
            btn.classList.remove('spinning');
        }, 800);
    });
}

// ============ FORMULÁRIOS ============
function setupActionSheet() {
    const fab = document.getElementById('fab-historico');
    const sheet = document.getElementById('action-sheet');
    const overlay = sheet.querySelector('.action-sheet-overlay');
    const cancel = document.getElementById('action-cancel');

    const open = () => sheet.classList.remove('hidden');
    const close = () => sheet.classList.add('hidden');

    fab.addEventListener('click', open);
    overlay.addEventListener('click', close);
    cancel.addEventListener('click', close);

    sheet.querySelectorAll('.action-item').forEach(item => {
        item.addEventListener('click', () => {
            close();
            abrirFormulario(item.dataset.action);
        });
    });
}

let currentActionType = '';

function abrirFormulario(action) {
    if (currentVehicleId === 'all') {
        alert('Atenção: Selecione um veículo específico na barra acima antes de adicionar.');
        return;
    }

    currentActionType = action;
    const modal = document.getElementById('add-modal');
    const title = document.getElementById('add-modal-title');
    const fields = document.getElementById('add-form-fields');
    
    const titles = { percurso: 'Novo Percurso', abastecimento: 'Novo Abastecimento', checklist: 'Novo Checklist', servico: 'Novo Serviço' };
    title.textContent = titles[action];

    let html = '';
    if (action === 'percurso') {
        html = `
            <div class="form-group"><label>Origem</label><input type="text" id="f-origem" class="form-control" required></div>
            <div class="form-group"><label>Destino</label><input type="text" id="f-destino" class="form-control" required></div>
            <div class="form-group"><label>KM Rodados</label><input type="number" id="f-km" class="form-control"></div>
        `;
    } else if (action === 'abastecimento') {
        html = `
            <div class="form-group"><label>Litros</label><input type="number" step="0.01" id="f-litros" class="form-control" required></div>
            <div class="form-group"><label>Valor Total (R$)</label><input type="number" step="0.01" id="f-valor" class="form-control" required></div>
        `;
    } else if (action === 'servico') {
        html = `
            <div class="form-group"><label>Descrição do Serviço</label><input type="text" id="f-desc" class="form-control" required></div>
            <div class="form-group"><label>Valor (R$)</label><input type="number" step="0.01" id="f-valor" class="form-control"></div>
        `;
    } else if (action === 'checklist') {
        html = `
            <div class="form-group"><label>Status</label>
                <select id="f-status" class="form-control">
                    <option value="Aprovado">Aprovado / Tudo OK</option>
                    <option value="Com Pendências">Com Pendências</option>
                </select>
            </div>
            <div class="form-group"><label>Observações</label><input type="text" id="f-obs" class="form-control"></div>
        `;
    }

    fields.innerHTML = html;
    modal.classList.remove('hidden');
}

function setupAddModal() {
    const modal = document.getElementById('add-modal');
    const form = document.getElementById('add-form');
    const closeBtn = document.getElementById('add-modal-close');
    const cancelBtn = document.getElementById('add-modal-cancel');

    const close = () => modal.classList.add('hidden');
    closeBtn.addEventListener('click', close);
    cancelBtn.addEventListener('click', close);

    form.addEventListener('submit', (e) => {
        e.preventDefault();
        const btn = document.getElementById('add-submit-btn');
        btn.textContent = 'Salvando...';
        btn.disabled = true;

        const now = new Date();
        const timestamp = now.toISOString().split('T')[0];
        const hora = now.toTimeString().split(' ')[0].substring(0, 5);

        const vAtual = vehicles.find(v => String(v.id) === String(currentVehicleId));
        const placaAtual = vAtual ? vAtual.placa : '';

        let payload = { 
            vehicleId: currentVehicleId, 
            placa: placaAtual,
            date: timestamp,
            time: hora,
            createdBy: currentUser.uid,
            createdByName: currentUser.displayName || currentUser.email
        };
        let targetNode = '';

        if (currentActionType === 'percurso') {
            targetNode = 'fleetTrips';
            payload.origem = document.getElementById('f-origem').value;
            payload.destino = document.getElementById('f-destino').value;
            payload.km = document.getElementById('f-km').value;
        } else if (currentActionType === 'abastecimento') {
            targetNode = 'abastecimentos';
            payload.litros = document.getElementById('f-litros').value;
            payload.valor = document.getElementById('f-valor').value;
        } else if (currentActionType === 'servico') {
            targetNode = 'servicos';
            payload.descricao = document.getElementById('f-desc').value;
            payload.valor = document.getElementById('f-valor').value;
        } else if (currentActionType === 'checklist') {
            targetNode = 'checklists';
            payload.status = document.getElementById('f-status').value;
            payload.obs = document.getElementById('f-obs').value;
        }

        push(ref(db, targetNode), payload)
            .then(() => {
                close();
                form.reset();
                alert('Salvo com sucesso!');
            })
            .catch(err => alert('Erro ao salvar: ' + err.message))
            .finally(() => {
                btn.textContent = 'Salvar';
                btn.disabled = false;
            });
    });
}

// ============ CONFIGURAÇÕES ============
function setupConfiguracoes() {
    const btnPass = document.getElementById('btn-change-password');
    const msgEl = document.getElementById('password-msg');
    const inputPass = document.getElementById('new-password');

    btnPass?.addEventListener('click', () => {
        const newPass = inputPass.value;
        if (newPass.length < 6) {
            msgEl.textContent = 'A senha deve ter no mínimo 6 caracteres.';
            msgEl.style.color = '#ef4444';
            return;
        }

        btnPass.textContent = 'Atualizando...';
        btnPass.disabled = true;

        updatePassword(currentUser, newPass)
            .then(() => {
                msgEl.textContent = 'Senha atualizada com sucesso!';
                msgEl.style.color = '#22c55e';
                inputPass.value = '';
            })
            .catch((error) => {
                msgEl.textContent = 'Erro: ' + error.message;
                msgEl.style.color = '#ef4444';
            })
            .finally(() => {
                btnPass.textContent = 'Atualizar Senha';
                btnPass.disabled = false;
            });
    });

    document.getElementById('btn-debug-db')?.addEventListener('click', () => {
        get(ref(db, 'vehicles')).then(snap => {
            get(ref(db, 'fleetTrips')).then(snap2 => {
                alert("VEÍCULOS NO BANCO:\n" + JSON.stringify(snap.val(), null, 2) + "\n\nVIAGENS NO BANCO:\n" + JSON.stringify(snap2.val(), null, 2));
            });
        });
    });
}
