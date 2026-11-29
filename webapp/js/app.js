'use strict';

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
  
  const userInfo = document.getElementById('config-user-info');
  if (userInfo) {
    userInfo.innerHTML = `<strong>${user.displayName || 'Usuário'}</strong><p>${user.email}</p>`;
  }

  const saved = sessionStorage.getItem(STORAGE_KEY);
  if (saved) currentVehicleId = saved;

  setupNavegacao();
  setupActionSheet();
  setupAddModal();
  setupConfiguracoes();

  carregarVeiculos();
  carregarRegistros();
};

// ============ VEÍCULOS ============
function carregarVeiculos() {
  const ref = db.ref(NODES.vehicles);
  const cb = ref.on('value', snap => {
    const data = snap.val() || {};
    
    // Transforma o objeto do Firebase em Array
    vehicles = Object.entries(data).map(([id, v]) => {
      // Mapeia os campos com segurança (aceita variações)
      let placa = v.placa || v.plate || v.Placa || 'S/ Placa';
      let modelo = v.modelo || v.model || v.Modelo || '';
      
      return {
        id: id,               // ID gerado pelo Firebase (ex: -Mxyz...)
        key: id,
        placa: String(placa),
        modelo: String(modelo),
        marca: v.marca || '',
        ano: v.ano || '',
        km: v.km || v.odometro || v.kilometragem || '—'
      };
    });

    // Ordena alfabeticamente pela placa
    vehicles.sort((a, b) => a.placa.localeCompare(b.placa));
    
    renderVehicleBar();
    renderLeituras(); 
  }, err => {
    console.error("Erro ao ler veículos:", err);
    alert("Erro de permissão ao ler os veículos. Verifique as regras no Firebase.");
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
      
      records[tipo] = Object.entries(data).map(([id, r]) => {
        // Tenta achar o ID do veículo nas mais variadas formas que o SSOT possa ter salvo
        let vId = r.vehicleId || r.veiculoId || r.veiculo || r.vehicle_id || r.idVeiculo || r.placa || r.veiculo_placa || '';
        
        // Tenta achar a data nas mais variadas formas
        let d = r.date || r.data || r.timestamp || r.createdAt || r.dataSaida || null;

        return {
          id,
          _type: tipo,
          vehicleId: String(vId),
          date: d,
          raw: r
        };
      });
      renderAllLists();
    }, err => {
      console.warn(`Erro ou sem permissão na tabela: ${nodeName}`, err);
    });
  });
}

function getFilteredRecords(tipo) {
  let list = tipo ? [...records[tipo]] : TIPOS.flatMap(t => records[t]);

  if (currentVehicleId !== 'all') {
    // Verifica se o ID do veículo bate com o ID selecionado OU com a Placa
    const veiculoSelecionado = vehicles.find(v => String(v.id) === String(currentVehicleId));
    
    list = list.filter(r => {
      let matchId = String(r.vehicleId) === String(currentVehicleId);
      let matchPlaca = veiculoSelecionado && String(r.vehicleId) === String(veiculoSelecionado.placa);
      return matchId || matchPlaca;
    });
  }
  
  // Ordena por data (do mais recente pro mais antigo)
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
    container.innerHTML = '<p class="empty-msg">Nenhum veículo cadastrado no Firebase.</p>';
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
  // Procura o veículo pelo ID (Firebase Key) OU pela Placa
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
      const panel = document.getElementById('tab-' + tab);
      if (panel) panel.classList.add('active');
    });
  });

  const refreshBtn = document.getElementById('refresh-data-btn');
  if(refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        const btn = e.currentTarget;
        btn.classList.add('spinning');
        document.getElementById('global-loading').classList.remove('hidden');
        setTimeout(() => {
          renderAllLists();
          btn.classList.remove('spinning');
        }, 800);
      });
  }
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
    const veiculoAtual = vehicles.find(v => String(v.id) === String(currentVehicleId));
    const placaAtual = veiculoAtual ? veiculoAtual.placa : '';

    // Payload configurado para o padrão do seu SSOT
    let payload = { 
      vehicleId: currentVehicleId, // ID do Firebase
      placa: placaAtual,           // Placa (redundância para segurança)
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

    db.ref(targetNode).push(payload)
      .then(() => {
        close();
        form.reset();
        alert('Salvo com sucesso!');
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

// ============ CONFIGURAÇÕES ============
function setupConfiguracoes() {
  const btnPass = document.getElementById('btn-change-password');
  const msgEl = document.getElementById('password-msg');
  const inputPass = document.getElementById('new-password');

  if (btnPass) {
    btnPass.addEventListener('click', () => {
      const newPass = inputPass.value;
      if (newPass.length < 6) {
        msgEl.textContent = 'A senha deve ter no mínimo 6 caracteres.';
        msgEl.style.color = '#ef4444';
        return;
      }

      btnPass.textContent = 'Atualizando...';
      btnPass.disabled = true;

      currentUser.updatePassword(newPass)
        .then(() => {
          msgEl.textContent = 'Senha atualizada com sucesso!';
          msgEl.style.color = '#22c55e';
          inputPass.value = '';
        })
        .catch((error) => {
          msgEl.textContent = 'Erro: ' + (error.code === 'auth/requires-recent-login' ? 'Faça login novamente.' : error.message);
          msgEl.style.color = '#ef4444';
        })
        .finally(() => {
          btnPass.textContent = 'Atualizar Senha';
          btnPass.disabled = false;
        });
    });
  }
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

function formatCurrency(val) {
  if (!val) return '0,00';
  return parseFloat(val).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

window.addEventListener('beforeunload', () => {
  listeners.forEach(l => { try { l.ref.off('value', l.cb); } catch (e) {} });
});
document.getElementById('btn-debug-db')?.addEventListener('click', () => {
    db.ref('vehicles').once('value').then(snap => {
        const v = snap.val();
        db.ref('fleetTrips').once('value').then(snap2 => {
            const t = snap2.val();
            alert("VEÍCULOS NO BANCO:\n" + JSON.stringify(v, null, 2) + "\n\nVIAGENS NO BANCO:\n" + JSON.stringify(t, null, 2));
        });
    });
});
