// ══════════════════════════════════════════════════
//  STATE
// ══════════════════════════════════════════════════
const tabs   = new Map();
let activeId = null;
let nextId   = 1;
let session  = null;

const STORAGE_KEY  = 'educode_terminal_tabs';
const BUFFER_KEY   = 'educode_term_buf_';   // + tabId

const THEME = {
    background:'#0d0f14', foreground:'#e2e8f0',
    cursor:'#38bdf8', cursorAccent:'#0d0f14',
    selection:'rgba(56,189,248,0.22)',
    black:'#1a1c26', red:'#f87171', green:'#34d399', yellow:'#fbbf24',
    blue:'#60a5fa', magenta:'#a78bfa', cyan:'#38bdf8', white:'#e2e8f0',
    brightBlack:'#374151', brightWhite:'#f8fafc',
};

// ══════════════════════════════════════════════════
//  BUFFER SAVE / RESTORE
//  Saves visible terminal content to sessionStorage
//  so it survives page navigation and refresh.
// ══════════════════════════════════════════════════
function saveBuffer(id) {
    const tab = tabs.get(id);
    if (!tab || !tab.term.buffer) return;
    try {
        const buf   = tab.term.buffer.active;
        const lines = [];
        for (let i = 0; i < buf.length; i++) {
            const line = buf.getLine(i);
            if (line) lines.push(line.translateToString(true));
        }
        // Keep last 600 lines; trim trailing blank lines
        const content = lines.slice(-600).join('\n').trimEnd();
        sessionStorage.setItem(BUFFER_KEY + id, content);
    } catch(e) { /* ignore quota errors */ }
}

function restoreBuffer(term, id) {
    try {
        const saved = sessionStorage.getItem(BUFFER_KEY + id);
        if (!saved || !saved.trim()) return false;
        // Restore previous output silently — no separator, no message
        saved.split('\n').forEach(line => term.writeln(line));
        return true;
    } catch { return false; }
}

// Save ALL tab buffers before page unload / navigation
function saveAllBuffers() {
    tabs.forEach((_, id) => saveBuffer(id));
}
window.addEventListener('beforeunload',    saveAllBuffers);
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveAllBuffers();
});

// ══════════════════════════════════════════════════
//  TAB STATE PERSISTENCE (sessionStorage)
// ══════════════════════════════════════════════════
function saveTabState() {
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
            tabs: [...tabs.values()].map(t => ({ id: t.id, label: t.label })),
            activeId, nextId
        }));
    } catch(e) {}
}

function loadTabState() {
    try { const r = sessionStorage.getItem(STORAGE_KEY); return r ? JSON.parse(r) : null; }
    catch { return null; }
}

// ══════════════════════════════════════════════════
//  INIT
// ══════════════════════════════════════════════════
document.addEventListener('DOMContentLoaded', () => {
    session = requireAuth();
    if (!session) return;

    document.getElementById('badge-user').textContent = session.name || 'Student';

    const initials = ((session.name||'').charAt(0) + (session.prenume||'').charAt(0)).toUpperCase() || '?';
    document.querySelectorAll('.nav-avatar-text').forEach(el => el.textContent = initials);

    document.getElementById('btn-new-tab').addEventListener('click', () => createTab());

    document.addEventListener('keydown', e => {
        if ((e.ctrlKey||e.metaKey) && e.shiftKey) {
            if (e.key==='T'||e.key==='t') { e.preventDefault(); createTab(); }
            if (e.key==='W'||e.key==='w') { e.preventDefault(); if (activeId) closeTab(activeId); }
        }
        if ((e.ctrlKey||e.metaKey) && e.key==='Tab') { e.preventDefault(); cycleTabs(e.shiftKey ? -1 : 1); }
    });

    // Restore saved tabs OR create first tab
    const saved = loadTabState();
    if (saved && saved.tabs && saved.tabs.length > 0) {
        nextId = saved.nextId || 1;
        saved.tabs.forEach(t => createTab(t.label, t.id));
        if (saved.activeId && tabs.has(saved.activeId)) switchTab(saved.activeId);
    } else {
        createTab();
    }
});

