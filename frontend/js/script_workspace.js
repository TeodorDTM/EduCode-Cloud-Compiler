// ─── SESSION ──────────────────────────────────────────────────
const session = requireAuth();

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
        EduCodeCompletion.register(monaco);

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

        // ── Custom Monaco themes ───────────────────────────────────
        EduEditorThemes.register(monaco);

        // ── Creare editor ────────────────────────────────────────
        window.editor = monaco.editor.create(document.getElementById('monaco-editor'), {
            model: null,
            theme: EduEditorThemes.resolve(editorSettings.editor_theme),
            automaticLayout: true,
            mouseWheelZoom: true,
            fontSize: editorSettings.editor_font_size || 15,
            fontFamily: "'JetBrains Mono', 'Consolas', 'Courier New', monospace",
            minimap: { enabled: true, scale: 1, renderCharacters: true, showSlider: 'mouseover' },
            wordWrap: editorSettings.word_wrap || 'on',
            tabSize: editorSettings.tab_size || 4,
            scrollBeyondLastLine: false,
            quickSuggestions: { other: true, comments: false, strings: false },
            quickSuggestionsDelay: 80,
            tabCompletion: 'off',
            acceptSuggestionOnEnter: 'off',
            acceptSuggestionOnCommitCharacter: false,
            suggestSelection: 'first',
            suggest: { snippetsPreventQuickSuggestions: false, localityBonus: true },
            snippetSuggestions: 'inline',
            formatOnPaste: true,
            autoIndent: 'full',
            bracketPairColorization: { enabled: true },
            renderLineHighlight: 'all',
            glyphMargin: true,   // needed for glyph margin error icons
            lineDecorationsWidth: 6,
        });
        window.monaco = monaco; // expose globally for error markers

        window.semanticEditor = EduSemanticEditor.initialize(monaco, window.editor, {
            projectRoot: filePath => {
                const roots = (workspace?.projects || []).map(project => project.path || `/home/student/workspace/${project.title}`)
                    .filter(root => filePath.startsWith(root.replace(/\/$/, '') + '/')).sort((a,b) => b.length - a.length);
                return roots[0] || filePath.slice(0,filePath.lastIndexOf('/')) || '/';
            },
            openFile: async filePath => {
                const tab = await workspace.open(filePath);
                activateWorkspaceTab(tab.id);
            }
        });

        await initWorkspace();

    })();
});

