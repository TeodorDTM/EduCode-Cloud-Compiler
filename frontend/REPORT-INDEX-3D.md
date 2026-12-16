# EduCode · 3D index and glass authentication

Branch `feat/index-3d` starts at `82f5a8b`. This is a separate, sparse Git worktree. Only files under `frontend/` changed. The site still uses static files without a build step.

The source index at that revision was in English. The follow-up request replaced its copy with a Romanian product presentation. It keeps actual interface labels such as Explorer, Workspace, Build, Run and Terminal. Login and registration still use their original English copy and Romanian validation and API messages. The [pre-change inventory](docs/index-inventory.md) records the source lines and asset sizes.

## Decisions for the owner

These original claims remain **unsupported**. The requested copy rewrite replaces them on the index, including in its metadata. The login and registration aside still contains the startup claim. Decide whether to keep that claim on auth and whether any of the claims below should return after verification. Line numbers refer to the original index.

| Original lines | Claim | Evidence needed |
|---|---|---|
| 9, 210, 262–264, 276–278, 351–352 and the auth aside | “your workspace boots up in under 2 seconds” and “No waiting.” | Cold and warm starts through a usable terminal on representative hardware. The DEMO transcript is simulated. |
| 287–289 | “Your code, files, and terminal history are safely saved in the cloud.” and “∞ SESSION MEMORY” | Actual persistence, quotas, expiry and recovery policy. |
| 298–300 | “Every user gets a strictly isolated container environment. Your data and processes are 100% private.” | Verified isolation and a defined access and retention policy. |

## Presentation

[Watch one browser-recorded loop](qa/presentation.mp4) at 1280 × 800. The recording demonstrates the on-demand, WebGL-free player. The site does not load it. The two 3D modes are captured separately in [A](qa/scene-A.webp) and [B](qa/scene-B.webp).

The six 6-second scenes introduce the browser compiler, cloud files, compiling and running code, CTF package selection, a personal Linux terminal and PC sync. The closing section asks “Ești pregătit?” Each scene takes its title, caption and visual from the same content as the scrollable page. The mock panels never execute student code. The animated header shows the same status labels as the page.

The copy follows the project plan in `docs/PLAN.md` rows 1–5 and the controls in `explorer.html` and `workspace.html`. Run supports C, C++ and Python. The title “Compilează fără limitări” refers to the flexibility of the terminal. Other languages, including Assembly, require their tools to be installed in the student environment. The page makes no promise of preinstalled Assembly support or unlimited resources. The CTF chapter previews a package picker. The animated “synq” badge represents the planned desktop app for automatic saving, cloud backup and two-way sync of selected folders. Both previews are marked “În pregătire”. This change is limited to the presentation.

## Delivery

The revised design restores the original near-black background, white type and buttons, green prompt and cyan punctuation. White particles and glass highlights respond to motion. Both CSS and 3D views use the original `assets/pycpp.png` artwork. The logos float independently against two thin orbits. Their transparent outlines define the edges. The visual reference mentioned in the request was unavailable, so the layout follows the written description. All original files in `assets/` are unchanged. The three illustrations added in the first design pass have been removed.

| Changed or added | Purpose |
|---|---|
| `index.html`, `css/style_index.css`, `js/script_index.js` | Native chapter links, unframed Python and C++ logos, CSS orbits, the synq badge, CTA, clearly labeled demo, quality controls and lazy loading. |
| `auth.html`, `css/style_auth.css`, `js/auth-ui.js`, `js/auth-lights.js` | Login and registration still share `/auth?action=login` and `/auth?action=register`. CSS lights respond to pointer, focus and form states. The API integration, session, password, contact and OAuth code paths are unchanged. |
| `css/glass-tokens.css`, `js/glass-lights.js`, `js/glass-quality.js` | Local type, color, focus, solid panel fallback, pointer updates, idle probe and governor. |
| `js/index-film.js` | Native Web Animations timelines, automatic chapter changes, manual selection, pause and resume, timed code and shell output, and scroll-triggered panel entrances. |
| `js/index-scene.js`, `js/index-motion.js` | Two tilted rings with moving highlights, logo depth simulated using three samples of each silhouette, pointer-driven reflections, white particles, optional bloom, scroll depth, terminal typing and animated project panels. |
| `assets/{logo1,pycpp,ubuntulinux}.webp` | Lightweight encodings of the supplied PNGs. Language logos appear in the opening. The Ubuntu artwork accompanies only the Linux shell demo. Sync uses the existing 298-byte `assets/keyboard.svg`. The original inline social icons remain. |
| `vendor/three-0.180.0/`, `vendor/gsap-3.13.0/`, `vendor/lenis-1.3.11/` | Local, versioned npm distributions with licenses or upstream license banners. GSAP includes ScrollTrigger. Lenis is vendored and left unloaded to keep native scrolling. |
| `vendor/space-grotesk-5.2.5/`, `vendor/jetbrains-mono-5.2.5/` | Local Fontsource variable WOFF2 subsets and licenses. No runtime font service. |
| `docs/index-inventory.md`, `qa/`, `REPORT-INDEX-3D.md` | Inventory, reproducible scripts, 48 WebP screenshots, one MP4 recording and this report. |

