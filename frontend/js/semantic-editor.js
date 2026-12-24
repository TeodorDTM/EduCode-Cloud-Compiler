/* Monaco <-> authenticated C/C++ language service. Editor models remain the source of drafts. */
(function (root) {
    'use strict';
    const supported = model => ['c','cpp'].includes(model?.getLanguageId());
    const lspPosition = at => ({line:at.lineNumber - 1,character:at.column - 1});
    const range = value => ({startLineNumber:value.start.line + 1,startColumn:value.start.character + 1,
        endLineNumber:value.end.line + 1,endColumn:value.end.character + 1});
    const edits = values => (values || []).map(edit => ({range:range(edit.range),text:edit.newText}));
    const markdown = value => {
        if (!value) return [];
        if (Array.isArray(value)) return value.flatMap(markdown);
        if (typeof value === 'string') return [{value,isTrusted:false}];
        if (value.kind === 'plaintext') return [{value:'```text\n' + value.value + '\n```',isTrusted:false}];
        if (value.language) return [{value:'```' + value.language + '\n' + value.value + '\n```',isTrusted:false}];
        return [{value:value.value || '',isTrusted:false}];
    };
    const kinds = ['Text','Method','Function','Constructor','Field','Variable','Class','Interface','Module','Property',
        'Unit','Value','Enum','Keyword','Snippet','Color','File','Reference','Folder','EnumMember','Constant','Struct','Event','Operator','TypeParameter'];
    function completion(item, model, at, monaco) {
        const word = model.getWordUntilPosition(at);
        const replacement = item.textEdit?.replace || item.textEdit?.range;
        const result = {
            label:item.label.trim().replace(/^•/,''),kind:monaco.languages.CompletionItemKind[kinds[item.kind - 1]] ?? monaco.languages.CompletionItemKind.Text,
            detail:item.detail,documentation:markdown(item.documentation)[0],
            insertText:item.textEdit?.newText ?? item.insertText ?? item.label,
            range:replacement ? range(replacement) : {startLineNumber:at.lineNumber,endLineNumber:at.lineNumber,
                startColumn:word.startColumn,endColumn:model.getWordAtPosition(at)?.endColumn ?? word.endColumn},
            sortText:item.sortText,filterText:item.filterText,preselect:!!item.preselect,
            additionalTextEdits:edits(item.additionalTextEdits)
        };
        if (item.insertTextFormat === 2) result.insertTextRules = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
        if ([2,3,4].includes(item.kind) && result.insertText.includes('(')) result.command = {id:'editor.action.triggerParameterHints',title:'Show parameters'};
        if (item.deprecated || item.tags?.includes(1)) result.tags = [monaco.languages.CompletionItemTag.Deprecated];
        return result;
    }
    function initialize(monaco, editor, {openFile,projectRoot = file => file.slice(0,file.lastIndexOf('/')) || '/'} = {}) {
        const socket = EduPrivacy.socket({autoConnect:false});
        const entries = new Map(), disposables = [], acknowledgements = new Set();
        let sequence = 0, disposed = false;
        const status = document.getElementById('status-intelligence');
        function showStatus() {
            const model = editor.getModel(), entry = entries.get(model);
            if (!status) return;
            status.hidden = !supported(model);
            status.style.display = supported(model) ? '' : 'none';
            const name = model?.getLanguageId() === 'c' ? 'C' : 'C++';
            status.textContent = `${name} · ${entry?.opened && socket.connected ? 'Ready' : entry?.error ? 'Unavailable' : 'Connecting…'}`;
            status.title = entry?.error || 'Code completion, parameter information and live diagnostics';
        }
        function emit(event,data) {
            return new Promise((resolve,reject) => {
                if (!socket.connected) return reject(Error('Code assistance disconnected.'));
                const pending = {reject:message=>{clearTimeout(timer);acknowledgements.delete(pending);reject(Error(message));}};
                const timer = setTimeout(()=>pending.reject('Code assistance timed out.'),18000);
                acknowledgements.add(pending);
                socket.emit(event,data,reply=>{
                    clearTimeout(timer);acknowledgements.delete(pending);
                    if (reply?.success) resolve(reply.result);
                    else reject(Error(reply?.error || 'Code assistance unavailable.'));
                });
            });
        }
        function fail(entry,error) {
            entry.error = error.message;entry.opened = false;
            monaco.editor.setModelMarkers(entry.model,'educode-cpp',[]);showStatus();
        }
        function open(entry) {
            if (disposed || !socket.connected || entry.model.isDisposed()) return Promise.resolve(false);
            if (entry.opened) return entry.queue;
            if (entry.opening) return entry.opening;
            const model = entry.model, v = model.getVersionId(), generation = entry.generation;
            entry.error = null;entry.changes = [];clearTimeout(entry.timer);
            entry.opening = emit('language-open',{filePath:model.uri.path,language:model.getLanguageId(),version:v,text:model.getValue()})
                .then(()=>{if(generation !== entry.generation)return false;entry.opened = true;entry.version = v;return true;})
                .catch(error=>{if(generation === entry.generation)fail(entry,error);return false;})
                .finally(()=>{if(generation === entry.generation)entry.opening = null;showStatus();});
            entry.queue = entry.opening;
            return entry.opening;
        }
        function flush(entry) {
            clearTimeout(entry.timer);
            if (!entry.changes.length) return entry.queue;
            const changes = entry.changes.splice(0), v = entry.model.getVersionId(), generation = entry.generation;
            entry.queue = entry.queue.then(async()=>{
                if (!entry.opened || generation !== entry.generation) return false;
                try {await emit('language-change',{filePath:entry.model.uri.path,version:v,changes});if(generation !== entry.generation)return false;entry.version = v;return true;}
                catch(error){if(generation === entry.generation)fail(entry,error);return false;}
            });
            return entry.queue;
        }
        function track(model) {
            if (!supported(model) || entries.has(model) || model.uri.scheme !== 'file') return;
            const entry = {model,opened:false,opening:null,queue:Promise.resolve(true),changes:[],error:null,generation:0};
            entries.set(model,entry);
            entry.change = model.onDidChangeContent(event=>{
                // Hide stale diagnostics immediately; a later response must match the new version.
                monaco.editor.setModelMarkers(model,'educode-cpp',[]);
                if (!socket.connected || (!entry.opened && !entry.opening)) return;
                const changes = [...event.changes].sort((a,b)=>b.rangeOffset-a.rangeOffset).map(change=>({
                    range:{start:{line:change.range.startLineNumber-1,character:change.range.startColumn-1},
                        end:{line:change.range.endLineNumber-1,character:change.range.endColumn-1}},text:change.text
                }));
                entry.changes.push(...changes);
                // Bound a burst of edits with a full in-memory resync, never a filesystem write.
                if (entry.changes.length > 200) entry.changes = [{text:model.getValue()}];
                clearTimeout(entry.timer);entry.timer = setTimeout(()=>flush(entry),180);
            });
            entry.dispose = model.onWillDispose(()=>{
                clearTimeout(entry.timer);entry.change.dispose();entries.delete(model);
                entry.queue.then(()=>{if(socket.connected)void emit('language-close',{filePath:model.uri.path}).catch(()=>{});});
                showStatus();
            });
            if (socket.connected && model === editor.getModel()) void open(entry);
        }
        async function openProject(model) {
            const entry=entries.get(model);
            if (!entry || !await open(entry) || editor.getModel() !== model) return;
            // Restored dirty headers participate in analysis even before being selected.
            const root=projectRoot(model.uri.path);
            for(const peer of entries.values())if(peer!==entry && peer.model.getLanguageId()===model.getLanguageId() && projectRoot(peer.model.uri.path)===root)void open(peer);
        }
        socket.on('connect',()=>{void openProject(editor.getModel());showStatus();});
        socket.on('disconnect',()=>{
            for(const pending of acknowledgements)pending.reject('Code assistance disconnected.');
            for (const entry of entries.values()) {entry.generation++;entry.opening=null;entry.queue=Promise.resolve(true);entry.opened = false;entry.changes = [];clearTimeout(entry.timer);monaco.editor.setModelMarkers(entry.model,'educode-cpp',[]);}
            showStatus();
        });
        socket.on('connect_error',()=>{for(const entry of entries.values())entry.error='Code assistance could not connect. Reload to retry.';showStatus();});
        socket.on('language-diagnostics',data=>{
            const entry = [...entries.values()].find(entry=>entry.model.uri.path === data.filePath);
            if (!entry || entry.model.isDisposed()) return;
            if (data.unavailable) {fail(entry,Error('Code assistance stopped. Reload to reconnect.'));return;}
            if (data.version !== entry.model.getVersionId()) return;
            monaco.editor.setModelMarkers(entry.model,'educode-cpp',(data.diagnostics || []).filter(d=>d.range).map(d=>({
                ...range(d.range),message:String(d.message),source:'C/C++',
                severity:[null,monaco.MarkerSeverity.Error,monaco.MarkerSeverity.Warning,monaco.MarkerSeverity.Info,monaco.MarkerSeverity.Hint][d.severity] || monaco.MarkerSeverity.Info,
                code:d.code === undefined ? undefined : String(d.code)
            })));
        });
        async function request(model,method,params,token) {
            const entry = entries.get(model);
            if (!entry || token?.isCancellationRequested) return null;
            const v = model.getVersionId();
            if (!await open(entry) || !await flush(entry) || model.isDisposed() || model.getVersionId() !== v || token?.isCancellationRequested) return null;
            const requestId = 'code-' + Date.now() + '-' + (++sequence);
            const subscription = token?.onCancellationRequested(()=>socket.emit('language-cancel',{requestId}));
            try {
                const result = await emit('language-request',{filePath:model.uri.path,version:v,method,requestId,...params});
                return !model.isDisposed() && model.getVersionId() === v && !token?.isCancellationRequested ? result : null;
            } catch {return null;} finally {subscription?.dispose();}
        }
        for (const language of ['c','cpp']) {
            disposables.push(monaco.languages.registerCompletionItemProvider(language,{
                triggerCharacters:['.',':','>'],
                async provideCompletionItems(model,at,context,token) {
                    const prefix = model.getWordUntilPosition(at).word;
                    if (context.triggerKind !== monaco.languages.CompletionTriggerKind.Invoke && !context.triggerCharacter && prefix.length < 2) return {suggestions:[],incomplete:true};
                    const value = await request(model,'textDocument/completion',{position:lspPosition(at),context:{
                        triggerKind:context.triggerKind + 1,triggerCharacter:context.triggerCharacter
                    }},token);
                    return {suggestions:(Array.isArray(value) ? value : value?.items || []).map(item=>completion(item,model,at,monaco)),incomplete:true};
                }
            }));
            disposables.push(monaco.languages.registerHoverProvider(language,{
                async provideHover(model,at,token) {
                    const value = await request(model,'textDocument/hover',{position:lspPosition(at)},token);
                    return value ? {contents:markdown(value.contents),...(value.range ? {range:range(value.range)} : {})} : null;
                }
            }));
            disposables.push(monaco.languages.registerSignatureHelpProvider(language,{
                signatureHelpTriggerCharacters:['(', ','],signatureHelpRetriggerCharacters:[',',')'],
                async provideSignatureHelp(model,at,token) {
                    const value = await request(model,'textDocument/signatureHelp',{position:lspPosition(at)},token);
                    if (!value?.signatures?.length) return null;
                    return {value:{activeSignature:value.activeSignature || 0,activeParameter:value.activeParameter || 0,
                        signatures:value.signatures.map(s=>({...s,documentation:markdown(s.documentation)[0],
                            parameters:(s.parameters || []).map(p=>({...p,documentation:markdown(p.documentation)[0]}))}))},dispose(){}};
                }
            }));
            function location(value) {
                const uri = value.targetUri || value.uri;
                if (typeof uri !== 'string' || !uri.startsWith('file:///')) return null;
                return {uri:monaco.Uri.parse(uri),range:range(value.targetSelectionRange || value.range)};
            }
            disposables.push(monaco.languages.registerDefinitionProvider(language,{
                async provideDefinition(model,at,token) {
                    const value = await request(model,'textDocument/definition',{position:lspPosition(at)},token);
                    return (Array.isArray(value) ? value : value ? [value] : []).map(location).filter(Boolean);
                }
            }));
            disposables.push(monaco.languages.registerReferenceProvider(language,{
                async provideReferences(model,at,context,token) {
                    return ((await request(model,'textDocument/references',{position:lspPosition(at)},token)) || []).map(location).filter(Boolean);
                }
            }));
            disposables.push(monaco.languages.registerDocumentFormattingEditProvider(language,{
                async provideDocumentFormattingEdits(model,options,token) {
                    return edits(await request(model,'textDocument/formatting',{tabSize:options.tabSize},token));
                }
            }));
            disposables.push(monaco.languages.registerDocumentSymbolProvider(language,{
                async provideDocumentSymbols(model,token) {
                    function symbol(item) {
                        return {name:item.name,detail:item.detail || '',kind:Math.max(0,Math.min(25,(item.kind || 13)-1)),
                            tags:[],range:range(item.range),selectionRange:range(item.selectionRange || item.range),children:(item.children || []).map(symbol)};
                    }
                    return ((await request(model,'textDocument/documentSymbol',{},token)) || []).map(symbol);
                }
            }));
        }
        function modelChanged() {
            const model = editor.getModel();if(model)track(model);
            if (socket.connected) void openProject(model);
            editor.updateOptions({wordBasedSuggestions:!supported(model)});showStatus();
        }
        disposables.push(monaco.editor.onDidCreateModel(track),editor.onDidChangeModel(modelChanged));
        if (openFile) disposables.push(monaco.editor.registerEditorOpener({
            async openCodeEditor(source,resource,selection) {
                if (resource.scheme !== 'file') return false;
                try {await openFile(resource.path);if(selection){editor.setPosition({lineNumber:selection.startLineNumber || selection.lineNumber,column:selection.startColumn || selection.column});editor.revealPositionInCenter(editor.getPosition());}return true;}
                catch {return false;}
            }
        }));
        for(const model of monaco.editor.getModels())track(model);
        modelChanged();socket.connect();
        const hide = () => socket.disconnect(), show = event => {if(event.persisted)socket.connect();};
        window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show);
        return {dispose(){
            disposed = true;socket.disconnect();window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);
            for(const entry of entries.values()){clearTimeout(entry.timer);entry.change.dispose();entry.dispose.dispose();monaco.editor.setModelMarkers(entry.model,'educode-cpp',[]);}
            entries.clear();disposables.forEach(d=>d.dispose());
        }};
    }
    root.EduSemanticEditor = {initialize,completion,range,markdown};
    if(typeof module !== 'undefined')module.exports = root.EduSemanticEditor;
})(typeof window !== 'undefined' ? window : globalThis);
