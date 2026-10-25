/* Local Monaco palette adaptations. Sources and scope: EDITOR_THEMES.md. */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.EduEditorThemes = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const definitions = {
            'monokai': {
                base:'vs-dark', inherit:true,
                rules:[
                    {token:'comment',   foreground:'75715e', fontStyle:'italic'},
                    {token:'string',    foreground:'e6db74'},
                    {token:'keyword',   foreground:'f92672', fontStyle:'bold'},
                    {token:'number',    foreground:'ae81ff'},
                    {token:'type',      foreground:'66d9ef', fontStyle:'italic'},
                    {token:'function',  foreground:'a6e22e'},
                    {token:'variable',  foreground:'f8f8f2'},
                    {token:'operator',  foreground:'f92672'},
                ],
                colors:{
                    'editor.background':'#272822','editor.foreground':'#f8f8f2',
                    'editorLineNumber.foreground':'#90908a',
                    'editor.lineHighlightBackground':'#3e3d32',
                    'editor.selectionBackground':'#49483e',
                    'editorCursor.foreground':'#f8f8f0',
                }
            },
            'github-dark': {
                base:'vs-dark', inherit:true,
                rules:[
                    {token:'comment',  foreground:'8b949e', fontStyle:'italic'},
                    {token:'string',   foreground:'a5d6ff'},
                    {token:'keyword',  foreground:'ff7b72', fontStyle:'bold'},
                    {token:'number',   foreground:'79c0ff'},
                    {token:'type',     foreground:'ffa657'},
                    {token:'function', foreground:'d2a8ff'},
                ],
                colors:{
                    'editor.background':'#0d1117','editor.foreground':'#c9d1d9',
                    'editorLineNumber.foreground':'#484f58',
                    'editor.lineHighlightBackground':'#161b22',
                    'editor.selectionBackground':'#264f78',
                    'editorCursor.foreground':'#58a6ff',
                }
            },
            'one-dark': {
                base:'vs-dark', inherit:true,
                rules:[
                    {token:'comment',  foreground:'5c6370', fontStyle:'italic'},
                    {token:'string',   foreground:'98c379'},
                    {token:'keyword',  foreground:'c678dd', fontStyle:'bold'},
                    {token:'number',   foreground:'d19a66'},
                    {token:'type',     foreground:'e5c07b'},
                    {token:'function', foreground:'61afef'},
                    {token:'variable', foreground:'e06c75'},
                ],
                colors:{
                    'editor.background':'#282c34','editor.foreground':'#abb2bf',
                    'editorLineNumber.foreground':'#4b5263',
                    'editor.lineHighlightBackground':'#2c313c',
                    'editor.selectionBackground':'#3e4451',
                    'editorCursor.foreground':'#528bff',
                }
            },
            'dracula': {
                base:'vs-dark', inherit:true,
                rules:[
                    {token:'comment',  foreground:'6272a4', fontStyle:'italic'},
                    {token:'string',   foreground:'f1fa8c'},
                    {token:'keyword',  foreground:'ff79c6', fontStyle:'bold'},
                    {token:'number',   foreground:'bd93f9'},
                    {token:'type',     foreground:'8be9fd', fontStyle:'italic'},
                    {token:'function', foreground:'50fa7b'},
                    {token:'variable', foreground:'f8f8f2'},
                    {token:'operator', foreground:'ff79c6'},
                ],
                colors:{
                    'editor.background':'#282a36','editor.foreground':'#f8f8f2',
                    'editorLineNumber.foreground':'#6272a4',
                    'editor.lineHighlightBackground':'#44475a',
                    'editor.selectionBackground':'#44475a',
                    'editorCursor.foreground':'#f8f8f0',
                }
            },
            'github-light': {
                base:'vs', inherit:true,
                rules:[
                    {token:'comment',  foreground:'6e7781', fontStyle:'italic'},
                    {token:'string',   foreground:'0a3069'},
                    {token:'keyword',  foreground:'cf222e', fontStyle:'bold'},
                    {token:'number',   foreground:'0550ae'},
                    {token:'type',     foreground:'953800'},
                    {token:'function', foreground:'8250df'},
                ],
                colors:{
                    'editor.background':'#ffffff','editor.foreground':'#24292f',
                    'editorLineNumber.foreground':'#8c959f',
                    'editor.lineHighlightBackground':'#f6f8fa',
                    'editor.selectionBackground':'#b6d7ff',
                    'editorCursor.foreground':'#24292f',
                }
            },
            'solarized-light': {
                base:'vs', inherit:true,
                rules:[
                    {token:'comment',  foreground:'93a1a1', fontStyle:'italic'},
                    {token:'string',   foreground:'2aa198'},
                    {token:'keyword',  foreground:'859900', fontStyle:'bold'},
                    {token:'number',   foreground:'d33682'},
                    {token:'type',     foreground:'b58900'},
                    {token:'function', foreground:'268bd2'},
                ],
                colors:{
                    'editor.background':'#fdf6e3','editor.foreground':'#657b83',
                    'editorLineNumber.foreground':'#93a1a1',
                    'editor.lineHighlightBackground':'#eee8d5',
                    'editor.selectionBackground':'#d3ebff',
                    'editorCursor.foreground':'#657b83',
                }
            },
        };
    // background, foreground, comment, string, keyword, number, type, function, accent, selection
    const palettes = {
        'tokyo-night': ['1a1b26','c0caf5','737aa2','9ece6a','bb9af7','ff9e64','2ac3de','7aa2f7','7aa2f7','33467c'],
        'night-owl': ['011627','d6deeb','637777','ecc48d','c792ea','f78c6c','addb67','82aaff','7fdbca','1d3b53'],
        'ayu-dark': ['0b0e14','bfbdb6','626a73','aad94c','ff8f40','d2a6ff','59c2ff','ffb454','e6b450','273747'],
        'nord': ['2e3440','d8dee9','7b88a1','a3be8c','81a1c1','b48ead','8fbcbb','88c0d0','88c0d0','434c5e'],
        'catppuccin-mocha': ['1e1e2e','cdd6f4','7f849c','a6e3a1','cba6f7','fab387','f9e2af','89b4fa','cba6f7','45475a'],
        'gruvbox-dark': ['282828','ebdbb2','928374','b8bb26','fb4934','d3869b','fabd2f','b8bb26','fe8019','504945'],
        'solarized-dark': ['002b36','839496','586e75','2aa198','859900','d33682','b58900','268bd2','2aa198','073642'],
        'cobalt2': ['193549','ffffff','8299a8','a5ff90','ff9d00','ff628c','ffc600','ffc600','ffc600','0d3a58'],
        'synthwave-84': ['262335','ffffff','848bbd','ff8b39','f92aad','f97e72','f4eee4','36f9f6','ff7edb','463465'],
        'winter-is-coming': ['011627','d6deeb','80969c','ecc48d','c792ea','f78c6c','ffcb8b','82aaff','80a4c2','1d3b53']
    };
    for (const [id, p] of Object.entries(palettes)) {
        const [bg,fg,comment,string,keyword,number,type,fn,accent,selection] = p;
        const rules = [['comment',comment,'italic'],['string',string],['string.escape',number],
            ['keyword',keyword],['keyword.control',keyword],['number',number],['number.hex',number],
            ['type',type],['type.identifier',type],['identifier',fg],['function',fn],['variable',fg],
            ['constant',number],['predefined',type],['annotation',type],['operator',keyword],
            ['delimiter',fg],['delimiter.bracket',fg],['invalid','f44747']]
            .map(([token,foreground,fontStyle]) => ({token,foreground,...(fontStyle ? {fontStyle} : {})}));
        definitions[id] = {base:'vs-dark',inherit:true,rules,colors:{
            'editor.background':'#'+bg,'editor.foreground':'#'+fg,
            'editorLineNumber.foreground':'#'+comment,'editorLineNumber.activeForeground':'#'+fg,
            'editorCursor.foreground':'#'+accent,'editor.selectionBackground':'#'+selection,
            'editor.inactiveSelectionBackground':'#'+selection+'88','editor.lineHighlightBackground':'#'+selection+'44',
            'editorIndentGuide.background':'#'+comment+'44','editorIndentGuide.activeBackground':'#'+comment,
            'editorWhitespace.foreground':'#'+comment+'66','editorBracketMatch.background':'#'+selection,
            'editorBracketMatch.border':'#'+accent,'editorWidget.background':'#'+bg,
            'editorWidget.foreground':'#'+fg,'editorWidget.border':'#'+selection,
            'editorSuggestWidget.background':'#'+bg,'editorSuggestWidget.foreground':'#'+fg,
            'editorSuggestWidget.selectedBackground':'#'+selection,'editorSuggestWidget.highlightForeground':'#'+accent,
            'editorSuggestWidget.border':'#'+selection,'editorHoverWidget.background':'#'+bg,
            'editorHoverWidget.foreground':'#'+fg,'editorHoverWidget.border':'#'+selection,
            'peekViewEditor.background':'#'+bg,'peekViewResult.background':'#'+bg,
            'peekView.border':'#'+accent,'minimap.selectionHighlight':'#'+selection
        }};
    }
    const ids = Object.freeze(['vs-dark',...Object.keys(definitions),'vs','hc-black','hc-light']);
    function resolve(id) { return ids.includes(id) ? id : 'vs-dark'; }
    function register(monaco) {
        for (const [id, definition] of Object.entries(definitions)) monaco.editor.defineTheme(id, definition);
    }
    function preview(container, id) {
        if (!container) return;
        const theme = definitions[resolve(id)];
        const light = ['vs','hc-light'].includes(id);
        container.style.background = theme?.colors['editor.background'] || (light ? '#ffffff' : '#1e1e1e');
        container.style.color = theme?.colors['editor.foreground'] || (light ? '#24292f' : '#d4d4d4');
        for (const span of container.querySelectorAll('[data-token]')) {
            const rule = theme?.rules.find(r => r.token === span.dataset.token);
            span.style.color = rule ? '#' + rule.foreground : '';
            span.style.fontStyle = rule?.fontStyle?.includes('italic') ? 'italic' : '';
        }
    }
    return {ids,definitions,register,resolve,preview};
});
