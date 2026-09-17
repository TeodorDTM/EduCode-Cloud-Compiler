/* Preview elements never become editable Monaco models. */
let previewGeneration = 0;
let stopPreview = () => {};
let displayedPreviewTab = null;
async function showFilePreview(tab, force = false) {
    if (!force && tab && tab === displayedPreviewTab && !tab.model) return;
    const generation = ++previewGeneration;
    stopPreview();
    displayedPreviewTab = tab && !tab.model ? tab : null;
    const controller = new AbortController();
    let objectUrl, worker, media;
    stopPreview = () => {
        controller.abort(); worker?.terminate();
        if (media) { media.pause(); media.removeAttribute('src'); media.load(); }
        if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    const host = document.getElementById('ws-file-preview');
    host.replaceChildren(); host.hidden = !tab || !!tab.model;
    if (host.hidden) return;
    const toolbar = document.createElement('div'); toolbar.className = 'ws-preview-toolbar';
    tab.previewState ||= {};
    tab.previewState.view ||= {mode:['word','sheet'].includes(tab.kind) ? 'width' : 'fit'};
    const label = document.createElement('div'); label.className = 'ws-preview-file-info';
    const title = document.createElement('strong'); title.textContent = tab.fileName; title.title = tab.filePath;
    const detail = document.createElement('span');
    detail.textContent = `${tab.kind.toUpperCase()} · ${((tab.size || 0)/1024).toLocaleString(undefined,{maximumFractionDigits:1})} KB · Read-only`;
    label.append(title,detail);
    const download = document.createElement('button'); download.textContent = 'Download original';
    const content = document.createElement('div'); content.className = 'ws-preview-content';
    const refresh = document.createElement('button'); refresh.textContent = 'Reload'; refresh.title = 'Reload file from cloud';
    refresh.onclick = () => void showFilePreview(tab, true);
    toolbar.append(label, refresh, download); host.append(toolbar, content);
    const navigation = ['image','pdf','word','sheet','video'].includes(tab.kind)
        ? createPreviewNavigation(toolbar, content, controller.signal, tab.previewState.view ||= {}) : null;
    const footer = document.createElement('div'); footer.className = 'ws-preview-footer';
    footer.textContent = navigation ? 'Ctrl + scroll to zoom · + / − · 0 for actual size' : 'Original file stays unchanged';
    host.append(footer);
    const message = (text, retry = false) => {
        content.replaceChildren(); const box = document.createElement('div'); box.className = 'ws-preview-empty';
        const heading = document.createElement('strong'); heading.textContent = retry ? 'Preview unavailable' : 'File preview';
        const description = document.createElement('p'); description.textContent = text; box.append(heading,description);
        if (retry) { const button = document.createElement('button'); button.textContent = 'Try again'; button.onclick = () => void showFilePreview(tab,true); box.append(button); }
        content.append(box);
    };
    let bufferPromise;
    const getBuffer = () => bufferPromise ||= fetch('/api/fs/content', {
        method:'POST', headers:getAuthHeaders(), body:JSON.stringify({filePath:tab.filePath}), signal:controller.signal
    }).then(async response => {
        if (!response.ok) throw Error((await response.json()).error || 'Could not load file');
        return response.arrayBuffer();
    }).catch(error => { bufferPromise = null; throw error; });
    download.onclick = async () => {
        download.disabled = true;
        try {
            const buffer = await getBuffer();
            if (controller.signal.aborted) return;
            const url = URL.createObjectURL(new Blob([buffer], {type:'application/octet-stream'}));
            const a = document.createElement('a'); a.href = url; a.download = tab.fileName; a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (e) { if (!controller.signal.aborted) footer.textContent = 'Download failed: ' + e.message; }
        finally { download.disabled = false; }
    };
    if (tab.kind === 'binary' || ((tab.kind === 'word' || tab.kind === 'sheet') && tab.size > 20*1024*1024)) {
        message(tab.size > 20*1024*1024 ? 'This file is too large for a preview. Download the original to open it locally.' : 'No built-in preview for this format. Download the original to open it in a compatible app.');
        return;
    }
    content.textContent = 'Loading preview…';
    try {
        const buffer = await getBuffer();
        if (generation !== previewGeneration) return;
        const ext = tab.fileName.split('.').pop().toLowerCase();
        const types = {jpg:'image/jpeg',jpeg:'image/jpeg',svg:'image/svg+xml',ico:'image/x-icon',mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',oga:'audio/ogg',opus:'audio/ogg',mov:'video/quicktime',m4v:'video/mp4',ogv:'video/ogg',pdf:'application/pdf'};
        if (tab.kind === 'pdf') {
            footer.textContent += ' · Page Up / Down to change page';
            await renderPdfPreview(buffer, content, navigation, controller.signal, tab.fileName, tab.previewState);
        } else if (tab.kind === 'audio') {
            renderAudioPreview(buffer, {content, signal:controller.signal, fileName:tab.fileName,
                mimeType:types[ext] || `audio/${ext}`, viewState:tab.previewState.audio ||= {}});
            footer.textContent = 'Space to play / pause · Arrow keys to seek on the waveform';
        } else if (['image','video'].includes(tab.kind)) {
            objectUrl = URL.createObjectURL(new Blob([buffer], {type:types[ext] || `${tab.kind}/${ext}`}));
            const el = document.createElement(tab.kind === 'image' ? 'img' : tab.kind);
            if (tab.kind === 'image') el.alt = tab.fileName;
            else { media = el; el.controls = true; el.preload = 'metadata'; }
            el.onerror = () => { if (!controller.signal.aborted) message('Your browser cannot decode this format or the file is damaged. Download the original to open it locally.',true); };
            const stage = document.createElement('div'); stage.className = 'ws-preview-stage';
            stage.append(el); content.replaceChildren(stage);
            const ready = () => {
                if (controller.signal.aborted || !navigation) return;
                const width = el.naturalWidth || el.videoWidth || 800, height = el.naturalHeight || el.videoHeight || 600;
                el.classList.add('ws-preview-scaled-media');
                navigation.configure({width,height}, ({scale,rotation}) => {
                    const swapped = rotation % 180 !== 0;
                    stage.style.width = `${(swapped ? height : width) * scale}px`;
                    stage.style.height = `${(swapped ? width : height) * scale}px`;
                    el.style.width = `${width * scale}px`; el.style.height = `${height * scale}px`;
                    el.style.transform = `translate(-50%, -50%) rotate(${rotation}deg)`;
                }, tab.kind === 'image');
            };
            el.onload = ready; el.onloadedmetadata = ready; el.src = objectUrl;
        } else {
            const result = await new Promise((resolve,reject) => {
                worker = new Worker('js/file-preview-worker.js');
                const timer = setTimeout(() => { worker.terminate(); reject(Error('Preview timed out. Download the original to open it locally.')); },20000);
                controller.signal.addEventListener('abort', () => { clearTimeout(timer); reject(Error('Cancelled')); }, {once:true});
                worker.onmessage = ({data}) => { clearTimeout(timer); worker.terminate(); data.error ? reject(Error(data.error)) : resolve(data); };
                worker.onerror = () => { clearTimeout(timer); worker.terminate(); reject(Error('Could not load the Office preview.')); };
                worker.postMessage({kind:tab.kind, buffer:buffer.slice(0)});
            });
            if (generation !== previewGeneration) return;
            content.replaceChildren();
            if (result.html !== undefined) {
                await renderDocumentPreview(result.html, content, navigation, controller.signal);
                footer.textContent += ' · Word layout may differ';
            } else {
                const select = document.createElement('select'); select.setAttribute('aria-label','Worksheet');
                result.sheets.forEach((sheet,index) => select.add(new Option(sheet.name,index)));
                select.value = String(Math.max(0, Math.min(result.sheets.length - 1, Number(tab.previewState.sheet) || 0)));
                const table = document.createElement('table');
                const render = () => {
                    table.replaceChildren();
                    for (const row of result.sheets[select.value]?.rows || []) {
                        const tr = document.createElement('tr');
                        for (const value of row) { const td = document.createElement('td'); td.textContent = String(value); tr.append(td); }
                        table.append(tr);
                    }
                };
                const resize = () => navigation.configure({width:Math.max(1,table.offsetWidth),height:Math.max(1,table.offsetHeight)}, ({scale}) => { table.style.zoom = scale; });
                select.onchange = () => { tab.previewState.sheet = Number(select.value); table.style.zoom = 1; render(); resize(); content.scrollTo(0,0); };
                const note = document.createElement('p'); note.textContent = 'Preview: up to 50 sheets, 500 rows and 100 columns per sheet. Values only; formulas are not recalculated.';
                toolbar.append(select); content.append(table); footer.textContent = note.textContent + ' · Ctrl + scroll to zoom'; render(); resize();
                window.EduSelect?.enhance(select, {signal:controller.signal, compact:true});
            }
        }
    } catch (e) { if (generation === previewGeneration && !controller.signal.aborted) message(e.message,true); }
}
window.addEventListener('pagehide', () => { stopPreview(); displayedPreviewTab = null; });
