// ─── SESSION ──────────────────────────────────────────────────
const session = (function() {
    try { return JSON.parse(localStorage.getItem('educode_session')); } catch { return null; }
})();
if (!session || !session.token) { window.location.href = 'auth.html?action=login'; }

const urlParams   = new URLSearchParams(window.location.search);
const projectLang = urlParams.get('lang') || 'python';
const projectName = urlParams.get('name') || 'Untitled';
const userId      = session ? session.userId : 1;
const userEmail   = session ? (session.email || session.name || 'user') : 'user';

const editorSettings = (function() {
    try { return JSON.parse(localStorage.getItem('educode_editor_settings')) || {}; } catch { return {}; }
})();
const AUTOSAVE_INTERVAL = editorSettings.autosave_interval || 5000;

// ─── MONACO ───────────────────────────────────────────────────
require.config({ paths: { 'vs': 'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.39.0/min/vs' } });

require(['vs/editor/editor.main'], function () {
    (async function initEditor() {
        let initialCode = '';
        try {
            const res  = await fetch('/api/read', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ projectName, lang: projectLang, userId })
            });
            const data = await res.json();
            if (data.success && data.code && !data.code.includes('No such file')) initialCode = data.code;
        } catch (e) { console.error('[EduCode] Read error:', e); }

        // ── Snippets Python ─────────────────────────────────────
        monaco.languages.registerCompletionItemProvider('python', {
            provideCompletionItems(model, position) {
                const word  = model.getWordUntilPosition(position);
                const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
                return { suggestions: [
                    { label:'def',     kind:15, insertText:'def ${1:func_name}(${2:args}):\n\t${3:pass}',                   insertTextRules:4, range },
                    { label:'class',   kind:15, insertText:'class ${1:ClassName}:\n\tdef __init__(self, ${2:args}):\n\t\t${3:pass}', insertTextRules:4, range },
                    { label:'ifmain',  kind:15, insertText:'if __name__ == "__main__":\n\t${1:main()}',                    insertTextRules:4, range },
                    { label:'for',     kind:15, insertText:'for ${1:i} in range(${2:n}):\n\t${3:pass}',                    insertTextRules:4, range },
                    { label:'while',   kind:15, insertText:'while ${1:condition}:\n\t${2:pass}',                           insertTextRules:4, range },
                    { label:'print',   kind:1,  insertText:'print(${1:value})',                                             insertTextRules:4, range },
                    { label:'input',   kind:1,  insertText:'input("${1:prompt}: ")',                                        insertTextRules:4, range },
                    { label:'try',     kind:15, insertText:'try:\n\t${1:pass}\nexcept ${2:Exception} as e:\n\t${3:print(e)}', insertTextRules:4, range },
                    { label:'len',     kind:1,  insertText:'len(${1:obj})',                                                 insertTextRules:4, range },
                    { label:'sorted',  kind:1,  insertText:'sorted(${1:iterable})',                                         insertTextRules:4, range },
                    { label:'append',  kind:0,  insertText:'append(${1:item})',                                             insertTextRules:4, range },
                ] };
            }
        });

        // ── Snippets C++ ─────────────────────────────────────────
        monaco.languages.registerCompletionItemProvider('cpp', {
            provideCompletionItems(model, position) {
                const word  = model.getWordUntilPosition(position);
                const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
                return { suggestions: [
                    { label:'main',      kind:15, insertText:'int main() {\n\t${1:}\n\treturn 0;\n}',                         insertTextRules:4, range },
                    { label:'include',   kind:15, insertText:'#include <${1:iostream}>',                                       insertTextRules:4, range },
                    { label:'for',       kind:15, insertText:'for (int i = 0; i < ${1:n}; i++) {\n\t${2:}\n}',                insertTextRules:4, range },
                    { label:'forr',      kind:15, insertText:'for (auto& ${1:x} : ${2:vec}) {\n\t${3:}\n}',                   insertTextRules:4, range },
                    { label:'cout',      kind:15, insertText:'cout << ${1:value} << endl;',                                   insertTextRules:4, range },
                    { label:'cin',       kind:15, insertText:'cin >> ${1:variable};',                                         insertTextRules:4, range },
                    { label:'vector',    kind:6,  insertText:'vector<${1:int}> ${2:v};',                                      insertTextRules:4, range },
                    { label:'sort',      kind:1,  insertText:'sort(${1:v}.begin(), ${1:v}.end());',                           insertTextRules:4, range },
                    { label:'push_back', kind:0,  insertText:'push_back(${1:value});',                                        insertTextRules:4, range },
                ] };
            }
        });


        // ── Custom Monaco themes ───────────────────────────────────
        const CUSTOM_THEMES = {
            'monokai': {
                base:'vs-dark', inherit:true,
                rules:[
                    {token:'comment',   foreground:'75715e', fontStyle:'italic'},
                    {token:'string',    foreground:'e6db74'},
                    {token:'keyword',   foreground:'f92672', fontStyle:'bold'},
                    {token:'number',    foreground:'ae81ff'},
                    {token:'type',      foreground:'66d9ef', fontStyle:'italic'},
                    {token:'function',  foreground:'a6e22e'},
                    {token:'variable',  foreground:'f8f8f2'},
                    {token:'operator',  foreground:'f92672'},
                ],
                colors:{
                    'editor.background':'#272822','editor.foreground':'#f8f8f2',
                    'editorLineNumber.foreground':'#90908a',
                    'editor.lineHighlightBackground':'#3e3d32',
                    'editor.selectionBackground':'#49483e',
                    'editorCursor.foreground':'#f8f8f0',
                }
            },
            'github-dark': {
                base:'vs-dark', inherit:true,
                rules:[
                    {token:'comment',  foreground:'8b949e', fontStyle:'italic'},
                    {token:'string',   foreground:'a5d6ff'},
                    {token:'keyword',  foreground:'ff7b72', fontStyle:'bold'},
                    {token:'number',   foreground:'79c0ff'},
                    {token:'type',     foreground:'ffa657'},
                    {token:'function', foreground:'d2a8ff'},
                ],
                colors:{
                    'editor.background':'#0d1117','editor.foreground':'#c9d1d9',
                    'editorLineNumber.foreground':'#484f58',
                    'editor.lineHighlightBackground':'#161b22',
                    'editor.selectionBackground':'#264f78',
                    'editorCursor.foreground':'#58a6ff',
                }
            },
            'one-dark': {
                base:'vs-dark', inherit:true,
                rules:[
                    {token:'comment',  foreground:'5c6370', fontStyle:'italic'},
                    {token:'string',   foreground:'98c379'},
                    {token:'keyword',  foreground:'c678dd', fontStyle:'bold'},
                    {token:'number',   foreground:'d19a66'},
                    {token:'type',     foreground:'e5c07b'},
                    {token:'function', foreground:'61afef'},
                    {token:'variable', foreground:'e06c75'},
                ],
                colors:{
                    'editor.background':'#282c34','editor.foreground':'#abb2bf',
                    'editorLineNumber.foreground':'#4b5263',
                    'editor.lineHighlightBackground':'#2c313c',
                    'editor.selectionBackground':'#3e4451',
                    'editorCursor.foreground':'#528bff',
                }
            },
            'dracula': {
                base:'vs-dark', inherit:true,
                rules:[
                    {token:'comment',  foreground:'6272a4', fontStyle:'italic'},
                    {token:'string',   foreground:'f1fa8c'},
                    {token:'keyword',  foreground:'ff79c6', fontStyle:'bold'},
                    {token:'number',   foreground:'bd93f9'},
                    {token:'type',     foreground:'8be9fd', fontStyle:'italic'},
                    {token:'function', foreground:'50fa7b'},
                    {token:'variable', foreground:'f8f8f2'},
                    {token:'operator', foreground:'ff79c6'},
                ],
                colors:{
                    'editor.background':'#282a36','editor.foreground':'#f8f8f2',
                    'editorLineNumber.foreground':'#6272a4',
                    'editor.lineHighlightBackground':'#44475a',
                    'editor.selectionBackground':'#44475a',
                    'editorCursor.foreground':'#f8f8f0',
                }
            },
            'github-light': {
                base:'vs', inherit:true,
                rules:[
                    {token:'comment',  foreground:'6e7781', fontStyle:'italic'},
                    {token:'string',   foreground:'0a3069'},
                    {token:'keyword',  foreground:'cf222e', fontStyle:'bold'},
                    {token:'number',   foreground:'0550ae'},
                    {token:'type',     foreground:'953800'},
                    {token:'function', foreground:'8250df'},
                ],
                colors:{
                    'editor.background':'#ffffff','editor.foreground':'#24292f',
                    'editorLineNumber.foreground':'#8c959f',
                    'editor.lineHighlightBackground':'#f6f8fa',
                    'editor.selectionBackground':'#b6d7ff',
                    'editorCursor.foreground':'#24292f',
                }
            },
            'solarized-light': {
                base:'vs', inherit:true,
                rules:[
                    {token:'comment',  foreground:'93a1a1', fontStyle:'italic'},
                    {token:'string',   foreground:'2aa198'},
                    {token:'keyword',  foreground:'859900', fontStyle:'bold'},
                    {token:'number',   foreground:'d33682'},
                    {token:'type',     foreground:'b58900'},
                    {token:'function', foreground:'268bd2'},
                ],
                colors:{
                    'editor.background':'#fdf6e3','editor.foreground':'#657b83',
                    'editorLineNumber.foreground':'#93a1a1',
                    'editor.lineHighlightBackground':'#eee8d5',
                    'editor.selectionBackground':'#d3ebff',
                    'editorCursor.foreground':'#657b83',
                }
            },
        };
        Object.entries(CUSTOM_THEMES).forEach(([name, def]) =>
            monaco.editor.defineTheme(name, def)
        );

        // ── Creare editor ────────────────────────────────────────
        window.editor = monaco.editor.create(document.getElementById('monaco-editor'), {
            value: initialCode,
            language: projectLang,
            theme: editorSettings.editor_theme || 'vs-dark',
            automaticLayout: true,
            fontSize: editorSettings.editor_font_size || 15,
            fontFamily: "'JetBrains Mono', 'Consolas', 'Courier New', monospace",
            minimap: { enabled: true, scale: 1, renderCharacters: true, showSlider: 'mouseover' },
            wordWrap: editorSettings.word_wrap || 'on',
            tabSize: editorSettings.tab_size || 4,
            scrollBeyondLastLine: false,
            quickSuggestions: { other: true, comments: true, strings: true },
            snippetSuggestions: 'inline',
            formatOnPaste: true,
            autoIndent: 'full',
            bracketPairColorization: { enabled: true },
            renderLineHighlight: 'all',
            glyphMargin: true,   // needed for glyph margin error icons
            lineDecorationsWidth: 6,
        });
        window.monaco = monaco; // expose globally for error markers

        const tabLabel = document.getElementById('editor-tab-label');
        if (tabLabel) tabLabel.textContent = `${projectName}.${projectLang === 'python' ? 'py' : projectLang}`;

        // ── Autosave ─────────────────────────────────────────────
        let lastSavedCode = initialCode;
        setInterval(async () => {
            if (!window.editor) return;
            const currentCode = window.editor.getValue();
            if (currentCode === lastSavedCode) return;
            try {
                await fetch('/api/save', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ code: currentCode, lang: projectLang, projectName, userId })
                });
                lastSavedCode = currentCode;
            } catch (err) { console.error('[EduCode] Autosave error:', err); }
        }, AUTOSAVE_INTERVAL);

    })();
});

