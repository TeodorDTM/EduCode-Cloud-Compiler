require('./legacy-docker.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),Docker=require('dockerode');
const {migrate}=require('../backend/scripts/migrateSudoRuntime');
const {runtimeOptions}=require('../backend/services/containerRuntime');
const {removeAccountContainers}=require('../backend/services/accountDeletion');
const {assertSandboxPolicy}=require('../backend/services/sandboxPolicy');
async function command(c,Cmd){const e=await c.exec({User:'student',Cmd,AttachStdout:true,AttachStderr:true});const s=await e.start({detach:false});let output='';s.on('data',d=>output+=d.toString());await new Promise((r,j)=>{s.on('end',r);s.on('error',j);});return{code:(await e.inspect()).ExitCode,output};}
test('migration preserves full filesystem and enables real sudo and apt without host mounts',{timeout:180000},async()=>{
 const docker=new Docker(),id=Date.now();const spec=runtimeOptions(id,'eccc-student-env',{volume:false});spec.HostConfig.NetworkMode='none';spec.HostConfig.SecurityOpt=['no-new-privileges:true'];delete spec.Labels['educode.runtime'];
 const old=await docker.createContainer(spec);try{
  await old.start();assert.equal((await command(old,['python3','-c',"from pathlib import Path;Path('/tmp/migration-check').write_text('keep');Path('/home/student/check').write_text('home')"])).code,0);
  assert.notEqual((await command(old,['sudo','-n','true'])).code,0);
  const result=await migrate(docker,id);const next=docker.getContainer(result.containerId);
  assert.equal((await old.inspect()).State.Running,false);const info=await next.inspect();assertSandboxPolicy(info,id);
  assert.equal(info.HostConfig.Privileged,false);assert.equal(info.Mounts.length,0);
  assert.equal((await command(next,['sudo','-n','id','-u'])).code,0);
  assert.equal((await command(next,['cat','/tmp/migration-check','/home/student/check'])).output.includes('keephome'),true);
  const update=await command(next,['sudo','-n','apt-get','update']);assert.equal(update.code,0,update.output);
  const install=await command(next,['sudo','-n','apt-get','install','-y','tree']);assert.equal(install.code,0,install.output);
 }finally{await removeAccountContainers(docker,id);}
});
