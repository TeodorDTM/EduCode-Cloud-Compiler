/* The ordinary draft lives only in this tab. The optional snapshot uses an
 * independent session-scoped encryption key which never enters storage. */
function workspaceExit(ws){
    const changed=()=>[...ws.tabs.values()].filter(t=>t.model && (t.dirty||t.saving||t.conflict));
    return {
        dirty:()=>changed().length>0,
        async save(){
            for(const tab of changed())if(!await ws.save(tab))return false;
            return !changed().length;
        },
        download(){
            const drafts=changed().map(tab=>({file:tab.filePath,text:tab.model.getValue()}));
            const link=document.createElement('a');
            link.href=URL.createObjectURL(new Blob([JSON.stringify(drafts,null,2)],{type:'application/json'}));
            link.download='ciorne.json';
            link.click();
            setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        },
        discard(){
            ws.restoring=true;
            ws.storage.removeItem(ws.key);
            ws.storage.removeItem(ws.key+'_recovery');
            try{localStorage.removeItem('synq-draft');}catch{}
        },
        dispose(){
            ws.restoring=true;
            ws.backup=null;
            for(const tab of ws.tabs.values()){
                tab.subscription?.dispose();tab.model?.dispose();tab.disposePreview?.();
            }
            ws.tabs.clear();
            window.editor?.dispose();
        }
    };
}

async function setupPrivateDrafts(ws){
    const button=document.getElementById('ws-keep');
    if(!window.crypto?.subtle)return;
    const owner=getSession().view;
    function encode(bytes){
        let s='';
        for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
        return btoa(s);
    }
    const decode=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
    async function key(){
        const response=await fetch('/api/account/draft-key',{method:'POST',headers:getAuthHeaders(),body:'{}'});
        if(!response.ok)throw Error();
        return crypto.subtle.importKey('raw',decode((await response.json()).key),'AES-GCM',false,['encrypt','decrypt']);
    }
    let previous;
    try{previous=JSON.parse(localStorage.getItem('synq-draft'));}catch{return;}
    if(previous && (previous.owner!==owner || previous.expires<=Date.now())){
        try{localStorage.removeItem('synq-draft');}catch{return;}
        previous=null;
    }
    button.hidden=false;
    button.onclick=async()=>{
        if(!workspaceExit(ws).dirty())return EduDialog.alert('Nu ai ciorne nesalvate.');
        if(!await EduDialog.confirm({title:'Păstrezi ciornele pe acest dispozitiv?',
            message:'Doar pe calculatorul tău. O copie criptată înlocuiește copia anterioară și poate fi redeschisă într-o filă nouă până la deconectare. Schimbările ulterioare nu se adaugă automat.',
            confirmLabel:'Păstrează copia',cancelLabel:'Anulează'}))return;
        try{
            ws.persist();
            if(ws.storageError)throw Error();
            const value=JSON.parse(ws.storage.getItem(ws.key));
            value.tabs=value.tabs.filter(t=>t.dirty);
            const iv=crypto.getRandomValues(new Uint8Array(12));
            const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(),new TextEncoder().encode(JSON.stringify(value)));
            if(EduPrivacy.leaving)return;
            localStorage.setItem('synq-draft',JSON.stringify({owner,expires:getSession().expires,iv:encode(iv),data:encode(new Uint8Array(data))}));
            await EduDialog.alert('Copia este păstrată până la deconectare.');
        }catch{await EduDialog.alert('Copia nu a fost păstrată. Descarcă textul înainte să pleci.');}
    };
    if(previous && !ws.storage.getItem(ws.key) && await EduDialog.confirm({title:'Redeschizi ciornele?',
        message:'Există o copie păstrată pe acest dispozitiv în sesiunea curentă.',
        confirmLabel:'Redeschide',cancelLabel:'Nu acum'})){
        try{
            const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(previous.iv)},await key(),decode(previous.data));
            ws.storage.setItem(ws.key,new TextDecoder().decode(bytes));
        }catch{await EduDialog.alert('Copia nu poate fi deschisă.');}
    }
}
if(typeof module!=='undefined')module.exports={workspaceExit,setupPrivateDrafts};
