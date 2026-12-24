const express = require('express');
const http    = require('http');
const path    = require('path');
const { Server } = require('socket.io');
const {audit}=require('../shared/audit');
require('dotenv').config({ quiet:true,path: path.resolve(__dirname, '../.env') });

const db             = require('./models/db');
const authMiddleware = require('./middleware/auth');
const { mainFile }   = require('./services/workspaceFiles');
const { WORKSPACE_ROOT, validateProjectDirectory, validateProjectName, validateFolderName } = require('./services/projectDirectories');
const {
    registerUser, verifyUser, loginUser, resendVerification,
    forgotPassword, resetPassword, updateProfile, changePassword
} = require('./controllers/authController');
const { sendVerificationEmail, sendPasswordResetEmail } = require('./services/emailService');
const {
    createContainerForUser,
    getContainerStream, setupProjectInContainer, listProjectDestinations, createProjectFolder,
    checkSyntaxInContainer,
    saveFileInContainer, readFileFromContainer, readWorkspaceFile, writeWorkspaceFile,
    listFilesInContainer, readFilePreviewFromContainer,
    createFileInContainer, deleteInContainer,
    renameInContainer, copyInContainer, mkdirInContainer,
    uploadFileToContainer
} = require('./services/dockerService');

const {SandboxError} = require('./services/containerRuntime');
function sandboxFailure(res,error) {
    if (!(error instanceof SandboxError)) return false;
    const status={UPLOAD_GONE:404,CHUNK_CONFLICT:409,INCOMPLETE:409,HASH_MISMATCH:422,DESTINATION:400,CONFLICT:409,EXISTS:409,MISSING:409,BASE_REQUIRED:428,NO_SPACE:507,FILE_LIMIT:413,
        UNSAFE:400,INVALID_REQUEST:400,INVALID_NAME:400,INTERRUPTED:400,RATE_LIMIT:429}[error.code]||503;
    res.status(status).json({success:false,code:error.code,error:error.message,version:error.version,partial:error.partial});
    return true;
}

const app    = express();
const server = http.createServer(app);
server.headersTimeout=15000;
server.requestTimeout=120000;
const security = require('./security');
const deletion=require('./services/accountDeletion');
const deletions=deletion.worker(security,{
    manager:(id,op)=>require('./services/containerRuntime').runtime.run(id,{op}),
    notify:require('./services/emailService').sendDeletionEmail
});
const ready=security.ready;
let stopWorker;
server.on('listening',()=>{stopWorker=deletions.schedule();});
server.on('close',()=>stopWorker?.());
const protection = require('./middleware/httpSecurity');
app.disable('x-powered-by');
app.enable('strict routing');
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY.split(',').map(v=>v.trim()));
const io = new Server(server, {maxHttpBufferSize: 6*1024*1024, connectTimeout:10000,
    allowRequest:async(req,done)=>{try{done(null,security.validOrigin(req,true)&&!await security.limit('socket-ip:'+req.socket.remoteAddress,120,60000));}catch{done(null,false);}}});

app.use(protection.headers);
app.use(async(req,res,next)=>{await ready;next();});
app.use('/api',protection.apiGate);
app.use(['/api/fs','/api/read','/api/save','/api/debug','/api/diagnostics','/api/projects'],require('./services/operationScope').monitor(security));
app.use(['/api/fs','/api/save'],(req,res,next)=>{
    if(req.method==='POST') {
        const log=()=> {
            if(!res.writableFinished || res.statusCode>=400)
                audit('file_request','deny',undefined,undefined,res.writableFinished?res.statusCode:499);
        };
        res.once('close',log);
    }
    next();
});
app.use(['/api/save','/api/fs/write'],async(req,res,next)=>{
    const retry=await security.limit('save:'+req.user.userId,36,60000);
    if(retry)return res.set('Retry-After',String(retry)).status(429).json({success:false,code:'RATE_LIMIT',error:'Prea multe salvări. Reîncercăm în curând.'});
    next();
});
const transfers=require('./services/transfers');
app.use('/api/fs/transfers',transfers.router(sandboxFailure,security,authMiddleware,protection.uploadGuard));
app.use('/api/fs/upload',protection.uploadGuard,express.json({limit:'22mb'}));
app.use(['/api/login','/api/register','/api/verify','/api/forgot-password','/api/reset-password','/api/resend-verification','/api/change-password','/api/account','/api/oauth/complete'],express.json({limit:'16kb'}));
app.use(express.json({limit:'6mb'}));
app.use('/api',(req,res,next)=>{req.body ||= {};if(typeof req.body!=='object'||Array.isArray(req.body))return res.status(400).json({success:false,error:'Invalid request body.'});next();});
app.use('/api',protection.accountLimits);
app.use('/api',(req,res,next)=>req.user?authMiddleware(req,res,next):next());
app.use('/api/oauth',require('./services/oauthService').createOAuthRouter({db,createContainerForUser,security}));

