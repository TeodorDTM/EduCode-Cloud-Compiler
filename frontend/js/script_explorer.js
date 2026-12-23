// ═══════════════════════════════════════════════
//  STATE
// ═══════════════════════════════════════════════
let session      = null;
const BASE_PATH  = '/home/student/workspace';
const SPACES = {
    workspace: { root: BASE_PATH, label: 'Workspace' },
    cloud: { root: '/home/student/cloud', label: 'Cloud' }
};
function currentSpace(path = currentPath) {
    return Object.values(SPACES).find(space => path === space.root || path.startsWith(space.root + '/'));
}
let directoryRequest = 0;
let currentPath  = BASE_PATH;
let navHistory   = [BASE_PATH];
let navIndex     = 0;
let viewMode     = 'grid';
let currentFiles = [];
let selectedItem = null;
let clipboard    = { type:null, items:[], srcPath:'' };
let undoStack    = [];
let redoStack    = [];
let pendingCreate = null;
let uploadDestination = BASE_PATH;
const uploadQueue = { items: [], running: false, pendingNames: new Set() };

// ═══════════════════════════════════════════════
//  FILE TYPES & ICONS
// ═══════════════════════════════════════════════
const TYPES = {
    '.py':{label:'Python',color:'#3b82f6'},'.cpp':{label:'C++',color:'#8b5cf6'},
    '.c':{label:'C',color:'#10b981'},'.h':{label:'Header',color:'#f59e0b'},
    '.hpp':{label:'C++ Header',color:'#a78bfa'},'.js':{label:'JavaScript',color:'#eab308'},
    '.ts':{label:'TypeScript',color:'#38bdf8'},'.html':{label:'HTML',color:'#f97316'},
    '.css':{label:'CSS',color:'#06b6d4'},'.json':{label:'JSON',color:'#84cc16'},
    '.xml':{label:'XML',color:'#a3e635'},'.csv':{label:'CSV',color:'#a3e635'},
    '.txt':{label:'Text',color:'#94a3b8'},'.md':{label:'Markdown',color:'#38bdf8'},
    '.sh':{label:'Shell',color:'#22c55e'},'.bash':{label:'Bash',color:'#22c55e'},
    '.out':{label:'Binary',color:'#ef4444'},'.exe':{label:'Executable',color:'#ef4444'},
    'dir':{label:'Folder',color:'#facc15'},'default':{label:'File',color:'#6b7280'}
};


for (const [extensions,label,color] of [
    ['pdf','PDF document','#f07883'], ['doc docx odt rtf','Word document','#72a7ee'],
    ['xls xlsx xlsm xlsb ods','Spreadsheet','#68c49b'], ['ppt pptx odp','Presentation','#efa06b'],
    ['png jpg jpeg gif webp avif bmp ico svg heic tif tiff','Image','#bd98e8'],
    ['mp3 wav ogg oga m4a aac flac opus','Audio','#e496c3'], ['mp4 webm ogv mov m4v avi mkv','Video','#70c9d0'],
    ['zip rar 7z tar gz bz2 xz','Archive','#dbba77']
]) for (const ext of extensions.split(' ')) TYPES['.'+ext] = {label,color};

const FILE_TEMPLATES = {
    '.py':'# Python Script\n\ndef main():\n    print("Hello!")\n\nif __name__ == "__main__":\n    main()\n',
    '.cpp':'#include <iostream>\nusing namespace std;\n\nint main() {\n    cout << "Hello!" << endl;\n    return 0;\n}\n',
    '.c':'#include <stdio.h>\n\nint main() {\n    printf("Hello!\\n");\n    return 0;\n}\n',
    '.h':'#pragma once\n\n// Header file\n','.hpp':'#pragma once\n\n// C++ Header\n',
    '.txt':'','.md':'# Title\n\nContent here.\n','.json':'{\n  \n}\n',
    '.sh':'#!/bin/bash\n\necho "Hello!"\n','.js':'"use strict";\n\nconsole.log("Hello!");\n',
    '.ts':'const msg: string = "Hello!";\nconsole.log(msg);\n',
    '.css':'/* Stylesheet */\nbody { margin:0; }\n',
    '.html':'<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>Page</title>\n</head>\n<body>\n\n</body>\n</html>\n',
    '.xml':'<?xml version="1.0" encoding="UTF-8"?>\n<root>\n\n</root>\n',
    '.csv':'col1,col2,col3\nval1,val2,val3\n'
};

const CODE_EXTS = new Set(['.py','.cpp','.c','.h','.hpp','.js','.ts','.sh','.bash','.html','.css','.json','.xml','.md','.txt','.csv']);

function getMeta(name,isDir){ if(isDir)return TYPES['dir']; return TYPES['.'+( name.split('.').pop()||'').toLowerCase()]||TYPES['default']; }

