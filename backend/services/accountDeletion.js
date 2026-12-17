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

module.exports={deleteAccountRows,isDeleting,withAccountDeletion};
