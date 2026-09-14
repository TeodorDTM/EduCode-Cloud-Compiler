/**
 * EduCode — Session Manager
 * Gestionează sesiunea utilizatorului în localStorage.
 */

const SESSION_KEY = 'educode_session';

function saveSession(data) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(data));
    initNavAvatar();
}

function getSession() {
    try { const r = localStorage.getItem(SESSION_KEY); return r ? JSON.parse(r) : null; }
    catch { return null; }
}

function requireAuth() {
    const s = getSession();
    if (!s || !s.token) { window.location.href = 'auth.html?action=login'; return null; }
    return s;
}

function logout() { localStorage.removeItem(SESSION_KEY); window.location.href = 'auth.html?action=login'; }

function getAuthHeaders() {
    const s = getSession();
    return { 'Content-Type':'application/json', 'Authorization':`Bearer ${s?.token||''}` };
}

function getUserInitials() {
    const s = getSession(); if (!s) return '?';
    return ((s.name||'').charAt(0) + (s.prenume||'').charAt(0)).toUpperCase() || '?';
}

function getDisplayName() {
    const s = getSession(); if (!s) return 'Utilizator';
    return s.name || 'Utilizator';
}

// ─── AVATAR COLOR (consistent per user, based on name hash) ──
function getAvatarColor(name, prenume) {
    const str = ((name||'') + (prenume||'')).toLowerCase().replace(/\s/g,'');
    if (!str) return 'linear-gradient(135deg,#2a3a52,#38bdf8)';
    let hash = 0;
    for (let i = 0; i < str.length; i++) { hash = str.charCodeAt(i) + ((hash << 5) - hash); hash |= 0; }
    const hue = Math.abs(hash) % 360;
    // Two adjacent hues for the gradient
    const h1 = hue;
    const h2 = (hue + 40) % 360;
    return `linear-gradient(135deg, hsl(${h1},65%,32%), hsl(${h2},70%,48%))`;
}

// ─── INIT AVATAR (called automatically on DOMContentLoaded) ──
function initNavAvatar() {
    const s        = getSession();
    const initials = getUserInitials();
    const color    = s ? getAvatarColor(s.name, s.prenume) : 'linear-gradient(135deg,#2a3a52,#38bdf8)';

    document.querySelectorAll('.nav-avatar').forEach(el => {
        el.style.background = color;
        el.setAttribute('aria-label', 'Open profile');
    });
    document.querySelectorAll('.nav-avatar-text').forEach(el => {
        el.textContent = initials;
    });

    // ── Workspace "in use" indicator ──
    try {
        const ws = JSON.parse(localStorage.getItem('educode_ws_active') || 'null');
        const dot = document.getElementById('ws-dot');
        if (dot) dot.style.display = (ws && ws.name) ? 'block' : 'none';
    } catch {}
}

document.addEventListener('DOMContentLoaded', initNavAvatar);
// Other tabs receive storage events; pageshow also refreshes a page restored by Back.
window.addEventListener('storage', event => {
    if (event.key === SESSION_KEY || event.key === null) initNavAvatar();
});
window.addEventListener('pageshow', initNavAvatar);
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') initNavAvatar();
});
