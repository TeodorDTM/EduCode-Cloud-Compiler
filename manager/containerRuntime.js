'use strict';
const {isDeepStrictEqual:same} = require('node:util');
const {finished} = require('node:stream/promises');
const {isIPv4} = require('node:net');
const {account,fullId,validProof,failedChecks} = require('./sandboxPolicy');
const {SandboxError} = require('../shared/protocol');

function deadline(ms, parent) {
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),ms);
    const signal = parent ? AbortSignal.any([controller.signal,parent]) : controller.signal;
    let fail;
    const timeout = new Promise((_,reject)=>{fail=()=>reject(new SandboxError());});
    signal.addEventListener('abort',fail,{once:true});
    return {
        signal,
        wait:request=>Promise.race([request,timeout]),
        clear(){clearTimeout(timer);signal.removeEventListener('abort',fail);}
    };
}

const hostFailures = new Set(['storage','runtime','metadata','provision','quota','egress',
    'cgroup','sentry','init','inspect','identity','timeout','legacy','host']);
const generation = p => [p.container,p.instance,p.network,p.pid,p.started];

// Reuse the operator's DNS initializer only after the live check. Its output
// is discarded and can never serve as evidence of isolation or filtering.
function dnsSpec(p) {
    if (!Array.isArray(p.dns) || !p.dns.length || p.dns.length > 3 || !p.dns.every(isIPv4) ||
        typeof p.dnsScript !== 'string' || !p.dnsScript || p.dnsScript.length > 4096) throw new SandboxError();
    return {Cmd:['sudo','-n','python3','-ISB','-c',p.dnsScript,'/etc/resolv.conf',...p.dns],
        WorkingDir:'/',AttachStdout:true,AttachStderr:true};
}