function getIcon(name,isDir,sz=46){
    const {color:c}=getMeta(name,isDir);
    if(isDir)return `<svg width="${sz}" height="${sz}" viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M6 14a4 4 0 0 1 4-4h8l4 5h16a4 4 0 0 1 4 4v17a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V14z" fill="${c}" fill-opacity=".7"/><path d="M6 23h36" stroke="${c}" stroke-width="1.5" stroke-opacity=".35"/></svg>`;
    const extension = name.includes('.') ? name.split('.').pop().toUpperCase() : '';
    const badge = extension.replace(/[^A-Z0-9]/g,'').slice(0,5) || 'FILE';
    const code = CODE_EXTS.has('.'+extension.toLowerCase()) && !['TXT','MD','CSV'].includes(extension);
    const detail = code ? '<path d="m17 15-4 4 4 4m14-8 4 4-4 4m-5-9-4 10"/>' : '<path d="M14 19h13M14 23h9"/>';
    return `<svg width="${sz}" height="${sz}" viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M10 6a3 3 0 0 1 3-3h17l10 10v29a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3Z" fill="${c}" fill-opacity=".07" stroke="${c}" stroke-opacity=".55" stroke-width="1.4"/><path d="M30 3v10h10" stroke="${c}" stroke-opacity=".55" stroke-width="1.4" stroke-linejoin="round"/><g stroke="${c}" stroke-opacity=".65" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${detail}</g><rect x="5" y="28" width="38" height="14" rx="4" fill="${c}" fill-opacity=".17"/><text x="24" y="38" text-anchor="middle" fill="${c}" font-family="Inter,Arial,sans-serif" font-size="${badge.length>4?8:9}" font-weight="700" letter-spacing=".3">${badge}</text></svg>`;
}

