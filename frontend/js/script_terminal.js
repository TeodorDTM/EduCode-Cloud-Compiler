// ══════════════════════════════════════════════════
//  STATE
// ══════════════════════════════════════════════════
const tabs   = new Map();
let activeId = null;
let nextId   = 1;
let session  = null;

let STORAGE_KEY  = 'educode_terminal_tabs';
let BUFFER_KEY   = 'educode_term_buf_';   // + tabId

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
    if (!tab || tab.restoring || !tab.term.buffer) return;
    try {
        sessionStorage.setItem(BUFFER_KEY + id, JSON.stringify({version:2,
            ansi:tab.serializeAddon.serialize({scrollback:600}), cols:tab.term.cols, rows:tab.term.rows,
            seq:tab.seq
        }));
    } catch(e) { /* ignore quota errors */ }
}

function restoreBuffer(tab) {
    return new Promise(resolve => {
        try {
            const raw = sessionStorage.getItem(BUFFER_KEY + tab.id);
            if (!raw) { resolve(); return; }
            let saved;
            try { saved = JSON.parse(raw); } catch { saved = null; }
            if (saved?.version === 2) {
                tab.term.resize(saved.cols, saved.rows);
                tab.term.write(saved.ansi, () => { tab.seq = saved.seq || 0; resolve(); });
            } else {
                // One-time legacy migration. Colors already discarded by the old version cannot be recovered.
                tab.term.write(raw.replace(/\n/g, '\r\n'), resolve);
            }
        } catch { resolve(); }
    });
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
            tabs: [...tabs.values()].map(t => ({ id: t.id, label: t.label, sessionId:t.sessionId })),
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
    STORAGE_KEY += '_' + session.userId;
    BUFFER_KEY += session.userId + '_';
    // Migrate the previous unscoped session once.
    if (!sessionStorage.getItem(STORAGE_KEY)) {
        const legacy = sessionStorage.getItem('educode_terminal_tabs');
        if (legacy) {
            sessionStorage.setItem(STORAGE_KEY, legacy);
            try { for (const t of JSON.parse(legacy).tabs || []) {
                const key = 'educode_term_buf_' + t.id;
                const buffer = sessionStorage.getItem(key);
                if (buffer) sessionStorage.setItem(BUFFER_KEY + t.id, buffer);
                sessionStorage.removeItem(key);
            } } catch {}
            sessionStorage.removeItem('educode_terminal_tabs');
        }
    }

    document.getElementById('badge-user').textContent = session.name || 'Student';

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
        saved.tabs.forEach(t => createTab(t.label, t.id, t.sessionId));
        if (saved.activeId && tabs.has(saved.activeId)) switchTab(saved.activeId);
    } else {
        createTab();
    }
});