// ═══════════════════════════════════════════════════════════════
//  AUTH
// ═══════════════════════════════════════════════════════════════
async function finishLogin(req,res,user){
 await security.login(user,createContainerForUser);
 res.json({success:true,...await security.issue(req,res,user)});
}
app.post('/api/register',async(req,res)=>{
 try{const result=await registerUser(req.body);if(result.verificationCode)void sendVerificationEmail(result.email,result.verificationCode).catch(()=>undefined);res.json({success:true});}
 catch(error){res.status(400).json({success:false,error:'Verifică datele de înregistrare.'});}
});
app.post('/api/resend-verification',async(req,res)=>{
 try{const code=await resendVerification(req.body.email);if(code)void sendVerificationEmail(req.body.email.trim().toLowerCase(),code).catch(()=>undefined);res.json({success:true});}
 catch(error){res.status(400).json({success:false,error:'Nu am putut trimite codul.'});}
});
app.post('/api/verify',async(req,res)=>{
 try{await finishLogin(req,res,await verifyUser(req.body.email,req.body.code));}
 catch(error){if(!sandboxFailure(res,error))res.status(400).json({success:false,error:'Cod incorect sau expirat.'});}
});
app.post('/api/login',async(req,res)=>{
 try{await finishLogin(req,res,await loginUser(req.body.email,req.body.parola));}
 catch(error){if(!sandboxFailure(res,error))res.status(401).json({success:false,error:security.loginMessage(error)});}
});
app.post('/api/forgot-password',async(req,res)=>{
 try{const result=await forgotPassword(req.body.email);if(result.resetCode)void sendPasswordResetEmail(result.email,result.resetCode).catch(()=>undefined);res.json({success:true});}
 catch(error){res.status(400).json({success:false,error:'Cerere indisponibilă.'});}
});
app.post('/api/reset-password',async(req,res)=>{
 try{await resetPassword(req.body.email,req.body.code,req.body.newPassword);res.json({success:true});}
 catch(error){res.status(400).json({success:false,error:'Verifică parola și codul de resetare.'});}
});
app.get('/api/session',authMiddleware,(req,res)=>res.json({success:true,user:security.summary(req.user),idleAt:req.user.idleAt,expires:req.user.expires}));
app.post('/api/activity',async(req,res)=>{
 const user=await security.resolve(req,true);
 if(!user)return res.sendStatus(401);
 res.json({idleAt:user.idleAt,expires:user.expires});
});
app.post('/api/logout',async(req,res)=>{await security.logout(req,res);res.json({success:true});});
app.post('/api/logout-all',authMiddleware,async(req,res)=>{await security.logout(req,res,true);res.json({success:true});});

// ═══════════════════════════════════════════════════════════════
//  PROFIL
// ═══════════════════════════════════════════════════════════════
app.get(['/api/profile','/api/profile/:userId'], authMiddleware, (req, res) => {
    db.get(`SELECT id, nume, prenume, email, telefon, scoala, created_at FROM users WHERE id = ?`,
        [req.user.userId], (err, user) => {
            if (err)   return res.status(500).json({ success: false, error: 'Operation failed.' });
            if (!user) return res.status(404).json({ success: false, error: 'Utilizator negăsit.' });
            res.json({ success: true, user });
        });
});

app.put(['/api/profile','/api/profile/:userId'], authMiddleware, async (req, res) => {
    const { nume, prenume, telefon, scoala } = req.body;
    try { await updateProfile(req.user.userId, { nume, prenume, telefon, scoala },req.user.sessionId); res.json({ success: true }); }
    catch (err) { res.status(err.code ? 500 : 400).json({ success: false, error: 'Profilul nu a putut fi salvat. Verifică datele.' }); }
});

app.post('/api/change-password', authMiddleware, async (req, res) => {
    const { userId, oldPassword, newPassword } = req.body;
    try { await changePassword(req.user.userId,oldPassword,newPassword,req.user.sessionId);security.clear(res);res.json({success:true}); }
    catch (err) { res.status(400).json({ success: false, error: 'Verifică parola curentă și cerințele pentru noua parolă.' }); }
});

