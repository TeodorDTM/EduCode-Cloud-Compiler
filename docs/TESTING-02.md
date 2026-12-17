# Sarcina 02 · Inventarul testelor și auditul Git

Într-o clonă cu o singură revizie, [comenzile de verificare](TESTING.md) au trecut cu **274/274 offline și 38/38 pe 127.0.0.1**. După instalare și teste, `git status --short` a rămas gol. Într-o clonă de control, `npm test` a ieșit cu codul 1 pentru o cale schimbată, un fișier fără cazuri, un import inexistent și reducerea numărului de teste infra la 53.

La `64678b7`, cu fișierele locale existente, `npm test` accepta 5 din 8 căi, dintre care numai 3 erau versionate. Lipseau `code-completion`, `language-server` și `semantic-editor`. Comanda `test:language` eșua pentru că lipseau ultimele două și variantele `language-server-socket` și `language-server-docker`. Comenzile care indicau fișiere absente au fost retrase. Nu există acoperire demonstrată pentru aceste cinci fișiere.

| Suită offline | Înainte | Acum |
|---|---|---:|
| `infra/verify/test_offline.py` | Rulare separată. Cele 54 depindeau de modificările locale din sarcina 05, incluse acum în `73651b5` | 54 |
| `test_sandbox_host.py` | Numai `test:sandbox` | 32 |
| `sandbox-verification`, `sandbox-policy` | 106 în npm. Cele 20 locale apelau o funcție eliminată. Acum folosesc aceeași configurație simulată și politica actuală | 126 |
| `build-diagnostics`, `workspace-tab-order` | Ambele fișiere în npm, 3 + 1 cazuri | 4 |
| Aplicație în `tests/` | `workspace-state` (12) și `terminal-sessions` (3) selectate doar local. Omise din npm — `auth-controller` (6), `auth-integration` (10), `contact-policy` (3), `mobile-viewport` (1), `password-policy` (1), `profile-actions` (4), `settings` (4), `workspace-terminals` (3) | 47 |
| `frontend/qa/regression.test.cjs` | Rulare separată, dependentă de `git show 82f5a8b`. Fragmentele HTML și amprentele SHA-256 ale celor cinci scripturi sunt în [fișierul de referință](../tests/fixtures/frontend-82f5a8b.json) | 3 |
| `tools/test_{hygiene,lab,selection}.py` | Noi | 8 |

**Integrări separate.** Cele cinci fișiere locale `account-settings` (6), `security` (13), `oauth` (7), `project-destinations` (6) și `project-preview` (5) nu erau colectate. Acum au sufixul `.loopback.test.js`. Al șaselea, `browser-fixtures`, verifică accesul la mostre. Originalul PDF local conținea date de contact. Testele folosesc un document sintetic de 14 pagini.

**Docker vechi, blocat.** `test:docker` selecta `build-diagnostics-docker` și `docker-files`, ultimul doar local. Celelalte șase erau `account-deletion-docker`, `file-security-docker`, `project-destinations-docker`, `project-snippet-docker`, `project-terminal-docker` și `sudo-runtime-docker`. Toate opt au fost păstrate. Creează direct containere sau cer API-uri retrase, fără dovezile de izolare din sarcina 01. [Protecția comună](../tests/legacy-docker.cjs) refuză execuția înainte de operații Docker. Portarea rămâne deschisă.

**Browser manual.** Fostul `test:browser` doar pornea `tests/browser-server.js`. Paginile locale pentru Workspace, terminal, avatar, Home, destinații, stocare, selectoare, previzualizare, audio și observatori rămân separate. Simulările vechi care așteaptă tokenuri în browser sunt incompatibile cu sesiunile curente prin cookie. Nu le-am inclus în numărul de teste trecute. Pentru pagina publică, [instrucțiunile QA](../frontend/REPORT-INDEX-3D.md#rerun) acoperă `screens`, `contrast`, `fallback`, `submit`, `film`, `buttons`, `scene` și `governor`. `budgets.cjs` măsoară dimensiuni.

## Igiena Git

Copiază [.env.example](../.env.example) în `.env` numai pentru aplicație. Păstrează local secretele, bazele de date, copiile de siguranță, pachetele extrase, rapoartele de laborator și capturile. Scripturile de rescriere, copiile din `tests/backups/` și serverele istorice `explorer-design-server.js`, `oauth-ui-server.js` și `sidebar-transition-server.js` rămân excluse. `git diff --name-only --diff-filter=D 5fa1e9b^ 5fa1e9b` enumeră exact cele 48 de capturi WebP și `frontend/qa/presentation.mp4` scoase din index prin `git rm --cached`. Fișierele locale au rămas pe disc.

Auditul surselor și al obiectelor accesibile prin `git rev-list --objects --all` a verificat căi, chei private, tokenuri cunoscute, URL-uri cu autentificare și valori literale de acreditări. Nu am identificat acreditări reale de rotit. [backend/services/security.js, linia 60](../backend/services/security.js#L60), din `c8025d4`, conține o valoare publică de rezervă pentru HMAC în dezvoltare. Producția refuză lipsa cheii. Folosește o valoare aleatorie proprie pentru `JWT_SECRET`. Valorile de test sunt sintetice. Istoricul a rămas intact. Verificarea după tipare nu garantează detectarea valorilor opace, codificate sau din arhive.


<details>
<summary>Lista completă a fișierelor scoase din index</summary>

```text
frontend/qa/buttons-login.webp
frontend/qa/buttons-mobile.webp
frontend/qa/buttons-register.webp
frontend/qa/buttons-tablet.webp
frontend/qa/film-1440-0.webp
frontend/qa/film-1440-1.webp
frontend/qa/film-1440-2.webp
frontend/qa/film-1440-3.webp
frontend/qa/film-1440-4.webp
frontend/qa/film-1440-5.webp
frontend/qa/film-390-0.webp
frontend/qa/film-390-1.webp
frontend/qa/film-390-2.webp
frontend/qa/film-390-3.webp
frontend/qa/film-390-4.webp
frontend/qa/film-390-5.webp
frontend/qa/index-1024-100.webp
frontend/qa/index-1024-25.webp
frontend/qa/index-1024-50.webp
frontend/qa/index-1024-75.webp
frontend/qa/index-1024.webp
frontend/qa/index-1440-100.webp
frontend/qa/index-1440-25.webp
frontend/qa/index-1440-50.webp
frontend/qa/index-1440-75.webp
frontend/qa/index-1440.webp
frontend/qa/index-390-100.webp
frontend/qa/index-390-25.webp
frontend/qa/index-390-50.webp
frontend/qa/index-390-75.webp
frontend/qa/index-390.webp
frontend/qa/live-0.webp
frontend/qa/live-100.webp
frontend/qa/live-25.webp
frontend/qa/live-50.webp
frontend/qa/live-75.webp
frontend/qa/login-1024.webp
frontend/qa/login-1440.webp
frontend/qa/login-390.webp
frontend/qa/no-js.webp
frontend/qa/presentation.mp4
frontend/qa/reduce.webp
frontend/qa/register-1024.webp
frontend/qa/register-1440.webp
frontend/qa/register-390.webp
frontend/qa/scene-A.webp
frontend/qa/scene-B.webp
frontend/qa/scene-mobile.webp
frontend/qa/slow.webp
```

</details>
