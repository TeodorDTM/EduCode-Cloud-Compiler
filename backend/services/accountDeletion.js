'use strict';
const {randomUUID}=require('node:crypto');
const {audit}=require('../../shared/audit');
const states=Object.freeze(['requested','revoking','revoked','hold','stopAccount','purgeContainer',
    'purgeNetwork','purgeHome','purgeQuota','retireAccount','erasing','completed']);
const maximum=8;
const day=86400000;

async function install({run}){
    // Single-statement transitions. No open transaction across an await on a
    // connection shared with unrelated Express requests.
    await run(`CREATE TRIGGER IF NOT EXISTS revoke_deletion AFTER INSERT ON account_deletions BEGIN
        DELETE FROM sessions WHERE user_id=NEW.user_id;
        DELETE FROM auth_challenges WHERE lower(email)=(SELECT lower(email) FROM users WHERE id=NEW.user_id);
        INSERT INTO security_events(event,created) VALUES('deletion.requested',unixepoch()*1000);
        END`);
    await run(`CREATE TRIGGER IF NOT EXISTS audit_deletion AFTER UPDATE OF state ON account_deletions
        WHEN NEW.state<>OLD.state BEGIN
        INSERT INTO security_events(event,created) VALUES('deletion.'||NEW.state,unixepoch()*1000);
        END`);
    await run(`CREATE TRIGGER IF NOT EXISTS no_reuse AFTER INSERT ON users
        WHEN EXISTS(SELECT 1 FROM account_deletions WHERE user_id=NEW.id)
        BEGIN SELECT RAISE(ABORT,'retired'); END`);
    await run(`CREATE TRIGGER IF NOT EXISTS educode_delete_account_data
        BEFORE DELETE ON users BEGIN
        DELETE FROM projects WHERE user_id=OLD.id;
        DELETE FROM user_settings WHERE user_id=OLD.id;
        DELETE FROM oauth_identities WHERE user_id=OLD.id;
        DELETE FROM sessions WHERE user_id=OLD.id;
        DELETE FROM auth_challenges WHERE lower(email)=lower(OLD.email);
        DELETE FROM security_events WHERE user_id=OLD.id;
        END`);
    for(const table of ['projects','user_settings','oauth_identities','sessions']){
        await run(`CREATE TRIGGER IF NOT EXISTS guard_${table} BEFORE INSERT ON ${table}
          WHEN EXISTS(SELECT 1 FROM account_deletions WHERE user_id=NEW.user_id)
          BEGIN SELECT RAISE(ABORT,'inactive'); END`);
    }
    await run(`CREATE TRIGGER IF NOT EXISTS guard_account BEFORE UPDATE ON users
        WHEN EXISTS(SELECT 1 FROM account_deletions WHERE user_id=OLD.id)
        BEGIN SELECT RAISE(ABORT,'inactive'); END`);
    await run(`CREATE TRIGGER IF NOT EXISTS guard_password AFTER UPDATE OF parola_hash ON users
        WHEN OLD.parola_hash<>NEW.parola_hash BEGIN DELETE FROM sessions WHERE user_id=NEW.id; END`);
}

