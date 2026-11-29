'use strict';

// ============ NOSSOS "CHUTES" DE NOMES ============
// Se os dados não aparecerem, o console vai nos dizer o nome correto.
const NODES = {
  vehicles: 'vehicles',
  trips: 'fleetTrips',
  abastecimentos: 'abastecimentos',
  checklists: 'checklists',
  servicos: 'servicos'
};

let currentUser = null;
let currentVehicleId = 'all';
let vehicles = [];
const records = { abastecimentos: [], checklists: [], percursos: [], servicos: [] };
const STORAGE_KEY = 'ssot_webapp_active_vehicle';
const listeners = [];

window.initApp = function (user) {
  currentUser = user;
  console.log("👤 [LOGIN] Usuário logado:", user.email);

  const userInfo = document.getElementById('config-user-info');
  if (userInfo) {
    userInfo.innerHTML = `<strong>${user.displayName || 'Usuário'}</strong><p>${user.email}</p>`;
  }

  const saved = sessionStorage.getItem(STORAGE_KEY);
  if (saved) currentVehicleId = saved;

  setupNavegacao();
  setupActionSheet();
  setupAddModal();

  // ---- DIAGNÓSTICO INICIAL ----
  console.log("🔍 [DIAGNÓSTICO] Buscando dados no Firebase...");
  
  db.ref('.info/connected').on('value', (snap) => {
    console.log("🌐 [DIAGNÓSTICO] Conexão com Firebase:", snap.val() ? "ONLINE" : "OFFLINE");
  });

  // Vamos testar a leitura da raiz para ver os nomes das tabelas
  db.ref('/').once('value').then(rootSnap => {
    console.log("📦 [DIAGNÓSTICO] Tabelas encontradas na RAIZ do banco:", Object.keys(rootSnap.val() || {}));
  }).catch(err => {
    console.error("❌ [DIAGNÓSTICO] ERRO AO LER A RAIZ (Provável problema nas Regras de Segurança):", err);
    alert("Erro de permissão no Firebase. Verifique as regras.");
  });

  carregarVeiculos();
  carregarRegistros();
};

// ============ VEÍCULOS ============
function carregarVeiculos() {
  console.log(`🔍 [DIAGNÓSTICO] Tentando ler veículos na tabela: "${NODES.vehicles}"...`);
  const ref = db.ref(NODES.vehicles);
  
  const cb = ref.on('value', snap => {
    const data = snap.val();
    console.log(`✅ [DIAGNÓSTICO] Resposta de "${NODES.vehicles}":`, data);
    
    if (!data) {
      console.warn(`⚠️ A tabela "${NODES.vehicles}" está vazia ou não existe.`);
      renderLeituras();
      return;
    }

    vehicles = Object.entries(data).map(([id, v]) => ({
      id,
      placa: v.placa || v.plate || id,
      modelo: v.modelo || v.model || '',
      marca: v.marca || '',
      ano: v.ano || '',
      km: v.km || v.odometro || v.kilometragem || '—'
    }));
    vehicles.sort((a, b) => String(a.placa).localeCompare(String(b.placa), 'pt-BR'));
    renderVehicleBar();
    renderLeituras(); 
  }, err => {
    console.error(`❌ [DIAGNÓSTICO] ERRO ao ler "${NODES.vehicles}":`, err.message);
  });
  
  listeners.push({ ref, cb });
}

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
  sessionStorage.setItem(STORAGE_KEY, currentVehicleId);
  renderVehicleBar();
  renderAllLists();
}

// ============ REGISTROS ============
const TIPOS = ['abastecimentos', 'checklists', 'percursos', 'servicos'];

function carregarRegistros() {
  TIPOS.forEach(tipo => {
    const nodeName = tipo === 'percursos' ? NODES.trips : NODES[tipo];
    console.log(`🔍 [DIAGNÓSTICO] Tentando ler "${tipo}" na tabela: "${nodeName}"...`);
    
    const ref = db.ref(nodeName);
    const cb = ref.on('value', snap => {
      const data = snap.val();
      
      if (data) {
         console.log(`✅ [DIAGNÓSTICO] Resposta de "${nodeName}":`, data);
      } else {
         console.warn(`⚠️ A tabela "${nodeName}" está vazia ou não existe.`);
      }

      records[tipo] = Object.entries(data || {}).map(([id, r]) => ({
        id,
        _type: tipo,
        vehicleId: r.vehicleId || r.veiculoId || r.veiculo || r.vehicle_id || '', // Procura em várias opções
        date: r.date || r.data || r.timestamp || r.createdAt || null,
        raw: r
      }));
      renderAllLists();
    }, err => {
      console.error(`❌ [DIAGNÓSTICO] ERRO ao ler "${nodeName}":`, err.message);
    });
  });
}

function getFilteredRecords(tipo) {
  let list = tipo ? [...records[tipo]] : TIPOS.flatMap(t => records[t]);

  if (currentVehicleId !== 'all') {
    list = list.filter(r => String(r.vehicleId) === String(currentVehicleId));
  }
  list.sort((a, b) => toMs(b.date) - toMs(a.date));
  return list;
}

