const sqlite3=require('sqlite3').verbose();
// A locked volume has no writable web directory. Never create a checkout-local database.
const db=new sqlite3.Database(process.env.NODE_ENV==='test' ? ':memory:' : '/srv/educode/web/database.sqlite');
const run=sql=>new Promise((resolve,reject)=>db.run(sql,error=>error?reject(error):resolve()));
// Server startup waits for these non-destructive migrations before accepting requests.
db.ready=(async()=>{
 await run(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,nume TEXT NOT NULL,prenume TEXT NOT NULL,email TEXT UNIQUE NOT NULL,telefon TEXT,scoala TEXT,parola_hash TEXT NOT NULL,container_id TEXT,is_verified BOOLEAN DEFAULT 0,verification_code TEXT,reset_code TEXT,reset_expires DATETIME,created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
 await run('CREATE UNIQUE INDEX IF NOT EXISTS users_email_normalized ON users(lower(email))');
 await run(`CREATE TABLE IF NOT EXISTS oauth_identities(provider TEXT NOT NULL,subject TEXT NOT NULL,user_id INTEGER NOT NULL,PRIMARY KEY(provider,subject),FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`);
 await run(`CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,title TEXT NOT NULL,lang TEXT NOT NULL,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(user_id) REFERENCES users(id))`);
 await require('./projectPathMigration')(db);
 await run(`CREATE TABLE IF NOT EXISTS user_settings(user_id INTEGER PRIMARY KEY,editor_font_size INTEGER DEFAULT 15,editor_theme TEXT DEFAULT 'vs-dark',tab_size INTEGER DEFAULT 4,word_wrap TEXT DEFAULT 'on',autosave_interval INTEGER DEFAULT 5000,FOREIGN KEY(user_id) REFERENCES users(id))`);
 for(const sql of ['ALTER TABLE users ADD COLUMN reset_code TEXT','ALTER TABLE users ADD COLUMN reset_expires DATETIME'])try{await run(sql);}catch(error){if(!/duplicate column name/i.test(error.message))throw error;}
 // Old codes had no secure hash/attempt counter and are intentionally invalidated.
 await run('UPDATE users SET verification_code=NULL,reset_code=NULL,reset_expires=NULL WHERE verification_code IS NOT NULL OR reset_code IS NOT NULL');
})();
db.ready.catch(error=>console.error('[DB] Migration failed:',error.code||error.name));
module.exports=db;