### How quality is selected

The first paint is C. On the index an intersection observer waits for the hero. Reduced motion, Save-Data, a 2G hint, ≤2 GB reported memory, ≤2 logical cores or missing observer support keep C. After two frame opportunities and an idle callback, 12 frames must take at most 460 ms. The index checks for a usable WebGL2 context before importing Three.js. A needs at least 50 probe FPS, 8 GB and 6 logical cores. Missing memory or CPU hints cap quality at B. Auth uses the same preference, CPU, memory and timing checks for CSS effects only. It never requests a GL context.

| Tier | Runtime | Measured FPS at 1440 × 900 |
|---|---|---|
| A | Refracted texture coordinates and illuminated logo edges, Fresnel reflections, bloom and 144 white particles. DPR ≤2 and buffer width ≤1400. | **24.57** over 86 frames in 3.500 s |
| B | Single pass with Fresnel and environment reflections, 44 white particles. DPR ≤1.5 and buffer width ≤520. | **56.57** over 198 frames in 3.500 s |
| C | Static logos, glass, white dots, layered gradients, native anchors and CSS scroll depth where supported. Reduced motion removes that depth animation. | No continuous animation loop |

**These are software-renderer results.** The host has no exposed hardware GPU. Headless Brave 159 used SwiftShader for WebGL2. The benchmark invoked each production scene mode directly after six warm-up frames with drawing buffers of 711 × 711 in A and 520 × 520 in B. At twice the display density, B measured 60.00 FPS at 390 × 844 and 58.86 FPS at 1440 × 900. This benchmark isolates the renderer from the governor. Performance varied with host load. An earlier run of the same shader on this machine measured 11.94 FPS in A and 24.00 FPS in B. These measurements do not predict hardware GPU performance.

Two consecutive windows of at least 1.3 s below 36 FPS in A or 22 FPS in B trigger a one-way downgrade. Hiding the document or scrolling the hero off screen suspends the renderer and resets sampling. C removes the canvas presentation, disposes GL resources and restores the static artwork. The player starts automatically in A and B. Only the opening scene uses the WebGL renderer. Pause freezes the timeline and rendering. The presentation never scrolls the page. A fallback to C ends autoplay. On this host the software renderer sometimes started in C or dropped to it during the introduction. Where preferences and resource hints allow motion, Redă demo starts the lightweight animation on demand. Reduced motion, Save-Data, 2G and the weakest device profiles keep manual cuts only. Without JavaScript the full demonstration remains in the normal scroll flow.

### Payload

Measured with [budgets.cjs](qa/budgets.cjs). Each static file was compressed separately with gzip level 9. These estimates exclude HTTP headers and server-injected nonce and bootstrap bytes. The local Express server did not enable gzip.

| Resource group | File bytes | Gzip bytes |
|---|---:|---:|
| Initial index HTML, CSS and JS, all tiers | 61,460 | **20,064** |
| Initial shared auth HTML, CSS and JS, including phone validation | 365,840 | **95,691** |
| Three.js core, renderer and scene, A/B only | 729,148 | **182,746** |
| Optional GSAP, ScrollTrigger and motion code, A/B only | 118,949 | 47,034 |

Both HTML/CSS/JS estimates are below 150 KB gzip. The combined scene and scroll code is 229,780 bytes gzip, below 500 KB. The existing keyboard icon weighs 298 bytes. The WebP images total 28,780 bytes on disk, including the lazy Ubuntu image. The two Latin font files total 62,688 bytes, with another 18,252 bytes for the extended Space Grotesk subset when used. At widths ≥930 CSS pixels and densities ≥1.5 dppx, the hero uses the original 193,686-byte PNG in place of its WebP. The renderer reuses the loaded image for both silhouettes and a blurred alpha channel for monochrome environment reflections. No other texture or model download is required.

## Verification

Brave was driven with dev-browser 1.0.0. [serve.cjs](qa/serve.cjs) starts the project's Express server with the real routes, page middleware and CSP. It isolates SQLite in memory, disables loading the real environment file, substitutes email delivery and container provisioning, and binds to loopback. The sparse checkout uses the optional server path below. All account inputs are synthetic. Screenshots contain no submitted account data.

