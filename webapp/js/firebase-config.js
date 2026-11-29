// ============================================================
// SSOT - CONFIGURAÇÃO DO FIREBASE (Modo Compat)
// ============================================================

var firebaseConfig = {
    apiKey: "AIzaSyDHdtoyS08malnQSOPPkJn98mTz-Gafr-A",
    authDomain: "ssot-ed9b1.firebaseapp.com",
    databaseURL: "https://ssot-ed9b1-default-rtdb.firebaseio.com",
    projectId: "ssot-ed9b1",
    storageBucket: "ssot-ed9b1.firebasestorage.app",
    messagingSenderId: "406743350807",
    appId: "1:406743350807:web:14d20e165e4adb1f912652"
};

// Inicializa o Firebase (evita duplicar se já estiver iniciado)
if (typeof firebase === 'undefined') {
  console.error('[SSOT] Firebase SDK não carregado. Verifique os <script> no index.html.');
} else {
  if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
  }
  
  // Cria as variáveis globais que o auth.js e o app.js vão usar
  window.auth = firebase.auth();
  window.db   = firebase.database();
  
  console.log('[SSOT] Firebase inicializado com sucesso.');
}