// ═══════════════════════════════════════════════
//  CUSTOM DIALOGS
// ═══════════════════════════════════════════════
function showConfirm(title, fileName, message, okLabel='Delete', danger=true) {
    return new Promise(resolve => {
        const ov = document.createElement('div');
        ov.className = 'xmodal-overlay open';
        const icon = danger
            ? `<svg viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`
            : `<svg viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
        const okClass = danger ? 'xbtn-danger-ok' : 'xbtn-confirm';
        ov.innerHTML = `<div class="xmodal-box xmodal-sm">
            <div class="xconfirm-icon">${icon}</div>
            <p class="xconfirm-title">${esc(title)}</p>
            ${fileName ? `<p class="xconfirm-fname">"${esc(fileName)}"</p>` : ''}
            ${message  ? `<p class="xconfirm-msg">${esc(message)}</p>` : ''}
            <div class="xmodal-actions">
                <button class="xbtn-cancel" id="dlg-no">Cancel</button>
                <button class="${okClass}" id="dlg-yes">${esc(okLabel)}</button>
            </div></div>`;
        document.body.appendChild(ov);
        const cleanup = val => { ov.remove(); resolve(val); };
        ov.querySelector('#dlg-no').addEventListener('click',  ()=>cleanup(false));
        ov.querySelector('#dlg-yes').addEventListener('click', ()=>cleanup(true));
        ov.addEventListener('click', e=>{ if(e.target===ov) cleanup(false); });
        ov.querySelector('#dlg-yes').focus();
    });
}

function showPrompt(title, defaultVal='', placeholder='') {
    return new Promise(resolve => {
        const ov = document.createElement('div');
        ov.className = 'xmodal-overlay open';
        ov.innerHTML = `<div class="xmodal-box xmodal-sm">
            <p class="xconfirm-title">${esc(title)}</p>
            <input type="text" class="xmodal-input" id="dlg-input" value="${esc(defaultVal)}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false">
            <div class="xmodal-actions" style="margin-top:16px;">
                <button class="xbtn-cancel" id="dlg-no">Cancel</button>
                <button class="xbtn-confirm" id="dlg-ok">OK</button>
            </div></div>`;
        document.body.appendChild(ov);
        const inp = ov.querySelector('#dlg-input');
        setTimeout(()=>{ inp.focus(); inp.select(); }, 40);
        const cleanup = val => { ov.remove(); resolve(val); };
        ov.querySelector('#dlg-no').addEventListener('click',  ()=>cleanup(null));
        ov.querySelector('#dlg-ok').addEventListener('click',  ()=>cleanup(inp.value.trim()||null));
        inp.addEventListener('keydown', e=>{
            if(e.key==='Enter'){e.preventDefault();cleanup(inp.value.trim()||null);}
            if(e.key==='Escape') cleanup(null);
        });
        ov.addEventListener('click', e=>{ if(e.target===ov) cleanup(null); });
    });
}

// ═══════════════════════════════════════════════
//  INIT
// ═══════════════════════════════════════════════
window.addEventListener('DOMContentLoaded', ()=>{
    session = requireAuth();
    if(!session) return;
    navigate(BASE_PATH, false);
    initToolbar(); initContextMenu(); initCreateModal(); initUploadModal(); initKeyboard();
    initExplorerBackdrop();
    document.addEventListener('click', e=>{
        if(!e.target.closest('.file-item')&&!e.target.closest('.list-item')&&
           !e.target.closest('.exp-details-pane')&&!e.target.closest('.ctx-menu')&&
           !e.target.closest('.xnew-wrap')) clearSelection();
        if(!e.target.closest('.ctx-menu'))  document.getElementById('ctx-menu').classList.remove('open');
        if(!e.target.closest('.xnew-wrap')) closeDd();
    });
});

function initExplorerBackdrop() {
    const grid = document.querySelector('.page-backdrop .home-grid-layer');
    const divider = document.querySelector('.exp-breadcrumbs-row');
    if (!grid || !divider) return;

    const alignGrid = () => {
        const borderWidth = parseFloat(getComputedStyle(divider).borderBottomWidth) || 0;
        const offset = divider.getBoundingClientRect().bottom - borderWidth - grid.getBoundingClientRect().top;
        grid.style.setProperty('--explorer-grid-y', `${offset}px`);
    };
    alignGrid();
    window.addEventListener('resize', alignGrid);
    if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(alignGrid);
        // Toolbar wrapping and font loading can move the divider without a window resize.
        document.querySelectorAll('.top-nav, .exp-spaces, .exp-actions-row, .exp-breadcrumbs-row')
            .forEach(element => observer.observe(element));
    }
}

// ═══════════════════════════════════════════════
//  NAVIGATION
// ═══════════════════════════════════════════════
async function navigate(path, addToHistory=true){
    if (!currentSpace(path) || path.split('/').includes('..')) return;
    if(addToHistory){navHistory=navHistory.slice(0,navIndex+1);navHistory.push(path);navIndex=navHistory.length-1;}
    currentPath=path; selectedItem=null; currentFiles=[]; hideDetails(); updateTb(); updateNavBtns(); renderBreadcrumbs();
    document.querySelectorAll('[data-space]').forEach(button => {
        const active = SPACES[button.dataset.space] === currentSpace();
        button.classList.toggle('active', active);
        if (active) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    });
    await loadDirectory();
}
function updateNavBtns(){
    document.getElementById('btn-back').disabled    = navIndex<=0;
    document.getElementById('btn-forward').disabled = navIndex>=navHistory.length-1;
    document.getElementById('btn-up').disabled = currentPath === currentSpace().root;
}
function renderBreadcrumbs(){
    const el=document.getElementById('breadcrumbs'); el.innerHTML='';
    const space = currentSpace();
    const parts=[space.label,...currentPath.slice(space.root.length).split('/').filter(Boolean)];
    let build=space.root;
    parts.forEach((p,i)=>{
        if(i>0) build+='/'+p;
        const isLast=i===parts.length-1;
        const s=document.createElement('span'); s.className='crumb'+(isLast?' active':''); s.textContent=p;
        if(!isLast){const cap=build;s.onclick=()=>navigate(cap);}
        el.appendChild(s);
        if(!isLast){const sep=document.createElement('span');sep.className='crumb-sep';sep.textContent='/';el.appendChild(sep);}
    });
}

// ═══════════════════════════════════════════════
//  LOAD & RENDER
// ═══════════════════════════════════════════════
async function loadDirectory(){
    const request = ++directoryRequest;
    const ct=document.getElementById('file-content'); ct.innerHTML='<div class="exp-loading">Loading...</div>';
    try{
        const res=await fetch(`/api/fs/list?userId=${session.userId}&path=${encodeURIComponent(currentPath)}`);
        const data=await res.json();
        if (request !== directoryRequest) return;
        if(data.success){currentFiles=data.files||[];renderFiles();}
        else ct.innerHTML=`<div class="exp-empty"><p>Error: ${esc(data.error||'Cannot read folder')}</p></div>`;
    }catch{if (request === directoryRequest) ct.innerHTML='<div class="exp-empty"><p>Connection error.</p></div>';}
}

function renderFiles(){
    const ct=document.getElementById('file-content'); ct.innerHTML='';
    const sorted=[...currentFiles].sort((a,b)=>{if(a.isDir&&!b.isDir)return -1;if(!a.isDir&&b.isDir)return 1;return a.name.localeCompare(b.name);});
    if(!sorted.length){ct.innerHTML=`<div class="exp-empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg><p>This folder is empty</p></div>`;return;}
    if(viewMode==='grid'){const g=document.createElement('div');g.className='file-grid';sorted.forEach(f=>g.appendChild(makeGridItem(f)));ct.appendChild(g);}
    else{const l=document.createElement('div');l.className='file-list';const h=document.createElement('div');h.className='list-header';h.innerHTML='<span>Name</span><span>Type</span><span>Modified</span><span style="text-align:right">Size</span>';l.appendChild(h);sorted.forEach(f=>l.appendChild(makeListItem(f)));ct.appendChild(l);}
}

function makeGridItem(f){
    const item=document.createElement('div');
    item.className='file-item'+(clipboard.type==='cut'&&clipboard.items.includes(f.name)?' cut-item':'');
    item.dataset.name=f.name;
    const meta=getMeta(f.name,f.isDir);
    item.title=`${f.name}\n${meta.label}${!f.isDir&&f.size?'\nSize: '+fmtSize(f.size):''}${f.mtime?'\nModified: '+fmtDate(f.mtime):''}`;
    item.innerHTML=`<div class="fi-icon">${getIcon(f.name,f.isDir)}</div><span class="file-name-label">${esc(f.name)}</span><span class="file-type-label">${meta.label}</span>`;
    item.tabIndex=0;
    item.setAttribute('role','button');
    item.onkeydown=e=>{
        if(e.key===' '||e.key==='Enter'){
            e.preventDefault();e.stopPropagation();selectItem(f,item);
            if(selectedItem===f)document.getElementById('det-close').focus();
        }
    };
    item.addEventListener('click',       e=>{e.stopPropagation();selectItem(f,item);});
    item.addEventListener('dblclick',    e=>{e.stopPropagation();openItem(f);});
    item.addEventListener('contextmenu', e=>{e.preventDefault();selectItem(f,item);showCtxMenu(e,f);});
    return item;
}

function makeListItem(f){
    const row=document.createElement('div');
    row.className='list-item'+(clipboard.type==='cut'&&clipboard.items.includes(f.name)?' cut-item':'');
    row.dataset.name=f.name;
    const meta=getMeta(f.name,f.isDir);
    row.innerHTML=`<div class="list-name">${getIcon(f.name,f.isDir,32)}<span title="${esc(f.name)}">${esc(f.name)}</span></div><span class="list-type" style="color:${meta.color}">${meta.label}</span><span class="list-date">${f.mtime?fmtDate(f.mtime):'—'}</span><span class="list-size">${f.isDir?'—':fmtSize(f.size||0)}</span>`;
    row.tabIndex=0;
    row.setAttribute('role','button');
    row.onkeydown=e=>{
        if(e.key===' '||e.key==='Enter'){
            e.preventDefault();e.stopPropagation();selectItem(f,row);
            if(selectedItem===f)document.getElementById('det-close').focus();
        }
    };
    row.addEventListener('click',       e=>{e.stopPropagation();selectItem(f,row);});
    row.addEventListener('dblclick',    e=>{e.stopPropagation();openItem(f);});
    row.addEventListener('contextmenu', e=>{e.preventDefault();selectItem(f,row);showCtxMenu(e,f);});
    return row;
}

// ═══════════════════════════════════════════════
//  SELECTION + BUTTON HIGHLIGHT
// ═══════════════════════════════════════════════
// Butoane care se activeaza cand e fisier selectat
const SEL_BTNS = ['btn-cut','btn-copy','btn-rename','btn-delete'];

function selectItem(f,el){
    document.querySelectorAll('.file-item.selected,.list-item.selected').forEach(x=>x.classList.remove('selected'));
    if(selectedItem?.name===f.name){selectedItem=null;hideDetails();updateTb();return;}
    el.classList.add('selected'); selectedItem=f; updateTb(); showDetails(f);
}

function clearSelection(){
    selectedItem=null;
    document.querySelectorAll('.file-item.selected,.list-item.selected').forEach(x=>x.classList.remove('selected'));
    updateTb(); hideDetails();
}

function updateTb(){
    const has=!!selectedItem;

    SEL_BTNS.forEach(id=>{
        const el=document.getElementById(id);
        el.disabled=!has;
        // Albastru cand activ, normal cand inactiv
        el.classList.toggle('xbtn-sel', has);
    });

    // Paste si undo/redo
    document.getElementById('btn-paste').disabled=!clipboard.items.length;
    document.getElementById('btn-undo').disabled=!undoStack.length;
    document.getElementById('btn-redo').disabled=!redoStack.length;
}

// ═══════════════════════════════════════════════
//  DETAILS PANEL
// ═══════════════════════════════════════════════
let detailController;
async function showDetails(f){
    detailController?.abort();
    detailController=new AbortController();
    const pane=document.getElementById('details-pane'); pane.style.display='flex';
    const meta=getMeta(f.name,f.isDir);
    document.getElementById('det-icon').innerHTML=getIcon(f.name,f.isDir,56);
    document.getElementById('det-name').textContent=f.name;
    const badge=document.getElementById('det-type');
    badge.textContent=meta.label;
    badge.style.cssText=`background:${meta.color}1a;color:${meta.color};border:1px solid ${meta.color}40;`;
    document.getElementById('det-size').textContent=f.isDir?'—':fmtSize(f.size||0);
    document.getElementById('det-modified').textContent=f.mtime?fmtDate(f.mtime):'—';
    document.getElementById('det-location').textContent=currentPath.replace('/home/student/','~/');
    const openBtn=document.getElementById('det-btn-open');
    openBtn.style.display='block';
    openBtn.textContent=f.isDir?'Open folder':'Open in Workspace';
    openBtn.onclick=()=>openItem(f);
    document.getElementById('det-btn-rename').onclick=()=>startRename(f);
    document.getElementById('det-btn-delete').onclick=()=>deleteSelected();
    document.getElementById('det-close').onclick=()=>clearSelection();
    const host=document.getElementById('det-download');
    host.replaceChildren();host.hidden=f.isDir;
    document.getElementById('det-preview-wrap').style.display=f.isDir?'none':'flex';
    if(f.isDir)return;
    const path=currentPath+'/'+f.name;
    const button=document.createElement('button'),status=document.createElement('span');
    button.className='det-btn';status.className='upload-note';
    host.append(button,status);
    EduDownload.bind(button,status,path,detailController.signal);
    await EduDownload.preview(document.getElementById('det-preview'),path,detailController.signal);
}
function hideDetails(){
    detailController?.abort();
    document.getElementById('details-pane').style.display='none';
}

function openItem(f){
    if(f.isDir){navigate(`${currentPath}/${f.name}`);return;}
    const ext=f.name.split('.').pop().toLowerCase();
    window.location.href=`workspace?file=${encodeURIComponent(currentPath+'/'+f.name)}`;
}

// ═══════════════════════════════════════════════
//  TOOLBAR
// ═══════════════════════════════════════════════
function initToolbar(){
    document.querySelectorAll('[data-space]').forEach(button => button.addEventListener('click', () => navigate(SPACES[button.dataset.space].root)));
    document.getElementById('btn-up').addEventListener('click', () => {
        if (currentPath !== currentSpace().root) navigate(currentPath.slice(0, currentPath.lastIndexOf('/')));
    });
    document.getElementById('btn-back').addEventListener('click',    ()=>{if(navIndex>0){navIndex--;navigate(navHistory[navIndex],false);}});
    document.getElementById('btn-forward').addEventListener('click', ()=>{if(navIndex<navHistory.length-1){navIndex++;navigate(navHistory[navIndex],false);}});
    document.getElementById('btn-cut').addEventListener('click',    cutSelected);
    document.getElementById('btn-copy').addEventListener('click',   copySelected);
    document.getElementById('btn-paste').addEventListener('click',  pasteClipboard);
    document.getElementById('btn-rename').addEventListener('click', ()=>{if(selectedItem)startRename(selectedItem);});
    document.getElementById('btn-delete').addEventListener('click', deleteSelected);
    document.getElementById('btn-undo').addEventListener('click',   performUndo);
    document.getElementById('btn-redo').addEventListener('click',   performRedo);
    document.getElementById('btn-refresh').addEventListener('click', loadDirectory);
    document.getElementById('btn-view-grid').addEventListener('click',()=>{viewMode='grid';document.getElementById('btn-view-grid').classList.add('xbtn-active');document.getElementById('btn-view-list').classList.remove('xbtn-active');renderFiles();});
    document.getElementById('btn-view-list').addEventListener('click',()=>{viewMode='list';document.getElementById('btn-view-list').classList.add('xbtn-active');document.getElementById('btn-view-grid').classList.remove('xbtn-active');renderFiles();});
    document.getElementById('btn-upload').addEventListener('click', openUploadModal);
    document.getElementById('btn-create').addEventListener('click', e=>{
        e.stopPropagation();
        const dd=document.getElementById('create-dropdown');
        if(dd.classList.contains('open')){closeDd();return;}
        const rect=e.currentTarget.getBoundingClientRect();
        const height=window.visualViewport?.height || window.innerHeight;
        const below=height-rect.bottom-14,above=rect.top-14;
        const upwards=below<200 && above>below;
        dd.style.maxHeight=Math.max(80,Math.min(420,upwards?above:below))+'px';
        dd.style.right=Math.max(8,window.innerWidth-rect.right)+'px'; dd.style.left='auto';
        dd.classList.add('open');
        dd.style.top=Math.max(8,upwards?rect.top-dd.offsetHeight-6:rect.bottom+6)+'px';
    });
    document.querySelectorAll('.cd-item').forEach(item=>{
        item.addEventListener('click', e=>{e.stopPropagation();closeDd();openCreateModal(item.dataset.action,item.dataset.ext||'');});
    });
    updateTb();
}
function closeDd(){document.getElementById('create-dropdown').classList.remove('open');}

// ═══════════════════════════════════════════════
//  CUT / COPY / PASTE
// ═══════════════════════════════════════════════
function cutSelected(){if(!selectedItem)return;clipboard={type:'cut',items:[selectedItem.name],srcPath:currentPath};updateTb();renderFiles();showToast(`Cut: "${selectedItem.name}"`);}
function copySelected(){if(!selectedItem)return;clipboard={type:'copy',items:[selectedItem.name],srcPath:currentPath};updateTb();showToast(`Copied: "${selectedItem.name}"`);}
async function pasteClipboard(){
    if(!clipboard.items.length)return;
    const name=clipboard.items[0],srcFull=`${clipboard.srcPath}/${name}`;
    if(clipboard.type==='cut'){
        const dst=`${currentPath}/${name}`;
        if(srcFull===dst){showToast('Already in this folder.','error');return;}
        const r=await api('/api/fs/rename',{userId:session.userId,oldPath:srcFull,newPath:dst});
        if(r?.success){recordA({type:'move',oldPath:dst,newPath:srcFull});clipboard={type:null,items:[],srcPath:''};await loadDirectory();showToast(`Moved: "${name}"`,'success');}
        else showToast('Move failed.','error');
    }else{
        const names=currentFiles.map(f=>f.name); let dst=`${currentPath}/${name}`;
        if(names.includes(name)){const d=name.lastIndexOf('.');const b=d>0?name.slice(0,d):name;const e=d>0?name.slice(d):'';dst=`${currentPath}/${b}_copy${e}`;}
        const r=await api('/api/fs/copy',{userId:session.userId,sourcePath:srcFull,destPath:dst});
        if(r?.success){recordA({type:'copy',path:dst});await loadDirectory();showToast(`Copied as "${dst.split('/').pop()}"`,'success');}
        else showToast('Copy failed.','error');
    }
}

// ═══════════════════════════════════════════════
//  DELETE — cu dialog custom
// ═══════════════════════════════════════════════
async function deleteSelected(){
    if(!selectedItem) return;
    const f=selectedItem;
    const ok=await showConfirm(
        f.isDir ? 'Delete Folder' : 'Delete File',
        f.name,
        f.isDir ? 'This folder and all its contents will be permanently deleted.' : 'This file will be permanently deleted.',
        'Delete', true
    );
    if(!ok) return;
    const r=await api('/api/fs/delete',{userId:session.userId,path:`${currentPath}/${f.name}`});
    if(r?.success){clearSelection();await loadDirectory();showToast('Deleted.');}
    else showToast('Delete failed: '+(r?.error||''),'error');
}

// ═══════════════════════════════════════════════
//  RENAME — inline cu fallback dialog custom
// ═══════════════════════════════════════════════
function startRename(f){
    hideDetails();
    let el=null;
    document.querySelectorAll(viewMode==='grid'?'.file-item':'.list-item').forEach(e=>{if(e.dataset.name===f.name)el=e;});
    if(!el){doRename(f);return;}
    const ns=el.querySelector('.file-name-label, .list-name span');
    if(!ns){doRename(f);return;}
    const hasExt=!f.isDir&&f.name.includes('.');
    const ext=hasExt?'.'+f.name.split('.').pop():'';
    const base=hasExt?f.name.slice(0,-(ext.length)):f.name;
    const inp=document.createElement('input');
    inp.type='text';inp.className='rename-input';inp.value=base;
    ns.replaceWith(inp);inp.focus();inp.select();
    let done=false;
    async function commit(){
        if(done)return;done=true;
        const nb=inp.value.trim();const newName=(nb||base)+ext;
        inp.replaceWith(ns);
        if(!nb||newName===f.name)return;
        const r=await api('/api/fs/rename',{userId:session.userId,oldPath:`${currentPath}/${f.name}`,newPath:`${currentPath}/${newName}`});
        if(r?.success){recordA({type:'rename',oldPath:`${currentPath}/${newName}`,newPath:`${currentPath}/${f.name}`});await loadDirectory();showToast(`Renamed to "${newName}"`,'success');}
        else showToast('Rename failed.','error');
    }
    inp.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();commit();}if(e.key==='Escape'){done=true;inp.replaceWith(ns);}});
    inp.addEventListener('blur',commit);
}

