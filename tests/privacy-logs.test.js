'use strict';
const test=require('node:test'),assert=require('node:assert/strict');

test('mail success, rejected recipients and hostile manager fields cannot enter logs',async t=>{
    const secret='Secret Name +40712345678 School code() bearer-secret synthetic@example.test';
    const rows=[];
    for(const method of ['log','error','warn'])t.mock.method(console,method,(...args)=>rows.push(args));
    t.mock.method(require('dotenv'),'config',()=>{});
    let ok=true;
    t.mock.method(require('nodemailer'),'createTransport',()=>({async sendMail(){
        if(!ok)throw Error(secret);
    }}));
    const mail=require('../backend/services/emailService');
    for(const send of [mail.sendVerificationEmail,mail.sendPasswordResetEmail,mail.sendDeletionEmail]){
        ok=true;await send(secret,123456);
        ok=false;await assert.rejects(send(secret,123456));
    }
    const {redact}=require('../shared/audit');
    rows.push(redact({event:'manager',operation:secret,result:secret,reason:secret,student:secret,
        id:secret,failedChecks:[secret],output:secret}));
    assert.ok(rows.length>=7);
    assert.doesNotMatch(JSON.stringify(rows),/Secret|407123|School|code\(|bearer|@|123456/);
});
