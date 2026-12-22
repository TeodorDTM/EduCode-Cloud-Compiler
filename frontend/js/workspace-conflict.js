/* Native controls stay in the tab order. Monaco diff is allocated only on demand. */
(function(root){
    function status(state,tab) {
        if(!tab)return '';
        if(!tab.model)return 'Previzualizare';
        const text=tab.conflict?'Nesalvat · conflict':tab.saving?'Se salvează…':
            tab.dirty?'Nesalvat':tab.error?'Verificare eșuată':'Salvat';
        return text+(tab.error?' · '+tab.error:'')+(state.storageError?' · Ciorna nu încape în browser. Nu închide fila.':'');
    }
    function controls(state,doc,editor,monaco) {
        const get=id=>doc.getElementById('revision-'+id);
        const bar=get('bar'),box=get('text'),pane=get('diff'),main=doc.getElementById('monaco-editor');
        let shown,diff,original,conflict,backup;
        function closeTools(){
            box.value='';
            get('hint').textContent='';
            box.hidden=pane.hidden=true;
            diff?.dispose();
            original?.dispose();
            diff=original=null;
            get('compare').setAttribute('aria-pressed','false');
            main.style.display=state.active?.model?'':'none';
        }
        function render(){
            const tab=state.active;
            const pair=state.recovery(tab?.filePath);
            if(tab!==shown || tab?.conflict!==conflict || backup!==pair){
                closeTools();
                shown=tab;
                conflict=tab?.conflict;
                backup=pair;
            }
            if(diff)main.style.display='none';
            bar.hidden=!tab?.model || (!conflict && !backup);
            if(bar.hidden)return;
            const available=typeof conflict?.content==='string' && !conflict.binary;
            const message=conflict?(available?'Fișier schimbat pe disc. Alege versiunea.':
                'Versiunea de pe disc nu poate fi deschisă ca text. Copiază ciorna.'):'Copii disponibile 15 minute în această filă.';
            if(get('message').textContent!==message)get('message').textContent=message;
            for(const key of ['mine','disk','compare']) {
                get(key).hidden=!available;
                get(key).disabled=!!tab.checking || !!tab.saving;
            }
            get('retry').hidden=!conflict || available;
            get('local').hidden=!conflict;
            get('remote').hidden=!available;
            get('backups').hidden=!backup;
        }
        function copy(text) {
            closeTools();
            box.hidden=false;
            box.value=text;
            box.focus();box.select();
            get('hint').textContent='Text selectat. Copiază cu Ctrl+C sau ⌘C.';
            root.navigator?.clipboard?.writeText(text).then(()=>{
                if(!box.hidden && box.value===text)get('hint').textContent='Text copiat.';
            }).catch(()=>{});
        }
        function compare(){
            if(diff){closeTools();return;}
            closeTools();
            const local=shown.model.getValue(),disk=conflict.content;
            const large=text=>text.length>262144 || new TextEncoder().encode(text).length>262144;
            if(large(local)||large(disk)){
                get('hint').textContent='Comparație până la 256 KiB. Poți copia ambele texte.';
                return;
            }
            try {
                pane.hidden=false;
                main.style.display='none';
                original=monaco.editor.createModel(disk,'plaintext');
                diff=monaco.editor.createDiffEditor(pane,{readOnly:true,originalEditable:false,automaticLayout:true,
                    renderSideBySide:pane.clientWidth>720,minimap:{enabled:false},maxComputationTime:1000,
                    originalAriaLabel:'Pe disc',modifiedAriaLabel:'Versiunea mea',ignoreTrimWhitespace:false});
                diff.setModel({original,modified:shown.model});
                get('hint').textContent='Disc → versiunea mea. Esc revine la editor.';
                get('compare').setAttribute('aria-pressed','true');
            } catch {
                closeTools();
                get('hint').textContent='Comparație indisponibilă. Poți copia ambele texte.';
            }
        }
        for(const choice of ['disk','mine'])get(choice).onclick=()=>{void state.resolve(shown,choice);};
        get('retry').onclick=()=>{void state.check(shown,true);};
        get('local').onclick=()=>copy(shown.model.getValue());
        get('remote').onclick=()=>copy(conflict.content);
        for(const key of ['local','disk'])get('old-'+key).onclick=()=>copy(backup[key]);
        get('compare').onclick=compare;
        get('return').onclick=()=>{closeTools();editor.focus();};
        doc.addEventListener('keydown',e=>{
            if(bar.hidden)return;
            if(e.altKey && e.shiftKey && e.key.toLowerCase()==='s'){
                e.preventDefault();(conflict?get('local'):get('old-local')).focus();
            }
            if(e.key==='Escape' && (bar.contains(e.target) || pane.contains(e.target))){
                e.preventDefault();closeTools();editor.focus();
            }
        },true);
        return render;
    }
    root.EduConflict={controls,status};
    if(typeof module!=='undefined')module.exports=root.EduConflict;
})(typeof window==='undefined'?globalThis:window);
