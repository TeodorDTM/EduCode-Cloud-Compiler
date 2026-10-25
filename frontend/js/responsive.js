/* Adapt the app canvas to the visual viewport (browser chrome / on-screen keyboard). */
(function () {
    'use strict';
    let frame;
    const viewportHeights = new Map();
    const updateHeight = () => {
        const viewport=window.visualViewport;
        if (viewport && Math.abs(viewport.scale-1)>=0.01) return;
        const height=`${Math.round(viewport?.height || innerHeight)}px`;
        const root=document.documentElement;
        const orientation=screen.orientation?.type?.split('-')[0] || (innerWidth>innerHeight?'landscape':'portrait');
        const available=viewport?.height || innerHeight;
        const baseline=Math.max(viewportHeights.get(orientation)||0,available,innerHeight);
        viewportHeights.set(orientation,baseline);
        const editing=!!document.activeElement?.matches('input,textarea,[contenteditable="true"]');
        const keyboard=editing && baseline-available>120 && matchMedia('(pointer:coarse)').matches;
        const offset=`${Math.round(viewport?.offsetTop || 0)}px`;
        const changed=root.style.getPropertyValue('--app-height')!==height || root.style.getPropertyValue('--app-offset-top')!==offset || document.body.classList.contains('keyboard-open')!==keyboard;
        if(!changed)return;
        document.body.classList.toggle('keyboard-open',keyboard);
        root.style.setProperty('--app-offset-top',offset);
        document.documentElement.style.setProperty('--app-height',height);
        cancelAnimationFrame(frame);
        frame=requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));
    };
    updateHeight();
    window.visualViewport?.addEventListener('resize',updateHeight);
    window.visualViewport?.addEventListener('scroll',updateHeight);
    window.addEventListener('resize',updateHeight);
    document.addEventListener('focusin',updateHeight);
    document.addEventListener('focusout',()=>setTimeout(updateHeight,0));
    const compact=matchMedia('(max-width:700px), (max-width:1000px) and (max-height:500px)');
    const terminalHost=document.getElementById('pane-terminal') || document.querySelector('.terminal-window');
    if(terminalHost) {
        const keys=document.createElement('div');keys.className='terminal-touchkeys';keys.setAttribute('role','group');keys.setAttribute('aria-label','Terminal keyboard shortcuts');
        for(const [label,data,name] of [['Tab','\t','Tab completion'],['Esc','\u001b','Escape'],['Ctrl+C','\u0003','Interrupt command'],['↑','\u001b[A','Previous command'],['↓','\u001b[B','Next command']]) {
            const button=document.createElement('button');button.type='button';button.textContent=label;button.setAttribute('aria-label',name);
            button.addEventListener('pointerdown',event=>event.preventDefault());
            button.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('educode-terminal-key',{detail:data})));
            keys.append(button);
        }
        terminalHost.append(keys);
    }
    const center=document.querySelector('.ws-center');
    if (!center) return;
    const bar=document.createElement('div'); bar.className='ws-mobile-views'; bar.setAttribute('role','group'); bar.setAttribute('aria-label','Workspace view');
    let view='editor';
    const apply=() => {
        document.body.dataset.mobileView=view;
        bar.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.view===view)));
        requestAnimationFrame(()=>{window.editor?.layout(); window.dispatchEvent(new Event('resize'));});
    };
    for (const [key,label] of [['editor','Editor'],['terminal','Terminal'],['output','Output']]) {
        const button=document.createElement('button'); button.type='button'; button.dataset.view=key; button.textContent=label;
        button.addEventListener('click',()=>{
            view=key;
            if(key!=='editor')document.getElementById('ptab-'+key)?.click();
            apply();
        });
        bar.append(button);
    }
    center.prepend(bar);
    document.querySelectorAll('.ws-panel-tab').forEach(button=>button.addEventListener('click',()=>{
        if(compact.matches) {view=button.id==='ptab-output'?'output':'terminal';apply();}
    }));
    document.getElementById('btn-panel-toggle')?.addEventListener('click',()=>{if(compact.matches){view='editor';apply();}});
    compact.addEventListener('change',apply);
    apply();
}());
