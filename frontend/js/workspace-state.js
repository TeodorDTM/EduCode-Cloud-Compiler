/* Serializable workspace state and per-file save queues. No Monaco objects are stored. */
(function (root) {
    const ROOT = '/home/student/workspace/';
    const languages = { py:'python', cpp:'cpp', c:'c', h:'cpp', hpp:'cpp', js:'javascript', ts:'typescript', sh:'shell', bash:'shell', html:'html', css:'css', json:'json', xml:'xml', md:'markdown', txt:'plaintext', csv:'plaintext' };
    function fileInfo(filePath) {
        if (typeof filePath !== 'string' || !filePath.startsWith(ROOT) || /[\x00-\x1f\\]/.test(filePath) || filePath.split('/').includes('..')) throw new Error('Invalid workspace path');
        const parts = filePath.slice(ROOT.length).split('/').filter(p => p && p !== '.');
        if (!parts.length) throw new Error('Select a file');
        const fileName = parts[parts.length - 1];
        return { id: ROOT + parts.join('/'), filePath: ROOT + parts.join('/'), fileName,
            projectName: parts.length > 1 ? parts[0] : '', language: languages[fileName.split('.').pop().toLowerCase()] || 'plaintext' };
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
        constructor({ storage, userId, read, write, createModel, changed = () => {} }) {
            Object.assign(this, { storage, read, write, createModel, changed });
            this.key = `educode_workspace_v1_${userId}`;
            this.tabs = new Map();
            this.activeId = null;
            this.restoring = false;
            this.storageError = null;
        }
        get active() { return this.tabs.get(this.activeId) || null; }
        persist() {
            if (this.restoring) return;
            try {
                this.storage.setItem(this.key, JSON.stringify({ version:1, activeId:this.activeId,
                    tabs:[...this.tabs.values()].map(t => ({ filePath:t.filePath, content:t.model.getValue(),
                        lastSavedContent:t.lastSavedContent, dirty:t.dirty, viewState:t.viewState })) }));
                this.storageError = null;
            } catch (e) { this.storageError = e; }
        }
        async open(filePath, saved) {
            const info = fileInfo(filePath);
            if (this.tabs.has(info.id)) return this.tabs.get(info.id);
            let content, error = null;
            try { content = await this.read(info.filePath); }
            catch (e) { if (!saved) throw e; error = e.message; }
            // A clean cache is refreshed from disk. A draft always wins over disk.
            const useDraft = saved && (saved.dirty || error);
            const tab = { ...info, model:this.createModel(info, useDraft ? saved.content : content),
                lastSavedContent:useDraft ? saved.lastSavedContent : content, viewState:saved?.viewState || null,
                dirty:false, error, saving:null, decorations:[] };
            tab.dirty = tab.model.getValue() !== tab.lastSavedContent;
            this.tabs.set(tab.id, tab);
            tab.subscription = tab.model.onDidChangeContent(() => {
                tab.dirty = tab.model.getValue() !== tab.lastSavedContent;
                this.persist(); this.changed(tab);
            });
            return tab;
        }
        async restore() {
            let saved;
            try { saved = JSON.parse(this.storage.getItem(this.key)); } catch { return; }
            if (!saved || saved.version !== 1 || !Array.isArray(saved.tabs)) return;
            this.restoring = true;
            try {
                for (const tab of saved.tabs) {
                    if (typeof tab.content !== 'string') continue;
                    try { await this.open(tab.filePath, tab); } catch (e) { console.error(e); }
                }
                this.activeId = this.tabs.has(saved.activeId) ? saved.activeId : this.tabs.keys().next().value || null;
            } finally { this.restoring = false; }
        }
        async save(tab) {
            if (!tab) return true;
            if (tab.saving) {
                if (!await tab.saving) return false;
                return tab.dirty ? this.save(tab) : true;
            }
            if (!tab.dirty) return !tab.error;
            const content = tab.model.getValue();
            tab.saving = (async () => {
                try {
                    await this.write(tab.filePath, content);
                    tab.lastSavedContent = content;
                    tab.error = null;
                    return true;
                } catch (e) { tab.error = e.message; return false; }
                finally {
                    tab.dirty = tab.model.getValue() !== tab.lastSavedContent;
                    this.persist(); this.changed(tab);
                }
            })();
            const ok = await tab.saving;
            tab.saving = null;
            this.changed(tab);
            return ok;
        }
        async close(tab) {
            if (!tab || (tab.dirty && !await this.save(tab)) || tab.dirty) return false;
            tab.subscription.dispose(); tab.model.dispose(); this.tabs.delete(tab.id);
            this.persist(); return true;
        }
    }
    root.EduWorkspace = { WorkspaceState, fileInfo, openRequest };
    if (typeof module !== 'undefined') module.exports = root.EduWorkspace;
})(typeof window !== 'undefined' ? window : globalThis);
