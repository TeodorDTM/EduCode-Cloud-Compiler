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
    const fittedHeight = height => Math.max(80, Math.min(height, Math.max(80,center.clientHeight - 130)));
    let panelVisible   = true;

    // ↓ = visible (click to hide)
    // ↑ = hidden  (click to show)
    function setPanelVisible(vis) {
        panelVisible = vis;
        if (vis) {
            bottomPanel.style.height = fittedHeight(PANEL_H) + 'px';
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

    handle.setAttribute('role','separator');
    handle.setAttribute('aria-label','Resize terminal panel');
    handle.setAttribute('aria-orientation','horizontal');
    handle.tabIndex=0;
    handle.style.touchAction='none';
    handle.addEventListener('pointerdown', e => {
        if(e.button!==0)return;
        e.preventDefault();handle.setPointerCapture(e.pointerId);
        isResizing = true; startY = e.clientY; startH = bottomPanel.offsetHeight;
        document.body.style.cursor = 'row-resize'; document.body.style.userSelect = 'none';
    });
    handle.addEventListener('pointermove', e => {
        if (!isResizing) return;
        const newH = fittedHeight(startH + startY - e.clientY);
        bottomPanel.style.height = newH + 'px';
        panelVisible = newH > 50;
        chevron.setAttribute('points', panelVisible ? '6 9 12 15 18 9' : '18 15 12 9 6 15');
        if (window._wsFitAddon) window._wsFitAddon.fit();
        window.dispatchEvent(new Event('resize'));
    });
    const finishResize = () => {
        if (!isResizing) return;
        isResizing = false; document.body.style.cursor = ''; document.body.style.userSelect = '';
    };
    handle.addEventListener('pointerup',finishResize);
    handle.addEventListener('pointercancel',finishResize);
    handle.addEventListener('lostpointercapture',finishResize);
    handle.addEventListener('keydown', e=>{
        if(!['ArrowUp','ArrowDown'].includes(e.key))return;
        e.preventDefault();const previous=bottomPanel.offsetHeight;setPanelVisible(true);
        bottomPanel.style.height=fittedHeight(previous+(e.key==='ArrowUp'?20:-20))+'px';
        window.dispatchEvent(new Event('resize'));
    });
    new ResizeObserver(()=>{
        if(panelVisible && !matchMedia('(max-width:700px), (max-width:1000px) and (max-height:500px)').matches) {
            const height=fittedHeight(bottomPanel.offsetHeight);
            if(Math.abs(height-bottomPanel.offsetHeight)>1)bottomPanel.style.height=height+'px';
        }
    }).observe(center);

})();
