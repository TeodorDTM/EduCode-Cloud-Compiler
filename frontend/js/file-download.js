(function(root){
    'use strict';
    const {SHA256,controls,post}=root.EduUpload || require('./file-upload');
    function formatSample({kind,text,truncated}){
        if(kind==='empty')return 'Fișier gol.';
        if(kind==='metadata')return 'Fișier prea mare pentru eșantion. Se afișează doar metadatele.';
        const label=kind==='hex'?'HEX':'Text UTF-8';
        return label+(truncated?' · primii 4 KiB':'')+'\n'+(kind==='hex'?text.replace(/((?:[0-9a-f]{2} ){16})/g,'$1\n'):text);
    }
    async function preview(element,path,signal,damaged=false,initialSample){
        const controller=new AbortController();
        const abort=()=>controller.abort();
        signal.addEventListener('abort',abort,{once:true});
        element.textContent='Se citește eșantionul…';
        try{
            const data=initialSample || await post('sample',{path,userId:getSession()?.userId},controller);
            if(!data.success)throw Error();
            if(!signal.aborted)element.textContent=(damaged?'Format nerecunoscut sau fișier deteriorat.\n':'')+formatSample(data);
        }catch{if(!signal.aborted)element.textContent='Eșantion indisponibil.';}
        finally{signal.removeEventListener('abort',abort);}
    }
    async function saveStream({get,writer,progress,control=controls(),wait,notice=()=>{}}){
        const digest=new SHA256();
        let offset=0,etag,expected,size,tries=0;
        try{
            while(true){
                await control.ready();
                const headers=offset?{Range:'bytes='+offset+'-','If-Range':etag}:{};
                const controller=control.signal();
                const timer=setTimeout(()=>controller.abort(),115000);
                let reader;
                try{
                    const response=await get(headers,controller.signal);
                    if(!response.ok){
                        if([429,502,503,504].includes(response.status))throw TypeError();
                        throw Error(response.status===413?'Fișier prea mare pentru plan.':'Fișier indisponibil.');
                    }
                    const field=name=>response.headers.get(name);
                    if(!offset){
                        size=Number(field('Content-Length'));
                        etag=field('ETag');expected=field('X-Content-SHA256');
                        if(response.status!==200 || !Number.isSafeInteger(size) || size<0 || size>16*1024**2 ||
                            !/^"[a-f0-9]{64}"$/.test(etag) || !/^[a-f0-9]{64}$/.test(expected))throw Error('Răspuns invalid.');
                    } else if(response.status!==206 || field('ETag')!==etag || field('X-Content-SHA256')!==expected ||
                        field('Content-Range')!=='bytes '+offset+'-'+(size-1)+'/'+size)
                        throw Error('Fișierul s-a schimbat. Descarcă din nou.');
                    reader=response.body.getReader();
                    while(offset<size){
                        const {value,done}=await reader.read();
                        if(done)throw TypeError();
                        if(offset+value.length>size)throw Error('Dimensiune invalidă.');
                        try {await writer.write(value);}catch{throw Error('Nu se poate scrie pe disc.');}
                        digest.update(value);
                        offset+=value.length;
                        progress(Math.floor(100*offset/size));
                        tries=0;
                    }
                    break;
                }catch(e){
                    if(control.cancelled)throw Error('Descărcare anulată.');
                    if(control.paused)continue;
                    if(!(e instanceof TypeError) && e.name!=='AbortError')throw e;
                    if(tries>=10)throw Error('Descărcare întreruptă.');
                    const ms=Math.min(60000,2000*2**tries++);
                    notice('Reconectare în '+ms/1000+' s…');
                    await (wait?wait(ms):control.wait(ms));
                }finally{
                    clearTimeout(timer);
                    controller.abort();
                    await reader?.cancel().catch(()=>{});
                }
            }
            if(digest.hex()!==expected)throw Error('Verificarea integrității a eșuat.');
            await writer.close();
            progress(100);
        }catch(e){await writer.abort().catch(()=>{});throw e;}
    }
    function bind(button,status,path,signal){
        const label='Descarcă originalul';
        button.textContent=label;
        status.setAttribute('role','status');
        const say=text=>{if(!signal.aborted)status.textContent=text;};
        let running;
        signal.addEventListener('abort',()=>running?.cancel(),{once:true});
        button.onclick=async()=>{
            if(running){
                if(running.paused){running.resume();button.textContent='Pauză';say('Se reia descărcarea…');}
                else {running.pause();button.textContent='Reia';say('Descărcare în pauză');}
                return;
            }
            button.disabled=true;
            const name=path.split('/').pop();
            const userId=getSession()?.userId;
            try{
                say('Pregătire…');
                const handle=root.showSaveFilePicker?await root.showSaveFilePicker({suggestedName:name}):null;
                const ticket=await post('ticket',{path,userId});
                if(signal.aborted)return;
                if(!ticket.success)throw Error('Descărcare indisponibilă.');
                if(!handle){
                    const a=document.createElement('a');
                    a.href=ticket.url;a.download=name;a.click();
                    say('Urmărește progresul și reia din Descărcări în browser.');
                    return;
                }
                running=controls();
                const writer=await handle.createWritable();
                button.disabled=false;button.textContent='Pauză';
                let last=-1;
                await saveStream({writer,control:running,notice:say,
                    get:(headers,signal)=>fetch(ticket.url,{headers,signal,cache:'no-store'}),
                    progress:n=>{if(n!==last && !running.paused){say('Descărcare · '+n+'%');last=n;}}});
                say('Descărcare verificată · 100%');
            }catch(e){say(e.name==='AbortError'?'Descărcare anulată.':e.message||'Descărcare eșuată.');}
            finally{running=null;button.disabled=false;button.textContent=label;}
        };
    }
    root.EduDownload={bind,preview,formatSample,saveStream};
    if(typeof module!=='undefined')module.exports=root.EduDownload;
})(globalThis);
