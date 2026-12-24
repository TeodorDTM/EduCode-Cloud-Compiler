// Run with dev-browser against live-serve.cjs. Exercise native keyboard actions.
const origin='http://127.0.0.1:3171',p=await browser.newPage(),errors=[];
try {
    await p.setRequestInterception(true);
    p.on('request',req=>void (req.url().startsWith(origin+'/')?req.continue():req.abort()));
    p.on('pageerror',err=>{errors.push(err.message);console.log(err.message);});
    await p.evaluateOnNewDocument(()=>{
        window.require=Object.assign(()=>{},{config(){}});
        window.requireAuth=window.getSession=()=>({userId:1});
        window.EduPrivacy={storage:sessionStorage,socket:options=>window.io(options)};
        window.workspace={ready:true,projects:[],save:async()=>true};
        const model={onDidChangeContent(){return {dispose(){}};},onWillDispose(){},getVersionId:()=>1,isDisposed:()=>false};
        const tab={model,fileName:'main.py',filePath:'/home/student/workspace/demo/main.py',language:'python',projectName:'demo'};
        window.activeWorkspaceTab=()=>tab;
        window.Terminal=class{
            open(el){this.element=el;}
            focus(){this.element.tabIndex=0;this.element.focus();}
            write(data,done){done?.();}
            reset(){} loadAddon(){} onData(){} onResize(){}
        };
        window.FitAddon={FitAddon:class{fit(){}}};
        window.peers={};
        window.io=({autoConnect=true}={})=>{
            const handlers={};
            const s={connected:false,on(n,fn){const prior=handlers[n];handlers[n]=m=>{prior?.(m);fn(m);};},connect(){this.connected=true;handlers.connect?.();},
                disconnect(){this.connected=false;handlers.disconnect?.();},
                push(p){handlers.live({turn:this.turn,id:this.id,packet:++this.n,...p});},
                emit(n,p){
                    if(n==='live-reserve'){
                        peers[p.kind]=s;
                        this.id=crypto.randomUUID().replaceAll('-','').repeat(2);
                        handlers['live-id']({id:this.id,turn:p.turn});
                    }
                    if(n==='live-watch'){
                        peers[p.kind]=s;
                        this.id=p.id;this.begin=p.begin;
                        this.turn=p.turn;this.n=0;this.path=p.path;this.after=p.after;
                        this.push({resume:true,input:0,after:p.after});
                        this.push({state:'running'});
                    }
                    if(n==='stop-run')this.push({state:'killed',reason:'STOP'});
                }};
            if(autoConnect)queueMicrotask(()=>s.connect());
            return s;
        };
    });
    const first=await p.goto(origin);
    if(first.headers()['x-educode-fixture']!=='live')throw Error('wrong fixture');
    await p.waitForSelector('.session-message.connected');
    await p.focus('#btn-run');await p.keyboard.press('Enter');
    await p.waitForSelector('#btn-run:disabled');
    await p.evaluate(()=>{peers.run.push({seq:1,data:'only-once'});peers.run.disconnect();});
    await p.waitForFunction(()=>document.querySelector('#run-status').textContent.includes('Reconectare'));
    await p.evaluate(()=>{peers.run.connect();peers.run.push({seq:1,data:'only-once'});});
    await p.focus('#btn-stop');await p.keyboard.press('Space');
    await p.waitForSelector('#btn-run:enabled');
    await p.evaluate(()=>{peers.terminal.push({state:'killed',reason:'IDLE'});});
    await p.click('#ptab-terminal');
    await p.waitForSelector('.session-message button',{visible:true});
    await p.focus('.session-message button');await p.keyboard.press('Enter');
    await p.waitForSelector('.session-message.connected');
    const ok=await p.evaluate(()=>peers.run.after===1 && peers.terminal.path==='/home/student/workspace/demo' &&
        document.querySelector('#output-content').textContent.split('only-once').length===2 &&
        document.querySelector('#run-status').textContent.includes('oprire la cerere'));
    if(!ok||errors.length)throw Error('UI regression '+JSON.stringify(errors));
    await p.focus('#btn-run');await p.keyboard.press('Enter');
    await p.waitForSelector('#btn-run:disabled');
    const before=await p.evaluate(()=>peers.run.id);
    await p.reload();
    await p.waitForSelector('#btn-stop:enabled');
    if(!await p.evaluate(id=>peers.run.id===id && !peers.run.begin,before))throw Error('repeated start on reload');
    console.log('PASS Run, reconectare, Stop, expirare, terminal nou, tastatură și reload');
} finally {await p.close();}
