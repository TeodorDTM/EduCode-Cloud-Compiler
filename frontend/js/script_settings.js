let session = null;

const DEFAULTS = {
    editor_font_size: 15,
    editor_theme: 'vs-dark',
    tab_size: 4,
    word_wrap: 'on',
    autosave_interval: 5000
};

let currentSettings = { ...DEFAULTS };
let settingsRevision = 0;
let saveQueue = Promise.resolve();
let badgeTimer = null;

window.addEventListener('DOMContentLoaded', async () => {
    session = requireAuth();
    if (!session) return;

    // ── Apply from localStorage INSTANTLY (prevents flash of default values) ──
    const localRaw = localStorage.getItem('educode_editor_settings');
    if (localRaw) {
        try { currentSettings = { ...DEFAULTS, ...JSON.parse(localRaw) }; } catch {}
    }
    applyToUI(currentSettings);   // Render correct values BEFORE any async
    initControls();
    initSliderFill();

    // ── Then sync from server in background (silent update) ──
    syncFromServer();
});

async function syncFromServer() {
    const revision = settingsRevision;
    try {
        const res  = await fetch(`/api/settings/${session.userId}`, { headers: getAuthHeaders() });
        const data = await res.json();
        if (data.success && data.settings && revision === settingsRevision) {
            currentSettings = { ...DEFAULTS, ...data.settings };
            localStorage.setItem('educode_editor_settings', JSON.stringify(currentSettings));
            applyToUI(currentSettings);
        }
    } catch(e) { console.warn('[Settings] Server sync failed:', e.message); }
}

// ─── LOAD (handled in DOMContentLoaded + syncFromServer) ──

// ─── APPLY TO UI ───────────────────────────────────
function applyToUI(s) {
    const slider = document.getElementById('font-size');
    if (slider) {
        slider.value = s.editor_font_size;
        document.getElementById('font-size-display').textContent = `${s.editor_font_size}px`;
        updateSliderFill(slider);
    }
    window.EduEditorThemes?.preview(document.getElementById('theme-preview'), s.editor_theme);
    setActive('theme-group', String(s.editor_theme));
    // Also check all secondary theme buttons
    document.querySelectorAll('[data-group="theme-group"]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.value === String(s.editor_theme));
    });
    setActive('tab-group', String(s.tab_size));
    setActive('wrap-group', String(s.word_wrap));
    setActive('autosave-group', String(s.autosave_interval));
    document.getElementById('settings-preload-style')?.remove();
}

function setActive(groupId, value) {
    const group = document.getElementById(groupId);
    if (!group) return;
    group.querySelectorAll('.btn-option').forEach(btn =>
        btn.classList.toggle('active', btn.dataset.value === value)
    );
}

// ─── SLIDER FILL GRADIENT ──────────────────────────
function updateSliderFill(slider) {
    const min = parseFloat(slider.min) || 0;
    const max = parseFloat(slider.max) || 100;
    const val = parseFloat(slider.value);
    const pct = ((val - min) / (max - min) * 100).toFixed(1) + '%';
    slider.style.setProperty('--fill', pct);
}

function initSliderFill() {
    document.querySelectorAll('.range-slider').forEach(slider => {
        updateSliderFill(slider);
        slider.addEventListener('input', () => updateSliderFill(slider));
    });
}

// ─── INIT CONTROLS ─────────────────────────────────
function initControls() {
    // Font size slider
    const slider = document.getElementById('font-size');
    slider.addEventListener('input', () => {
        document.getElementById('font-size-display').textContent = `${slider.value}px`;
        currentSettings.editor_font_size = parseInt(slider.value);
        saveSettings();
    });

    // All theme buttons (both #theme-group and data-group="theme-group")
    function handleThemeBtnClick(btn) {
        // Deactivate ALL theme buttons across all groups
        document.getElementById('theme-group').querySelectorAll('.btn-option').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('[data-group="theme-group"]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentSettings.editor_theme = btn.dataset.value;
        window.EduEditorThemes?.preview(document.getElementById('theme-preview'), btn.dataset.value);
        saveSettings();
    }

    document.getElementById('theme-group').querySelectorAll('.btn-option').forEach(btn =>
        btn.addEventListener('click', () => handleThemeBtnClick(btn))
    );
    document.querySelectorAll('[data-group="theme-group"]').forEach(btn =>
        btn.addEventListener('click', () => handleThemeBtnClick(btn))
    );

    // Other groups
    [
        ['tab-group',      'tab_size',          true],
        ['wrap-group',     'word_wrap',          false],
        ['autosave-group', 'autosave_interval',  true],
    ].forEach(([groupId, key, isNum]) => {
        const group = document.getElementById(groupId);
        group.querySelectorAll('.btn-option').forEach(btn => {
            btn.addEventListener('click', () => {
                group.querySelectorAll('.btn-option').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                currentSettings[key] = isNum ? parseInt(btn.dataset.value) : btn.dataset.value;
                saveSettings();
            });
        });
    });

    // Reset to default
    document.getElementById('btn-reset').addEventListener('click', () => {
        currentSettings = { ...DEFAULTS };
        applyToUI(currentSettings);
        saveSettings();
    });
}

// ─── AUTO-SAVE ─────────────────────────────────────
function saveSettings() {
    const revision = ++settingsRevision;
    const snapshot = JSON.stringify(currentSettings);
    localStorage.setItem('educode_editor_settings', snapshot);
    clearTimeout(badgeTimer);
    document.getElementById('autosave-badge')?.classList.remove('visible');
    showStatus('Saving…', '');
    // Start without a debounce; serialize requests so rapid changes keep their order.
    saveQueue = saveQueue.then(() => doSave(snapshot, revision));
}

async function doSave(snapshot, revision) {
    try {
        const res = await fetch(`/api/settings/${session.userId}`, {
            method: 'PUT', headers: getAuthHeaders(),
            body: snapshot,
            keepalive: true
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Save failed');
        if (revision !== settingsRevision) return;
        showStatus('', '');
        const badge = document.getElementById('autosave-badge');
        if (badge) {
            badge.classList.add('visible');
            badgeTimer = setTimeout(() => badge.classList.remove('visible'), 2000);
        }
    } catch(e) {
        console.warn('[Settings] Server sync failed:', e.message);
        if (revision === settingsRevision) showStatus('Saved locally; server sync failed.', 'warning');
    }
}

let statusTimer = null;
function showStatus(msg, type) {
    const el = document.getElementById('save-status');
    if (!el) return;
    el.textContent = msg; el.className = `save-status ${type}`;
    clearTimeout(statusTimer);
    if (type === 'success') statusTimer = setTimeout(() => { el.textContent = ''; el.className = 'save-status'; }, 3000);
}
