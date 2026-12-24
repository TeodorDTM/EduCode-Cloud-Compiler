let session = null;
let profileData = null;

window.addEventListener('DOMContentLoaded', async () => {
    session = requireAuth();
    if (!session) return;
    await loadProfile();
    try {
        const response=await fetch('/api/account/window',{headers:getAuthHeaders()});
        const {days}=await response.json();
        if(!Number.isInteger(days)||days<1||days>30)throw Error();
        document.getElementById('delete-window').textContent=days===1?'o zi':days+' zile';
        document.getElementById('btn-delete-account').disabled=false;
    } catch {document.getElementById('delete-error').textContent='Termenul nu este disponibil. Reîncarcă pagina.';}
});

// ─── LOAD PROFILE ─────────────────────────────────
async function loadProfile() {
    try {
        const res  = await fetch('/api/profile', { headers: getAuthHeaders() });
        const data = await res.json();
        if (data.success) {
            const latest = getSession();
            if (!latest || String(latest.userId) !== String(session.userId)) return;
            profileData = data.user;
            saveSession({...latest,name:profileData.nume,initials:profileData.nume[0]+(profileData.prenume[0]||'')});
            renderProfile(profileData);
        }
        else showToast('Profil indisponibil.');
    } catch(e) { showToast('Profil indisponibil.'); }
}

function renderProfile(u) {
    const initials = (u.nume.charAt(0) + u.prenume.charAt(0)).toUpperCase();

    // ── Avatar color: same getAvatarColor() used in session.js ──
    // This ensures profile page and navbar show identical color
    const avatarColor = getAvatarColor(u.nume, u.prenume);

    // Large avatar on profile page
    const largeAvatar = document.getElementById('profile-avatar-large');
    if (largeAvatar) {
        largeAvatar.style.background = avatarColor;
        largeAvatar.textContent = initials;
    }

    // Hero section
    document.getElementById('profile-full-name').textContent  = `${u.nume} ${u.prenume}`;
    document.getElementById('profile-email-display').textContent = u.email;
    document.getElementById('profile-school-display').textContent = u.scoala || '—';
    const joined = new Date(u.created_at);
    document.getElementById('profile-joined').textContent =
        `Member since ${joined.toLocaleDateString('en-US', { year:'numeric', month:'long' })}`;

    // Info rows
    document.getElementById('view-fname').textContent  = u.nume;
    document.getElementById('view-lname').textContent  = u.prenume;
    document.getElementById('view-email').textContent  = u.email;
    document.getElementById('view-phone').textContent  = u.telefon || '—';
    document.getElementById('view-school').textContent = u.scoala  || '—';
    document.getElementById('view-userid').textContent = `#${u.id}`;

    // Edit form prefill
    document.getElementById('edit-fname').value  = u.nume;
    document.getElementById('edit-lname').value  = u.prenume;
    document.getElementById('edit-phone').value  = u.telefon || '';
    document.getElementById('edit-school').value = u.scoala  || '';
}

// ─── EDIT INFO ──────────────────────────────────────
document.getElementById('btn-edit-info').addEventListener('click', () => {
    document.getElementById('info-view').style.display = 'none';
    document.getElementById('info-edit').style.display = 'block';
    document.getElementById('btn-edit-info').style.display = 'none';
    document.getElementById('info-error').textContent = '';
});

document.getElementById('btn-cancel-info').addEventListener('click', () => {
    document.getElementById('info-view').style.display = 'block';
    document.getElementById('info-edit').style.display = 'none';
    document.getElementById('btn-edit-info').style.display = 'flex';
});

document.getElementById('btn-save-info').addEventListener('click', async () => {
    const btn    = document.getElementById('btn-save-info');
    const errEl  = document.getElementById('info-error');
    const fname  = document.getElementById('edit-fname').value.trim();
    const lname  = document.getElementById('edit-lname').value.trim();
    const phone  = document.getElementById('edit-phone').value.trim();
    const school = document.getElementById('edit-school').value.trim();

    if (!fname || !lname) { errEl.textContent = 'First and last name are required.'; return; }

    btn.textContent = 'Saving...'; btn.disabled = true; errEl.textContent = '';

    try {
        const res  = await fetch('/api/profile', {
            method: 'PUT', headers: getAuthHeaders(),
            body: JSON.stringify({ nume: fname, prenume: lname, telefon: phone, scoala: school })
        });
        const data = await res.json();
        if (data.success) {
            const s = getSession();
            s.name = fname; s.initials = fname[0]+lname[0];
            saveSession(s);
            profileData = { ...profileData, nume: fname, prenume: lname, telefon: phone, scoala: school };
            renderProfile(profileData);
            document.getElementById('info-view').style.display = 'block';
            document.getElementById('info-edit').style.display = 'none';
            document.getElementById('btn-edit-info').style.display = 'flex';
            showToast('Profile updated!', 'success');
        } else { errEl.textContent = data.error || 'Update failed.'; }
    } catch { errEl.textContent = 'Network error.'; }
    finally { btn.textContent = 'Save Changes'; btn.disabled = false; }
});

