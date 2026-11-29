// ============================================================
// SSOT App — Operações (webapp mobile)
// app.js — navegação, veículos, listas e ação do botão Histórico
// ============================================================
'use strict';

// ============ CONFIGURAÇÃO DE NÓS ============
// Se seus nós no Firebase tiverem outros nomes, mude aqui.
// Ex.: se o histórico de viagens já estiver em "fleetTrips",
//      troque percursos: 'fleetTrips'.
const NODES = {
  vehicles:       'vehicles',
  abastecimentos: 'abastecimentos',
  checklists:     'checklists',
  percursos:      'percursos',
  servicos:       'servicos'
};

// ============ ESTADO GLOBAL ============
let currentUser = null;
let currentVehicleId = 'all';        // 'all' ou o id do veículo
let vehicles = [];                    // [{ id, placa, modelo, capacidade }]
const records = {                     // listas em memória por tipo
  abastecimentos: [],
  checklists:     [],
  percursos:      [],
  servicos:       []
};
const listeners = [];                 // { ref, cb } p/ cleanup no unload
const STORAGE_KEY = 'ssot_webapp_active_vehicle';

// ============ ENTRY POINT (chamado por auth.js) ============
window.initApp = function (user) {
  currentUser = user;

  // Restaura veículo selecionado da sessão
  const saved = sessionStorage.getItem(STORAGE_KEY);
  if (saved) currentVehicleId = saved;

  if (typeof db === 'undefined' || !db) {
    console.error('[SSOT] Firebase não inicializado. Verifique js/firebase-config.js');
    return;
  }

  setupNavegacao();
  setupActionSheet();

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
      placa:      v.placa || v.plate || v.Placa || id,
      modelo:     v.modelo || v.model || v.Modelo || '',
      capacidade: v.capacidade || v.capacity || ''
    }));
    vehicles.sort((a, b) =>
      String(a.placa).localeCompare(String(b.placa), 'pt-BR')
    );
    renderVehicleBar();
  }, err => {
    console.error('[SSOT] Erro ao carregar veículos:', err.message || err);
    vehicles = [];
    renderVehicleBar();
  });
  listeners.push({ ref, cb });
}

function renderVehicleBar() {
  const bar = document.getElementById('vehicle-bar');
  if (!bar) return;
  bar.innerHTML = '';

  // Card "Todos"
  const allCard = document.createElement('button');
  allCard.type = 'button';
  allCard.className = 'vehicle-card' + (currentVehicleId === 'all' ? ' active' : '');
  allCard.textContent = 'Todos';
  allCard.addEventListener('click', () => selecionarVeiculo('all'));
  bar.appendChild(allCard);

  // Nenhum veículo cadastrado
  if (!vehicles.length) {
    const empty = document.createElement('span');
    empty.style.cssText = 'padding:8px 12px;color:#94a3b8;font-size:.8rem;';
    empty.textContent = 'Nenhum veículo';
    bar.appendChild(empty);
    return;
  }

  // Um card por veículo
  vehicles.forEach(v => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'vehicle-card' +
      (String(currentVehicleId) === String(v.id) ? ' active' : '');
    card.innerHTML =
      '<span class="plate">' + escapeHtml(v.placa) + '</span>' +
      (v.modelo ? '<span class="model">' + escapeHtml(v.modelo) + '</span>' : '');
    card.addEventListener('click', () => selecionarVeiculo(v.id));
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
    const ref = db.ref(NODES[tipo]);
    const cb = ref.on('value', snap => {
      const data = snap.val() || {};
      records[tipo] = Object.entries(data).map(([id, r]) => ({
        id,
        _type:     tipo,
        vehicleId: r.vehicleId || r.veiculoId || r.veiculo || r.vehicle_id || '',
        date:      r.date || r.data || r.timestamp || r.createdAt || null,
        raw:       r
      }));
      renderAllLists();
    }, err => {
      console.warn(`[SSOT] Erro ao carregar "${NODES[tipo]}":`, err.message || err);
      records[tipo] = [];
      renderAllLists();
    });
    listeners.push({ ref, cb });
  });
}

function getFilteredRecords(tipo) {
  let list;
  if (tipo) {
    list = [...records[tipo]];
  } else {
    // Histórico: une todos os tipos
    list = TIPOS.flatMap(t => records[t]);
  }

  // Filtro por veículo
  if (currentVehicleId !== 'all') {
    list = list.filter(r => String(r.vehicleId) === String(currentVehicleId));
  }

  // Ordena por data decrescente
  list.sort((a, b) => toMs(b.date) - toMs(a.date));
  return list;
}

function toMs(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  const t = new Date(v).getTime();
  return isNaN(t) ? 0 : t;
}

// ============ RENDERIZAÇÃO DAS LISTAS ============
function renderAllLists() {
  renderList('historico',       null);                 // todos os tipos
  renderList('checklist',       'checklists');
  renderList('abastecimentos',  'abastecimentos');
}

