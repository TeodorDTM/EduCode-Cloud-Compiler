let session = null;

const DEFAULTS = {
    editor_font_size: 15,
    editor_theme: 'vs-dark',
    tab_size: 4,
    word_wrap: 'on',
    autosave_interval: 5000
};

let currentSettings = { ...DEFAULTS };
let saveTimer = null;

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
    try {
        const res  = await fetch(`/api/settings/${session.userId}`, { headers: getAuthHeaders() });
        const data = await res.json();
        if (data.success && data.settings) {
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
    setActive('theme-group', String(s.editor_theme));
    // Also check all secondary theme buttons
    document.querySelectorAll('[data-group="theme-group"]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.value === String(s.editor_theme));
    });
    setActive('tab-group', String(s.tab_size));
    setActive('wrap-group', String(s.word_wrap));
    setActive('autosave-group', String(s.autosave_interval));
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
        scheduleSave();
    });

    // All theme buttons (both #theme-group and data-group="theme-group")
    function handleThemeBtnClick(btn) {
        // Deactivate ALL theme buttons across all groups
        document.getElementById('theme-group').querySelectorAll('.btn-option').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('[data-group="theme-group"]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentSettings.editor_theme = btn.dataset.value;
        scheduleSave();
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
                scheduleSave();
            });
        });
    });

    // Reset to default
    document.getElementById('btn-reset').addEventListener('click', () => {
        currentSettings = { ...DEFAULTS };
        applyToUI(currentSettings);
        scheduleSave();
        showStatus('⟳ Reset to defaults', 'success');
    });
}

// ─── AUTO-SAVE ─────────────────────────────────────
function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => doSave(), 800); // save 800ms after last change
}

async function doSave() {
    localStorage.setItem('educode_editor_settings', JSON.stringify(currentSettings));
    const badge = document.getElementById('autosave-badge');
    if (badge) { badge.classList.add('visible'); setTimeout(() => badge.classList.remove('visible'), 2000); }

    try {
        const res = await fetch(`/api/settings/${session.userId}`, {
            method: 'PUT', headers: getAuthHeaders(),
            body: JSON.stringify(currentSettings)
        });
        const data = await res.json();
        if (!data.success) console.warn('[Settings] Server sync failed:', data.error);
    } catch(e) { console.warn('[Settings] No server connection:', e.message); }
}

function showStatus(msg, type) {
    const el = document.getElementById('save-status');
    if (!el) return;
    el.textContent = msg; el.className = `save-status ${type}`;
    setTimeout(() => { el.textContent = ''; el.className = 'save-status'; }, 3000);
}

function saveSession(data) { localStorage.setItem('educode_session', JSON.stringify(data)); }
