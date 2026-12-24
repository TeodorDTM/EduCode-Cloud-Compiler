const security=require('./services/security').createSecurity(require('./models/db'));
security.ready=security.ready.then(()=>require('./services/accountDeletion').install(security));
module.exports=security;
