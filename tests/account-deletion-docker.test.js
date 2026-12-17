require('./legacy-docker.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const Docker=require('dockerode'),{randomUUID}=require('crypto');
const {removeAccountContainers}=require('../backend/services/accountDeletion');
const {homeVolume,runtimeOptions,ensureNetwork}=require('../backend/services/containerRuntime');
test('account cleanup removes canonical container, backups and volume, never another account',{timeout:60000},async()=>{
 const docker=new Docker(),id=Date.now(),other=id+1,created=[];
 const volume=await docker.createVolume({Name:homeVolume(id),Labels:{'educode.owner':String(id)}});
 await ensureNetwork(docker,id);await ensureNetwork(docker,other);
 try {
  for(const suffix of ['', '-backup-'+randomUUID(),'-migration-backup-'+randomUUID()]){
   const spec=runtimeOptions(id,'educode-package-test');spec.name+=suffix;
   const c=await docker.createContainer(spec);created.push(c);await c.start();
  }
  const otherSpec=runtimeOptions(other,'educode-package-test');delete otherSpec.HostConfig.Mounts;
  const preserved=await docker.createContainer(otherSpec);created.push(preserved);await preserved.start();
  await removeAccountContainers(docker,id);
  for(const c of created.slice(0,3))await assert.rejects(c.inspect(),e=>e.statusCode===404);
  await assert.rejects(volume.inspect(),e=>e.statusCode===404);
  assert.equal((await preserved.inspect()).State.Running,true);
  assert.equal(await removeAccountContainers(docker,id),true,'retry with absent resources succeeds');
 }finally{
  for(const c of created)await c.remove({force:true}).catch(()=>{});
  await volume.remove().catch(()=>{});
  await removeAccountContainers(docker,id);await removeAccountContainers(docker,other);
 }
});
