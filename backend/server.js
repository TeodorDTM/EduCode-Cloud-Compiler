const express = require('express');
const http    = require('http');
const path    = require('path');
const { Server } = require('socket.io');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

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
    createContainerForUser, removeContainerForUser,
    getContainerStream, setupProjectInContainer, listProjectDestinations, createProjectFolder,
    runCodeInteractive, checkSyntaxInContainer,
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
const protection = require('./middleware/httpSecurity');
app.disable('x-powered-by');
app.enable('strict routing');
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY.split(',').map(v=>v.trim()));
const io = new Server(server, {maxHttpBufferSize: 6*1024*1024, connectTimeout:10000,
    allowRequest:async(req,done)=>{try{done(null,security.validOrigin(req,true)&&!await security.limit('socket-ip:'+req.socket.remoteAddress,120,60000));}catch{done(null,false);}}});

app.use(protection.headers);
app.use('/api',protection.apiGate);
app.use(['/api/fs','/api/read','/api/save','/api/debug','/api/diagnostics','/api/projects'],require('./services/operationScope').httpScope);
app.use(['/api/fs','/api/save'],(req,res,next)=>{
    if(req.method==='POST') {
        const log=()=> {
            if(!res.writableFinished || res.statusCode>=400)
                console.warn(JSON.stringify({event:'file_request',timestamp:new Date().toISOString(),
                    student:req.user.userId,result:'deny',status:res.writableFinished?res.statusCode:499}));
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
app.use(['/api/login','/api/register','/api/verify','/api/forgot-password','/api/reset-password','/api/resend-verification','/api/change-password','/api/oauth/complete'],express.json({limit:'16kb'}));
app.use(express.json({limit:'6mb'}));
app.use('/api',(req,res,next)=>{req.body ||= {};if(typeof req.body!=='object'||Array.isArray(req.body))return res.status(400).json({success:false,error:'Invalid request body.'});next();});
app.use('/api',protection.accountLimits);
app.use('/api',(req,res,next)=>req.user?authMiddleware(req,res,next):next());
app.use('/api/oauth',require('./services/oauthService').createOAuthRouter({db,createContainerForUser,security}));

// ═══════════════════════════════════════════════════════════════
//  AUTH
// ═══════════════════════════════════════════════════════════════
async function finishLogin(req,res,user){
 const containerId=await createContainerForUser(user.id,user.container_id);
 await security.run('UPDATE users SET container_id=? WHERE id=?',[containerId,user.id]);
 res.json({success:true,...await security.issue(req,res,user)});
}
app.post('/api/register',async(req,res)=>{
 try{const result=await registerUser(req.body);if(result.verificationCode)void sendVerificationEmail(result.email,result.verificationCode).catch(()=>console.error('[Email] Verification delivery failed'));res.json({success:true});}
 catch(error){res.status(400).json({success:false,error:(!error.code && !/Docker|connect|SQLITE|ECONN|Cannot read|is not a function/.test(error.message||'') ? error.message : null)||'Could not create account.'});}
});
app.post('/api/resend-verification',async(req,res)=>{
 try{const code=await resendVerification(req.body.email);if(code)void sendVerificationEmail(req.body.email.trim().toLowerCase(),code).catch(()=>console.error('[Email] Verification delivery failed'));res.json({success:true});}
 catch(error){res.status(400).json({success:false,error:error.message||'Could not send code.'});}
});
app.post('/api/verify',async(req,res)=>{
 try{await finishLogin(req,res,await verifyUser(req.body.email,req.body.code));}
 catch(error){if(!sandboxFailure(res,error))res.status(400).json({success:false,error:error.message||'Could not verify account.'});}
});
app.post('/api/login',async(req,res)=>{
 try{await finishLogin(req,res,await loginUser(req.body.email,req.body.parola));}
 catch(error){if(!sandboxFailure(res,error))res.status(401).json({success:false,error:error.message||'Sign-in failed.'});}
});
app.post('/api/forgot-password',async(req,res)=>{
 try{const result=await forgotPassword(req.body.email);if(result.resetCode)void sendPasswordResetEmail(result.email,result.resetCode).catch(()=>console.error('[Email] Reset delivery failed'));res.json({success:true});}
 catch(error){res.status(400).json({success:false,error:error.message||'Could not process request.'});}
});
app.post('/api/reset-password',async(req,res)=>{
 try{await resetPassword(req.body.email,req.body.code,req.body.newPassword);res.json({success:true});}
 catch(error){res.status(400).json({success:false,error:error.message||'Could not reset password.'});}
});
app.get('/api/session',authMiddleware,(req,res)=>res.json({success:true,user:{userId:req.user.userId,name:req.user.name,prenume:req.user.prenume,email:req.user.email,telefon:req.user.telefon,scoala:req.user.scoala}}));
app.post('/api/logout',async(req,res)=>{await security.logout(req,res);res.json({success:true});});
app.post('/api/logout-all',authMiddleware,async(req,res)=>{await security.logout(req,res,true);res.json({success:true});});

// ═══════════════════════════════════════════════════════════════
//  PROFIL
// ═══════════════════════════════════════════════════════════════
app.get('/api/profile/:userId', authMiddleware, (req, res) => {
    db.get(`SELECT id, nume, prenume, email, telefon, scoala, created_at FROM users WHERE id = ?`,
        [req.params.userId], (err, user) => {
            if (err)   return res.status(500).json({ success: false, error: 'Operation failed.' });
            if (!user) return res.status(404).json({ success: false, error: 'Utilizator negăsit.' });
            res.json({ success: true, user });
        });
});

app.put('/api/profile/:userId', authMiddleware, async (req, res) => {
    const { nume, prenume, telefon, scoala } = req.body;
    try { await updateProfile(req.params.userId, { nume, prenume, telefon, scoala }); res.json({ success: true }); }
    catch (err) { res.status(err.code ? 500 : 400).json({ success: false, error: err.code ? 'Could not save profile. Try again.' : err.message }); }
});

app.post('/api/change-password', authMiddleware, async (req, res) => {
    const { userId, oldPassword, newPassword } = req.body;
    try { await changePassword(req.user.userId,oldPassword,newPassword);await security.logout(req,res);res.json({success:true}); }
    catch (err) { res.status(400).json({ success: false, error: String(err) }); }
});

// Sterge contul + containerul Docker
app.delete('/api/account/:userId', authMiddleware, async (req, res) => {
    const userId = req.user.userId;
    if(Date.now()-req.user.sessionCreated>5*60000)return res.status(403).json({success:false,code:'REAUTH_REQUIRED',error:'For your security, sign in again, then return to Profile to delete your account.'});
    try {
        await require('./services/accountDeletion').withAccountDeletion(userId,async()=>{
        // 1. Stergem containerul Docker
        if (!await removeContainerForUser(userId)) throw Error('Could not remove workspace data.');

        // 2. Stergem datele din DB
        await require('./services/accountDeletion').deleteAccountRows(security,userId);
        });
        await security.logout(req,res);
        res.json({success:true});
    } catch (err) {
        if (sandboxFailure(res,err)) return;
        console.error('[Account] Deletion failed');
        res.status(503).json({ success: false, error: 'Account deletion could not finish. Your account remains available. Please try again later.' });
    }
});

// ═══════════════════════════════════════════════════════════════
//  SETĂRI
// ═══════════════════════════════════════════════════════════════
app.get('/api/settings/:userId', authMiddleware, (req, res) => {
    db.get(`SELECT * FROM user_settings WHERE user_id = ?`, [req.params.userId], (err, s) => {
        if (err) return res.status(500).json({ success: false, error: 'Operation failed.' });
        res.json({ success: true, settings: s || {
            user_id: req.params.userId, editor_font_size: 15, editor_theme: 'vs-dark',
            tab_size: 4, word_wrap: 'on', autosave_interval: 5000
        }});
    });
});

app.put('/api/settings/:userId', authMiddleware, (req, res) => {
    const { editor_font_size, editor_theme, tab_size, word_wrap, autosave_interval } = req.body;
    if(!Number.isInteger(editor_font_size)||editor_font_size<10||editor_font_size>30||!require('../frontend/js/editor-themes').ids.includes(editor_theme)||![2,4,8].includes(tab_size)||!['on','off','wordWrapColumn'].includes(word_wrap)||![2000,5000,10000,30000].includes(autosave_interval))return res.status(400).json({success:false,error:'Invalid editor settings.'});
    db.run(`INSERT OR REPLACE INTO user_settings
            (user_id, editor_font_size, editor_theme, tab_size, word_wrap, autosave_interval)
            VALUES (?,?,?,?,?,?)`,
        [req.params.userId, editor_font_size, editor_theme, tab_size, word_wrap, autosave_interval],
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
    } catch (error) { return res.status(400).json({ success: false, error: error.message }); }
    try {
        const created = await setupProjectInContainer(userId, name, lang, destination);
        db.run(`INSERT INTO projects (user_id, title, lang, path) VALUES (?,?,?,?)`,
            [userId, name, lang, created.path], function(err) {
                if (err) return res.status(500).json({ success: false, error: 'Eroare DB.' });
                res.json({ success: true, project: { id: this.lastID, user_id: userId, title: name, lang, path: created.path }, filePath: created.filePath });
            });
    } catch (err) { if (sandboxFailure(res,err)) return;
        const status = err.code === 'EXISTS' ? 409 : err.code === 'DESTINATION' ? 400 : 500;
        res.status(status).json({ success: false, error: status === 500 ? 'Could not create the project. Please try again.' : err.message });
    }
});

app.get('/api/projects/destinations', authMiddleware, async (req, res) => {
    let destination;
    try { destination = validateProjectDirectory(req.query.path ?? WORKSPACE_ROOT); }
    catch (error) { return res.status(400).json({ success: false, error: error.message }); }
    try {
        res.set('Cache-Control', 'no-store');
        res.json(await listProjectDestinations(req.user.userId, destination));
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(400).json({ success: false, error: 'This folder is unavailable or the student account does not have permission to open it.' }); }
});

app.post('/api/projects/destinations/folders', authMiddleware, async (req, res) => {
    let destination, name;
    try {
        destination = validateProjectDirectory(req.body.path);
        name = validateFolderName(req.body.name);
    } catch (error) { return res.status(400).json({ success: false, error: error.message }); }
    try { res.json(await createProjectFolder(req.user.userId, destination, name)); }
    catch (error) { if (sandboxFailure(res,error)) return; res.status(error.code === 'EXISTS' ? 409 : 400).json({ success: false, error: error.message }); }
});

app.get('/api/projects/:userId', authMiddleware, (req, res) => {
    if (String(req.params.userId) !== String(req.user.userId))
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
app.get('/api/fs/list', async (req, res) => {
    try {
        const files = await listFilesInContainer(req.user.userId, req.query.path);
        res.json({ success: true, files });
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(500).json({ success: false, error: 'Operation failed.' }); }
});

// Full editor files: identity comes from the verified token, never the body.
app.post('/api/fs/read', authMiddleware, async (req, res) => {
    try {
        const {content,version} = await readWorkspaceFile(req.user.userId, req.body.filePath,'snapshot');
        res.json({success:true, content,version});
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(400).json({success:false, error:err.message}); }
});
app.post('/api/fs/version', authMiddleware, async (req,res)=>{
    try {res.json(await readWorkspaceFile(req.user.userId,req.body.filePath,'version'));}
    catch (err) {if(!sandboxFailure(res,err))res.status(400).json({success:false,error:'Fișier indisponibil.'});}
});
app.post('/api/fs/inspect', authMiddleware, async (req, res) => {
    try { res.json(await readWorkspaceFile(req.user.userId, req.body.filePath, 'inspect')); }
    catch (err) { if (sandboxFailure(res,err)) return; res.status(400).json({success:false, error:err.message}); }
});
app.post('/api/fs/content', authMiddleware, async (req, res) => {
    try {
        const content = await readWorkspaceFile(req.user.userId, req.body.filePath, 'binary');
        res.set(transfers.safeHeaders);
        res.send(Buffer.from(content, 'base64'));
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(400).json({success:false, error:err.message}); }
});
app.post('/api/fs/write', authMiddleware, async (req, res) => {
    try {
        if (!req.body.baseVersion) throw new SandboxError('BASE_REQUIRED');
        res.json(await writeWorkspaceFile(req.user.userId, req.body.filePath, req.body.content, req.body.baseVersion));
    } catch (err) { if (sandboxFailure(res,err)) return; res.status(400).json({success:false, error:err.message}); }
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
io.use(async(socket,next)=>{try{const user=await security.resolve(socket.request);if(!user)return next(Error('Authentication required'));socket.data.user=user;next();}catch{next(Error('Authentication unavailable'));}});
io.on('connection', (socket) => {
    socket.use(async(packet,next)=>{try{
        const user=await security.resolve(socket.request);if(!user){socket.disconnect(true);return;}
        if(await security.limit('socket:'+user.userId,1200,60000)){socket.disconnect(true);return;}
        socket.data.user=user;next();
    }catch{socket.disconnect(true);}});
    const expiry=setInterval(async()=>{try{if(!await security.resolve(socket.request,false))socket.disconnect(true);}catch{socket.disconnect(true);}},60000);expiry.unref();
    socket.on('disconnect',()=>clearInterval(expiry));
    require('./services/languageServer').attachLanguageSocket(socket,{
        start:async(userId,root)=>{
            if(await security.limit('language-start:'+userId,20,60000))throw Error('Too many analysis starts. Retry shortly.');
            return require('./services/dockerService').startLanguageServer(userId,root);
        },
        projects:userId=>security.all('SELECT title,path FROM projects WHERE user_id=?',[userId])
    });
    let terminalHandle = null;
    let startingTerminal=false;
    let currentRun=null;
    let activeRunStream    = null;

    socket.on('start-terminal-session',async(data={})=>{
        if(!data||typeof data!=='object'||startingTerminal)return;
        startingTerminal=true;
        try{
            if(await security.limit('shell-start:'+socket.data.user.userId,60,60000))throw Error('Too many terminal requests.');
            terminalSessions.detach(terminalHandle,socket);
            terminalHandle=null;
            terminalHandle=await terminalSessions.attach(socket.data.user.userId,data.terminalId,Number(data.after)||0,socket,data.projectPath);
            if(!socket.connected)terminalSessions.detach(terminalHandle,socket);
        } catch (error) {
            const message = error instanceof SandboxError ? error.message :
                'Could not open terminal. Check the project folder and available sessions.';
            socket.emit('terminal-output','\r\n[EduCode] ' + message + '\r\n');
        }
        finally{startingTerminal=false;}
    });

    socket.on('close-terminal-session', (data) => {
        try {
            const identity = socket.data.user;
            if (typeof data.terminalId === 'string') {
                const key=`${identity.userId}:${data.terminalId}`;
                terminalSessions.close(key);
                if(terminalHandle?.key===key)terminalHandle=null;
            }
        } catch { return; }
    });
    socket.on('terminal-input', (data) => {
        if(typeof data!=='string'||data.length>65536)return;
        if (terminalHandle?.entry.sockets.has(socket)) {
            const stream=terminalHandle.entry.stream;
            if (stream.writableLength>1024*1024) return terminalSessions.close(terminalHandle.key);
            stream.write(data);
        }

    });

    socket.on('run-code-interactive', async (data = {}) => {
        if (!data || typeof data!=='object') return;
        if (currentRun) return socket.emit('run-state',{state:'busy'});
        const request=currentRun={};
        try {
            const identity=socket.data.user;
            if(await security.limit('run:'+identity.userId,30,60000)) throw new SandboxError('RATE_LIMIT');
            if(request.cancelled) throw new SandboxError('STOP');
            activeRunStream=await runCodeInteractive(identity.userId,data.projectName,data.code,data.lang,socket,data.filePath,request);
            if (activeRunStream && !activeRunStream.destroyed) {
                activeRunStream.once('close',()=>{currentRun=null;activeRunStream=null;});
                if(request.cancelled || socket.connected===false)activeRunStream.destroy();
            } else currentRun=null;
        } catch (err) {
            currentRun=null;
            activeRunStream=null;
            const message = err instanceof SandboxError ? err.message : 'Execuția a eșuat. Verifică fișierul.';
            socket.emit('run-output',{type:'stderr',text:message+'\n'});
            socket.emit('run-finished',{exitCode:null,reason:err instanceof SandboxError?err.code:'FAILED'});
        }
    });
    function cancelRun(reason) {
        if (!currentRun || currentRun.cancelled) return;
        currentRun.cancelled=true;
        currentRun.abort?.(reason);
    }
    socket.on('stop-run',()=>cancelRun('STOP'));

    socket.on('run-input', (input) => {
        if(typeof input!=='string'||input.length>65536)return;
        if (activeRunStream?.writableLength>1024*1024) return activeRunStream.destroy();
        if (activeRunStream?.writable) activeRunStream.write(input + '\n');
    });

    socket.on('disconnect', () => {
        terminalSessions.detach(terminalHandle, socket);

        cancelRun('DISCONNECTED');
        activeRunStream?.destroy();
    });
});

security.events.on('revoke',userId=>{for(const socket of io.sockets.sockets.values())if(socket.data.user?.userId===userId)socket.disconnect(true);for(const key of terminalSessions.sessions.keys())if(key.startsWith(userId+':'))terminalSessions.close(key);});
security.events.on('session-revoke',id=>{for(const socket of io.sockets.sockets.values())if(socket.data.user?.sessionId===id)socket.disconnect(true);});
protection.pages(app);
const PORT=process.env.PORT||3000;
if(require.main===module)security.ready.then(()=>server.listen(PORT,process.env.NODE_ENV==='production'?'0.0.0.0':'127.0.0.1',()=>console.log('EduCode active on port '+PORT))).catch(error=>{console.error(error);process.exitCode=1;});
module.exports={app,server,io,security};
