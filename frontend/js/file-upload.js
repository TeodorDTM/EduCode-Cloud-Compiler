/* Shared by Explorer and Workspace. Only a re-selected File can resume
 * after reload. Filenames, paths, checksums and bytes stay out of storage. */
(function(root){
    'use strict';
    const SHA256=root.TransferHash || require('./transfer-hash');
    const chunkSize=524288;
    const hex=bytes=>Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
    const read=async(file,offset)=>new Uint8Array(await file.slice(offset,offset+chunkSize).arrayBuffer());
    function encode(bytes){
        let s='';
        for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
        return btoa(s);
    }
    function controls(){
        let paused=false,cancelled=false,wake,request;
        return {
            pause(){paused=true;request?.abort();},
            resume(){paused=false;wake?.();},
            cancel(){cancelled=true;request?.abort();this.resume();},
            get paused(){return paused;},
            get cancelled(){return cancelled;},
            async ready(){
                while(paused)await new Promise(r=>{wake=r;});
                if(cancelled)throw Error('Anulat');
            },
            signal(){request=new AbortController();return request;},
            wait(ms){
                return new Promise(resolve=>{
                    const done=()=>{clearTimeout(timer);root.removeEventListener?.('online',done);wake=null;resolve();};
                    const timer=setTimeout(done,ms);
                    wake=done;
                    root.addEventListener?.('online',done,{once:true});
                });
            }
        };
    }
    const storageKey=id=>'synq_upload_v1_'+id;
    function save(id,storage,items){
        try {
            const key=storageKey(id);
            if(items.length)(storage||root.EduPrivacy?.storage||root.sessionStorage).setItem(key,JSON.stringify(items.slice(-2)));
            else (storage||root.EduPrivacy?.storage||root.sessionStorage).removeItem(key);
            return true;
        }catch{return false;}
    }
    function pending(id,storage){
        try{
            const raw=(storage||root.EduPrivacy?.storage||root.sessionStorage).getItem(storageKey(id));
            if(!raw)return [];
            const items=JSON.parse(raw.length<=512?raw:'[]').filter(x=>typeof x?.uploadId==='string' &&
                /^[a-f0-9]{64}$/.test(x.uploadId) && x.expires>Date.now() && x.expires<=Date.now()+3600000+60000)
                .slice(-2).map(({uploadId,expires})=>({uploadId,expires}));
            save(id,storage,items);
            return items;
        }catch{return [];}
    }
    async function post(action,body,controller=new AbortController()){
        const timer=setTimeout(()=>controller.abort(),115000);
        try{
            const response=await fetch('/api/fs/transfers/'+action,{method:'POST',headers:getAuthHeaders(),
                signal:controller.signal,body:JSON.stringify(body)});
            const result=await response.json().catch(()=>({success:false,error:'Răspuns întrerupt.',retry:true}));
            if(result.retry || [429,502,504].includes(response.status) || ['BUSY','MANAGER_UNAVAILABLE','TIMEOUT'].includes(result.code))
                throw Object.assign(Error('Conexiune întreruptă.'),{retry:true,seconds:Number(response.headers.get('Retry-After'))});
            return result;
        }finally{clearTimeout(timer);}
    }
    function recovery(container,userId){
        const items=pending(userId);
        container.querySelector('.transfer-recovery')?.remove();
        if(!items.length)return;
        const group=document.createElement('div'),button=document.createElement('button');
        group.className='transfer-recovery upload-note';
        group.textContent='Transfer în așteptare. Alege din nou același fișier sau folder în aceeași destinație pentru reluare. ';
        button.type='button';button.textContent='Șterge reluările';
        button.onclick=async()=>{
            save(userId,null,[]);
            group.textContent='Reluările locale au fost șterse. Fragmentele neconfirmate pentru ștergere expiră într-o oră.';
            for(const {uploadId} of items)await post('abort',{userId,uploadId}).catch(()=>{});
        };
        group.append(button);container.prepend(group);
    }
    function buttons(container,control,notice){
        if(!container)return;
        const group=document.createElement('div'),toggle=document.createElement('button'),cancel=document.createElement('button');
        group.className='upload-choices';
        toggle.type=cancel.type='button';
        toggle.textContent='Pauză';cancel.textContent='Oprește';
        toggle.onclick=()=>{
            if(control.paused){control.resume();toggle.textContent='Pauză';notice('Se verifică progresul…');}
            else {control.pause();toggle.textContent='Reia';notice('În pauză');}
        };
        cancel.onclick=()=>control.cancel();
        group.append(toggle,cancel);container.append(group);
        return group;
    }
    function ask(container,fileName,updated,canReplace) {
        return new Promise(resolve=>{
            const group=document.createElement('div');
            group.className='upload-choices';
            group.setAttribute('role','group');
            const prompt=updated?'Fișierul s-a schimbat din nou.':'Fișier existent.';
            group.setAttribute('aria-label',prompt+' '+fileName);
            const label=document.createElement('span');
            label.textContent=prompt+' '+fileName;
            group.append(label);
            for(const [key,text] of [['keep','Păstrează ambele'],['replace','Înlocuiește'],['cancel','Anulează']]){
                if(key==='replace' && !canReplace)continue;
                const button=document.createElement('button');
                button.type='button';
                button.textContent=text;
                button.onclick=()=>{group.remove();resolve(key);};
                group.append(button);
            }
            container.append(group);
            group.querySelector('button').focus();
        });
    }
    async function transfer(file,{root,userId,container,progress,read,send,
        control=controls(),storage,post:request=post,wait,notice=()=>{},
        choose=ask,mkdir,directories=new Set()}) {
        if(file.size>16*1024**2)throw Error('Fișier prea mare. Limita este de 8, 12 sau 16 MiB, în funcție de plan.');
        const relative=file.webkitRelativePath || file.name;
        const parts=relative.split('/');
        const bytes=s=>new TextEncoder().encode(s).length;
        if(relative.length>4095 || parts.length>48 || bytes(root+'/'+relative)>4095 ||
            parts.at(-1)!==file.name || parts.some(p=>!p.trim() || p==='.' || p.includes('..') ||
                p.startsWith('.synq-part-') || /[\\:*?"<>|\x00-\x1f\x7f]/.test(p) || bytes(p)>255))
            throw Error('Nume sau cale nepermisă.');
        const fileName=parts.pop();
        let targetPath=root;
        const fileContentBase64=send?await read(file):undefined;
        for (const part of parts) {
            targetPath+='/'+part;
            if(directories.has(targetPath))continue;
            const result=await mkdir(targetPath);
            if(!result?.success && result?.code!=='EXISTS')throw Error(result?.error || 'Nu am putut crea folderul.');
            directories.add(targetPath);
        }
        if(!send)return resumable(file,targetPath+'/'+fileName,{userId,container,progress,control,storage,request,wait,notice,choose});
        // Injected single-request adapter for callers with their own transport.
        let choice='new',baseVersion;
        while(true){
            progress(0);
            const result=await send({userId,targetPath,fileName,fileContentBase64,choice,baseVersion},progress);
            if(result.success || !result.version || !['EXISTS','CONFLICT'].includes(result.code))return result;
            choice=await choose(container,fileName,result.code==='CONFLICT',!result.version.startsWith('metadata-'));
            if(choice==='cancel')return {cancelled:true};
            baseVersion=choice==='replace'?result.version:undefined;
        }
    }
    async function resumable(file,path,{userId,container,progress,control,storage,request,wait,notice,choose}){
        const ui=buttons(container,control,notice);
        const key=hex(crypto.getRandomValues(new Uint8Array(32)));
        let tries=0,uploadId,choice,baseVersion,finishing=false;
        const forget=id=>save(userId,storage,pending(userId,storage).filter(x=>x.uploadId!==id));
        async function send(action,body){
            await control.ready();
            const r=await request(action,{userId,...body},control.signal());
            if(!r.success && !['EXISTS','CONFLICT','UPLOAD_GONE'].includes(r.code))
                throw Error(r.error||'Încărcare eșuată.');
            return r;
        }
        async function abort(){
            if(uploadId){
                const result=await request('abort',{userId,uploadId});
                if(!result.success && result.code!=='UPLOAD_GONE')throw Error('Anulare neconfirmată.');
                forget(uploadId);
            }
            return {cancelled:true};
        }
        try{
            const digest=new SHA256();
            for(let offset=0;offset<file.size;offset+=chunkSize){
                await control.ready();
                digest.update(await read(file,offset));
            }
            const sha256=digest.hex(),total=file.size;
            const complete=result=>{
                if(!result.success || result.size!==total || result.sha256!==sha256)throw Error('Verificare eșuată.');
                forget(uploadId);progress(100);
                return result;
            };
            for(;;){
                try{
                    let state;
                    for(const saved of uploadId?[{uploadId}]:pending(userId,storage)){
                        const s=await send('status',{uploadId:saved.uploadId});
                        if(s.code==='UPLOAD_GONE'){
                            forget(saved.uploadId);
                            if(uploadId)throw Error('Încărcarea a expirat. Verifică destinația.');
                            continue;
                        }
                        if(s.path===path && s.total===total && s.sha256===sha256 && s.chunkSize===chunkSize){
                            uploadId=s.uploadId;state=s;break;
                        }
                    }
                    if(!state){
                        state=await send('start',{key,path,total,chunkSize,sha256});
                        if(!state.success)throw Error(state.error||'Încărcare indisponibilă.');
                        uploadId=state.uploadId;
                        if(!save(userId,storage,[...pending(userId,storage),{uploadId,expires:state.expires}]))
                            notice('Reluarea după reîncărcarea paginii nu este disponibilă.');
                    }
                    await control.ready();
                    if(state.result)return complete(state.result);
                    const confirmed=new Set(state.confirmed);
                    let done=state.confirmed.reduce((n,i)=>n+Math.min(chunkSize,total-i*chunkSize),0);
                    const report=()=>progress(total?Math.floor(100*done/total):100);
                    report();
                    for(let index=0;index*chunkSize<total;index++){
                        if(confirmed.has(index))continue;
                        await control.ready();
                        const bytes=await read(file,index*chunkSize);
                        const ack=await send('chunk',{uploadId,index,sha256:new SHA256().update(bytes).hex(),data:encode(bytes)});
                        if(!ack.confirmed?.includes(index))throw Error(ack.error||'Fragment neconfirmat.');
                        done+=bytes.length;tries=0;report();
                    }
                    await control.ready();
                    ui?.remove();
                    finishing=true;
                    const result=await send('finish',{uploadId,sha256,choice,baseVersion});
                    if(result.success)return complete(result);
                    if(!result.version)throw Error(result.error||'Publicare neconfirmată.');
                    choice=await choose(container,file.name,result.code==='CONFLICT',!result.version.startsWith('metadata-'));
                    if(choice==='cancel')return await abort();
                    baseVersion=choice==='replace'?result.version:undefined;
                }catch(e){
                    if(control.cancelled)throw e;
                    if(control.paused)continue;
                    if(!e.retry && e.name!=='AbortError' && !(e instanceof TypeError))throw e;
                    const ms=Math.max(Math.min(60000,2000*2**Math.min(tries++,5)),(e.seconds||0)*1000);
                    if(tries>10)throw Error('Conexiune întreruptă. Alege din nou fișierul pentru reluare.');
                    notice('Reconectare în '+Math.ceil(ms/1000)+' s…');
                    await (wait?wait(ms):control.wait(ms));
                    await control.ready();
                }
            }
        }catch(e){
            if(control.cancelled && !finishing)return abort();
            throw e;
        }finally{ui?.remove();}
    }
    root.EduUpload={transfer,pending,recovery,controls,SHA256,post};
    if(typeof module!=='undefined')module.exports=root.EduUpload;
})(globalThis);
