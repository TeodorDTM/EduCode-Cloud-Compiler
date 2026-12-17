const {runtime} = require('./containerRuntime');
const {validateFilePath}=require('./workspaceFiles');
const {validateProjectDirectory}=require('./projectDirectories');
async function manage(userId,operation,path,options={}){
 path=validateProjectDirectory(path);
 if(!['list','mkdir'].includes(operation)&&['/','/home','/home/student','/home/student/workspace','/home/student/cloud','/tmp'].includes(path))throw Error('Protected directory');
 if(options.destination){options.destination=validateFilePath(options.destination);if(options.destination===path||options.destination.startsWith(path+'/'))throw Error('Cannot copy or move a folder into itself');}
 const {stream}=await runtime.run(userId,{op:operation,path,destination:options.destination},options.bytes ?? options.content);
 const result=new Promise((resolve,reject)=>{
  const out=[],err=[];runtime.demux(stream,{write:d=>out.push(Buffer.from(d))},{write:d=>err.push(Buffer.from(d))});
  stream.on('error',reject);stream.on('end',()=>{stream.destroy();try{const data=JSON.parse(Buffer.concat(out).toString());if(!data.success)throw Error(data.error);resolve(data.result);}catch(e){reject(e);}});
 });
 return result;
}
module.exports={manage};
