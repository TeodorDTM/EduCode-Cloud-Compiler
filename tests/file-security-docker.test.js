require('./legacy-docker.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),Docker=require('dockerode');
const {manage}=require('../backend/services/fileManagement');
const {accessFile}=require('../backend/services/workspaceFiles');
const {uploadFileToContainer}=require('../backend/services/dockerService');
test('file operations resist shell injection, symlink redirection and overwrites', {timeout:60000},async()=>{
 const docker=new Docker(),id='security-files-'+Date.now(),c=await docker.createContainer({Image:'eccc-student-env',name:'eccc-user-'+id,Cmd:['sleep','90'],User:'student',NetworkDisabled:true,HostConfig:{CapDrop:['ALL'],SecurityOpt:['no-new-privileges:true'],PidsLimit:128}});
 try{
  await c.start();const base='/home/student/workspace',folder=base+'/secure';await manage(c,'mkdir',base);await manage(c,'mkdir',folder);
  const name='quote";$(touch INJECTED).txt';await manage(c,'create',folder+'/'+name,{content:'ă 😀\n\n'});assert.equal(await accessFile(c,folder+'/'+name,'read'),'ă 😀\n\n');
  assert.deepEqual((await manage(c,'list',folder)).map(v=>v.name),[name]);
  await assert.rejects(manage(c,'create',folder+'/'+name,{content:'overwrite'}));
  const bytes=Buffer.from([0,255,1,2,10]);await uploadFileToContainer(id,folder,'imagine-ă.png',bytes.toString('base64'));assert.deepEqual(Buffer.from(await accessFile(c,folder+'/imagine-ă.png','binary'),'base64'),bytes);
  await manage(c,'rename',folder+'/'+name,{destination:folder+'/renamed.txt'});await manage(c,'copy',folder+'/renamed.txt',{destination:folder+'/copy.txt'});
  assert.equal(await accessFile(c,folder+'/copy.txt','read'),'ă 😀\n\n');await assert.rejects(manage(c,'rename',folder+'/renamed.txt',{destination:folder+'/copy.txt'}));
  const exec=await c.exec({Cmd:['python3','-c',`import os;os.symlink('/tmp','${folder}/linked');os.symlink('/etc/passwd','${folder}/pass');os.mkfifo('${folder}/pipe')`],AttachStdout:true,AttachStderr:true});const stream=await exec.start({detach:false});stream.resume();await new Promise(r=>stream.on('end',r));
  await assert.rejects(manage(c,'create',folder+'/linked/escape',{content:'bad'}));await assert.rejects(uploadFileToContainer(id,folder,'pass',Buffer.from('bad').toString('base64')));
  await assert.rejects(manage(c,'copy',folder+'/pass',{destination:folder+'/copied-link'}));await assert.rejects(uploadFileToContainer(id,folder,'pipe',Buffer.from('bad').toString('base64')));
  await assert.rejects(manage(c,'delete','/home/student'));await assert.rejects(manage(c,'copy',folder,{destination:folder+'/nested'}));
  const sudo=await c.exec({Cmd:['sudo','-n','id','-u'],AttachStdout:true,AttachStderr:true});const st=await sudo.start({detach:false});st.resume();await new Promise(r=>st.on('end',r));assert.notEqual((await sudo.inspect()).ExitCode,0,'no-new-privileges prevents old image sudo escalation');
  await manage(c,'delete',folder);assert.ok(!(await manage(c,'list',base)).some(v=>v.name==='secure'));
 }finally{await c.remove({force:true});}
});
