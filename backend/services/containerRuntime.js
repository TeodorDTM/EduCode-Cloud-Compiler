'use strict';
const Docker = require('dockerode');
const {isDeepStrictEqual:same} = require('node:util');
const {finished} = require('node:stream/promises');
const {isIPv4} = require('node:net');
const {account,fullId,validProof,failedChecks} = require('./sandboxPolicy');
const {isDeleting,removeAccountContainers} = require('./accountDeletion');

const MESSAGE = 'Mediul de lucru nu a putut fi verificat.';
class SandboxError extends Error {
    constructor() {super(MESSAGE);this.code='SANDBOX_UNVERIFIED';}
}

function deadline(ms) {
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),ms);
    const signal = controller.signal;
    const timeout = new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new SandboxError()),{once:true}));
    return {signal, wait:request=>Promise.race([request,timeout]), clear:()=>clearTimeout(timer)};
}

const hostFailures = new Set(['storage','runtime','metadata','provision','quota','egress',
    'cgroup','sentry','init','inspect','timeout','legacy','host']);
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
    const streams = new WeakMap();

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
    // exec. No caller receives a Dockerode handle or reusable authorization.
    async function ensureSandboxVerified(owner, operation, request = {}) {
        const student = account(owner) ? String(owner) : null;
        const d = deadline(timeoutMs);
        const abortSignal = d.signal;
        let lease, container = null, stage = 'owner', failed = [], result = 'deny', stop;
        function current() {
            if (abortSignal.aborted || lease?.closed || isDeleting(student)) throw new SandboxError();
        }
        try {
            if (!student) throw new SandboxError();
            current();
            stage = 'host';
            const action = operation === 'open' && request.expected == null ? 'prepare' :
                operation === 'live' ? 'live' : 'check';
            lease = await d.wait(host.acquire(action,student,abortSignal));
            const p = lease.proof;
            if (p?.student === student && fullId(p.container)) container = p.container;
            if (!validProof(p,student)) {
                if (hostFailures.has(p?.failure)) stage = p.failure;
                throw new SandboxError();
            }
            stage = 'binding';
            if (request.expected != null && request.expected !== container) throw new SandboxError();
            const target = docker.getContainer(container);
            const network = docker.getNetwork(p.network);
            async function inspect() {
                current();
                stage = 'inspect';
                const [info,net] = await d.wait(Promise.all([target.inspect({abortSignal}), network.inspect()]));
                failed = failedChecks(info,net,p);
                if (failed.length) throw new SandboxError();
                current();
                return [info.HostConfig,info.Config,info.RestartCount,info.NetworkSettings.Networks];
            }
            const before = await inspect();
            async function recheck() {
                const after = await inspect();
                stage = 'changed';
                if (!same(before,after)) throw new SandboxError();
                current();
            }
            let response;
            if (p.status !== 'running') {
                stage = 'not_running';
                if (operation !== 'open') throw new SandboxError();
                await recheck();
                stage = 'start';
                await d.wait(target.start({abortSignal}));
                response = {container,started:true};
            } else if (operation === 'open') {
                response = {container,started:false};
            } else if (operation === 'attach') {
                stage = 'terminal_generation';
                if (!same(streams.get(request.stream),generation(p)) || request.stream.destroyed) throw new SandboxError();
            } else if (operation === 'exec' || operation === 'live') {
                if (operation === 'live') {
                    stage = 'dns';
                    request.spec = dnsSpec(p);
                }
                stage = 'exec_create';
                const {Cmd,WorkingDir,Env,AttachStdin,AttachStdout,AttachStderr,Tty} = request.spec;
                const exec = await d.wait(target.exec({User:'student',Cmd,WorkingDir,Env,AttachStdin,
                    AttachStdout,AttachStderr,Tty,Privileged:false,abortSignal}));
                stage = 'exec_binding';
                if (!fullId(exec?.id)) throw new SandboxError();
                const pending = await d.wait(exec.inspect({abortSignal}));
                if (pending?.ID !== exec.id || pending.ContainerID !== container || pending.Running !== false)
                    throw new SandboxError();
                // Docker creates and starts execs separately. Check the same
                // generation and effective profile again at the actual launch.
                await recheck();
                stage = 'exec_start';
                const stream = await d.wait(exec.start({...request.options,abortSignal}));
                if (typeof stream?.on !== 'function' || stream.destroyed) throw new SandboxError();
                if (operation === 'live') {
                    stage = 'dns';
                    try {
                        stream.resume();
                        await d.wait(finished(stream,{writable:false}));
                        const status = await d.wait(exec.inspect({abortSignal}));
                        if (status?.ID !== exec.id || status.ContainerID !== container ||
                            status.Running !== false || ![0,10].includes(status.ExitCode)) throw new SandboxError();
                    } finally {stream.destroy();}
                    result = 'allow';
                    return;
                }
                streams.set(stream,generation(p));
                response = {stream,inspect:async()=>{
                    const check = deadline(timeoutMs);
                    try {
                        const status = await check.wait(exec.inspect({abortSignal:check.signal}));
                        if (status?.ID !== exec.id || status.ContainerID !== container ||
                            status.Running !== false || !Number.isInteger(status.ExitCode)) throw new SandboxError();
                        return {ExitCode:status.ExitCode};
                    } catch {throw new SandboxError();}
                    finally {check.clear();}
                }};
            } else throw new SandboxError();
            result = 'allow';
            return response;
        } catch {
            if (!failed.length) failed = [abortSignal.aborted ? 'timeout' : stage];
            // After a cold start we already know exactly which ID we started.
            // A replacement in the second response must not redirect cleanup.
            if (operation === 'live') container = request.expected;
            if (!container && student && stage !== 'owner') container = await stopTarget(student);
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
        async open(owner,expected) {
            const {container,started} = await ensureSandboxVerified(owner,'open',{expected});
            if (started) await ensureSandboxVerified(owner,'live',{expected:container});
            return container;
        },
        run:(owner,spec,options={},expected)=>ensureSandboxVerified(owner,'exec',{spec,options,expected}),
        reattach:(owner,stream)=>ensureSandboxVerified(owner,'attach',{stream}),
        demux:(...args)=>docker.modem.demuxStream(...args),
        async remove(owner) {
            if (!account(owner) || !isDeleting(owner)) throw new SandboxError();
            const d = deadline(timeoutMs);
            let lease;
            try {
                lease = await d.wait(host.acquire('delete',String(owner),d.signal));
                const p = lease.proof;
                if (p?.student !== String(owner) || p.v !== 1) throw new SandboxError();
                if (p.deleted === true) return true;
                if (p.legacy !== true) throw new SandboxError();
                return await removeAccountContainers(docker,owner);
            } finally {lease?.release();d.clear();}
        }
    };
}

const docker = new Docker({host:null,socketPath:'/var/run/docker.sock',protocol:'http',connectionTimeout:3000});
const runtime = createRuntime(docker,require('./sandboxHost'),row=>console.info(JSON.stringify(row)));
module.exports = {runtime,createRuntime,SandboxError,MESSAGE};
