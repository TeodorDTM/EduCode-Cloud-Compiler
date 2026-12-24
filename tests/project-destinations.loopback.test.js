const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');
const express = require('express');
const jwt = require('jsonwebtoken');
const sqlite3 = require('sqlite3');
const migrate = require('../backend/models/projectPathMigration');
const { mainFile } = require('../backend/services/workspaceFiles');
const { validateProjectDirectory, validateProjectName, validateFolderName } = require('../backend/services/projectDirectories');

test('project path migration preserves custom paths and backfills legacy projects idempotently', async t => {
    const db = new sqlite3.Database(':memory:');
    t.after(() => new Promise(resolve => db.close(resolve)));
    const run = (sql, args = []) => new Promise((resolve, reject) => db.run(sql, args, error => error ? reject(error) : resolve()));
    const all = sql => new Promise((resolve, reject) => db.all(sql, (error, rows) => error ? reject(error) : resolve(rows)));
    await run('CREATE TABLE projects (id INTEGER PRIMARY KEY, title TEXT)');
    await run('INSERT INTO projects (title) VALUES (?)', ['Old Project']);
    await migrate(db);
    await run('INSERT INTO projects (title,path) VALUES (?,?)', ['New', '/home/student/cloud/Class/New']);
    await migrate(db);
    assert.deepEqual(await all('SELECT path FROM projects ORDER BY id'), [{path:'/home/student/workspace/Old Project'}, {path:'/home/student/cloud/Class/New'}]);
});

test('destinations reject traversal, prefix confusion and controls; persisted main file path uses its folder', () => {
    for (const invalid of ['relative', '', '/home/student/cloud/../workspace', '/home/student/cloud/\0', '/home/student/cloud\\foo', null]) assert.throws(() => validateProjectDirectory(invalid));
    assert.equal(validateProjectDirectory('/home/student/cloud/Class/'), '/home/student/cloud/Class');
    assert.equal(mainFile('Example','cpp','/home/student/cloud/Class/Example'), '/home/student/cloud/Class/Example/main.cpp');
    assert.equal(mainFile('Old Project','python'), '/home/student/workspace/Old Project/main.py');
    for (const invalid of ['..', '', 'a/b', 'a\\b', 'a'.repeat(81), 'a\n']) assert.throws(() => validateProjectName(invalid));
});

async function fixture(t) {
    const db = new sqlite3.Database(':memory:');
    const run = (sql, args = []) => new Promise((resolve, reject) => db.run(sql, args, error => error ? reject(error) : resolve()));
    await run('CREATE TABLE projects (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, lang TEXT, path TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)');
    await run('INSERT INTO projects(user_id,title,lang,path) VALUES(8,?,?,?)',['Private','c','/home/student/cloud/Private']);
    const state = { creates:[], lists:[], folders:[], reads:[], createError:null };
    const secret = require('node:crypto').randomBytes(32).toString('hex');
    const backendRequire = createRequire(path.resolve(__dirname,'../backend/server.js'));
    const authModule = { exports:{} };
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../backend/middleware/auth.js'),'utf8'), { require:name=>name==='../security'?{resolve:async req=>{try{return jwt.verify(req.headers.authorization?.split(' ')[1],secret);}catch{return null;}}}:backendRequire(name), module:authModule, process:{env:{JWT_SECRET:secret}} });
    let app;
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../backend/server.js'),'utf8'), {
        require(name) {
            if (name === 'http') return {createServer(value) {app=value;return {listen(){},on(){}};}};
            if (name === 'socket.io') return {Server:class {on(){} use(){}}};
            if (name === 'dotenv') return {config(){}};
            if(name==='./security')return {events:{on(){}},ready:Promise.resolve()};
            if(name==='./middleware/httpSecurity')return {headers:(q,r,n)=>n(),apiGate:(q,r,n)=>n(),accountLimits:(q,r,n)=>n(),uploadGuard:(q,r,n)=>n(),pages(){}};
            if (name === './models/db') return db;
            if (name === './middleware/auth') return authModule.exports;
            if (name === './controllers/authController' || name === './services/emailService') return {};
            if (name === './services/oauthService') return {createOAuthRouter:()=>express.Router()};
            if (name === './services/terminalSessions') return class {};
            if (name === './services/dockerService') return {
                async setupProjectInContainer(userId,name,lang,destination) {
                    state.creates.push({userId,name,lang,destination});
                    if(state.createError) throw state.createError;
                    const projectPath = destination+'/'+name;
                    return {path:projectPath,filePath:mainFile(name,lang,projectPath)};
                },
                async listProjectDestinations(userId,destination) {
                    state.lists.push({userId,destination});
                    return {success:true,path:destination,directories:[{name:'Class',path:destination+'/Class'}]};
                },
                async createProjectFolder(userId,destination,name) {
                    state.folders.push({userId,destination,name});
                    if(state.createError) throw state.createError;
                    return {success:true,path:destination+'/'+name};
                },
                async readWorkspaceFile(...args) {state.reads.push(args); return 'print("hello")';}
            };
            return backendRequire(name);
        },
        module:{exports:{}}, __dirname:path.resolve(__dirname,'../backend'),process:{env:{}},console,Buffer
    });
    const server = await require('./loopback.cjs')(app);
    t.after(async()=>{await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>db.close(resolve));});
    const call = (route,body,userId=7,method=body?'POST':'GET')=>fetch(`http://127.0.0.1:${server.address().port}/api/projects${route}`,{
        method,headers:{'Content-Type':'application/json',...(userId===null?{}:{Authorization:'Bearer '+jwt.sign({userId},secret)})},...(body?{body:JSON.stringify(body)}:{})
    });
    return {call,state};
}

