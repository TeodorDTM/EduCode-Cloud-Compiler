'use strict';

const {isDeepStrictEqual: same} = require('node:util');
const fullId = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const account = value => (typeof value === 'string' || Number.isSafeInteger(value)) &&
    /^[1-9]\d{0,31}$/.test(value);
const empty = value => value == null || same(value, []) || same(value, {});
const noOverrides = value => value === null || same(value, []);
const single = value => Array.isArray(value) && value.length === 1 ? value[0] : null;
const memory = 512 * 1024 ** 2;
const home = '/home/student';

// The host verifier obtains these bindings from root-private state, never from
// container labels. Only the original plan is immutable across live upgrades.
function validProof(p, student) {
    return p?.v === 1 && p.verified === true && !Object.hasOwn(p,'failure') && p.student === student &&
        fullId(p.container) && fullId(p.network) &&
        typeof p.image === 'string' && /^sha256:[a-f0-9]{64}$/.test(p.image) &&
        typeof p.instance === 'string' && /^[a-f0-9]{32}$/.test(p.instance) &&
        typeof p.root === 'string' && /^(\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)+$/.test(p.root) &&
        ['free','plus','pro'].includes(p.initialPlan) &&
        Number.isSafeInteger(p.sys) && p.sys > 0;
}

function failedChecks(info, net, p) {
    const h = info?.HostConfig || {}, c = info?.Config || {}, s = info?.State || {};
    const running = p.status === 'running';
    const name = 'educode-user-' + p.student;
    const source = p.root + '/students/' + p.student + '/home';
    const requested = single(h.Mounts), actual = single(info?.Mounts);
    const belongs = labels => labels?.['educode.student'] === p.student &&
        labels['educode.managed'] === 'true' && labels['educode.instance'] === p.instance;
    const networks = info?.NetworkSettings?.Networks, endpoint = networks?.[name];
    const members = net?.Containers;
    const limits = single(h.Ulimits);
    const checks = {
        identity: info?.Id === p.container && info?.Name === '/edu_' + p.student &&
            info.Image === p.image && belongs(c.Labels) && c.Labels['educode.plan'] === p.initialPlan,
        state: s.Status === p.status && s.Running === running && s.Paused === false &&
            s.Restarting === false && s.Dead === false && s.Pid === p.pid && s.StartedAt === p.started &&
            typeof s.StartedAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(s.StartedAt) &&
            Number.isFinite(Date.parse(s.StartedAt)) &&
            (running ? Number.isSafeInteger(s.Pid) && s.Pid > 0 && !s.StartedAt.startsWith('0001-') :
                ['created','exited'].includes(p.status) && s.Pid === 0),
        sentry: p.sentry === running,
        runtime: h.Runtime === 'runsc',
        privilege: h.Privileged === false && c.User === 'student',
        init: info?.Path === '/educode-init' && noOverrides(info.Args) &&
            same(c.Cmd,['/educode-init']) && empty(c.Entrypoint) && !c.Healthcheck && !h.Init,
        lifecycle: h.AutoRemove === false && h.RestartPolicy?.Name === 'no' &&
            h.RestartPolicy.MaximumRetryCount === 0 && h.LogConfig?.Type === 'none',
        // student.py uses Docker's default capability set, no --cap-add or
        // --cap-drop. Reject overrides in either direction, including ALL.
        capabilities: noOverrides(h.CapAdd) && noOverrides(h.CapDrop),
        security: noOverrides(h.SecurityOpt) && info?.AppArmorProfile !== 'unconfined' &&
            !h.OomKillDisable && empty(h.Sysctls) && empty(h.Annotations),
        namespaces: h.IpcMode === 'private' && ['PidMode','UTSMode','UsernsMode','CgroupnsMode'].every(key =>
            h[key] === '' || h[key] === 'private'),
        devices: empty(h.Devices) && empty(h.DeviceCgroupRules) && empty(h.DeviceRequests),
        mounts: empty(h.Binds) && empty(h.Tmpfs) && empty(h.VolumesFrom) && empty(c.Volumes) &&
            requested?.Type === 'bind' && requested.Source === source && requested.Target === home &&
            !requested.ReadOnly && requested.BindOptions?.Propagation === 'rprivate' &&
            !requested.BindOptions.CreateMountpoint && actual?.Type === 'bind' &&
            actual.Source === source && actual.Destination === home && actual.RW === true &&
            actual.Propagation === 'rprivate',
        ports: h.PublishAllPorts === false && empty(h.PortBindings) && empty(info?.NetworkSettings?.Ports),
        network: h.NetworkMode === name && !c.NetworkDisabled && empty(h.Links) &&
            empty(h.Dns) && empty(h.DnsSearch) && empty(h.DnsOptions) && empty(h.ExtraHosts) &&
            endpoint != null && same(Object.keys(networks),[name]) &&
            (endpoint.NetworkID === p.network || (!running && endpoint.NetworkID === '')),
        bridge: net?.Name === name && net.Id === p.network && belongs(net.Labels) &&
            net.Driver === 'bridge' && net.Internal === false && net.EnableIPv6 === false &&
            net.Options?.['com.docker.network.bridge.enable_icc'] === 'false',
        peers: running ? fullId(endpoint?.EndpointID) && same(Object.keys(members || {}),[p.container]) &&
            members[p.container]?.EndpointID === endpoint.EndpointID : members === null || same(members,{}),
        cpu: h.CpuQuota === 50000 && h.CpuPeriod === 100000 && !h.NanoCpus,
        memory: h.Memory === memory && h.MemorySwap === memory,
        pids: h.PidsLimit === 256,
        nofile: limits?.Name === 'nofile' && limits.Hard === 1024 && limits.Soft === 1024,
        storage: same(h.StorageOpt,{size:String(p.sys)})
    };
    return Object.keys(checks).filter(key => !checks[key]);
}

module.exports = {account,fullId,validProof,failedChecks};
