// ─── SESSION ──────────────────────────────────────────────────
const session = requireAuth();

const userId      = session ? session.userId : 1;
const userEmail   = session ? (session.name || 'user') : 'user';

const editorSettings = (function() {
    try { return JSON.parse(EduPrivacy.storage.getItem('educode_editor_settings')) || {}; } catch { return {}; }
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
        const m = line.match(/^(.+?):(\d+):(?:(\d+):)?\s*(fatal error|error|warning):\s*(.+)/i);
        if (!m) return;
        if (m[1] !== tab.filePath && m[1] !== tab.fileName) return;
        const ln     = Math.min(parseInt(m[2]), lc);
        const col    = parseInt(m[3]) || 1;
        const sev    = m[4].toLowerCase();
        const msg    = m[5].trim();
        if (ln < 1) return;

        const isErr = sev.includes('error');
        markers.push({
            severity:        isErr ? window.monaco.MarkerSeverity.Error : window.monaco.MarkerSeverity.Warning,
            startLineNumber: ln, startColumn: col,
            endLineNumber:   ln, endColumn: model.getLineLength(ln) + 1,
            message:         msg, source: 'EduCode Build'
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
    if (model && !model.isDisposed()) window.monaco.editor.setModelMarkers(model, 'educode', []);
    if (tab?.model && !tab.model.isDisposed()) tab.decorations = tab.model.deltaDecorations(tab.decorations || [], []);
}

// ─── DOM READY ─────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {

    // term-user-name is hidden in new HTML but kept for compat
    const termUser = document.getElementById('term-user-name');
    if (termUser) termUser.textContent = userEmail;

    // Program output uses its own socket; project shells are managed by workspace-terminals.js.
    const socket = EduPrivacy.socket();

    // ── Output panel ─────────────────────────────────────────────
    const outputContent = document.getElementById('output-content');
    let acceptsInput = false;
    const stopButton = document.getElementById('btn-stop');
    const runStatus = document.getElementById('run-status');
    let currentInputLine = '';
    let inputSpan        = null;
    let runTicket = null;
    window.buildDiagnostics = EduBuildDiagnostics.initialize({
        status:document.getElementById('debug-status'), clear:clearEditorMarkers, apply:setEditorMarkers, active:activeWorkspaceTab,
        request:async (tab, signal) => {
            const response = await fetch('/api/diagnostics', {method:'POST', headers:getAuthHeaders(), signal,
                body:JSON.stringify({filePath:tab.filePath, lang:tab.language, projectName:tab.projectName, code:tab.model.getValue()})});
            const data = await response.json();
            if (!response.ok || !data.success) throw Error(data.error || 'Analysis failed');
            return data;
        }
    });
    window.addEventListener('workspace-active-file', () => window.buildDiagnostics.render(activeWorkspaceTab()));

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
    const runButton = document.getElementById('btn-run');
    const take = document.getElementById('run-take');
    const runKey='synq_run_v1_'+userId;
    let peers;
    try { peers=new BroadcastChannel('synq-runs-'+userId); } catch { /* Single tab. */ }
    window.addEventListener('synq-purge',()=>peers?.close());
    function remember(id){
        try {
            if(id)EduPrivacy.storage.setItem(runKey,JSON.stringify({id,expires:Date.now()+600000}));
            else EduPrivacy.storage.removeItem(runKey);
        } catch { /* Reload recovery is optional. */ }
    }
    let offered=null, saving=false, diagnostics='', retry=false;
    function setBusy(busy){
        runButton.setAttribute('aria-busy',String(busy));
        const tab=activeWorkspaceTab();
        runButton.disabled=busy||!tab?.model||!/\.(py|cpp|c)$/.test(tab.fileName);
    }
    function offer(id){
        offered=id;
        take.hidden=!id;
        stopButton.disabled=!id||!socket.connected;
        runStatus.textContent=id?'Execuție în altă filă. Poți opri sau prelua controlul.':'';
    }
    const live=EduLive.channel(socket,{kind:'run',
        created:id=>{
            remember(id);
            peers?.postMessage({id});
            stopButton.disabled=false;
        },
        output:p=>{
            if(runTicket && diagnostics.length<524288)diagnostics+=p.data;
            printToOutput(stripAnsiCodes(p.data),p.stderr?'error':'normal');
        },
        build:({exitCode})=>{
            if(runTicket)window.buildDiagnostics.finish(runTicket,{exitCode,output:diagnostics,
                errorCount:exitCode?Math.max(1,(diagnostics.match(/(?:fatal )?error:|[A-Za-z]*Error:/gi)||[]).length):0});
            runTicket=null;
            diagnostics='';
        },
        status:message=>{
            const {state}=message,disabled=EduLive.buttons(message);
            retry=state==='unavailable' && live.active;
            setBusy(disabled.run);
            runButton.querySelector('span').textContent=retry?'Reîncearcă':'Run';
            stopButton.disabled=disabled.stop||!live.id;
            acceptsInput=state==='running';
            runStatus.textContent=EduLive.describe(message);
            if(live.active)return;
            remember(null);
            if(state==='taken')offer(live.id);
            else if(live.id)peers?.postMessage({ended:live.id});
            if(inputSpan){inputSpan.textContent=currentInputLine;inputSpan=null;}
            printToOutput('\n\n>> '+runStatus.textContent+'\n','system-msg');
            if(runTicket)window.buildDiagnostics.fail(runTicket,'Compilare neconfirmată');
            diagnostics='';runTicket=null;
        }
    });
    try {
        const raw=EduPrivacy.storage.getItem(runKey);
        const previous=raw && raw.length<=160 && JSON.parse(raw);
        if(EduLive.valid(previous?.id) && previous.expires>Date.now())live.open({id:previous.id});
        else remember(null);
    } catch { remember(null); }
    if(peers){
        peers.onmessage=({data})=>{
            if(data?.ask && live.active && live.id)peers.postMessage({id:live.id});
            if(live.active||saving)return;
            if(EduLive.valid(data?.id))offer(data.id);
            if(offered && data?.ended===offered)offer(null);
        };
        peers.postMessage({ask:true});
    }
    socket.on('connect',()=>{if(offered)offer(offered);});
    socket.on('disconnect',()=>{if(offered)stopButton.disabled=true;});
    socket.on('stop-result',m=>{
        if(offered && m.id===offered){
            if(m.ok)offer(null);
            else runStatus.textContent='Oprire neconfirmată. Reîncearcă.';
        }
    });
    stopButton.addEventListener('click',()=>{
        if(offered)socket.emit('stop-run',{id:offered});
        else live.stop();
    });
    take.addEventListener('click',()=>{
        if(!offered||saving||live.active)return;
        const id=offered;
        offer(null);
        outputContent.replaceChildren();currentInputLine='';inputSpan=null;
        remember(id);live.open({id});outputContent.focus();
    });
    runButton.addEventListener('click',async()=>{
        if(retry)return live.retry();
        const tab=activeWorkspaceTab();
        if(!tab?.model || !/\.(py|cpp|c)$/.test(tab.fileName) || saving || live.active)return;
        saving=true;setBusy(true);
        try {
            if(!await workspace.save(tab)||tab.dirty||tab.model.isDisposed())return;
        } catch {return;}
        finally {saving=false;setBusy(false);}
        if(!socket.connected){runStatus.textContent='Conexiune întreruptă. Reîncearcă.';return;}
        offer(null);
        runTicket=window.buildDiagnostics.begin(tab);
        clearEditorMarkers(tab);
        inputSpan=null;currentInputLine='';diagnostics='';
        outputContent.replaceChildren();
        printToOutput('[EduCode] '+tab.projectName+' ('+tab.language+')\n\n','system-msg');
        updateInputLine();
        outputContent.focus();
        live.open({path:tab.filePath,lang:tab.language});
    });

    outputContent.addEventListener('keydown', e => {
        if (!acceptsInput) return;
        if (currentInputLine.length < 65535 && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault(); currentInputLine += e.key; updateInputLine();
        } else if (e.key === 'Backspace') {
            e.preventDefault(); currentInputLine = currentInputLine.slice(0, -1); updateInputLine();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (inputSpan) inputSpan.textContent = currentInputLine + '\n';
            live.input(currentInputLine+'\n');
            currentInputLine = ''; inputSpan = null; updateInputLine();
        }
    });

    outputContent.addEventListener('paste', e => {
        if (!acceptsInput) return;
        e.preventDefault();
        const lines = ((e.clipboardData || window.clipboardData).getData('text')).slice(0,65535-currentInputLine.length).split(/\r?\n/).slice(0,128);
        for (let i = 0; i < lines.length; i++) {
            currentInputLine += lines[i];
            if (i < lines.length - 1) {
                if (inputSpan) inputSpan.textContent = currentInputLine + '\n';
                live.input(currentInputLine+'\n');
                currentInputLine = ''; inputSpan = null; updateInputLine();
            }
        }
        updateInputLine();
    });

    // Debug builds the saved source without executing it.
    document.getElementById('btn-debug').addEventListener('click', async () => {
        const tab = activeWorkspaceTab();
        if (!tab?.model || !/\.(py|cpp|c)$/.test(tab.fileName)) return;
        if (!await workspace.save(tab) || tab.dirty || tab.model.isDisposed()) return;
        const ticket = window.buildDiagnostics.begin(tab);
        document.getElementById('ptab-output')?.click();
        try {
            const res = await fetch('/api/debug', {
                method:'POST', headers:getAuthHeaders(),
                body:JSON.stringify({filePath:tab.filePath, lang:tab.language, projectName:tab.projectName})
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw Error(data.error || 'Build failed');
            if (!window.buildDiagnostics.finish(ticket, data)) return;
            printToOutput(`\n[Build] ${data.errorCount ? data.errorCount + ' error(s)' : 'Successful'}\n`, 'system-msg');
            if (data.output) printToOutput(stripAnsiCodes(data.output) + '\n', data.errorCount ? 'error' : 'normal');
        } catch { window.buildDiagnostics.fail(ticket); }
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
        EduUpload.recovery(uploadStatus.parentElement,userId);
        const tab=activeWorkspaceTab();
        const targetPath=tab?.filePath?.slice(0,tab.filePath.lastIndexOf('/'))||null;
        if(targetPath!==uploadTargetPath){
            uploadStatus.textContent='';uploadStatus.style.color='';uploadProgress.hidden=true;
        }
        uploadTargetPath=targetPath;
        uploadSubtitle.textContent=targetPath?`Destination: ${targetPath.replace('/home/student/','~/')} · 8 / 12 / 16 MiB`:'Open a workspace file to choose an upload destination.';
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
            uploadStatus.textContent='Alege un fișier sau folosește Explorer pentru mai multe.';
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
            uploadStatus.textContent='Deschide un fișier înainte de încărcare.';
            uploadStatus.style.color='#ef4444';
            return;
        }
        uploadStatus.parentElement.querySelector('.transfer-recovery')?.remove();
        uploadBusy=true;fileInput.disabled=true;
        dropZone.setAttribute('aria-disabled','true');
        uploadProgress.value=0;uploadProgress.hidden=false;
        uploadStatus.textContent=`Citire „${file.name}” (${formatFileSize(file.size)})…`;
        uploadStatus.style.color='#a1a1aa';
        try{
            const data=await EduUpload.transfer(file,{root:targetPath,userId,container:uploadStatus.parentElement,
                notice:text=>{uploadStatus.textContent=text;},
                progress:percent=>{
                    uploadProgress.value=percent;
                    uploadStatus.textContent=percent<100?`Încărcare · ${percent}%`:'Salvare…';
                }});
            if(data.cancelled){
                uploadStatus.textContent='Încărcare anulată. Nimic nu a fost modificat.';
                uploadProgress.hidden=true;
            }else if(data.success){
                uploadProgress.value=100;
                uploadStatus.textContent=`✓ ${data.fileName} · încărcat`;
                uploadStatus.style.color='#10b981';
                void workspace.check(workspace.tabs.get(targetPath+'/'+data.fileName));
            }else throw Error(data.error || 'Încărcare eșuată.');
        }catch(error){
            uploadStatus.textContent=error?.message||'Încărcare eșuată.';
            uploadStatus.style.color='#ef4444';uploadProgress.hidden=true;
        }finally{
            uploadBusy=false;fileInput.disabled=false;
            EduUpload.recovery(uploadStatus.parentElement,userId);
            dropZone.setAttribute('aria-disabled','false');
        }
    }

    function formatFileSize(bytes) {
        if (bytes < 1024)       return bytes + ' B';
        if (bytes < 1048576)    return (bytes / 1024).toFixed(1) + ' KB';
        return (bytes / 1048576).toFixed(1) + ' MB';
    }
});
