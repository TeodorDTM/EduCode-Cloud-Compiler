let allProjects = [];
let session = null;
let selectedLanguage = 'all';
let selectedSort = 'newest';
let previewObserver;
const previewCache = new Map();
const previewQueue = [];
let activePreviews = 0;
let projectsLoaded = false;

window.addEventListener('DOMContentLoaded', () => {
    session = requireAuth();
    if (!session) return;
    document.getElementById('greeting-name').textContent = getDisplayName();
    fetchProjects();
    initSearch();
    initSortMenu();
    initHomeBackdrop();
    initModal();
});

function initHomeBackdrop() {
    const grid = document.querySelector('.home-backdrop .home-grid-layer');
    const divider = document.querySelector('.library-heading');
    const main = document.querySelector('.home-main');
    let frame = 0;
    const align = () => {
        const border = parseFloat(getComputedStyle(divider).borderBottomWidth) || 0;
        const offset = divider.getBoundingClientRect().bottom - border - grid.getBoundingClientRect().top;
        grid.style.setProperty('--home-grid-y', `${offset}px`);
    };
    const schedule = () => {
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; align(); });
    };
    align();
    main.addEventListener('scroll', schedule, { passive:true });
    window.addEventListener('resize', schedule);
    if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(schedule);
        document.querySelectorAll('.top-nav, .home-main, .home-heading, .library-heading')
            .forEach(element => observer.observe(element));
    }
}

// ─── FETCH ─────────────────────────────────────────
async function fetchProjects() {
    const grid = document.getElementById('projects-grid');
    grid.innerHTML = '<div class="loading-projects">Loading projects...</div>';
    try {
        const res = await fetch('/api/projects', {headers:getAuthHeaders()});
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error('load');
        allProjects = data.projects || []; projectsLoaded = true; filterProjects();
    } catch {
        projectsLoaded = false;
        document.getElementById('no-results').style.display = 'none';
        document.getElementById('results-summary').textContent = '';
        grid.innerHTML = '<div class="empty-state"><h3>Your projects could not load</h3><p>Check your connection and try again.</p><button class="btn-outline" id="retry-projects">Try again</button></div>';
        grid.querySelector('button').addEventListener('click', fetchProjects);
    }
}

// ─── RENDER ────────────────────────────────────────
const langLabels = { python:'Python', cpp:'C++', c:'C' };
const langLogos = { python:'assets/py.png', cpp:'assets/cpp.png', c:'assets/c.png' };
const mainFiles = { python:'main.py', cpp:'main.cpp', c:'main.c' };

