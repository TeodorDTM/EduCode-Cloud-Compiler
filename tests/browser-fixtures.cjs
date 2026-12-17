// Expose only browser fixtures on loopback. Keep backups and local files private.
const path = require('node:path');
module.exports = function browserFixtures(app) {
    app.get('/tests/preview-sample.pdf', (_, res) =>
        res.sendFile(path.join(__dirname, 'fixtures/preview-sample.pdf')));
    app.get(/^\/tests\/([a-z-]+\.html|browser-tests\.js|preview-sample\.docx)$/, (req, res) =>
        res.sendFile(path.join(__dirname, req.params[0])));
};
