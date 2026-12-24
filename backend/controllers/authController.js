const {phone}=require('../../frontend/js/contact-policy');
const security=require('../security');
const {email:normalizeEmail,text,password,hashPassword,checkPassword}=require('../services/security');
const dummy=hashPassword(require('node:crypto').randomBytes(32).toString('hex'));
const find=address=>security.get('SELECT * FROM users WHERE lower(email)=? ORDER BY id LIMIT 1',[address]);
async function registerUser(data){
 const address=normalizeEmail(data.email),pass=password(data.parola);
 const values=[text(data.nume),text(data.prenume),address,phone(data.telefon||'',data.phoneCountry||'RO'),text(data.scoala,200),await hashPassword(pass)];
 if(await find(address))return{email:address};
 try{await security.run('INSERT INTO users(nume,prenume,email,telefon,scoala,parola_hash) VALUES(?,?,?,?,?,?)',values);}
 catch(e){if(e.code==='SQLITE_CONSTRAINT')return{email:address};throw e;}
 return{email:address,verificationCode:await security.challenge(address,'verify')};
}
async function resendVerification(value){const address=normalizeEmail(value),user=await find(address);return user&&!user.is_verified?security.challenge(address,'verify'):null;}
async function verifyUser(value,code){const address=normalizeEmail(value);await security.consume(address,'verify',code);await security.run('UPDATE users SET is_verified=1,verification_code=NULL WHERE lower(email)=?',[address]);return find(address);}
async function loginUser(value,pass){
 const address=normalizeEmail(value),user=await find(address),valid=await checkPassword(pass,user?.parola_hash||await dummy);
 if(!user||!valid){await security.audit('login_failed',user?.id);throw Error('Email sau parolă incorectă.');}
 if(!user.is_verified)throw Error('Contul nu este verificat. Solicită un cod nou pentru activare.');
 if(!user.parola_hash.startsWith('scrypt$32768$8$3$')){
  const hash=await hashPassword(pass);
  const result=await security.run('UPDATE users SET parola_hash=? WHERE id=? AND parola_hash=?',[hash,user.id,user.parola_hash]);
  if(result.changes)user.parola_hash=hash;
 }
 return user;
}
async function forgotPassword(value){const address=normalizeEmail(value),user=await find(address);return user?.is_verified && await security.active(user.id)?{resetCode:await security.challenge(address,'reset'),email:address}:{};}
async function resetPassword(value,code,newPassword){
 const address=normalizeEmail(value),hash=await hashPassword(password(newPassword));await security.consume(address,'reset',code);
 const user=await find(address);if(!user?.is_verified)throw Error('Cod incorect sau expirat.');
 await security.run('UPDATE users SET parola_hash=?,reset_code=NULL,reset_expires=NULL WHERE id=?',[hash,user.id]);await security.revoke(user.id);await security.audit('password_reset',user.id);
}
// Recheck inside the write, including after a slow password comparison.
async function updateAccount(userId,sessionId,assignments,values){
 const now=Date.now();
 const changed=await security.run(`UPDATE users SET ${assignments} WHERE id=? AND EXISTS
  (SELECT 1 FROM sessions WHERE user_id=users.id AND id=? AND expires>? AND last_seen>?)`,
  [...values,userId,sessionId,now,now-900000]);
 if(!changed.changes)throw Error('Sesiune încheiată.');
}
async function updateProfile(userId,data,sessionId){
 await updateAccount(userId,sessionId,'nume=?,prenume=?,telefon=?,scoala=?',
  [text(data.nume),text(data.prenume),phone(data.telefon||'',data.phoneCountry||'RO'),text(data.scoala||'',200,false)]);
}
async function changePassword(userId,oldPassword,newPassword,sessionId){
 password(newPassword);const user=await security.get('SELECT * FROM users WHERE id=?',[userId]);if(!user||!await checkPassword(oldPassword,user.parola_hash))throw Error('Parola curentă este incorectă.');
 await updateAccount(userId,sessionId,'parola_hash=?,reset_code=NULL,reset_expires=NULL',[await hashPassword(newPassword)]);
 await security.run('DELETE FROM auth_challenges WHERE email=? AND purpose=?',[user.email.toLowerCase(),'reset']);await security.revoke(userId);await security.audit('password_changed',userId);
}
module.exports={registerUser,resendVerification,verifyUser,loginUser,forgotPassword,resetPassword,updateProfile,changePassword};
