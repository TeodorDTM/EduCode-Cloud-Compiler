// Run from the checkout root. An optional path supplies the server and installed
// dependencies when this worktree only contains frontend/. Never open the real DB.
const { createRequire, registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const fs = require("node:fs");
const root = path.resolve(process.argv[2] || ".");
const serverRequire = createRequire(path.join(root, "backend/server.js"));
function fixture(id, replacement) {
  const filename = serverRequire.resolve(id);
  require.cache[filename] = { filename, loaded: true, exports: replacement };
}
process.env.NODE_ENV = "test";
process.env.APP_URL = "http://127.0.0.1:3167";
for (const key of ["JWT_SECRET","TRUST_PROXY","GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET","GITHUB_CLIENT_ID","GITHUB_CLIENT_SECRET"]) delete process.env[key];
fixture("dotenv", { config() {} });
const sqlite = serverRequire("sqlite3").verbose();
fixture("sqlite3", { verbose: () => ({ Database: class extends sqlite.Database {
  constructor() { super(":memory:"); }
} }) });
fixture("./services/dockerService", { createContainerForUser: async () => "fixture" });
fixture("./services/emailService", {
  // A local stand-in for verification lets the same synthetic user test login.
  async sendVerificationEmail(email) {
    await serverRequire("./security").run("UPDATE users SET is_verified=1 WHERE email=?", [email]);
  },
  async sendPasswordResetEmail() {}
});
// Resolve only the page middleware relative to this worktree. Its unchanged
// __dirname-based public paths then point at this checkout's static files.
if (root !== process.cwd()) {
  const source = pathToFileURL(serverRequire.resolve("./middleware/httpSecurity")).href;
  const local = pathToFileURL(path.resolve("backend/middleware/httpSecurity.js")).href;
  registerHooks({
    resolve(id, context, next) {
      const result = next(context.parentURL === local ? createRequire(source).resolve(id) : id, context);
      return result.url === source ? { ...result, url: local } : result;
    },
    load(url, context, next) {
      if (url === local) return { shortCircuit: true, format: "commonjs", source: fs.readFileSync(new URL(source),"utf8") };
      return next(url, context);
    }
  });
}
const {server,security} = serverRequire("./server");
security.ready.then(() => server.listen(3167, "127.0.0.1", () => console.log("QA http://127.0.0.1:3167")));
