'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
const scope=new AsyncLocalStorage();
function httpScope(req,res,next) {
    const controller=new AbortController();
    res.once('close',()=>{if (!res.writableFinished)controller.abort('DISCONNECTED');});
    scope.run({signal:controller.signal},next);
}
function interactive(control,socket,fn) {
    const controller=new AbortController();
    control.abort=reason=>controller.abort(reason);
    return scope.run({signal:controller.signal,onState:status=>socket.emit('run-state',status)},fn);
}
module.exports={httpScope,interactive,current:()=>scope.getStore()};
