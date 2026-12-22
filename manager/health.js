'use strict';
// Run as the authenticated web service account, outside its mount namespace.
const net=require('node:net');
const {socketPath,frames,EXIT}=require('../shared/protocol');
async function health() {
    const socket=net.createConnection({path:socketPath});
    const timer=setTimeout(()=>socket.destroy(Error()),5000);
    try {
        socket.write('{"op":"health"}\n');
        const {value:[type,data]}=await frames(socket).next();
        if (type!==EXIT) throw Error();
        const result=JSON.parse(data);
        console.log(JSON.stringify(result));
        if(result.cleanupBlocked) process.exitCode=1;
    } finally {clearTimeout(timer);socket.destroy();}
}
health().catch(()=>{console.error('Manager indisponibil.');process.exitCode=1;});