app.post('/api/account/draft-key',authMiddleware,(req,res)=>{
    const key=require('node:crypto').createHmac('sha256',req.user.sessionId).update('draft-snapshot-v1').digest('base64');
    res.json({key});
});
app.get('/api/account/window',(req,res)=>res.json({days:deletions.days}));
app.delete(['/api/account','/api/account/:userId'],authMiddleware,async(req,res)=>{
    const {userId,sessionCreated}=req.user;
    const deny=()=>res.status(403).json({success:false,code:'REAUTH_REQUIRED',
        error:'Autentifică-te din nou și confirmă parola în Profil.'});
    if(Date.now()-sessionCreated>300000)return deny();
    if(req.body.confirm!=='ȘTERGE')return res.status(400).json({success:false,error:'Confirmă cererea de ștergere.'});
    const user=await security.get('SELECT parola_hash FROM users WHERE id=?',[userId]);
    if(!user || !await require('./services/security').checkPassword(req.body.password,user.parola_hash))return deny();
    try{
        const due=await deletions.request(req.user,user.parola_hash);
        security.clear(res);
        res.status(202).json({success:true,due});
        void deletions.wake();
    }catch{
        audit('deletion','deny','request');
        res.status(409).json({success:false,error:'Verifică starea contului înainte de a reîncerca.'});
    }
});

// ═══════════════════════════════════════════════════════════════
//  SETĂRI
// ═══════════════════════════════════════════════════════════════
app.get(['/api/settings','/api/settings/:userId'], authMiddleware, (req, res) => {
    db.get(`SELECT * FROM user_settings WHERE user_id = ?`, [req.user.userId], (err, s) => {
        if (err) return res.status(500).json({ success: false, error: 'Operation failed.' });
        res.json({ success: true, settings: s || {
            user_id: req.user.userId, editor_font_size: 15, editor_theme: 'vs-dark',
            tab_size: 4, word_wrap: 'on', autosave_interval: 5000
        }});
    });
});

app.put(['/api/settings','/api/settings/:userId'], authMiddleware, (req, res) => {
    const { editor_font_size, editor_theme, tab_size, word_wrap, autosave_interval } = req.body;
    if(!Number.isInteger(editor_font_size)||editor_font_size<10||editor_font_size>30||!require('../frontend/js/editor-themes').ids.includes(editor_theme)||![2,4,8].includes(tab_size)||!['on','off','wordWrapColumn'].includes(word_wrap)||![2000,5000,10000,30000].includes(autosave_interval))return res.status(400).json({success:false,error:'Invalid editor settings.'});
    db.run(`INSERT OR REPLACE INTO user_settings
            (user_id, editor_font_size, editor_theme, tab_size, word_wrap, autosave_interval)
            VALUES (?,?,?,?,?,?)`,
        [req.user.userId, editor_font_size, editor_theme, tab_size, word_wrap, autosave_interval],
        function(err) {
            if (err) return res.status(500).json({ success: false, error: 'Operation failed.' });
            res.json({ success: true });
        });
});

// ═══════════════════════════════════════════════════════════════
//  PROIECTE
// ═══════════════════════════════════════════════════════════════
app.post('/api/projects', authMiddleware, async (req, res) => {
    const { name, lang } = req.body;
    const userId = req.user.userId;
    let destination;
    try {
        validateProjectName(name);
        destination = validateProjectDirectory(req.body.destination ?? WORKSPACE_ROOT);
        mainFile(name, lang, `${destination}/${name}`);
    } catch (error) { return res.status(400).json({ success: false, error: 'Verifică numele și destinația.' }); }
    try {
        const created = await setupProjectInContainer(userId, name, lang, destination);
        db.run(`INSERT INTO projects (user_id, title, lang, path) VALUES (?,?,?,?)`,
            [userId, name, lang, created.path], function(err) {
                if (err) return res.status(500).json({ success: false, error: 'Eroare DB.' });
                res.json({ success: true, project: { id: this.lastID, user_id: userId, title: name, lang, path: created.path }, filePath: created.filePath });
            });
    } catch (err) { if (sandboxFailure(res,err)) return;
        const status = err.code === 'EXISTS' ? 409 : err.code === 'DESTINATION' ? 400 : 500;
        res.status(status).json({ success: false, error: 'Verifică destinația și numele proiectului.' });
    }
});

