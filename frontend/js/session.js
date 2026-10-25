/* Authentication is enforced by the server. This cache contains profile display data only. */
const SESSION_KEY='educode_session';
function saveSession(data){
 const safe={userId:data.userId,name:data.name,prenume:data.prenume,email:data.email,telefon:data.telefon||'',scoala:data.scoala||''};
 window.__EDUCODE_USER__=safe;localStorage.setItem(SESSION_KEY,JSON.stringify(safe));initNavAvatar();
}
function getSession(){return window.__EDUCODE_USER__ || null;}
function requireAuth(){const s=getSession();if(!s?.userId){location.replace('/auth?action=login');return null;}return s;}
async function logout(everywhere=false){
 try{const response=await fetch(everywhere?'/api/logout-all':'/api/logout',{method:'POST',headers:getAuthHeaders(),body:'{}'});if(!response.ok&&response.status!==401)throw Error('Sign out failed.');}
 catch{await EduDialog.alert('Could not sign out. Check your connection and try again.');return;}
 localStorage.removeItem(SESSION_KEY);window.__EDUCODE_USER__=null;location.replace('/auth?action=login');
}
function getAuthHeaders(){return {'Content-Type':'application/json','X-EduCode-Request':'1'};}
// Clear legacy bearer tokens, including on public auth pages.
try{const old=JSON.parse(localStorage.getItem(SESSION_KEY)||'null');if(old?.token)localStorage.removeItem(SESSION_KEY);}catch{}
if(window.__EDUCODE_USER__)localStorage.setItem(SESSION_KEY,JSON.stringify(window.__EDUCODE_USER__));
document.addEventListener('click',event=>{const button=event.target.closest('[data-logout]');if(button){event.preventDefault();void logout(button.dataset.logout==='all');}});
window.addEventListener('pageshow',async event=>{if(event.persisted&&getSession()){try{const response=await fetch('/api/session');if(response.status===401)location.replace('/auth?action=login');}catch{}}});
window.addEventListener('storage',event=>{if(event.key===SESSION_KEY&&!event.newValue&&getSession())location.replace('/auth?action=login');});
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
    if(event.key===SESSION_KEY && event.newValue){
        try{const profile=JSON.parse(event.newValue);if(profile?.userId===getSession()?.userId)window.__EDUCODE_USER__=profile;else if(getSession())location.reload();}catch{}
    }
    if (event.key === SESSION_KEY || event.key === null) initNavAvatar();
});
window.addEventListener('pageshow', initNavAvatar);
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') initNavAvatar();
});
