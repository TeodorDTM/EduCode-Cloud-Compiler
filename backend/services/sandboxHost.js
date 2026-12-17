'use strict';
const net = require('node:net');

// The fixed socket is created by the operator in /run. The helper keeps its
// locks until we close the connection, including during Docker dispatch.
function acquire(action, student, signal) {
    return new Promise((resolve,reject) => {
        const socket = net.createConnection({path:'/run/educode-verify.sock',signal});
        let buffer = '';
        function fail() {
            socket.destroy();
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
                resolve({proof, get closed(){return socket.destroyed;}, release:()=>socket.destroy()});
            } catch { fail(); }
        });
        socket.write(JSON.stringify([action,student]) + '\n');
    });
}

module.exports = {acquire};