async function doRename(f){
    const hasExt=!f.isDir&&f.name.includes('.');
    const ext=hasExt?'.'+f.name.split('.').pop():'';
    const base=hasExt?f.name.slice(0,-(ext.length)):f.name;
    const nb=await showPrompt(`Rename "${f.name}"`,base,'New name');
    if(!nb||nb===base) return;
    const newName=nb+ext;
    const r=await api('/api/fs/rename',{userId:session.userId,oldPath:`${currentPath}/${f.name}`,newPath:`${currentPath}/${newName}`});
    if(r?.success){recordA({type:'rename',oldPath:`${currentPath}/${newName}`,newPath:`${currentPath}/${f.name}`});await loadDirectory();showToast(`Renamed to "${newName}"`,'success');}
    else showToast('Rename failed.','error');
}

// ═══════════════════════════════════════════════
//  UNDO / REDO
// ═══════════════════════════════════════════════
function recordA(a){undoStack.push(a);redoStack=[];updateTb();}
async function performUndo(){if(!undoStack.length)return;const a=undoStack.pop();redoStack.push(a);await applyA(a);updateTb();showToast('Undone','success');}
async function performRedo(){if(!redoStack.length)return;const a=redoStack.pop();undoStack.push(a);await applyA(inv(a));updateTb();showToast('Redone','success');}
function inv(a){if(a.type==='rename'||a.type==='move')return{type:a.type,oldPath:a.newPath,newPath:a.oldPath};if(a.type==='create')return{type:'delete',path:a.path};if(a.type==='copy')return{type:'delete',path:a.path};return a;}
async function applyA(a){
    if(a.type==='rename'||a.type==='move')await api('/api/fs/rename',{userId:session.userId,oldPath:a.oldPath,newPath:a.newPath});
    else if(a.type==='delete')await api('/api/fs/delete',{userId:session.userId,path:a.path});
    await loadDirectory();
}

