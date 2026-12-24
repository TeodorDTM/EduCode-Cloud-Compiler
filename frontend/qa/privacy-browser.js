// Run only against privacy-serve.cjs in an isolated dev-browser profile.
const origin='http://127.0.0.1:3172';
const a=await browser.newPage(),b=await browser.newPage(),errors=[];
const assert=(ok,step)=>{if(!ok)throw Error(step);};
async function visit(page,path){
    const res=await page.goto(origin+path);
    assert(res.headers()['x-educode-fixture']==='workspace' && new URL(page.url()).origin===origin,'wrong server');
    assert(res.headers()['cache-control']==='no-store' && res.headers()['referrer-policy']==='no-referrer','headers');
}
async function login(page,address){
    await visit(page,'/auth?action=login');
    await page.evaluate(email=>{
        document.getElementById('login-email').value=email;
        document.getElementById('login-password').value='Local-test-passphrase-2026!';
        document.getElementById('form-login').requestSubmit();
    },address);
    await page.waitForFunction(()=>location.pathname==='/home' && document.getElementById('greeting-name')?.textContent.length);
}
async function clean(page){
    assert(await page.evaluate(async()=>{
        const all=[document.body.innerText,JSON.stringify(localStorage),JSON.stringify(sessionStorage),
            ...Array.from(document.querySelectorAll('input'),input=>input.value)].join(' ');
        return !/FIRST-PRIVATE|security@example.test/.test(all) && !(await caches.keys()).length &&
            !(await indexedDB.databases()).length && !document.cookie.includes('session');
    }),'previous student state');
}
async function seed(page){
    await page.evaluate(async()=>{
        for(const key of ['educode_workspace_v1_1','educode_workspace_v1_1_recovery','synq_upload_v1_1',
            'synq_run_v1_1','educode_project_terminals_v1_1','educode_term_buf_1_1','educode_terminal_tabs_1'])
            sessionStorage.setItem(key,'FIRST-PRIVATE');
        localStorage.setItem('legacy','FIRST-PRIVATE');
        await (await caches.open('student')).put('/private',new Response('FIRST-PRIVATE'));
        await new Promise(resolve=>{
            const db=indexedDB.open('FIRST-PRIVATE');
            db.onsuccess=()=>{db.result.close();resolve();};
        });
    });
}
try{
    for(const page of [a,b]){
        await page.setRequestInterception(true);
        page.on('request',req=>void (req.url().startsWith(origin+'/')?req.continue():req.abort()));
        page.on('pageerror',err=>errors.push(err.name));
    }
    await login(a,'security@example.test');
    assert(await a.evaluate(()=>!document.documentElement.outerHTML.includes('security@example.test') && !localStorage.length),'minimal profile');
    await visit(a,'/profile');
    await a.waitForFunction(()=>document.getElementById('profile-email-display').textContent==='security@example.test');
    await visit(b,'/home');
    await seed(a);await seed(b);
    await a.click('[data-logout="current"]');
    for(const page of [a,b]){
        await page.waitForFunction(()=>location.pathname==='/auth');
        await clean(page);
    }
    await login(b,'other@example.test');
    await clean(b);
    await a.goBack();
    await a.waitForFunction(()=>document.visibilityState==='visible'||document.readyState==='complete');
    await clean(a);
    await visit(a,'/profile');
    await a.waitForFunction(()=>document.getElementById('profile-email-display').textContent==='other@example.test');
    await clean(a);
    console.log('PASS logout, two tabs, Back, clean storage, new owner');
    await seed(a);
    await login(b,'security@example.test');
    await a.waitForFunction(()=>location.pathname==='/auth');
    await clean(a);await clean(b);
    console.log('PASS account switch');
    await visit(b,'/profile');
    await b.waitForFunction(()=>!document.querySelector('#btn-delete-account').disabled);
    await b.type('#delete-password','Local-test-passphrase-2026!');
    await b.click('#btn-delete-account');
    await b.waitForSelector('dialog[open]');
    assert(await b.evaluate(()=>document.querySelector('dialog').innerText.includes('7 zile')),'hold period');
    await b.keyboard.press('Escape');
    await b.waitForFunction(()=>!document.querySelector('dialog')&&!document.querySelector('#delete-password').value);
    await b.evaluate(()=>{
        EduPrivacy.register({dirty:()=>true,save:async()=>false,download(){}});
    });
    await b.click('[data-logout="current"]');
    await b.waitForSelector('#leave-title');
    assert(await b.evaluate(()=>document.querySelector('#leave-title').textContent.includes('nesalvate')
        && document.activeElement.textContent==='Continuă lucrul' && document.querySelector('dialog').innerText.includes('Descarcă')),'draft warning');
    await b.click('dialog .primary');
    await b.waitForFunction(()=>document.querySelector('#leave-detail')?.textContent.includes('diferențele'));
    await b.keyboard.press('Escape');
    await b.evaluate(()=>EduPrivacy.register(null));
    await b.click('[data-logout="current"]');
    await b.waitForFunction(()=>location.pathname==='/auth');
    console.log('PASS unsaved work warning, failed save and keyboard return');
    await login(b,'security@example.test');
    await visit(a,'/home');
    await visit(b,'/profile');
    await b.waitForFunction(()=>!document.querySelector('#btn-delete-account').disabled);
    await seed(a);await seed(b);
    await b.type('#delete-password','Local-test-passphrase-2026!');
    await b.click('#btn-delete-account');
    await b.waitForSelector('dialog[open] .danger');
    await b.click('dialog .danger');
    await b.waitForFunction(()=>document.querySelector('#login-error')?.textContent.includes('administratorul'));
    await a.waitForFunction(()=>location.pathname==='/auth');
    await clean(a);await clean(b);
    assert(await b.evaluate(async()=> (await fetch('/api/session')).status===401),'session revoked');
    console.log('PASS deletion request, recovery message and remote tab cleanup');
    assert(!errors.length,'browser error: '+errors.join(','));
    console.log('PASS reauthentication, window and keyboard cancellation');
}finally{await a.close();await b.close();}