const listDestinations=async (req, res) => {
    let destination;
    try { destination = validateProjectDirectory((req.method==='POST'?req.body.path:req.query.path) ?? WORKSPACE_ROOT); }
    catch (error) { return res.status(400).json({ success: false, error: 'Verifică numele și destinația.' }); }
    try {
        res.set('Cache-Control', 'no-store');
        res.json(await listProjectDestinations(req.user.userId, destination));
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(400).json({ success: false, error: 'This folder is unavailable or the student account does not have permission to open it.' }); }
};
app.get('/api/projects/destinations',authMiddleware,listDestinations);
app.post('/api/projects/destinations',authMiddleware,listDestinations);

app.post('/api/projects/destinations/folders', authMiddleware, async (req, res) => {
    let destination, name;
    try {
        destination = validateProjectDirectory(req.body.path);
        name = validateFolderName(req.body.name);
    } catch (error) { return res.status(400).json({ success: false, error: 'Verifică numele și destinația.' }); }
    try { res.json(await createProjectFolder(req.user.userId, destination, name)); }
    catch (error) { if (sandboxFailure(res,error)) return; res.status(error.code === 'EXISTS' ? 409 : 400).json({ success: false, error: 'Verifică numele și destinația.' }); }
});

app.get(['/api/projects','/api/projects/:userId'], authMiddleware, (req, res) => {
    if (req.params.userId!==undefined && String(req.params.userId) !== String(req.user.userId))
        return res.status(403).json({ success: false, error: 'Access denied.' });
    db.all('SELECT * FROM projects WHERE user_id = ? ORDER BY created_at DESC',
        [req.user.userId], (err, rows) => {
            if (err) return res.status(500).json({ success: false, error: 'Operation failed.' });
            res.json({ success: true, projects: rows });
        });
});

app.get('/api/projects/:projectId/preview', authMiddleware, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const projectId = Number(req.params.projectId);
    if (!Number.isSafeInteger(projectId) || projectId < 1)
        return res.status(400).json({ success: false, error: 'Invalid project ID.' });
    db.get('SELECT title, lang, path FROM projects WHERE id = ? AND user_id = ?',
        [projectId, req.user.userId], async (err, project) => {
            if (err) return res.status(500).json({ success: false, error: 'Could not load project preview.' });
            if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
            try {
                const filePath = mainFile(project.title, project.lang, project.path);
                const content = await readWorkspaceFile(req.user.userId, filePath, 'snippet');
                res.json({ success: true, content, fileName: path.posix.basename(filePath) });
            } catch (err) { if (sandboxFailure(res,err)) return;
                res.status(422).json({ success: false, error: 'Preview unavailable. The project main file must be readable UTF-8 text.' });
            }
        });
});

app.delete('/api/projects/:projectId', authMiddleware, (req, res) => {
    db.run('DELETE FROM projects WHERE id = ? AND user_id = ?', [req.params.projectId, req.user.userId], function(err) {
        if (err) return res.status(500).json({ success: false, error: 'Operation failed.' });
        res.json({ success: true });
    });
});

// ═══════════════════════════════════════════════════════════════
//  COD
// ═══════════════════════════════════════════════════════════════
app.post('/api/save', async (req, res) => {
    const { code, lang, projectName, baseVersion } = req.body;
    if (!baseVersion) return sandboxFailure(res,new SandboxError('BASE_REQUIRED'));
    try { res.json(await saveFileInContainer(req.user.userId, projectName, code, lang, baseVersion)); }
    catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({ success: false }); }
});

app.post('/api/read', async (req, res) => {
    const { lang, userId, projectName } = req.body;
    try { const {content,version} = await readFileFromContainer(req.user.userId, projectName, lang); res.json({ success: true, code:content, version }); }
    catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({ success: false }); }
});

async function sourceDiagnostics(req, res, draft = false) {
    const {code, lang, projectName, filePath} = req.body;
    try {
        if (await security.limit('build:' + req.user.userId, 120, 60000)) return res.status(429).json({success:false,error:'Too many build requests.'});
        if (draft && (!filePath || lang !== 'python')) return res.status(400).json({success:false,error:'Unsupported live analysis.'});
        const result = await checkSyntaxInContainer(req.user.userId, projectName, code, lang, filePath, {draft, report:true});
        const matches = result.output.match(/(?:fatal )?error:|[A-Za-z]*Error:/gi);
        res.json({success:true, ...result, errorCount:result.exitCode === 0 ? 0 : Math.max(1, matches?.length || 0)});
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({success:false,error:'Operation failed.'}); }
}
app.post('/api/debug', authMiddleware, (req,res) => sourceDiagnostics(req,res));
app.post('/api/diagnostics', authMiddleware, (req,res) => sourceDiagnostics(req,res,true));

