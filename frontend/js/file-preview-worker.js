/* Office parsing runs off the UI thread, with a deadline enforced by the caller. */
self.onmessage = async ({data}) => {
    try {
        if (data.kind === 'word') {
            importScripts('../vendor/mammoth.browser.min.js');
            const result = await mammoth.convertToHtml({arrayBuffer:data.buffer}, {externalFileAccess:false});
            postMessage({html:result.value});
        } else {
            importScripts('../vendor/xlsx.full.min.js');
            const book = XLSX.read(data.buffer, {type:'array', sheetRows:501, cellHTML:false, cellFormula:false});
            const sheets = book.SheetNames.slice(0,50).map(name => {
                const sheet = book.Sheets[name];
                const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
                range.e.r = Math.min(range.e.r, range.s.r + 499);
                range.e.c = Math.min(range.e.c, range.s.c + 99);
                return {name, rows:XLSX.utils.sheet_to_json(sheet, {header:1, range, raw:false, defval:''})};
            });
            postMessage({sheets});
        }
    } catch (error) { postMessage({error:error.message}); }
};
