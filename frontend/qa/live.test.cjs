const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {channel,describe,buttons}=require('../js/live');
const id='a'.repeat(64);
function setup(kind='run'){
    const handlers={},sent=[],states=[],output=[],clock=new Map();
    const socket={connected:true,on(name,fn){handlers[name]=fn;},emit(name,p){sent.push({name,...p});}};
    const live=channel(socket,{kind,status:s=>states.push(s),output:p=>output.push(p.data),
        later:(fn,ms)=>{clock.set(fn,ms);return fn;},clear:fn=>clock.delete(fn)});
    const last=()=>sent.filter(e=>e.name==='live-watch').at(-1);
    const packet=(n,p)=>handlers.live({turn:last().turn,id,packet:n,...p});
    live.open({path:'/home/student/workspace/main.py',lang:'python'});
    handlers['live-id']({id,turn:sent[0].turn});
    return {live,socket,sent,handlers,states,output,packet,last,tick:ms=>{
        for(const [fn,time] of [...clock])if(time<=ms && clock.delete(fn))fn();
    }};
}
test('resume from confirmed cursor, ignoring duplicate and stale packets, repair reordering',()=>{
    const f=setup(),old=f.last();
    f.packet(1,{resume:true,after:0,input:0});
    f.packet(2,{state:'running'});
    f.packet(3,{seq:1,data:'a'});
    f.packet(3,{seq:1,data:'a'});
    f.packet(5,{seq:3,data:'c'});
    f.tick(2000);
    assert.equal(f.last().after,1);
    assert.equal(f.last().begin,false);
    f.handlers.live({turn:old.turn,id,packet:4,seq:2,data:'OLD'});
    f.packet(1,{resume:true,after:1,input:0});
    f.packet(2,{seq:2,data:'b'});
    f.packet(3,{seq:3,data:'c'});
    f.packet(4,{state:'finished',through:3,exitCode:0});
    assert.deepEqual(f.output,['a','b','c']);
    assert.equal(f.live.active,false);
});
test('unreachable Run becomes retryable, reconnection never issues a new start ID',()=>{
    const f=setup();
    f.socket.connected=false;f.handlers.disconnect();
    assert.match(describe(f.states.at(-1)),/Reconect/);
    f.tick(20000);
    assert.equal(buttons(f.states.at(-1)).run,false);
    f.socket.connected=true;f.handlers.connect();
    assert.equal(f.last().id,id);
    assert.equal(f.sent.filter(e=>e.name==='live-reserve').length,1);
    f.packet(1,{state:'unknown'});
    assert.equal(f.live.active,false);
});
test('terminal input ACK lost across reconnect, rollover marker and reason',()=>{
    const f=setup('terminal');
    f.packet(1,{resume:true,input:0,after:0});
    f.packet(2,{state:'running'});
    f.live.input('x');f.live.input('y');
    f.handlers.disconnect();f.handlers.connect();
    f.packet(1,{resume:true,input:1,after:10,gap:true});
    f.packet(2,{seq:11,data:'z'});
    f.packet(3,{state:'running'});
    assert.deepEqual(f.sent.filter(e=>e.name==='live-input').map(e=>e.data),['x','y']);
    assert.match(f.output.join(''),/\[output truncated\].*z/s);
    f.packet(4,{state:'killed',reason:'IDLE',through:11});
    assert.match(describe(f.states.at(-1),true),/expirată.*inactivitate/i);
    assert.equal(f.live.active,false);
});
test('Run/Stop states and keyboard-accessible notices use native controls',()=>{
    for(const state of ['starting','queued','running'])assert.deepEqual(buttons({state}),{run:true,stop:false});
    for(const state of ['finished','killed','timed-out','interrupted','unknown','unavailable','taken']){
        assert.deepEqual(buttons({state}),{run:false,stop:true});
        assert.ok(describe({state}));
    }
    assert.match(describe({state:'queued',position:5}),/5/);
    const html=fs.readFileSync('frontend/workspace.html','utf8');
    for(const button of ['btn-run','btn-stop','run-take'])assert.match(html,new RegExp('<button[^>]+id="'+button+'"'));
    assert.match(html,/id="run-status" role="status"/);
});
test('native terminal recovery button works from keyboard activation and preserves project',t=>{
    const nodes=[];
    function element(tag){
        const el={tag,classList:{toggle(){}},setAttribute(name,value){this[name]=value;},append(){},prepend(){},
            addEventListener(event,fn){this[event]=fn;}};
        nodes.push(el);
        return el;
    }
    global.document={createElement:element};
    t.after(()=>delete global.document);
    const calls=[],handlers={},term={cols:80,rows:24,write(){},reset(){},focus(){this.focused=true;},
        onResize(fn){this.resize=fn;},onData(fn){this.key=fn;}};
    const socket={connected:false,on(n,fn){handlers[n]=fn;},emit(n,p){calls.push([n,p]);},
        connect(){this.connected=true;handlers.connect();}};
    const path='/home/student/workspace/demo';
    const link=require('../js/live').shell({socket,term,panel:element('div'),id,path,save(){}});
    t.after(()=>link.close());
    const button=nodes.find(el=>el.tag==='button'),label=nodes.find(el=>el.role==='status');
    const {turn}=calls.at(-1)[1];
    handlers.live({turn,id,packet:1,state:'running'});
    assert.equal(label.textContent,'Conectat');
    term.key('\x03');
    assert.equal(calls.at(-1)[1].data,'\x03');
    handlers.live({turn,id,packet:2,warning:45});
    assert.match(label.textContent,/45 s/);
    handlers.live({turn,id,packet:3,state:'interrupted',reason:'MANAGER_RESTART'});
    assert.match(label.textContent,/expirată.*repornirea serverului/);
    assert.equal(button.hidden,false);
    button.click(); // Enter and Space dispatch click on the native button.
    assert.equal(term.focused,true);
    const [event,request]=calls.at(-1);
    assert.equal(event,'live-reserve');
    handlers['live-id']({turn:request.turn,id:'b'.repeat(64)});
    assert.equal(calls.at(-1)[1].path,path);
});
test('Stop during reconnect applies to the original ID, missing final notification allows retry',()=>{
    const f=setup();
    f.packet(1,{state:'running'});
    f.socket.connected=false;f.handlers.disconnect();
    f.live.stop();
    f.socket.connected=true;f.handlers.connect();
    assert.equal(f.sent.at(-1).name,'stop-run');
    assert.equal(f.sent.at(-1).id,id);
    f.tick(12001);
    assert.equal(f.states.at(-1).state,'unavailable');
    f.live.retry();
    assert.equal(f.last().begin,false);
    f.packet(1,{state:'killed',reason:'STOP'});
    assert.equal(f.live.active,false);
});