// ═══════════════════════════════════════════════════════════════
//  FILE SYSTEM
// ═══════════════════════════════════════════════════════════════
const listEntries=async (req, res) => {
    try {
        const files = await listFilesInContainer(req.user.userId, (req.method==='POST'?req.body.path:req.query.path));
        res.json({ success: true, files });
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({ success: false, error: 'Operation failed.' }); }
};
app.get('/api/fs/list',authMiddleware,listEntries);
app.post('/api/fs/list',authMiddleware,listEntries);

// Full editor files: identity comes from the verified token, never the body.
app.post('/api/fs/read', authMiddleware, async (req, res) => {
    try {
        const {content,version} = await readWorkspaceFile(req.user.userId, req.body.filePath,'snapshot');
        res.json({success:true, content,version});
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(400).json({success:false, error:'Fișier indisponibil.'}); }
});
app.post('/api/fs/version', authMiddleware, async (req,res)=>{
    try {res.json(await readWorkspaceFile(req.user.userId,req.body.filePath,'version'));}
    catch (err) {if(!sandboxFailure(res,err))res.status(400).json({success:false,error:'Fișier indisponibil.'});}
});
app.post('/api/fs/inspect', authMiddleware, async (req, res) => {
    try { res.json(await readWorkspaceFile(req.user.userId, req.body.filePath, 'inspect')); }
    catch (err) { if (sandboxFailure(res,err)) return; res.status(400).json({success:false, error:'Fișier indisponibil.'}); }
});
app.post('/api/fs/content', authMiddleware, async (req, res) => {
    try {
        const content = await readWorkspaceFile(req.user.userId, req.body.filePath, 'binary');
        res.set(transfers.safeHeaders);
        res.send(Buffer.from(content, 'base64'));
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(400).json({success:false, error:'Fișier indisponibil.'}); }
});
app.post('/api/fs/write', authMiddleware, async (req, res) => {
    try {
        if (!req.body.baseVersion) throw new SandboxError('BASE_REQUIRED');
        res.json(await writeWorkspaceFile(req.user.userId, req.body.filePath, req.body.content, req.body.baseVersion));
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(400).json({success:false, error:'Fișier indisponibil.'}); }
});

app.post('/api/fs/preview', async (req, res) => {
    const { userId, filePath } = req.body;
    try {
        const content = await readFilePreviewFromContainer(req.user.userId, filePath);
        res.json({ success: true, content: content || '' });
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({ success: false, error: 'Operation failed.' }); }
});

app.post('/api/fs/create-file', async (req, res) => {
    const { userId, dirPath, fileName, content } = req.body;
    if (typeof fileName!=='string' || !fileName || fileName.includes('..') || fileName.includes('/'))
        return res.status(400).json({ success: false, error: 'Nume de fișier invalid.' });
    try {
        await createFileInContainer(req.user.userId, dirPath, fileName, content || '');
        res.json({ success: true });
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({ success: false, error: 'Operation failed.' }); }
});

app.post('/api/fs/delete', async (req, res) => {
    const { userId, path } = req.body;
    try {
        await deleteInContainer(req.user.userId, path);
        // Sterge si din DB daca e folder de proiect
        const parts = (path || '').split('/');
        if (parts.length === 5 && parts[3] === 'workspace')
            db.run(`DELETE FROM projects WHERE user_id = ? AND title = ?`, [userId, parts[4]]);
        res.json({ success: true });
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({ success: false, error: 'Operation failed.' }); }
});

app.post('/api/fs/rename', async (req, res) => {
    const { userId, oldPath, newPath } = req.body;
    try { await renameInContainer(req.user.userId, oldPath, newPath); res.json({ success: true }); }
    catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({ success: false, error: 'Operation failed.' }); }
});

app.post('/api/fs/copy', async (req, res) => {
    const { userId, sourcePath, destPath } = req.body;
    try { await copyInContainer(req.user.userId, sourcePath, destPath); res.json({ success: true }); }
    catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({ success: false, error: 'Operation failed.' }); }
});

