// Run with dev-browser against a fresh transfers-serve.cjs only.
const p=await browser.newPage(),origin='http://127.0.0.1:3169';
const assert=(ok,step)=>{if(!ok)throw Error(step);};
try{
    await p.setRequestInterception(true);
    p.on('request',req=>{
        if(req.url().startsWith(origin+'/'))void req.continue();
        else void req.abort();
    });
    const first=await p.goto(origin+'/auth?action=login');
    assert(first.headers()['x-educode-fixture']==='transfers' && new URL(p.url()).origin===origin,'wrong server');
    assert(await p.evaluate(async()=>fetch('/api/login',{method:'POST',
        headers:{'Content-Type':'application/json','X-EduCode-Request':'1'},
        body:JSON.stringify({email:'security@example.test',parola:'Local-test-passphrase-2026!'})}).then(r=>r.ok)),'login');
    await p.goto(origin+'/explorer');
    const sample='[data-name="sample.svg"]';
    await p.waitForSelector(sample);
    await p.focus(sample);await p.keyboard.press('Enter');
    await p.waitForFunction(()=>document.querySelector('#det-preview').textContent.includes('<svg>'));
    assert(await p.evaluate(()=>!document.querySelector('#det-preview svg')),'inert sample');
    const select=()=>p.evaluate(()=>{
        const f=new File([new Uint8Array(1572864).fill(17)],'resume.bin');
        const dt=new DataTransfer();dt.items.add(f);
        const input=document.querySelector('#file-input');
        input.files=dt.files;input.dispatchEvent(new Event('change'));
    });
    await p.click('#btn-upload');
    await select();
    await p.waitForFunction(()=>document.querySelector('.xupload-progress')?.value===33);
    await p.click('.xupload-item .upload-choices button');
    await p.waitForFunction(()=>document.querySelector('.xupload-item-status').textContent==='În pauză');
    await p.reload();
    await p.click('#btn-upload');
    await p.waitForSelector('.transfer-recovery');
    const indices=[];
    p.on('request',r=>{if(r.url().endsWith('/chunk'))indices.push(JSON.parse(r.postData()).index);});
    await select();
    await p.waitForSelector('.xupload-item[data-state=done]',{timeout:15000});
    assert(indices.length && !indices.includes(0),'confirmed progress lost');
    await p.click('#btn-cancel-upload');
    await p.waitForSelector('[data-name="resume.bin"]');
    await p.click('[data-name="resume.bin"]');
    await p.waitForFunction(()=>document.querySelector('#det-preview').textContent.startsWith('HEX'));
    await p.evaluate(()=>{
        // A fake destination avoids writing to a real Downloads folder.
        window.showSaveFilePicker=async()=>({createWritable:async()=>({
            async write(bytes){if(bytes.some(b=>b!==17))throw Error();},
            async close(){},async abort(){}
        })});
    });
    await p.click('#det-download button');
    await p.waitForFunction(()=>document.querySelector('#det-download').textContent.includes('verificată'));
    console.log('PASS Explorer · tastatură, SVG, pauză, reîncărcare, fragmente',indices,'HEX și descărcare');
}finally{await p.close();}
