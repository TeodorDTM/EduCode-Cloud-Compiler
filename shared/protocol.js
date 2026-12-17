'use strict';

const socketPath = '/run/educode-manager.sock';
const MiB = 1024 ** 2;
const headerLimit = 32768;
const messages = {
    SANDBOX_UNVERIFIED:'Mediul de lucru nu a putut fi verificat.',
    MANAGER_UNAVAILABLE:'Managerul mediului de lucru este indisponibil. Încearcă din nou.',
    TIMEOUT:'Operația din mediul de lucru a expirat.',
    TOO_LARGE:'Limita de transfer a fost depășită.',
    BUSY:'Managerul mediului de lucru este ocupat. Încearcă din nou.',
    RATE_LIMIT:'Prea multe cereri. Încearcă din nou mai târziu.',
    BAD_PEER:'Acces refuzat.',
    INVALID_REQUEST:'Cerere invalidă pentru mediul de lucru.',
    UNKNOWN_OPERATION:'Operație necunoscută.',
    SESSION_EXPIRED:'Sesiunea terminalului a expirat.'
};

class SandboxError extends Error {
    constructor(code = 'SANDBOX_UNVERIFIED') {
        if (typeof code !== 'string' || !Object.hasOwn(messages,code)) code='MANAGER_UNAVAILABLE';
        super(messages[code]);
        this.code=code;
    }
}

// One request per connection. Replies use separate channels for control and
// guest bytes so that even a hostile shell cannot manufacture an exit status.
const READY=0, OUT=1, ERR=2, EXIT=3, DENY=4;
function frame(type,body) {
    const data=Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const buffer=Buffer.allocUnsafe(5+data.length);
    buffer[0]=type;
    buffer.writeUInt32BE(data.length,1);
    data.copy(buffer,5);
    return buffer;
}

// Incremental decoder for the two fixed headers. Bound allocations before
// accepting a payload, even when headers or UTF-8 data straddle reads.
async function* frames(source, multiplexed=false) {
    const header=Buffer.alloc(multiplexed?8:5);
    let offset=0, data, filled=0;
    for await (const chunk of source) {
        let index=0;
        while (index<chunk.length) {
            if (offset<header.length) {
                const n=chunk.copy(header,offset,index);
                offset+=n; index+=n;
                if (offset<header.length) continue;
                const size=header.readUInt32BE(header.length-4);
                if (size>MiB || (multiplexed && (![OUT,ERR].includes(header[0]) || header.readUIntBE(1,3)!==0)))
                    throw new SandboxError('TOO_LARGE');
                data=Buffer.allocUnsafe(size);
                filled=0;
            }
            const n=chunk.copy(data,filled,index);
            filled+=n; index+=n;
            if (filled===data.length) {
                yield [header[0],data];
                offset=0;
            }
        }
    }
    if (offset) throw new SandboxError('MANAGER_UNAVAILABLE');
}

module.exports={socketPath,MiB,headerLimit,SandboxError,READY,OUT,ERR,EXIT,DENY,frame,frames};