app.post('/api/fs/mkdir', async (req, res) => {
    try { await mkdirInContainer(req.user.userId, req.body.path); res.json({ success: true }); }
    catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({ success: false, error: 'Operation failed.' }); }
});

app.post('/api/fs/upload', async (req, res) => {
    const { userId, targetPath, fileContentBase64, fileName } = req.body;
    if (typeof fileName!=='string' || !fileName || fileName.includes('..') || fileName.includes('/'))
        return res.status(400).json({ success: false, error: 'Nume fișier invalid.' });
    if (typeof fileContentBase64 !== 'string')
        return res.status(400).json({ success: false, error: 'Continut fisier lipsa.' });
    try {
        res.json(await uploadFileToContainer(req.user.userId,targetPath,fileName,fileContentBase64,req.body.choice,req.body.baseVersion));
    } catch (err) { if (sandboxFailure(res,err)) return;
        res.status(400).json({success:false,error:'Destinație sau nume invalid.'});
    }
});

// ═══════════════════════════════════════════════════════════════
//  SOCKET.IO
// ═══════════════════════════════════════════════════════════════
const terminalSessions = new (require('./services/terminalSessions'))(getContainerStream);
io.use(async(socket,next)=>{try{const user=await security.resolve(socket.request);if(!user || (socket.handshake.auth?.view!==undefined && socket.handshake.auth.view!==user.view))return next(Error('Authentication required'));socket.data.user=user;next();}catch{next(Error('Authentication unavailable'));}});
io.on('connection', (socket) => {
    socket.use(async(packet,next)=>{try{
        const user=await security.resolve(socket.request);if(!user){socket.disconnect(true);return;}
        if(await security.limit('socket:'+user.userId,1200,60000)){socket.disconnect(true);return;}
        socket.data.user=user;require('./services/operationScope').authorized(security,user,next);
    }catch{socket.disconnect(true);}});
    const expiry=setInterval(async()=>{try{if(!await security.resolve(socket.request,false))socket.disconnect(true);}catch{socket.disconnect(true);}},15000);expiry.unref();
    socket.on('disconnect',()=>clearInterval(expiry));
    require('./services/languageServer').attachLanguageSocket(socket,{
        start:async(userId,root)=>{
            if(await security.limit('language-start:'+userId,20,60000))throw Error('Too many analysis starts. Retry shortly.');
            return require('./services/dockerService').startLanguageServer(userId,root);
        },
        projects:userId=>security.all('SELECT title,path FROM projects WHERE user_id=?',[userId])
    });
    terminalSessions.bindSocket?.(socket,security);

    // Pre-14 clients cannot retry a start safely. Keep the error events they
    // understand. Only injected stream adapters support a legacy terminal.
    let handle;
    socket.on('start-terminal-session',async(data={})=>{
        try {
            if(terminalSessions.bindSocket)throw new SandboxError('SESSION_EXPIRED');
            terminalSessions.detach(handle,socket);
            handle=await terminalSessions.attach(socket.data.user.userId,data.terminalId,0,socket,data.projectPath);
            if(!socket.connected)terminalSessions.detach(handle,socket);
        } catch(error) {
            socket.emit('terminal-output','\r\n[EduCode] '+(error instanceof SandboxError?error.message:'Terminal indisponibil.')+'\r\n');
        }
    });
    socket.on('disconnect',()=>{if(handle)terminalSessions.detach(handle,socket);});
    socket.on('run-code-interactive',async()=>{
        const error=new SandboxError();
        socket.emit('run-output',{type:'stderr',text:error.message+' Reîncarcă pagina.\n'});
        socket.emit('run-finished',{exitCode:null,reason:error.code});
    });
});

security.events.on('revoke',userId=>{
    for(const socket of io.sockets.sockets.values())if(socket.data.user?.userId===userId)socket.disconnect(true);
    require('./services/operationScope').unscoped(()=>terminalSessions.revoke?.(userId));
});
security.events.on('session-revoke',id=>{for(const socket of io.sockets.sockets.values())if(socket.data.user?.sessionId===id)socket.disconnect(true);});
protection.pages(app);
const PORT=process.env.PORT||3000;
if(require.main===module)ready.then(()=>server.listen(PORT,process.env.NODE_ENV==='production'?'0.0.0.0':'127.0.0.1',()=>audit('startup','ok'))).catch(error=>{audit('startup','deny');process.exitCode=1;});
module.exports={app,server,io,security,deletions,ready};