// ─── MONACO ERROR MARKERS ─────────────────────────────────────
function setEditorMarkers(output) {
    if (!window.editor || !window.monaco) return;
    const model    = window.editor.getModel();
    if (!model) return;
    const lc       = model.getLineCount();
    const markers  = [];
    const decors   = [];

    output.split('\n').forEach(line => {
        let m = line.match(/^[\w./\\-]+:(\d+):(\d+):\s*(error|warning):\s*(.+)/i);
        if (!m) m = line.match(/^[\w./\\-]+:(\d+):\s*(error|warning):\s*(.+)/i);
        if (!m) return;
        const hasCol = m.length === 5;
        const ln     = Math.min(parseInt(m[1]), lc);
        const col    = hasCol ? (parseInt(m[2]) || 1) : 1;
        const sev    = (hasCol ? m[3] : m[2]).toLowerCase();
        const msg    = (hasCol ? m[4] : m[3]).trim();
        if (ln < 1) return;

        const isErr = sev === 'error';
        markers.push({
            severity:        isErr ? window.monaco.MarkerSeverity.Error : window.monaco.MarkerSeverity.Warning,
            startLineNumber: ln, startColumn: col,
            endLineNumber:   ln, endColumn: model.getLineLength(ln) + 1,
            message:         msg, source: 'EduCode Debug'
        });

        // Background highlight decoration
        decors.push({
            range:   new window.monaco.Range(ln, 1, ln, model.getLineLength(ln) + 1),
            options: {
                isWholeLine:             true,
                className:               isErr ? 'ws-error-line-highlight' : 'ws-warning-line-highlight',
                glyphMarginClassName:    isErr ? 'ws-error-glyph'          : 'ws-warning-glyph',
                glyphMarginHoverMessage: { value: (isErr ? '🔴 Error' : '⚠️ Warning') + ': ' + msg },
                hoverMessage:            { value: '**' + (isErr ? 'Error' : 'Warning') + ':** ' + msg },
                overviewRuler:           { color: isErr ? '#ef4444' : '#f59e0b', position: 4 },
                minimap:                 { color: isErr ? '#ef4444' : '#f59e0b', position: 1 },
            }
        });
    });

    window.monaco.editor.setModelMarkers(model, 'educode', markers);
    // Replace previous decorations
    window._editorDecorations = window.editor.deltaDecorations(
        window._editorDecorations || [], decors
    );
}

