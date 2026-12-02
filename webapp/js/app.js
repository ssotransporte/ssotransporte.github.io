<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#33b97f">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <title>SSO - Transporte</title>
  <link rel="manifest" href="manifest.json">
  <link rel="icon" href="favicon.ico">
  <script>
    try { var p = JSON.parse(localStorage.getItem('ssot_prefs') || '{}'); var t = p.theme || 'light';
      if (t === 'auto') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', t);
      document.documentElement.setAttribute('data-palette', p.palette || 'verde'); } catch (e) {}
  </script>
  <link rel="stylesheet" href="css/app.css">
  <script type="module" src="js/app.js"></script>
</head>
<body>

  <!-- ================= LOGIN ================= -->
  <div id="login-screen" class="screen">
    <div class="login-box">
      <img src="favicon.ico" alt="SSOT" class="login-logo">
      <h1>SSO - Transporte</h1>
      <p class="login-sub">Acesse sua conta</p>

      <form id="login-form" autocomplete="on">
        <input type="email" id="login-email" placeholder="E-mail" required autocomplete="username" inputmode="email">
        <input type="password" id="login-password" placeholder="Senha" required autocomplete="current-password">
        <a class="link-small" href="https://ssotransporte.github.io/ajuda.html" target="_blank" rel="noopener">Esqueci minha senha</a>
        <button type="submit" class="btn btn-primary" id="login-btn">Entrar</button>
      </form>

      <div class="login-divider"><span>ou</span></div>

      <button type="button" class="btn btn-google" id="google-login-btn">
        <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.5-4.1 7-10.2 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3.1-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.100 0 24s.9 7.600 2.600 10.800l7.900-6.100z"/><path fill="#34A853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.600-5.900c-2.100 1.400-4.900 2.300-8.300 2.300-6.300 0-11.600-4.100-13.500-9.800l-7.900 6.100C6.500 42.600 14.600 48 24 48z"/></svg>
        <span>Entrar com Google</span>
      </button>

      <p id="login-error" class="error hidden"></p>
      <p class="login-foot">Ainda não tem acesso?<br>
        <a href="https://ssotransporte.github.io/requerimento.html" target="_blank" rel="noopener">Solicitar acesso</a></p>
    </div>
  </div>

  <!-- ================= APP ================= -->
  <div id="app-screen" class="screen hidden">

    <header class="app-header">
      <div class="header-left">
        <img src="favicon.ico" alt="" class="header-logo">
        <span class="header-title">SSO - Transporte</span>
      </div>
      <div class="header-actions">
        <button id="notif-btn" class="icon-btn" title="Notificações" aria-label="Notificações">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          <span id="notif-badge" class="notif-badge hidden">0</span>
        </button>
        <button id="logout-btn" class="icon-btn" title="Sair" aria-label="Sair">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
        </button>
      </div>
    </header>

    <!-- Veículo selecionado (toque para trocar) -->
    <section class="hero" id="hero">
      <button id="vehicle-picker" class="vehicle-picker" type="button" aria-label="Trocar veículo">
        <span class="vp-ico" id="vp-ico" data-icon="car"></span>
        <span class="vp-text">
          <span class="vp-label">Veículo</span>
          <span class="vp-name" id="vp-name">Todos os veículos</span>
        </span>
        <span class="vp-chev" data-icon="chevdown"></span>
      </button>
    </section>

    <main class="main-content">
      <div id="global-loading" class="loading-container">
        <div class="spinner"></div>
        <p>Sincronizando...</p>
      </div>
      <div id="sync-error" class="alert-error hidden"></div>

      <section id="tab-historico" class="tab-panel active">
        <div class="list-container" id="list-historico"></div>
      </section>

      <section id="tab-abastecimentos" class="tab-panel">
        <div class="list-container" id="list-abastecimentos"></div>
      </section>

      <section id="tab-checklist" class="tab-panel">
        <div class="list-container" id="list-checklist"></div>
      </section>

      <section id="tab-configuracoes" class="tab-panel">
        <div class="settings-container">

          <div class="settings-card profile-card">
            <div class="avatar" id="cfg-avatar">?</div>
            <div class="profile-info">
              <div class="profile-name" id="cfg-name">Usuário</div>
              <div class="profile-mail" id="cfg-email"></div>
              <div class="profile-tag" id="cfg-provider"></div>
            </div>
          </div>

          <!-- Somente administradores -->
          <div class="settings-card hidden" id="cfg-team-card">
            <h3><i class="cfg-ico" data-icon="users"></i> Equipe</h3>
            <small class="hint" style="margin:-6px 0 8px">Defina quem do setor pode usar o aplicativo. Usuários comuns não conseguem entrar.</small>
            <div id="team-list" class="team-list"><p class="hint">Carregando equipe...</p></div>
            <button class="btn btn-secondary btn-team" id="btn-team-config" type="button"><i class="cfg-ico" data-icon="users"></i> Configurar Equipe</button>
          </div>

          <div class="settings-card">
            <h3><i class="cfg-ico" data-icon="list"></i> Tela principal</h3>
            <small class="hint" style="margin:-6px 0 4px">Escolha o que aparece na tela inicial.</small>
            <label class="switch-row"><span><strong>Abastecimentos</strong></span><input type="checkbox" class="switch" data-home="abastecimentos"></label>
            <label class="switch-row"><span><strong>Percursos</strong></span><input type="checkbox" class="switch" data-home="percursos"></label>
            <label class="switch-row"><span><strong>Serviços</strong></span><input type="checkbox" class="switch" data-home="servicos"></label>
            <label class="switch-row"><span><strong>Checklists</strong></span><input type="checkbox" class="switch" data-home="checklists"></label>
          </div>

          <div class="settings-card">
            <h3><i class="cfg-ico" data-icon="car"></i> Veículos</h3>
            <label class="field-label" for="cfg-vehicle">Veículo ao abrir o app</label>
            <select id="cfg-vehicle"></select>
            <label class="field-label">Nome curto de cada veículo</label>
            <div id="alias-list" class="alias-list"></div>
            <small class="hint">Deixe em branco para o app abreviar sozinho (ex.: “Mobi Like” vira “Mobi”).</small>
          </div>

          <div class="settings-card">
            <h3><i class="cfg-ico" data-icon="palette"></i> Aparência</h3>
            <label class="field-label">Cores do aplicativo</label>
            <div class="palette-grid" id="palette-grid">
              <button type="button" class="swatch sw-verde" data-palette="verde"><i></i>Verde</button>
              <button type="button" class="swatch sw-roxo" data-palette="roxo"><i></i>Roxo</button>
              <button type="button" class="swatch sw-oceano" data-palette="oceano"><i></i>Oceano</button>
              <button type="button" class="swatch sw-vermelho" data-palette="vermelho"><i></i>Abóbora</button>
              <button type="button" class="swatch sw-preto" data-palette="preto"><i></i>Preto</button>
            </div>
            <label class="field-label" for="cfg-theme">Tema</label>
            <select id="cfg-theme">
              <option value="light">Claro</option>
              <option value="dark">Escuro</option>
              <option value="auto">Automático (do aparelho)</option>
            </select>
            <label class="switch-row">
              <span><strong>Lista compacta</strong><small>Cartões menores para ver mais registros</small></span>
              <input type="checkbox" id="cfg-compact" class="switch">
            </label>
            <small class="hint">As preferências ficam salvas neste aparelho.</small>
          </div>

          <div class="settings-card">
            <h3><i class="cfg-ico" data-icon="key"></i> Acessos</h3>
            <small class="hint" style="margin:-6px 0 10px">Veja quem tem acesso de login ao app e quando foi o último acesso.</small>
            <button class="btn btn-secondary" id="btn-access" type="button"><i class="cfg-ico" data-icon="key"></i> Acessos</button>
          </div>

          <div class="settings-card">
            <h3><i class="cfg-ico" data-icon="info"></i> Status do sistema</h3>
            <div class="info-grid">
              <div class="info-item"><div class="info-label">Conexão</div><div class="info-value" id="cfg-net">Online</div></div>
              <div class="info-item"><div class="info-label">Última sincronização</div><div class="info-value" id="cfg-sync">—</div></div>
              <div class="info-item"><div class="info-label">Versão do app</div><div class="info-value" id="cfg-version">—</div></div>
              <div class="info-item"><div class="info-label">Registros</div><div class="info-value" id="cfg-count">—</div></div>
            </div>
            <button class="btn btn-secondary btn-row hidden" id="cfg-install" type="button"><i class="cfg-ico" data-icon="download"></i> Instalar aplicativo</button>
            <button class="btn btn-secondary btn-row" id="cfg-refresh" type="button"><i class="cfg-ico" data-icon="refresh"></i> Atualizar aplicativo</button>
            <small class="hint">No iPhone: toque em Compartilhar e depois em “Adicionar à Tela de Início”.</small>
          </div>

          <div class="settings-card">
            <h3><i class="cfg-ico" data-icon="help"></i> Ajuda e acesso</h3>
            <a class="link-row" href="https://ssotransporte.github.io/ajuda.html" target="_blank" rel="noopener"><span>Central de ajuda / alterar senha</span><i class="cfg-ico" data-icon="chevron"></i></a>
            <a class="link-row" href="https://ssotransporte.github.io/requerimento.html" target="_blank" rel="noopener"><span>Solicitar acesso</span><i class="cfg-ico" data-icon="chevron"></i></a>
            <a class="link-row" href="https://ssotransporte.github.io/" target="_blank" rel="noopener"><span>Abrir o site principal</span><i class="cfg-ico" data-icon="chevron"></i></a>
          </div>

          <button id="config-logout" class="btn btn-danger" type="button">Sair da conta</button>
        </div>
      </section>
    </main>

    <nav class="bottom-nav">
      <button class="nav-item active" data-tab="historico">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
        <span>Início</span>
      </button>
      <button class="nav-item" data-tab="abastecimentos">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 22V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M15 10h1a2 2 0 0 1 2 2v6a2 2 0 0 0 2 2h1"/><path d="M3 15h12"/></svg>
        <span>Abastec.</span>
      </button>

      <div class="nav-fab-wrapper">
        <button class="nav-fab" id="fab-add" aria-label="Adicionar">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </div>

      <button class="nav-item" data-tab="checklist">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
        <span>Checklist</span>
      </button>
      <button class="nav-item" data-tab="configuracoes">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
        <span>Config.</span>
      </button>
    </nav>

    <!-- Folha de ações -->
    <div id="action-sheet" class="action-sheet hidden">
      <div class="action-sheet-overlay"></div>
      <div class="action-sheet-panel">
        <div class="sheet-grabber"></div>
        <div class="action-sheet-header">O que deseja registrar?</div>
        <div class="action-sheet-grid">
          <button class="action-item" data-action="abastecimento"><i class="ico ico-fuel" data-icon="fuel"></i><span>Abastecimento</span></button>
          <button class="action-item" data-action="percurso"><i class="ico ico-route" data-icon="route"></i><span>Percurso</span></button>
          <button class="action-item" data-action="servico"><i class="ico ico-service" data-icon="service"></i><span>Serviço</span></button>
          <button class="action-item" data-action="checklist"><i class="ico ico-check" data-icon="check"></i><span>Checklist</span></button>
        </div>
        <button class="btn btn-secondary" id="action-cancel">Cancelar</button>
      </div>
    </div>

    <!-- Escolha de veículo -->
    <div id="vehicle-sheet" class="action-sheet hidden">
      <div class="action-sheet-overlay"></div>
      <div class="action-sheet-panel">
        <div class="sheet-grabber"></div>
        <div class="action-sheet-header">Escolha o veículo</div>
        <div id="vehicle-list" class="vehicle-list"></div>
      </div>
    </div>

    <!-- Notificações -->
    <div id="notif-sheet" class="modal hidden">
      <div class="modal-content">
        <div class="sheet-grabber"></div>
        <div class="modal-header">
          <h3>Notificações</h3>
          <button class="modal-close" id="notif-close" type="button" aria-label="Fechar">&times;</button>
        </div>
        <div id="notif-list" class="notif-list"></div>
      </div>
    </div>

    <!-- Configurar equipe (sem funcionalidade por enquanto) -->
    <div id="team-sheet" class="action-sheet hidden">
      <div class="action-sheet-overlay"></div>
      <div class="action-sheet-panel">
        <div class="sheet-grabber"></div>
        <div class="action-sheet-header">Configurar equipe</div>
        <button class="choice-btn" id="team-edit-nick" type="button">Editar apelido de um membro<small>Em breve</small></button>
        <button class="choice-btn danger" id="team-delete-all" type="button">Excluir equipe<small>Em breve</small></button>
        <button class="btn btn-secondary" id="team-cancel" type="button">Cancelar</button>
      </div>
    </div>

    <!-- Acessos -->
    <div id="access-sheet" class="action-sheet hidden">
      <div class="action-sheet-overlay"></div>
      <div class="action-sheet-panel">
        <div class="sheet-grabber"></div>
        <div class="action-sheet-header">Acessos</div>
        <div id="access-list" class="access-list"></div>
        <button class="btn btn-secondary" id="access-close" type="button" style="margin-top:10px">Fechar</button>
      </div>
    </div>

    <!-- Modal dinâmico -->
    <div id="dynamic-modal" class="modal hidden">
      <div class="modal-content">
        <div class="sheet-grabber"></div>
        <div class="modal-header">
          <h3 id="modal-title">Título</h3>
          <button class="modal-close" id="modal-close" type="button" aria-label="Fechar">&times;</button>
        </div>
        <form id="dynamic-form" autocomplete="off">
          <div class="modal-body" id="modal-fields"></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-danger hidden" id="modal-delete-btn">Excluir</button>
            <button type="button" class="btn btn-secondary" id="modal-cancel">Cancelar</button>
            <button type="submit" class="btn btn-primary" id="modal-save-btn">Salvar</button>
          </div>
        </form>
      </div>
    </div>

    <div id="toast" class="toast hidden"></div>
  </div>
</body>
</html>