// ─── CHANGE PASSWORD ────────────────────────────────
document.getElementById('btn-change-pass').addEventListener('click', async () => {
    const btn        = document.getElementById('btn-change-pass');
    const errEl      = document.getElementById('pass-error');
    const sucEl      = document.getElementById('pass-success');
    const oldPass    = document.getElementById('old-password').value;
    const newPass    = document.getElementById('new-password').value;
    const confirmPass= document.getElementById('confirm-password').value;

    errEl.textContent = ''; sucEl.textContent = '';
    if (!oldPass) { errEl.textContent = 'Enter your current password.'; return; }
    try { PasswordPolicy.validate(newPass); } catch(error) { errEl.textContent=error.message;return; }
    if (newPass !== confirmPass) { errEl.textContent = 'Passwords do not match.'; return; }

    if (btn.disabled) return;
    btn.disabled=true;
    if(!await EduPrivacy.prepare()){btn.disabled=false;return;}
    if (!await EduDialog.confirm({title:'Change password?',message:'Your other sessions will end. Sign in again using the new password.',confirmLabel:'Change password'})) {btn.disabled=false;btn.focus();return;}
    btn.textContent = 'Updating...';
    try {
        const res  = await fetch('/api/change-password', {
            method: 'POST', headers: getAuthHeaders(),
            body: JSON.stringify({ userId: session.userId, oldPassword: oldPass, newPassword: newPass })
        });
        const data = await res.json();
        if (data.success) {
            sucEl.textContent = 'Password changed. Sign in again on your devices.';
            void EduPrivacy.exit();
            ['old-password','new-password','confirm-password'].forEach(id => document.getElementById(id).value = '');
        } else { errEl.textContent = data.error || 'Failed to change password.'; }
    } catch { errEl.textContent = 'Network error.'; }
    finally { btn.textContent = 'Update Password'; btn.disabled = false; }
});

// ─── DELETE ACCOUNT ─────────────────────────────────
document.getElementById('btn-delete-account').addEventListener('click', async () => {
    const btn=document.getElementById('btn-delete-account');
    const error=document.getElementById('delete-error');
    const reauth=document.getElementById('delete-reauth');
    error.textContent='';reauth.hidden=true;
    if (btn.disabled) return;
    btn.disabled=true;
    const password=document.getElementById('delete-password');
    const days=document.getElementById('delete-window').textContent;
    if(!password.value){error.textContent='Introdu parola contului.';password.focus();btn.disabled=false;return;}
    if(!await EduPrivacy.prepare() || !await EduDialog.confirm({title:'Ceri ștergerea contului?',
        message:'Vei fi deconectat acum. Ai '+days+' să ceri anularea la administratorul școlii. Apoi proiectele și fișierele tale vor fi șterse definitiv.',
        confirmLabel:'Da, cer ștergerea',cancelLabel:'Înapoi',danger:true})){
        password.value='';btn.disabled=false;btn.focus();return;
    }
    btn.textContent='Se trimite cererea…';
    try {
        const body=JSON.stringify({password:password.value,confirm:'ȘTERGE'});
        password.value='';
        const res=await fetch('/api/account',{method:'DELETE',headers:getAuthHeaders(),body});
        const data=await res.json();
        if(data.success){
            await EduPrivacy.exit(true,'/auth?deletion=pending');
        } else {
            error.textContent=data.error || 'Cerere neconfirmată.';
            if(data.code==='REAUTH_REQUIRED'||res.status===401)reauth.hidden=false;
        }
    } catch { error.textContent='Conexiune întreruptă. Verifică starea contului înainte să reîncerci.'; }
    finally {btn.disabled=false;btn.textContent='Cer ștergerea contului';}
});
document.getElementById('delete-reauth').addEventListener('click',()=>{
    sessionStorage.setItem('educode_return_to_profile','1');
});

// ─── TOAST ──────────────────────────────────────────
function showToast(msg, type='info') {
    let t = document.getElementById('toast');
    if (!t) {
        t = document.createElement('div'); t.id = 'toast';
        t.style.cssText = `position:fixed;bottom:28px;right:28px;padding:12px 22px;border-radius:10px;
            font-size:13px;font-weight:500;z-index:9999;transition:opacity 0.3s;font-family:Inter,sans-serif;`;
        document.body.appendChild(t);
    }
    t.style.background = type==='success' ? 'rgba(16,185,129,0.2)' : '#1e293b';
    t.style.border     = type==='success' ? '1px solid rgba(16,185,129,0.5)' : '1px solid rgba(255,255,255,0.15)';
    t.style.color      = type==='success' ? '#10b981' : '#fff';
    t.textContent = msg; t.style.opacity = '1';
    clearTimeout(t._t); t._t = setTimeout(() => { t.style.opacity='0'; }, 3000);
}
