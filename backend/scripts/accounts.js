'use strict';
// Local CLI under the web service UID. Never run schema creation or migrations here.
const sqlite=require('sqlite3');
const {worker,states}=require('../services/accountDeletion');
async function main(){
    const [action,value,...extra]=process.argv.slice(2);
    if(extra.length || !['health','list','retry','restore','revoke'].includes(action))throw Error();
    const db=await new Promise((resolve,reject)=>{
        const connection=new sqlite.Database('/srv/educode/web/database.sqlite',sqlite.OPEN_READWRITE,
            error=>error?reject(error):resolve(connection));
    });
    const query=method=>(sql,args=[])=>new Promise((resolve,reject)=>db[method](sql,args,function(error,rows){
        if(error)reject(error);else resolve(method==='run'?{changes:this.changes}:rows);
    }));
    const s={run:query('run'),get:query('get'),all:query('all'),
        audit:event=>s.run('INSERT INTO security_events(event,created) VALUES(?,?)',[event,Date.now()])};
    const queue=worker(s);
    try{
        if(action==='health' && !value){
            const counts=await queue.health();
            process.stdout.write(JSON.stringify(counts)+'\n');
            if(counts.stuck)process.exitCode=1;
        }else if(action==='list' && [...states,'restoring'].includes(value)){
            const rows=await s.all('SELECT user_id,due,attempts,retry FROM account_deletions WHERE state=? LIMIT 10000',[value]);
            await s.audit('operator.list');
            for(const row of rows)process.stdout.write(JSON.stringify(row)+'\n');
        }else{
            const id=Number(value);
            if(!Number.isSafeInteger(id)||id<1||String(id)!==value)throw Error();
            if(action==='revoke'){
                if(!await s.get('SELECT 1 FROM users WHERE id=?',[id]))throw Error();
                await s.run('DELETE FROM sessions WHERE user_id=?',[id]);
                await s.audit('operator.revoke');
                if(await require('../services/containerRuntime').runtime.run(id,{op:'forgetSessions'})!==true)throw Error();
            }else if(action==='restore'||action==='retry')await queue[action](id);
            else throw Error();
        }
    }finally{db.close();}
}
main().catch(()=>{require('../../shared/audit').audit('operator','deny');process.exitCode=1;});
