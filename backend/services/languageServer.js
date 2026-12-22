'use strict';
const {EventEmitter} = require('node:events');
const {pathToFileURL} = require('node:url');
const posix = require('node:path').posix;
const {validateFilePath} = require('./workspaceFiles');

const MAX_TEXT = 5 * 1024 * 1024;
const METHODS = new Set(['textDocument/completion', 'textDocument/hover', 'textDocument/signatureHelp',
    'textDocument/definition', 'textDocument/references', 'textDocument/documentSymbol', 'textDocument/formatting']);
const sourcePath = value => {
    const file = validateFilePath(value);
    if (!/\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/.test(file)) throw Error('Unsupported source file.');
    return file;
};
function version(value) {
    if (!Number.isSafeInteger(value) || value < 1) throw Error('Invalid document version.');
    return value;
}
function position(value) {
    if (!value || !Number.isSafeInteger(value.line) || !Number.isSafeInteger(value.character) ||
        value.line < 0 || value.character < 0) throw Error('Invalid source position.');
    return {line:value.line, character:value.character};
}
function offset(text, value) {
    const at = position(value);
    let start = 0;
    for (let line = 0; line < at.line; line++) {
        start = text.indexOf('\n', start);
        if (start < 0) throw Error('Source position is outside the document.');
        start++;
    }
    let end = text.indexOf('\n', start);
    if (end < 0) end = text.length;
    if (end > start && text[end - 1] === '\r') end--;
    if (at.character > end - start) throw Error('Source position is outside the line.');
    return start + at.character;
}
function applyChanges(text, changes) {
    if (!Array.isArray(changes) || changes.length < 1 || changes.length > 256) throw Error('Invalid source changes.');
    const clean = [];
    for (const change of changes) {
        if (typeof change?.text !== 'string' || Buffer.byteLength(change.text) > MAX_TEXT) throw Error('Source file exceeds 5 MB.');
        if (!change.range) {
            text = change.text; clean.push({text});
        } else {
            const start = offset(text, change.range.start), end = offset(text, change.range.end);
            if (end < start) throw Error('Invalid source range.');
            text = text.slice(0,start) + change.text + text.slice(end);
            clean.push({range:{start:position(change.range.start), end:position(change.range.end)}, text:change.text});
        }
        if (Buffer.byteLength(text) > MAX_TEXT) throw Error('Source file exceeds 5 MB.');
    }
    return {text, changes:clean};
}

// Docker's stdout is a byte stream: headers and UTF-8 bodies can span packets.
class LanguageRPC extends EventEmitter {
    constructor(stream, {timeout = 15000} = {}) {
        super(); this.stream = stream; this.timeout = timeout; this.buffer = Buffer.alloc(0);
        this.pending = new Map(); this.nextId = 0; this.closed = false;
        stream.on('data', data => this.read(data));
        for (const event of ['error','end','close']) stream.on(event, () => this.close());
    }
    send(message) {
        if (this.closed) throw Error('Code assistance disconnected.');
        const body = Buffer.from(JSON.stringify({jsonrpc:'2.0', ...message}));
        if (body.length>8*1024*1024 || this.stream.writableLength>8*1024*1024) {
            this.close();
            throw Error('Code assistance input limit reached.');
        }
        this.stream.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]));
    }
    notify(method, params) { this.send({method, params}); }
    request(method, params) {
        if (this.pending.size >= 24) throw Error('Code assistance is busy.');
        const id = ++this.nextId;
        const promise = new Promise((resolve,reject) => {
            const timer = setTimeout(() => { this.cancel(id); }, this.timeout); timer.unref?.();
            this.pending.set(id, {resolve,reject,timer});
            try { this.send({id,method,params}); } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
        });
        return {id,promise};
    }
    cancel(id) {
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id); clearTimeout(entry.timer);
        if (!this.closed) {try {this.notify('$/cancelRequest',{id});} catch {this.close();}}
        entry.resolve(null);
    }
    read(data) {
        if (this.closed) return;
        this.buffer = Buffer.concat([this.buffer, data]);
        if (this.buffer.length > 8 * 1024 * 1024) return this.close();
        try {
            for (;;) {
                const split = this.buffer.indexOf('\r\n\r\n');
                if (split < 0) { if (this.buffer.length > 8192) this.close(); return; }
                const length = Number(this.buffer.subarray(0,split).toString().match(/(?:^|\r\n)Content-Length: (\d+)/i)?.[1]);
                if (!Number.isSafeInteger(length) || length < 1 || length > 8 * 1024 * 1024) throw Error('Invalid language message.');
                if (this.buffer.length < split + 4 + length) return;
                const message = JSON.parse(this.buffer.subarray(split + 4,split + 4 + length).toString());
                this.buffer = this.buffer.subarray(split + 4 + length);
                if (message.method) {
                    // Never execute commands or apply edits requested by a container process.
                    if (message.id !== undefined) this.send({id:message.id,error:{code:-32601,message:'Unsupported server request'}});
                    else this.emit('notification',message);
                } else {
                    const pending = this.pending.get(message.id);
                    if (pending) {
                        this.pending.delete(message.id); clearTimeout(pending.timer);
                        if (message.error) pending.reject(Error('Code assistance could not complete the request.'));
                        else pending.resolve(message.result);
                    }
                }
            }
        } catch { this.close(); }
    }
    close() {
        if (this.closed) return;
        this.closed = true;
        for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(Error('Code assistance disconnected.')); }
        this.pending.clear(); this.buffer = Buffer.alloc(0);
        this.stream.end(); this.stream.destroy(); this.emit('closed');
    }
}

