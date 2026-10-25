/* Local identifier suggestions for the current file; no code leaves the editor. */
(function (root) {
    'use strict';
    const languages = ['python'];
    const keywords = new Set(('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield ' +
        'alignas alignof asm auto bool case catch char char8_t char16_t char32_t const constexpr consteval constinit const_cast decltype default delete do double dynamic_cast enum explicit export extern false float friend goto inline int long mutable namespace new noexcept nullptr operator private protected public register reinterpret_cast requires short signed sizeof static static_assert static_cast struct switch template this thread_local throw true typedef typeid typename union unsigned using virtual void volatile wchar_t _Bool _Complex _Imaginary').split(/\s+/));

    function register(monaco) {
        const cache = new WeakMap();
        function identifiers(model) {
            const version = model.getVersionId();
            const previous = cache.get(model);
            if (previous?.version === version) return previous.symbols;
            const symbols = new Map();
            const lines = model.getLinesContent();
            const tokens = monaco.editor.tokenize(lines.join('\n'), model.getLanguageId());
            lines.forEach((line, lineIndex) => {
                const lineTokens = tokens[lineIndex] || [];
                // Preserve columns while hiding comments, strings and preprocessor text.
                let code = '';
                for (let i = 0; i < lineTokens.length; i++) {
                    const token = lineTokens[i];
                    const value = line.slice(token.offset, lineTokens[i + 1]?.offset ?? line.length);
                    code += /comment|string|metatag/.test(token.type) ? ' '.repeat(value.length) : value;
                }
                for (const match of code.matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu)) {
                    const name = match[0];
                    if (name.length < 2 || keywords.has(name)) continue;
                    let symbol = symbols.get(name);
                    if (!symbol) {
                        symbol = {name, function:false, occurrences:[]};
                        symbols.set(name, symbol);
                    }
                    symbol.function ||= /^\s*\(/.test(code.slice(match.index + name.length));
                    symbol.occurrences.push({line:lineIndex + 1, column:match.index + 1});
                }
            });
            cache.set(model, {version, symbols});
            return symbols;
        }
        const provider = {
            provideCompletionItems(model, position) {
                const word = model.getWordUntilPosition(position);
                if (word.word.length < 2) return {suggestions:[], incomplete:true};
                const prefix = word.word.toLocaleLowerCase();
                const range = {
                    startLineNumber:position.lineNumber, endLineNumber:position.lineNumber,
                    startColumn:word.startColumn,
                    endColumn:model.getWordAtPosition(position)?.endColumn ?? word.endColumn
                };
                const suggestions = [];
                for (const symbol of identifiers(model).values()) {
                    if (!symbol.name.toLocaleLowerCase().startsWith(prefix) || symbol.name === word.word) continue;
                    if (!symbol.occurrences.some(at => at.line !== position.lineNumber || at.column !== word.startColumn)) continue;
                    suggestions.push({
                        label:symbol.name, insertText:symbol.name, range,
                        kind:symbol.function ? monaco.languages.CompletionItemKind.Function : monaco.languages.CompletionItemKind.Variable,
                        detail:symbol.function ? 'Function in this file' : 'Identifier in this file',
                        sortText:'0_' + symbol.name, preselect:true
                    });
                }
                return {suggestions, incomplete:true};
            }
        };
        const registrations = languages.map(language => monaco.languages.registerCompletionItemProvider(language, provider));
        return {dispose:() => registrations.forEach(registration => registration.dispose())};
    }
    root.EduCodeCompletion = {register};
    if (typeof module !== 'undefined') module.exports = root.EduCodeCompletion;
})(typeof window !== 'undefined' ? window : globalThis);
