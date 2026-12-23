'use strict';
// Loopback only. No live manager, real DB, Docker, email or credentials.
const fixture=require('../../tests/security-fixture.cjs');
const {runtime}=require('../../backend/services/containerRuntime');
const {setup}=require('../../tests/transfers-fixture.cjs');
const service=require('../../backend/services/dockerService');
const fs=require('node:fs');
async function serve(){
    for(const key of ['TRUST_PROXY','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GITHUB_CLIENT_ID','GITHUB_CLIENT_SECRET'])
        delete process.env[key];
    let cleanup;
    const mock=setup({after:fn=>{cleanup=fn;}});
    fs.writeFileSync(mock.home+'/workspace/sample.svg','<svg><text>Exemplu</text></svg>');
    runtime.run=async(owner,request,bytes)=>{
        if(owner!==1 || !['list','sample','download','uploadStart','uploadChunk','uploadStatus','uploadAbort','uploadFinish']
            .includes(request.op))throw Error();
        if(request.op==='uploadChunk')await new Promise(r=>setTimeout(r,300));
        return mock.client.run(owner,request,bytes);
    };
    runtime.open=runtime.remove=runtime.reattach=async()=>{throw Error();};
    const app=await fixture({listFilesInContainer:service.listFilesInContainer});
    app.server.prependListener('request',(_,res)=>res.setHeader('X-EduCode-Fixture','transfers'));
    app.server.listen(3169,'127.0.0.1',()=>console.log('Explorer sintetic · http://127.0.0.1:3169'));
    const stop=async()=>{
        clearTimeout(deadline);
        process.stdin.pause();
        app.server.closeAllConnections();
        await app.close();
        cleanup();
    };
    const deadline=setTimeout(stop,300000).unref();
    if(process.stdin.isTTY)process.stdin.once('data',stop);
}
serve();
