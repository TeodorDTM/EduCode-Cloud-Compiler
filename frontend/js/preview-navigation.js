/* Shared, keyboard-accessible navigation for read-only file previews. */
function createPreviewNavigation(toolbar, viewport, signal, saved = {}) {
    const controls = document.createElement('div'); controls.className = 'ws-preview-controls';
    controls.setAttribute('role', 'toolbar'); controls.setAttribute('aria-label', 'Preview navigation');
    toolbar.append(controls);
    viewport.tabIndex = 0;
    viewport.setAttribute('aria-label', 'File preview; use plus and minus to zoom');
    const state = Object.assign(saved, {
        scale:Number.isFinite(saved.scale) ? Math.max(0.1, Math.min(5, saved.scale)) : 1,
        rotation:[0,90,180,270].includes(saved.rotation) ? saved.rotation : 0,
        mode:['fit','width','manual'].includes(saved.mode) ? saved.mode : 'fit'
    });
    let size = {width:800, height:1100}, draw = () => {}, rotateButton, ready = false, restorePosition = true;
    const zoomButtons = [];
    function button(text, title, action) {
        const el = document.createElement('button'); el.type = 'button'; el.textContent = text;
        el.title = title; el.setAttribute('aria-label', title); el.onclick = action; controls.append(el); return el;
    }
    const minus = button('−', 'Zoom out', () => zoom(state.scale / 1.25));
    const percent = document.createElement('select'); percent.setAttribute('aria-label', 'Zoom level');
    for (const value of [10,25,50,75,100,125,150,200,300,400,500]) percent.add(new Option(`${value}%`, value));
    percent.onchange = () => zoom(Number(percent.value) / 100); controls.append(percent);
    const plus = button('+', 'Zoom in', () => zoom(state.scale * 1.25));
    const actual = button('100%', 'Actual size', () => zoom(1));
    const fitButton = button('Fit', 'Fit to view', () => { fit('fit'); viewport.scrollTo(0,0); });
    const widthButton = button('Width', 'Fit to width', () => { fit('width'); viewport.scrollTo(0,0); });
    zoomButtons.push(minus, plus, actual, fitButton, widthButton, percent);
    zoomButtons.forEach(el => el.disabled = true);
    const zoomPicker = window.EduSelect?.enhance(percent, {signal, compact:true});
    const host = viewport.parentElement;
    if (host.requestFullscreen) {
        const fullscreen = button('⛶', 'Toggle fullscreen', async () => {
            try { if (document.fullscreenElement === host) await document.exitFullscreen(); else await host.requestFullscreen(); }
            catch { fullscreen.disabled = true; }
        });
    }
    let drag;
    viewport.addEventListener('pointerdown', e => {
        if (e.button !== 0 || !e.target.matches('canvas, img')) return;
        e.preventDefault(); viewport.focus(); viewport.setPointerCapture(e.pointerId);
        drag = {x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};
        viewport.classList.add('ws-preview-dragging');
    }, {signal});
    viewport.addEventListener('pointermove', e => {
        if (!drag) return;
        viewport.scrollLeft = drag.left + drag.x - e.clientX; viewport.scrollTop = drag.top + drag.y - e.clientY;
    }, {signal});
    const endDrag = () => { drag = null; viewport.classList.remove('ws-preview-dragging'); };
    viewport.addEventListener('pointerup', endDrag, {signal});
    viewport.addEventListener('pointercancel', endDrag, {signal});
    viewport.addEventListener('lostpointercapture', endDrag, {signal});
    function update() {
        if (!ready || signal.aborted) return;
        const value = String(Math.round(state.scale * 100));
        percent.querySelector('[data-custom]')?.remove();
        if (![...percent.options].some(option => option.value === value)) {
            const custom = new Option(`${value}%`, value); custom.dataset.custom = ''; percent.add(custom);
        }
        percent.value = value;
        zoomPicker?.sync();
        minus.disabled = state.scale <= 0.1; plus.disabled = state.scale >= 5;
        draw(state);
    }
    function zoom(scale, clientX, clientY) {
        if (!ready || signal.aborted) return;
        const bounds = viewport.getBoundingClientRect();
        const x = clientX == null ? viewport.clientWidth / 2 : clientX - bounds.left;
        const y = clientY == null ? viewport.clientHeight / 2 : clientY - bounds.top;
        const old = state.scale;
        const contentWidth = (state.rotation % 180 ? size.height : size.width) * old;
        const leftGap = Math.max(20, (viewport.clientWidth - contentWidth) / 2);
        const pointX = (viewport.scrollLeft + x - leftGap) / old;
        const pointY = (viewport.scrollTop + y - 20) / old;
        state.mode = 'manual'; state.scale = Math.max(0.1, Math.min(5, scale)); update();
        const newWidth = (state.rotation % 180 ? size.height : size.width) * state.scale;
        viewport.scrollLeft = pointX * state.scale + Math.max(20, (viewport.clientWidth - newWidth) / 2) - x;
        viewport.scrollTop = pointY * state.scale + 20 - y;
    }
    function fit(mode = state.mode) {
        state.mode = mode;
        if (mode === 'manual') return update();
        const rotated = state.rotation % 180 !== 0;
        const width = rotated ? size.height : size.width, height = rotated ? size.width : size.height;
        state.scale = Math.max(0.1, Math.min(5, (viewport.clientWidth - 40) / width,
            mode === 'fit' ? (viewport.clientHeight - 40) / height : 5));
        update();
    }
    function rotate() { state.rotation = (state.rotation + 90) % 360; fit(); viewport.scrollTo(0,0); }
    host.addEventListener('keydown', e => {
        if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.altKey || !ready) return;
        if (e.key === '+' || e.key === '=') { e.preventDefault(); zoom(state.scale * 1.25); }
        if (e.key === '-') { e.preventDefault(); zoom(state.scale / 1.25); }
        if (e.key === '0') { e.preventDefault(); zoom(1); }
    }, {signal});
    host.addEventListener('wheel', e => {
        if ((!e.ctrlKey && !e.metaKey) || !e.deltaY || !ready) return;
        e.preventDefault();
        const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.clientHeight : 1);
        zoom(state.scale * Math.exp(-Math.max(-150, Math.min(150, delta)) * 0.002), e.clientX, e.clientY);
    }, {passive:false, capture:true, signal});
    viewport.addEventListener('scroll', () => { if (!restorePosition) { state.left = viewport.scrollLeft; state.top = viewport.scrollTop; } }, {passive:true, signal});
    const observer = new ResizeObserver(() => { if (state.mode !== 'manual') fit(); });
    observer.observe(viewport); signal.addEventListener('abort', () => {
        if (!restorePosition) { state.left = viewport.scrollLeft; state.top = viewport.scrollTop; }
        observer.disconnect();
    }, {once:true});
    return {
        state, button, controls, zoom,
        suspend() { ready = false; zoomButtons.forEach(el => el.disabled = true); },
        configure(dimensions, render, canRotate = false) {
            size = dimensions; draw = render;
            ready = true; zoomButtons.forEach(el => el.disabled = false);
            if (canRotate && !rotateButton) rotateButton = button('↻', 'Rotate clockwise', rotate);
            fit();
            if (restorePosition) {
                viewport.scrollLeft = Number(state.left) || 0; viewport.scrollTop = Number(state.top) || 0;
                restorePosition = false;
            }
        }
    };
}