// ═══════════════════════════════════════════════
//  CONTEXT MENU
// ═══════════════════════════════════════════════
function initContextMenu(){
    document.querySelectorAll('.ctx-item').forEach(item=>{
        item.addEventListener('click',e=>{
            e.stopPropagation();
            document.getElementById('ctx-menu').classList.remove('open');
            if(!selectedItem)return;
            const cmd=item.dataset.cmd;
            if(cmd==='open')openItem(selectedItem);if(cmd==='cut')cutSelected();
            if(cmd==='copy')copySelected();if(cmd==='paste')pasteClipboard();
            if(cmd==='rename')startRename(selectedItem);if(cmd==='delete')deleteSelected();
        });
    });
}
function showCtxMenu(e,f){
    const m=document.getElementById('ctx-menu');m.classList.add('open');
    const vw=window.innerWidth,vh=window.visualViewport?.height || window.innerHeight;
    const x=Math.max(8,Math.min(e.clientX,vw-m.offsetWidth-8));
    const y=Math.max(8,Math.min(e.clientY,vh-m.offsetHeight-8));
    m.style.left=x+'px';m.style.top=y+'px';
    document.getElementById('ctx-paste').style.opacity=clipboard.items.length?'1':'0.4';
}

// ═══════════════════════════════════════════════
//  CREATE MODAL
// ═══════════════════════════════════════════════
function initCreateModal(){
    document.getElementById('btn-modal-cancel').addEventListener('click',closeCreateModal);
    document.getElementById('btn-modal-confirm').addEventListener('click',confirmCreate);
    document.getElementById('modal-create-input').addEventListener('keydown',e=>{if(e.key==='Enter')confirmCreate();if(e.key==='Escape')closeCreateModal();});
    document.getElementById('modal-create').addEventListener('click',e=>{if(e.target===document.getElementById('modal-create'))closeCreateModal();});
}
function openCreateModal(action,ext){
    pendingCreate={action,ext};
    const errEl=document.getElementById('modal-create-error');errEl.textContent='';
    if(action==='folder'){
        document.getElementById('modal-create-title').textContent='New Folder';
        document.getElementById('modal-create-ext').textContent='';document.getElementById('modal-create-ext').style.display='none';
        document.getElementById('modal-create-preview').textContent='';
        document.getElementById('modal-create-input').placeholder='Folder name';
    }else{
        const meta=getMeta('f'+ext,false);
        document.getElementById('modal-create-title').textContent=`New ${meta.label} File`;
        document.getElementById('modal-create-ext').textContent=ext;document.getElementById('modal-create-ext').style.display='inline';
        document.getElementById('modal-create-preview').textContent=FILE_TEMPLATES[ext]||'';
        document.getElementById('modal-create-input').placeholder='File name (without extension)';
    }
    document.getElementById('modal-create-input').value='';
    document.getElementById('modal-create').classList.add('open');
    setTimeout(()=>document.getElementById('modal-create-input').focus(),50);
}
function closeCreateModal(){document.getElementById('modal-create').classList.remove('open');pendingCreate=null;}
async function confirmCreate(){
    if(!pendingCreate)return;
    const{action,ext}=pendingCreate;
    const rawInput=document.getElementById('modal-create-input').value.trim();
    const errEl=document.getElementById('modal-create-error');
    const btn=document.getElementById('btn-modal-confirm');
    errEl.textContent='';
    if(!rawInput){errEl.textContent='Please enter a name.';return;}
    if(/[\/\\:*?"<>|]/.test(rawInput)){errEl.textContent='Name contains invalid characters.';return;}
    btn.disabled=true;btn.textContent='Creating...';
    try{
        if(action==='folder'){
            const path=`${currentPath}/${rawInput}`;
            const r=await api('/api/fs/mkdir',{userId:session.userId,path});
            if(r?.success){recordA({type:'create',path,isDir:true});closeCreateModal();await loadDirectory();showToast(`Folder "${rawInput}" created`,'success');}
            else errEl.textContent=r?.error||'Failed to create folder.';
        }else{
            const fileName=rawInput+ext;
            const r=await api('/api/fs/create-file',{userId:session.userId,dirPath:currentPath,fileName,content:FILE_TEMPLATES[ext]||''});
            if(r?.success){recordA({type:'create',path:`${currentPath}/${fileName}`,isDir:false});closeCreateModal();await loadDirectory();showToast(`"${fileName}" created`,'success');}
            else errEl.textContent=r?.error||'Failed to create file.';
        }
    }catch{errEl.textContent='Server connection error.';}
    finally{btn.disabled=false;btn.textContent='Create';}
}

// ═══════════════════════════════════════════════
//  UPLOAD MODAL
// ═══════════════════════════════════════════════
function initUploadModal(){
    const modal=document.getElementById('modal-upload');
    const dz=document.getElementById('drop-zone');
    const fi=document.getElementById('file-input');
    const folder=document.getElementById('folder-input');
    document.getElementById('choose-folder').onclick=()=>folder.click();
    folder.onchange=()=>{uploadFiles([...folder.files]);folder.value='';};
    document.getElementById('btn-cancel-upload').addEventListener('click',()=>modal.classList.remove('open'));
    modal.addEventListener('click',e=>{if(e.target===modal)modal.classList.remove('open');});
    dz.setAttribute('role','button');
    dz.setAttribute('tabindex','0');
    dz.setAttribute('aria-label','Choose files to upload');
    dz.addEventListener('click',e=>{if(e.target!==fi)fi.click();});
    dz.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fi.click();}});
    dz.addEventListener('dragover',e=>{e.preventDefault();dz.classList.add('dragover');});
    dz.addEventListener('dragleave',()=>dz.classList.remove('dragover'));
    dz.addEventListener('drop',e=>{e.preventDefault();dz.classList.remove('dragover');if([...e.dataTransfer.items].some(i=>i.webkitGetAsEntry?.()?.isDirectory)){
        showToast('Folosește „Alege folderul” pentru a păstra directoarele.');return;
    }if(e.dataTransfer.files.length)uploadFiles([...e.dataTransfer.files]);});
    fi.addEventListener('change',e=>{if(e.target.files.length)uploadFiles([...e.target.files]);fi.value='';});

    const summary=document.createElement('p');
    summary.id='upload-summary';summary.className='xupload-summary';
    summary.setAttribute('role','status');summary.setAttribute('aria-live','polite');
    document.getElementById('upload-list').after(summary);
    const cancel=document.createElement('button');
    cancel.id='btn-cancel-queued';cancel.type='button';cancel.className='xbtn-cancel';
    cancel.textContent='Anulează coada';cancel.hidden=true;
    cancel.title='Fișierul curent va fi finalizat.';
    cancel.addEventListener('click',cancelQueuedUploads);
    document.getElementById('btn-cancel-upload').before(cancel);
}