function createRuntime(docker,host,audit,timeoutMs = 10000) {
    const workers=require('./workers').createWorkers(docker,audit);
    const streams = new WeakMap(), runningWorkers=new WeakMap();
    const deleting = new Set();

    // On verifier outage, resolve for emergency stop only. Never use a
    // name-based lookup to authorize a start, an exec, or terminal reattachment.
    async function stopTarget(student) {
        const d = deadline(1000);
        try {
            const name = 'edu_' + student;
            const info = await d.wait(docker.getContainer(name).inspect({abortSignal:d.signal}));
            const labels = info?.Config?.Labels;
            if (info?.Name === '/' + name && fullId(info.Id) &&
                labels?.['educode.student'] === student && labels['educode.managed'] === 'true' &&
                /^[0-9a-f]{32}$/.test(labels['educode.instance'])) return info.Id;
        } catch { /* No reliably identified target. */ }
        finally {d.clear();}
        return null;
    }

    async function quarantine(id) {
        const d = deadline(1500);
        try {
            await d.wait(docker.getContainer(id).stop({t:0,abortSignal:d.signal}));
            return 'stopped';
        } catch (e) {return e.statusCode === 304 ? 'already_stopped' : 'stop_failed';}
        finally {d.clear();}
    }

    // Only this function has the authority to start a container or launch an
    // exec. No caller receives a daemon handle or reusable authorization.
    async function ensureSandboxVerified(owner, operation, request = {}) {
        const student = account(owner) ? String(owner) : null;
        const d = deadline(timeoutMs,request.signal);
        const abortSignal = d.signal;
        let worker, workerPhase=false, lease, container = null, stage = 'owner', failed = [], result = 'deny', stop;
        function current() {
            if (abortSignal.aborted || lease?.closed || deleting.has(student)) throw new SandboxError();
        }
        try {
            if (!student) throw new SandboxError();
            current();
            stage = 'host';
            const action = operation === 'open' && request.expected == null ? 'prepare' :
                operation === 'live' ? 'live' : 'check';
            lease = await d.wait(host.acquire(action,student,abortSignal));
            const p = lease.proof;
            if (!validProof(p,student)) {
                if (hostFailures.has(p?.failure)) stage = p.failure;
                throw new SandboxError();
            }
            container = p.container;
            const target = docker.getContainer(container);
            const network = docker.getNetwork(p.network);
            let matched=false;
            async function inspect() {
                current();
                stage = 'inspect';
                const [info,net] = await d.wait(Promise.all([target.inspect({abortSignal}), network.inspect({abortSignal})]));
                failed = failedChecks(info,net,p);
                // Never direct emergency cleanup at a resource shown to be
                // foreign. The name lookup independently checks owner labels.
                if (info && failed.includes('identity') && (!matched || info.Id===container)) container = null;
                if (!failed.includes('identity')) matched=true;
                if (failed.length) throw new SandboxError();
                current();
                return [info.HostConfig,info.Config,info.RestartCount,info.NetworkSettings.Networks];
            }
            // Don't inspect a replacement supplied by a second, inconsistent
            // post-start proof. Cleanup must stay pinned to the original.
            if (operation==='live' && request.expected!==container) {
                stage='binding';
                throw new SandboxError();
            }
            const before = await inspect();
            stage='binding';
            if (request.expected!=null && request.expected!==container) throw new SandboxError();
            async function recheck() {
                const after = await inspect();
                stage = 'changed';
                if (!same(before,after)) throw new SandboxError();
                current();
            }
            async function boot(item) {
                current();
                await d.wait(item.start({abortSignal}));
            }
            let response;
            if (p.status !== 'running') {
                stage = 'not_running';
                if (operation !== 'open') throw new SandboxError();
                await recheck();
                stage = 'start';
                await boot(target);
                response = {container,started:true};
            } else if (operation === 'open') {
                response = {container,started:false};
            } else if (operation === 'verify') {
                await recheck();
                response=container;
            } else if (operation === 'attach') {
                const existing=runningWorkers.get(request.stream);
                if(existing){
                    stage='worker_resume';
                    workerPhase=true;
                    await d.wait(existing.revalidate(lease,abortSignal));
                    await recheck();
                }
                stage = 'terminal_generation';
                if (!same(streams.get(request.stream),generation(p)) || request.stream.destroyed) throw new SandboxError();
            } else if (operation === 'exec' || operation === 'live') {
                if (operation === 'live') {
                    stage = 'dns';
                    request.spec = dnsSpec(p);
                }
                if (request.options?.tier && p.activePlan!==request.options.tier) {
                    workerPhase=true;
                    throw new SandboxError('BUSY');
                }
                if (request.options?.worker) {
                    workerPhase=true;
                    stage='worker_create';
                    worker=await d.wait(workers.allocate(p,request.options.worker,request.options.id,abortSignal));
                    stage='worker_verify';
                    await d.wait(worker.verify(lease,false));
                    await recheck();
                    stage='worker_verify';
                    await d.wait(worker.verify(lease,false,true));
                    stage='worker_start';
                    await boot(worker.target);
                    await d.wait(worker.verify(lease,true));
                    current();
                }
                const destination=worker?.id??container;
                stage = 'exec_create';
                const {Cmd,WorkingDir,Env,AttachStdin,AttachStdout,AttachStderr,Tty} = request.spec;
                const exec = await d.wait((worker?.target??target).exec({User:'student',Cmd,WorkingDir,Env,AttachStdin,
                    AttachStdout,AttachStderr,Tty,Privileged:false,abortSignal}));
                stage = 'exec_binding';
                if (!fullId(exec?.id)) throw new SandboxError();
                const pending = await d.wait(exec.inspect({abortSignal}));
                if (pending?.ID !== exec.id || pending.ContainerID !== destination || pending.Running !== false)
                    throw new SandboxError();
                // Docker creates and starts execs separately. Check the same
                // generation and effective profile again at the actual launch.
                await recheck();
                stage='worker_verify';
                if (worker) await d.wait(worker.verify(lease,true,true));
                current();
                if(request.options?.beforeStart){
                    await d.wait(request.options.beforeStart(p));
                    current();
                    await recheck();
                }
                stage = 'exec_start';
                const stream = await d.wait(exec.start({abortSignal}));
                if (typeof stream?.on !== 'function' || stream.destroyed) throw new SandboxError();
                if (operation === 'live') {
                    stage = 'dns';
                    try {
                        let bytes=0;
                        stream.on('data',chunk=>{
                            bytes+=chunk.length;
                            if (bytes>65536) stream.destroy(new SandboxError());
                        });
                        stream.resume();
                        await d.wait(finished(stream,{writable:false}));
                        const status = await d.wait(exec.inspect({abortSignal}));
                        if (status?.ID !== exec.id || status.ContainerID !== destination ||
                            status.Running !== false || ![0,10].includes(status.ExitCode)) throw new SandboxError();
                    } finally {stream.destroy();}
                    result = 'allow';
                    return;
                }
                streams.set(stream,generation(p));
                if(worker)runningWorkers.set(stream,worker);
                async function inspectExit(poll=false) {
                    const check=deadline(poll?1200:timeoutMs,request.signal);
                    try {
                        const status=await check.wait(exec.inspect({abortSignal:check.signal}));
                        if (status?.ID!==exec.id || status.ContainerID!==destination) throw new SandboxError();
                        if (poll && status.Running===true) return null;
                        if (status.Running!==false || !Number.isInteger(status.ExitCode)) throw new SandboxError();
                        return {ExitCode:status.ExitCode};
                    } catch {throw new SandboxError();}
                    finally {check.clear();}
                }
                response = {stream,binding:container,cleanup:worker?.close,inspect:()=>inspectExit(),
                    resize:Tty && ((cols,rows)=>exec.resize(cols,rows,AbortSignal.timeout(1500))),
                    freeze:worker && (()=>workers.freeze(p,worker.id)),
                    pollExit:request.options?.worker?.kind==='run'?()=>inspectExit(true):undefined,
                    alive:(worker || Tty && request.options?.beforeStart) && (async()=>{
                        const check=deadline(1200);
                        try {
                            const info=await check.wait(target.inspect({abortSignal:check.signal}));
                            return info.Id===container && info.State.Running===true && info.State.Pid===p.pid &&
                                info.State.StartedAt===p.started && (!worker || await check.wait(worker.alive(check.signal)));
                        } catch {return false;}
                        finally {check.clear();}
                    })};
            } else throw new SandboxError();
            result = 'allow';
            return response;
        } catch (error) {
            if (workerPhase || (request.options?.worker && request.signal?.aborted)) {
                if (!failed.length) failed=[stage];
                lease?.release();
                if (container && (stage==='changed' || stage==='inspect') && !failed.includes('identity') &&
                    !request.signal?.aborted) await quarantine(container);
                if (worker) {
                    try {await worker.close();stop='worker_removed';}
                    catch {stop='stop_failed';throw new SandboxError('CLEANUP_FAILED');}
                }
                throw error instanceof SandboxError ? error : new SandboxError();
            }
            if (!failed.length) failed = [abortSignal.aborted ? 'timeout' : stage];
            // After a cold start we already know exactly which ID we started.
            // A replacement in the second response must not redirect cleanup.
            if (operation === 'live' && !failed.includes('identity')) container = request.expected;
            if (!container && student && stage !== 'owner' && !failed.includes('identity')) container = await stopTarget(student);
            if (container) stop = await quarantine(container);
            else stop = 'unidentified';
            throw new SandboxError();
        } finally {
            d.clear();
            lease?.release();
            audit({event:'sandbox_verification',timestamp:new Date().toISOString(),student,container,
                operation,result,failedChecks:failed,stop});
        }
    }

    return {
        workers,
        async recoverable({student,binding}) {
            // Never resume an unverified paused sandbox after a manager crash.
            const d=deadline(1500);
            try {
                const info=await d.wait(docker.getContainer(binding).inspect({abortSignal:d.signal}));
                if(info.Id!==binding || info.Config.Labels['educode.student']!==student ||
                    info.Config.Labels['educode.managed']!=='true' || info.Name!=='/edu_'+student)throw new SandboxError();
                if(info.State.Paused) {
                    if(await quarantine(binding)==='stop_failed')throw new SandboxError('CLEANUP_FAILED');
                    return false;
                }
                return info.State.Running===true;
            } finally {d.clear();}
        },
        async tier(student,signal) {
            if (!account(student) || deleting.has(student) || signal.aborted) throw new SandboxError();
            const d=deadline(timeoutMs,signal);
            let lease;
            try {
                lease=await d.wait(host.acquire('plan',student,d.signal));
                const p=lease.proof;
                if (p?.v!==1 || p.student!==student || p.failure || !['free','plus','pro'].includes(p.activePlan))
                    throw new SandboxError();
                return p.activePlan;
            } catch {throw new SandboxError();}
            finally {lease?.release();d.clear();}
        },
        async open(owner,expected,signal) {
            const {container,started} = await ensureSandboxVerified(owner,'open',{expected,signal});
            if (started) await ensureSandboxVerified(owner,'live',{expected:container,signal});
            return container;
        },
        verify:(owner,expected,signal)=>ensureSandboxVerified(owner,'verify',{expected,signal}),
        async reapShell({binding,student,instance,started}) {
            const target=docker.getContainer(binding);
            const inspect=()=>target.inspect({abortSignal:AbortSignal.timeout(1500)});
            const matches=info=>info.Id===binding && info.Name==='/edu_'+student &&
                info.Config.Labels['educode.student']===student && info.Config.Labels['educode.managed']==='true' &&
                info.Config.Labels['educode.instance']===instance && info.HostConfig.Runtime==='runsc';
            try {
                const info=await inspect();
                if(!matches(info))throw new SandboxError();
                if(info.State.StartedAt!==started || !info.State.Running)return;
                if(await quarantine(binding)==='stop_failed')throw new SandboxError();
                const after=await inspect();
                if(!matches(after) || after.State.Running)throw new SandboxError();
                return true;
            } catch(error) {
                if(error.statusCode!==404)throw new SandboxError('CLEANUP_FAILED');
            }
        },
        run:(owner,spec,options={},expected,signal)=>ensureSandboxVerified(owner,'exec',{spec,options,expected,signal}),
        reattach:(owner,stream,signal)=>ensureSandboxVerified(owner,'attach',{stream,signal}),
        async lifecycle(action,student,signal) {
            if(!require('../shared/lifecycle').includes(action) || !account(student) ||
                deleting.has(student) || signal?.aborted)throw new SandboxError();
            deleting.add(student);
            const d=deadline(16000,signal);
            let lease;
            try {
                lease=await d.wait(host.acquire(action,student,d.signal));
                if(!same(lease.proof,{v:1,student,action}))throw new SandboxError();
                return true;
            } catch {throw new SandboxError('CLEANUP_FAILED');}
            finally {lease?.release();d.clear();deleting.delete(student);}
        },
        async remove(owner,signal) {
            const student=String(owner);
            if (!account(owner) || deleting.has(student) || signal?.aborted) throw new SandboxError();
            deleting.add(student);
            const d=deadline(timeoutMs,signal);
            let lease;
            try {
                lease=await d.wait(host.acquire('delete',student,d.signal));
                const p=lease.proof;
                if (p?.student!==student || p.v!==1 || p.deleted!==true ||
                    Object.hasOwn(p,'failure') || Object.hasOwn(p,'legacy')) throw new SandboxError();
                return true;
            } catch {throw new SandboxError();}
            finally {lease?.release();d.clear();deleting.delete(student);}
        }
    };
}

module.exports={createRuntime};
