/* Contact validation only; forms disable autofill and do not store input history. */
(function () {
    'use strict';
    const select = document.getElementById('reg-country');
    const phone = document.getElementById('reg-phone');
    const names = new Intl.DisplayNames(['en'], {type:'region'});
    const countries = libphonenumber.getCountries().sort((a,b) => names.of(a).localeCompare(names.of(b)));
    countries.forEach(country => {
        const option = document.createElement('option');
        option.value = country;
        option.textContent = `${names.of(country)} (+${libphonenumber.getCountryCallingCode(country)})`;
        select.append(option);
    });
    select.value = 'RO';
    const picker = EduSelect.enhance(select);
    function validate(input) {
        input.value = input.value.trim();
        input.setCustomValidity('');
        try {
            if (input.type === 'email' && input.value.trim()) ContactPolicy.email(input.value);
            if (input === phone && input.value.trim()) ContactPolicy.phone(input.value, select.value);
        } catch (error) { input.setCustomValidity(error.message); }
        const invalid = !input.validity.valid;
        input.setAttribute('aria-invalid', String(invalid));
        document.getElementById(input.id + '-validation').textContent = invalid ? (input.validationMessage || 'Check this field.') : '';
        return !invalid;
    }
    const inputs = [...document.querySelectorAll('input:not([type="password"]):not([data-code-input])')];
    inputs.forEach(input => {
        const error = document.createElement('p');
        error.id = input.id + '-validation'; error.className = 'contact-error'; error.setAttribute('aria-live','polite');
        input.closest('.field').append(error);
        input.setAttribute('aria-describedby', error.id);
        input.addEventListener('blur', () => { if(input.value || input.getAttribute('aria-invalid') === 'true') validate(input); });
        input.addEventListener('input', () => { input.setCustomValidity(''); if(input.getAttribute('aria-invalid') === 'true') validate(input); });
    });
    // A pasted international number also updates the selected country.
    phone.addEventListener('change', () => {
        if (phone.value.trim().startsWith('+')) {
            const parsed = libphonenumber.parsePhoneNumberFromString(phone.value.trim(), {extract:false});
            if (parsed?.isValid() && parsed.country) {
                select.value = parsed.country; phone.value = parsed.nationalNumber; picker.sync();
            }
        }
        validate(phone);
    });
    select.addEventListener('change', () => { if(phone.value) validate(phone); });
    document.querySelectorAll('.auth-panel form').forEach(form => form.addEventListener('submit', event => {
        const invalid = inputs.filter(input => form.contains(input)).filter(input => !validate(input));
        if (invalid.length) { event.preventDefault(); event.stopImmediatePropagation(); invalid[0].focus(); }
    }, true));
}());