function openUploadModal(){
    if(!uploadQueue.running){
        if(uploadDestination!==currentPath){
            uploadQueue.items=[];
            uploadQueue.pendingNames.clear();
            document.getElementById('upload-list').innerHTML='';
        }
        uploadDestination=currentPath;
    }
    if(!uploadQueue.running)EduUpload.recovery(document.getElementById('upload-list'),session.userId);
    document.getElementById('upload-dest-path').textContent=uploadDestination.replace('/home/student/','~/');
    updateUploadSummary();
    document.getElementById('modal-upload').classList.add('open');
}

function uploadFiles(files){
    if(!files.length)return;
    const listEl=document.getElementById('upload-list');
    if(!uploadQueue.running){
        uploadQueue.items=[];
        uploadQueue.pendingNames.clear();
        listEl.innerHTML='';
    }
    if(files.length+uploadQueue.items.length>100){
        showToast('Alege cel mult 100 de fișiere într-un lot. Selecția nu a fost adăugată.','error');
        return;
    }
    for(const file of files){
        // Keep one destination for the whole batch, including files added while it runs.
        const relative=file.webkitRelativePath||file.name;
        const key=`${uploadDestination}/${relative}`;
        const item=document.createElement('div');item.className='xupload-item';
        item.innerHTML=`<div class="xupload-item-heading"><span class="xupload-item-name" title="${esc(relative)}">${esc(relative)}</span><span class="xupload-item-size">${fmtSize(file.size)}</span></div><span class="xupload-item-status pending" role="status">În așteptare</span><progress class="xupload-progress" max="100" value="0" aria-label="Progres pentru ${esc(relative)}"></progress>`;
        listEl.appendChild(item);
        uploadQueue.items.push({file,key,targetPath:uploadDestination,state:'queued',item});
        if(uploadQueue.pendingNames.has(key)){
            uploadQueue.items.at(-1).file=null;
            updateUploadStatus(uploadQueue.items.at(-1),'cancelled','Duplicat în coadă');
            continue;
        }
        uploadQueue.pendingNames.add(key);
    }
    updateUploadSummary();
    return processUploadQueue();
}

