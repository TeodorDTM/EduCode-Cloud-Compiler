// Folder chooser confined to the authenticated user's Linux container.
window.createProjectDestinationPicker = function (form) {
    const defaultPath = '/home/student/workspace';
    const get = id => form.querySelector('#' + id);
    const trigger = get('btn-project-destination'), panel = get('project-destination-picker');
    const current = get('destination-current-path'), list = get('destination-folders');
    const status = get('destination-status'), use = get('destination-use'), up = get('destination-up');
    const home = get('destination-home'), newFolder = get('destination-new-folder');
    const createRow = get('destination-create-row'), folderName = get('destination-folder-name');
    const create = get('destination-create-confirm'), cancelCreate = get('destination-create-cancel');
    const name = get('project-name'), hint = get('project-path-hint');
    let selected = defaultPath, candidate = defaultPath, request, creating = false;
    const join = (path, child) => `${path.replace(/\/$/, '')}/${child}`;
    function refresh() {
        get('project-destination-value').textContent = selected;
        hint.textContent = name.value.trim() ? `${join(selected, name.value.trim())}/` : 'A new folder will be created here.';
    }
    function close(focus = true) {
        request?.abort();
        createRow.hidden = true;
        panel.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        if (focus) trigger.focus({preventScroll:true});
    }
    function breadcrumbs(path) {
        current.replaceChildren();
        let accumulated = '';
        for (const [index, part] of ['/', ...path.split('/').filter(Boolean)].entries()) {
            const target = index ? (accumulated += '/' + part) : '/';
            const button = document.createElement('button');
            button.type = 'button'; button.textContent = part; button.title = target;
            if (target === path) button.setAttribute('aria-current', 'location');
            button.addEventListener('click', () => void browse(target));
            if (index) { const separator = document.createElement('span'); separator.textContent = '›'; separator.setAttribute('aria-hidden','true'); current.append(separator); }
            current.append(button);
        }
    }
    async function browse(path) {
        if (creating || typeof path !== 'string' || !path.startsWith('/') || path.split('/').includes('..')) return;
        request?.abort();
        const active = new AbortController(); request = active;
        candidate = path;
        createRow.hidden = true; folderName.value = '';
        breadcrumbs(path);
        up.disabled = path === '/'; home.disabled = false;
        use.disabled = newFolder.disabled = true;
        list.replaceChildren(); list.setAttribute('aria-busy', 'true');
        status.textContent = 'Loading folders…';
        try {
            const response = await fetch('/api/projects/destinations', {method:'POST',body:JSON.stringify({path}),headers:getAuthHeaders(), signal:active.signal});
            const data = await response.json();
            if (!response.ok || !data.success || !Array.isArray(data.directories)) throw new Error(data.error || 'Could not load folders.');
            if (active.signal.aborted) return;
            for (const folder of data.directories) {
                if (typeof folder.name !== 'string' || /[/\\\x00-\x1f\x7f]/.test(folder.name) || folder.name === '.' || folder.name === '..') continue;
                const button = document.createElement('button');
                button.type = 'button'; button.className = 'destination-folder';
                const icon = document.createElement('span'); icon.className = 'destination-folder-icon'; icon.setAttribute('aria-hidden','true');
                const label = document.createElement('span'); label.textContent = folder.name;
                const arrow = document.createElement('span'); arrow.className = 'destination-folder-arrow'; arrow.textContent = '›'; arrow.setAttribute('aria-hidden','true');
                button.append(icon, label, arrow);
                button.addEventListener('click', () => { void browse(join(path, folder.name)); up.focus({preventScroll:true}); });
                list.append(button);
            }
            use.disabled = newFolder.disabled = data.writable === false;
            status.textContent = data.writable === false ? 'Read-only folder. Choose a writable location to create your project.'
                : list.children.length ? 'Open a folder, or use this location.' : 'No subfolders. You can use this location.';
        } catch (error) {
            if (active.signal.aborted) return;
            status.textContent = error.message || 'Could not load folders.';
            const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'btn-outline'; retry.textContent = 'Try again';
            retry.addEventListener('click', () => void browse(path)); list.append(retry);
        } finally { if (request === active) list.setAttribute('aria-busy', 'false'); }
    }
    async function makeFolder() {
        if (creating) return;
        const value = folderName.value.trim();
        if (!value || value === '.' || value === '..' || /[/\\\x00-\x1f\x7f]/.test(value)) {
            status.textContent = 'Enter a folder name without slashes.'; folderName.focus(); return;
        }
        const active = request, parent = candidate;
        creating = true;
        const buttons = [...panel.querySelectorAll('button')];
        const previous = buttons.map(button => button.disabled);
        buttons.forEach(button => button.disabled = true); folderName.disabled = true;
        status.textContent = 'Creating folder…';
        let createdPath;
        try {
            const response = await fetch('/api/projects/destinations/folders', {method:'POST', headers:getAuthHeaders(), body:JSON.stringify({path:parent,name:value}), signal:active.signal});
            const data = await response.json();
            if (!response.ok || !data.success) throw new Error(data.error || 'Could not create folder.');
            createdPath = join(parent, value);
        } catch (error) { if (!active.signal.aborted) status.textContent = error.message || 'Could not create folder.'; }
        finally {
            creating = false; folderName.disabled = false;
            buttons.forEach((button, index) => button.disabled = previous[index]);
        }
        if (active.signal.aborted || panel.hidden) return;
        if (createdPath) { await browse(createdPath); if (!panel.hidden) use.focus({preventScroll:true}); }
        else folderName.focus();
    }
    trigger.addEventListener('click', () => {
        if (creating) return;
        if (!panel.hidden) { close(); return; }
        panel.hidden = false; trigger.setAttribute('aria-expanded', 'true');
        void browse(selected); home.focus({preventScroll:true});
    });
    up.addEventListener('click', () => { if (!up.disabled) void browse(candidate.slice(0, candidate.lastIndexOf('/')) || '/'); });
    home.addEventListener('click', () => void browse(defaultPath));
    newFolder.addEventListener('click', () => { createRow.hidden = false; folderName.focus(); });
    cancelCreate.addEventListener('click', () => { createRow.hidden = true; newFolder.focus(); });
    create.addEventListener('click', () => void makeFolder());
    folderName.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); void makeFolder(); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); createRow.hidden = true; newFolder.focus(); }
    });
    use.addEventListener('click', () => { if (use.disabled) return; selected = candidate; refresh(); close(); });
    get('destination-cancel').addEventListener('click', () => close());
    panel.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } });
    name.addEventListener('input', refresh);
    refresh();
    return {get value() {return selected;}, get isOpen() {return !panel.hidden;}, close,
        reset() {close(false); selected = candidate = defaultPath; refresh();}};
};
