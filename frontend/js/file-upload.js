/* One browser File per request. Shared by Explorer and Workspace. */
(function(root){
    function readFile(file){
        return new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result.split(',')[1]);
            reader.onerror=reader.onabort=()=>reject(Error('Citire întreruptă. Nimic nu a fost modificat.'));
            reader.readAsDataURL(file);
        });
    }
    function sendFile(body,progress){
        return new Promise((resolve,reject)=>{
            const xhr=new XMLHttpRequest();
            xhr.open('POST','/api/fs/upload');
            xhr.timeout=120000;
            xhr.setRequestHeader('X-EduCode-Request','1');
            xhr.setRequestHeader('Content-Type','application/json');
            xhr.upload.onprogress=e=>{
                if(e.lengthComputable)progress(Math.round(e.loaded/e.total*100));
            };
            const interrupted=()=>reject(Error('Încărcare întreruptă. Verifică destinația înainte de a reîncerca.'));
            xhr.onerror=xhr.ontimeout=xhr.onabort=interrupted;
            xhr.onload=()=>{
                if(xhr.status===413)return reject(Error('Fișier prea mare.'));
                try{
                    const data=JSON.parse(xhr.responseText);
                    if(xhr.status<200 || xhr.status>=300)data.success=false;
                    resolve(data);
                }catch{interrupted();}
            };
            xhr.send(JSON.stringify(body));
        });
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
    async function transfer(file,{root,userId,container,progress,read=readFile,send=sendFile,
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
        const fileContentBase64=await read(file);
        for (const part of parts) {
            targetPath+='/'+part;
            if(directories.has(targetPath))continue;
            const result=await mkdir(targetPath);
            if(!result?.success && result?.code!=='EXISTS')throw Error(result?.error || 'Nu am putut crea folderul.');
            directories.add(targetPath);
        }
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
    root.EduUpload={transfer};
    if(typeof module!=='undefined')module.exports=root.EduUpload;
})(typeof window==='undefined'?globalThis:window);
