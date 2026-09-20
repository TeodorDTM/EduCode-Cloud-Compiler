'use strict';

// Validate effective Docker settings, rather than trusting a container's name.
function assertSandboxPolicy(info, userId) {
    const host = info?.HostConfig || {};
    const config = info?.Config || {};
    const opts = host.SecurityOpt || [];
    const mounts = info.Mounts || [];
    const requestedMounts = host.Mounts || [];
    const owner = info.Config?.Labels?.['educode.owner'];
    const managedHome = info.Config?.Labels?.['educode.managed-home'] === '1' &&
        /^[1-9]\d*$/.test(owner || '') && (userId === undefined || owner === String(userId));
    const expectedVolume = 'educode-home-' + owner;
    const validMounts = managedHome && mounts.length === 1 && requestedMounts.length === 1 &&
        mounts[0].Type === 'volume' && mounts[0].Name === expectedVolume &&
        mounts[0].Destination === '/home/student' && mounts[0].RW === true &&
        requestedMounts[0].Type === 'volume' && requestedMounts[0].Source === expectedVolume &&
        requestedMounts[0].Target === '/home/student' && !requestedMounts[0].VolumeOptions?.Subpath;
    const forbiddenNamespace = value => value === 'host' || String(value || '').startsWith('container:');
    const unsafe =
        config.User !== 'student' || host.Privileged === true ||
        opts.some(value => /^no-new-privileges(?::true|=true)?$/.test(value)) ||
        opts.some(value => /^(seccomp|apparmor)[=:]unconfined$/.test(value)) ||
        (host.CapAdd || []).length > 0 ||
        host.NetworkMode !== 'educode-user-'+owner || config.Labels?.['educode.runtime']!=='sudo-v1' ||
        !/^[1-9]\d*$/.test(owner || '') || (userId!==undefined && owner!==String(userId)) ||
        host.PublishAllPorts || Object.keys(host.PortBindings||{}).length>0 ||
        ['PidMode', 'IpcMode', 'UTSMode', 'UsernsMode', 'CgroupnsMode'].some(key => forbiddenNamespace(host[key])) ||
        (host.Binds || []).length > 0 || (host.VolumesFrom || []).length > 0 ||
        ((requestedMounts.length > 0 || mounts.length > 0 || managedHome) && !validMounts) ||
        (host.Devices || []).length > 0 || (host.DeviceRequests || []).length > 0 ||
        (host.DeviceCgroupRules || []).length > 0 ||
        !(host.PidsLimit > 0 && host.PidsLimit <= 256) ||
        !(host.Memory > 0 && host.Memory <= 512 * 1024 * 1024) ||
        !(host.MemorySwap > 0 && host.MemorySwap <= 512 * 1024 * 1024) ||
        !(host.CpuQuota > 0 && host.CpuQuota / (host.CpuPeriod || 100000) <= 0.5);
    if (unsafe) throw new Error('Existing sandbox requires a data-preserving security migration before production use.');
}

module.exports = { assertSandboxPolicy };
