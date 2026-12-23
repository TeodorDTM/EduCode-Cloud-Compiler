/* Serializable workspace state and per-file save queues. No Monaco objects are stored. */
(function (root) {
    const ROOT = '/home/student/workspace/';
    const languages = { py:'python', cpp:'cpp', c:'c', h:'cpp', hpp:'cpp', js:'javascript', ts:'typescript', sh:'shell', bash:'shell', html:'html', css:'css', json:'json', xml:'xml', md:'markdown', txt:'plaintext', csv:'plaintext' };
    Object.assign(languages, {cc:'cpp', cxx:'cpp', hxx:'cpp', java:'java', cs:'csharp', go:'go', rs:'rust', rb:'ruby', php:'php', sql:'sql', yaml:'yaml', yml:'yaml', toml:'ini', ini:'ini', conf:'ini', vue:'html', jsx:'javascript', tsx:'typescript', mjs:'javascript', scss:'scss', less:'less', swift:'swift', kt:'kotlin', r:'r', lua:'lua', pl:'perl', ps1:'powershell', bat:'bat', dockerfile:'dockerfile', graphql:'graphql', tex:'latex'});
    function previewKind(name) {
        const ext = name.split('.').pop().toLowerCase();
        for (const [kind, extensions] of Object.entries({image:'png jpg jpeg gif webp avif bmp ico svg', audio:'mp3 wav ogg oga m4a aac flac opus', video:'mp4 webm ogv mov m4v', pdf:'pdf', word:'docx', sheet:'xlsx xls xlsb xlsm ods', binary:'doc ppt pptx odt zip rar 7z tar gz exe dll wasm ttf woff woff2 heic tiff tif'})) {
            if (extensions.split(' ').includes(ext)) return kind;
        }
        return 'text';
    }
    function fileInfo(filePath) {
        const fileRoot = [ROOT, '/home/student/cloud/'].find(prefix => typeof filePath === 'string' && filePath.startsWith(prefix)) || '/';
        if (typeof filePath !== 'string' || !filePath.startsWith('/') || /[\x00-\x1f\x7f\\]/.test(filePath) || filePath.split('/').includes('..') || filePath.endsWith('/')) throw new Error('Invalid workspace path');
        const parts = filePath.slice(fileRoot.length).split('/').filter(p => p && p !== '.');
        if (!parts.length) throw new Error('Select a file');
        const fileName = parts[parts.length - 1];
        return { id: fileRoot + parts.join('/'), filePath: fileRoot + parts.join('/'), fileName,
            kind:previewKind(fileName), projectName: fileRoot === ROOT && parts.length > 1 ? parts[0] : '', language: languages[fileName.split('.').pop().toLowerCase()] || 'plaintext' };
    }
    function openRequest(search) {
        const params = new URLSearchParams(search);
        if (params.has('file')) return fileInfo(params.get('file'));
        if (!params.has('name')) return null;
        const project = params.get('name');
        const ext = { python:'py', cpp:'cpp', c:'c' }[params.get('lang')];
        if (!ext || !project || /[/\\]/.test(project)) throw new Error('Invalid project open request');
        return fileInfo(`${ROOT}${project}/main.${ext}`);
    }
    class WorkspaceState {
        constructor({ storage, userId, read, sample, write, probe, now=Date.now, createModel, changed = () => {} }) {
            Object.assign(this, { storage, read, sample, write, probe, now, createModel, changed });
            this.key = `educode_workspace_v1_${userId}`;
            try {
                this.backup=JSON.parse(storage.getItem(this.key+'_recovery'));
                this.recovery('');
            } catch {}
            this.tabs = new Map();
            this.activeId = null;
            this.restoring = false;
            this.storageError = null;
        }
        get active() { return this.tabs.get(this.activeId) || null; }
        moveTab(id, targetId, after = false) {
            if (id === targetId || !this.tabs.has(id) || !this.tabs.has(targetId)) return false;
            const order = [...this.tabs.keys()], next = order.filter(key => key !== id);
            next.splice(next.indexOf(targetId) + (after ? 1 : 0), 0, id);
            if (next.every((key, index) => key === order[index])) return false;
            const entries = next.map(key => [key, this.tabs.get(key)]);
            this.tabs.clear();
            for (const [key, tab] of entries) this.tabs.set(key, tab);
            this.persist();
            this.changed(this.active);
            return true;
        }
        persist() {
            if (this.restoring) return;
            try {
                const value=JSON.stringify({ version:1, activeId:this.activeId, expires:this.now()+12*3600000,
                    tabs:[...this.tabs.values()].map(t => ({ filePath:t.filePath, content:t.model?.getValue(), preview:!t.model,
                        lastSavedContent:t.lastSavedContent, baseVersion:t.baseVersion, dirty:t.dirty || !!t.saving || !!t.conflict,
                        viewState:t.viewState, previewState:!t.model ? t.previewState : undefined })) });
                if (value.length>2*1024*1024) throw Error('Ciornă prea mare');
                this.storage.setItem(this.key,value);
                this.storageError = null;
            } catch (e) { this.storageError = e; }
        }
        recovery(filePath) {
            if (this.backup && this.backup.expires<=this.now()) {
                this.backup=null;
                try {this.storage.removeItem(this.key+'_recovery');} catch {}
            }
            return this.backup?.filePath===filePath ? this.backup : null;
        }
        retain(tab) {
            const local=tab.model.getValue(),disk=tab.conflict.content;
            if ([local,disk].some(s=>typeof s!=='string' || s.length>5*1024**2 || new TextEncoder().encode(s).length>5*1024**2))
                return false;
            this.backup={local,disk,filePath:tab.filePath,expires:this.now()+900000};
            try {
                this.storage.removeItem(this.key+'_recovery');
                if (local.length+disk.length<=131072) {
                    const value=JSON.stringify(this.backup);
                    if(value.length<=131072)this.storage.setItem(this.key+'_recovery',value);
                }
            } catch { /* The in-memory pair still supports copy-out. */ }
            return true;
        }
        async open(filePath, saved) {
            const info = fileInfo(filePath);
            if (this.tabs.has(info.id)) return this.tabs.get(info.id);
            let disk, initialSample, error = null;
            try {
                const knownText=Object.hasOwn(languages,info.fileName.split('.').pop().toLowerCase());
                if(this.sample && !knownText && !saved?.dirty){
                    const sample=await this.sample(info.filePath);
                    if(info.kind!=='text' || sample.kind==='hex' || sample.kind==='metadata'){
                        initialSample=sample;
                        disk={binary:true,size:sample.size};
                    }
                }
                if(!disk)disk=await this.read(info.filePath);
            }
            catch (e) { if (!saved) throw e; error = e.message; if (saved.preview) info.kind = 'binary'; }
            if (this.tabs.has(info.id)) return this.tabs.get(info.id);
            const draft=typeof saved?.content==='string' && (saved.dirty || !!error);
            const content=typeof disk==='string'?disk:disk?.content;
            info.size=disk?.size;
            if (!draft && disk?.binary && info.kind==='text') info.kind='binary';
            if (!draft && info.kind !== 'text') {
                const tab = {...info, initialSample, model:null, dirty:false, error, saving:null,baseVersion:disk?.version,
                    previewState:saved?.previewState && typeof saved.previewState === 'object' ? saved.previewState : {}};
                this.tabs.set(tab.id, tab);
                return tab;
            }
            // Never adopt a freshly read token as the base of a restored draft.
            const model=this.createModel(info,draft?saved.content:content);
            const tab = { ...info,model,baseVersion:draft?saved.baseVersion:disk?.version,
                lastSavedContent:draft?saved.lastSavedContent:model.getValue(),viewState:saved?.viewState || null,
                dirty:false,error,saving:null,decorations:[],failures:0,retryAt:0 };
            if (draft && !error && (disk?.binary || disk?.version!==tab.baseVersion)) {
                if (model.getValue()===content && !disk.binary) {
                    tab.lastSavedContent=content;
                    tab.baseVersion=disk.version;
                } else tab.conflict=disk;
            }
            tab.dirty = !!tab.conflict || tab.model.getValue() !== tab.lastSavedContent || !!(draft && saved.dirty && error);
            this.tabs.set(tab.id, tab);
            tab.subscription = model.onDidChangeContent(() => {
                tab.dirty = !!tab.conflict || !!tab.uncertain || model.getValue() !== tab.lastSavedContent;
                this.persist(); this.changed(tab);
            });
            return tab;
        }
        async restore() {
            let saved;
            try {
                saved = JSON.parse(this.storage.getItem(this.key));
                if (saved?.expires<=this.now()) {this.storage.removeItem(this.key);return;}
            } catch { return; }
            if (!saved || saved.version !== 1 || !Array.isArray(saved.tabs)) return;
            this.restoring = true;
            try {
                for (const tab of saved.tabs) {
                    if (typeof tab.content !== 'string' && !tab.preview) continue;
                    try { await this.open(tab.filePath, tab); } catch {this.storageError=Error('Restaurare incompletă');}
                }
                this.activeId = this.tabs.has(saved.activeId) ? saved.activeId : this.tabs.keys().next().value || null;
            } finally { this.restoring = false; }
        }
        async check(tab,force=false) {
            if (!tab?.model || tab.checking || tab.saving || (tab.conflict && !force)) return;
            const base=tab.baseVersion;
            const probe=Symbol();
            const current=()=>this.tabs.get(tab.id)===tab && tab.checking===probe && !tab.saving && tab.baseVersion===base;
            tab.checking=probe;
            try {
                if (!force && this.probe && base && (await this.probe(tab.filePath)).version===base) {
                    if(current() && !tab.dirty)tab.error=null;
                    return;
                }
                if(!current())return;
                const disk=await this.read(tab.filePath);
                if (!current())return;
                if (disk.version!==base || !base || force) {
                    if (disk.content===tab.model.getValue() && !disk.binary) {
                        Object.assign(tab,{lastSavedContent:disk.content,baseVersion:disk.version,dirty:false,
                            uncertain:false,conflict:null,error:null,failures:0,retryAt:0});
                    } else {
                        // The read succeeded. Autosave is paused for the student's
                        // choice, so an earlier connection/retry notice is stale.
                        tab.conflict=disk;
                        tab.error=null;
                    }
                    this.persist();
                }
            } catch (e) {
                if(current())tab.error=e.message;
            } finally {
                if(tab.checking===probe) {
                    tab.checking=false;
                    if(this.tabs.get(tab.id)===tab)this.changed(tab);
                }
            }
        }
        async resolve(tab,choice) {
            if (!tab?.conflict || tab.saving || tab.checking || !['mine','disk'].includes(choice))return false;
            const disk=tab.conflict;
            if (!disk.version || disk.binary || !this.retain(tab)) {
                tab.error='Copiază textul înainte de a continua.';
                this.changed(tab);
                return false;
            }
            Object.assign(tab,{baseVersion:disk.version,lastSavedContent:disk.content,conflict:null,
                error:null,uncertain:false,failures:0,retryAt:0});
            if (choice==='disk') {
                tab.model.setValue(disk.content);
                tab.lastSavedContent=tab.model.getValue();
            }
            tab.dirty=tab.model.getValue()!==tab.lastSavedContent;
            this.persist(); this.changed(tab);
            return choice==='disk' || this.save(tab);
        }
        auto(tab) {
            if (!tab?.dirty || tab.saving || tab.checking || tab.conflict || tab.retryAt>this.now())return false;
            return this.save(tab);
        }
        async save(tab) {
            if (!tab?.model) return true;
            if (tab.saving) {
                if (!await tab.saving) return false;
                return tab.dirty ? this.save(tab) : true;
            }
            if (tab.conflict) return false;
            if (!tab.dirty) return !tab.error;
            if (this.probe && !tab.baseVersion) {
                await this.check(tab,true);
                return !tab.dirty && !tab.conflict;
            }
            const content=tab.model.getValue(),base=tab.baseVersion;
            // Manual save supersedes a pending visibility/focus probe. Its response
            // must never mask a new conflict or block the post-conflict read.
            tab.checking=false;
            let conflict=false;
            tab.saving=(async()=>{
                try {
                    const response=await this.write(tab.filePath,content,base);
                    if (base && !response?.version)throw Error('Salvare neconfirmată');
                    Object.assign(tab,{baseVersion:response?.version,lastSavedContent:content,error:null,
                        uncertain:false,failures:0,retryAt:0});
                    return true;
                } catch (e) {
                    tab.error=e.message || 'Salvare neconfirmată';
                    tab.uncertain=true;
                    tab.retryAt=this.now()+Math.min(60000,2000*2**Math.min(5,tab.failures++));
                    if (['CONFLICT','MISSING'].includes(e.code)) {
                        conflict=true;
                        tab.conflict={unavailable:true};
                    }
                    return false;
                }
            })();
            const ok=await tab.saving;
            tab.saving=null;
            tab.dirty=!!tab.uncertain || tab.model.getValue()!==tab.lastSavedContent;
            this.persist();this.changed(tab);
            if (conflict)await this.check(tab,true);
            return ok;
        }
        async close(tab) {
            if (!tab || tab.conflict || ((tab.dirty || tab.saving) && !await this.save(tab)) || tab.dirty || tab.conflict) return false;
            tab.subscription?.dispose(); tab.model?.dispose(); tab.disposePreview?.(); this.tabs.delete(tab.id);
            this.persist(); return true;
        }
    }
    root.EduWorkspace = { WorkspaceState, fileInfo, openRequest, previewKind };
    if (typeof module !== 'undefined') module.exports = root.EduWorkspace;
})(typeof window !== 'undefined' ? window : globalThis);