function clearEditorMarkers() {
    if (!window.editor || !window.monaco) return;
    const model = window.editor.getModel();
    if (model) window.monaco.editor.setModelMarkers(model, 'educode', []);
    if (window._editorDecorations) {
        window._editorDecorations = window.editor.deltaDecorations(window._editorDecorations, []);
    }
}

// ─── DOM READY ─────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {

    // term-user-name is hidden in new HTML but kept for compat
    const termUser = document.getElementById('term-user-name');
    if (termUser) termUser.textContent = userEmail;

    const initials = ((session?.name || '').charAt(0) + (session?.prenume || '').charAt(0)).toUpperCase() || '?';
    document.querySelectorAll('.nav-avatar-text').forEach(el => el.textContent = initials);

    // ── Terminal (first terminal, wt-1) ──────────────────────────
    const term = new Terminal({
        cursorBlink: true,
        theme: {
            // SAME background as the panel — eliminates two-tone look
            background:  '#0d0f14',
            foreground:  '#e2e8f0',
            cursor:      '#38bdf8',
            selection:   'rgba(56,189,248,0.2)',
            black:       '#1a1c26', red:     '#f87171',
            green:       '#34d399', yellow:  '#fbbf24',
            blue:        '#60a5fa', magenta: '#a78bfa',
            cyan:        '#38bdf8', white:   '#e2e8f0',
        },
        fontFamily: "'JetBrains Mono', 'Consolas', monospace",
        fontSize:   14,
        lineHeight: 1.25,
        scrollback: 5000,
    });
    const fitAddon = new FitAddon.FitAddon();
    term.loadAddon(fitAddon);
    term.open(document.getElementById('terminal-container'));
    fitAddon.fit();
    // Expose globally so the panel toggle can trigger re-fit
    window._wsFitAddon = fitAddon;
    window.addEventListener('resize', () => {
        fitAddon.fit();
    });

    const socket = io();
    socket.on('connect', () => {
        socket.emit('start-terminal-session', { projectName, lang: projectLang, userId });
    });
    term.onData(data => socket.emit('terminal-input', data));
    socket.on('terminal-output', data => term.write(data));

    // ── Output panel ─────────────────────────────────────────────
    const outputContent = document.getElementById('output-content');
    let isProgramRunning = false;
    let currentInputLine = '';
    let inputSpan        = null;
    let runStderr        = '';   // collect stderr for Monaco markers

    function printToOutput(text, cls = 'normal') {
        const span = document.createElement('span');
        span.className = 'output-line ' + cls;
        span.textContent = text;
        if (inputSpan) outputContent.insertBefore(span, inputSpan);
        else outputContent.appendChild(span);
        outputContent.scrollTop = outputContent.scrollHeight;
    }

    function updateInputLine() {
        if (!inputSpan) {
            inputSpan = document.createElement('span');
            inputSpan.className = 'output-line input-echo';
            outputContent.appendChild(inputSpan);
        }
        inputSpan.textContent = currentInputLine + '█';
        outputContent.scrollTop = outputContent.scrollHeight;
    }

    function stripAnsiCodes(str) {
        return str.replace(/\x1B\[[0-9;]*[mGKHF]/g, '');
    }

    // ── Run ──────────────────────────────────────────────────────
    document.getElementById('btn-run').addEventListener('click', () => {
        if (!window.editor) return;
        clearEditorMarkers();
        runStderr = '';
        outputContent.innerHTML = '';
        printToOutput(`[EduCode] Running ${projectName} (${projectLang})...\n\n`, 'system-msg');
        isProgramRunning = true;
        currentInputLine = '';
        updateInputLine();
        outputContent.focus();
        socket.emit('run-code-interactive', {
            code: window.editor.getValue(),
            lang: projectLang,
            projectName,
            userId
        });
    });

    socket.on('run-output', data => {
        if (data.type === 'stderr') runStderr += data.text;
        printToOutput(stripAnsiCodes(data.text), data.type === 'stderr' ? 'error' : 'normal');
    });

    socket.on('run-finished', () => {
        isProgramRunning = false;
        if (inputSpan) { inputSpan.textContent = currentInputLine; inputSpan = null; }
        printToOutput('\n\n>> Execution finished.\n', 'system-msg');
        // Set Monaco markers from compilation/runtime errors
        if (runStderr.trim()) {
            setEditorMarkers(runStderr);
            runStderr = '';
        }
    });

    outputContent.addEventListener('keydown', e => {
        if (!isProgramRunning) return;
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault(); currentInputLine += e.key; updateInputLine();
        } else if (e.key === 'Backspace') {
            e.preventDefault(); currentInputLine = currentInputLine.slice(0, -1); updateInputLine();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (inputSpan) inputSpan.textContent = currentInputLine + '\n';
            socket.emit('run-input', currentInputLine);
            currentInputLine = ''; inputSpan = null; updateInputLine();
        }
    });

    outputContent.addEventListener('paste', e => {
        if (!isProgramRunning) return;
        e.preventDefault();
        const lines = ((e.clipboardData || window.clipboardData).getData('text')).split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
            currentInputLine += lines[i];
            if (i < lines.length - 1) {
                if (inputSpan) inputSpan.textContent = currentInputLine + '\n';
                socket.emit('run-input', currentInputLine);
                currentInputLine = ''; inputSpan = null; updateInputLine();
            }
        }
        updateInputLine();
    });

    // ── Debug (with Monaco error markers) ───────────────────────
    document.getElementById('btn-debug').addEventListener('click', async () => {
        if (!window.editor) return;
        const debugStatus = document.getElementById('debug-status');
        debugStatus.style.display = 'flex';
        debugStatus.className     = 'debug-status checking';
        debugStatus.innerHTML     = '<svg class="spin-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg> Checking...';
        clearEditorMarkers();

        // Switch to output tab to show errors
        document.getElementById('ptab-output')?.click();

        try {
            const res  = await fetch('/api/debug', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code: window.editor.getValue(), lang: projectLang, projectName, userId })
            });
            const data = await res.json();

            if (data.errorCount === 0) {
                debugStatus.className = 'debug-status success';
                debugStatus.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg> No errors';
                setTimeout(() => { debugStatus.style.display = 'none'; }, 4000);
            } else {
                debugStatus.className = 'debug-status error';
                debugStatus.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg> ${data.errorCount} error(s)`;
                printToOutput(`\n[Debug] ${data.errorCount} syntax error(s) found:\n`, 'system-msg');
                printToOutput(stripAnsiCodes(data.output) + '\n', 'error');
                // ── Highlight errors in Monaco editor ──
                setEditorMarkers(data.output);
            }
        } catch {
            debugStatus.className = 'debug-status error';
            debugStatus.innerHTML = 'Server error';
        }
    });

    // ── Upload File ──────────────────────────────────────────────
    const modalFileUpload = document.getElementById('modal-file-upload');
    const btnCancelUpload = document.getElementById('btn-cancel-upload');
    const dropZone        = document.getElementById('drop-zone');
    const fileInput       = document.getElementById('file-input');
    const uploadStatus    = document.getElementById('upload-status');

    document.getElementById('btn-add-file').addEventListener('click', () => {
        modalFileUpload.classList.add('active');
        uploadStatus.textContent = '';
        uploadStatus.style.color = '';
    });
    btnCancelUpload.addEventListener('click', () => modalFileUpload.classList.remove('active'));
    modalFileUpload.addEventListener('click', e => {
        if (e.target === modalFileUpload) modalFileUpload.classList.remove('active');
    });
    dropZone.addEventListener('click',    () => fileInput.click());
    dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone.addEventListener('dragleave',() => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', e => {
        e.preventDefault(); dropZone.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) handleFileUpload(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener('change', e => {
        if (e.target.files.length > 0) handleFileUpload(e.target.files[0]);
    });

    async function handleFileUpload(file) {
        // Increased limit from 2MB to 150MB
        const MAX_SIZE = 150 * 1024 * 1024;
        if (file.size > MAX_SIZE) {
            uploadStatus.textContent = 'File too large (max 150MB).';
            uploadStatus.style.color = '#ef4444';
            return;
        }

        uploadStatus.textContent = `Uploading "${file.name}" (${formatFileSize(file.size)})...`;
        uploadStatus.style.color = '#a1a1aa';

        const reader = new FileReader();
        reader.onload = async (e) => {
            const base64     = e.target.result.split(',')[1];
            const targetPath = `/home/student/workspace/${projectName}`;
            try {
                const res  = await fetch('/api/fs/upload', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ userId, targetPath, fileContentBase64: base64, fileName: file.name })
                });
                const data = await res.json();
                if (data.success) {
                    uploadStatus.textContent = `✓ "${file.name}" uploaded successfully.`;
                    uploadStatus.style.color = '#10b981';
                    setTimeout(() => modalFileUpload.classList.remove('active'), 2000);
                } else {
                    uploadStatus.textContent = 'Upload failed: ' + (data.error || 'unknown error');
                    uploadStatus.style.color = '#ef4444';
                }
            } catch {
                uploadStatus.textContent = 'Server connection error.';
                uploadStatus.style.color = '#ef4444';
            }
        };
        reader.onerror = () => {
            uploadStatus.textContent = 'Could not read file.';
            uploadStatus.style.color = '#ef4444';
        };
        reader.readAsDataURL(file);
    }

    function formatFileSize(bytes) {
        if (bytes < 1024)       return bytes + ' B';
        if (bytes < 1048576)    return (bytes / 1024).toFixed(1) + ' KB';
        return (bytes / 1048576).toFixed(1) + ' MB';
    }
});