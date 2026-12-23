'use strict';
// Browser-only QA. The existing HTTP fixture replaces SQLite, email and
// Docker before importing the application. No lab socket or persistent files.
const fixture=require('../../tests/security-fixture.cjs');
const {SandboxError}=require('../../shared/protocol');
const {createHash}=require('node:crypto');
const file='/home/student/workspace/Test/main.py';

async function workspaceFixture() {
    for (const key of ['TRUST_PROXY','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GITHUB_CLIENT_ID','GITHUB_CLIENT_SECRET'])
        delete process.env[key];
    let text='print("A")',revision=0;
    const token=()=>createHash('sha256').update(String(revision)).update(text).digest('hex');
    function check(id,path) {
        if(id!==1 || path!==file)throw new SandboxError('MISSING');
    }
    const app=await fixture({
        async readWorkspaceFile(id,path,op) {
            check(id,path);
            if(op==='version')return {success:true,version:token()};
            if(op==='read')return text;
            return {success:true,binary:false,content:text,version:token(),size:Buffer.byteLength(text)};
        },
        async writeWorkspaceFile(id,path,content,base) {
            check(id,path);
            if(typeof content!=='string' || Buffer.byteLength(content)>5*1024**2)throw new SandboxError('FILE_LIMIT');
            if(content!==text){
                if(base!==token())throw Object.assign(new SandboxError('CONFLICT'),{version:token()});
                text=content;
                revision++;
            }
            return {success:true,version:token()};
        }
    });
    app.server.prependListener('request',(_,res)=>res.setHeader('X-EduCode-Fixture','workspace'));
    return app;
}
module.exports=workspaceFixture;

if(require.main===module)workspaceFixture().then(f=>{
    f.server.listen(3168,'127.0.0.1',()=>console.log('Workspace sintetic · http://127.0.0.1:3168/auth?action=login'));
    // Close via Enter or the fixed time limit, including any test sockets.
    const stop=()=>{
        clearTimeout(deadline);
        process.stdin.pause();
        void f.close();
        f.server.closeAllConnections();
    };
    const deadline=setTimeout(stop,15*60*1000).unref();
    if(process.stdin.isTTY)process.stdin.once('data',stop);
});
