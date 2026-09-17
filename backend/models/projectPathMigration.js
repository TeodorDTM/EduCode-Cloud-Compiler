// Queue both statements immediately so subsequent project queries see the
// column and legacy paths, whether this is a fresh or an existing database.
function migrateProjectPaths(db) {
    return new Promise((resolve, reject) => {
        let migrationError;
        db.serialize(() => {
            db.run('ALTER TABLE projects ADD COLUMN path TEXT', error => {
                if (error && !/duplicate column name/i.test(error.message)) migrationError = error;
            });
            db.run("UPDATE projects SET path = '/home/student/workspace/' || title WHERE path IS NULL OR path = ''", error => {
                if (migrationError || error) reject(migrationError || error);
                else resolve();
            });
        });
    });
}

module.exports = migrateProjectPaths;
