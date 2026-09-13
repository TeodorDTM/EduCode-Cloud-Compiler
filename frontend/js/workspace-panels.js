(function() {
    /* ── PANEL TABS (Terminal / Output) ─────────── */
    document.querySelectorAll('.ws-panel-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            document.querySelectorAll('.ws-panel-tab').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            document.querySelectorAll('.ws-pane').forEach(p => p.style.display = 'none');
            const pane = document.getElementById(tab.dataset.pane);
            if (pane) pane.style.display = 'flex';
            if (tab.dataset.pane === 'pane-terminal') window.dispatchEvent(new Event('resize'));
        });
    });

    /* Auto-switch to OUTPUT on run */
    document.addEventListener('click', e => {
        if (e.target.closest('#btn-run')) {
            setTimeout(() => { document.getElementById('ptab-output')?.click(); }, 80);
        }
    }, true);

    /* ── SINGLE TOGGLE BUTTON ↓/↑ ──────────────── */
    const bottomPanel  = document.getElementById('ws-bottom-panel');
    const center       = document.querySelector('.ws-center');
    const chevron      = document.getElementById('toggle-chevron');
    const PANEL_H      = 240;
    let panelVisible   = true;

    // ↓ = visible (click to hide)
    // ↑ = hidden  (click to show)
    function setPanelVisible(vis) {
        panelVisible = vis;
        if (vis) {
            bottomPanel.style.height = PANEL_H + 'px';
            chevron.setAttribute('points', '6 9 12 15 18 9');   // ↓ visible = click to hide
            document.getElementById('btn-panel-toggle').title = 'Hide panel';
            // Fire fit multiple times — xterm.js needs the container to be
            // fully rendered before it can calculate row/col dimensions
            [30, 100, 250].forEach(d => setTimeout(() => {
                if (window._wsFitAddon) window._wsFitAddon.fit();
                window.dispatchEvent(new Event('resize'));
            }, d));
        } else {
            bottomPanel.style.height = '36px';
            chevron.setAttribute('points', '18 15 12 9 6 15'); // ↑ hidden = click to show
            document.getElementById('btn-panel-toggle').title = 'Show panel';
            // No resize needed when hiding
        }
    }

    document.getElementById('btn-panel-toggle').addEventListener('click', () => setPanelVisible(!panelVisible));

    /* ── RESIZE HANDLE ──────────────────────────── */
    const handle = document.getElementById('ws-resize-handle');
    let isResizing = false, startY = 0, startH = 0;

    handle.addEventListener('mousedown', e => {
        isResizing = true; startY = e.clientY; startH = bottomPanel.offsetHeight;
        document.body.style.cursor = 'row-resize'; document.body.style.userSelect = 'none';
    });
    document.addEventListener('mousemove', e => {
        if (!isResizing) return;
        const newH = Math.max(80, Math.min(startH + (startY - e.clientY), center.offsetHeight - 120));
        bottomPanel.style.height = newH + 'px';
        panelVisible = newH > 50;
        chevron.setAttribute('points', panelVisible ? '6 9 12 15 18 9' : '18 15 12 9 6 15');
        if (window._wsFitAddon) window._wsFitAddon.fit();
        window.dispatchEvent(new Event('resize'));
    });
    document.addEventListener('mouseup', () => {
        if (!isResizing) return;
        isResizing = false; document.body.style.cursor = ''; document.body.style.userSelect = '';
    });

    /* ── MULTI-TERMINAL IN WORKSPACE ───────────── */
    let wtNext = 2;
    const wtTerms = new Map(); // id → { term, fitAddon, socket }

    function createWsTerminal(id) {
        // Panel div
        const panel = document.createElement('div');
        panel.className = 'ws-term-panel'; panel.id = `wt-${id}`;
        document.getElementById('ws-term-panels').appendChild(panel);

        // Tab button
        const tabEl = document.createElement('div');
        tabEl.className = 'ws-mini-tab'; tabEl.dataset.wtid = `wt-${id}`;
        tabEl.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="ws-mini-tab-icon"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg><span>bash ${id}</span><button class="ws-mini-tab-close" title="Close">×</button>`;
        document.getElementById('ws-mini-tabs').appendChild(tabEl);

        // Terminal
        const term = new Terminal({
            cursorBlink: true,
            theme: { background: '#0d0f14', foreground: '#e2e8f0', cursor: '#38bdf8', selection: 'rgba(56,189,248,0.2)' },
            fontFamily: "'Consolas', 'JetBrains Mono', monospace", fontSize: 14, lineHeight: 1.25
        });
        const fitAddon = new FitAddon.FitAddon();
        term.loadAddon(fitAddon);

        const socket = io();
        const projectName = activeWorkspaceTab()?.projectName || '';
        let sess;
        try { sess = JSON.parse(localStorage.getItem('educode_session') || '{}'); } catch { sess = {}; }

        socket.on('connect', () => {
            socket.emit('start-terminal-session', { projectName: projectName, lang: '', userId: sess.userId });
        });
        socket.on('terminal-output', data => term.write(data));
        socket.on('disconnect', () => term.writeln('\r\n\x1b[31m[EduCode] Connection closed.\x1b[0m'));

        wtTerms.set(id, { term, fitAddon, socket, panel, tabEl });

        // Switch to new tab
        switchWsTab(`wt-${id}`);

        // Open terminal after panel is visible
        requestAnimationFrame(() => {
            setTimeout(() => { term.open(panel); term.onData(d => socket.emit('terminal-input', d)); fitAddon.fit(); term.focus(); }, 40);
        });

        // Tab click
        tabEl.addEventListener('click', e => {
            if (!e.target.classList.contains('ws-mini-tab-close')) switchWsTab(`wt-${id}`);
        });
        tabEl.querySelector('.ws-mini-tab-close').addEventListener('click', e => {
            e.stopPropagation(); closeWsTab(id);
        });
    }

    function switchWsTab(wtId) {
        document.querySelectorAll('.ws-mini-tab').forEach(t => t.classList.toggle('active', t.dataset.wtid === wtId));
        document.querySelectorAll('.ws-term-panel').forEach(p => p.classList.toggle('active', p.id === wtId));
        // Fit active terminal
        const idNum = parseInt(wtId.replace('wt-',''));
        if (wtTerms.has(idNum)) {
            setTimeout(() => { wtTerms.get(idNum).fitAddon.fit(); wtTerms.get(idNum).term.focus(); }, 30);
        } else if (wtId === 'wt-1') {
            window.dispatchEvent(new Event('resize'));
        }
    }

    function closeWsTab(id) {
        const t = wtTerms.get(id); if (!t) return;
        try { t.socket.disconnect(); } catch {} try { t.term.dispose(); } catch {}
        t.panel.remove(); t.tabEl.remove(); wtTerms.delete(id);
        switchWsTab('wt-1');
    }

    document.getElementById('ws-mini-tabs').querySelector('[data-wtid="wt-1"]').addEventListener('click', () => switchWsTab('wt-1'));
    document.getElementById('btn-new-ws-term').addEventListener('click', () => { createWsTerminal(wtNext++); });
    document.addEventListener('keydown', e => {
        if ((e.ctrlKey||e.metaKey) && e.shiftKey && (e.key==='`'||e.key==='~')) { e.preventDefault(); createWsTerminal(wtNext++); }
    });

    /* ── Resize: fit first terminal ─────────────── */
    window.addEventListener('resize', () => {
        // wt-1 fitAddon is managed by script_workspace.js
        // additional terminals:
        wtTerms.forEach(t => {
            if (document.getElementById(t.panel.id)?.classList.contains('active')) t.fitAddon.fit();
        });
    });

})();