| Check | Result | Observation |
|---|---|---|
| Index features, assets and auth contract | ran: passed | Three [regression tests](qa/regression.test.cjs) cover Romanian feature copy and links, original asset references and icons, auth text, IDs, fields, provider markup and unchanged integration scripts. |
| Button typography | ran: passed | [Layout checks](qa/buttons.js) covered 25,236 visible controls in Brave at 47 widths from 320 to 1920 CSS px, across both player states and seven auth views. Local fonts ran at 100%, 125%, 150% and 200% root text size. System font fallbacks ran at 100% and 125%. Checked text fragments, clipping, label centering, row width and header overlap. At 200%, long captions can wrap at spaces. |
| Playback and controls | ran: passed | [Player checks](qa/film.js) observed a 36.23 s loop through scenes 0 → 1 → 2 → 3 → 4 → 5 → 0 on the lightweight player. Verified per-scene image sources, borderless logos, the synq badge, changing text masks, no page movement, pause, keyboard resume, next, reduced motion and manual selection at 390 px. Checked the layout of navigation, titles and player controls across all six scenes at 19 widths between 320 and 1440 px. |
| Index, login and register at all three dimensions | ran: passed | [Screens](qa/screens.js) checked layout width, image loads and requests. No horizontal overflow. Default headless Brave chose C on index and CSS A on auth. |
| Five scroll stops | ran: passed | All three widths in C plus a separate enhanced desktop pass. Links below. |
| Pointer, keyboard and focus lights | ran: passed | Changed cursor-light transform on index, pointer coordinates and focus colors on auth. Tab reached visible focus rings. |
| Contrast and solid fallback | ran: passed | [Contrast](qa/contrast.js) sampled 81 text backgrounds at desktop size. Minimum ratios were 6.72 on index, 7.43 on login and 7.39 on register. These are representative samples. Reduced transparency disabled panel blur. Unsupported blur falls back to the default solid token. |
| Console and external requests | ran: passed | No normal navigation errors or warnings. The intentionally blocked scene produced the expected network error. No runtime CDN requests on these screens. |
| Nonblank GL output | ran: passed | [Pixel check](qa/scene.js) sampled every fourth row and column across the drawing buffer. A had 4,139 lit samples of 31,684 and B had 2,203 of 16,900. Both spanned 0–255. The check also requires Python gold and C++ blue in their respective quadrants. |
| High-density texture upload | ran: passed | A 2x image descriptor originally led to a WebGL size mismatch. Picture sources now select the image without scaling its intrinsic dimensions. B passed the color and WebGL checks at 2× density on phone and desktop viewports. |
| Temporary static preview | ran: passed | Sign-in, both registration steps and the updated index loaded through localhost.run. Playback reached the cloud chapter and the synq badge without console errors. The service throttled requests. An initial 53 s full-load check timed out. On retry the index reached DOMContentLoaded in about 26 s and each auth view took about 40–50 s. The separate Cloudflare URL initially failed DNS resolution, then loaded in 808 ms on a later check. Both temporary links expired before the typography pass. The new button checks were run locally. The copy serves only selected public assets. Inputs are read-only, POST returned 405, and API, workspace, session scripts and QA paths returned 404. |
| CPU throttle, sustained low FPS and downgrade | ran: passed | [Governor](qa/governor.js) supplied an 8-core, 8 GB, 60 Hz selection profile, then used real frame timestamps, 6× CPU throttling and added frame work. Observed A → B → C. |
| Pause and resume | ran: passed | Actual offscreen scrolling and manual pause/resume passed. WebGL draw counts stopped and resumed under an injected hidden-document signal. Headless Brave kept GL tabs visible when switching windows, so the real OS tab transition remains unverified. |
| Slow network, weak hardware, Save-Data | ran: passed | [Fallback](qa/fallback.js) used 6× CPU, 350 ms latency, 65,000 B/s down and 30,000 B/s up, cache disabled. Brave lacks the network information API, so 2G and Save-Data hints were supplied in the test. Low-memory and two-core profiles also stayed C with zero GL attempts and zero animation downloads. |
| No JS and reduced motion | ran: passed | Both retained all index headings, terminal copy and native feature links. Changing the motion preference during a live scene returned to C. |
| Failed scene request | ran: passed | Aborting `/js/index-scene.js` left the static illustration visible and the page navigable. |
| Sizes and FPS | ran: passed | Tables above. Hardware GPU timing is unmeasured. |
| Register and login submissions | ran: passed | [Submit checks](qa/submit.js) exercised invalid input, password mismatch and reveal, loading and disabled states, JSON fields, request origin and `X-EduCode-Request: 1`. Both POSTs returned 200. Registration reached verification. The mail fixture marked the synthetic user verified. Login reached the redirect to `/home`, intercepted before loading the dashboard. No live OAuth, email or Docker integration was attempted. |

