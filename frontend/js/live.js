(function(root){
    'use strict';
    const valid=id=>typeof id==='string' && /^[a-f0-9]{64}$/.test(id);
    const reasons={
        IDLE:'inactivitate',TIMEOUT:'limita de timp',DISCONNECTED:'conexiune întreruptă prea mult timp',
        MANAGER_RESTART:'repornirea serverului',SANDBOX_RESTART:'repornirea mediului de lucru',
        OUTPUT_LIMIT:'limita de ieșire [output truncated]',TOO_LARGE:'limita de transfer [output truncated]',
        STOP:'oprire la cerere',CLEANUP_FAILED:'oprire neconfirmată, contactează administratorul',
        SANDBOX_UNVERIFIED:'mediul nu a putut fi verificat',SESSION_EXPIRED:'istoric indisponibil',
        DESTINATION:'fișier sau director indisponibil',BUSY:'serviciu ocupat',RATE_LIMIT:'prea multe cereri',
        EXIT:'shell închis',NONZERO_EXIT:'eroare la execuție'
    };
    function describe({state,operation,reason,exitCode,position},shell=false){
        const label=shell?'Terminal':operation==='build'?'Compilare':operation==='version'?'Verificare':'Execuție';
        if(state==='queued')return label+' în coadă · poziția '+position;
        if(state==='starting')return label+' în pregătire…';
        if(state==='running')return shell?'Conectat':'Programul rulează.';
        if(state==='reconnecting')return 'Reconectare…';
        if(state==='stopping')return 'Se oprește…';
        if(state==='taken')return 'Control preluat în altă filă.';
        if(state==='unavailable')return (reasons[reason]||'Stare necunoscută')+'. Reîncearcă.';
        if(shell)return 'Sesiune expirată · '+(reasons[reason]||'sesiune indisponibilă')+'.';
        if(state==='unknown')return 'Execuție necunoscută sau expirată. Poți rula din nou.';
        if(state==='finished')return 'Execuție încheiată · cod '+exitCode+'.';
        if(state==='interrupted')return 'Execuție întreruptă · '+(reasons[reason]||'repornirea serverului')+'.';
        return 'Execuție oprită · '+(reasons[reason]||'eroare')+'.';
    }
    function buttons({state}){
        const active=['queued','starting','running'].includes(state);
        return {run:active||state==='stopping'||state==='reconnecting',stop:!active};
    }
    function channel(socket,{kind,status,output,created,build,later=setTimeout,clear=clearTimeout}){
        let id,spec,turn=0,packet,after,begin,active=false,running=false,stopping=false,closing;
        let retry,deadline,ackTimer,silence,attempt=0,sequence,pending=[],chars,built,unreachable;
        const show=state=>status({state});
        function cancel(){
            clear(retry);clear(deadline);clear(ackTimer);clear(silence);
            retry=deadline=ackTimer=silence=null;
        }
        function finish(message){
            cancel();
            active=running=false;
            pending=[];
            spec=null;
            status(message);
            closing?.();
        }
        function guard(){
            if(!deadline)deadline=later(()=>{
                deadline=null;
                if(active){
                    unreachable=true;show('unavailable');
                    if(!retry && socket.connected)retry=later(connect,2000);
                }
            },12000);
        }
        function reconnect(reason){
            if(!active)return;
            running=false;
            clear(ackTimer);clear(silence);
            if(!unreachable)show('reconnecting');
            guard();
            if(!retry && socket.connected){
                retry=later(connect,reason==='RATE_LIMIT'?30000:Math.min(15000,500*2**Math.min(attempt++,5)));
            }
        }
        function watch(){
            const request={id,turn,kind,after,begin};
            if(kind==='terminal'||begin)request.path=spec.path;
            if(begin && kind==='run')request.lang=spec.lang;
            socket.emit('live-watch',request);
            if(stopping)socket.emit('stop-run',{id});
        }
        function connect(){
            clear(retry);retry=null;
            if(!active)return;
            if(!socket.connected)return reconnect();
            turn++;packet=0;
            guard();
            if(id)watch();
            else socket.emit('live-reserve',{turn,kind});
        }
        socket.on('connect',connect);
        socket.on('disconnect',()=>reconnect());
        socket.on('connect_error',()=>reconnect());
        socket.on('live-id',message=>{
            if(!active||id||turn!==message.turn)return;
            if(!valid(message.id))return finish({state:'unavailable',reason:message.reason});
            id=message.id;
            created?.(id);
            watch();
        });
        function flush(){
            if(!running||!pending.length||!socket.connected||ackTimer)return;
            const head=pending[0];
            socket.emit('live-input',{turn,id,...head});
            ackTimer=later(()=>{ackTimer=null;reconnect();},4000);
        }
        function confirm(n){
            if(!Number.isSafeInteger(n)||n<0)return;
            while(pending.length && pending[0].seq<=n)chars-=pending.shift().data.length;
            sequence=Math.max(sequence,n);
            clear(ackTimer);ackTimer=null;
            flush();
        }
        socket.on('live',message=>{
            if(!active||message.id!==id||message.turn!==turn||message.packet<=packet)return;
            if(message.packet!==packet+1)return reconnect();
            packet++;
            const {state,seq}=message;
            if(message.pulse){
                clear(silence);silence=later(()=>reconnect(),16000);
                return;
            }
            if(message.resume){
                begin=false;
                if(message.gap){
                    after=message.after;
                    output({data:'\r\n[output truncated] · Lipsește o parte din ieșire.\r\n',gap:true,seq:after});
                }
                confirm(message.input);
            }
            if(seq>after){
                if(seq!==after+1)return reconnect();
                after=seq;
                output(message);
            }
            if(message.ack!==undefined)confirm(message.ack);
            if(message.build && !built){built=true;build?.(message.build);}
            if(message.warning!==undefined)status({state:'running',warning:message.warning});
            if(!state)return;
            if(state==='unavailable')return reconnect(message.reason);
            if(message.through>after)return reconnect();
            if(!['starting','running','queued'].includes(state))return finish(message);
            begin=false;unreachable=false;
            cancel();
            attempt=0;
            running=state==='running'&&!stopping;
            if(stopping){show('stopping');guard();}
            else status(message);
            flush();
            silence=later(()=>reconnect(),16000);
        });
        socket.on('stop-result',m=>{
            if(active && m.id===id && !m.ok)reconnect(m.reason);
        });
        return {
            get active(){return active;},get id(){return id;},get running(){return running;},
            open(options={}){
                cancel();
                spec=options;
                active=true;stopping=running=built=unreachable=false;
                id=valid(spec.id)?spec.id:null;
                after=id?spec.after||0:0;
                pending=[];sequence=attempt=chars=0;
                begin=!id;
                show('starting');
                connect();
            },
            retry(){
                cancel();unreachable=false;show('reconnecting');connect();
                if(!socket.connected)socket.connect();
            },
            stop(){
                if(!active||!id)return;
                stopping=true;running=false;
                show('stopping');guard();
                if(socket.connected)socket.emit('stop-run',{id});
            },
            input(data){
                if(!running||!socket.connected||!data)return;
                if(data.length>65536||chars+data.length>131072||pending.length>=256){
                    output({data:'\r\n[EduCode] Intrare prea mare, textul nu a fost trimis.\r\n'});
                    return;
                }
                pending.push({seq:++sequence,data});chars+=data.length;flush();
            },
            resize({cols,rows}){
                if(running && socket.connected && cols>=2 && cols<=500 && rows>=1 && rows<=250)
                    socket.emit('live-resize',{turn,id,cols,rows});
            },
            async closeShell(){
                if(!active)return true;
                if(closing || !await EduDialog.confirm({title:'Închizi terminalul?',danger:true,
                    message:'Pentru a opri toate procesele, mediul personal va reporni. Celelalte terminale și execuțiile active se pot întrerupe.',
                    confirmLabel:'Închide și repornește'}))return false;
                if(!active)return true;
                if(!socket.connected || !running || closing){
                    await EduDialog.alert('Așteaptă reconectarea înainte de a închide terminalul.');
                    return false;
                }
                running=false;
                const ended=await new Promise(resolve=>{
                    const timer=later(()=>resolve(false),25000);
                    closing=()=>{clear(timer);resolve(true);};
                    socket.emit('live-close',{turn,id});
                });
                closing=null;
                if(!ended)this.retry();
                return ended;
            },
            close(){
                active=running=false;
                pending=[];spec=null;cancel();
            }
        };
    }

    function shell({socket,term,panel,path,id,after,save,parsed}){
        const bar=document.createElement('div'),text=document.createElement('span'),button=document.createElement('button');
        bar.className='session-message';
        text.setAttribute('role','status');
        button.type='button';
        bar.append(text,button);
        panel.prepend(bar);
        let fresh=false,generation=0;
        const link=channel(socket,{kind:'terminal',created:save,
            status(message){
                const {state,warning}=message;
                fresh=!link.active;
                button.hidden=!fresh && state!=='unavailable';
                button.textContent=fresh?'Terminal nou':'Reîncearcă';
                const healthy=state==='running' && !warning;
                text.textContent=warning?'Sesiunea expiră în '+warning+' s. Mediul personal va reporni.':describe(message,true);
                bar.classList.toggle('connected',healthy);
                if(healthy && warning===undefined)link.resize(term);
            },
            output(packet){
                const epoch=generation;
                term.write(packet.data,()=>{
                    if(generation===epoch && packet.seq!==undefined)parsed?.(packet.seq);
                });
            }
        });
        button.addEventListener('click',()=>{
            if(fresh){
                generation++;
                term.reset();save(null);
                link.open({path});
            } else link.retry();
            term.focus();
        });
        term.onData(data=>link.input(data));
        term.onResize(size=>link.resize(size));
        link.open({path,id,after});
        socket.connect();
        return link;
    }
    const api={channel,describe,buttons,shell,valid};
    if(typeof module!=='undefined')module.exports=api;
    else root.EduLive=api;
})(globalThis);