function updateUploadStatus(entry,state,message,progress){
    entry.state=state;
    const status=entry.item.querySelector('.xupload-item-status');
    status.textContent=message;
    status.className='xupload-item-status '+(state==='done'?'ok':state==='failed'?'err':state==='cancelled'?'cancelled':'pending');
    entry.item.dataset.state=state;
    if(progress!==undefined)entry.item.querySelector('progress').value=progress;
}

function updateUploadSummary(){
    const counts={done:0,failed:0,queued:0,active:0,cancelled:0};
    for(const entry of uploadQueue.items)counts[entry.state]++;
    const parts=[];
    if(counts.active)parts.push('Se încarcă');
    if(counts.done)parts.push(`${counts.done} încărcate`);
    if(counts.failed)parts.push(`${counts.failed} eșuate`);
    if(counts.queued)parts.push(`${counts.queued} în așteptare`);
    if(counts.cancelled)parts.push(`${counts.cancelled} anulate`);
    document.getElementById('upload-summary').textContent=parts.join(' · ');
    document.getElementById('btn-cancel-queued').hidden=!counts.queued;
    document.getElementById('btn-upload').classList.toggle('xbtn-active',uploadQueue.running);
    document.getElementById('btn-upload').title=uploadQueue.running?'View uploads in progress':'Upload files';
}

