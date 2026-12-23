// Run with dev-browser against a fresh workspace-serve.cjs fixture only.
const origin='http://127.0.0.1:3168';
const file=origin+'/workspace?name=Test&lang=python';
const first=await browser.newPage(), second=await browser.newPage();
const assert=(ok,step)=>{if(!ok)throw Error(step);};
const value=page=>page.evaluate(()=>window.editor.getValue());
async function status(page,expected) {
    await page.waitForFunction(text=>document.getElementById('status-autosave').textContent===text,
        {timeout:14000},expected);
}
async function chord(page,keys,key) {
    for(const k of keys)await page.keyboard.down(k);
    try {await page.keyboard.press(key);}
    finally {for(const k of keys.reverse())await page.keyboard.up(k);}
}
async function edit(page,text) {
    await page.bringToFront();
    await page.click('#monaco-editor .view-lines');
    await chord(page,['Control'],'a');
    await page.keyboard.sendCharacter(text);
    assert(await value(page)===text,'Monaco edit');
}
async function saveFirst(text) {
    await edit(first,text);
    await chord(first,['Control'],'s');
    await status(first,'Salvat');
}
async function conflict(local,disk) {
    await second.setOfflineMode(true);
    try {
        await edit(second,local);
        await status(second,'Nesalvat · Conexiune întreruptă. Reîncercăm în curând.');
        await saveFirst(disk);
    } finally {await second.setOfflineMode(false);}
    await second.bringToFront();
    await status(second,'Nesalvat · conflict');
    assert(await value(second)===local,'local draft');
}
async function recovered(key,expected) {
    await second.click('#revision-old-'+key);
    assert(await second.evaluate(text=>{
        const area=document.getElementById('revision-text');
        return area.value===text && area.selectionStart===0 && area.selectionEnd===text.length;
    },expected),'recovery: '+key);
    await second.keyboard.press('Escape');
}
try {
    const response=await first.goto(origin+'/auth?action=login');
    assert(response.headers()['x-educode-fixture']==='workspace' && new URL(first.url()).origin===origin,'wrong server');
    const login=await first.evaluate(async()=>fetch('/api/login',{method:'POST',
        headers:{'Content-Type':'application/json','X-EduCode-Request':'1'},
        body:JSON.stringify({email:'security@example.test',parola:'Local-test-passphrase-2026!'})}).then(r=>r.ok));
    assert(login,'fixture login');
    for(const page of [first,second]) {
        // Exercise the selectable text fallback without modifying a system clipboard.
        await page.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}));
        await page.goto(file,{timeout:25000});
        await page.waitForFunction(()=>window.editor?.getModel?.(),{timeout:15000});
        assert(await value(page)==='print("A")','start a fresh fixture');
    }
    await conflict('local C','disk B');
    await chord(second,['Alt','Shift'],'s');
    assert(await second.evaluate(()=>document.activeElement.id==='revision-local'),'keyboard focus');
    for(const key of ['Tab','Tab','Enter'])await second.keyboard.press(key);
    await second.waitForFunction(()=>{
        const pane=document.getElementById('revision-diff');
        return !pane.hidden && pane.querySelector('.original .view-lines')?.textContent.replace(/\s/g,'')==='diskB'
            && pane.querySelector('.modified .view-lines')?.textContent.replace(/\s/g,'')==='localC';
    });
    await second.keyboard.press('Escape');
    assert(await second.evaluate(()=>editor.hasTextFocus() && document.getElementById('revision-diff').hidden),'Escape');
    await second.setViewport({width:390,height:768});
    assert(await second.evaluate(()=>['revision-mine','revision-disk','status-autosave'].every(id=>{
        const box=document.getElementById(id).getBoundingClientRect();
        return box.width>0 && box.height>0 && box.left>=0 && box.right<=innerWidth && box.top>=0 && box.bottom<=innerHeight;
    })),'narrow viewport');
    await second.click('#revision-disk');
    await status(second,'Salvat');
    assert(await value(second)==='disk B','take disk');
    await recovered('local','local C');
    await recovered('disk','disk B');
    console.log('PASS offline, reconnect, keyboard diff, 390px, disk choice and both recovery texts');
    await second.setViewport({width:1280,height:720});
    await conflict('local E','disk D');
    await saveFirst('disk F');
    await second.bringToFront();
    const stale=second.waitForResponse(r=>r.url()===origin+'/api/fs/write' && r.status()===409);
    await second.click('#revision-mine');
    await stale;
    await second.waitForSelector('#revision-remote',{visible:true});
    await second.click('#revision-remote');
    assert(await second.evaluate(()=>document.getElementById('revision-text').value==='disk F'),'recheck after 409');
    await second.keyboard.press('Escape');
    await second.click('#revision-mine');
    await status(second,'Salvat');
    await recovered('disk','disk F');
    await second.reload();
    await second.waitForFunction(()=>window.editor?.getModel?.() && editor.getValue()==='local E');
    await status(second,'Salvat');
    await recovered('disk','disk F');
    console.log('PASS conditional keep, second conflict, retry and recovery after reload');
} finally {
    await Promise.all([first.close(),second.close()]);
}
