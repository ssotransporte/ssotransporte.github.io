import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, get, push, onValue, update } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, signInWithEmailAndPassword, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, signOut, updatePassword } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { initializeAppCheck, ReCaptchaV3Provider } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app-check.js";
import { firebaseConfig, RECAPTCHA_SITE_KEY } from './firebase-config.js';

const app = initializeApp(firebaseConfig);
try {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = true; 
    initializeAppCheck(app, { provider: new ReCaptchaV3Provider(RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: true });
} catch (e) { console.error(e); }

const db = getDatabase(app);
const auth = getAuth(app);

let currentUser = null;
let currentVehicleId = 'all';
let vehicles = [];
let records = { abastecimentos: [], checklists: [], percursos: [], servicos: [] };

const mapNos = {
    abastecimentos: 'fleet/abastecimentos',
    checklists: 'fleet/checklist',
    servicos: 'fleet/servicos',
    percursos: 'fleet/percursos'
};

// ============ AUTENTICAÇÃO ============
onAuthStateChanged(auth, (user) => {
    if (user) {
        currentUser = user;
        document.getElementById('login-screen').classList.add('hidden');
        document.getElementById('app-screen').classList.remove('hidden');
        document.getElementById('config-user-info').innerHTML = `<strong>${user.displayName || 'Usuário'}</strong><br><span style="color:#64748b">${user.email}</span>`;
        iniciarApp();
    } else {
        document.getElementById('login-screen').classList.remove('hidden');
        document.getElementById('app-screen').classList.add('hidden');
    }
});

document.getElementById('login-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const pass = document.getElementById('login-password').value;
    const btn = document.getElementById('login-btn');
    btn.textContent = 'Entrando...'; btn.disabled = true;
    document.getElementById('login-error').classList.add('hidden');

    signInWithEmailAndPassword(auth, email, pass)
        .catch(() => {
            document.getElementById('login-error').textContent = 'E-mail ou senha incorretos.';
            document.getElementById('login-error').classList.remove('hidden');
        })
        .finally(() => { btn.textContent = 'Entrar'; btn.disabled = false; });
});

document.getElementById('google-login-btn')?.addEventListener('click', () => signInWithPopup(auth, new GoogleAuthProvider()).catch(() => alert('Erro no Google Login')));
document.getElementById('logout-btn')?.addEventListener('click', () => signOut(auth));
document.getElementById('config-logout')?.addEventListener('click', () => signOut(auth));

// ============ INICIAR APP ============
function iniciarApp() {
    setupNavegacao();
    setupActionSheet();
    setupModal();
    setupConfiguracoes();
    carregarVeiculos();
    carregarRegistros();
}

// ============ AUXILIAR: Achar Coluna ============
function getColIndex(headers, keys) {
    if (!headers) return -1;
    const h = headers.map(x => String(x).toLowerCase().trim());
    for (let k of keys) { let i = h.findIndex(x => x === k); if (i !== -1) return i; }
    for (let k of keys) { let i = h.findIndex(x => x.includes(k)); if (i !== -1) return i; }
    return -1;
}

// ============ VEÍCULOS ============
function carregarVeiculos() {
    onValue(ref(db, 'fleet/veiculos'), (snap) => {
        const data = snap.val();
        if (!data) return;

        if (data.headers && data.rows) {
            const h = data.headers;
            const iPlaca = getColIndex(h, ['placa']);
            const iModelo = getColIndex(h, ['modelo', 'apelido', 'marca', 'veiculo']);
            
            vehicles = data.rows.map((row, i) => {
                // Se achar a placa, usa ela. Se não, usa o modelo.
                const placa = iPlaca !== -1 ? row[iPlaca] : `ID-${i}`;
                const modelo = iModelo !== -1 ? row[iModelo] : 'Sem nome';
                return { id: String(placa), placa: placa, nome: modelo };
            });
        } else {
            vehicles = Object.entries(data).map(([id, v]) => ({
                id: v.placa || id, placa: v.placa || id, nome: v.modelo || v.apelido || 'Sem nome'
            }));
        }
        vehicles.sort((a, b) => a.nome.localeCompare(b.nome));
        renderVehicleBar();
    });
}

