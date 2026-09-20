(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('libphonenumber-js/max'));
    else root.ContactPolicy = factory(root.libphonenumber);
}(typeof window === 'undefined' ? globalThis : window, function (phones) {
    'use strict';
    function email(value) {
        if (typeof value !== 'string') throw Error('Enter a valid email address.');
        const address = value.trim();
        const parts = address.split('@');
        if (address.length > 254 || parts.length !== 2 || parts[0].length > 64 ||
            !/^[a-zA-Z0-9!#$%&'*+\/=?^_`{|}~.-]+$/.test(parts[0]) ||
            parts[0].startsWith('.') || parts[0].endsWith('.') || parts[0].includes('..') ||
            !parts[1].includes('.') || !parts[1].split('.').every(label => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label))) {
            throw Error('Enter a valid email address.');
        }
        return address.toLowerCase();
    }
    function phone(value, country = 'RO') {
        if (value === '' || value == null) return '';
        if (typeof value !== 'string' || value.length > 40 || !/^[+\d\s().-]+$/.test(value)) throw Error('Enter a valid phone number.');
        if (!phones.isSupportedCountry(country)) throw Error('Choose a valid country.');
        const parsed = phones.parsePhoneNumberFromString(value.trim(), {defaultCountry:country, extract:false});
        if (!parsed || !parsed.isValid() || parsed.ext) throw Error('Enter a valid phone number for the selected country.');
        return parsed.number;
    }
    return {email, phone};
}));
