const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

test('manual browser fixtures serve synthetic samples and keep other files private', async t => {
    const app = require('express')();
    require('./browser-fixtures.cjs')(app);
    const server = await require('./loopback.cjs')(app);
    t.after(() => new Promise(resolve => server.close(resolve)));
    const get = name => fetch('http://127.0.0.1:' + server.address().port + '/tests/' + name);
    for (const name of ['browser.html', 'browser-tests.js', 'preview-sample.docx', 'preview-sample.pdf']) {
        const response = await get(name);
        assert.equal(response.status, 200);
        const dir = name.endsWith('.pdf') ? 'fixtures' : '.';
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(path.join(__dirname, dir, name)));
    }
    for (const name of ['security-fixture.cjs', 'backups/data.json', '.env', 'fixtures/preview-sample.pdf']) {
        assert.equal((await get(name)).status, 404);
    }
});

test('Workspace browser fixture isolates one file, requires a session and rejects stale text', async t=>{
    const f=await require('../frontend/qa/workspace-serve.cjs')();
    t.after(()=>f.close());
    await require('./loopback.cjs')(f.server);
    const origin='http://127.0.0.1:'+f.server.address().port;
    const headers={Origin:origin,'Content-Type':'application/json','X-EduCode-Request':'1'};
    const filePath='/home/student/workspace/Test/main.py';
    const post=(route,body)=>fetch(origin+'/api/'+route,{method:'POST',headers,body:JSON.stringify(body)});
    assert.equal((await post('fs/inspect',{filePath})).status,401);
    const login=await post('login',{email:'security@example.test',parola:'Local-test-passphrase-2026!'});
    headers.Cookie=login.headers.get('set-cookie').split(';')[0];
    const read=async()=> (await post('fs/inspect',{filePath})).json();
    const base=await read();
    assert.match(base.version,/^[a-f0-9]{64}$/);
    const missing=await post('fs/inspect',{filePath:'/tmp/unrelated'});
    assert.equal(missing.status,409);
    const denied=await missing.json();
    assert.equal(denied.code,'MISSING');
    assert.equal(denied.content,undefined);
    const write=content=>post('fs/write',{filePath,content,baseVersion:base.version});
    assert.equal((await write('B')).status,200);
    assert.equal((await write('C')).status,409);
    assert.equal((await read()).content,'B');
});
