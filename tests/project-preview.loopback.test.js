const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');
const express = require('express');
const jwt = require('jsonwebtoken');
const sqlite3 = require('sqlite3');

async function fixture(t) {
    const db = new sqlite3.Database(':memory:');
    const run = (sql, args = []) => new Promise((resolve, reject) => db.run(sql, args, err => err ? reject(err) : resolve()));
    await run('CREATE TABLE projects (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, lang TEXT)');
    await run('INSERT INTO projects VALUES (1, 7, ?, ?), (2, 8, ?, ?), (3, 7, ?, ?), (4, 7, ?, ?), (5, 7, ?, ?)',
        ['Proiect ă', 'python', 'Private', 'cpp', '../escape', 'python', 'C example', 'c', 'C++ example', 'cpp']);
    await require('../backend/models/projectPathMigration')(db);
    const state = { reads: [], dbReads: 0, content: 'print("Hello")', readError: null, dbError: false };
    const secret = require('node:crypto').randomBytes(32).toString('hex');
    const backendRequire = createRequire(path.resolve(__dirname, '../backend/server.js'));
    const authModule = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../backend/middleware/auth.js'), 'utf8'), {
        require:name=>name==='../security'?{resolve:async req=>{try{return jwt.verify(req.headers.authorization?.split(' ')[1],secret);}catch{return null;}}}:backendRequire(name), module:authModule, process: { env: { JWT_SECRET: secret } }
    });
    let app;
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../backend/server.js'), 'utf8'), {
        require(name) {
            if (name === 'http') return { createServer(value) { app = value; return { listen() {},on(){} }; } };
            if (name === 'socket.io') return { Server:class {on(){} use(){}} };
            if (name === 'dotenv') return { config() {} };
            if (name === './middleware/auth') return authModule.exports;
            if(name==='./security')return {events:{on(){}},ready:Promise.resolve()};
            if(name==='./middleware/httpSecurity')return {headers:(q,r,n)=>n(),apiGate:(q,r,n)=>n(),accountLimits:(q,r,n)=>n(),uploadGuard:(q,r,n)=>n(),pages(){}};
            if (name === './models/db') return {
                get(sql, args, callback) {
                    state.dbReads++;
                    if (state.dbError) return callback(Error('private DB details'));
                    return db.get(sql, Array.from(args), callback);
                }
            };
            if (name === './controllers/authController' || name === './services/emailService') return {};
            if (name === './services/oauthService') return { createOAuthRouter: () => express.Router() };
            if (name === './services/terminalSessions') return class {};
            if (name === './services/dockerService') return {
                async readWorkspaceFile(...args) {
                    state.reads.push(args);
                    if (state.readError) throw state.readError;
                    return state.content;
                }
            };
            return backendRequire(name);
        },
        module:{exports:{}}, __dirname:path.resolve(__dirname, '../backend'), process: { env: {} }, console, Buffer
    });
    const server = await require('./loopback.cjs')(app);
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        await new Promise(resolve => db.close(resolve));
    });
    const call = (endpoint = '1', userId = 7, extra = '') => fetch(`http://127.0.0.1:${server.address().port}/api/projects/${endpoint}/preview${extra}`, {
        headers: userId === null ? {} : { Authorization: 'Bearer ' + (userId === 'invalid' ? 'invalid' : jwt.sign({ userId }, secret)) }
    });
    return { state, call };
}

test('project preview requires a valid session before database or file access', async t => {
    const f = await fixture(t);
    assert.equal((await f.call('1', null)).status, 401);
    assert.equal((await f.call('1', 'invalid')).status, 401);
    assert.equal(f.state.dbReads, 0);
    assert.equal(f.state.reads.length, 0);
});

test('project preview uses the authenticated owner and derives the main file from the database', async t => {
    const f = await fixture(t);
    const response = await f.call('1', 7, '?userId=7&filePath=/etc/passwd&lang=cpp&title=Private');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { success: true, content: 'print("Hello")', fileName: 'main.py' });
    assert.deepEqual(f.state.reads, [[7, '/home/student/workspace/Proiect ă/main.py', 'snippet']]);
    assert.equal((await f.call('4')).status, 200);
    assert.equal((await f.call('5')).status, 200);
    assert.equal(f.state.reads[1][1], '/home/student/workspace/C example/main.c');
    assert.equal(f.state.reads[2][1], '/home/student/workspace/C++ example/main.cpp');
});

test('non-owned and nonexistent project IDs return the same response without reading files', async t => {
    const f = await fixture(t);
    const foreign = await f.call('2');
    const missing = await f.call('999');
    assert.equal(foreign.status, 404);
    assert.equal(missing.status, 404);
    assert.deepEqual(await foreign.json(), await missing.json());
    assert.equal(f.state.reads.length, 0);
});

test('invalid IDs and unsafe project titles cannot reach the file reader', async t => {
    const f = await fixture(t);
    for (const id of ['abc', '0', '-1', '1.5', '9007199254740992']) assert.equal((await f.call(id)).status, 400);
    assert.equal(f.state.dbReads, 0);
    assert.equal((await f.call('3')).status, 422);
    assert.equal(f.state.reads.length, 0);
});

test('empty source files remain valid and preview failures do not expose internal details', async t => {
    const f = await fixture(t);
    f.state.content = '';
    assert.equal((await (await f.call()).json()).content, '');
    f.state.readError = Error('private container and filesystem details');
    const unreadable = await f.call();
    assert.equal(unreadable.status, 422);
    assert.match((await unreadable.json()).error, /UTF-8/);
    f.state.dbError = true;
    const unavailable = await f.call();
    assert.equal(unavailable.status, 500);
    assert.doesNotMatch(await unavailable.text(), /private/);
});
