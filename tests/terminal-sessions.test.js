const {test} = require('node:test');
const assert = require('node:assert/strict');
const {PassThrough} = require('node:stream');
const TerminalSessions = require('../backend/services/terminalSessions');
test('excessive terminal output closes only the offending shell before broadcasting', async () => {
    const streams = [], events = [];
    const sessions = new TerminalSessions(async () => { const stream = new PassThrough(); streams.push(stream); return stream; });
    const socket = {emit: (...args) => events.push(args)};
    await sessions.attach(1, 'flood', 0, socket);
    const other = await sessions.attach(2, 'normal', 0, {emit() {}});
    streams[0].write(Buffer.alloc(16 * 1024 * 1024 + 1, 65));
    assert.equal(sessions.sessions.has('1:flood'), false);
    assert.equal(streams[0].destroyed, true);
    assert.equal(events.some(([name]) => name === 'terminal-data'), false);
    assert.equal(events.filter(([name]) => name === 'terminal-ended').length, 1);
    assert.equal(sessions.sessions.has(other.key), true);
    sessions.close(other.key);
});
test('shell reattaches without duplicate prompt/output and closes explicitly', async () => {
    let starts = 0; const stream = new PassThrough();
    const sessions = new TerminalSessions(async () => {starts++; return stream;});
    const first = {events:[], emit(...v) {this.events.push(v);}};
    const a = await sessions.attach(1,'test',0,first);
    stream.write('\x1b[32mprompt$ \x1b[0m');
    sessions.detach(a,first); stream.write('missed output');
    const next = {events:[], emit(...v) {this.events.push(v);}};
    const b = await sessions.attach(1,'test',1,next);
    assert.equal(starts,1);
    assert.deepEqual(next.events.filter(e => e[0] === 'terminal-data').map(e => e[1].data),['missed output']);
    sessions.close(b.key); assert.equal(sessions.sessions.size,0);
});
test('split UTF-8 output is decoded intact', async () => {
    const stream = new PassThrough(), packets = [];
    const sessions = new TerminalSessions(async () => stream);
    const handle = await sessions.attach(1,'unicode',0,{emit:(name,p) => {if(name === 'terminal-data') packets.push(p);}});
    const bytes = Buffer.from('λ'); stream.write(bytes.subarray(0,1)); stream.write(bytes.subarray(1));
    assert.equal(packets.map(p => p.data).join(''),'λ'); sessions.close(handle.key);
});