// Covers load only near the viewport, with at most three requests in flight.
// Keep snippets in page memory only; source code is never stored in localStorage.
function observePreviews() {
    previewObserver?.disconnect();
    previewQueue.splice(0);
    const covers = document.querySelectorAll('[data-preview-project]');
    function enqueue(cover) { previewQueue.push(cover); pumpPreviews(); }
    if (!('IntersectionObserver' in window)) { covers.forEach(enqueue); return; }
    previewObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) { previewObserver.unobserve(entry.target); enqueue(entry.target); }
        });
    }, { root: document.querySelector('.home-main'), rootMargin:'120px' });
    covers.forEach(cover => previewObserver.observe(cover));
}
function pumpPreviews() {
    while (activePreviews < 3 && previewQueue.length) {
        const cover = previewQueue.shift();
        if (!cover.isConnected) continue;
        activePreviews++;
        void loadCover(cover).finally(() => { activePreviews--; pumpPreviews(); });
    }
}
async function loadCover(cover) {
    const id = cover.dataset.previewProject;
    if (!previewCache.has(id)) previewCache.set(id, (async () => {
        try {
            const response = await fetch(`/api/projects/${encodeURIComponent(id)}/preview`, { headers:getAuthHeaders(), cache:'no-store', signal:AbortSignal.timeout(10000) });
            const data = await response.json();
            if (!response.ok || !data.success || typeof data.content !== 'string') throw new Error('preview');
            return data;
        } catch { return null; }
    })());
    const pending = previewCache.get(id);
    const data = await pending;
    if (!data && previewCache.get(id) === pending) previewCache.delete(id);
    if (!cover.isConnected) return;
    const content = cover.querySelector('.cover-content');
    if (!data || !data.content.trim()) {
        content.className = 'cover-content cover-note';
        content.textContent = data ? 'Your first line starts here.' : 'Open project to view code.';
        return;
    }
    content.className = 'cover-content cover-code';
    content.innerHTML = data.content.slice(0,4096).split(/\r?\n/).slice(0,14).map((line, i) =>
        `<span class="code-line"><span class="code-line-number">${i+1}</span>${highlightCode(line.slice(0,180)) || ' '}</span>`).join('');
}
function highlightCode(line) {
    // Tokenize original text, then escape every piece before adding our own spans.
    const pattern = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*$|#.*$|\b(?:def|class|return|import|from|for|while|if|else|elif|in|range|print|int|float|double|void|char|bool|const|auto|using|namespace|std|include|public|True|False|None)\b|\b\d+(?:\.\d+)?\b)/g;
    let result = '', cursor = 0;
    for (const match of line.matchAll(pattern)) {
        result += esc(line.slice(cursor,match.index));
        const value = match[0];
        const type = /^(#|\/\/)/.test(value) ? 'comment' : /^['"]/.test(value) ? 'string' : /^\d/.test(value) ? 'number' : 'keyword';
        result += `<span class="code-${type}">${esc(value)}</span>`;
        cursor = match.index + value.length;
    }
    return result + esc(line.slice(cursor));
}
function projectDate(value) {
    if (!value) return null;
    const date = new Date(value.includes('T') ? value : value.replace(' ','T') + 'Z');
    return Number.isNaN(date.getTime()) ? null : date;
}

function renderProjects(projects) {
    const grid     = document.getElementById('projects-grid');
    const noResults= document.getElementById('no-results');
    grid.innerHTML = '';
    document.getElementById('project-count').textContent = allProjects.length;
    document.getElementById('results-summary').textContent = `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}${projects.length !== allProjects.length ? ' of ' + allProjects.length : ''}`;

    if (!projects || !projects.length) {
        const query = document.getElementById('search-input').value.trim();
        previewObserver?.disconnect(); previewQueue.splice(0);
        if (query || selectedLanguage !== 'all') { noResults.style.display = 'flex'; }
        else {
            noResults.style.display = 'none';
            grid.innerHTML = `<div class="empty-state">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
                <h3>Great things start with a first project.</h3>
                <p>Create a Python, C++ or C project. Your workspace will be ready for you.</p>
                <button class="btn-primary" id="empty-new-project">+ New Project</button>
            </div>`;
            grid.querySelector('button').addEventListener('click', () => document.getElementById('btn-new-project').click());
        }
        return;
    }
    noResults.style.display = 'none';

    projects.forEach(project => {
        const card  = document.createElement('article');
        card.className = 'project-card';
        card.dataset.language = Object.hasOwn(langLabels, project.lang) ? project.lang : 'other';
        const languageLogo = Object.hasOwn(langLogos, project.lang)
            ? `<img class="language-logo" src="${langLogos[project.lang]}" alt="" width="28" height="28">` : '';
        const date = projectDate(project.created_at);
        const dateStr = date ? date.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}) : 'Date unavailable';
        const params = new URLSearchParams({lang:project.lang,name:project.title});
        if (project.path && mainFiles[project.lang]) params.set('file', `${project.path}/${mainFiles[project.lang]}`);
        const url = '/workspace';

        card.innerHTML = `
            <a class="project-open" href="${esc(url)}" aria-label="Open ${esc(project.title)}">
                <div class="project-cover" data-preview-project="${esc(project.id)}" aria-hidden="true">
                    <div class="cover-topline"><span class="cover-dots"><i></i><i></i><i></i></span><span>${esc(mainFiles[project.lang] || 'source file')}</span></div>
                    <div class="cover-content cover-placeholder"><span></span><span></span><span></span><span></span><span></span></div>
                </div>
                <div class="card-info">
                    <div class="card-title-row"><h3 title="${esc(project.title)}">${esc(project.title)}</h3><span class="card-open-arrow" aria-hidden="true">↗</span></div>
                    <div class="card-meta"><span class="lang-badge">${languageLogo}<span>${esc(langLabels[project.lang] || project.lang)}</span></span><span class="card-date" title="Created ${esc(dateStr)}">${esc(dateStr)}</span></div>
                </div>
            </a>
            <button class="card-delete-btn" title="Delete project" aria-label="Delete ${esc(project.title)}">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            </button>`;

        card.querySelector('.project-open').addEventListener('click',event=>{event.preventDefault();openWorkspace(params);});
        // ── Custom delete confirmation ───────────────
        card.querySelector('.card-delete-btn').addEventListener('click', async e => {
            e.stopPropagation();
            const ok = await showConfirm(
                'Delete Project',
                project.title,
                'This project will be removed from your project list.',
                'Delete'
            );
            if (!ok) return;
            try {
                const res  = await fetch(`/api/projects/${project.id}`, {
                    method: 'DELETE', headers: getAuthHeaders(), body: '{}'
                });
                const data = await res.json();
                if (data.success) { allProjects = allProjects.filter(p => p.id !== project.id); filterProjects(); }
                else showAlert('Delete failed: ' + data.error);
            } catch { showAlert('Server error.'); }
        });

        grid.appendChild(card);
    });
    observePreviews();
}

