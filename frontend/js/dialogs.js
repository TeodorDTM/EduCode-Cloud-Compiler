/* Native dialog supplies focus containment/inert background; content and controls are custom. */
(function () {
    'use strict';
    let queue = Promise.resolve();
    function open(options) {
        return new Promise(resolve => {
            const previous = document.activeElement;
            const dialog = document.createElement('dialog'); dialog.className = 'edu-dialog';
            const heading = document.createElement('h2'); heading.id = 'edu-dialog-title'; heading.textContent = options.title || 'Confirm action';
            const message = document.createElement('p'); message.id = 'edu-dialog-message'; message.textContent = options.message || '';
            dialog.setAttribute('aria-labelledby', heading.id); dialog.setAttribute('aria-describedby',message.id);
            const actions = document.createElement('div'); actions.className = 'edu-dialog-actions';
            const cancel = document.createElement('button'); cancel.type='button'; cancel.textContent=options.cancelLabel||'Cancel';
            const accept = document.createElement('button'); accept.type='button'; accept.textContent=options.confirmLabel || 'Confirm'; accept.className=options.danger ? 'danger' : 'primary';
            if (!options.notice) actions.append(cancel);
            actions.append(accept); dialog.append(heading,message,actions); document.body.append(dialog);
            let result = false;
            cancel.onclick = () => dialog.close();
            accept.onclick = () => { result=true; dialog.close(); };
            dialog.addEventListener('close', () => {dialog.remove(); if(previous?.isConnected) previous.focus(); resolve(result);}, {once:true});
            dialog.showModal(); (options.notice ? accept : cancel).focus();
        });
    }
    function request(options) { const next=queue.then(() => open(options)); queue=next.catch(() => {}); return next; }
    window.EduDialog={confirm:request, alert:message => request({title:'EduCode',message,confirmLabel:'OK',notice:true})};
}());
