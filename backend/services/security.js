const {randomBytes,randomInt,createHash,createHmac,scrypt,timingSafeEqual}=require('node:crypto');
const derive=require('node:util').promisify(scrypt);
const bcrypt=require('bcrypt');
const digest=value=>createHash('sha256').update(value).digest('hex');
const {email}=require('../../frontend/js/contact-policy');
function text(value,max=100,required=true){if(typeof value!=='string'||value.length>max||/[\x00-\x1f\x7f]/.test(value)||(required&&!value.trim()))throw Error('Datele introduse nu sunt valide.');return value.trim();}
function password(value){return require('../../frontend/js/password-policy').validate(value);}
async function hashPassword(value){const salt=randomBytes(16).toString('hex'),hash=await derive(value,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024});return `scrypt$32768$8$3$${salt}$${hash.toString('hex')}`;}
async function checkPassword(value,hash){
 if(typeof value!=='string'||value.length>1024||typeof hash!=='string')return false;
 if(!hash.startsWith('scrypt$'))return /^\$2[aby]\$/.test(hash)&&bcrypt.compare(value,hash);
 const fields=hash.split('$');
 const legacy=fields.length===3;
 if(!legacy&&(fields.length!==6||fields[1]!=='32768'||fields[2]!=='8'||fields[3]!=='3'))return false;
 const salt=fields.at(-2),expected=fields.at(-1);
 if(!/^[a-f0-9]{32}$/.test(salt)||!/^[a-f0-9]{128}$/.test(expected))return false;
 const actual=await derive(value,salt,64,{N:32768,r:8,p:legacy?1:3,maxmem:64*1024*1024});
 return timingSafeEqual(actual,Buffer.from(expected,'hex'));
}
function createSecurity(db,env=process.env){
 const events=new (require('node:events').EventEmitter)();
 const run=(sql,args=[])=>new Promise((resolve,reject)=>db.run(sql,args,function(e){e?reject(e):resolve({id:this.lastID,changes:this.changes});}));
 const get=(sql,args=[])=>new Promise((resolve,reject)=>db.get(sql,args,(e,row)=>e?reject(e):resolve(row)));
 const all=(sql,args=[])=>new Promise((resolve,reject)=>db.all(sql,args,(e,rows)=>e?reject(e):resolve(rows)));
 const idleMs=15*60000;
 const ready=(async()=>{
  if(db.ready)await db.ready;
  await run('PRAGMA secure_delete=ON');
  await run(`CREATE TABLE IF NOT EXISTS account_deletions(
    user_id INTEGER PRIMARY KEY,state TEXT NOT NULL,due INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,retry INTEGER NOT NULL DEFAULT 0,
    lease TEXT,until_ms INTEGER NOT NULL DEFAULT 0)`);
  await run('CREATE INDEX IF NOT EXISTS deletion_queue ON account_deletions(state,retry)');
  await run('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY,user_id INTEGER NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,last_seen INTEGER NOT NULL)');
  await run('CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)');
  await run('CREATE TABLE IF NOT EXISTS auth_challenges (email TEXT NOT NULL,purpose TEXT NOT NULL,hash TEXT NOT NULL,expires INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(email,purpose))');
  await run('CREATE TABLE IF NOT EXISTS security_limits (key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires INTEGER NOT NULL)');
  await run('CREATE TABLE IF NOT EXISTS security_events (id INTEGER PRIMARY KEY,event TEXT NOT NULL,user_id INTEGER,created INTEGER NOT NULL)');
 })();
 const production=env.NODE_ENV==='production',base=new URL(env.APP_URL||`http://localhost:${env.PORT||3000}`),origin=base.origin;
 if(base.pathname!=='/'||base.search||base.hash||base.username||base.password)throw Error('APP_URL must contain only the application origin.');
 if(production&&(!env.APP_URL||!origin.startsWith('https://')||!env.JWT_SECRET||env.JWT_SECRET.length<32))throw Error('Production requires an HTTPS APP_URL and a random JWT_SECRET of at least 32 characters.');
 const secure=origin.startsWith('https://'),cookieName=secure?'__Host-educode_session':'educode_session_id';
 const cookieOptions={httpOnly:true,secure,sameSite:'lax',path:'/'};
 function cookie(req){return(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookieName+'='))?.slice(cookieName.length+1);}
 async function audit(event,userId){await ready;await run('INSERT INTO security_events(event,user_id,created) VALUES(?,?,?)',[event,userId||null,Date.now()]);}
 async function revoke(userId){await ready;await run('DELETE FROM sessions WHERE user_id=?',[userId]);events.emit('revoke',userId);}
 // The browser receives a comparison tag, never the cookie or its database key.
 const view=id=>digest('page-v1:'+id).slice(0,32);
 function summary(user){return {userId:user.userId,name:user.name,initials:user.initials,view:user.view};}
 function publicUser(user,id){
  return {userId:user.id,name:user.nume,initials:((user.nume||'')[0]||'')+((user.prenume||'')[0]||''),view:view(id)};
 }
 async function active(userId,sessionId){
  await ready;
  const now=Date.now();
  return !!await get(`SELECT 1 FROM users u WHERE u.id=? AND is_verified=1
   AND NOT EXISTS(SELECT 1 FROM account_deletions WHERE user_id=u.id)
   AND (? IS NULL OR EXISTS(SELECT 1 FROM sessions WHERE id=? AND user_id=u.id AND expires>? AND last_seen>?))`,
   [userId,sessionId??null,sessionId??null,now,now-idleMs]);
 }
 function loginMessage(error){
  if(error?.code==='RECOVERY' && Number.isSafeInteger(error.due)){
   const when=new Date(error.due).toLocaleString('ro-RO',{timeZone:'Europe/Bucharest'});
   return 'Ștergerea a fost cerută. Contactează administratorul școlii înainte de '+when+' (ora României) pentru anulare.';
  }
  if(error?.message==='Contul nu este verificat. Solicită un cod nou pentru activare.')return error.message;
  return 'Email sau parolă incorectă ori cont indisponibil.';
 }
 async function login(user,open){
  if(!await active(user.id)){
   const pending=await get('SELECT due FROM account_deletions WHERE user_id=?',[user.id]);
   if(pending && pending.due>Date.now())throw Object.assign(Error(),{code:'RECOVERY',due:pending.due});
   throw Error('Cont indisponibil.');
  }
  const container=await require('./operationScope').authorized({active},{userId:user.id},()=>open(user.id,user.container_id));
  const result=await run(`UPDATE users SET container_id=? WHERE id=? AND NOT EXISTS
    (SELECT 1 FROM account_deletions WHERE user_id=users.id)`,[container,user.id]);
  if(!result.changes)throw Error('Cont indisponibil.');
 }
 async function issue(req,res,user){
  await ready;
  const old=cookie(req);
  if(old){await run('DELETE FROM sessions WHERE id=?',[digest(old)]);events.emit('session-revoke',digest(old));}
  const raw=randomBytes(32).toString('base64url'),now=Date.now(),id=digest(raw);
  const added=await run(`INSERT INTO sessions SELECT ?,id,?,?,? FROM users
    WHERE id=? AND is_verified=1 AND parola_hash=? AND NOT EXISTS
    (SELECT 1 FROM account_deletions WHERE user_id=users.id)`,[id,now,now+12*3600000,now,user.id,user.parola_hash]);
  if(!added.changes)throw Error('Cont indisponibil.');
  await run('DELETE FROM sessions WHERE user_id=? AND id NOT IN (SELECT id FROM sessions WHERE user_id=? ORDER BY created DESC,rowid DESC LIMIT 10)',[user.id,user.id]);
  res.cookie(cookieName,raw,cookieOptions);
  await audit('login',user.id);
  return publicUser(user,id);
 }
 async function resolve(req,touch=false){
  await ready;const raw=cookie(req);if(!raw||!/^[\w-]{43}$/.test(raw))return null;
  const id=digest(raw),tag=req.headers['x-educode-view'];
  if(tag!==undefined && tag!==view(id))return null;
  const now=Date.now(),row=await get(`SELECT u.id,u.nume,u.prenume,s.created,s.last_seen,s.expires
    FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires>? AND s.last_seen>? AND u.is_verified=1
    AND NOT EXISTS(SELECT 1 FROM account_deletions WHERE user_id=u.id)`,[id,now,now-idleMs]);
  if(!row)return null;
  if(touch && !(await run('UPDATE sessions SET last_seen=max(last_seen,?) WHERE id=?',[now,id])).changes)return null;
  return {...publicUser(row,id),sessionId:id,sessionCreated:row.created,expires:row.expires,idleAt:(touch?now:row.last_seen)+idleMs};
 }
 function clear(res){
  res.clearCookie(cookieName,cookieOptions);
  for(const name of ['educode_oauth_state','educode_oauth_finish'])res.clearCookie(name,{...cookieOptions,path:'/api/oauth'});
  if(secure)res.set('Clear-Site-Data','"cache", "cookies", "storage"');
 }
 async function logout(req,res,everywhere=false){
  const user=await resolve(req);
  if(user){
   if(everywhere)await revoke(user.userId);
   else{await run('DELETE FROM sessions WHERE id=?',[user.sessionId]);events.emit('session-revoke',user.sessionId);}
   await audit(everywhere?'logout_all':'logout',user.userId);
  }
  const raw=cookie(req),tag=req.headers['x-educode-view'];
  if(user || !tag || !raw || tag===view(digest(raw)))clear(res);
 }
 async function limit(key,max,windowMs){
  await ready;const now=Date.now();key=digest(key);
  await run('INSERT INTO security_limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires<=? THEN 1 ELSE count+1 END,expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END',[key,now+windowMs,now,now]);
  const row=await get('SELECT count,expires FROM security_limits WHERE key=?',[key]);return row.count<=max?0:Math.max(1,Math.ceil((row.expires-now)/1000));
 }
 function validOrigin(req,allowMissing=false){if(req.headers['sec-fetch-site']==='cross-site')return false;const supplied=req.headers.origin;if(!supplied)return allowMissing;return supplied===origin||(!production&&/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(supplied)&&new URL(supplied).host===req.headers.host);}
 const challengeHash=(address,purpose,code)=>createHmac('sha256',env.JWT_SECRET||'local-development-only').update(`${address}:${purpose}:${code}`).digest('hex');
 async function challenge(address,purpose){const code=randomInt(100000,1000000).toString();await ready;await run('INSERT INTO auth_challenges VALUES(?,?,?,?,0) ON CONFLICT(email,purpose) DO UPDATE SET hash=excluded.hash,expires=excluded.expires,attempts=0',[address,purpose,challengeHash(address,purpose,code),Date.now()+900000]);return code;}
 async function consume(address,purpose,code){
  await ready;if(typeof code!=='string'||!/^\d{6}$/.test(code))throw Error('Cod incorect sau expirat.');
  const changed=await run('UPDATE auth_challenges SET attempts=attempts+1 WHERE email=? AND purpose=? AND expires>? AND attempts<5',[address,purpose,Date.now()]);
  if(!changed.changes)throw Error('Cod incorect sau expirat. Solicită un cod nou.');
  const result=await run('DELETE FROM auth_challenges WHERE email=? AND purpose=? AND hash=? AND expires>? AND attempts<=5',[address,purpose,challengeHash(address,purpose,code),Date.now()]);
  if(!result.changes)throw Error('Cod incorect sau expirat.');
 }
 const cleanup=setInterval(()=>{Promise.all([run('DELETE FROM sessions WHERE expires<? OR last_seen<?',[Date.now(),Date.now()-idleMs]),run('DELETE FROM security_limits WHERE expires<?',[Date.now()]),run('DELETE FROM auth_challenges WHERE expires<?',[Date.now()]),run('DELETE FROM security_events WHERE created<?',[Date.now()-30*86400000])]).catch(()=>{});},300000);cleanup.unref();
 return{ready,active,loginMessage,login,clear,summary,run,get,all,events,origin,production,secure,cookieName,issue,resolve,logout,revoke,audit,limit,validOrigin,challenge,consume,publicUser,close:()=>clearInterval(cleanup)};
}
module.exports={createSecurity,email,text,password,hashPassword,checkPassword};