// ─── CUSTOM DIALOGS ────────────────────────────────
function showConfirm(title, itemName, msg, okLabel = 'Confirm') {
    return new Promise(resolve => {
        const ov = document.createElement('div');
        ov.style.cssText = `position:fixed;inset:0;background:rgba(0,0,0,0.65);backdrop-filter:blur(8px);z-index:9999;display:flex;align-items:center;justify-content:center;`;
        ov.innerHTML = `<div style="width:340px;background:#121317;border:1.5px solid rgba(255,255,255,0.20);border-radius:18px;padding:28px;font-family:Inter,sans-serif;color:#fff;">
            <div style="display:flex;justify-content:center;margin-bottom:14px;">
                <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            </div>
            <p style="margin:0 0 6px;font-size:16px;font-weight:600;text-align:center;">${esc(title)}</p>
            <p style="margin:0 0 4px;font-size:13px;font-weight:600;text-align:center;color:#e2e8f0;">"${esc(itemName)}"</p>
            <p style="margin:0 0 20px;font-size:12.5px;color:#6b7280;text-align:center;">${esc(msg)}</p>
            <div style="display:flex;justify-content:flex-end;gap:10px;">
                <button id="_dlg_no" style="background:transparent;border:1px solid rgba(255,255,255,0.14);color:#9ca3af;padding:8px 18px;border-radius:9px;cursor:pointer;font-family:inherit;font-size:13px;">Cancel</button>
                <button id="_dlg_yes" style="background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.35);color:#ef4444;padding:8px 18px;border-radius:9px;cursor:pointer;font-family:inherit;font-size:13px;font-weight:600;">${esc(okLabel)}</button>
            </div>
        </div>`;
        document.body.appendChild(ov);
        const cleanup = val => { ov.remove(); resolve(val); };
        ov.querySelector('#_dlg_no').addEventListener('click',  () => cleanup(false));
        ov.querySelector('#_dlg_yes').addEventListener('click', () => cleanup(true));
        ov.addEventListener('click', e => { if (e.target === ov) cleanup(false); });
        ov.querySelector('#_dlg_yes').focus();
    });
}

function showAlert(msg) {
    const ov = document.createElement('div');
    ov.style.cssText = `position:fixed;inset:0;background:rgba(0,0,0,0.65);backdrop-filter:blur(8px);z-index:9999;display:flex;align-items:center;justify-content:center;`;
    ov.innerHTML = `<div style="width:300px;background:#121317;border:1.5px solid rgba(255,255,255,0.14);border-radius:16px;padding:24px;font-family:Inter,sans-serif;color:#fff;text-align:center;">
        <p style="margin:0 0 16px;font-size:14px;">${esc(msg)}</p>
        <button id="_alert_ok" style="background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.3);color:#38bdf8;padding:8px 20px;border-radius:8px;cursor:pointer;font-family:inherit;">OK</button>
    </div>`;
    document.body.appendChild(ov);
    ov.querySelector('#_alert_ok').addEventListener('click', () => ov.remove());
    ov.addEventListener('click', e => { if (e.target === ov) ov.remove(); });
}

