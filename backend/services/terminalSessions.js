// Production delegates to the manager. The stream adapter below is for isolated
// consumers injecting their own start function, without a manager transport.
const { SandboxError } = require('./containerRuntime');
const { StringDecoder } = require('node:string_decoder');
const { WORKSPACE_ROOT, validateProjectDirectory } = require('./projectDirectories');
class TerminalSessions {
    constructor(start, verify = start.reattach) {
        if(start.interactive)return start.interactive;
        this.start = start;
        this.verify = verify;
        this.sessions = new Map();
    }
    async attach(userId, id, after, socket, projectPath = WORKSPACE_ROOT) {
        if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) throw new Error('Invalid terminal session');
        projectPath = validateProjectDirectory(projectPath);
        const key = `${userId}:${id}`;
        let entry = this.sessions.get(key);
        if (entry && entry.projectPath !== projectPath) throw new Error('Terminal belongs to another project');
        const fresh = !entry;
        if (!entry) {
            if ([...this.sessions.keys()].filter(k => k.startsWith(`${userId}:`)).length >= 30) throw new Error('Close an existing terminal before opening another');
            entry = { projectPath, seq:0, chunks:[], size:0, sockets:new Set(), timer:null, stream:null };
            this.sessions.set(key, entry);
            entry.ready = (async () => {
                const stream = await this.start(userId, '', projectPath);
                if (!stream) throw new Error('Could not start terminal');
                if (this.sessions.get(key) !== entry) { stream.end(); throw new Error('Terminal closed'); }
                entry.stream = stream;
                const decoder = new StringDecoder('utf8');
                let outputWindow = Date.now(), outputBytes = 0;
                stream.on('data', chunk => {
                    if (Date.now() - outputWindow > 10000) { outputWindow = Date.now(); outputBytes = 0; }
                    outputBytes += chunk.length;
                    if (outputBytes > 16 * 1024 * 1024) { this.close(key); return; }
                    const data = decoder.write(chunk);
                    if (!data) return;
                    const packet = {seq:++entry.seq, data};
                    entry.chunks.push(packet); entry.size += data.length;
                    while ((entry.size > 2 * 1024 * 1024 || entry.chunks.length > 4096) && entry.chunks.length > 1) entry.size -= entry.chunks.shift().data.length;
                    for (const client of entry.sockets) {
                        if (client.conn?.writeBuffer?.length>128) {client.disconnect(true);continue;}
                        client.emit('terminal-data', packet);
                    }
                });
                const ended = () => { if (this.sessions.get(key) === entry) this.close(key); };
                stream.on('error', error => {
                    if (error instanceof SandboxError) {
                        for (const client of entry.sockets)
                            client.emit('terminal-output','\r\n[EduCode] ' + error.message + '\r\n');
                    }
                    ended();
                });
                stream.on('end', ended);
                stream.on('close', ended);
            })();
        }
        try {
            await entry.ready;
            // A detached shell (including concurrent opens) must still belong
            // to the verified process generation before any history is sent.
            if (!fresh && this.verify) await this.verify(userId,entry.stream);
            if (this.sessions.get(key) !== entry) throw new Error('Terminal closed');
        } catch (e) {
            if (this.sessions.get(key) === entry) this.close(key);
            throw e;
        }
        clearTimeout(entry.timer);
        // Replacing the old page's subscription avoids concurrent duplicate input.
        for (const client of entry.sockets) if (client !== socket) client.emit('terminal-detached');
        entry.sockets.clear(); entry.sockets.add(socket);
        const first = entry.chunks[0]?.seq || entry.seq + 1;
        if (fresh) after = 0;
        const gap = after < first - 1 || after > entry.seq;
        socket.emit('terminal-resume', {gap, fresh});
        for (const packet of entry.chunks) if (gap || packet.seq > after) socket.emit('terminal-data', packet);
        return { key, entry };
    }
    detach(handle, socket) {
        if (!handle) return;
        const {entry, key} = handle;
        entry.sockets.delete(socket);
        if (!entry.sockets.size) {
            clearTimeout(entry.timer);
            entry.timer = setTimeout(() => this.close(key), 12 * 60 * 60 * 1000);
            entry.timer.unref?.();
        }
    }
    close(key) {
        const entry = this.sessions.get(key);
        if (!entry) return;
        this.sessions.delete(key); clearTimeout(entry.timer);
        for (const client of entry.sockets) client.emit('terminal-ended');
        entry.sockets.clear(); entry.stream?.end(); entry.stream?.destroy();
    }
}
module.exports = TerminalSessions;