let previewPdfLibrary;
async function renderPdfPreview(buffer, content, navigation, signal, fileName, saved = {}) {
    const pdfjs = await (previewPdfLibrary ||= import('../vendor/pdfjs/pdf.min.mjs').catch(e => { previewPdfLibrary = null; throw e; }));
    if (signal.aborted) return;
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', document.baseURI).href;
    const base = new URL('vendor/pdfjs/', document.baseURI).href;
    const task = pdfjs.getDocument({data:buffer.slice(0), cMapUrl:base+'cmaps/', cMapPacked:true,
        standardFontDataUrl:base+'standard_fonts/', wasmUrl:base+'wasm/', isEvalSupported:false});
    let renderTask, version = 0;
    const destroy = () => task.destroy().catch(() => {});
    const dispose = () => { version++; renderTask?.cancel(); void destroy(); };
    signal.addEventListener('abort', dispose, {once:true});
    const passwordRequired = new Promise((_,reject) => {
        task.onPassword = () => { reject(Error('This PDF requires a password. Download the original to open it in a PDF reader.')); void destroy(); };
    });
    const pdf = await Promise.race([task.promise, passwordRequired]);
    if (signal.aborted) return;
    const stage = document.createElement('div'); stage.className = 'ws-preview-stage';
    const status = document.createElement('div'); status.className = 'ws-preview-message'; status.setAttribute('role','status');
    content.replaceChildren(status, stage);
    let pageNumber = Number(saved.page) || 1, pageVersion = 0;
    const previous = navigation.button('‹', 'Previous page', () => void loadPage(pageNumber - 1));
    const pageInput = document.createElement('input'); pageInput.type = 'number'; pageInput.min = 1; pageInput.max = pdf.numPages;
    pageInput.setAttribute('aria-label','Page number'); navigation.controls.append(pageInput);
    const total = document.createElement('span'); total.textContent = `/ ${pdf.numPages}`; navigation.controls.append(total);
    const next = navigation.button('›', 'Next page', () => void loadPage(pageNumber + 1));
    pageInput.onchange = () => void loadPage(Number(pageInput.value));
    pageInput.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); pageInput.blur(); } };
    content.addEventListener('keydown', e => {
        if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
        if (['PageDown','PageUp','Home','End'].includes(e.key)) {
            e.preventDefault(); void loadPage(e.key === 'Home' ? 1 : e.key === 'End' ? pdf.numPages : pageNumber + (e.key === 'PageDown' ? 1 : -1));
        }
    }, {signal});
    async function loadPage(number, initial = false) {
        const current = ++pageVersion;
        version++; navigation.suspend();
        pageNumber = Math.max(1, Math.min(pdf.numPages, Math.trunc(number) || 1));
        saved.page = pageNumber;
        pageInput.value = pageNumber; previous.disabled = pageNumber === 1; next.disabled = pageNumber === pdf.numPages;
        renderTask?.cancel(); status.textContent = 'Rendering page…';
        try {
            const page = await pdf.getPage(pageNumber);
            if (signal.aborted || current !== pageVersion) return;
            const dimensions = page.getViewport({scale:1});
            navigation.configure(dimensions, async ({scale, rotation}) => {
                const request = ++version; renderTask?.cancel();
                const view = page.getViewport({scale, rotation:(page.rotate + rotation) % 360});
                const canvas = document.createElement('canvas');
                canvas.setAttribute('role','img'); canvas.setAttribute('aria-label',`${fileName}, page ${pageNumber} of ${pdf.numPages}`);
                // Bound raster memory for unusually large pages and high zoom levels.
                const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(16000000 / (view.width * view.height)));
                canvas.width = Math.max(1, Math.floor(view.width * density)); canvas.height = Math.max(1, Math.floor(view.height * density));
                canvas.style.width = `${view.width}px`; canvas.style.height = `${view.height}px`;
                stage.replaceChildren(canvas); status.textContent = 'Rendering page…';
                renderTask = page.render({canvasContext:canvas.getContext('2d'), viewport:view, transform:[density,0,0,density,0,0]});
                try {
                    await renderTask.promise;
                    if (!signal.aborted && request === version) status.textContent = '';
                } catch(e) {
                    if (!signal.aborted && request === version && e.name !== 'RenderingCancelledException') status.textContent = 'Could not render this page: ' + e.message;
                }
            }, true);
            if (!initial) content.scrollTo(0, 0);
        } catch(e) { if (!signal.aborted && current === pageVersion) status.textContent = 'Could not load page: ' + e.message; }
    }
    await loadPage(pageNumber, true);
}
