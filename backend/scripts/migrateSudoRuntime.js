'use strict';
// The historical snapshot and rollback paths both started unmanaged images.
// Never boot them, including on failure. Preserve the originals for offline migration.
async function migrate() {
    throw new Error('Legacy migration disabled. Back up the stopped environment for offline migration.');
}
module.exports = {migrate};
if (require.main === module) migrate().catch(error=>{require('../../shared/audit').audit('migration','deny');process.exitCode=1;});
