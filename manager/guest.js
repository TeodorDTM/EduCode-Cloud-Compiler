'use strict';
// Fixed programs, invoked only inside the verified student sandbox.
// Traverse using directory descriptors and O_NOFOLLOW, including the root.
// All access uses the container's student account and rejects symlink redirection.
const SCRIPT=require('node:fs').readFileSync(require.resolve('./files.py'),'utf8');
const FILE_SCRIPT=SCRIPT, PROJECT_DIRECTORY_SCRIPT=SCRIPT;
// Keep LSP on binary stdio, without a PTY or a shell interpreting project paths.
// The supervisor kills clangd's process group when the browser stream closes.
const LANGUAGE_SUPERVISOR = String.raw`
import os, sys, subprocess, selectors, signal
child = subprocess.Popen(['/usr/bin/clangd', '--background-index=false', '--enable-config=false', '--limit-results=60',
    '--pch-storage=memory', '--clang-tidy=false', '--completion-style=detailed', '--function-arg-placeholders=false',
    '--query-driver=/usr/bin/gcc,/usr/bin/g++', '-j=1'],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True)
selector = selectors.DefaultSelector()
selector.register(0, selectors.EVENT_READ)
selector.register(child.stdout, selectors.EVENT_READ)
try:
    while child.poll() is None:
        for key, _ in selector.select(1):
            data = os.read(key.fd, 65536)
            if not data: sys.exit(0)
            if key.fd == 0:
                child.stdin.write(data)
                child.stdin.flush()
            else:
                sys.stdout.buffer.write(data)
                sys.stdout.buffer.flush()
finally:
    selector.close()
    try:
        os.killpg(child.pid, signal.SIGTERM)
        child.wait(timeout=2)
    except subprocess.TimeoutExpired:
        os.killpg(child.pid, signal.SIGKILL)
        child.wait()
    except ProcessLookupError:
        pass
`;
    // Read the user's interactive configuration in the actual shell, not in a
    // parent whose non-exported PS1/aliases disappear when it execs another Bash.
    // Apply cwd after .bashrc (older images unconditionally cd to workspace).
const bashrc = String.raw`
force_color_prompt=yes
if [ -r "$HOME/.bashrc" ]; then . "$HOME/.bashrc"; fi
cd -- "$EDUCODE_START_DIR" || exit
unset EDUCODE_START_DIR
PS1='\[\033[01;32m\]\u@\h\[\033[00m\]:\[\033[01;34m\]\w\[\033[00m\]\$ '
`;
const script = `import sys
try:
    if len(sys.argv) > 2:
        data = sys.stdin.buffer.read(int(sys.argv[2]))
        if len(data) != int(sys.argv[2]): sys.exit(1)
        source = data.decode('utf8')
    else:
        with open(sys.argv[1], encoding='utf-8') as f: source = f.read()
    compile(source, sys.argv[1], 'exec')
except SyntaxError as e:
    print(f"{sys.argv[1]}:{e.lineno}:{e.offset or 1}: error: {e.msg}")
    sys.exit(1)
`;

module.exports={FILE_SCRIPT,PROJECT_DIRECTORY_SCRIPT,SCRIPT,LANGUAGE_SUPERVISOR,bashrc,script};