// ─── MONACO ERROR MARKERS ─────────────────────────────────────
function setEditorMarkers(output, tab = activeWorkspaceTab()) {
    if (!window.editor || !window.monaco) return;
    const model    = tab?.model;
    if (!model || model.isDisposed()) return;
    const lc       = model.getLineCount();
    const markers  = [];
    const decors   = [];

    output.split('\n').forEach(line => {
        const m = line.match(/^(.+?):(\d+):(?:(\d+):)?\s*(error|warning):\s*(.+)/i);
        if (!m) return;
        if (m[1] !== tab.filePath && m[1] !== tab.fileName) return;
        const ln     = Math.min(parseInt(m[2]), lc);
        const col    = parseInt(m[3]) || 1;
        const sev    = m[4].toLowerCase();
        const msg    = m[5].trim();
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
    tab.decorations = model.deltaDecorations(tab.decorations || [], decors);
}

function clearEditorMarkers(tab = activeWorkspaceTab()) {
    if (!window.editor || !window.monaco) return;
    const model = tab?.model;
    if (model) window.monaco.editor.setModelMarkers(model, 'educode', []);
    if (tab?.model) tab.decorations = tab.model.deltaDecorations(tab.decorations || [], []);
}

// ─── DOM READY ─────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {

    // term-user-name is hidden in new HTML but kept for compat
    const termUser = document.getElementById('term-user-name');
    if (termUser) termUser.textContent = userEmail;

    // Program output uses its own socket; project shells are managed by workspace-terminals.js.
    const socket = io();

    // ── Output panel ─────────────────────────────────────────────
    const outputContent = document.getElementById('output-content');
    let isProgramRunning = false;
    let currentInputLine = '';
    let inputSpan        = null;
    let runTab = null;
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
    document.getElementById('btn-run').addEventListener('click', async () => {
        const tab = activeWorkspaceTab();
        if (!tab?.model || !/\.(py|cpp|c)$/.test(tab.fileName) || isProgramRunning) return;
        if (!await workspace.save(tab) || tab.dirty) return;
        runTab = tab;
        const {projectName, language:projectLang, filePath} = tab;
        clearEditorMarkers(tab);
        runStderr = '';
        outputContent.innerHTML = '';
        printToOutput(`[EduCode] Running ${projectName} (${projectLang})...\n\n`, 'system-msg');
        isProgramRunning = true;
        currentInputLine = '';
        updateInputLine();
        outputContent.focus();
        socket.emit('run-code-interactive', {
            code: tab.model.getValue(),
            filePath,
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
            setEditorMarkers(runStderr, runTab);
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
        const tab = activeWorkspaceTab();
        if (!tab?.model || !/\.(py|cpp|c)$/.test(tab.fileName) || !await workspace.save(tab) || tab.dirty) return;
        const {projectName, language:projectLang, filePath} = tab;
        const debugStatus = document.getElementById('debug-status');
        debugStatus.style.display = 'flex';
        debugStatus.className     = 'debug-status checking';
        debugStatus.innerHTML     = '<svg class="spin-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg> Checking...';
        clearEditorMarkers(tab);

        // Switch to output tab to show errors
        document.getElementById('ptab-output')?.click();

        try {
            const res  = await fetch('/api/debug', {
                method: 'POST', headers: getAuthHeaders(),
                body: JSON.stringify({ filePath, lang: projectLang, projectName })
            });
            const data = await res.json();

            if (!res.ok || !data.success) throw new Error(data.error || 'Debug failed');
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
                setEditorMarkers(data.output, tab);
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
    const uploadSubtitle  = modalFileUpload.querySelector('.ws-modal-sub');
    const uploadProgress  = document.createElement('progress');
    uploadProgress.max=100;uploadProgress.value=0;uploadProgress.hidden=true;
    uploadProgress.setAttribute('aria-label','File upload progress');
    uploadProgress.style.cssText='width:calc(100% - 40px);margin:0 20px 14px;height:5px;accent-color:#38bdf8;';
    uploadStatus.before(uploadProgress);
    uploadStatus.setAttribute('role','status');
    uploadStatus.setAttribute('aria-live','polite');
    uploadStatus.style.overflowWrap='anywhere';
    uploadSubtitle.style.overflowWrap='anywhere';
    dropZone.setAttribute('role','button');
    dropZone.setAttribute('tabindex','0');
    dropZone.setAttribute('aria-label','Choose a file to upload');
    let uploadBusy=false;
    let uploadTargetPath=null;

    document.getElementById('btn-add-file').addEventListener('click', () => {
        modalFileUpload.classList.add('active');
        if(uploadBusy)return;
        const tab=activeWorkspaceTab();
        const targetPath=tab?.filePath?.slice(0,tab.filePath.lastIndexOf('/'))||null;
        if(targetPath!==uploadTargetPath){
            uploadStatus.textContent='';uploadStatus.style.color='';uploadProgress.hidden=true;
        }
        uploadTargetPath=targetPath;
        uploadSubtitle.textContent=targetPath?`Destination: ${targetPath.replace('/home/student/','~/')} · Max 150MB`:'Open a workspace file to choose an upload destination.';
        fileInput.disabled=!targetPath;
        dropZone.setAttribute('aria-disabled',String(!targetPath));
    });
    btnCancelUpload.addEventListener('click', () => modalFileUpload.classList.remove('active'));
    modalFileUpload.addEventListener('click', e => {
        if (e.target === modalFileUpload) modalFileUpload.classList.remove('active');
    });
    dropZone.addEventListener('click',e=>{if(e.target!==fileInput&&!uploadBusy)fileInput.click();});
    dropZone.addEventListener('keydown',e=>{
        if(e.key==='Enter'||e.key===' '){e.preventDefault();if(!uploadBusy)fileInput.click();}
    });
    dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone.addEventListener('dragleave',() => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', e => {
        e.preventDefault(); dropZone.classList.remove('dragover');
        if(uploadBusy)return;
        if(e.dataTransfer.files.length>1){
            uploadStatus.textContent='Choose one file at a time here, or use Explorer to upload multiple files.';
            uploadStatus.style.color='#ef4444';uploadProgress.hidden=true;
            return;
        }
        if(e.dataTransfer.files.length)handleFileUpload(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener('change', e => {
        if(e.target.files.length)handleFileUpload(e.target.files[0]);
        fileInput.value='';
    });

    async function handleFileUpload(file) {
        if(uploadBusy)return;
        const targetPath=uploadTargetPath;
        uploadProgress.hidden=true;
        if(!targetPath){
            uploadStatus.textContent='Open a workspace file before uploading.';
            uploadStatus.style.color='#ef4444';
            return;
        }
        const MAX_SIZE = 150 * 1024 * 1024;
        if (file.size > MAX_SIZE) {
            uploadStatus.textContent = 'File too large (max 150MB).';
            uploadStatus.style.color = '#ef4444';
            return;
        }

        uploadBusy=true;fileInput.disabled=true;
        dropZone.setAttribute('aria-disabled','true');
        uploadProgress.value=0;uploadProgress.hidden=false;
        uploadStatus.textContent=`Reading "${file.name}" (${formatFileSize(file.size)})…`;
        uploadStatus.style.color='#a1a1aa';
        try{
            const base64=await new Promise((resolve,reject)=>{
                const reader=new FileReader();
                reader.onload=()=>resolve(reader.result.split(',')[1]);
                reader.onerror=()=>reject(new Error('Could not read this file.'));
                reader.onabort=()=>reject(new Error('File reading was cancelled.'));
                reader.readAsDataURL(file);
            });
            uploadStatus.textContent=`Uploading "${file.name}" · 0%`;
            const data=await new Promise((resolve,reject)=>{
                const xhr=new XMLHttpRequest();
                xhr.open('POST','/api/fs/upload');
                xhr.setRequestHeader('X-EduCode-Request','1');
                xhr.setRequestHeader('Content-Type','application/json');
                xhr.upload.addEventListener('progress',event=>{
                    if(!event.lengthComputable)return;
                    const percent=Math.round(event.loaded/event.total*100);
                    uploadProgress.value=percent;
                    uploadStatus.textContent=percent<100?`Uploading "${file.name}" · ${percent}%`:`Saving "${file.name}" to cloud…`;
                });
                xhr.addEventListener('load',()=>{
                    let result;
                    try{result=JSON.parse(xhr.responseText);}catch{
                        reject(new Error(xhr.status===413?'File is too large for this server. Try a smaller file.':`Upload failed (HTTP ${xhr.status}).`));
                        return;
                    }
                    if(xhr.status<200||xhr.status>=300||!result?.success){
                        reject(new Error(result?.error||`Upload failed (HTTP ${xhr.status}).`));
                        return;
                    }
                    resolve(result);
                });
                xhr.addEventListener('error',()=>reject(new Error('Connection lost. Check the destination folder before retrying.')));
                xhr.send(JSON.stringify({userId,targetPath,fileContentBase64:base64,fileName:file.name}));
            });
            if(data.success){
                uploadProgress.value=100;
                uploadStatus.textContent=`✓ "${file.name}" uploaded successfully.`;
                uploadStatus.style.color='#10b981';
            }
        }catch(error){
            uploadStatus.textContent=error?.message||'Upload failed.';
            uploadStatus.style.color='#ef4444';uploadProgress.hidden=true;
        }finally{
            uploadBusy=false;fileInput.disabled=false;
            dropZone.setAttribute('aria-disabled','false');
        }
    }

    function formatFileSize(bytes) {
        if (bytes < 1024)       return bytes + ' B';
        if (bytes < 1048576)    return (bytes / 1024).toFixed(1) + ' KB';
        return (bytes / 1048576).toFixed(1) + ' MB';
    }
});
