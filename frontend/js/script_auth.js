/* API integration. Animations and navigation remain in auth-ui.js. */
(function () {
    'use strict';
    const ui = window.AuthUI;
    const $ = id => document.getElementById(id);
    const value = id => $(id).value.trim();
    let registration = null;
    let verificationEmail = '';
    let resetEmail = '';
    let resetCode = '';
    let busy = false;
    let oauthLink = false;

    // Explicit visual previews never make requests or save a session.
    if (new URLSearchParams(location.search).get('preview') === '1') return;

    async function post(path, body) {
        if(['/api/login','/api/verify','/api/oauth/complete'].includes(path) && window.EduPrivacy && !await window.EduPrivacy.prepare())
            throw Error('Salvează modificările înainte să schimbi contul.');
        let response;
        try {
            response = await fetch(path, {
                method: 'POST',
                headers: getAuthHeaders(),
                body: JSON.stringify(body)
            });
        } catch {
            throw new Error('Cannot reach the server. Please try again.');
        }
        let data;
        try { data = await response.json(); }
        catch { throw new Error('The server returned an unexpected response. Please try again.'); }
        if (!response.ok || !data.success) throw new Error(data.error || 'The request failed.');
        return data;
    }

    async function finishLogin(data) {
        if (!data.userId) throw new Error('The server did not return a valid session.');
        let destination='/home';
        try {if(sessionStorage.getItem('educode_return_to_profile')==='1')destination='/profile';} catch {}
        await saveSession({
            userId: data.userId,
            name:data.name, initials:data.initials,
            containerId: data.containerId
        });
        window.location.href = destination;
    }

    function password(passwordId, confirmationId) {
        const result = $(passwordId).value;
        PasswordPolicy.validate(result);
        if (result !== $(confirmationId).value) throw new Error('Passwords do not match.');
        return result;
    }

    function codeValue(id) {
        const result = value(id);
        if (!/^\d{6}$/.test(result)) throw new Error('Enter a 6-digit code.');
        return result;
    }

    // Prevent navigation/overlapping requests while an operation is running.
    // Restore each control's previous state, including already disabled controls.
    async function run(buttonId, errorId, action) {
        if (busy) return;
        busy = true;
        ui.clearErrors();
        const controls = Array.from(document.querySelectorAll('.auth-panel button, .auth-panel input, .auth-panel select'));
        const previous = controls.map(el => el.disabled);
        controls.forEach(el => { el.disabled = true; });
        ui.setLoading(buttonId, true);
        try { await action(); }
        catch (error) { ui.setError(errorId, error.message || 'Something went wrong. Please try again.'); }
        finally {
            ui.setLoading(buttonId, false);
            controls.forEach((el, index) => { el.disabled = previous[index]; });
            busy = false;
        }
    }

    function submit(formId, buttonId, errorId, action) {
        $(formId).addEventListener('submit', event => {
            event.preventDefault();
            if (busy) return;
            ui.clearErrors();
            // Lovable uses novalidate; invoke browser validation explicitly.
            const inputs = Array.from($(formId).querySelectorAll('input'));
            inputs.forEach(input => {
                if (input.type !== 'password') input.value = input.value.trim();
            });
            if (!$(formId).reportValidity()) return;
            return run(buttonId, errorId, action);
        });
    }

    submit('form-register-1', 'btn-register-continue', 'reg1-error', () => {
        // Preserve the existing API's first-name / last-name mapping.
        registration = {
            nume: value('reg-fname'), prenume: value('reg-lname'),
            email: value('reg-email'), telefon: ContactPolicy.phone(value('reg-phone'), value('reg-country')), scoala: value('reg-school')
        };
        ui.showScreen('screen-register-2');
    });

    submit('form-register-2', 'btn-register', 'reg2-error', async () => {
        if (!registration) {
            ui.showScreen('screen-register-1');
            throw new Error('Complete your account details first.');
        }
        const parola = password('reg-password', 'reg-password-confirm');
        await post('/api/register', { ...registration, parola });
        verificationEmail = registration.email;
        $('reg-password').value = '';
        $('reg-password-confirm').value = '';
        ui.setEmailDisplay('verify-email-display', verificationEmail);
        ui.showScreen('screen-verify');
    });

    submit('form-login', 'btn-login', 'login-error', async () => {
        if (oauthLink) {
            await finishLogin(await post('/api/oauth/complete', { password: $('login-password').value }));
            return;
        }
        const email = value('login-email');
        try {
            const data = await post('/api/login', { email, parola: $('login-password').value });
            await finishLogin(data);
        } catch (error) {
            if (error.message.includes('nu este verificat')) {
                verificationEmail = email;
                ui.setEmailDisplay('verify-email-display', email);
                ui.showScreen('screen-verify');
                ui.setError('verify-error', error.message);
                return;
            }
            throw error;
        }
    });

    submit('form-verify', 'btn-verify', 'verify-error', async () => {
        if (!verificationEmail) throw new Error('Return to sign in and enter your account details first.');
        await finishLogin(await post('/api/verify', { email: verificationEmail, code: codeValue('verify-code') }));
    });

    $('resend-verify-btn').addEventListener('click', () => run('resend-verify-btn', 'verify-error', async () => {
        if (!verificationEmail) throw new Error('Return to sign in and enter your account details first.');
        await post('/api/resend-verification', { email: verificationEmail });
        ui.setSuccess('verify-error', 'If this account needs verification, a code has been sent.');
    }));

    submit('form-forgot', 'btn-forgot', 'forgot-error', async () => {
        const email = value('forgot-email');
        await post('/api/forgot-password', { email });
        resetEmail = email;
        resetCode = '';
        $('reset-code').value = '';
        ui.setEmailDisplay('reset-email-display', email);
        ui.showScreen('screen-reset-verify');
    });

    $('resend-reset-btn').addEventListener('click', () => run('resend-reset-btn', 'reset-verify-error', async () => {
        if (!resetEmail) throw new Error('Request a password reset first.');
        await post('/api/forgot-password', { email: resetEmail });
        resetCode = '';
        $('reset-code').value = '';
        ui.setSuccess('reset-verify-error', 'A new reset code has been sent.');
    }));

    submit('form-reset-verify', 'btn-reset-verify', 'reset-verify-error', () => {
        if (!resetEmail) throw new Error('Request a password reset first.');
        // The backend validates the code when the new password is submitted.
        resetCode = codeValue('reset-code');
        ui.showScreen('screen-new-password');
    });

    submit('form-new-password', 'btn-set-password', 'new-pass-error', async () => {
        if (!resetEmail || !resetCode) throw new Error('Request a reset code and enter it first.');
        const newPassword = password('new-password', 'new-password-confirm');
        if (!await EduDialog.confirm({title:'Reset password?', message:'Save this password and sign in again on your devices?', confirmLabel:'Save password'})) return;
        await post('/api/reset-password', { email: resetEmail, code: resetCode, newPassword });
        $('login-email').value = resetEmail;
        $('login-password').value = '';
        $('new-password').value = '';
        $('new-password-confirm').value = '';
        resetEmail = '';
        resetCode = '';
        ui.showScreen('screen-login');
        ui.setSuccess('login-error', 'Password updated. Sign in with your new password.');
    });

    document.querySelectorAll('[data-auth-provider]').forEach(button => {
        button.addEventListener('click', () => {
            if (busy) return;
            const provider = button.dataset.authProvider;
            if (provider === 'google' || provider === 'github') window.location.href = `/api/oauth/${provider}/start`;
        });
    });
    document.querySelectorAll('[data-goto-screen]').forEach(button => button.addEventListener('click', () => {
        if (busy) return;
        oauthLink = false;
        $('login-email').required = true;
        $('login-email').readOnly = false;
    }));

    const params = new URLSearchParams(location.search);
    if(params.get('ended')==='1'){
        ui.setError('login-error','Sesiunea s-a încheiat. Ciornele din browser au fost șterse. După autentificare, verifică ultima versiune salvată.');
        window.history.replaceState(null,'','/auth');
    }
    if(params.get('deletion')==='pending'){
        ui.setSuccess('login-error','Am înregistrat cererea. Pentru anulare, contactează administratorul școlii înainte de termenul din e-mail.');
        window.history.replaceState(null,'','auth');
    }
    if (params.has('oauth_error')) {
        ui.showScreen('screen-login');
        const messages = {
            configuration: 'This sign-in provider is not configured yet. Please use email and password.',
            cancelled: 'Sign-in was cancelled. You can try again.',
            failed: 'Provider sign-in failed or expired. Please retry and allow access to your verified email.'
        };
        ui.setError('login-error', messages[params.get('oauth_error')] || messages.failed);
        window.history.replaceState(null, '', 'auth');
    }
    if (params.get('oauth') === 'complete') {
        ui.showScreen('screen-login');
        window.history.replaceState(null, '', 'auth');
        run('btn-login', 'login-error', async () => {
            const data = await post('/api/oauth/complete', {});
            if (data.requiresPassword) {
                oauthLink = true;
                $('login-email').value = data.email || '';
                $('login-email').required = false;
                $('login-email').readOnly = true;
                $('login-password').value = '';
                ui.setSuccess('login-error', 'An account already uses this email. Enter its existing password to connect this provider. If needed, use Forgot password first.');
            } else await finishLogin(data);
        });
    }
})();
