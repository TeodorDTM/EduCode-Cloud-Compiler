'use strict';
// Dedicated loopback browser fixture. Avoid all manager connections, including
// background work and terminal revocation, even if a test takes an unexpected path.
const {runtime}=require('../../backend/services/containerRuntime');
const actions=require('../../shared/lifecycle');
runtime.run=async(owner,request)=>{
    if(![1,2].includes(owner) || !actions.includes(request.op))throw Error();
    return true;
};
require('./workspace-serve.cjs')().then(f=>{
    f.server.listen(3172,'127.0.0.1');
    const stop=()=>{clearTimeout(timer);process.stdin.pause();void f.close();f.server.closeAllConnections();};
    const timer=setTimeout(stop,600000);
    if(process.stdin.isTTY)process.stdin.once('data',stop);
});
