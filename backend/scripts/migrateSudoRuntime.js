'use strict';
const {randomUUID}=require('node:crypto');
const {runtimeOptions,ensureNetwork}=require('../services/containerRuntime');
const {assertSandboxPolicy}=require('../services/sandboxPolicy');
async function migrate(docker,userId,{save=async()=>{}}={}){
    const old=docker.getContainer('eccc-user-'+userId),info=await old.inspect();
    if(info.Config.Labels?.['educode.runtime']==='sudo-v1'){assertSandboxPolicy(info,userId);return {alreadyMigrated:true};}
    // Snapshotting a container does not snapshot its mounted volumes.
    if(info.Mounts?.length)throw Error('This container uses volumes. Back up and migrate those volumes separately before enabling sudo.');
    await ensureNetwork(docker,userId);
    const backup='eccc-user-'+userId+'-migration-backup-'+randomUUID();
    let next,renamed=false,snapshot;
    try{
        if(info.State.Running)await old.stop({t:5});
        const tag='user-'+userId+'-'+Date.now();
        try {
            snapshot=await old.commit({repo:'educode-runtime-backup',tag,config:{Labels:{...info.Config.Labels,'educode.snapshot-owner':String(userId)}}});
        } catch(error) {
            if(error.statusCode!==404 || !/content digest/.test(error.message))throw error;
            // Some Docker Desktop image stores lose parent-layer metadata while
            // the container filesystem remains intact. Export that filesystem.
            await old.inspect();
            const archive=await old.export();
            const imported=await docker.importImage(archive,{repo:'educode-runtime-backup',tag,changes:['LABEL educode.snapshot-owner='+userId]});
            await new Promise((resolve,reject)=>docker.modem.followProgress(imported,error=>error?reject(error):resolve()));
            snapshot=await docker.getImage('educode-runtime-backup:'+tag).inspect();
        }
        const spec=runtimeOptions(userId,snapshot.Id,{volume:false});spec.name='eccc-user-'+userId+'-migration-'+randomUUID();
        next=await docker.createContainer(spec);await next.start();
        const script=`set -eu
if [ -e /usr/local/bin/sudo ]; then mv /usr/local/bin/sudo /usr/local/bin/sudo.educode-legacy-${randomUUID()}; fi
if [ ! -x /usr/bin/sudo ]; then apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y sudo; fi
printf 'student ALL=(ALL:ALL) NOPASSWD: ALL\\n' > /etc/sudoers.d/student
chmod 0440 /etc/sudoers.d/student
/usr/sbin/visudo -cf /etc/sudoers.d/student
`;
        const exec=await next.exec({User:'root',Cmd:['timeout','180','/bin/sh','-c',script],AttachStdout:true,AttachStderr:true});
        const stream=await exec.start({detach:false});let output='';stream.on('data',c=>output=(output+c.toString()).slice(-1500));
        await new Promise((resolve,reject)=>{stream.on('end',resolve);stream.on('error',reject);});
        if((await exec.inspect()).ExitCode!==0)throw Error('Sudo preparation failed: '+output);
        assertSandboxPolicy(await next.inspect(),userId);
        await old.rename({name:backup});renamed=true;await next.rename({name:'eccc-user-'+userId});
        const ready=await next.inspect();await save(ready.Id);
        return {containerId:ready.Id,backup,snapshot:snapshot.Id};
    }catch(error){
        if(next)await next.remove({force:true}).catch(()=>{});
        if(renamed)await old.rename({name:'eccc-user-'+userId});
        if(info.State.Running)await old.start().catch(()=>{});
        throw error;
    }
}
module.exports={migrate};
if(require.main===module){
    const id=process.argv[2];
    if(!/^[1-9]\d*$/.test(id||''))throw Error('Usage: node backend/scripts/migrateSudoRuntime.js USER_ID');
    const db=require('../models/db');
    (async()=>{await db.ready;const account=await new Promise((r,j)=>db.get('SELECT id FROM users WHERE id=?',[id],(e,v)=>e?j(e):r(v)));if(!account)throw Error('Account not found.');
        console.log(JSON.stringify(await migrate(new(require('dockerode'))(),id,{save:containerId=>new Promise((r,j)=>db.run('UPDATE users SET container_id=? WHERE id=?',[containerId,id],e=>e?j(e):r()))}),null,2));
    })().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>db.close());
}