### Button layout

At 768 CSS px the last two letters of “Compilator” fell onto a second line. The shared body rule allowed a break inside any word, so measuring only the outer width missed it. An additional browser check verified the text inside the chapter buttons, navigation and page actions at every integer width from 580 to 1024 CSS px with the default font size. The player now reserves the intrinsic width of each chapter label. Narrow screens use the existing numbered controls. The navigation uses Space Grotesk for Romanian actions so “ă” comes from the same font as the rest of the label. Login and registration place buttons on separate rows when the current font and icon no longer fit side by side. These changes affect `css/glass-tokens.css`, `css/style_index.css` and `css/style_auth.css`.

Compare the [768 px player](qa/buttons-tablet.webp), [320 px intro at 125%](qa/buttons-mobile.webp), [390 px login at 125%](qa/buttons-login.webp) and [390 px registration at 150%](qa/buttons-register.webp).

### Screenshot links

| Player | Intro | Cloud | Compiler | CTF | Terminal | Sync |
|---|---|---|---|---|---|---|
| Desktop playback | [Intro](qa/film-1440-0.webp) | [Cloud](qa/film-1440-1.webp) | [Compiler](qa/film-1440-2.webp) | [CTF](qa/film-1440-3.webp) | [Terminal](qa/film-1440-4.webp) | [Sync](qa/film-1440-5.webp) |
| Phone, reduced motion | [Intro](qa/film-390-0.webp) | [Cloud](qa/film-390-1.webp) | [Compiler](qa/film-390-2.webp) | [CTF](qa/film-390-3.webp) | [Terminal](qa/film-390-4.webp) | [Sync](qa/film-390-5.webp) |

| Viewport | Intro | 25% | 50% | 75% | 100% | Login | Register |
|---|---|---|---|---|---|---|---|
| 1440 × 900 | [Index](qa/index-1440.webp) | [25](qa/index-1440-25.webp) | [50](qa/index-1440-50.webp) | [75](qa/index-1440-75.webp) | [100](qa/index-1440-100.webp) | [Login](qa/login-1440.webp) | [Register](qa/register-1440.webp) |
| 1024 × 768 | [Index](qa/index-1024.webp) | [25](qa/index-1024-25.webp) | [50](qa/index-1024-50.webp) | [75](qa/index-1024-75.webp) | [100](qa/index-1024-100.webp) | [Login](qa/login-1024.webp) | [Register](qa/register-1024.webp) |
| 390 × 844 | [Index](qa/index-390.webp) | [25](qa/index-390-25.webp) | [50](qa/index-390-50.webp) | [75](qa/index-390-75.webp) | [100](qa/index-390-100.webp) | [Login](qa/login-390.webp) | [Register](qa/register-390.webp) |

Enhanced desktop views include [0%](qa/live-0.webp), [25%](qa/live-25.webp), [50%](qa/live-50.webp), [75%](qa/live-75.webp) and [100%](qa/live-100.webp). Compare [A](qa/scene-A.webp), [B](qa/scene-B.webp) and [mobile B at 2×](qa/scene-mobile.webp). Fallback checks captured the feature anchor with [JS disabled](qa/no-js.webp), [reduced motion](qa/reduce.webp) and a [slow connection](qa/slow.webp).

### Rerun

Run from the branch root with Node 22.22.1 and installed project dependencies. In a full checkout, use `node frontend/qa/serve.cjs`. For this sparse worktree, use the existing server checkout in the first terminal.

```sh
node frontend/qa/serve.cjs /home/teodor/EduCode
```

In a second terminal run the following. The separate SwiftShader profile is for local QA on this Linux host without an exposed GPU.

```sh
export PATH="$HOME/.local/bin:$PATH"
node --test frontend/qa/regression.test.cjs
node frontend/qa/budgets.cjs
for script in screens contrast fallback submit film buttons
do
  dev-browser -b educode-qa --headless -t 90 run "frontend/qa/$script.js"
done
dev-browser chrome --profile synq-software --port 9361 --headless --chrome "$PWD/frontend/qa/brave-software.sh" about:blank
dev-browser --connect 9361 -t 90 run frontend/qa/scene.js
dev-browser --connect 9361 -t 90 run frontend/qa/governor.js
```

No backend change is required for these pages. They use self-hosted scripts, styles, fonts and media under the existing CSP. The project-wide CSP and dependency work tracked in R11 remains separate.
