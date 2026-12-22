const {reply}=require('./capture');
const {runtime} = require('./containerRuntime');
const {validateFilePath}=require('./workspaceFiles');
const {validateProjectDirectory}=require('./projectDirectories');
async function manage(userId,operation,path,options={}){
 path=validateProjectDirectory(path);
 if(!['list','mkdir'].includes(operation)&&['/','/home','/home/student','/home/student/workspace','/home/student/cloud','/tmp'].includes(path))throw Error('Protected directory');
 if(options.destination){options.destination=validateFilePath(options.destination);if(options.destination===path||options.destination.startsWith(path+'/'))throw Error('Cannot copy or move a folder into itself');}
 const {stream}=await runtime.run(userId,{op:operation,path,destination:options.destination},options.bytes ?? options.content);
 return (await reply(stream,operation)).result;
}
module.exports={manage};
