// app.js
let currentUser = null;
let currentVehicleId = 'all'; // 'all' ou id do veículo
let vehicles = [];
let records = []; // todos os registros carregados

const dbRef = db.ref(); // raiz do Realtime Database

window.initApp = function (user) {
  currentUser = user;
  carregarVeiculos();
  setupNavegacao();
  setupActionSheet();
};

/* ========== VEÍCULOS ========== */
function carregarVeiculos() {
  // Assumindo que os veículos estão em /veiculos
  // Adapte o caminho conforme seu banco (ex: /fleet/vehicles)
  db.ref('veiculos').on('value', snapshot => {
    const data = snapshot.val() || {};
    vehicles = Object.entries(data).map(([id, v]) => ({
      id,
      placa: v.placa || v.plate || id,
      modelo: v.modelo || v.model || ''
    }));
    renderVehicleBar();
    // Após carregar veículos, carrega registros
    carregarRegistros();
  });
}

function renderVehicleBar() {
  const bar = document.getElementById('vehicle-bar');
  bar.innerHTML = '';

  // Opção "Todos"
  const allCard = document.createElement('button');
  allCard.className = 'vehicle-card' + (currentVehicleId === 'all' ? ' active' : '');
  allCard.textContent = 'Todos';
  allCard.onclick = () => {
    currentVehicleId = 'all';
    renderVehicleBar();
    renderAllLists();
  };
  bar.appendChild(allCard);

  vehicles.forEach(v => {
    const card = document.createElement('button');
    card.className = 'vehicle-card' + (currentVehicleId === v.id ? ' active' : '');
    card.innerHTML = `<span class="plate">${v.placa}</span>` + (v.modelo ? `<span class="model">${v.modelo}</span>` : '');
    card.onclick = () => {
      currentVehicleId = v.id;
      renderVehicleBar();
      renderAllLists();
    };
    bar.appendChild(card);
  });
}

/* ========== REGISTROS ========== */
function carregarRegistros() {
  // Carrega todos os nós relevantes
  const nodes = ['abastecimentos', 'checklists', 'percursos', 'servicos'];
  let loaded = 0;
  records = [];

  nodes.forEach(node => {
    db.ref(node).on('value', snapshot => {
      const data = snapshot.val() || {};
      // Remove registros antigos desse tipo
      records = records.filter(r => r.type !== node);
      Object.entries(data).forEach(([id, r]) => {
        records.push({
          id,
          type: node,
          vehicleId: r.vehicleId || r.veiculoId || r.veiculo || 'unknown',
          date: r.date || r.data || r.timestamp || null,
          ...r
        });
      });
      renderAllLists();
    });
  });
}

function getFilteredRecords(type) {
  let list = records;
  if (type) list = list.filter(r => r.type === type);
  if (currentVehicleId !== 'all') {
    list = list.filter(r => String(r.vehicleId) === String(currentVehicleId));
  }
  // Ordena por data decrescente (se existir)
  list.sort((a, b) => (b.date || 0) - (a.date || 0));
  return list;
}

/* ========== RENDERIZAÇÃO DAS LISTAS ========== */
function renderAllLists() {
  renderList('historico', null); // todos os tipos
  renderList('checklist', 'checklists');
  renderList('abastecimentos', 'abastecimentos');
}

function renderList(tabId, type) {
  const container = document.getElementById(`list-${tabId}`);
  if (!container) return;
  const list = getFilteredRecords(type);
  if (!list.length) {
    container.innerHTML = '<p class="empty-msg">Nenhum registro encontrado.</p>';
    return;
  }
  container.innerHTML = list.map(r => {
    const dateStr = r.date ? new Date(r.date).toLocaleDateString('pt-BR') : '—';
    const typeLabel = {
      abastecimentos: '⛽ Abastecimento',
      checklists: '✅ Checklist',
      percursos: '📍 Percurso',
      servicos: '🔧 Serviço'
    }[r.type] || r.type;
    const title = r.title || r.descricao || r.destino || r.local || 'Registro';
    const detail = r.detail || r.observacao || r.obs || '';
    return `
      <div class="list-item">
        <div class="item-header">
          <span class="item-type">${typeLabel}</span>
          <span class="item-date">${dateStr}</span>
        </div>
        <span class="item-title">${title}</span>
        ${detail ? `<span class="item-detail">${detail}</span>` : ''}
      </div>
    `;
  }).join('');
}

/* ========== NAVEGAÇÃO ENTRE GUIAS ========== */
function setupNavegacao() {
  document.querySelectorAll('.nav-item[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      // Atualiza classes
      document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      document.getElementById(`tab-${tab}`).classList.add('active');
    });
  });
}

/* ========== BOTTOM SHEET (FAB HISTÓRICO) ========== */
function setupActionSheet() {
  const fab = document.getElementById('fab-historico');
  const sheet = document.getElementById('action-sheet');
  const overlay = sheet.querySelector('.action-sheet-overlay');
  const cancel = document.getElementById('action-cancel');

  function openSheet() { sheet.classList.remove('hidden'); }
  function closeSheet() { sheet.classList.add('hidden'); }

  fab.addEventListener('click', openSheet);
  overlay.addEventListener('click', closeSheet);
  cancel.addEventListener('click', closeSheet);

  sheet.querySelectorAll('.action-item').forEach(item => {
    item.addEventListener('click', () => {
      const action = item.dataset.action;
      closeSheet();
      // Por enquanto, apenas um alerta. Aqui você pode abrir um formulário.
      alert(`Abrir formulário de: ${action}`);
      // Exemplo: window.location.href = `form-${action}.html`;
    });
  });
}