function worker(s,{manager,notify,clock=Date.now,after=()=>{},days=Number(process.env.DELETE_HOLD_DAYS??7)}={}){
    if(!Number.isInteger(days)||days<1||days>30)throw Error('Invalid recovery window');
    const status=id=>s.get('SELECT * FROM account_deletions WHERE user_id=?',[id]);
    const health=()=>s.get(`SELECT count(*) AS pending,count(*) FILTER(WHERE attempts>=?) AS stuck
        FROM account_deletions WHERE state<>'completed'`,[maximum]);
    async function request({userId:id,sessionId},hash){
        const now=clock(),due=now+days*day;
        const result=await s.run(`INSERT INTO account_deletions(user_id,state,due)
            SELECT u.id,'requested',? FROM users u JOIN sessions t ON u.id=t.user_id
            WHERE u.id=? AND t.id=? AND t.created>=? AND t.expires>? AND t.last_seen>?
                AND u.parola_hash=? AND u.is_verified=1`,[due,id,sessionId,now-300000,now,now-900000,hash]);
        if(!result.changes)throw Error('Inactive session');
        s.events.emit('revoke',id);
        audit('deletion','ok','requested');
        return due;
    }
    async function operator(id,action,sql){
        const result=await s.run(sql,[id,clock()]);
        await s.audit('operator.'+action+(result.changes?'.ok':'.deny'));
        audit('operator',result.changes?'ok':'deny',action);
        if(!result.changes)throw Error('Action refused');
    }
    const restore=id=>operator(id,'recover',`UPDATE account_deletions SET state='restoring',retry=0,attempts=0,
        lease=NULL,until_ms=0 WHERE user_id=?1 AND due>?2 AND until_ms<=?2
        AND state IN ('requested','revoking','revoked','hold')`);
    const retry=id=>operator(id,'retry',`UPDATE account_deletions SET attempts=0,retry=0
        WHERE user_id=? AND until_ms<=? AND state<>'completed'`);

    async function step(id){
        const now=clock(),token=randomUUID();
        const claimed=await s.run(`UPDATE account_deletions SET lease=?,until_ms=?
            WHERE user_id=? AND state<>'completed' AND attempts<? AND retry<=? AND until_ms<=?
            AND (state<>'hold' OR due<=?)`,[token,now+120000,id,maximum,now,now,now]);
        if(!claimed.changes)return false;
        const {state,due,attempts}=await status(id);
        try{
            const restoring=state==='restoring';
            if(!states.includes(state)&&!restoring)throw Error();
            if(state==='revoking'||restoring||require('../../shared/lifecycle').includes(state)){
                const op=restoring?'releaseAccount':state==='revoking'?'holdAccount':state;
                if(await manager(id,op)!==true)throw Error();
            }else if(state==='revoked'){
                const user=await s.get('SELECT email FROM users WHERE id=?',[id]);
                await notify(user.email,due);
            }else if(state==='erasing'){
                await s.run(`DELETE FROM users WHERE id=? AND EXISTS
                  (SELECT 1 FROM account_deletions WHERE user_id=users.id AND state='erasing' AND lease=?)`,[id,token]);
            }
            await after(state);
            if(restoring){
                await s.run("DELETE FROM account_deletions WHERE user_id=? AND lease=? AND state='restoring'",[id,token]);
                await s.audit('deletion.restored');
                audit('deletion','ok','recover');
                return false;
            }
            const next=states[states.indexOf(state)+1];
            const changed=await s.run(`UPDATE account_deletions SET state=?,attempts=0,retry=0,lease=NULL,until_ms=0
                WHERE user_id=? AND state=? AND lease=?`,[next,id,state,token]);
            if(!changed.changes)return false;
            audit('deletion','ok',next);
            if(next==='completed'){await after(next);return false;}
            return true;
        }catch{
            const retryAt=clock()+Math.min(3600000,15000*2**attempts);
            const failed=await s.run(`UPDATE account_deletions SET attempts=attempts+1,retry=?,lease=NULL,until_ms=0
                WHERE user_id=? AND lease=?`,[retryAt,id,token]);
            if(failed.changes){
                const stuck=attempts+1>=maximum;
                await s.audit(stuck?'deletion.stuck':'deletion.retry');
                audit('deletion','deny',state,stuck?'stuck':undefined);
            }
            return false;
        }
    }
    async function tick(){
        const now=clock();
        const rows=await s.all(`SELECT user_id FROM account_deletions WHERE state<>'completed' AND attempts<?
          AND retry<=? AND until_ms<=? AND (state<>'hold' OR due<=?) ORDER BY retry,user_id LIMIT 16`,
          [maximum,now,now,now]);
        for(const row of rows){
            for(let n=0;n<states.length;n++)if(!await step(row.user_id))break;
        }
    }
    let busy=false;
    async function wake(){
        if(busy)return;
        busy=true;
        try{await tick();}catch{audit('deletion','deny');}finally{busy=false;}
    }
    function schedule(){
        void wake();
        const timer=setInterval(wake,15000);
        timer.unref();
        return ()=>clearInterval(timer);
    }
    return {days,request,status,restore,retry,health,tick,schedule,wake};
}
module.exports={worker,install,states};
