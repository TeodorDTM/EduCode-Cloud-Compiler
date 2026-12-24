'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
const scope=new AsyncLocalStorage();
function authorized(security,user,fn) {
    return scope.run({...scope.getStore(),authorize:owner=>String(owner)===String(user.userId) &&
        security.active(user.userId,user.sessionId)},fn);
}
function monitor(security) {
    const pending=new Map();
    function cancel(match) {
        for(const [controller,user] of pending)if(user && match(user))controller.abort('REVOKED');
    }
    security.events.on('revoke',id=>cancel(user=>user.userId===id));
    security.events.on('session-revoke',id=>cancel(user=>user.sessionId===id));
    return (req,res,next)=>httpScope(req,res,()=>authorized(security,req.user,next),pending);
}
function httpScope(req,res,next,pending) {
    const controller=new AbortController();
    pending?.set(controller,req.user);
    res.once('close',()=>{pending?.delete(controller);if (!res.writableFinished)controller.abort('DISCONNECTED');});
    scope.run({signal:controller.signal},next);
}
function interactive(control,socket,fn) {
    const controller=new AbortController();
    control.abort=reason=>controller.abort(reason);
    return scope.run({...scope.getStore(),signal:controller.signal,onState:status=>socket.emit('run-state',status)},fn);
}
module.exports={unscoped:fn=>scope.exit(fn),authorized,monitor,httpScope,interactive,current:()=>scope.getStore()};
