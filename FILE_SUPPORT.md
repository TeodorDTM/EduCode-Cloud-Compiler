# Workspace file support

Explorer can open any regular workspace file. Execution remains limited to `.c`, `.cpp` and `.py`; other programming languages are editable only.

- Text: UTF-8 files up to 5 MiB, including unknown extensions and extensionless files. Monaco syntax highlighting covers common source, markup and configuration languages. Binary/control-byte content is never opened as editable text.
- Images: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO and SVG, subject to browser decoding support. SVG is displayed as an image, never inline page markup.
- Audio: MP3, WAV, OGG, M4A, AAC, FLAC, Opus; video: MP4, WebM, OGV, MOV, M4V. Codec support depends on the browser.
- PDF: local PDF.js canvas rendering, page selector, previous/next page, rotation, zoom and fullscreen. Password-protected files have a clear download fallback. Text selection and PDF forms are not yet implemented.
- Word: DOCX semantic preview (not exact Word pagination), one scroll area and zoom over document content. DOMPurify filters to inert formatting and embedded raster images; Shadow DOM isolates styles. Active content and external resources are removed.
- Spreadsheets: XLSX, XLS, XLSB, XLSM and ODS. Sheet selector, formatted cell values; up to 50 sheets, 500 rows and 100 columns per sheet. No macro execution, formula recalculation, charts or full Excel layout.
- CSV/TSV: text editing.
- Other files, including DOC, PPT/PPTX, archives and unsupported images: information and original download. No built-in preview is claimed for these formats.

Office preview limit: 20 MiB, 20-second worker deadline. Text files over 5 MiB use download fallback. Original download limit: 150 MiB. Media/downloads currently load the complete file into memory; range streaming is not implemented.

Preview tabs persist paths and navigation state (zoom, rotation, PDF page, sheet, scroll and audio position), never binary contents, and do not participate in file autosave. Restored audio stays paused. File inspection and download endpoints authenticate with the session token and use the existing descriptor-based no-symlink workspace file access.

## Preview controls and transfers

Images, PDF, DOCX, spreadsheets and video support Ctrl/Cmd + wheel, zoom presets, actual size, fit and fullscreen. Images/PDF also support drag to pan and rotation. The Monaco text editor supports Ctrl + wheel font zoom. Clicking the current preview tab leaves it mounted; Reload explicitly refetches the file.

Audio has real decoded waveform peaks, play/pause, seek, volume/mute, speed, loop and keyboard shortcuts. Ctrl/Cmd + wheel zooms the waveform time axis; Shift + wheel pans it. Waveform analysis skips files over 24 MiB or 12 minutes to bound decoded memory; supported audio still plays. Codec support is browser-dependent.

Explorer has a serial upload queue with captured destination, per-file progress and results, duplicate pending-file protection and cancellation of waiting files. The active upload completes when the modal is closed. Workspace supports one upload at a time with progress and explicit retry/error states. Zero-byte files are accepted. Upload transport remains base64 JSON; resumable chunked upload is not implemented.

## Vendored libraries

- SheetJS CE 0.20.3: https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js (Apache-2.0; license in frontend/vendor).
- Mammoth 1.11.0: https://cdn.jsdelivr.net/npm/mammoth@1.11.0/mammoth.browser.min.js (BSD-2-Clause; license in frontend/vendor).

- PDF.js 6.3.289: https://www.npmjs.com/package/pdfjs-dist/v/6.3.289 (Apache-2.0; bundled worker, CMaps, standard fonts and WASM).
- DOMPurify 3.4.15: https://www.npmjs.com/package/dompurify/v/3.4.15 (Apache-2.0/MPL-2.0). Its ES module is loaded lazily for DOCX; a classic UMD script after RequireJS would conflict with Monaco.

Libraries are served locally; Office conversion and PDF parsing use workers. Documents are not uploaded to third-party conversion services.

## Verification

The existing local `tests/` directory is ignored by this repository. Tests there were extended for preview state, binary round trips, no-symlink reads, Office worker conversion, and safe rendering. Run `npm test`, `npm run test:docker`, then `npm run test:browser` and visit `/tests/browser.html`  , `/tests/preview-browser.html` and `/tests/audio-preview-browser.html` on port 3107.
