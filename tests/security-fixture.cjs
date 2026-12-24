// Isolated app fixture: in-memory SQLite, simulated Docker and captured email only.
const sqlite=require('sqlite3');
const {PassThrough}=require('stream');
async function fixture(overrides={}, {db=new sqlite.Database(':memory:'),resume=false}={}){
 process.env.NODE_ENV='test';process.env.JWT_SECRET=require('node:crypto').randomBytes(32).toString('hex');process.env.APP_URL='http://127.0.0.1:3108';
 // The real server calls dotenv.config even when imported by a test.
 require.cache[require.resolve('dotenv')]={exports:{config(){}}};
 const run=(sql,args=[])=>new Promise((resolve,reject)=>db.run(sql,args,function(e){e?reject(e):resolve(this.lastID);}));
 if(!resume){
 await run('CREATE TABLE users(id INTEGER PRIMARY KEY,nume TEXT,prenume TEXT,email TEXT UNIQUE,telefon TEXT,scoala TEXT,parola_hash TEXT,container_id TEXT,is_verified INTEGER DEFAULT 0,verification_code TEXT,reset_code TEXT,reset_expires TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP)');
 await run('CREATE TABLE projects(id INTEGER PRIMARY KEY,user_id INTEGER,title TEXT,lang TEXT,path TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP)');
 await run('CREATE TABLE user_settings(user_id INTEGER PRIMARY KEY,editor_font_size INTEGER,editor_theme TEXT,tab_size INTEGER,word_wrap TEXT,autosave_interval INTEGER)');
 await run('CREATE TABLE oauth_identities(provider TEXT,subject TEXT,user_id INTEGER,PRIMARY KEY(provider,subject))');
 }
 require.cache[require.resolve('../backend/models/db')]={exports:db};
 const control={failRemoval:false};
 const emails=[],operations=[],files=new Map([['/home/student/workspace/Test/main.py','print("Hello")']]);
 const fake={};
 for(const name of ['createContainerForUser','removeContainerForUser','getContainerStream','setupProjectInContainer','listProjectDestinations','createProjectFolder','runCodeInteractive','checkSyntaxInContainer','saveFileInContainer','readFileFromContainer','readWorkspaceFile','writeWorkspaceFile','listFilesInContainer','readFilePreviewFromContainer','createFileInContainer','deleteInContainer','renameInContainer','copyInContainer','mkdirInContainer','uploadFileToContainer'])fake[name]=async(...args)=>{operations.push({name,args});return true;};
 fake.createContainerForUser=async id=>'fixture-'+id;
 fake.removeContainerForUser=async id=>{operations.push({name:'removeContainerForUser',args:[id]});return !control.failRemoval;};
 fake.listFilesInContainer=async id=>{operations.push({name:'list',args:[id]});return[{name:'Test',isDir:true}];};
 fake.getContainerStream=async(id,name,path)=>{const {Duplex}=require('stream');const stream=new Duplex({read(){},write(chunk,enc,done){this.push(chunk);done();}});setImmediate(()=>stream.push('student:'+path+'$ '));return stream;};
 fake.readWorkspaceFile=async(id,path,op)=>{
 if(path.endsWith('/sample.pdf')||path.endsWith('/sample.docx')){const bytes=require('fs').readFileSync(require('path').join(__dirname,path.endsWith('.pdf')?'fixtures/preview-sample.pdf':'preview-sample.docx'));return op==='binary'?bytes.toString('base64'):{success:true,binary:true,size:bytes.length};}
 const content=files.get(path);if(content===undefined)throw Error('Missing file');return op==='inspect'?{success:true,binary:false,content,size:content.length}:content;};
 fake.writeWorkspaceFile=async(id,path,content)=>files.set(path,content);
 fake.checkSyntaxInContainer=async()=>'';
 require.cache[require.resolve('../backend/services/dockerService')]={exports:Object.assign(fake,overrides)};
 require.cache[require.resolve('../backend/services/emailService')]={exports:{sendDeletionEmail:async(email,due)=>emails.push({email,due,purpose:'deletion'}),sendVerificationEmail:async(email,code)=>emails.push({email,code,purpose:'verify'}),sendPasswordResetEmail:async(email,code)=>emails.push({email,code,purpose:'reset'})}};
 const app=require('../backend/server');await app.ready;
 if(!resume){
 const hash=await require('../backend/services/security').hashPassword('Local-test-passphrase-2026!');
 await run('INSERT INTO users(id,nume,prenume,email,parola_hash,is_verified) VALUES(1,?,?,?,?,1)',['Security','Test','security@example.test',hash]);
 await run('INSERT INTO users(id,nume,prenume,email,parola_hash,is_verified) VALUES(2,?,?,?,?,1)',['Other','User','other@example.test',hash]);
 await run("INSERT INTO projects(user_id,title,lang,path) VALUES(1,'Test','python','/home/student/workspace/Test')");
 }
 return{...app,db,run,emails,operations,control,async close(){for(const socket of app.io.sockets.sockets.values())socket.disconnect(true);await new Promise(r=>app.io.close(r));app.security.close();await new Promise(r=>db.close(r));}};
}
module.exports=fixture;
if(require.main===module)fixture().then(app=>app.server.listen(3108,'127.0.0.1',()=>console.log('Isolated security fixture http://127.0.0.1:3108')));
