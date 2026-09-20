(function (root) {
    const rules = [
        {key:'length', label:'Minim 12 caractere', test:value=>[...value].length>=12},
        {key:'upper', label:'Cel puțin o literă mare', test:value=>/\p{Lu}/u.test(value)},
        {key:'lower', label:'Cel puțin o literă mică', test:value=>/\p{Ll}/u.test(value)},
        {key:'digit', label:'Cel puțin o cifră', test:value=>/[0-9]/.test(value)},
        {key:'special', label:'Cel puțin un caracter special', test:value=>/[^\p{L}\p{N}\s]/u.test(value)}
    ];
    function validate(value) {
        if(typeof value!=='string'||[...value].length>128)throw Error('Parola poate avea maximum 128 de caractere.');
        if(rules.some(rule=>!rule.test(value)))throw Error('Parola trebuie să aibă minimum 12 caractere, litere mari și mici, o cifră și un caracter special.');
        return value;
    }
    const policy={rules,validate};
    if(typeof module==='object'&&module.exports)module.exports=policy;
    else root.PasswordPolicy=policy;
})(typeof window==='object'?window:globalThis);
