/* UI adapter for the single Monaco editor and its open-file models. */
let workspace, renderConflict;
function activeWorkspaceTab() { return workspace?.active; }
function rememberView() {
    if (workspace?.active && window.editor?.getModel()) workspace.active.viewState = window.editor.saveViewState();
}
function persistWorkspace() { if(!EduPrivacy.leaving){rememberView();workspace?.persist();} }
let draggedWorkspaceTab = null;
function clearTabDropIndicators(bar) {
    for (const tab of bar.children) tab.classList.remove('drop-before', 'drop-after');
}
function enableWorkspaceTabDragging(bar) {
    if (bar.dataset.reorderReady) return;
    bar.dataset.reorderReady = 'true';
    function dropTarget(event) {
        for (const target of bar.children) {
            const bounds = target.getBoundingClientRect();
            if (event.clientX < bounds.right) return {target, after:event.clientX > bounds.left + bounds.width / 2};
        }
        const last = bar.lastElementChild;
        return last ? {target:last, after:true} : null;
    }
    bar.addEventListener('dragover', event => {
        if (!workspace.tabs.has(draggedWorkspaceTab)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        clearTabDropIndicators(bar);
        const drop = dropTarget(event);
        if (drop && drop.target.dataset.tabId !== draggedWorkspaceTab) drop.target.classList.add(drop.after ? 'drop-after' : 'drop-before');
        const bounds = bar.getBoundingClientRect();
        if (event.clientX < bounds.left + 32) bar.scrollLeft -= 24;
        else if (event.clientX > bounds.right - 32) bar.scrollLeft += 24;
    });
    bar.addEventListener('dragleave', event => {
        if (!bar.contains(event.relatedTarget)) clearTabDropIndicators(bar);
    });
    bar.addEventListener('drop', event => {
        if (!workspace.tabs.has(draggedWorkspaceTab)) return;
        event.preventDefault();
        const id = draggedWorkspaceTab, drop = dropTarget(event);
        draggedWorkspaceTab = null;
        clearTabDropIndicators(bar);
        if (drop) workspace.moveTab(id, drop.target.dataset.tabId, drop.after);
        for (const tab of bar.children) tab.classList.remove('dragging');
    });
    bar.addEventListener('dragend', () => {
        draggedWorkspaceTab = null;
        clearTabDropIndicators(bar);
        for (const tab of bar.children) tab.classList.remove('dragging');
    });
}
function renderWorkspaceTabs() {
    const bar = document.getElementById('ws-editor-tabs');
    enableWorkspaceTabDragging(bar);
    draggedWorkspaceTab = null;
    const scrollLeft = bar.scrollLeft;
    bar.replaceChildren();
    for (const tab of workspace.tabs.values()) {
        window.buildDiagnostics?.track(tab);
        const el = document.createElement('div');
        el.className = 'ws-file-tab' + (tab.id === workspace.activeId ? ' active' : '');
        el.setAttribute('role', 'tab'); el.setAttribute('aria-selected', tab.id === workspace.activeId);
        el.dataset.tabId = tab.id;
        el.draggable = true;
        el.addEventListener('dragstart', event => {
            if (event.target.closest('button')) { event.preventDefault(); return; }
            draggedWorkspaceTab = tab.id;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', tab.id);
            el.classList.add('dragging');
        });
        el.tabIndex = 0; el.title = tab.filePath + (tab.error ? '\n' + tab.error : '');
        const dot = document.createElement('span'); dot.className = 'ws-tab-dot';
        dot.style.background = {python:'#3b82f6', cpp:'#8b5cf6', c:'#10b981'}[tab.language] || '#94a3b8';
        const label = document.createElement('span'); label.className = 'ws-tab-name';
        label.textContent = `${tab.fileName}${tab.projectName ? ' [' + tab.projectName + ']' : ''}`;
        const modified = document.createElement('span'); modified.className = 'ws-tab-modified';
        modified.textContent = tab.conflict ? '⚠' : tab.dirty ? '●' : '';
        if(tab.conflict || tab.dirty)modified.setAttribute('aria-label',tab.conflict?'Conflict':'Nesalvat');
        const close = document.createElement('button'); close.className = 'ws-file-close'; close.textContent = '×';
        close.draggable = false;
        close.title = `Close ${tab.fileName}`; close.setAttribute('aria-label', close.title);
        close.onclick = e => { e.stopPropagation(); closeWorkspaceTab(tab); };
        el.onclick = () => activateWorkspaceTab(tab.id);
        el.onkeydown = e => { if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); activateWorkspaceTab(tab.id); } };
        el.append(dot, label, modified, close); bar.appendChild(el);
    }
    bar.scrollLeft = scrollLeft;
    const tab = workspace.active;
    document.getElementById('bc-project').textContent = tab?.projectName || 'Workspace';
    document.getElementById('bc-file').textContent = tab?.fileName || '';
    document.getElementById('status-lang').textContent = tab ? (tab.model ? tab.language : tab.kind) : '';
    const status=document.getElementById('status-autosave');
    const text=EduConflict.status(workspace,tab);
    if(status.textContent!==text)status.textContent=text;
    status.title=text;
    status.classList.toggle('pending',!!(tab?.dirty || tab?.error || tab?.conflict || workspace.storageError));
    status.closest('.ws-statusbar').classList.toggle('has-unsaved',status.classList.contains('pending'));
    const runnable = !!tab?.model && /\.(py|cpp|c)$/.test(tab.fileName);
    for (const id of ['btn-run','btn-debug']) {
        const control=document.getElementById(id);
        control.disabled=!runnable || control.getAttribute('aria-busy')==='true';
    }
    document.getElementById('btn-add-file').disabled = !tab;
    document.getElementById('ws-empty').hidden = !!tab;
    document.getElementById('monaco-editor').style.display = tab?.model ? '' : 'none';
    renderConflict?.();
}
function activateWorkspaceTab(id) {
    const previous = workspace.active;
    rememberView();
    workspace.activeId = workspace.tabs.has(id) ? id : null;
    const tab = workspace.active;
    void showFilePreview(tab);
    if (!tab?.model) document.getElementById('status-pos').textContent = '';
    window.editor.setModel(tab?.model || null);
    if (tab?.viewState) window.editor.restoreViewState(tab.viewState);
    renderWorkspaceTabs(); persistWorkspace();
    if (previous && previous !== tab) void workspace.auto(previous);
    if(workspace.ready)void workspace.check(tab);
    if (workspace.ready) window.dispatchEvent(new Event('workspace-active-file'));
    const el = document.querySelector('.ws-file-tab.active');
    if (el) {
        const bar = el.parentElement, bounds = el.getBoundingClientRect(), viewport = bar.getBoundingClientRect();
        const delta = bounds.left < viewport.left ? bounds.left - viewport.left : Math.max(0, bounds.right - viewport.right);
        if (delta) bar.scrollTo({left:bar.scrollLeft + delta, behavior:'smooth'});
    }
}
async function closeWorkspaceTab(tab) {
    const ids = [...workspace.tabs.keys()], index = ids.indexOf(tab.id);
    if (!await workspace.close(tab)) {
        activateWorkspaceTab(tab.id); return;
    }
    activateWorkspaceTab(workspace.activeId === tab.id ? (ids[index + 1] || ids[index - 1]) : workspace.activeId);
}
async function initWorkspace() {
    async function request(endpoint, body) {
        const controller=new AbortController();
        const timer=setTimeout(()=>controller.abort(),45000);
        try {
            const response=await fetch(endpoint,{method:'POST',headers:getAuthHeaders(),signal:controller.signal,
                body:JSON.stringify({...body,userId:session.userId})});
            const data=await response.json();
            if (!response.ok || !data.success)throw Object.assign(Error(data.error || 'Fișier indisponibil.'),{code:data.code || 'FAILED'});
            return data;
        } catch(e) {
            if(e.code && typeof e.code==='string')throw e;
            throw Error('Conexiune întreruptă. Reîncercăm în curând.');
        } finally {clearTimeout(timer);}
    }
    workspace = new EduWorkspace.WorkspaceState({
        storage:EduPrivacy.storage, userId:session.userId,
        read:async filePath => request('/api/fs/inspect', {filePath}),
        sample:path=>request('/api/fs/transfers/sample',{path}),
        probe:filePath=>request('/api/fs/version',{filePath}),
        write:(filePath,content,baseVersion)=>request('/api/fs/write',{filePath,content,baseVersion}),
        createModel:(info, content) => {
            const model = monaco.editor.createModel(content, info.language, monaco.Uri.file(info.filePath));
            model.updateOptions({tabSize:editorSettings.tab_size || 4}); return model;
        },
        changed:() => renderWorkspaceTabs()
    });
    renderConflict=EduConflict.controls(workspace,document,window.editor,monaco);
    await setupPrivateDrafts(workspace);
    await workspace.restore();
    EduPrivacy.register(workspaceExit(workspace));
    try {
        const pending=EduPrivacy.storage.getItem('synq-open');
        EduPrivacy.storage.removeItem('synq-open');
        const request = EduWorkspace.openRequest(pending || window.location.search);
        if (request) workspace.activeId = (await workspace.open(request.filePath)).id;
        history.replaceState(null, '', 'workspace');
    } catch (e) { await EduDialog.alert('Could not open file: ' + e.message); }
    // Resolve the owning project before starting shells, including nested/custom paths.
    workspace.projects = [];
    try {
        const response = await fetch('/api/projects', {headers:getAuthHeaders()});
        const data = await response.json();
        if (response.ok && data.success && Array.isArray(data.projects)) workspace.projects = data.projects;
        for (const project of workspace.projects) {
            const link = document.createElement('a');
            link.textContent = project.title;
            const params = new URLSearchParams({name:project.title, lang:project.lang});
            const main = {python:'main.py', cpp:'main.cpp', c:'main.c'}[project.lang];
            if (project.path && main) params.set('file', `${project.path}/${main}`);
            link.href='/workspace';
            link.addEventListener('click',e=>{
                e.preventDefault();
                if(!workspace.ready)return;
                const request=EduWorkspace.openRequest(params);
                void workspace.open(request.filePath).then(tab=>activateWorkspaceTab(tab.id))
                    .catch(()=>EduDialog.alert('Fișier indisponibil.'));
            });
            if (project.path) link.title = project.path;
            document.getElementById('ws-project-list').appendChild(link);
        }
    } catch { /* File tabs remain available while project listing is unavailable. */ }
    activateWorkspaceTab(workspace.activeId);
    workspace.ready = true;
    window.dispatchEvent(new Event('workspace-ready'));
    window.editor.onDidChangeCursorPosition(e => {
        document.getElementById('status-pos').textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}`;
    });
    document.getElementById('status-indent').textContent = `Spaces: ${editorSettings.tab_size || 4}`;
    let next=0;
    function autosave(){
        const tabs=[...workspace.tabs.values()].filter(t=>t.dirty && !t.conflict && t.retryAt<=Date.now());
        if(tabs.length && !tabs.some(t=>t.saving))void workspace.auto(tabs[next++ % tabs.length]);
    }
    setInterval(autosave,Math.max(2000,Number(AUTOSAVE_INTERVAL)||5000));
    function refresh(){
        renderConflict();
        if(document.visibilityState==='visible')void workspace.check(workspace.active);
    }
    setInterval(refresh,30000);
    window.addEventListener('online',refresh);
    window.addEventListener('focus',refresh);
    window.addEventListener('pagehide', persistWorkspace);
    window.addEventListener('beforeunload', e => {
        if(EduPrivacy.leaving)return;
        persistWorkspace();
        if ([...workspace.tabs.values()].some(t => t.dirty || t.saving || t.conflict)) { e.preventDefault(); e.returnValue = ''; }
    });
    document.addEventListener('visibilitychange', () => {
        persistWorkspace();
        if (document.visibilityState === 'hidden') autosave(); else refresh();
    });
    document.addEventListener('keydown', e => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void workspace.save(workspace.active); }
    });

}
