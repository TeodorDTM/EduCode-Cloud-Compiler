/* One independent set of shells per project, shared by that project's file tabs. */
(function (root) {
    const DEFAULT_PATH = '/home/student/workspace';
    function projectContext(tab, projects = []) {
        if (!tab?.filePath) return {path:DEFAULT_PATH, label:'Workspace'};
        const file = tab.filePath;
        const matches = projects.map(project => ({path:(project.path || `${DEFAULT_PATH}/${project.title}`).replace(/\/$/, ''), label:project.title}))
            .filter(project => file.startsWith(project.path + '/')).sort((a,b) => b.path.length-a.path.length);
        if (matches.length) return matches[0];
        if (file.startsWith(DEFAULT_PATH + '/')) {
            const parts = file.slice(DEFAULT_PATH.length + 1).split('/');
            if (parts.length > 1) return {path:`${DEFAULT_PATH}/${parts[0]}`, label:parts[0]};
        }
        const path = file.slice(0,file.lastIndexOf('/')) || '/';
        return {path, label:path.split('/').pop() || '/'};
    }
    root.EduProjectTerminals = {projectContext};
    if (typeof module !== 'undefined') module.exports = root.EduProjectTerminals;
    if (typeof document === 'undefined') return;

    const groups = new Map();
    let activeGroup = null;
    const tabs = document.getElementById('ws-mini-tabs'), panels = document.getElementById('ws-term-panels');
    const newButton = document.getElementById('btn-new-ws-term'), projectLabel = document.getElementById('ws-terminal-project');
    const user = getSession();
    if (!user?.userId) return;
    const storageKey = `educode_project_terminals_v1_${user.userId}`;
    let saved = {};
    try {
        const value = JSON.parse(sessionStorage.getItem(storageKey));
        if (value && typeof value === 'object' && !Array.isArray(value)) saved = value;
    } catch { /* Start with fresh shells. */ }
    function persist() {
        for (const [path, group] of groups) saved[path] = {active:group.active, next:group.next,
            shells:[...group.shells.values()].map(shell => ({id:shell.id, number:shell.number}))};
        try { sessionStorage.setItem(storageKey,JSON.stringify(saved)); } catch { /* Live sessions still work. */ }
    }
    function fitActive(focus = false) {
        const shell = activeGroup?.shells.get(activeGroup.active);
        if (!shell || !shell.panel.getClientRects().length) return;
        if (!shell.term.element) shell.term.open(shell.surface);
        shell.fit.fit();
        if (focus) shell.term.focus();
    }
    window._wsFitAddon = {fit:() => fitActive()};
    function showShell(group, id, focus = false) {
        group.active = id; activeGroup = group;
        for (const entry of groups.values()) for (const shell of entry.shells.values()) {
            const active = entry === group && shell.id === id;
            shell.tab.hidden = entry !== group;
            shell.tab.classList.toggle('active',active);
            shell.tab.setAttribute('aria-selected',String(active));
            shell.tab.tabIndex = active ? 0 : -1;
            shell.panel.classList.toggle('active',active);
        }
        projectLabel.textContent = group.label; projectLabel.title = group.path;
        tabs.setAttribute('aria-label',`Terminals for ${group.label}`);
        fitActive(focus); requestAnimationFrame(() => {if (activeGroup === group && group.active === id) fitActive();});
        persist();
    }
    function createShell(group, restored) {
        const id = restored?.id || crypto.randomUUID();
        const number = restored?.number || group.next++;
        group.next = Math.max(group.next,number+1);
        const panel = document.createElement('div'); panel.className = 'ws-term-panel'; panel.id = 'shell-'+id;
        panel.setAttribute('role','tabpanel'); panel.setAttribute('aria-label',`bash ${number} — ${group.label}`); panels.append(panel);
        const surface = document.createElement('div'); surface.className = 'terminal-container'; panel.append(surface);
        const tab = document.createElement('div'); tab.className = 'ws-mini-tab'; tab.setAttribute('role','tab'); tab.setAttribute('aria-controls',panel.id);
        tab.title = `${group.label} · ${group.path}`;
        tab.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="ws-mini-tab-icon" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><path d="M12 19h8"/></svg>';
        const label = document.createElement('span'); label.textContent = number === 1 ? 'bash' : `bash ${number}`;
        const close = document.createElement('button'); close.className = 'ws-mini-tab-close'; close.textContent = '×'; close.title = `Close ${label.textContent}`; close.setAttribute('aria-label',close.title);
        tab.append(label,close); tabs.append(tab);
        const term = new Terminal({cursorBlink:true,theme:{background:'#0d0f14',foreground:'#e2e8f0',cursor:'#38bdf8',selection:'rgba(56,189,248,0.2)'},
            fontFamily:"'JetBrains Mono', 'Consolas', monospace",fontSize:14,lineHeight:1.25,scrollback:5000});
        const fit = new FitAddon.FitAddon(); term.loadAddon(fit);
        const socket = io({autoConnect:false});
        const shell = {id,number,panel,surface,tab,term,fit,socket,seq:0,received:0,attached:false};
        group.shells.set(id,shell);
        term.onData(data => {if(shell.attached && socket.connected) socket.emit('terminal-input',data);});
        socket.on('connect', () => {
            tab.style.opacity = '1';
            term.write('', () => {
                const current = getSession();
                if (!group.shells.has(id) || !socket.connected) return;
                if (!current?.userId || String(current.userId) !== String(user.userId)) {term.writeln('\r\n[EduCode] Please sign in again.'); return;}
                socket.emit('start-terminal-session',{terminalId:id,projectPath:group.path,after:shell.seq});
            });
        });
        socket.on('terminal-resume',({gap,fresh}) => {
            if (gap || (fresh && shell.seq)) {term.reset(); shell.seq = shell.received = 0;}
            shell.attached = true;
        });
        socket.on('terminal-data',packet => {
            if (!group.shells.has(id) || packet.seq <= shell.received) return;
            shell.received = packet.seq; term.write(packet.data, () => {shell.seq = packet.seq;});
        });
        socket.on('terminal-output',data => term.write(data));
        socket.on('disconnect',() => {shell.attached = false; tab.style.opacity = '.55';});
        socket.on('terminal-detached',() => {socket.disconnect(); term.writeln('\r\n[EduCode] Terminal opened in another window.');});
        socket.on('terminal-ended',() => {shell.attached = false; term.writeln('\r\n[EduCode] Shell ended. Close this terminal or open a new one.');});
        socket.on('connect_error',() => {tab.style.opacity = '.55';});
        tab.addEventListener('click',event => {if(!event.target.closest('button')) showShell(group,id,true);});
        tab.addEventListener('keydown',event => {
            if(event.target!==tab) return;
            const ids=[...group.shells.keys()], index=ids.indexOf(id);
            if (event.key==='Enter' || event.key===' ') {event.preventDefault();showShell(group,id,true);}
            else if (event.key==='ArrowRight' || event.key==='ArrowLeft') {
                event.preventDefault(); const next=ids[(index+(event.key==='ArrowRight'?1:ids.length-1))%ids.length];
                showShell(group,next); group.shells.get(next).tab.focus();
            }
        });
        close.addEventListener('click',event => {
            event.stopPropagation();
            socket.emit('close-terminal-session',{terminalId:id});
            group.shells.delete(id); socket.disconnect(); term.dispose(); panel.remove(); tab.remove();
            if (!group.shells.size) createShell(group);
            else showShell(group,group.active===id ? group.shells.keys().next().value : group.active);
            persist();
        });
        showShell(group,id); socket.connect(); return shell;
    }
    function syncProject() {
        if (!workspace?.ready) return;
        const context = projectContext(activeWorkspaceTab(), workspace.projects);
        if (activeGroup?.path === context.path) return;
        let group = groups.get(context.path);
        if (!group) {
            group = {...context,shells:new Map(),next:1,active:null}; groups.set(group.path,group);
            const previous = saved[group.path];
            const restored = Array.isArray(previous?.shells) ? previous.shells.filter(s=>s && /^[\w-]{1,80}$/.test(s.id) && Number.isInteger(s.number) && s.number>0).slice(0,30) : [];
            for (const shell of restored) if(!group.shells.has(shell.id)) createShell(group,shell);
            if (!group.shells.size) createShell(group);
            if (group.shells.has(previous?.active)) group.active = previous.active;
        }
        showShell(group,group.active);
    }
    newButton.addEventListener('click',() => {if(activeGroup) {const shell=createShell(activeGroup);showShell(activeGroup,shell.id,true);}});
    document.addEventListener('keydown',event => {
        if((event.ctrlKey||event.metaKey) && event.shiftKey && ['`','~'].includes(event.key)) {event.preventDefault();newButton.click();}
    });
    window.addEventListener('workspace-ready',syncProject);
    window.addEventListener('workspace-active-file',syncProject);
    window.addEventListener('resize',() => fitActive());
    let fitFrame;
    new ResizeObserver(() => {
        cancelAnimationFrame(fitFrame);
        fitFrame=requestAnimationFrame(() => fitActive());
    }).observe(panels);
    window.addEventListener('educode-terminal-key',event=>{
        const shell=activeGroup?.shells.get(activeGroup.active);
        if(shell?.attached && shell.socket.connected && ['\t','\u001b','\u0003','\u001b[A','\u001b[B'].includes(event.detail)) {
            shell.socket.emit('terminal-input',event.detail);shell.term.focus();
        }
    });
    window.addEventListener('pagehide',() => {persist();for(const group of groups.values()) for(const shell of group.shells.values()) shell.socket.disconnect();});
    window.addEventListener('pageshow',event => {if(event.persisted) for(const group of groups.values()) for(const shell of group.shells.values()) shell.socket.connect();});
    syncProject();
})(typeof window !== 'undefined' ? window : globalThis);
