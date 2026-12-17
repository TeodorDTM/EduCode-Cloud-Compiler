const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../frontend/js/script_auth.js'), 'utf8');

function fixture(search = '', initialReply = { success: true }, returnToProfile = false) {
    const elements = new Map();
    const calls = [];
    const messages = {};
    const get = id => {
        if (!elements.has(id)) elements.set(id, {
            value: '', disabled: false, type: 'text', listeners: {},
            addEventListener(event, callback) { this.listeners[event] = callback; },
            querySelectorAll() { return []; }, reportValidity() { return this.valid !== false; }
        });
        return elements.get(id);
    };
    const ui = {
        currentScreen: 'screen-login',
        showScreen(id) { this.currentScreen = id; },
        clearErrors() {}, setLoading() {}, setEmailDisplay() {},
        setError(id, message) { messages[id] = message; },
        setSuccess(id, message) { messages[id] = message; }
    };
    const state = { reply: initialReply, ok: true, session: null };
    const location = { search, href: '' };
    vm.runInNewContext(source, {PasswordPolicy:require("../frontend/js/password-policy"), ContactPolicy:require("../frontend/js/contact-policy"), EduDialog:{confirm:async()=>true},
        window: { AuthUI: ui, location, history: {replaceState(){}} }, location, URLSearchParams,
        sessionStorage:{getItem:()=>returnToProfile?'1':null,removeItem:()=>{returnToProfile=false;}},
        document: { getElementById: get, querySelectorAll: () => [] },
        getAuthHeaders(){return {'Content-Type':'application/json','X-EduCode-Request':'1'};},
        saveSession(data) { state.session = data; },
        fetch: async (path, options) => {
            calls.push({ path, body: JSON.parse(options.body) });
            if (state.wait) await state.wait;
            return { ok: state.ok, json: async () => state.reply };
        }
    });
    return { get, ui, state, calls, messages, location,
        submit: id => get(id).listeners.submit({ preventDefault() {} }),
        click: id => get(id).listeners.click() };
}

test('login preserves API payload and shared session shape', async () => {
    const f = fixture();
    f.get('login-email').value = 'a@example.com';
    f.get('login-password').value = ' password ';
    f.state.reply = { success: true, userId: 7, token: 'jwt', name: 'Ada', containerId: 'container' };
    await f.submit('form-login');
    assert.deepEqual(f.calls[0], { path: '/api/login', body: { email: 'a@example.com', parola: ' password ' } });
    assert.equal(f.state.session.userId, 7);
    assert.equal(f.state.session.containerId, 'container');
    assert.equal(f.location.href, '/home');
});
test('reauthentication returns to Profile without automatically deleting the account',async()=>{
    const f=fixture('',{success:true,userId:7},true);
    f.get('login-email').value='a@example.test';f.get('login-password').value='passphrase';
    await f.submit('form-login');assert.equal(f.location.href,'/profile');assert.equal(f.calls.length,1);
});

test('OAuth callback exchanges cookie for session without reading tokens from URL', async () => {
    const f = fixture('?oauth=complete', {success:true,userId:8,token:'oauth-session',name:'Test',containerId:'container'});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.calls[0].path, '/api/oauth/complete');
    assert.equal(f.state.session.token, undefined);
    assert.equal(f.location.href, '/home');
});

test('OAuth existing email asks for password and sends it only to the linking endpoint', async () => {
    const f = fixture('?oauth=complete', {success:true,requiresPassword:true,email:'existing@example.test'});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.state.session, null);
    assert.equal(f.get('login-email').value, 'existing@example.test');
    assert.equal(f.get('login-email').readOnly, true);
    f.get('login-password').value = 'existing-password';
    f.state.reply = {success:true,userId:9,token:'linked-session'};
    await f.submit('form-login');
    assert.deepEqual(f.calls[1], {path:'/api/oauth/complete',body:{password:'existing-password'}});
    assert.equal(f.state.session.token, undefined);
});

test('OAuth cancelled callback gives a clear message without sending login requests', () => {
    const f = fixture('?oauth_error=cancelled');
    assert.match(f.messages['login-error'], /cancelled/);
    assert.equal(f.calls.length, 0);
});

test('invalid form and duplicate submit do not send extra requests', async () => {
    const f = fixture();
    f.get('form-login').valid = false;
    await f.submit('form-login');
    assert.equal(f.calls.length, 0);
    f.get('form-login').valid = true;
    let release;
    f.state.wait = new Promise(resolve => { release = resolve; });
    const pending = f.submit('form-login');
    await f.submit('form-login');
    assert.equal(f.calls.length, 1);
    release();
    await pending;
    assert.equal(f.state.session, null);
});

test('unverified login opens verification; resend failures are not successes', async () => {
    const f = fixture();
    f.get('login-email').value = 'a@example.com';
    f.state.ok = false;
    f.state.reply = { success: false, error: 'Contul nu este verificat!' };
    await f.submit('form-login');
    assert.equal(f.ui.currentScreen, 'screen-verify');
    f.state.reply = { success: false, error: 'Mail unavailable' };
    await f.click('resend-verify-btn');
    assert.equal(f.calls[1].path, '/api/resend-verification');
    assert.equal(f.messages['verify-error'], 'Mail unavailable');
    assert.equal(f.state.session, null);
});

test('registration keeps field mapping, requires matching passwords and waits for verification', async () => {
    const f = fixture();
    for (const [id, value] of Object.entries({ 'reg-fname': 'Ada', 'reg-lname': 'Lovelace', 'reg-email': 'a@example.com', 'reg-school': 'School' })) f.get(id).value = value;
    await f.submit('form-register-1');
    f.get('reg-password').value = 'Test-passphrase-2026!';
    f.get('reg-password-confirm').value = 'different';
    await f.submit('form-register-2');
    assert.equal(f.calls.length, 0);
    f.get('reg-password-confirm').value = 'Test-passphrase-2026!';
    await f.submit('form-register-2');
    assert.equal(f.calls[0].body.nume, 'Ada');
    assert.equal(f.calls[0].body.prenume, 'Lovelace');
    assert.equal(f.ui.currentScreen, 'screen-verify');
    assert.equal(f.state.session, null);
    assert.equal(f.get('reg-password').value, '');
});

test('reset sends the code only with the final password and returns to login', async () => {
    const f = fixture();
    f.get('forgot-email').value = 'a@example.com';
    await f.submit('form-forgot');
    f.get('reset-code').value = '123456';
    await f.submit('form-reset-verify');
    assert.equal(f.calls.length, 1);
    f.get('new-password').value = f.get('new-password-confirm').value = 'Test-passphrase-2026!';
    await f.submit('form-new-password');
    assert.deepEqual(f.calls[1], { path: '/api/reset-password', body: { email: 'a@example.com', code: '123456', newPassword: 'Test-passphrase-2026!' } });
    assert.equal(f.ui.currentScreen, 'screen-login');
    assert.equal(f.state.session, null);
});

test('preview does not attach API handlers', () => {
    const f = fixture('?preview=1&screen=screen-verify');
    assert.equal(f.get('form-login').listeners.submit, undefined);
    assert.equal(f.calls.length, 0);
});
