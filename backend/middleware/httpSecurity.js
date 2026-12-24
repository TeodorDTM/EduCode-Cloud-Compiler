const fs=require('node:fs/promises');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const security=require('../security');
const auth=require('./auth');
const PUBLIC=new Set(['/register','/login','/verify','/forgot-password','/reset-password','/resend-verification','/logout']);
function headers(req,res,next){
 res.removeHeader('X-Powered-By');
 res.set('Cache-Control','no-store');
 res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()','Cross-Origin-Resource-Policy':'same-origin'});
 if(security.secure)res.set('Strict-Transport-Security','max-age=31536000');
 if(security.production&&!req.secure)return res.status(400).send('HTTPS required.');
 next();
}
async function apiGate(req,res,next){
 res.set('Cache-Control','no-store');
 if(!['GET','HEAD','OPTIONS'].includes(req.method)){
  if(!security.validOrigin(req)||req.headers['x-educode-request']!=='1')return res.status(403).json({success:false,error:'Invalid request origin.'});
  if(!req.is('application/json'))return res.status(415).json({success:false,error:'JSON required.'});
 }
 const retry=await security.limit('ip:'+req.ip,300,60000);
 if(retry)return res.set('Retry-After',String(retry)).status(429).json({success:false,error:'Prea multe cereri. Încearcă din nou mai târziu.'});
 if(PUBLIC.has(req.path)||/^\/oauth\/(google|github)\/(start|callback)$/.test(req.path)||req.path==='/oauth/complete')return next();
 return auth(req,res,next);
}
async function accountLimits(req,res,next){
 const action=req.path;
 if(req.method==='DELETE' && /^\/account(?:\/|$)/i.test(action)){
  const retry=await security.limit('deletion:'+req.user.userId,5,900000);
  if(retry)return res.set('Retry-After',String(retry)).status(429).json({success:false,error:'Încearcă mai târziu.'});
 }
 if(PUBLIC.has(action)&&action!=='/logout'||action==='/oauth/complete'||action==='/change-password'){
  const address=typeof req.body?.email==='string'?req.body.email.trim().toLowerCase():String(req.user?.userId||req.ip);
  const delivery=['/register','/forgot-password','/resend-verification'].includes(action);
  const retries=await Promise.all([security.limit(`auth-ip:${req.ip}`,40,900000),security.limit(`${delivery?'mail':action}:${address}`,delivery?3:10,900000)]);
  const retry=Math.max(...retries);if(retry)return res.set('Retry-After',String(retry)).status(429).json({success:false,error:'Prea multe încercări. Încearcă din nou mai târziu.'});
 }
 next();
}
let uploads=0;
async function uploadGuard(req,res,next,part=false){
 if(req.method!=='POST')return next();
 if(uploads>=1||!part && await security.limit('upload:'+req.user.userId,20,300000))return res.set('Retry-After','10').status(429).json({success:false,error:'Încărcare indisponibilă. Reîncearcă mai târziu.'});
 // Recheck after the asynchronous limiter so concurrent requests cannot bypass the cap.
 if(uploads>=1)return res.set('Retry-After','10').status(429).json({success:false,error:'Încărcare indisponibilă. Reîncearcă mai târziu.'});
 if(res.destroyed)return;
 uploads++;let released=false;const release=()=>{if(!released){released=true;uploads--;}};res.once('close',release);res.once('finish',release);next();
}
function pages(app){
 const root=path.join(__dirname,'../../frontend'),names=['index','auth','home','workspace','explorer','terminal','settings','profile'];
 for(const name of names){
  const route=name==='index'?'/':`/${name}`;
  app.get(`/${name}.html`,(req,res)=>res.redirect(308,route+(req.url.includes('?')?req.url.slice(req.url.indexOf('?')):'')));
  if(name!=='index')app.get(`/${name}/`,(req,res)=>res.redirect(308,route+(req.url.includes('?')?req.url.slice(req.url.indexOf('?')):'')));
  app.get(route,async(req,res)=>{
   let user=null;
   if(!['index','auth'].includes(name)){user=await security.resolve(req);if(!user)return res.redirect('/auth?action=login');}
   const nonce=randomBytes(18).toString('base64');
   res.set({'Cache-Control':'no-store','Content-Security-Policy':`default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'nonce-${nonce}' 'unsafe-eval' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://cdn.socket.io; script-src-attr 'none'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; worker-src 'self' blob:; frame-src 'self' blob:`});
   let html=await fs.readFile(path.join(root,name+'.html'),'utf8');
   html=html.replace(/<script\b/g,`<script nonce="${nonce}"`);
   const profile=user?{...security.summary(user),idleAt:user.idleAt,expires:user.expires}:null;
   const bootstrap=JSON.stringify(profile).replace(/</g,'\\u003c');
   html=html.replace('<head>',`<head><script nonce="${nonce}">window.__EDUCODE_USER__=${bootstrap};document.currentScript.remove();</script>`);
   res.type('html').send(html);
  });
 }
 for(const folder of ['js','css','assets','vendor'])app.use('/'+folder,require('express').static(path.join(root,folder),{dotfiles:'deny',index:false}));
 app.use('/api',(req,res)=>res.status(404).json({success:false,error:'Endpoint not found.'}));
 app.use((req,res)=>res.status(404).type('text').send('Page not found.'));
 app.use((error,req,res,next)=>{
  if(res.headersSent)return res.destroy();
  if(error.type==='request.aborted')return;
  const status=error.type==='entity.too.large'?413:error instanceof SyntaxError?400:500;
  if(status===500)require('../../shared/audit').audit('server','deny');
  res.status(status).json({success:false,error:status===413?'Fișier prea mare.':status===400?'Invalid request.':'Internal server error.'});
 });
}
module.exports={headers,apiGate,accountLimits,uploadGuard,pages};