function renderVehicleBar() {
    const bar = document.getElementById('vehicle-bar');
    bar.innerHTML = `<button class="vehicle-card ${currentVehicleId === 'all' ? 'active' : ''}" onclick="window.selectVehicle('all')">
        <span class="v-name">Todos</span><span class="v-plate">Frota</span>
    </button>`;
    
    vehicles.forEach(v => {
        bar.innerHTML += `<button class="vehicle-card ${currentVehicleId === v.id ? 'active' : ''}" onclick="window.selectVehicle('${v.id}')">
            <span class="v-name">${v.nome}</span><span class="v-plate">${v.placa}</span>
        </button>`;
    });
}

window.selectVehicle = (id) => {
    currentVehicleId = id;
    renderVehicleBar();
    renderAllLists();
};

// ============ REGISTROS ============
function carregarRegistros() {
    Object.entries(mapNos).forEach(([tipo, node]) => {
        onValue(ref(db, node), (snap) => {
            const data = snap.val();
            records[tipo] = [];
            
            if (data && data.headers && data.rows) {
                const h = data.headers;
                const iVeiculo = getColIndex(h, ['veiculo', 'placa', 'id']);
                const iData = getColIndex(h, ['data', 'date', 'dia']);
                const iHora = getColIndex(h, ['hora', 'time']);
                
                records[tipo] = data.rows.map((row, index) => ({
                    _id: index, // Posição na array
                    _type: tipo,
                    vehicleId: iVeiculo !== -1 ? String(row[iVeiculo]) : '',
                    date: iData !== -1 ? row[iData] : '',
                    time: iHora !== -1 ? row[iHora] : '',
                    rowData: row,
                    headers: h
                }));
            }
            renderAllLists();
        });
    });
}

// ============ RENDERIZAÇÃO DAS LISTAS ============
function renderAllLists() {
    document.getElementById('global-loading').classList.add('hidden');
    renderList('historico', null);
    renderList('checklist', 'checklists');
    renderList('abastecimentos', 'abastecimentos');
}

function renderList(containerId, tipoFiltro) {
    const container = document.getElementById('list-' + containerId);
    if (!container) return;

    let list = tipoFiltro ? [...records[tipoFiltro]] : Object.values(records).flat();
    
    // Filtro do Veículo
    if (currentVehicleId !== 'all') {
        const vAtual = vehicles.find(v => v.id === currentVehicleId);
        list = list.filter(r => r.vehicleId === currentVehicleId || (vAtual && r.vehicleId === vAtual.placa));
    }
    
    // Ordenação (Data decrescente)
    list.sort((a, b) => {
        const dA = new Date(a.date + 'T' + (a.time || '00:00')).getTime() || 0;
        const dB = new Date(b.date + 'T' + (b.time || '00:00')).getTime() || 0;
        return dB - dA;
    });

    if (list.length === 0) {
        container.innerHTML = '<p class="empty-msg">Nenhum registro encontrado.</p>';
        return;
    }

    const labels = { abastecimentos: '⛽ Abastecimento', checklists: '✅ Checklist', percursos: '📍 Percurso', servicos: '🔧 Serviço' };
    const colors = { abastecimentos: '#f59e0b', checklists: '#22c55e', percursos: '#3b82f6', servicos: '#ef4444' };

    container.innerHTML = list.map(r => {
        const v = vehicles.find(x => x.id === r.vehicleId || x.placa === r.vehicleId);
        const vName = v ? v.nome : r.vehicleId;
        
        // Resumo Rápido baseado no tipo
        let resumo = '';
        if (r._type === 'percursos') {
            const o = r.rowData[getColIndex(r.headers, ['origem'])] || '?';
            const d = r.rowData[getColIndex(r.headers, ['destino'])] || '?';
            resumo = `${o} → ${d}`;
        } else if (r._type === 'abastecimentos') {
            const l = r.rowData[getColIndex(r.headers, ['litros'])] || '0';
            const val = r.rowData[getColIndex(r.headers, ['valor'])] || '0';
            resumo = `${l} Litros • R$ ${val}`;
        } else if (r._type === 'checklists') {
            resumo = `Status: ${r.rowData[getColIndex(r.headers, ['status'])] || 'OK'}`;
        } else {
            resumo = r.rowData[getColIndex(r.headers, ['descricao', 'servico'])] || 'Visualizar';
        }

        const dataFormatada = r.date ? (r.date + (r.time ? ' às ' + r.time : '')) : 'Sem data';

        return `
            <div class="list-item" onclick="window.abrirDetalhes('${r._type}', ${r._id})">
                <div class="item-header">
                    <span class="item-type" style="color:${colors[r._type]}">${labels[r._type]}</span>
                    <span class="item-date">${dataFormatada}</span>
                </div>
                <span class="item-title">${vName}</span>
                <span class="item-detail">${resumo}</span>
            </div>
        `;
    }).join('');
}

