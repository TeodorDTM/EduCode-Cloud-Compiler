# EduCode editor themes

Ten additional dark palettes are bundled locally for Monaco. Existing themes and stored identifiers remain compatible. Choose **Settings → Editor → Theme**; the code sample previews the selection immediately, while the existing settings queue saves it locally and to the account. Reopen the workspace to apply it to the editor.

These are EduCode palette adaptations, not installed VS Code extensions. Monaco uses its own token names; TextMate scopes, proprietary extension functionality and SynthWave's optional glow are not included. No external scripts or runtime theme downloads were added.

## Selection and sources — 25 October 2026

Popularity is a selection criterion, not a claim of an exact universal top ten. Existing popular palettes (GitHub Dark, One Dark, Dracula and Monokai) are retained; this selection adds ten different choices. VS Code's theme gallery lists these projects: https://vscodethemes.com/ . Marketplace counts differ between variants, bundles and icon themes and were not treated as a universal ranking.

| Added palette | Original project |
| --- | --- |
| Tokyo Night | https://github.com/tokyo-night/tokyo-night-vscode-theme |
| Night Owl | https://github.com/sdras/night-owl-vscode-theme |
| Ayu Dark | https://github.com/ayu-theme/vscode-ayu |
| Nord | https://github.com/nordtheme/visual-studio-code |
| Catppuccin Mocha | https://github.com/catppuccin/vscode |
| Gruvbox Dark | https://github.com/jdinhlife/vscode-theme-gruvbox |
| Solarized Dark | https://github.com/microsoft/vscode/tree/main/extensions/theme-solarized-dark |
| Cobalt2 | https://github.com/wesbos/cobalt2-vscode |
| SynthWave ’84 | https://github.com/robb0wen/synthwave-vscode |
| Winter Is Coming (dark blue) | https://github.com/johnpapa/vscode-winteriscoming |

`frontend/js/editor-themes.js` is the shared catalog for backend validation and workspace registration. Its new definitions cover lexical syntax, selections, caret, line numbers, suggestions, hover widgets and bracket matching. Highlighting follows the token information supplied by each Monaco language grammar; a theme does not add semantic token analysis.

Verification: `node --test tests/editor-themes.test.js tests/settings.test.js` uses an isolated in-memory database and verifies that each new identifier is accepted and survives an authenticated save/read. No production server or public tunnel is needed.