// ══════════════════════════════════════════════════
//  CREATE TAB
// ══════════════════════════════════════════════════
function createTab(forcedLabel, forcedId) {
    const id    = (forcedId !== undefined) ? forcedId : nextId++;
    if (id >= nextId) nextId = id + 1;
    const label = forcedLabel || `Terminal ${id}`;

    // Tab button
    const tabEl = document.createElement('div');
    tabEl.className  = 'term-tab';
    tabEl.dataset.id = id;
    tabEl.innerHTML  = `
        <svg class="term-tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>
        </svg>
        <span class="term-tab-name">${label}</span>
        <button class="term-tab-close" title="Close">×</button>`;

    tabEl.addEventListener('click', e => { if (!e.target.classList.contains('term-tab-close')) switchTab(id); });
    tabEl.querySelector('.term-tab-close').addEventListener('click', e => { e.stopPropagation(); closeTab(id); });
    document.getElementById('term-tabs').appendChild(tabEl);

    // Panel
    const panelEl = document.createElement('div');
    panelEl.className  = 'term-panel';
    panelEl.dataset.id = id;
    document.getElementById('term-panels-wrap').appendChild(panelEl);

    // xterm.js
    const term = new Terminal({
        cursorBlink: true, theme: THEME,
        fontFamily: "'Consolas', 'Courier New', monospace",
        fontSize: 15, lineHeight: 1.25, scrollback: 5000,
    });
    const fitAddon = new FitAddon.FitAddon();
    term.loadAddon(fitAddon);

    const socket = io();
    tabs.set(id, { id, term, fitAddon, socket, panelEl, tabEl, label });

    switchTab(id);

    // Socket listeners (registered immediately — never after await)
    term.onData(data => socket.emit('terminal-input', data));

    socket.on('terminal-output', data => { if (tabs.has(id)) term.write(data); });

    socket.on('disconnect', () => {
        if (!tabs.has(id)) return;
        saveBuffer(id);
        term.writeln('\r\n\x1b[31m[EduCode] Connection closed.\x1b[0m');
        tabEl.style.opacity = '0.55';
    });

    socket.on('connect_error', () => {
        if (tabs.has(id)) term.writeln('\r\n\x1b[31m[EduCode] Cannot connect to server.\x1b[0m');
    });

    socket.on('connect', () => {
        if (!tabs.has(id)) return;
        tabEl.style.opacity = '1';
        // Restore previous buffer content first
        restoreBuffer(term, id);
        socket.emit('start-terminal-session', { projectName:'', lang:'', userId: session.userId });
    });

    saveTabState();
    return id;
}

// ══════════════════════════════════════════════════
//  SWITCH / CLOSE / CYCLE
// ══════════════════════════════════════════════════
function switchTab(id) {
    if (!tabs.has(id)) return;

    if (activeId && tabs.has(activeId)) {
        const cur = tabs.get(activeId);
        cur.panelEl.classList.remove('active');
        cur.tabEl.classList.remove('active');
    }

    activeId = id;
    const tab = tabs.get(id);
    tab.panelEl.classList.add('active');
    tab.tabEl.classList.add('active');

    if (!tab.term.element) tab.term.open(tab.panelEl);

    // Multiple fit calls: panel must be visible before fit calculates size
    requestAnimationFrame(() => {
        setTimeout(() => {
            tab.fitAddon.fit(); tab.term.focus();
            setTimeout(() => tab.fitAddon.fit(), 120);
        }, 30);
    });

    tab.tabEl.scrollIntoView({ inline:'nearest', behavior:'smooth' });
    saveTabState();
}

function closeTab(id) {
    if (!tabs.has(id)) return;
    if (tabs.size === 1) {
        tabs.get(id).term.writeln('\r\n\x1b[33m[EduCode] Cannot close the last terminal tab.\x1b[0m');
        return;
    }
    const tab = tabs.get(id);
    saveBuffer(id);
    try { tab.socket.disconnect(); } catch {}
    try { tab.term.dispose();      } catch {}
    tab.panelEl.remove();
    tab.tabEl.remove();
    tabs.delete(id);
    sessionStorage.removeItem(BUFFER_KEY + id);

    if (activeId === id) {
        const remaining = [...tabs.keys()];
        activeId = null;
        switchTab(remaining[remaining.length - 1]);
    }
    saveTabState();
}

function cycleTabs(dir) {
    const ids = [...tabs.keys()];
    if (ids.length < 2) return;
    switchTab(ids[(ids.indexOf(activeId) + dir + ids.length) % ids.length]);
}

window.addEventListener('resize', () => {
    if (activeId && tabs.has(activeId)) tabs.get(activeId).fitAddon.fit();
});