// Per-browser unsaved buffers prevent one window from overwriting another's analysis.
class LanguageConnection {
    constructor({userId, start, projects, publish, reserve = () => () => {}}) {
        Object.assign(this,{userId,start,projects,publish,reserve});
        this.documents = new Map(); this.sessions = new Map(); this.requests = new Map(); this.closed = false;
    }
    async open(data) {
        const file = sourcePath(data?.filePath), v = version(data.version);
        const language = data.language;
        if (!['c','cpp'].includes(language) || typeof data.text !== 'string' || Buffer.byteLength(data.text) > MAX_TEXT) throw Error('Invalid source document.');
        const existing = this.documents.get(file);
        if (existing) {
            if (existing.language !== language || v < existing.version || (v === existing.version && existing.text !== data.text)) throw Error('Source document is out of date.');
            if (v > existing.version) this.change({filePath:file,version:v,changes:[{text:data.text}]});
            return;
        }
        if (this.closed || this.documents.size >= 32) throw Error('Close an existing code file before opening another.');
        if ([...this.documents.values()].reduce((sum,d)=>sum+Buffer.byteLength(d.text),0)+Buffer.byteLength(data.text)>10*1024*1024) throw Error('Code analysis memory limit reached. Close unused files.');
        const projects = await this.projects(this.userId);
        if (this.closed) throw Error('Code assistance disconnected.');
        const root = projects.map(p => p.path || `/home/student/workspace/${p.title}`)
            .filter(p => file.startsWith(p.replace(/\/$/,'') + '/')).sort((a,b) => b.length - a.length)[0] || posix.dirname(file);
        const key = root + ':' + language;
        let session = this.sessions.get(key);
        if (!session) {
            if (this.sessions.size >= 2) this.disposeSession([...this.sessions.values()].sort((a,b)=>a.used-b.used)[0]);
            const release = this.reserve(this.userId);
            session = {key,root,language,release,documents:new Set(),rpc:null,used:Date.now()}; this.sessions.set(key,session);
            session.ready = this.initialize(session).catch(error => { this.disposeSession(session); throw error; });
        }
        clearTimeout(session.idle);
        session.used = Date.now();
        // Reserve before awaiting initialization so concurrent opens cannot duplicate didOpen.
        const document = {file, uri:pathToFileURL(file).href,version:v,text:data.text,session,language};
        document.ready = new Promise(resolve=>{document.parsed = resolve;});
        this.documents.set(file,document); session.documents.add(file);
        try {
            await session.ready;
            if (this.closed || this.documents.get(file) !== document) throw Error('Source file was closed.');
            session.rpc.notify('textDocument/didOpen',{textDocument:{uri:document.uri,languageId:language,version:v,text:data.text}});
            // Before the first AST is ready clangd may return textual fallback completions.
            let timer;
            try {
                await Promise.race([document.ready,new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Error('Code analysis did not become ready.')),12000);timer.unref?.();})]);
                if (this.closed || session.rpc.closed) throw Error('Code assistance disconnected.');
            } finally {clearTimeout(timer);}
        } catch (error) {
            if (this.documents.get(file) === document) {
                this.documents.delete(file); session.documents.delete(file);
                if (session.rpc && !session.rpc.closed) session.rpc.notify('textDocument/didClose',{textDocument:{uri:document.uri}});
                if (!session.documents.size) this.disposeSession(session);
            }
            throw error;
        }
    }
    async initialize(session) {
        const stream = await this.start(this.userId,session.root);
        if (this.closed || this.sessions.get(session.key) !== session) {stream.end();stream.destroy();throw Error('Code assistance disconnected.');}
        const rpc = session.rpc = new LanguageRPC(stream);
        rpc.on('closed',() => this.disposeSession(session));
        rpc.on('notification',message => {
            if (message.method !== 'textDocument/publishDiagnostics') return;
            const document = [...this.documents.values()].find(d => d.session === session && d.uri === message.params?.uri);
            if (document && Array.isArray(message.params.diagnostics)) {
                // Unversioned diagnostics cannot safely be attached to an unsaved buffer.
                if (message.params.version !== document.version) return;
                document.parsed();
                this.publish({filePath:document.file,version:document.version,diagnostics:message.params.diagnostics.slice(0,150)});
            }
        });
        const initialized = await rpc.request('initialize',{
            processId:null,rootUri:pathToFileURL(session.root).href,
            workspaceFolders:[{uri:pathToFileURL(session.root).href,name:posix.basename(session.root)}],
            capabilities:{offsetEncoding:['utf-16'],general:{positionEncodings:['utf-16']},
                textDocument:{completion:{completionItem:{snippetSupport:true,documentationFormat:['markdown','plaintext'],insertReplaceSupport:true}},
                    documentSymbol:{hierarchicalDocumentSymbolSupport:true},
                    hover:{contentFormat:['markdown','plaintext']},signatureHelp:{signatureInformation:{documentationFormat:['markdown','plaintext'],parameterInformation:{labelOffsetSupport:true}}},
                    publishDiagnostics:{versionSupport:true}},workspace:{configuration:false}},
            initializationOptions:{fallbackFlags:[session.language === 'c' ? '-std=gnu17' : '-std=gnu++17']}
        }).promise;
        if (rpc.closed || !initialized?.capabilities) throw Error('Code assistance unavailable.');
        rpc.notify('initialized',{});
    }
    change(data) {
        const document = this.documents.get(sourcePath(data?.filePath));
        if (!document || version(data.version) <= document.version) throw Error('Source document is out of date.');
        const changed = applyChanges(document.text,data.changes);
        if ([...this.documents.values()].reduce((sum,d)=>sum+Buffer.byteLength(d===document ? changed.text : d.text),0)>10*1024*1024) throw Error('Code analysis memory limit reached. Close unused files.');
        document.session.used = Date.now();
        document.session.rpc.notify('textDocument/didChange',{textDocument:{uri:document.uri,version:data.version},contentChanges:changed.changes});
        document.version = data.version; document.text = changed.text;
    }
    async request(data) {
        const document = this.documents.get(sourcePath(data?.filePath));
        if (!document || data.version !== document.version || !METHODS.has(data.method) ||
            typeof data.requestId !== 'string' || !/^[\w-]{1,80}$/.test(data.requestId) || this.requests.has(data.requestId)) throw Error('Invalid code assistance request.');
        const params = {textDocument:{uri:document.uri}};
        if (['textDocument/completion','textDocument/signatureHelp','textDocument/hover','textDocument/definition','textDocument/references'].includes(data.method)) {
            params.position = position(data.position); offset(document.text,params.position);
        }
        if (data.method === 'textDocument/completion') {
            const kind = data.context?.triggerKind;
            params.context = {triggerKind:[1,2,3].includes(kind) ? kind : 1};
            if (params.context.triggerKind === 2 && ['.',':','>'].includes(data.context?.triggerCharacter)) params.context.triggerCharacter = data.context.triggerCharacter;
            else params.context.triggerKind = params.context.triggerKind === 3 ? 3 : 1;
        }
        if (data.method === 'textDocument/references') params.context = {includeDeclaration:true};
        if (data.method === 'textDocument/formatting') params.options = {tabSize:[2,4,8].includes(data.tabSize) ? data.tabSize : 4,insertSpaces:true};
        const pending = document.session.rpc.request(data.method,params);
        document.session.used = Date.now();
        this.requests.set(data.requestId,{...pending,session:document.session});
        try { return await pending.promise; } finally { this.requests.delete(data.requestId); }
    }
    cancel(id) { const pending = this.requests.get(id); if (pending) pending.session.rpc.cancel(pending.id); }
    closeFile(data) {
        const file = sourcePath(data?.filePath), document = this.documents.get(file);
        if (!document) return;
        this.documents.delete(file); document.session.documents.delete(file);
        document.parsed();
        if (document.session.rpc && !document.session.rpc.closed) document.session.rpc.notify('textDocument/didClose',{textDocument:{uri:document.uri}});
        if (!document.session.documents.size) {
            document.session.idle = setTimeout(() => this.disposeSession(document.session),30000); document.session.idle.unref?.();
        }
    }
    disposeSession(session) {
        if (this.sessions.get(session.key) !== session) return;
        this.sessions.delete(session.key); clearTimeout(session.idle); session.release();
        for (const file of session.documents) {this.documents.get(file)?.parsed();this.documents.delete(file);this.publish({filePath:file,unavailable:true});}
        session.documents.clear(); session.rpc?.close();
    }
    close() { this.closed = true; for (const session of this.sessions.values()) this.disposeSession(session); this.documents.clear(); }
}