// ============ MODAL DE ADICIONAR / EDITAR ============
let currentAction = '';
let editingIndex = -1;

function setupActionSheet() {
    const sheet = document.getElementById('action-sheet');
    document.getElementById('fab-add').onclick = () => {
        if (currentVehicleId === 'all') return alert('Por favor, selecione um veículo específico na barra superior para adicionar um registro.');
        sheet.classList.remove('hidden');
    };
    sheet.querySelector('.action-sheet-overlay').onclick = () => sheet.classList.add('hidden');
    document.getElementById('action-cancel').onclick = () => sheet.classList.add('hidden');

    document.querySelectorAll('.action-item').forEach(btn => {
        btn.onclick = () => {
            sheet.classList.add('hidden');
            abrirFormularioAdd(btn.dataset.action);
        };
    });
}

function setupModal() {
    const modal = document.getElementById('dynamic-modal');
    document.getElementById('modal-close').onclick = () => modal.classList.add('hidden');
    document.getElementById('modal-cancel').onclick = () => modal.classList.add('hidden');
    
    document.getElementById('dynamic-form').onsubmit = (e) => {
        e.preventDefault();
        salvarFormulario();
    };
}

// FORMULÁRIO DE ADIÇÃO
function abrirFormularioAdd(action) {
    currentAction = action;
    editingIndex = -1;
    
    document.getElementById('modal-title').textContent = `Adicionar ${action.charAt(0).toUpperCase() + action.slice(1)}`;
    const fields = document.getElementById('modal-fields');
    fields.innerHTML = '';

    const defaults = {
        percursos: ['Data', 'Veículo', 'Origem', 'Destino', 'KM'],
        abastecimentos: ['Data', 'Veículo', 'Litros', 'Valor'],
        servicos: ['Data', 'Veículo', 'Descrição', 'Valor'],
        checklist: ['Data', 'Veículo', 'Status', 'Observação']
    };
    
    const headers = defaults[action === 'abastecimento' ? 'abastecimentos' : action === 'servico' ? 'servicos' : action === 'checklist' ? 'checklist' : 'percursos'];
    
    fields.innerHTML = headers.map(h => `
        <div class="form-group">
            <label>${h}</label>
            <input type="text" class="form-control dynamic-input" data-label="${h}" value="${h === 'Veículo' ? currentVehicleId : ''}" ${h==='Data' ? `value="${new Date().toISOString().split('T')[0]}"` : ''} required>
        </div>
    `).join('');
    
    document.getElementById('dynamic-modal').classList.remove('hidden');
}

