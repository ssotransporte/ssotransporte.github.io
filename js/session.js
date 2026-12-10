// ============================================================
// SSOT - CONTROLE DE SESSÃO (v13.0)
// Correções v13.0:
//  - FIX: a desconexão por inatividade NUNCA acontecia: stopSessionWatch()
//    zerava o callback antes dele ser chamado. Agora o callback é guardado
//    antes de parar a vigilância.
//  - O tempo passa a ser medido pelo relógio (Date.now), então funciona
//    mesmo com a aba em segundo plano ou o computador em repouso.
//  - Se o computador ficou parado além do tempo + aviso, desconecta na hora
//    ao voltar (sem esperar a contagem).
// O callback recebe o motivo: 'timeout' | 'manual'
// ============================================================

import { SESSION_IDLE_TIMEOUT, SESSION_WARNING_TIME } from './config.js';

let _tickTimer = null;
let _logoutCallback = null;
let _isWatching = false;
let _lastActivity = 0;
let _warningShown = false;
let _warnDeadline = 0;

const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'click', 'scroll', 'wheel', 'touchstart', 'touchmove'];

export function startSessionWatch(onLogout) {
    if (_isWatching) stopSessionWatch();
    _logoutCallback = onLogout;
    _isWatching = true;
    _lastActivity = Date.now();
    _warningShown = false;

    ACTIVITY_EVENTS.forEach(evt => {
        document.addEventListener(evt, markActivity, { passive: true });
    });
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);

    const stayBtn = document.getElementById('session-stay-btn');
    const logoutBtn = document.getElementById('session-logout-btn');
    const closeBtn = document.getElementById('session-close-btn');

    if (stayBtn) stayBtn.onclick = stay;
    if (closeBtn) closeBtn.onclick = stay;
    if (logoutBtn) logoutBtn.onclick = () => finish('manual');

    _tickTimer = setInterval(tick, 1000);
}

export function stopSessionWatch() {
    _isWatching = false;
    if (_tickTimer) { clearInterval(_tickTimer); _tickTimer = null; }
    ACTIVITY_EVENTS.forEach(evt => document.removeEventListener(evt, markActivity));
    document.removeEventListener('visibilitychange', tick);
    window.removeEventListener('focus', tick);
    hideWarning();
    _warningShown = false;
    _logoutCallback = null;
}

// Atividade do usuário (ignorada enquanto o aviso está na tela: aí só os botões valem)
function markActivity() {
    if (!_isWatching || _warningShown) return;
    _lastActivity = Date.now();
}

function stay() {
    hideWarning();
    _warningShown = false;
    _lastActivity = Date.now();
}

// Verifica o tempo a cada segundo (e quando a aba volta a ficar visível)
function tick() {
    if (!_isWatching) return;
    const now = Date.now();

    if (!_warningShown) {
        const idle = now - _lastActivity;
        if (idle >= SESSION_IDLE_TIMEOUT + SESSION_WARNING_TIME) { finish('timeout'); return; }
        if (idle >= SESSION_IDLE_TIMEOUT) showWarning(now);
        return;
    }

    const left = Math.ceil((_warnDeadline - now) / 1000);
    setCountdown(left);
    if (left <= 0) finish('timeout');
}

function showWarning(now) {
    const modal = document.getElementById('session-modal');
    if (!modal) { finish('timeout'); return; }   // sem o aviso na tela, não deixa a sessão aberta

    _warningShown = true;
    _warnDeadline = now + SESSION_WARNING_TIME;
    setCountdown(Math.ceil(SESSION_WARNING_TIME / 1000));
    modal.classList.add('active');
}

function setCountdown(sec) {
    const el = document.getElementById('session-countdown');
    if (el) el.textContent = Math.max(0, sec);
}

function hideWarning() {
    document.getElementById('session-modal')?.classList.remove('active');
}

// Encerra a sessão chamando o callback ANTES de limpar o estado
function finish(reason) {
    const cb = _logoutCallback;
    stopSessionWatch();
    if (typeof cb === 'function') cb(reason);
}