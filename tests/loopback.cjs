const {once} = require('node:events');

// Express 5 also calls the listen callback on errors. Wait for the actual event
// so a restricted host reports the bind failure instead of reading a null port.
module.exports = async function listen(app) {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server;
};