// FORMULÁRIO DE EDIÇÃO
window.abrirDetalhes = (tipo, index) => {
    currentAction = tipo;
    editingIndex = index;
    
    const record = records[tipo].find(r => r._id === index);
    if (!record) return;

    document.getElementById('modal-title').textContent = `Editar Registro`;
    const fields = document.getElementById('modal-fields');
    fields.innerHTML = '';

    fields.innerHTML = record.headers.map((h, i) => {
        const val = record.rowData[i] !== undefined ? record.rowData[i] : '';
        return `
            <div class="form-group">
                <label>${h}</label>
                <input type="text" class="form-control dynamic-input" data-index="${i}" value="${val}" required>
            </div>
        `;
    }).join('');
    
    document.getElementById('dynamic-modal').classList.remove('hidden');
};

// SALVAR (Add ou Edit)
function salvarFormulario() {
    const btn = document.getElementById('modal-save-btn');
    btn.textContent = 'Salvando...'; btn.disabled = true;

    const node = mapNos[currentAction];
    const inputs = document.querySelectorAll('.dynamic-input');

    if (editingIndex === -1) {
        // ADICIONAR NOVO
        const record = records[currentAction][0] || { headers: [], rowData: [] }; // Pega um modelo
        let headersOriginais = record.headers;
        let novaLinha = [];

        if (headersOriginais.length > 0) {
            // Se já existem headers no banco, usamos a ordem deles
            novaLinha = headersOriginais.map(h => {
                const inputMatch = Array.from(inputs).find(inp => inp.dataset.label.toLowerCase().includes(h.toLowerCase()) || h.toLowerCase().includes(inp.dataset.label.toLowerCase()));
                return inputMatch ? inputMatch.value : '';
            });
            // Adiciona na array de rows
            const rowsAtuais = records[currentAction].map(r => r.rowData);
            rowsAtuais.push(novaLinha);
            update(ref(db, node), { rows: rowsAtuais });
        } else {
            // Se não existe, cria pela primeira vez
            const headersNovos = Array.from(inputs).map(inp => inp.dataset.label);
            novaLinha = Array.from(inputs).map(inp => inp.value);
            update(ref(db, node), { headers: headersNovos, rows: [novaLinha] });
        }

    } else {
        // EDITAR EXISTENTE
        const record = records[currentAction].find(r => r._id === editingIndex);
        const rowAtualizada = [...record.rowData];
        
        inputs.forEach(inp => {
            const colIndex = parseInt(inp.dataset.index);
            if (!isNaN(colIndex)) rowAtualizada[colIndex] = inp.value;
        });

        const todasAsRows = records[currentAction].map(r => r.rowData);
        todasAsRows[editingIndex] = rowAtualizada;
        
        update(ref(db, node), { rows: todasAsRows });
    }

    setTimeout(() => {
        document.getElementById('dynamic-modal').classList.add('hidden');
        btn.textContent = 'Salvar'; btn.disabled = false;
        alert('Salvo com sucesso!');
    }, 500);
}

// ============ NAVEGAÇÃO E CONFIG ============
function setupNavegacao() {
    document.querySelectorAll('.nav-item[data-tab]').forEach(btn => {
        btn.onclick = () => {
            document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
            document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
        };
    });
}

function setupConfiguracoes() {
    const btn = document.getElementById('btn-change-password');
    const msg = document.getElementById('password-msg');
    btn?.addEventListener('click', () => {
        const pass = document.getElementById('new-password').value;
        if (pass.length < 6) return msg.textContent = 'Mínimo 6 caracteres.';
        btn.textContent = 'Atualizando...'; btn.disabled = true;
        updatePassword(currentUser, pass)
            .then(() => { msg.textContent = 'Senha atualizada!'; msg.style.color = '#22c55e'; document.getElementById('new-password').value=''; })
            .catch(err => { msg.textContent = 'Erro: ' + err.message; msg.style.color = '#ef4444'; })
            .finally(() => { btn.textContent = 'Atualizar Senha'; btn.disabled = false; });
    });
}
