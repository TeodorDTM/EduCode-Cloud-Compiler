/* Build results belong to one model version. Live Python checks never save drafts. */
(function(root) {
    'use strict';
    function initialize({status, clear, apply, request, active, delay = 600}) {
        const entries = new Map();
        function render(tab) {
            const state = entries.get(tab)?.state;
            status.style.display = state ? 'flex' : 'none';
            if (!state) return;
            status.className = 'debug-status ' + state.kind;
            status.textContent = state.text;
        }
        function invalidate(tab) {
            const entry = entries.get(tab);
            if (!entry) return;
            entry.sequence++;
            entry.state = null;
            clearTimeout(entry.timer);
            entry.abort?.abort();
            clear(tab);
            if (active() === tab) render(tab);
        }
        function track(tab) {
            if (!tab?.model || entries.has(tab)) return;
            const entry = {sequence:0, state:null};
            entries.set(tab, entry);
            entry.change = tab.model.onDidChangeContent(() => {
                invalidate(tab);
                if (tab.language === 'python') entry.timer = setTimeout(() => live(tab), delay);
            });
            tab.model.onWillDispose(() => {
                invalidate(tab); entry.change.dispose(); entries.delete(tab);
            });
            if (tab.language === 'python') entry.timer = setTimeout(() => live(tab), delay);
        }
        function begin(tab, text = 'Building…') {
            track(tab); invalidate(tab);
            const entry = entries.get(tab);
            entry.state = {kind:'checking',text};
            if (active() === tab) render(tab);
            return {tab, sequence:entry.sequence, version:tab.model.getVersionId()};
        }
        function current(ticket) {
            return !ticket.tab.model.isDisposed() && entries.get(ticket.tab)?.sequence === ticket.sequence &&
                ticket.tab.model.getVersionId() === ticket.version;
        }
        function finish(ticket, data) {
            if (!current(ticket)) return false;
            const {tab} = ticket;
            clear(tab);
            apply(data.output || '', tab);
            entries.get(tab).state = data.errorCount ? {kind:'error',text:`${data.errorCount} error(s)`} :
                {kind:'success',text:'Build successful'};
            if (active() === tab) render(tab);
            return true;
        }
        function fail(ticket, text = 'Build unavailable') {
            if (!current(ticket)) return;
            entries.get(ticket.tab).state = {kind:'error',text};
            if (active() === ticket.tab) render(ticket.tab);
        }
        async function live(tab) {
            if (tab.model.isDisposed()) return;
            const ticket = begin(tab, 'Checking…');
            const abort = new AbortController();
            entries.get(tab).abort = abort;
            try {
                const data = await request(tab, abort.signal);
                finish(ticket, data);
            } catch (error) {
                if (error.name !== 'AbortError') fail(ticket, 'Live analysis unavailable');
            }
        }
        return {track, begin, current, finish, fail, render};
    }
    if (typeof module === 'object') module.exports = {initialize};
    else root.EduBuildDiagnostics = {initialize};
})(typeof globalThis !== 'undefined' ? globalThis : this);