function renderList(tabId, tipo) {
  const container = document.getElementById('list-' + tabId);
  if (!container) return;

  const list = getFilteredRecords(tipo);

  if (!list.length) {
    container.innerHTML =
      '<p class="empty-msg">' +
      (currentVehicleId === 'all'
        ? 'Nenhum registro encontrado.'
        : 'Nenhum registro para este veículo.') +
      '</p>';
    return;
  }

  container.innerHTML = list.map(renderRecordCard).join('');
}

function renderRecordCard(r) {
  const tipo = r._type;
  const label = {
    abastecimentos: '⛽ Abastecimento',
    checklists:     '✅ Checklist',
    percursos:      '📍 Percurso',
    servicos:       '🔧 Serviço'
  }[tipo] || tipo;

  const colorMap = {
    abastecimentos: '#f59e0b',
    checklists:     '#22c55e',
    percursos:      '#3b82f6',
    servicos:       '#ef4444'
  };
  const color = colorMap[tipo] || '#64748b';

  const dateStr    = r.date ? formatDateTime(r.date) : '—';
  const vehicleTxt = getVehicleLabel(r.vehicleId);
  const detail     = buildDetail(r, tipo);

  return (
    '<div class="list-item">' +
      '<div class="item-header">' +
        '<span class="item-type" style="color:' + color + ';">' + label + '</span>' +
        '<span class="item-date">' + escapeHtml(dateStr) + '</span>' +
      '</div>' +
      '<span class="item-title">' + escapeHtml(vehicleTxt) + '</span>' +
      (detail ? '<span class="item-detail">' + detail + '</span>' : '') +
    '</div>'
  );
}

function buildDetail(r, tipo) {
  const d = r.raw || {};
  const parts = [];

  if (tipo === 'abastecimentos') {
    const litros = d.litros ?? d.liters;
    const valor  = d.valor  ?? d.value;
    const km     = d.km     ?? d.odometro ?? d.odometer;
    const posto  = d.posto  ?? d.station;
    if (litros != null) parts.push(litros + ' L');
    if (valor  != null) parts.push('R$ ' + Number(valor).toFixed(2));
    if (km     != null) parts.push(km + ' km');
    if (posto)          parts.push(posto);
  }

  else if (tipo === 'percursos') {
    const origem  = d.origem  ?? d.origin;
    const destino = d.destino ?? d.destination;
    const km      = d.km      ?? d.distancia ?? d.distance;
    if (origem)  parts.push(origem);
    if (destino) parts.push(destino);
    if (km != null) parts.push(km + ' km');
    return escapeHtml(parts.join(' → '));
  }

  else if (tipo === 'checklists') {
    const status = d.status;
    const obs    = d.observacao ?? d.obs ?? d.observations;
    if (status) parts.push(status);
    if (obs)    parts.push(obs);
  }

  else if (tipo === 'servicos') {
    const desc  = d.descricao ?? d.description ?? d.tipo;
    const valor = d.valor     ?? d.value;
    if (desc)  parts.push(desc);
    if (valor != null) parts.push('R$ ' + Number(valor).toFixed(2));
  }

  return escapeHtml(parts.join(' • '));
}

function getVehicleLabel(id) {
  if (!id) return 'Veículo não informado';
  const v = vehicles.find(x => String(x.id) === String(id));
  if (v) return v.modelo ? v.placa + ' — ' + v.modelo : v.placa;
  return 'Veículo ' + id;
}

function formatDateTime(v) {
  const t = toMs(v);
  if (!t) return '—';
  const d = new Date(t);
  const pad = n => String(n).padStart(2, '0');
  return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear() +
         ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

// ============ NAVEGAÇÃO ENTRE GUIAS ============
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

// ============ BOTTOM SHEET (FAB HISTÓRICO) ============
function setupActionSheet() {
  const fab   = document.getElementById('fab-historico');
  const sheet = document.getElementById('action-sheet');
  if (!fab || !sheet) return;

  const overlay = sheet.querySelector('.action-sheet-overlay');
  const cancel  = document.getElementById('action-cancel');

  const open  = () => sheet.classList.remove('hidden');
  const close = () => sheet.classList.add('hidden');

  fab.addEventListener('click', open);
  if (overlay) overlay.addEventListener('click', close);
  if (cancel)  cancel.addEventListener('click', close);

  sheet.querySelectorAll('.action-item').forEach(item => {
    item.addEventListener('click', () => {
      const action = item.dataset.action;
      close();
      handleAddAction(action);
    });
  });
}

function handleAddAction(action) {
  // Ponto de extensão — aqui entram os formulários na próxima etapa.
  const nomes = {
    percurso:      'Percurso',
    abastecimento: 'Abastecimento',
    checklist:     'Checklist',
    servico:       'Serviço'
  };
  // Por enquanto, feedback simples. Troque por abrir um modal/form.
  alert('Em breve: formulário de ' + (nomes[action] || action));
}

// ============ CLEANUP ============
window.addEventListener('beforeunload', () => {
  listeners.forEach(l => {
    try { l.ref.off('value', l.cb); } catch (e) {}
  });
});