const active = new Map();
function attachLanguageSocket(socket,{start,projects}) {
    let connection;
    const reserve = id => {
        if ((active.get(id) || 0) >= 4 || [...active.values()].reduce((sum,n)=>sum+n,0) >= 32) throw Error('Code assistance is busy. Close unused editor windows.');
        active.set(id,(active.get(id)||0)+1);
        let released = false;
        return () => {if (!released) {released = true;const count=(active.get(id)||1)-1;if(count)active.set(id,count);else active.delete(id);}};
    };
    const get = () => {
        if (!socket.connected) throw Error('Code assistance disconnected.');
        return connection ||= new LanguageConnection({userId:socket.data.user.userId,start,projects,reserve,publish:data=>socket.emit('language-diagnostics',data)});
    };
    // Mutations are serialized, including initialization; request/cancel remain independent.
    let queue = Promise.resolve(), queued = 0;
    for (const [event,method] of [['language-open','open'],['language-change','change'],['language-close','closeFile']]) {
        socket.on(event,(data,ack) => {
            if (queued >= 32) {if(typeof ack==='function')ack({success:false,error:'Code assistance is busy.'});return;}
            queued++;
            queue = queue.then(async()=>{try {await get()[method](data);if(typeof ack==='function')ack({success:true});}
                catch(error){if(typeof ack==='function')ack({success:false,error:error.message});}finally{queued--;}});
        });
    }
    socket.on('language-request',async(data,ack)=>{
        if (typeof ack !== 'function') return;
        try {await queue;ack({success:true,result:await get().request(data)});}
        catch {ack({success:false,error:'Code assistance request failed.'});}
    });
    socket.on('language-cancel',data => connection?.cancel(data?.requestId));
    socket.on('disconnect',()=>connection?.close());
}
module.exports = {LanguageRPC,LanguageConnection,attachLanguageSocket,applyChanges,sourcePath,MAX_TEXT};