// ============ RENDERIZAÇÃO ============
function renderAllLists() {
  document.getElementById('global-loading').classList.add('hidden');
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
  const label = { abastecimentos: '⛽ Abastecimento', checklists: '✅ Checklist', percursos: '📍 Percurso', servicos: '🔧 Serviço' }[r._type];
  const color = { abastecimentos: '#f59e0b', checklists: '#22c55e', percursos: '#3b82f6', servicos: '#ef4444' }[r._type];
  
  const dateStr = r.date ? formatDateTime(r.date) : '—';
  const vehicleTxt = getVehicleLabel(r.vehicleId);
  
  let detail = '';
  const d = r.raw;
  if (r._type === 'abastecimentos') {
    detail = `${d.litros || 0} L • R$ ${formatCurrency(d.valor)}`;
  } else if (r._type === 'percursos') {
    detail = `${d.origem || d.origin || '?'} → ${d.destino || d.destination || '?'} ${d.km ? '• '+d.km+' km' : ''}`;
  } else if (r._type === 'servicos') {
    detail = `${d.descricao || d.description || 'Serviço'} • R$ ${formatCurrency(d.valor)}`;
  } else if (r._type === 'checklists') {
    detail = `Status: ${d.status || 'N/A'}`;
  }

  // Se achar os dados mas o ID não bater, avisa no card para facilitar o debug
  if (!vehicleTxt || vehicleTxt.includes("não informado")) {
      detail += ` (ID do veículo no banco: ${r.vehicleId})`;
  }

  return `
    <div class="list-item">
      <div class="item-header">
        <span class="item-type" style="color:${color};">${label}</span>
        <span class="item-date">${dateStr}</span>
      </div>
      <span class="item-title">${vehicleTxt}</span>
      <span class="item-detail">${detail}</span>
    </div>
  `;
}

function getVehicleLabel(id) {
  if (!id) return 'Veículo não informado';
  const v = vehicles.find(x => String(x.id) === String(id));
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
      const panel = document.getElementById('tab-' + tab);
      if (panel) panel.classList.add('active');
    });
  });
}

// ============ BOTTOM SHEET E ADIÇÃO ============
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
    alert('Atenção: Selecione um veículo na barra acima antes de adicionar.');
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
      <div class="form-group"><label>Origem</label><input type="text" id="f-origem" class="form-control" placeholder="Ex: Sede" required></div>
      <div class="form-group"><label>Destino</label><input type="text" id="f-destino" class="form-control" placeholder="Ex: Filial Centro" required></div>
      <div class="form-group"><label>KM Rodados</label><input type="number" id="f-km" class="form-control" placeholder="0"></div>
    `;
  } else if (action === 'abastecimento') {
    html = `
      <div class="form-group"><label>Litros</label><input type="number" step="0.01" id="f-litros" class="form-control" placeholder="0.00" required></div>
      <div class="form-group"><label>Valor Total (R$)</label><input type="number" step="0.01" id="f-valor" class="form-control" placeholder="0.00" required></div>
      <div class="form-group"><label>KM Atual (opcional)</label><input type="number" id="f-km-veiculo" class="form-control" placeholder="0"></div>
    `;
  } else if (action === 'servico') {
    html = `
      <div class="form-group"><label>Descrição do Serviço</label><input type="text" id="f-desc" class="form-control" placeholder="Ex: Troca de óleo" required></div>
      <div class="form-group"><label>Valor (R$)</label><input type="number" step="0.01" id="f-valor" class="form-control" placeholder="0.00"></div>
    `;
  } else if (action === 'checklist') {
    html = `
      <div class="form-group"><label>Status</label>
        <select id="f-status" class="form-control">
          <option value="Aprovado">Aprovado / Tudo OK</option>
          <option value="Com Pendências">Com Pendências</option>
        </select>
      </div>
      <div class="form-group"><label>Observações</label><input type="text" id="f-obs" class="form-control" placeholder="Opcional"></div>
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

    const timestamp = Date.now();
    
    // Payload Base
    let payload = { 
      vehicleId: currentVehicleId, 
      date: timestamp, 
      createdBy: currentUser.uid,
      createdByName: currentUser.displayName || currentUser.email
    };
    let targetNode = '';

    if (currentActionType === 'percurso') {
      targetNode = NODES.trips;
      payload.origem = document.getElementById('f-origem').value;
      payload.destino = document.getElementById('f-destino').value;
      payload.km = document.getElementById('f-km').value;
      payload.status = 'concluida';
    } else if (currentActionType === 'abastecimento') {
      targetNode = NODES.abastecimentos;
      payload.litros = document.getElementById('f-litros').value;
      payload.valor = document.getElementById('f-valor').value;
      payload.km = document.getElementById('f-km-veiculo').value;
    } else if (currentActionType === 'servico') {
      targetNode = NODES.servicos;
      payload.descricao = document.getElementById('f-desc').value;
      payload.valor = document.getElementById('f-valor').value;
    } else if (currentActionType === 'checklist') {
      targetNode = NODES.checklists;
      payload.status = document.getElementById('f-status').value;
      payload.obs = document.getElementById('f-obs').value;
    }

    console.log(`📤 [DIAGNÓSTICO] Tentando salvar em "${targetNode}":`, payload);

    db.ref(targetNode).push(payload)
      .then(() => {
        close();
        form.reset();
        alert("Salvo com sucesso!");
      })
      .catch(err => {
        console.error(`❌ [DIAGNÓSTICO] ERRO ao salvar em "${targetNode}":`, err);
        alert('Erro ao salvar: ' + err.message);
      })
      .finally(() => {
        btn.textContent = 'Salvar';
        btn.disabled = false;
      });
  });
}

// Utils omitidos para focar no diagnóstico (mantenha as funções anteriores)
function toMs(v) { if (!v) return 0; if (typeof v === 'number') return v; const t = new Date(v).getTime(); return isNaN(t) ? 0 : t; }
function formatDateTime(v) { const t = toMs(v); if (!t) return '—'; const d = new Date(t); const pad = n => String(n).padStart(2, '0'); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function formatCurrency(val) { if (!val) return '0,00'; return parseFloat(val).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
