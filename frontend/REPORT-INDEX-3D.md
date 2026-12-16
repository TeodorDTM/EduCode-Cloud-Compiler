# EduCode · 3D index and glass authentication

Branch `feat/index-3d` starts at `82f5a8b`. This is a separate, sparse Git worktree. Only files under `frontend/` changed. The site still uses static files without a build step.

The source copy at that revision is in English. The auth flow also has Romanian validation and API messages. I kept both languages as found. The [pre-change inventory](docs/index-inventory.md) records the source lines and asset sizes.

## Decisions for the owner

These claims are **unchanged and unsupported** by the measurements in this report. Line numbers refer to the original index. Decide whether to retain them or replace them with verified limits.

| Original lines | Claim | Evidence needed |
|---|---|---|
| 9, 210, 262–264, 276–278, 351–352 and the auth aside | “your workspace boots up in under 2 seconds” and “No waiting.” | Cold and warm starts through a usable terminal on representative hardware. The DEMO transcript is simulated. |
| 287–289 | “Your code, files, and terminal history are safely saved in the cloud.” and “∞ SESSION MEMORY” | Actual persistence, quotas, expiry and recovery policy. |
| 298–300 | “Every user gets a strictly isolated container environment. Your data and processes are 100% private.” | Verified isolation and a defined access and retention policy. |

## Delivery

| Changed or added | Purpose |
|---|---|
| `index.html`, `css/style_index.css`, `js/script_index.js` | Native chapter links, SVG glass stack, orbit layers, CTA, clearly labeled demo, quality controls and lazy loading. |
| `auth.html`, `css/style_auth.css`, `js/auth-ui.js`, `js/auth-lights.js` | Login and registration still share `/auth?action=login` and `/auth?action=register`. CSS lights respond to pointer, focus and form states. The API integration, session, password, contact and OAuth code paths are unchanged. |
| `css/glass-tokens.css`, `js/glass-lights.js`, `js/glass-quality.js` | Local type, color, focus, solid panel fallback, pointer updates, idle probe and governor. |
| `js/index-scene.js`, `js/index-motion.js` | Three extruded slabs, custom optical shaders, studio map, camera movement, particles, optional bloom, scroll reveals, terminal typing, workspace panes, classroom nodes and sync illustration. |
| `assets/{prism,orbit,stars}.svg`, `assets/{logo1,pycpp,ubuntulinux}.webp` | Original vector art and small encodings of the supplied PNGs. The original PNGs, noise texture and inline social icons remain. |
| `vendor/three-0.180.0/`, `vendor/gsap-3.13.0/`, `vendor/lenis-1.3.11/` | Local, versioned npm distributions with licenses or upstream license banners. GSAP includes ScrollTrigger. Lenis is vendored and left unloaded to keep native scrolling. |
| `vendor/space-grotesk-5.2.5/`, `vendor/jetbrains-mono-5.2.5/` | Local Fontsource variable WOFF2 subsets and licenses. No runtime font service. |
| `docs/index-inventory.md`, `qa/`, `REPORT-INDEX-3D.md` | Inventory, reproducible scripts, 31 WebP screenshots and this report. |

### How quality is selected

The first paint is C. On the index an intersection observer waits for the hero. Reduced motion, Save-Data, a 2G hint, ≤2 GB reported memory, ≤2 logical cores or missing observer support keep C. After two frame opportunities and an idle callback, 12 frames must take at most 460 ms. The index checks for a usable WebGL2 context before importing Three.js. A needs at least 50 probe FPS, 8 GB and 6 logical cores. Missing memory or CPU hints cap quality at B. Auth uses the same preference, CPU, memory and timing checks for CSS effects only. It never requests a GL context.

| Tier | Runtime | Measured FPS at 1440 × 900 |
|---|---|---|
| A | Refracted studio lighting, internal light grid, Fresnel reflections, bloom, 200 particles. DPR ≤2 and buffer width ≤1400. | **9.91** over 35 frames in 3.533 s |
| B | Single pass with Fresnel and environment reflections, 52 particles. DPR ≤1.5 and buffer width ≤780. | **29.72** over 104 frames in 3.500 s |
| C | Static SVG, layered gradients, native anchors and CSS scroll depth where supported. Reduced motion removes that depth animation. | No continuous animation loop |

**These are software-renderer results.** The host has no exposed hardware GPU. Headless Brave 159 used SwiftShader for WebGL2. The benchmark invoked each production scene mode directly after six warm-up frames with a 760 × 760 drawing buffer. It isolated the renderer from the governor. These measurements do not predict hardware GPU performance.

Two consecutive windows of at least 1.3 s below 36 FPS in A or 22 FPS in B trigger a one-way downgrade. Hiding the document or scrolling the hero off screen suspends the renderer and resets sampling. C removes the canvas presentation, disposes GL resources and restores the static artwork. The user can also pause motion manually.

### Payload

Measured with [budgets.cjs](qa/budgets.cjs). Each static file was compressed separately with gzip level 9. These estimates exclude HTTP headers and server-injected nonce and bootstrap bytes. The local Express server did not enable gzip.

| Resource group | File bytes | Gzip bytes |
|---|---:|---:|
| Initial index HTML, CSS and JS, all tiers | 55,015 | **17,235** |
| Initial shared auth HTML, CSS and JS, including phone validation | 365,705 | **95,665** |
| Three.js core, renderer and scene, A/B only | 729,624 | **183,149** |
| Optional GSAP, ScrollTrigger and motion code, A/B only | 120,262 | 47,444 |
| Three SVG assets | 7,063 | 2,222 |

