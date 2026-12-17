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
