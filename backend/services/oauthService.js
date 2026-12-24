const { randomBytes, createHash, timingSafeEqual } = require('node:crypto');
const {checkPassword,hashPassword}=require('./security');
const express = require('express');

const PROVIDERS = {
    google: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'openid email profile' },
    github: { authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', scope: 'read:user user:email' }
};
const token = () => randomBytes(32).toString('base64url');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function createOAuthRouter({ db, createContainerForUser, env = process.env, request = fetch, security }) {
    const router = express.Router(), flows = new Map(), completions = new Map();
    const get = (sql, args) => new Promise((resolve, reject) => db.get(sql, args, (e, row) => e ? reject(e) : resolve(row)));
    const run = (sql, args) => new Promise((resolve, reject) => db.run(sql, args, function(e) { e ? reject(e) : resolve(this.lastID); }));
    function config(provider) {
        if (!Object.hasOwn(PROVIDERS, provider)) throw Error('provider');
        const base = new URL(env.APP_URL || `http://localhost:${env.PORT || 3000}`);
        if (base.pathname !== '/' || base.search || base.hash || base.username || base.password ||
            (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname)))) throw Error('configuration');
        const client = env[provider.toUpperCase() + '_CLIENT_ID'], secret = env[provider.toUpperCase() + '_CLIENT_SECRET'];
        if (!client || !secret || !env.JWT_SECRET) throw Error('configuration');
        return { ...PROVIDERS[provider], client, secret, origin: base.origin, secure: base.protocol === 'https:', callback: `${base.origin}/api/oauth/${provider}/callback` };
    }
    function cookie(res, name, value, secure, maxAge = 600000) {
        res.cookie(name, value, { httpOnly: true, sameSite: 'lax', secure, path: '/api/oauth', maxAge });
    }
    function readCookie(req, name) {
        return (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(name + '='))?.slice(name.length + 1);
    }
    function prune(map) { for (const [id, entry] of map) if (entry.expires < Date.now()) map.delete(id); }
    async function json(url, options = {}) {
        const response = await request(url, { ...options, signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw Error('provider_response');
        const result = await response.json();
        if (result.error) throw Error('provider_response');
        return result;
    }
    async function identity(provider, cfg, code, verifier) {
        const grant = await json(cfg.token, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ client_id: cfg.client, client_secret: cfg.secret, code, redirect_uri: cfg.callback, grant_type: 'authorization_code', code_verifier: verifier }) });
        if (typeof grant.access_token !== 'string') throw Error('provider_response');
        const headers = { Authorization: `Bearer ${grant.access_token}`, Accept: 'application/json', 'User-Agent': 'EduCode' };
        let profile, email, subject;
        if (provider === 'google') {
            profile = await json('https://openidconnect.googleapis.com/v1/userinfo', { headers });
            if (profile.email_verified !== true || typeof profile.sub !== 'string') throw Error('verified_email');
            email = profile.email; subject = profile.sub;
        } else {
            profile = await json('https://api.github.com/user', { headers });
            const emails = await json('https://api.github.com/user/emails', { headers });
            email = Array.isArray(emails) && emails.find(e => e.primary && e.verified)?.email;
            if (!Number.isSafeInteger(profile.id)) throw Error('provider_response');
            subject = String(profile.id);
        }
        if (typeof email !== 'string' || !email.includes('@') || email.length > 254 || !subject) throw Error('verified_email');
        const names = String(profile.name || profile.login || email.split('@')[0]).trim().split(/\s+/);
        return { provider, subject, email: email.trim().toLowerCase(), name: String(profile.given_name || names.shift() || 'Student').slice(0,100),
            surname: String(profile.family_name || names.join(' ')).slice(0,100) };
    }
    async function lookup(id) {
        return get('SELECT u.* FROM oauth_identities o JOIN users u ON u.id = o.user_id WHERE o.provider = ? AND o.subject = ?', [id.provider, id.subject]);
    }
    async function link(user, id) {
        await run('INSERT OR IGNORE INTO oauth_identities (provider, subject, user_id) VALUES (?, ?, ?)', [id.provider, id.subject, user.id]);
        const owner = await lookup(id);
        if (!owner || owner.id !== user.id) throw Error('identity_conflict');
        return owner;
    }
    async function resolveUser(id) {
        const linked = await lookup(id);
        if (linked) return { user: linked };
        const existing = await get('SELECT * FROM users WHERE lower(email) = ? ORDER BY id LIMIT 1', [id.email]);
        if (existing) return { existing };
        const hash = await hashPassword(token()); // No usable local password until an email reset.
        try {
            const userId = await run('INSERT INTO users (nume, prenume, email, scoala, parola_hash, is_verified) VALUES (?, ?, ?, ?, ?, 1)', [id.name, id.surname, id.email, '', hash]);
            return { user: await link(await get('SELECT * FROM users WHERE id = ?', [userId]), id) };
        } catch (e) {
            const raced = await lookup(id);
            if (raced) return { user: raced };
            if (e.code === 'SQLITE_CONSTRAINT') return { existing: await get('SELECT * FROM users WHERE lower(email) = ?', [id.email]) };
            throw e;
        }
    }
    async function session(req,res,user) {
        await security.login(user,createContainerForUser);
        return {success:true,...await security.issue(req,res,user)};
    }
    router.use((req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); next(); });
    router.get('/:provider/start', (req, res) => {
        try {
            const cfg = config(req.params.provider);
            prune(flows);
            if (flows.size >= 5000) throw Error('busy');
            const state = token(), browser = token(), verifier = token();
            flows.set(state, { browser, verifier, provider: req.params.provider, expires: Date.now() + 600000 });
            cookie(res, 'educode_oauth_state', browser, cfg.secure);
            const url = new URL(cfg.authorize);
            url.search = new URLSearchParams({ client_id: cfg.client, redirect_uri: cfg.callback, response_type: 'code', scope: cfg.scope, state,
                code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
            res.redirect(url.href);
        } catch { res.redirect('/auth?oauth_error=configuration'); }
    });
    router.get('/:provider/callback', async (req, res) => {
        try {
            const cfg = config(req.params.provider), state = typeof req.query.state === 'string' ? req.query.state : '';
            const flow = flows.get(state);
            if (!flow || flow.expires < Date.now() || flow.provider !== req.params.provider || !same(flow.browser, readCookie(req, 'educode_oauth_state'))) throw Error('state');
            flows.delete(state);
            cookie(res, 'educode_oauth_state', '', cfg.secure, 0);
            if (req.query.error) return res.redirect('/auth?oauth_error=cancelled');
            if (typeof req.query.code !== 'string' || req.query.code.length > 4096) throw Error('code');
            const id = await identity(req.params.provider, cfg, req.query.code, flow.verifier);
            prune(completions);
            if (completions.size >= 5000) throw Error('busy');
            const ticket = token();
            completions.set(ticket, { id, cfg, expires: Date.now() + 600000, attempts: 0, busy: false });
            cookie(res, 'educode_oauth_finish', ticket, cfg.secure);
            res.redirect('/auth?oauth=complete');
        } catch { require('../../shared/audit').audit('oauth','deny');res.redirect('/auth?oauth_error=failed'); }
    });
    router.post('/complete', async (req, res) => {
        const ticket = readCookie(req, 'educode_oauth_finish'), pending = completions.get(ticket);
        if (!pending || pending.expires < Date.now()) return res.status(400).json({ success: false, error: 'Sign-in expired. Please start again.' });
        if (req.headers.origin !== pending.cfg.origin) return res.status(403).json({ success: false, error: 'Invalid sign-in origin.' });
        if (pending.busy) return res.status(409).json({ success: false, error: 'Sign-in is already in progress.' });
        pending.busy = true;
        try {
            const result = await resolveUser(pending.id);
            let user = result.user;
            if (result.existing) {
                if (typeof req.body.password !== 'string') return res.json({ success: true, requiresPassword: true });
                if (++pending.attempts > 5) { completions.delete(ticket); throw Error('attempts'); }
                if (!result.existing.is_verified || !await checkPassword(req.body.password, result.existing.parola_hash)) {
                    return res.status(401).json({ success: false, error: 'Incorrect password or account not verified. Use email verification or password reset, then retry.' });
                }
                user = await link(result.existing, pending.id);
            }
            const data = await session(req,res,user);
            completions.delete(ticket);
            cookie(res, 'educode_oauth_finish', '', pending.cfg.secure, 0);
            res.json(data);
        } catch (error) {
            require('../../shared/audit').audit('oauth','deny');
            if(error.code==='RECOVERY')return res.status(403).json({success:false,error:security.loginMessage(error)});
            if (error instanceof require('./containerRuntime').SandboxError)
                return res.status(503).json({success:false,code:error.code,error:error.message});
            res.status(400).json({ success: false, error: 'Could not complete sign-in. Please retry; check that the workspace service is available.' });
        }
        finally { pending.busy = false; }
    });
    return router;
}
module.exports = { createOAuthRouter };
