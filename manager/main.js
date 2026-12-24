'use strict';
const fs=require('node:fs');
const net=require('node:net');
const {socketPath}=require('../shared/protocol');
const {createRuntime}=require('./containerRuntime');
const {createManager}=require('./server');
const native=require('./build/peer.node');

if (process.env.LISTEN_PID!==String(process.pid) || process.env.LISTEN_FDS!=='1')
    throw Error('Manager requires systemd socket activation');
const identity=native.listener();
const file=fs.lstatSync(socketPath);
if (!file.isSocket() || file.uid!==0 || file.gid!==identity.gid || (file.mode&0o7777)!==0o660)
    throw Error('Unsafe manager socket');

// Synchronous writes avoid an unbounded Node log queue on a slow journal.
function audit(row) {
    fs.writeSync(1,JSON.stringify(require('../shared/audit').redact(row))+'\n');
}
const runtime=createRuntime(require('./engine'),require('./sandboxHost'),audit);
const accept=createManager({
    runtime,identity,audit,journal:new (require('./publication').Journal)(process.env.EDUCODE_DATA_ROOT+'/manager-intents'),
    credentials:socket=>native.peer(socket._handle?.fd)
});
async function serve() {
    await runtime.workers.reap();await accept.reapShells();await accept.sweep();
    let sweeping=false;
    setInterval(async()=>{
        if (sweeping) return;
        sweeping=true;
        try {await runtime.workers.reap();await accept.sweep();}
        catch {audit({event:'worker_sweep',result:'deny',reason:'CLEANUP_FAILED'});}
        finally {sweeping=false;}
    },10000).unref();
    net.createServer({allowHalfOpen:true},accept).listen({fd:3});
}
serve().catch(()=>{audit({event:'worker_startup',result:'deny',reason:'CLEANUP_FAILED'});process.exitCode=1;});
