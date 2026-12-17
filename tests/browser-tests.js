(async () => {
    const results = document.getElementById('results'), frame = document.getElementById('app');
    function ok(value,message) { if (!value) throw Error(message); results.textContent += '\nPASS '+message; }
    const delay = ms => new Promise(r => setTimeout(r,ms));
    async function wait(fn) { for (let i=0;i<200;i++) {if(fn()) return; await delay(100);} throw Error('Timed out loading editor/CDN'); }
    async function load(url, ready) {frame.src=url; await new Promise(r=>frame.onload=r); await wait(()=>ready(frame.contentWindow)); return frame.contentWindow;}
    try {
        sessionStorage.clear();
        sessionStorage.setItem('test-files',JSON.stringify({
            '/home/student/workspace/A/main.py':'print("A")\n', '/home/student/workspace/B/main.cpp':'int main() {return 0;}\n',
            '/home/student/workspace/A/archive.zip':'binary fixture',
            '/home/student/workspace/A/sample.docx':'document fixture',
            '/home/student/workspace/A/sample.pdf':'PDF fixture',
            '/home/student/workspace/A/helpers.py':'# helper\n'+'# full file\n'.repeat(600)
        }));
        let w = await load('/workspace.html',w=>w.workspace?.tabs && w.editor);
        ok(w.workspace.tabs.size===0 && !w.document.getElementById('ws-empty').hidden,'No-state route shows empty Workspace, no Untitled');
        w = await load('/workspace.html?name=A&lang=python',w=>w.activeWorkspaceTab()?.fileName==='main.py');
        w.editor.setValue('print("draft A")\n'); w.editor.setPosition({lineNumber:1,column:8}); w.persistWorkspace();
        w = await load('/workspace.html?name=B&lang=cpp',w=>w.workspace?.tabs.size===2 && w.activeWorkspaceTab()?.fileName==='main.cpp');
        ok(w.workspace.tabs.size===2,'Home open request adds project B without replacing A');
        w.editor.setValue('int main() {return 7;}\n');
        const A='/home/student/workspace/A/main.py', B='/home/student/workspace/B/main.cpp';
        const editor = w.editor, modelA=w.workspace.tabs.get(A).model;
        w.activateWorkspaceTab(A);
        ok(w.editor===editor && w.editor.getModel()===modelA,'Switch uses one editor and separate persistent models');
        ok(w.editor.getValue()==='print("draft A")\n' && w.editor.getPosition().column===8,'Draft and cursor restore across navigation');
        w.editor.pushUndoStop();
        w.editor.executeEdits('test',[{range:new w.monaco.Range(1,1,1,1),text:'# temporary\n'}]);
        w.editor.pushUndoStop(); w.activateWorkspaceTab(B); w.activateWorkspaceTab(A);
        w.editor.trigger('test','undo');
        ok(w.editor.getValue()==='print("draft A")\n','Undo history survives switching file models');
        w.activateWorkspaceTab(B); w.persistWorkspace();
        w = await load('/workspace.html',w=>w.workspace?.tabs.size===2);
        ok(w.workspace.activeId===B && w.workspace.tabs.get(A).model.getValue()==='print("draft A")\n','Plain navbar/refresh resumes both files and active B');
        ok(w.getComputedStyle(w.document.querySelector('.ws-activity-btn.active')).backgroundColor!=='rgba(0, 0, 0, 0)','Workspace navigation icon is visibly active');
        w = await load('/workspace.html?file='+encodeURIComponent('/home/student/workspace/A/helpers.py'),w=>w.activeWorkspaceTab()?.fileName==='helpers.py');
        ok(w.workspace.tabs.size===3 && w.editor.getValue().length>4096,'Explorer opens actual helper with full content');
        w = await load('/workspace.html?name=A&lang=python',w=>w.activeWorkspaceTab()?.fileName==='main.py');
        ok(w.workspace.tabs.size===3,'Repeated file open focuses existing tab without duplicate');
        w = await load('/workspace.html?file='+encodeURIComponent('/home/student/workspace/A/archive.zip'),w=>w.activeWorkspaceTab()?.fileName==='archive.zip');
        ok(!w.activeWorkspaceTab().model && !w.document.getElementById('ws-file-preview').hidden,'Binary tab shows preview without text model');
        ok(w.document.getElementById('btn-run').disabled && w.document.getElementById('btn-debug').disabled,'Preview cannot run or compile');
        w.activateWorkspaceTab(A);
        ok(w.editor.getModel() && w.document.getElementById('ws-file-preview').hidden,'Switching back restores editor');
        for (const name of ['sample.docx','sample.pdf']) {
            const preview = await w.workspace.open('/home/student/workspace/A/'+name);
            w.activateWorkspaceTab(preview.id);
            await wait(() => name.endsWith('.docx') ? w.document.querySelector('.ws-preview-paper')?.shadowRoot.textContent.includes('Word preview works') :
                w.document.querySelector('.ws-preview-stage canvas') && w.document.querySelector('.ws-preview-message').textContent === '');
            ok(true, name+' renders with Monaco loaded in the actual Workspace page');
            w.activateWorkspaceTab(A);
            ok(w.editor.getValue()==='print("draft A")\n','Document preview does not break editor or lose drafts');
        }
        for (const tab of [...w.workspace.tabs.values()]) await w.closeWorkspaceTab(tab);
        ok(w.workspace.tabs.size===0 && !w.document.getElementById('ws-empty').hidden,'Closing last file leaves usable empty Workspace');
        w = await load('/terminal.html',w=>w.tabs?.size===1);
        for(let i=1;i<10;i++) w.createTab();
        await delay(300);
        const measure=()=>{const bar=w.document.querySelector('.term-tab-bar').getBoundingClientRect(), plus=w.document.getElementById('btn-new-tab').getBoundingClientRect(); return {top:bar.top,height:bar.height,plusTop:plus.top,plusLeft:plus.left};};
        const before=measure();
        for(const id of [10,9,8,5,3,1,6,10]) {
            w.switchTab(id); await delay(450);
            ok(JSON.stringify(measure())===JSON.stringify(before),'Terminal bar vertical geometry stable on tab '+id);
            const tab=w.tabs.get(id).tabEl.getBoundingClientRect(), bar=w.document.querySelector('.term-tab-bar').getBoundingClientRect();
            ok(tab.top>bar.top && tab.bottom<bar.bottom,'Terminal '+id+' stays inside bar borders');
            const viewport=w.document.querySelector('.term-tabs-scroll').getBoundingClientRect();
            ok(tab.left>=viewport.left-1 && tab.right<=viewport.right+1,'Active terminal '+id+' scrolls into horizontal view');
        }
        const tab=w.tabs.get(10);
        await new Promise(r=>tab.term.write('\x1b[32;1mGREEN\x1b[0m \x1b[94mBLUE\x1b[0m\r\n\x1b[38;2;12;34;56mRGB\x1b[0m',r));
        function cells(t) {const b=t.buffer.active;const out=[];for(let y=0;y<=b.baseY+b.cursorY;y++){let line=[];for(let x=0;x<t.cols;x++){const c=b.getLine(y).getCell(x);line.push([c.getChars(),c.getFgColor(),c.getFgColorMode(),c.isBold()]);}out.push(line);}return JSON.stringify(out);}
        const old=cells(tab.term); w.saveAllBuffers();
        w=await load('/terminal.html',w=>w.tabs?.size===10 && !w.tabs.get(10).restoring);
        ok(cells(w.tabs.get(10).term)===old,'ANSI bright, bold, RGB and line positions survive real xterm serialization');
        w.closeTab(10); w.saveAllBuffers();
        ok(!sessionStorage.getItem(w.BUFFER_KEY+10),'Manual terminal close deletes stored buffer');
        results.textContent+='\nALL BROWSER TESTS PASSED';
    } catch(e) {results.textContent+='\nFAIL '+e.stack;}
})();
