/* A dedicated origin. No bearer credentials or contact details in script. */
const EduPrivacy=window.EduPrivacy=(()=>{
    'use strict';
    let user=window.__EDUCODE_USER__ || null;
    delete window.__EDUCODE_USER__;
    const view=user?.view;
    const boundary='synq-boundary';
    const nativeFetch=window.fetch.bind(window);
    const sockets=new Set();
    let closed=false,leaving=false,channel,editor,otherDirty=false,warning,deadline,timer;
    const attempt=fn=>{try{return fn();}catch{}};
    function empty(store){
        try{store.clear();}
        catch{for(let i=store.length-1;i>=0;i--)attempt(()=>store.removeItem(store.key(i)));}
    }
    const bound=()=>!view || attempt(()=>sessionStorage.getItem('synq-view'))===view;
    const storage={
        getItem:key=>closed||!bound()?null:attempt(()=>sessionStorage.getItem(key))??null,
        setItem(key,value){
            if(closed)return;
            if(!bound())throw Error('Stocarea filei este indisponibilă.');
            sessionStorage.setItem(key,value);
        },
        removeItem(key){if(!closed && bound())attempt(()=>sessionStorage.removeItem(key));}
    };
    if(view && !bound()){
        // Never relabel storage that still contains another session's data.
        attempt(()=>{
            empty(sessionStorage);
            if(!sessionStorage.length)sessionStorage.setItem('synq-view',view);
        });
    }
    if(!view && location.pathname==='/auth'){
        const back=storage.getItem('educode_return_to_profile');
        attempt(()=>empty(sessionStorage));
        if(back==='1')attempt(()=>storage.setItem('educode_return_to_profile','1'));
    }
    for(const key of ['educode_session','educode_editor_settings','educode_ws_active'])
        attempt(()=>localStorage.removeItem(key));
    function send(message){
        if(channel){try{channel.postMessage(message);return;}catch{}}
        attempt(()=>{localStorage.setItem(boundary,message);localStorage.removeItem(boundary);});
    }
    function receive(message){
        if(message==='dirty')otherDirty=true;
        if(closed)return;
        if(!user){if(message==='exit')void exit(false);return;}
        if(message==='check' && editor?.dirty())send('dirty');
        if(message==='exit')void exit(false);
        if(message==='activity')void check();
    }
    channel=attempt(()=>new BroadcastChannel(boundary));
    if(channel)channel.onmessage=e=>receive(e.data);
    window.addEventListener('storage',e=>{if(e.key===boundary && e.newValue)receive(e.newValue);});

    function hide(){document.documentElement.style.visibility='hidden';}
    async function purge(){
        closed=leaving=true;
        hide();
        clearInterval(timer);
        user=null;
        attempt(()=>channel?.close());
        attempt(()=>window.dispatchEvent(new Event('synq-purge')));
        for(const socket of sockets)attempt(()=>socket.disconnect());
        sockets.clear();
        attempt(()=>editor?.dispose());
        editor=null;
        attempt(()=>document.body.replaceChildren());
        attempt(()=>{window.name='';});
        attempt(()=>empty(sessionStorage));
        attempt(()=>empty(localStorage));
        const jobs=[
            async()=>Promise.all((await caches.keys()).map(key=>caches.delete(key))),
            async()=>Promise.all((await navigator.serviceWorker.getRegistrations()).map(reg=>reg.unregister())),
            async()=>Promise.all((await indexedDB.databases()).map(({name})=>new Promise(resolve=>{
                const request=indexedDB.deleteDatabase(name);
                request.onblocked=request.onerror=request.onsuccess=resolve;
            })))
        ];
        await Promise.race([Promise.allSettled(jobs.map(job=>job())),new Promise(r=>setTimeout(r,800))]);
    }
    function ended(){
        return editor?.dirty()?'/auth?action=login&ended=1':'/auth?action=login';
    }
    async function exit(announce=true,destination=ended()){
        if(closed)return;
        if(announce)send('exit');
        await purge();
        location.replace(destination);
    }
    async function login(){
        send('exit');
        await purge();
    }
    function socket(options={}){
        if(closed)throw Error('Sesiune încheiată.');
        const client=io({...options,auth:{view}});
        sockets.add(client);
        client.on('connect_error',error=>{if(error.message==='Authentication required')void exit(false);});
        client.on('disconnect',reason=>{if(reason==='io server disconnect')void check();});
        return client;
    }
    function update(data){
        if(user && data.userId===user.userId){
            user.name=data.name;
            user.initials=data.initials;
            initNavAvatar();
        }
    }
    // A cookie is shared across tabs. Bind even requests without a userId in
    // their JSON to the page that initiated them.
    if(view)window.fetch=async(input,options={})=>{
        const url=new URL(input.url||input,location.href);
        if(url.origin!==location.origin || !url.pathname.startsWith('/api/'))return nativeFetch(input,options);
        if(closed)throw Error('Sesiune încheiată.');
        const headers=new Headers(options.headers||input.headers);
        headers.set('X-EduCode-View',view);
        const response=await nativeFetch(input,{...options,headers,cache:'no-store'});
        if(response.status===401)void exit(false);
        return response;
    };

    function prompt(idle=false){
        if(warning)return warning;
        const dirty=editor?.dirty();
        if(!idle && !dirty)return Promise.resolve(true);
        const previous=document.activeElement;
        const dialog=document.createElement('dialog');
        dialog.className='edu-dialog';
        dialog.lang='ro';
        dialog.setAttribute('aria-labelledby','leave-title');
        dialog.setAttribute('aria-describedby','leave-detail');
        dialog.innerHTML='<h2 id="leave-title"></h2><p id="leave-detail" role="status"></p><div class="edu-dialog-actions"></div>';
        const title=dialog.querySelector('h2'),detail=dialog.querySelector('p');
        title.textContent=idle?'Sesiunea se încheie curând':'Ai modificări nesalvate';
        detail.textContent=(idle?'În mai puțin de două minute vei fi deconectat. ':'')+
            (dirty?'Salvează sau descarcă o copie înainte să pleci. La deconectare, ciornele din browser se șterg.':'Continuă dacă mai lucrezi aici.');
        warning=new Promise(resolve=>{
            function finish(ok){
                dialog.close();
                dialog.remove();
                previous?.focus();
                warning=null;
                resolve(ok);
            }
            function button(label,fn,style=''){
                const b=document.createElement('button');
                b.type='button';b.textContent=label;b.className=style;
                b.onclick=fn;
                dialog.querySelector('div').append(b);
                return b;
            }
            const stay=()=>{finish(false);if(idle)void activity(true);};
            const cancel=button('Continuă lucrul',stay);
            dialog.oncancel=e=>{e.preventDefault();stay();};
            if(dirty){
                button('Descarcă o copie',()=>editor.download());
                button('Renunță la modificări',()=>finish(true),'danger');
                const save=button('Salvează',async()=>{
                    save.disabled=true;
                    try{
                        if(await editor.save() && !editor.dirty())return finish(true);
                    }catch{}
                    detail.textContent='Salvarea nu a fost confirmată. Descarcă o copie sau revino la editor pentru a verifica diferențele.';
                    save.disabled=false;
                },'primary');
            }else button('Deconectare',()=>finish(true),'primary');
            document.body.append(dialog);
            dialog.showModal();
            cancel.focus();
        });
        return warning;
    }
    async function prepare(confirmed=false){
        if(closed)return false;
        otherDirty=false;
        send('check');
        await new Promise(r=>setTimeout(r,250));
        if(otherDirty){
            await EduDialog.alert('Ai modificări nesalvate în altă filă. Revino în acea filă pentru a le salva, descărca sau abandona.');
            return false;
        }
        return confirmed || prompt();
    }
    async function logout(everywhere=false,forced=false,confirmed=false){
        if(closed || (!forced && !await prepare(confirmed)))return;
        if(forced)hide();
        try{
            const r=await fetch(everywhere?'/api/logout-all':'/api/logout',{
                method:'POST',headers:getAuthHeaders(),body:'{}',signal:AbortSignal.timeout(8000)});
            if(!r.ok && r.status!==401)throw Error();
        }catch{
            if(!forced){
                await EduDialog.alert('Deconectarea nu a fost confirmată. Verifică legătura și reîncearcă.');
                return;
            }
        }
        await exit(true,forced?ended():'/auth?action=login');
    }

    let lastActivity=0,lastCheck=0;
    function schedule(data){deadline=Math.min(data.expires,data.idleAt);}
    async function activity(force=false){
        if(!user || closed || (warning && !force) || Date.now()>=deadline)return;
        if(!force && Date.now()-lastActivity<30000)return;
        lastActivity=Date.now();
        try{
            const r=await fetch('/api/activity',{method:'POST',headers:getAuthHeaders(),body:'{}'});
            if(r.ok){schedule(await r.json());send('activity');}
        }catch{}
    }
    async function check(){
        if(closed)return;
        if(!user)return;
        lastCheck=Date.now();
        try{
            const r=await fetch('/api/session');
            if(!r.ok)return;
            const data=await r.json();
            if(data.user.view!==view)return exit(false);
            schedule(data);
        }catch{} // A network interruption is not a revocation.
    }
    async function tick(){
        if(closed)return;
        if(Date.now()>=deadline){clearInterval(timer);return logout(false,true);}
        if(Date.now()-lastCheck>=30000)void check();
        if(deadline-Date.now()<=120000 && !warning){
            if(await prompt(true))await logout(false,false,true);
        }
    }
    if(view){
        schedule(user);
        timer=setInterval(tick,2000);
        for(const event of ['pointerdown','keydown','input','wheel'])
            document.addEventListener(event,()=>activity(),{passive:true,capture:true});
        window.addEventListener('online',check);
        document.addEventListener('visibilitychange',()=>{
            if(document.visibilityState==='visible'){void tick();void check();}
        });
    }
    window.addEventListener('pagehide',()=>{
        hide();
        if(closed)attempt(()=>empty(sessionStorage));
    },true);
    window.addEventListener('pageshow',event=>{
        if(!event.persisted)return;
        event.stopImmediatePropagation();
        hide();
        location.replace(location.pathname||'/auth');
    },true);
    document.addEventListener('click',async event=>{
        const button=event.target.closest('[data-logout]');
        if(button){event.preventDefault();return logout(button.dataset.logout==='all');}
        const link=event.target.closest('a[href]');
        if(!link || link.closest('#ws-project-list') || link.target || link.download || event.ctrlKey || event.metaKey || !editor?.dirty())return;
        event.preventDefault();
        if(await prompt()){
            leaving=true;
            editor.discard();
            location.assign(link.href);
        }
    },true);
    return {get user(){return user;},get leaving(){return leaving;},storage,login,exit,purge,logout,update,
        socket,prepare,register:hooks=>{editor=hooks;}};
})();
function getSession(){return EduPrivacy.user;}
function requireAuth(){
    const user=getSession();
    if(!user?.userId){location.replace('/auth?action=login');return null;}
    return user;
}
function saveSession(data){return getSession()?EduPrivacy.update(data):EduPrivacy.login();}
function getAuthHeaders(){
    return {'Content-Type':'application/json','X-EduCode-Request':'1',
        ...(getSession()?.view?{'X-EduCode-View':getSession().view}:{})};
}
function logout(all=false){return EduPrivacy.logout(all);}
function getUserInitials(){return getSession()?.initials?.toUpperCase()||'?';}
function getDisplayName(){return getSession()?.name||'Utilizator';}
function getAvatarColor(name,prenume){
    const str=((name||'')+(prenume||'')).toLowerCase().replace(/\s/g,'');
    let hash=0;
    for(const c of str)hash=c.charCodeAt(0)+((hash<<5)-hash);
    const hue=Math.abs(hash)%360;
    return 'linear-gradient(135deg,hsl('+hue+',65%,32%),hsl('+((hue+40)%360)+',70%,48%))';
}
function initNavAvatar(){
    const user=getSession();
    if(!user)return;
    for(const el of document.querySelectorAll('.nav-avatar'))el.style.background=getAvatarColor(user.name,user.initials);
    for(const el of document.querySelectorAll('.nav-avatar-text'))el.textContent=getUserInitials();
}
document.addEventListener('DOMContentLoaded',initNavAvatar);

function openWorkspace(params){
    try{
        EduPrivacy.storage.setItem('synq-open',params.toString());
        location.assign('/workspace');
    }catch{void EduDialog.alert('Nu poți deschide fișierul în acest moment. Verifică spațiul disponibil în browser.');}
}