test('creating and opening a custom project preserves destination and derives identity from token', async t => {
    const f=await fixture(t);
    const created=await f.call('',{name:'Demo',lang:'python',destination:'/home/student/cloud/Class',userId:7});
    assert.equal(created.status,200);
    const data=await created.json();
    assert.equal(data.project.path,'/home/student/cloud/Class/Demo');
    assert.equal(data.filePath,'/home/student/cloud/Class/Demo/main.py');
    assert.equal(data.project.user_id,7);
    assert.deepEqual(f.state.creates,[{userId:7,name:'Demo',lang:'python',destination:'/home/student/cloud/Class'}]);
    const listed=await(await f.call('/7')).json();
    assert.equal(listed.projects.length,1);
    assert.equal(listed.projects[0].path,data.project.path);
    assert.equal((await f.call('/'+data.project.id+'/preview')).status,200);
    assert.deepEqual(f.state.reads,[[7,data.filePath,'snippet']]);
});

test('old request keeps Workspace default; input failures and collisions do not create database projects', async t => {
    const f=await fixture(t);
    const defaultProject=await(await f.call('',{name:'Default',lang:'c'})).json();
    assert.equal(defaultProject.project.path,'/home/student/workspace/Default');
    for(const body of [{name:'../bad',lang:'python'},{name:'X',lang:'js'},{name:'X',lang:'c',destination:'../etc'}]) assert.equal((await f.call('',body)).status,400);
    assert.equal(f.state.creates.length,1);
    f.state.createError=Object.assign(new Error('Already exists'),{code:'EXISTS'});
    assert.equal((await f.call('',{name:'Default',lang:'c'})).status,409);
    f.state.createError=Object.assign(new Error('Folder unavailable'),{code:'DESTINATION'});
    assert.equal((await f.call('',{name:'Missing',lang:'c',destination:'/home/student/cloud/missing'})).status,400);
    assert.equal((await(await f.call('/7')).json()).projects.length,1);
});

test('destination listing, creation, project listing and deletion use authenticated owner', async t => {
    const f=await fixture(t);
    for(const [route,body] of [['/7'],['/destinations'],['',{name:'X',lang:'c'}]]) assert.equal((await f.call(route,body,null)).status,401);
    assert.equal((await f.call('/8')).status,403);
    const folders=await(await f.call('/destinations?path=%2Fhome%2Fstudent%2Fcloud&userId=7')).json();
    assert.equal(folders.path,'/home/student/cloud');
    assert.deepEqual(f.state.lists,[{userId:7,destination:'/home/student/cloud'}]);
    assert.equal((await f.call('/destinations?path=..%2Fetc')).status,400);
    assert.equal((await f.call('/1',undefined,7,'DELETE')).status,200);
    assert.equal((await(await f.call('/8',undefined,8)).json()).projects.length,1);
});

test('container root browsing and folder creation use token owner, validate names, and report collisions', async t => {
 const f=await fixture(t);
 assert.equal(validateProjectDirectory('/'),'/'); assert.equal(validateProjectDirectory('/tmp/Lessons/'),'/tmp/Lessons');
 for(const name of ['', '.', '..','a/b','a\\b','a'.repeat(256)]) assert.throws(()=>validateFolderName(name));
 assert.equal(validateFolderName('Lecții 1'),'Lecții 1');
 assert.equal((await f.call('/destinations?path=%2F')).status,200);
 assert.equal((await f.call('/destinations/folders',{path:'/tmp',name:'Lessons'},null)).status,401);
 const created=await f.call('/destinations/folders',{path:'/tmp',name:'Lessons',userId:7});
 assert.equal(created.status,200); assert.deepEqual(f.state.folders,[{userId:7,destination:'/tmp',name:'Lessons'}]);
 for(const body of [{path:'/tmp',name:'../bad'},{path:'relative',name:'A'}]) assert.equal((await f.call('/destinations/folders',body)).status,400);
 f.state.createError=Object.assign(new Error('Already exists'),{code:'EXISTS'});
 assert.equal((await f.call('/destinations/folders',{path:'/tmp',name:'Lessons'})).status,409);
});
