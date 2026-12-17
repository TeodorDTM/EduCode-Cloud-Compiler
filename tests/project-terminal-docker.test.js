require('./legacy-docker.cjs');
// Exercises real Bash streams in a disposable container; no user data is touched.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Docker=require('dockerode');
const TerminalSessions=require('../backend/services/terminalSessions');
const {getContainerStream}=require('../backend/services/dockerService');

test('project shells retain independent cwd, variables and output across reconnects', {timeout:45000}, async()=>{
    const docker=new Docker(), user='project-shell-test-'+Date.now();
    const container=await docker.createContainer({Image:'eccc-student-env',name:'eccc-user-'+user,Cmd:['sleep','60'],NetworkDisabled:true});
    const sessions=new TerminalSessions(getContainerStream);
    const client=()=>({output:'',emit(event,data){if(event==='terminal-data')this.output+=data.data;}});
    const wait=async fn=>{const end=Date.now()+8000;while(!fn()){if(Date.now()>end)throw Error('Shell response timeout');await new Promise(r=>setTimeout(r,30));}};
    const command=async(handle,socket,cmd,expected)=>{
        socket.output='';handle.entry.stream.write(cmd+'\n');
        await wait(()=>socket.output.includes(expected));
    };
    try {
        await container.start();
        const setup=await container.exec({Cmd:['mkdir','-p','/home/student/workspace/A','/home/student/workspace/B'],AttachStdout:true,AttachStderr:true});
        const stream=await setup.start({detach:false});stream.resume();await new Promise(r=>stream.on('end',r));
        assert.equal((await setup.inspect()).ExitCode,0);
        const a=client(),b=client();
        const ah=await sessions.attach(user,'a',0,a,'/home/student/workspace/A');
        const bh=await sessions.attach(user,'b',0,b,'/home/student/workspace/B');
        await command(ah,a,"printf 'A_CWD=%s\\n' \"$PWD\"",'A_CWD=/home/student/workspace/A');
        await command(bh,b,"printf 'B_CWD=%s\\n' \"$PWD\"",'B_CWD=/home/student/workspace/B');
        await command(ah,a,"cd /tmp; marker=alpha; printf 'A_STATE=%s:%s\\n' \"$PWD\" \"$marker\"",'A_STATE=/tmp:alpha');
        const sequence=ah.entry.seq;
        sessions.detach(ah,a);
        const restored=client(), resumed=await sessions.attach(user,'a',sequence,restored,'/home/student/workspace/A');
        assert.equal(resumed.entry.stream,ah.entry.stream);
        await command(resumed,restored,"printf 'RESTORED=%s:%s\\n' \"$PWD\" \"$marker\"",'RESTORED=/tmp:alpha');
        await command(bh,b,"printf 'B_STATE=%s:%s\\n' \"$PWD\" \"${marker-unset}\"",'B_STATE=/home/student/workspace/B:unset');
        assert.ok(!b.output.includes('RESTORED=/tmp:alpha'));
        sessions.close(ah.key);
        await command(bh,b,"printf 'B_ALIVE=%s\\n' \"$PWD\"",'B_ALIVE=/home/student/workspace/B');
    } finally {
        for(const key of [...sessions.sessions.keys()])sessions.close(key);
        await container.remove({force:true});
    }
});