// ─── SEARCH ────────────────────────────────────────
function initSearch() {
    document.getElementById('search-input').addEventListener('input', filterProjects);
    document.querySelectorAll('[data-language]').forEach(button => button.addEventListener('click', () => {
        selectedLanguage = button.dataset.language;
        updateFilters(); filterProjects();
    }));
    document.getElementById('btn-clear-filters').addEventListener('click', () => {
        document.getElementById('search-input').value = ''; selectedLanguage = 'all'; updateFilters(); filterProjects();
        document.getElementById('search-input').focus();
    });
}
function updateFilters() {
    document.querySelectorAll('[data-language]').forEach(button => {
        const active = button.dataset.language === selectedLanguage;
        button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
    });
}
function filterProjects() {
    if (!projectsLoaded) return;
    const q = document.getElementById('search-input').value.trim().toLowerCase();
    const filtered = allProjects.filter(p => (selectedLanguage === 'all' || p.lang === selectedLanguage) &&
        (!q || `${p.title} ${p.lang} ${langLabels[p.lang] || ''}`.toLowerCase().includes(q)));
    filtered.sort(compareProjects);
    renderProjects(filtered);
}

const projectNameOrder = new Intl.Collator('en', { numeric:true, sensitivity:'base' });
function compareProjects(a, b) {
    const byName = projectNameOrder.compare(String(a.title), String(b.title));
    if (selectedSort === 'name') return byName;
    if (selectedSort === 'name-desc') return -byName;
    if (selectedSort === 'language' || selectedSort === 'language-desc') {
        const byLanguage = projectNameOrder.compare(langLabels[a.lang] || a.lang, langLabels[b.lang] || b.lang);
        return (selectedSort === 'language-desc' ? -byLanguage : byLanguage) || byName;
    }
    const aDate = projectDate(a.created_at)?.getTime();
    const bDate = projectDate(b.created_at)?.getTime();
    // Unknown dates always follow dated projects, regardless of direction.
    if (aDate == null || bDate == null) return aDate == null && bDate == null ? byName : aDate == null ? 1 : -1;
    return (selectedSort === 'oldest' ? 1 : -1) * (aDate - bDate) || byName;
}

function initSortMenu() {
    const trigger = document.getElementById('project-sort');
    const menu = document.getElementById('project-sort-menu');
    const label = document.getElementById('project-sort-value');
    const options = [...menu.querySelectorAll('[data-sort]')];
    const nativePopover = typeof menu.showPopover === 'function';

    function close(restoreFocus = false) {
        if (nativePopover && menu.matches(':popover-open')) menu.hidePopover();
        menu.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        if (restoreFocus) trigger.focus({ preventScroll:true });
    }
    function position() {
        const rect = trigger.getBoundingClientRect();
        const gap = 8, edge = 12;
        const below = window.innerHeight - rect.bottom - gap - edge;
        const above = rect.top - gap - edge;
        menu.style.maxHeight = `${Math.max(0, window.innerHeight - 2 * edge)}px`;
        const openBelow = menu.offsetHeight <= below || below >= above;
        menu.style.maxHeight = `${Math.max(0, openBelow ? below : above)}px`;
        menu.style.left = `${Math.max(edge, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - edge))}px`;
        menu.style.top = `${openBelow ? rect.bottom + gap : Math.max(edge, rect.top - menu.offsetHeight - gap)}px`;
    }
    function focusOption(option) {
        option.focus({ preventScroll:true });
        const row = option.getBoundingClientRect();
        const bounds = menu.getBoundingClientRect();
        // Scroll only the menu; the page and its anchored backdrop stay in place.
        if (row.top < bounds.top + 8) menu.scrollTop -= bounds.top + 8 - row.top;
        else if (row.bottom > bounds.bottom - 8) menu.scrollTop += row.bottom - bounds.bottom + 8;
    }
    function open(index = options.findIndex(option => option.dataset.sort === selectedSort)) {
        menu.hidden = false;
        if (nativePopover && !menu.matches(':popover-open')) menu.showPopover();
        position();
        trigger.setAttribute('aria-expanded', 'true');
        focusOption(options[index]);
    }
    trigger.addEventListener('click', () => menu.hidden ? open() : close(true));
    trigger.addEventListener('keydown', event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        open(event.key === 'ArrowDown' ? 0 : options.length - 1);
    });
    options.forEach(option => option.addEventListener('click', () => {
        selectedSort = option.dataset.sort;
        options.forEach(item => item.setAttribute('aria-checked', String(item === option)));
        label.textContent = option.querySelector('span').textContent;
        trigger.setAttribute('aria-label', `Sort projects: ${label.textContent}`);
        close(true);
        filterProjects();
    }));
    menu.addEventListener('keydown', event => {
        const index = options.indexOf(document.activeElement);
        let next;
        if (event.key === 'ArrowDown') next = (index + 1) % options.length;
        else if (event.key === 'ArrowUp') next = (index - 1 + options.length) % options.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = options.length - 1;
        else if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
        else if (event.key === 'Tab') { close(true); return; }
        else return;
        event.preventDefault(); focusOption(options[next]);
    });
    document.addEventListener('click', event => {
        if (!menu.hidden && !menu.contains(event.target) && !trigger.contains(event.target)) close();
    });
    document.addEventListener('focusin', event => {
        if (!menu.hidden && !menu.contains(event.target) && !trigger.contains(event.target)) close();
    });
    menu.addEventListener('toggle', event => {
        if (event.newState === 'closed') { menu.hidden = true; trigger.setAttribute('aria-expanded', 'false'); }
    });
    document.querySelector('.home-main').addEventListener('scroll', () => {
        if (!menu.hidden) close(menu.contains(document.activeElement));
    }, { passive:true });
    window.addEventListener('resize', () => {
        if (menu.hidden) return;
        position();
        if (options.includes(document.activeElement)) focusOption(document.activeElement);
    });
}

