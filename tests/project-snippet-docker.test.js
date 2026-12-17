require('./legacy-docker.cjs');
// A disposable container only; no real user container or database is changed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Docker = require('dockerode');
const { accessFile } = require('../backend/services/workspaceFiles');

test('project snippets are bounded, preserve UTF-8, and reject binary files and symlinks', async () => {
    const docker = new Docker();
    const container = await docker.createContainer({ Image: 'eccc-student-env', name: 'eccc-home-preview-' + Date.now(), Cmd: ['sleep', '90'], NetworkDisabled: true });
    try {
        await container.start();
        const setup = await container.exec({ Cmd: ['python3', '-c', `
import os
from pathlib import Path
root = Path('/home/student/workspace/Preview')
root.mkdir(parents=True)
(root / 'lines.py').write_text('\\n'.join('line %d' % i for i in range(1, 101)), encoding='utf-8')
(root / 'unicode.py').write_text('ă😀\\nprint("hello")', encoding='utf-8')
(root / 'cut.py').write_bytes(b'a' * 4095 + '😀\\nrest'.encode('utf-8'))
(root / 'invalid.py').write_bytes(b'\\xff')
(root / 'incomplete.py').write_bytes(b'a' * 4095 + b'\\xc4')
(root / 'binary.py').write_bytes(b'prefix\\x00rest')
(root / 'empty.py').write_bytes(b'')
with (root / 'large.py').open('wb') as f:
    f.write(b'x' * 4096 + b'\\xff')
    f.truncate(64 * 1024 * 1024)
(root / 'link.py').symlink_to('/etc/passwd')
(root / 'linked').symlink_to('/tmp', target_is_directory=True)
os.mkfifo(str(root / 'pipe.py'))
`], AttachStdout: true, AttachStderr: true });
        const stream = await setup.start({ detach: false });
        stream.resume();
        await new Promise(resolve => stream.on('end', resolve));
        assert.equal((await setup.inspect()).ExitCode, 0);
        const snippet = name => accessFile(container, '/home/student/workspace/Preview/' + name, 'snippet');
        assert.equal(await snippet('lines.py'), Array.from({ length: 14 }, (_, i) => 'line ' + (i + 1)).join('\n'));
        assert.equal(await snippet('unicode.py'), 'ă😀\nprint("hello")');
        assert.equal(await snippet('cut.py'), 'a'.repeat(4095));
        assert.equal(await snippet('large.py'), 'x'.repeat(4096));
        assert.equal(await snippet('empty.py'), '');
        for (const name of ['invalid.py', 'incomplete.py', 'binary.py', 'link.py', 'linked/escape.py', 'pipe.py', 'missing.py']) {
            await assert.rejects(snippet(name), undefined, name + ' must be rejected');
        }
    } finally {
        await container.remove({ force: true });
    }
});