Both HTML/CSS/JS estimates are below 150 KB gzip. The combined scene and scroll code is 230,593 bytes gzip, below 500 KB. The WebP images total 28,780 bytes on disk, including the lazy Ubuntu image. The two Latin font files total 62,688 bytes, with another 18,252 bytes for the extended Space Grotesk subset when used. The environment map is generated locally. No remote texture or model is required.

## Verification

Brave was driven with dev-browser 1.0.0. [serve.cjs](qa/serve.cjs) starts the project's Express server with the real routes, page middleware and CSP. It isolates SQLite in memory, disables loading the real environment file, substitutes email delivery and container provisioning, and binds to loopback. The sparse checkout uses the optional server path below. All account inputs are synthetic. Screenshots contain no submitted account data.

| Check | Result | Observation |
|---|---|---|
| Original copy, assets and auth contract | ran: passed | Two [regression tests](qa/regression.test.cjs) compare against the original revision, including IDs, fields, provider markup and unchanged integration scripts. |
| Index, login and register at all three dimensions | ran: passed | [Screens](qa/screens.js) checked layout width, image loads and requests. No horizontal overflow. Default headless Brave chose C on index and CSS B on auth. |
| Five scroll stops | ran: passed | All three widths in C plus a separate enhanced desktop pass. Links below. |
| Pointer, keyboard and focus lights | ran: passed | Changed cursor-light transform on index, pointer coordinates and focus colors on auth. Tab reached visible focus rings. |
| Contrast and solid fallback | ran: passed | [Contrast](qa/contrast.js) sampled 57 text backgrounds at desktop size. Minimum ratios were 9.28 on index, 10.04 on login and 9.91 on register. These are representative samples. Reduced transparency disabled panel blur. Unsupported blur falls back to the default solid token. |
| Console and external requests | ran: passed | No normal navigation errors or warnings. The intentionally blocked scene produced the expected network error. No runtime CDN requests on these screens. |
| Nonblank GL output | ran: passed | [Pixel check](qa/scene.js) sampled the center 64 × 64 pixels. Both had 4,096 lit pixels. Red channel ranged from 22 to 255 in A and 16 to 237 in B. |
| CPU throttle, sustained low FPS and downgrade | ran: passed | [Governor](qa/governor.js) supplied an 8-core, 8 GB, 60 Hz selection profile, then used real frame timestamps, 6× CPU throttling and added frame work. Observed A → B → C. |
| Pause and resume | ran: passed | Actual offscreen scrolling and manual pause/resume passed. WebGL draw counts stopped and resumed under an injected hidden-document signal. Headless Brave kept GL tabs visible when switching windows, so the real OS tab transition remains unverified. |
| Slow network, weak hardware, Save-Data | ran: passed | [Fallback](qa/fallback.js) used 6× CPU, 350 ms latency, 65,000 B/s down and 30,000 B/s up, cache disabled. Brave lacks the network information API, so 2G and Save-Data hints were supplied in the test. Low-memory and two-core profiles also stayed C with zero GL attempts and zero animation downloads. |
| No JS and reduced motion | ran: passed | Both retained all index headings, terminal copy and native feature links. Changing the motion preference during a live scene returned to C. |
| Failed scene request | ran: passed | Aborting `/js/index-scene.js` left the static illustration visible and the page navigable. |
| Sizes and FPS | ran: passed | Tables above. Hardware GPU timing is unmeasured. |
| Register and login submissions | ran: passed | [Submit checks](qa/submit.js) exercised invalid input, password mismatch and reveal, loading and disabled states, JSON fields, request origin and `X-EduCode-Request: 1`. Both POSTs returned 200. Registration reached verification. The mail fixture marked the synthetic user verified. Login reached the redirect to `/home`, intercepted before loading the dashboard. No live OAuth, email or Docker integration was attempted. |

### Screenshot links

| Viewport | Intro | 25% | 50% | 75% | 100% | Login | Register |
|---|---|---|---|---|---|---|---|
| 1440 × 900 | [Index](qa/index-1440.webp) | [25](qa/index-1440-25.webp) | [50](qa/index-1440-50.webp) | [75](qa/index-1440-75.webp) | [100](qa/index-1440-100.webp) | [Login](qa/login-1440.webp) | [Register](qa/register-1440.webp) |
| 1024 × 768 | [Index](qa/index-1024.webp) | [25](qa/index-1024-25.webp) | [50](qa/index-1024-50.webp) | [75](qa/index-1024-75.webp) | [100](qa/index-1024-100.webp) | [Login](qa/login-1024.webp) | [Register](qa/register-1024.webp) |
| 390 × 844 | [Index](qa/index-390.webp) | [25](qa/index-390-25.webp) | [50](qa/index-390-50.webp) | [75](qa/index-390-75.webp) | [100](qa/index-390-100.webp) | [Login](qa/login-390.webp) | [Register](qa/register-390.webp) |

Enhanced desktop views include [0%](qa/live-0.webp), [25%](qa/live-25.webp), [50%](qa/live-50.webp), [75%](qa/live-75.webp) and [100%](qa/live-100.webp). Compare [A](qa/scene-A.webp) and [B](qa/scene-B.webp). Fallback checks captured the feature anchor with [JS disabled](qa/no-js.webp), [reduced motion](qa/reduce.webp) and a [slow connection](qa/slow.webp).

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
for script in screens contrast fallback submit
do
  dev-browser -b educode-qa --headless -t 90 run "frontend/qa/$script.js"
done
dev-browser chrome --profile synq-software --port 9361 --headless --chrome "$PWD/frontend/qa/brave-software.sh" about:blank
dev-browser --connect 9361 -t 90 run frontend/qa/scene.js
dev-browser --connect 9361 -t 90 run frontend/qa/governor.js
```

No backend change is required for these pages. They use self-hosted scripts, styles, fonts and media under the existing CSP. The project-wide CSP and dependency work tracked in R11 remains separate.
