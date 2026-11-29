// ============================================================
// SSOT - Lógica de Login
// ============================================================

document.addEventListener('DOMContentLoaded', function () {
  
  // Verifica se o Firebase foi inicializado corretamente
  if (typeof window.auth === 'undefined') {
    console.error('[SSOT] auth não definido. Verifique js/firebase-config.js');
    var errEl = document.getElementById('login-error');
    if (errEl) {
      errEl.textContent = 'Erro de configuração: Firebase não carregado.';
      errEl.classList.remove('hidden');
    }
    return;
  }

  var loginScreen = document.getElementById('login-screen');
  var appScreen   = document.getElementById('app-screen');
  var loginForm   = document.getElementById('login-form');
  var loginError  = document.getElementById('login-error');
  var logoutBtn   = document.getElementById('logout-btn');
  var configLogout = document.getElementById('config-logout');

  // Fica ouvindo o estado de login
  window.auth.onAuthStateChanged(function (user) {
    if (user) {
      loginScreen.classList.add('hidden');
      appScreen.classList.remove('hidden');
      if (window.initApp) window.initApp(user);
    } else {
      loginScreen.classList.remove('hidden');
      appScreen.classList.add('hidden');
    }
  });

  // Ação do botão de Login
  if (loginForm) {
    loginForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = document.getElementById('login-email').value.trim();
      var password = document.getElementById('login-password').value;
      loginError.classList.add('hidden');

      window.auth.signInWithEmailAndPassword(email, password)
        .catch(function (err) {
          var msg = 'Erro ao fazer login. Verifique seus dados.';
          if (err.code === 'auth/user-not-found') msg = 'Usuário não encontrado.';
          if (err.code === 'auth/wrong-password') msg = 'Senha incorreta.';
          if (err.code === 'auth/invalid-credential') msg = 'E-mail ou senha incorretos.';
          loginError.textContent = msg;
          loginError.classList.remove('hidden');
        });
    });
  }

  // Ação de Logout (no topo e nas configurações)
  function logout() {
    window.auth.signOut();
  }
  
  if (logoutBtn) logoutBtn.addEventListener('click', logout);
  if (configLogout) configLogout.addEventListener('click', logout);
});