// ══════════════════════════════════════════════════
//  CREATE TAB
// ══════════════════════════════════════════════════
function createTab(forcedLabel, forcedId, savedSessionId) {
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
    const terminalSurface = document.createElement('div');
    terminalSurface.className = 'term-surface';
    panelEl.appendChild(terminalSurface);
    document.getElementById('term-panels-wrap').appendChild(panelEl);

    // xterm.js
    const term = new Terminal({
        cursorBlink: true, theme: THEME,
        fontFamily: "'Consolas', 'Courier New', monospace",
        fontSize: 15, lineHeight: 1.25, scrollback: 5000,
    });
    const fitAddon = new FitAddon.FitAddon();
    term.loadAddon(fitAddon);

    const serializeAddon = new SerializeAddon.SerializeAddon();
    term.loadAddon(serializeAddon);
    const socket = io({autoConnect:false});
    const tab = { id, term, fitAddon, serializeAddon, socket, panelEl, tabEl, label,
        sessionId:savedSessionId || crypto.randomUUID(), seq:0, restoring:true };
    tabs.set(id, tab);

    switchTab(id);

    // Socket listeners (registered immediately — never after await)
    term.onData(data => socket.emit('terminal-input', data));

    socket.on('terminal-data', packet => {
        if (tabs.has(id)) term.write(packet.data, () => { tab.seq = packet.seq; saveBuffer(id); });
    });
    socket.on('terminal-resume', ({gap, fresh}) => {
        if (gap) term.write('\r\n\x1b[33m[EduCode] Some detached output expired.\x1b[0m\r\n');
        if (fresh && tab.seq) { tab.seq = 0; term.write('\r\n'); }
    });
    socket.on('terminal-ended', () => term.writeln('\r\n[EduCode] Shell ended. Close this tab or refresh to start a new shell.'));
    socket.on('terminal-detached', () => socket.disconnect());
    socket.on('terminal-output', data => term.write(data));

    socket.on('disconnect', () => {
        if (!tabs.has(id)) return;
        saveBuffer(id);

        tabEl.style.opacity = '0.55';
    });

    socket.on('connect_error', () => {
        if (tabs.has(id)) term.writeln('\r\n\x1b[31m[EduCode] Cannot connect to server.\x1b[0m');
    });

    socket.on('connect', () => {
        if (!tabs.has(id)) return;
        tabEl.style.opacity = '1';
        // Restore once per xterm instance, never again on socket reconnect.
        term.write('', () => {
            if (tabs.has(id) && socket.connected) socket.emit('start-terminal-session', { terminalId:tab.sessionId, after:tab.seq });
        });
    });

    restoreBuffer(tab).then(() => {
        if (!tabs.has(id)) return;
        tab.restoring = false;
        if (activeId === id) fitAddon.fit();
        socket.connect();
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

    if (!tab.term.element) tab.term.open(tab.panelEl.querySelector('.term-surface'));

    // Multiple fit calls: panel must be visible before fit calculates size
    requestAnimationFrame(() => {
        setTimeout(() => {
            if (!tabs.has(id) || activeId !== id || tab.restoring) return;
            tab.fitAddon.fit(); tab.term.focus();
            setTimeout(() => { if (tabs.has(id) && activeId === id) tab.fitAddon.fit(); }, 120);
        }, 30);
    });

    // Scroll only the owning horizontal viewport; never scroll ancestors/block axis.
    const viewport = document.querySelector('.term-tabs-scroll');
    const bounds = tab.tabEl.getBoundingClientRect(), visible = viewport.getBoundingClientRect();
    const delta = bounds.left < visible.left ? bounds.left - visible.left : Math.max(0, bounds.right - visible.right);
    if (delta) viewport.scrollTo({left:viewport.scrollLeft + delta, behavior:'smooth'});
    saveTabState();
}

function closeTab(id) {
    if (!tabs.has(id)) return;
    if (tabs.size === 1) {
        tabs.get(id).term.writeln('\r\n\x1b[33m[EduCode] Cannot close the last terminal tab.\x1b[0m');
        return;
    }
    const tab = tabs.get(id);
    tab.socket.emit('close-terminal-session', {terminalId:tab.sessionId});
    tabs.delete(id);
    try { tab.socket.disconnect(); } catch {}
    try { tab.term.dispose();      } catch {}
    tab.panelEl.remove();
    tab.tabEl.remove();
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
let terminalFitFrame;
new ResizeObserver(() => {
    cancelAnimationFrame(terminalFitFrame);
    terminalFitFrame=requestAnimationFrame(() => {
        const tab=tabs.get(activeId);
        if(tab && tab.panelEl.getClientRects().length) tab.fitAddon.fit();
    });
}).observe(document.querySelector('.term-panels-wrap'));
window.addEventListener('educode-terminal-key',event=>{
    const tab=tabs.get(activeId);
    if(tab?.socket.connected && ['\t','\u001b','\u0003','\u001b[A','\u001b[B'].includes(event.detail)) {
        tab.socket.emit('terminal-input',event.detail);tab.term.focus();
    }
});
