let allProjects = [];
let session = null;

window.addEventListener('DOMContentLoaded', () => {
    session = requireAuth();
    if (!session) return;
    document.getElementById('greeting-name').textContent = getDisplayName();
    fetchProjects();
    initSearch();
    initModal();
});

// ─── FETCH ─────────────────────────────────────────
async function fetchProjects() {
    const grid = document.getElementById('projects-grid');
    grid.innerHTML = '<div class="loading-projects">Loading projects...</div>';
    try {
        const res = await fetch(`/api/projects/${session.userId}`);
        const data = await res.json();
        if (data.success) { allProjects = data.projects || []; renderProjects(allProjects); }
        else grid.innerHTML = '<p style="color:var(--text-muted)">Eroare la încărcarea proiectelor.</p>';
    } catch { grid.innerHTML = '<p style="color:var(--text-muted)">Nu s-a putut conecta la server.</p>'; }
}

// ─── RENDER ────────────────────────────────────────
const langColors = { python:'#3b82f6', cpp:'#6366f1', c:'#10b981' };
const langLabels = { python:'PY', cpp:'C++', c:'C' };

function renderProjects(projects) {
    const grid     = document.getElementById('projects-grid');
    const noResults= document.getElementById('no-results');
    grid.innerHTML = '';

    if (!projects || !projects.length) {
        const query = document.getElementById('search-input').value.trim();
        if (query) { noResults.style.display = 'flex'; }
        else {
            noResults.style.display = 'none';
            grid.innerHTML = `<div class="empty-state">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
                <p>No projects yet. Click <strong>+ New Project</strong> to get started.</p>
            </div>`;
        }
        return;
    }
    noResults.style.display = 'none';

    projects.forEach(project => {
        const card  = document.createElement('div');
        card.className = 'project-card';
        const color = langColors[project.lang] || '#4a4563';
        const dateStr = new Date(project.created_at).toLocaleDateString('ro-RO');

        card.innerHTML = `
            <div class="card-bg" style="background:linear-gradient(135deg,${color}22 0%,#111827 100%);"></div>
            <div class="card-lang-bar" style="background:${color};"></div>
            <div class="card-overlay">
                <div class="card-info"><h4>${esc(project.title)}</h4><span>${dateStr}</span></div>
                <div class="lang-badge" style="color:${color};border-color:${color}40;background:${color}15;">
                    ${langLabels[project.lang] || project.lang.toUpperCase()}
                </div>
            </div>
            <button class="card-delete-btn" title="Delete project">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            </button>`;

        card.addEventListener('click', e => {
            if (e.target.closest('.card-delete-btn')) return;
            window.location.href = `workspace.html?lang=${project.lang}&name=${encodeURIComponent(project.title)}`;
        });

        // ── Custom delete confirmation ───────────────
        card.querySelector('.card-delete-btn').addEventListener('click', async e => {
            e.stopPropagation();
            const ok = await showConfirm(
                'Delete Project',
                project.title,
                'All project files will be permanently deleted.',
                'Delete'
            );
            if (!ok) return;
            try {
                const res  = await fetch(`/api/projects/${project.id}`, {
                    method: 'DELETE', headers: getAuthHeaders()
                });
                const data = await res.json();
                if (data.success) { allProjects = allProjects.filter(p => p.id !== project.id); filterProjects(); }
                else showAlert('Delete failed: ' + data.error);
            } catch { showAlert('Server error.'); }
        });

        grid.appendChild(card);
    });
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
}
function filterProjects() {
    const q = document.getElementById('search-input').value.trim().toLowerCase();
    renderProjects(q ? allProjects.filter(p => p.title.toLowerCase().includes(q) || p.lang.toLowerCase().includes(q)) : allProjects);
}

// ─── MODAL CREATE ──────────────────────────────────
function initModal() {
    const modal    = document.getElementById('modal-new-project');
    const btnOpen  = document.getElementById('btn-new-project');
    const btnCancel= document.getElementById('btn-cancel-modal');
    const form     = document.getElementById('form-new-project');

    btnOpen.addEventListener('click', () => {
        modal.classList.add('active');
        document.getElementById('project-name').focus();
        document.getElementById('modal-error').textContent = '';
    });
    btnCancel.addEventListener('click', closeModal);
    modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });

    function closeModal() { modal.classList.remove('active'); form.reset(); document.getElementById('modal-error').textContent = ''; }

    form.addEventListener('submit', async e => {
        e.preventDefault();
        const name  = document.getElementById('project-name').value.trim();
        const lang  = document.getElementById('project-lang').value;
        const btn   = document.getElementById('btn-create-project');
        const errEl = document.getElementById('modal-error');
        errEl.textContent = '';

        if (!/^[a-zA-Z0-9_\-]+$/.test(name)) { errEl.textContent = 'Numele poate conține doar litere, cifre, _ sau -.'; return; }
        if (allProjects.some(p => p.title.toLowerCase() === name.toLowerCase())) { errEl.textContent = 'Ai deja un proiect cu acest nume.'; return; }

        btn.textContent = 'Creating...'; btn.disabled = true;
        try {
            const res  = await fetch('/api/projects', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, lang, userId: session.userId })
            });
            const data = await res.json();
            if (data.success) window.location.href = `workspace.html?lang=${lang}&name=${encodeURIComponent(name)}`;
            else { errEl.textContent = data.error || 'Eroare la creare.'; btn.textContent = 'Create Project'; btn.disabled = false; }
        } catch { errEl.textContent = 'Eroare de conexiune.'; btn.textContent = 'Create Project'; btn.disabled = false; }
    });
}

function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
