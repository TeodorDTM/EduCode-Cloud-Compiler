const {reply}=require('./capture');
const {runtime} = require('./containerRuntime');
const {validateFilePath}=require('./workspaceFiles');
const {validateProjectDirectory}=require('./projectDirectories');
async function manage(userId,operation,path,options={}){
 path=['list','mkdir'].includes(operation)?validateProjectDirectory(path):validateFilePath(path);
 if(!['list','mkdir'].includes(operation)&&['/','/home','/home/student','/home/student/workspace','/home/student/cloud','/tmp'].includes(path))throw Error('Protected directory');
 if(options.destination){options.destination=validateFilePath(options.destination);if(options.destination===path||options.destination.startsWith(path+'/'))throw Error('Cannot copy or move a folder into itself');}
 const {stream}=await runtime.run(userId,{op:operation,path,destination:options.destination,choice:options.choice,baseVersion:options.baseVersion},options.bytes ?? options.content);
 const data=await reply(stream,operation);
 if(operation==='upload') {
    const {validateFolderName,validVersion}=require('../../shared/paths');
    if(!validVersion(data.version))throw new (require('./containerRuntime').SandboxError)('UNCERTAIN');
    return {success:true,fileName:validateFolderName(data.fileName),version:data.version};
 }
 return data.result;
}
module.exports={manage};
