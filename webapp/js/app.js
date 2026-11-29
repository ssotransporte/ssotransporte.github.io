// ============================================================
// SSOT App — Operações (app.js)
// ============================================================
'use strict';

const NODES = {
  vehicles: 'vehicles',
  trips: 'fleetTrips',          // Percursos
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

  // Info do usuário na aba de Configurações
  const userInfo = document.getElementById('config-user-info');
  if (userInfo) {
    userInfo.innerHTML = `
      <h4>${user.displayName || 'Usuário'}</h4>
      <p>${user.email || ''}</p>
    `;
  }

  const saved = sessionStorage.getItem(STORAGE_KEY);
  if (saved) currentVehicleId = saved;

  setupNavegacao();
  setupActionSheet();
  setupAddModal();

  carregarVeiculos();
  carregarRegistros();
};

// ============ VEÍCULOS ============
function carregarVeiculos() {
  const ref = db.ref(NODES.vehicles);
  const cb = ref.on('value', snap => {
    const data = snap.val() || {};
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
    renderLeituras(); // Renderiza a guia de leituras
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
    const ref = db.ref(nodeName);
    const cb = ref.on('value', snap => {
      const data = snap.val() || {};
      records[tipo] = Object.entries(data).map(([id, r]) => ({
        id,
        _type: tipo,
        vehicleId: r.vehicleId || r.veiculoId || r.veiculo || r.vehicle_id || '',
        date: r.date || r.data || r.timestamp || r.createdAt || null,
        raw: r
      }));
      renderAllLists();
    });
    listeners.push({ ref, cb });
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

  // Exibe os veículos como cards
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
  const detail = buildDetail(r);

  return `
    <div class="list-item">
      <div class="item-header">
        <span class="item-type" style="color:${color};">${label}</span>
        <span class="item-date">${dateStr}</span>
      </div>
      <span class="item-title">${vehicleTxt}</span>
      ${detail ? `<span class="item-detail">${detail}</span>` : ''}
    </div>
  `;
}

function buildDetail(r) {
  const d = r.raw;
  const parts = [];
  if (r._type === 'abastecimentos') {
    if (d.litros) parts.push(d.litros + ' L');
    if (d.valor) parts.push('R$ ' + d.valor);
  } else if (r._type === 'percursos') {
    if (d.origem && d.destino) parts.push(`${d.origem} → ${d.destino}`);
    if (d.km) parts.push(d.km + ' km');
  } else if (r._type === 'servicos') {
    if (d.descricao) parts.push(d.descricao);
    if (d.valor) parts.push('R$ ' + d.valor);
  } else if (r._type === 'checklists') {
    if (d.status) parts.push(d.status);
    if (d.obs) parts.push(d.obs);
  }
  return parts.join(' • ');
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
    alert('Por favor, selecione um veículo na barra acima antes de adicionar um registro.');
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
      <div class="form-group"><label>KM Rodados (Opcional)</label><input type="number" id="f-km" class="form-control"></div>
    `;
  } else if (action === 'abastecimento') {
    html = `
      <div class="form-group"><label>Litros</label><input type="number" step="0.01" id="f-litros" class="form-control" required></div>
      <div class="form-group"><label>Valor (R$)</label><input type="number" step="0.01" id="f-valor" class="form-control" required></div>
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

    const timestamp = Date.now();
    let payload = { vehicleId: currentVehicleId, date: timestamp, userId: currentUser.uid };
    let targetNode = '';

    if (currentActionType === 'percurso') {
      targetNode = NODES.trips;
      payload.origem = document.getElementById('f-origem').value;
      payload.destino = document.getElementById('f-destino').value;
      payload.km = document.getElementById('f-km').value;
    } else if (currentActionType === 'abastecimento') {
      targetNode = NODES.abastecimentos;
      payload.litros = document.getElementById('f-litros').value;
      payload.valor = document.getElementById('f-valor').value;
    } else if (currentActionType === 'servico') {
      targetNode = NODES.servicos;
      payload.descricao = document.getElementById('f-desc').value;
      payload.valor = document.getElementById('f-valor').value;
    } else if (currentActionType === 'checklist') {
      targetNode = NODES.checklists;
      payload.status = document.getElementById('f-status').value;
      payload.obs = document.getElementById('f-obs').value;
    }

    db.ref(targetNode).push(payload)
      .then(() => {
        close();
        form.reset();
        // Se estiver no histórico, atualiza a tela automaticamente
      })
      .catch(err => {
        alert('Erro ao salvar: ' + err.message);
      })
      .finally(() => {
        btn.textContent = 'Salvar';
        btn.disabled = false;
      });
  });
}

// ============ UTILS ============
function toMs(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  const t = new Date(v).getTime();
  return isNaN(t) ? 0 : t;
}

function formatDateTime(v) {
  const t = toMs(v);
  if (!t) return '—';
  const d = new Date(t);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

window.addEventListener('beforeunload', () => {
  listeners.forEach(l => { try { l.ref.off('value', l.cb); } catch (e) {} });
});
