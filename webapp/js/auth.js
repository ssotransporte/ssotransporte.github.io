// auth.js
(function () {
  const loginScreen = document.getElementById('login-screen');
  const appScreen = document.getElementById('app-screen');
  const loginForm = document.getElementById('login-form');
  const loginError = document.getElementById('login-error');
  const logoutBtn = document.getElementById('logout-btn');
  const configLogout = document.getElementById('config-logout');

  // Observador de estado de autenticação
  auth.onAuthStateChanged(user => {
    if (user) {
      loginScreen.classList.add('hidden');
      appScreen.classList.remove('hidden');
      // Inicializa o app (definido em app.js)
      if (window.initApp) window.initApp(user);
    } else {
      loginScreen.classList.remove('hidden');
      appScreen.classList.add('hidden');
    }
  });

  // Login
  loginForm.addEventListener('submit', e => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    loginError.classList.add('hidden');

    auth.signInWithEmailAndPassword(email, password)
      .catch(err => {
        loginError.textContent = traduzErro(err.code);
        loginError.classList.remove('hidden');
      });
  });

  // Logout
  function logout() {
    auth.signOut();
  }
  if (logoutBtn) logoutBtn.addEventListener('click', logout);
  if (configLogout) configLogout.addEventListener('click', logout);

  function traduzErro(code) {
    const map = {
      'auth/user-not-found': 'Usuário não encontrado.',
      'auth/wrong-password': 'Senha incorreta.',
      'auth/invalid-email': 'E-mail inválido.',
      'auth/too-many-requests': 'Muitas tentativas. Tente mais tarde.'
    };
    return map[code] || 'Erro ao fazer login. Verifique seus dados.';
  }
})();