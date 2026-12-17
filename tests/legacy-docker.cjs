// These fixtures predate Task 01. Fail before even constructing a Docker client.
// Their IDs, volumes and direct starts cannot prove the current sandbox policy.
if (typeof require('../backend/services/containerRuntime').runtimeOptions !== 'function' ||
    typeof require('../backend/services/sandboxPolicy').assertSandboxPolicy !== 'function') {
    throw Error('Legacy Docker test refused: requires the retired runtime and bypasses sandbox verification. See docs/TESTING.md.');
}
