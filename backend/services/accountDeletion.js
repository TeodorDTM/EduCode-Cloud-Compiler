'use strict';
const deleting=new Set();
const isDeleting=userId=>deleting.has(String(userId));
async function withAccountDeletion(userId,operation) {
    if(isDeleting(userId))throw Error('Account deletion already in progress.');
    deleting.add(String(userId));
    try{return await operation();}finally{deleting.delete(String(userId));}
}

// One DELETE statement plus this trigger is atomic in SQLite, even when a child
// table deletion fails. Do not queue unchecked independent DELETE statements.
async function deleteAccountRows(security, userId) {
    await security.run(`CREATE TRIGGER IF NOT EXISTS educode_delete_account_data
        BEFORE DELETE ON users BEGIN
        DELETE FROM projects WHERE user_id=OLD.id;
        DELETE FROM user_settings WHERE user_id=OLD.id;
        DELETE FROM oauth_identities WHERE user_id=OLD.id;
        DELETE FROM sessions WHERE user_id=OLD.id;
        DELETE FROM auth_challenges WHERE lower(email)=lower(OLD.email);
        DELETE FROM security_events WHERE user_id=OLD.id;
        END`);
    await security.run('DELETE FROM users WHERE id=?',[userId]);
    security.events.emit('revoke',userId);
}

async function removeAccountContainers(docker,userId) {
    if(!/^[1-9]\d*$/.test(String(userId)))throw Error('Invalid account ID.');
    const name='eccc-user-'+userId;
    const backup=new RegExp('^/'+name+'-(?:migration-)?backup-[0-9a-f-]{36}$');
    const containers=await docker.listContainers({all:true,filters:JSON.stringify({name:[name]})});
    const owned=containers.filter(c=>c.Names.some(n=>n==='/'+name||backup.test(n)));
    // Validate ownership before deleting anything; names are server-generated.
    for(const entry of owned) {
        const owner=entry.Labels?.['educode.owner'];
        if(owner && owner!==String(userId))throw Error('Container ownership mismatch.');
    }
    const volume=docker.getVolume('educode-home-'+userId);let volumeInfo;
    try{volumeInfo=await volume.inspect();}catch(error){if(error.statusCode!==404)throw error;}
    if(volumeInfo && (volumeInfo.Driver!=='local'||Object.keys(volumeInfo.Options||{}).length||volumeInfo.Labels?.['educode.owner']!==String(userId)))
        throw Error('Volume ownership mismatch.');
    for(const entry of owned)try{await docker.getContainer(entry.Id).remove({force:true});}catch(error){if(error.statusCode!==404)throw error;}
    if(volumeInfo)try{await volume.remove();}catch(error){if(error.statusCode!==404)throw error;}
    const snapshots=await docker.listImages({filters:JSON.stringify({label:['educode.snapshot-owner='+userId]})});
    for(const image of snapshots)if(image.Labels?.['educode.snapshot-owner']===String(userId))await docker.getImage(image.Id).remove();
    const network=docker.getNetwork('educode-user-'+userId);let networkInfo;
    try{networkInfo=await network.inspect();}catch(error){if(error.statusCode!==404)throw error;}
    if(networkInfo){if(networkInfo.Labels?.['educode.owner']!==String(userId))throw Error('Network ownership mismatch.');await network.remove();}
    return true;
}
module.exports={deleteAccountRows,removeAccountContainers,isDeleting,withAccountDeletion};