function cancelQueuedUploads(){
    for(const entry of uploadQueue.items){
        if(entry.state!=='queued')continue;
        updateUploadStatus(entry,'cancelled','Anulat');
        uploadQueue.pendingNames.delete(entry.key);
        entry.file=null;
    }
    updateUploadSummary();
}

async function processUploadQueue(){
    if(uploadQueue.running)return;
    uploadQueue.running=true;
    const changedPaths=new Set(),directories=new Set();
    let entry;
    while((entry=uploadQueue.items.find(item=>item.state==='queued'))){
        updateUploadStatus(entry,'active','Citire…',0);
        updateUploadSummary();
        try{
            const folder=!!entry.file.webkitRelativePath;
            if(folder)changedPaths.add(entry.targetPath);
            const r=await EduUpload.transfer(entry.file,{
                userId:session.userId,root:entry.targetPath,container:entry.item,directories,
                mkdir:path=>api('/api/fs/mkdir',{userId:session.userId,path}),
                notice:text=>updateUploadStatus(entry,'active',text),
                progress:percent=>updateUploadStatus(entry,'active',percent<100?`Încărcare · ${percent}%`:'Salvare…',percent)
            });
            if(r.cancelled){
                updateUploadStatus(entry,'cancelled','Anulat');
            }else if(r.success){
                updateUploadStatus(entry,'done','Încărcat · '+r.fileName,100);
                changedPaths.add(entry.targetPath);
            }else updateUploadStatus(entry,'failed',r.error||'Încărcare eșuată.');
        }catch(e){
            updateUploadStatus(entry,'failed',e?.message||'Citire eșuată.');
        }finally{
            uploadQueue.pendingNames.delete(entry.key);
            entry.file=null;
            updateUploadSummary();
        }
    }
    uploadQueue.running=false;
    EduUpload.recovery(document.getElementById('upload-list'),session.userId);
    updateUploadSummary();
    const summary=document.getElementById('upload-summary').textContent;
    if(summary)showToast(summary,uploadQueue.items.some(item=>item.state==='failed')?'error':'success');
    if(changedPaths.has(currentPath))await loadDirectory();
}

// ═══════════════════════════════════════════════
//  KEYBOARD
// ═══════════════════════════════════════════════
function initKeyboard(){
    document.addEventListener('keydown',e=>{
        const uploadModal=document.getElementById('modal-upload');
        if(uploadModal.classList.contains('open')){
            if(e.key==='Escape'){e.preventDefault();uploadModal.classList.remove('open');}
            return;
        }
        const tag=document.activeElement.tagName.toLowerCase();
        if(tag==='input'||tag==='textarea'||tag==='button')return;
        if(e.altKey){if(e.key==='ArrowLeft'){e.preventDefault();document.getElementById('btn-back').click();}if(e.key==='ArrowRight'){e.preventDefault();document.getElementById('btn-forward').click();}if(e.key==='ArrowUp'){e.preventDefault();document.getElementById('btn-up').click();}return;}
        if(e.ctrlKey||e.metaKey){
            if(e.key==='x'){e.preventDefault();cutSelected();}if(e.key==='c'){e.preventDefault();copySelected();}
            if(e.key==='v'){e.preventDefault();pasteClipboard();}if(e.key==='z'){e.preventDefault();performUndo();}
            if(e.key==='y'){e.preventDefault();performRedo();}if(e.key==='r'){e.preventDefault();loadDirectory();}
            return;
        }
        if(e.key==='F2'&&selectedItem){e.preventDefault();startRename(selectedItem);}
        if(e.key==='Delete'&&selectedItem){e.preventDefault();deleteSelected();}
        if(e.key==='Enter'&&selectedItem){e.preventDefault();openItem(selectedItem);}
        if(e.key==='Escape')clearSelection();
        if(e.key==='Backspace'&&!selectedItem){e.preventDefault();document.getElementById('btn-back').click();}
    });
}

// ═══════════════════════════════════════════════
//  UTILS
// ═══════════════════════════════════════════════
async function api(url,body){try{const r=await fetch(url,{method:'POST',headers:getAuthHeaders(),body:JSON.stringify(body)});return await r.json();}catch(e){console.error('[API]',url,e.message);return null;}}
function fmtSize(b){if(!b)return'0 B';const k=1024,u=['B','KB','MB','GB'];const i=Math.floor(Math.log(b)/Math.log(k));return(b/Math.pow(k,i)).toFixed(1)+' '+u[i];}
function fmtDate(ts){if(!ts)return'—';const d=new Date(ts*1000);return d.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'})+' '+d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function showToast(msg,type=''){const t=document.getElementById('toast');t.textContent=msg;t.className='xtoast xshow'+(type?' '+type:'');clearTimeout(t._t);t._t=setTimeout(()=>{t.className='xtoast';},2800);}
