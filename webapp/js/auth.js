document.addEventListener('DOMContentLoaded', function () {
  if (typeof window.auth === 'undefined') return;

  var loginScreen = document.getElementById('login-screen');
  var appScreen   = document.getElementById('app-screen');
  var loginForm   = document.getElementById('login-form');
  var loginError  = document.getElementById('login-error');
  var loginBtn    = document.getElementById('login-btn');
  var googleBtn   = document.getElementById('google-login-btn');
  var logoutBtn   = document.getElementById('logout-btn');
  var configLogout = document.getElementById('config-logout');

  window.auth.onAuthStateChanged(function (user) {
    if (user) {
      loginScreen.classList.add('hidden');
      appScreen.classList.remove('hidden');
      if (window.initApp) window.initApp(user);
    } else {
      loginScreen.classList.remove('hidden');
      appScreen.classList.add('hidden');
      loginError.classList.add('hidden');
    }
  });

  // Ação de Login Tradicional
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
          var msg = 'E-mail ou senha incorretos.';
          if (err.code === 'auth/too-many-requests') msg = 'Muitas tentativas. Tente mais tarde.';
          
          loginError.textContent = msg;
          loginError.classList.remove('hidden');
        })
        .finally(function() {
          loginBtn.textContent = 'Entrar';
          loginBtn.disabled = false;
        });
    });
  }

  // Ação de Login com Google
  if (googleBtn) {
    googleBtn.addEventListener('click', function() {
      var provider = new firebase.auth.GoogleAuthProvider();
      loginError.classList.add('hidden');
      loginBtn.disabled = true;
      googleBtn.style.opacity = '0.5';

      window.auth.signInWithPopup(provider)
        .catch(function(err) {
          // Fallback para Redirecionamento caso Popup seja bloqueado (comum em celulares)
          if (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment') {
            window.auth.signInWithRedirect(provider);
          } else if (err.code !== 'auth/popup-closed-by-user') {
            loginError.textContent = 'Erro ao logar com Google: ' + err.message;
            loginError.classList.remove('hidden');
          }
        })
        .finally(function() {
          loginBtn.disabled = false;
          googleBtn.style.opacity = '1';
        });
    });
  }

  // Ação de Logout
  function logout() { window.auth.signOut(); }
  if (logoutBtn) logoutBtn.addEventListener('click', logout);
  if (configLogout) configLogout.addEventListener('click', logout);
});
