const security=require('../security');
module.exports=async function authMiddleware(req,res,next){
 try{
  req.user ||= await security.resolve(req);
  if(!req.user)return res.status(401).json({success:false,error:'Autentificare necesară.'});
  for(const value of [req.params?.userId,req.query?.userId,req.body?.userId])if(value!==undefined&&String(value)!==String(req.user.userId))return res.status(403).json({success:false,error:'Access denied.'});
  next();
 }catch(error){next(error);}
};
