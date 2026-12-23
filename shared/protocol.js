'use strict';

const socketPath = '/run/educode-manager.sock';
const MiB = 1024 ** 2;
const headerLimit = 32768;
const messages = {
    SANDBOX_UNVERIFIED:'Mediul de lucru nu a putut fi verificat.',
    MANAGER_UNAVAILABLE:'Managerul mediului de lucru este indisponibil. Încearcă din nou.',
    TIMEOUT:'Limita de timp a fost depășită.',
    IDLE:'Sesiunea a expirat din cauza inactivității.',
    ENTRY_LIMIT:'Prea multe fișiere. Operația poate fi parțială. Verifică folderul.',
    PATH_LIMIT:'Calea este prea adâncă sau numele este prea lung. Verifică folderul.',
    FILE_LIMIT:'Fișier prea mare pentru planul tău.',
    BASE_REQUIRED:'Redeschide fișierul pentru a verifica versiunea.',
    CONFLICT:'Fișierul s-a schimbat pe disc.',
    MISSING:'Fișierul a fost mutat sau șters.',
    EXISTS:'Există deja un fișier sau folder cu acest nume.',
    UNSAFE:'Tipul fișierului nu este permis.',
    INVALID_NAME:'Nume de fișier invalid.',
    NO_SPACE:'Spațiu insuficient. Verifică limita de spațiu și numărul de fișiere.',
    UPLOAD_GONE:'Încărcarea nu există sau a expirat.',
    HASH_MISMATCH:'Verificarea integrității a eșuat. Verifică fișierul.',
    CHUNK_CONFLICT:'Datele diferă de transferul confirmat.',
    INCOMPLETE:'Mai sunt fragmente de încărcat.',
    DESTINATION:'Fișierul sau folderul nu este disponibil.',
    INTERRUPTED:'Încărcare întreruptă. Nimic nu a fost modificat.',
    UNCERTAIN:'Publicare neconfirmată. Verifică fișierul înainte de a reîncerca.',
    OUTPUT_LIMIT:'Ieșire prea mare. [output truncated]',
    PARTIAL:'Operația poate fi parțială. Verifică folderul înainte de a reîncerca.',
    STOP:'Execuție oprită.',
    SANDBOX_RESTART:'Mediul de lucru a fost întrerupt.',
    CLEANUP_FAILED:'Oprire neconfirmată. Contactează administratorul.',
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
const READY=0, OUT=1, ERR=2, EXIT=3, DENY=4, STATE=5;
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

module.exports={socketPath,MiB,headerLimit,SandboxError,READY,OUT,ERR,EXIT,DENY,STATE,frame,frames};
