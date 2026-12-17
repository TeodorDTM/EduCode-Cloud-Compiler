const { test } = require('node:test');
const assert = require('node:assert/strict');
const { failedChecks } = require('../backend/services/sandboxPolicy');
const { fixture } = require('./sandbox-fixture.cjs');

async function violations(mutate) {
    const {info, network, mocks} = fixture();
    const {proof} = await mocks.acquire('live', '7');
    mutate(info);
    return failedChecks(info, network, proof);
}

test('accepts the configured isolated sandbox', async () => {
    assert.deepEqual(await violations(() => {}), []);
});
for (const [field,value] of Object.entries({
    Privileged:true,SecurityOpt:['no-new-privileges:true'],CapAdd:['SYS_ADMIN'],
    NetworkMode:'host',PidMode:'host',IpcMode:'container:other',UsernsMode:'host',
    Binds:['/:/host'],VolumesFrom:['other'],Mounts:[{Type:'bind',Source:'/var/run/docker.sock'}],
    Devices:[{PathOnHost:'/dev/sda'}],DeviceRequests:[{}],DeviceCgroupRules:['a *:* rwm'],
    Memory:0,MemorySwap:-1,PidsLimit:-1,CpuQuota:-1,CpuPeriod:1000
})) test(`rejects unsafe ${field}`, async () => {
    const failures = await violations(info => { info.HostConfig[field] = value; });
    assert.ok(failures.length > 0, field);
});
test('rejects effective mounts, root and disabled syscall filtering', async () => {
    for (const mutate of [i=>i.Mounts=[{Type:'volume'}], i=>i.Config.User='root',
        i=>i.HostConfig.SecurityOpt=['seccomp=unconfined']]) {
        assert.ok((await violations(mutate)).length > 0);
    }
});