window.addEventListener('pageshow', event => { if (event.persisted && session) { previewCache.clear(); void fetchProjects(); } });

// ─── MODAL CREATE ──────────────────────────────────
function initModal() {
    const modal    = document.getElementById('modal-new-project');
    const btnOpen  = document.getElementById('btn-new-project');
    const btnCancel= document.getElementById('btn-cancel-modal');
    const form     = document.getElementById('form-new-project');
    const details  = document.getElementById('project-details');
    const destination = createProjectDestinationPicker(form);
    let creating = false;

    btnOpen.addEventListener('click', () => {
        modal.classList.add('active');
        document.getElementById('project-name').focus();
        document.getElementById('modal-error').textContent = '';
    });
    btnCancel.addEventListener('click', closeModal);
    modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });

    function closeModal() {
        if (creating) return;
        window.EduSelect?.enhance(document.getElementById('project-lang')).close();
        modal.classList.remove('active'); form.reset(); destination.reset(); document.getElementById('modal-error').textContent = ''; btnOpen.focus();
    }
    modal.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); closeModal(); }
        if (event.key !== 'Tab') return;
        const focusable = [...modal.querySelectorAll('input:not(:disabled),select:not(:disabled),button:not(:disabled)')].filter(element => element.getClientRects().length);
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });

    form.addEventListener('submit', async e => {
        e.preventDefault();
        if (creating) return;
        if (destination.isOpen) { document.getElementById('destination-use').focus(); return; }
        const name  = document.getElementById('project-name').value.trim();
        const lang  = document.getElementById('project-lang').value;
        const btn   = document.getElementById('btn-create-project');
        const errEl = document.getElementById('modal-error');
        errEl.textContent = '';

        if (!/^[a-zA-Z0-9_\-]+$/.test(name)) { errEl.textContent = 'Numele poate conține doar litere, cifre, _ sau -.'; return; }
        if (name.length > 80) { errEl.textContent = 'Numele proiectului poate avea maximum 80 de caractere.'; return; }
        const projectPath = `${destination.value.replace(/\/$/, '')}/${name}`;
        if (allProjects.some(p => (p.path || `/home/student/workspace/${p.title}`).toLowerCase() === projectPath.toLowerCase())) { errEl.textContent = 'Ai deja un proiect cu acest nume în folderul ales.'; return; }

        btn.textContent = 'Creating...'; btn.disabled = true;
        creating = true;
        details.disabled = true;
        btnCancel.disabled = true;
        let navigated = false;
        try {
            const res  = await fetch('/api/projects', {
                method: 'POST', headers: getAuthHeaders(),
                body: JSON.stringify({ name, lang, destination:destination.value })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                const file = data.filePath || `${data.project?.path || projectPath}/${mainFiles[lang]}`;
                openWorkspace(new URLSearchParams({lang,name,file}));
                navigated = true;
            } else { errEl.textContent = data.error || 'Eroare la creare.'; }
        } catch { errEl.textContent = 'Eroare de conexiune.'; }
        finally {
            if (!navigated) { creating = false; details.disabled = false; btnCancel.disabled = false; btn.textContent = 'Create Project'; btn.disabled = false; }
        }
    });
}

function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
