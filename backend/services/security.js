const {randomBytes,randomInt,createHash,createHmac,scrypt,timingSafeEqual}=require('node:crypto');
const derive=require('node:util').promisify(scrypt);
const bcrypt=require('bcrypt');
const digest=value=>createHash('sha256').update(value).digest('hex');
function email(value){if(typeof value!=='string'||value.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()))throw Error('Email invalid.');return value.trim().toLowerCase();}
function text(value,max=100,required=true){if(typeof value!=='string'||value.length>max||/[\x00-\x1f\x7f]/.test(value)||(required&&!value.trim()))throw Error('Datele introduse nu sunt valide.');return value.trim();}
function password(value){if(typeof value!=='string'||[...value].length<15||[...value].length>128)throw Error('Folosește o parolă de 15–128 de caractere.');if(/^(.)\1+$/.test(value)||['passwordpassword','123456789012345','qwertyuiopasdfgh'].includes(value.toLowerCase()))throw Error('Alege o parolă mai greu de ghicit.');return value;}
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
 const ready=(async()=>{
  if(db.ready)await db.ready;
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
 function publicUser(user){return{userId:user.id,name:user.nume,prenume:user.prenume,email:user.email,telefon:user.telefon||'',scoala:user.scoala||''};}
 async function issue(req,res,user){
  await ready;const old=cookie(req);if(old){await run('DELETE FROM sessions WHERE id=?',[digest(old)]);events.emit('session-revoke',digest(old));}
  const raw=randomBytes(32).toString('base64url'),now=Date.now();await run('INSERT INTO sessions VALUES(?,?,?,?,?)',[digest(raw),user.id,now,now+12*3600000,now]);
  await run('DELETE FROM sessions WHERE user_id=? AND id NOT IN (SELECT id FROM sessions WHERE user_id=? ORDER BY created DESC LIMIT 10)',[user.id,user.id]);
  res.cookie(cookieName,raw,{...cookieOptions,maxAge:12*3600000});await audit('login',user.id);return publicUser(user);
 }
 async function resolve(req,touch=true){
  await ready;const raw=cookie(req);if(!raw||!/^[\w-]{43}$/.test(raw))return null;
  const now=Date.now(),row=await get('SELECT u.*,s.id AS session_id,s.created AS session_created FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires>? AND s.last_seen>? AND u.is_verified=1',[digest(raw),now,now-3600000]);
  if(!row)return null;if(touch)await run('UPDATE sessions SET last_seen=? WHERE id=?',[now,row.session_id]);return{...publicUser(row),sessionId:row.session_id,sessionCreated:row.session_created};
 }
 async function logout(req,res,everywhere=false){const user=await resolve(req);if(user){if(everywhere)await revoke(user.userId);else{await run('DELETE FROM sessions WHERE id=?',[user.sessionId]);events.emit('session-revoke',user.sessionId);}await audit(everywhere?'logout_all':'logout',user.userId);}res.clearCookie(cookieName,cookieOptions);}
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
 const cleanup=setInterval(()=>{Promise.all([run('DELETE FROM sessions WHERE expires<? OR last_seen<?',[Date.now(),Date.now()-3600000]),run('DELETE FROM security_limits WHERE expires<?',[Date.now()]),run('DELETE FROM auth_challenges WHERE expires<?',[Date.now()]),run('DELETE FROM security_events WHERE created<?',[Date.now()-30*86400000])]).catch(()=>{});},300000);cleanup.unref();
 return{ready,run,get,all,events,origin,production,secure,cookieName,issue,resolve,logout,revoke,audit,limit,validOrigin,challenge,consume,publicUser,close:()=>clearInterval(cleanup)};
}
module.exports={createSecurity,email,text,password,hashPassword,checkPassword};
