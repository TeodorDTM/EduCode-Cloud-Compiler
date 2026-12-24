'use strict';
const net = require('node:net');

// The fixed socket is created by the operator in /run. The helper keeps its
// locks until we close the connection, including during Docker dispatch.
function acquire(action, student, signal) {
    return new Promise((resolve,reject) => {
        const socket = net.createConnection({path:'/run/educode-verify.sock',signal});
        let buffer = '';
        let pending;
        function fail() {
            socket.destroy();
            pending?.reject(new Error('Worker evidence unavailable'));
            reject(new Error('Host verifier unavailable'));
        }
        socket.on('error',fail);
        socket.on('close',fail);
        socket.setEncoding('utf8');
        socket.on('data',chunk=>{
            buffer += chunk;
            if (buffer.length > 8192) return fail();
            if (!buffer.includes('\n')) return;
            try {
                const proof = JSON.parse(buffer);
                if (buffer.indexOf('\n') !== buffer.length - 1) return fail();
                buffer='';
                if (pending) {
                    const reply=pending;
                    pending=null;
                    return reply.resolve(proof);
                }
                function confirm(id,existing=false) {
                    if (pending || socket.destroyed || !/^[0-9a-f]{64}$/.test(id)) throw Error('Invalid worker');
                    return new Promise((resolve,reject)=>{
                        pending={resolve,reject};
                        socket.write((existing?'@':'')+id+'\n');
                    });
                }
                resolve({proof,confirm, get closed(){return socket.destroyed;}, release:()=>socket.destroy()});
            } catch { fail(); }
        });
        socket.write(JSON.stringify([action,student]) + '\n');
    });
}

module.exports = {acquire};
