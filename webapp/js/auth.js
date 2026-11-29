// ============================================================
// SSOT - Lógica de Login (com tratamento de erros)
// ============================================================
document.addEventListener('DOMContentLoaded', function () {
  
  if (typeof window.auth === 'undefined') {
    console.error('[SSOT] auth não definido. Verifique firebase-config.js');
    return;
  }

  var loginScreen = document.getElementById('login-screen');
  var appScreen   = document.getElementById('app-screen');
  var loginForm   = document.getElementById('login-form');
  var loginError  = document.getElementById('login-error');
  var loginBtn    = document.getElementById('login-btn');
  var logoutBtn   = document.getElementById('logout-btn');
  var configLogout = document.getElementById('config-logout');

  // Monitorar estado de autenticação
  window.auth.onAuthStateChanged(function (user) {
    if (user) {
      loginScreen.classList.add('hidden');
      appScreen.classList.remove('hidden');
      if (window.initApp) window.initApp(user);
    } else {
      loginScreen.classList.remove('hidden');
      appScreen.classList.add('hidden');
      loginError.classList.add('hidden'); // Limpa erro ao sair
    }
  });

  // Ação de Login
  if (loginForm) {
    loginForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = document.getElementById('login-email').value.trim();
      var password = document.getElementById('login-password').value;
      
      loginError.classList.add('hidden');
      loginBtn.textContent = 'Entrando...';
      loginBtn.disabled = true;

      window.auth.signInWithEmailAndPassword(email, password)
        .catch(function (err) {
          var msg = 'Erro ao fazer login. Verifique seus dados.';
          if (err.code === 'auth/user-not-found' || err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
            msg = 'E-mail ou senha incorretos.';
          } else if (err.code === 'auth/invalid-email') {
            msg = 'Formato de e-mail inválido.';
          } else if (err.code === 'auth/too-many-requests') {
            msg = 'Muitas tentativas. Tente novamente mais tarde.';
          }
          
          loginError.textContent = msg;
          loginError.classList.remove('hidden');
        })
        .finally(function() {
          loginBtn.textContent = 'Entrar';
          loginBtn.disabled = false;
        });
    });
  }

  // Ação de Logout
  function logout() { window.auth.signOut(); }
  if (logoutBtn) logoutBtn.addEventListener('click', logout);
  if (configLogout) configLogout.addEventListener('click', logout);
});
