# Rezultate și verificări manuale · 16 și 17

Ramură `codex/shared-privacy-deletion`, bază `main` la `10da1c0`. [Inventar, retenție și amenințări](PRIVACY-1617.md) · [procedură pentru operator](DELETION-17.md) · [limite](LIMITS-0809.md#sesiuni-și-ștergere-16-și-17). Nu s-au migrat conturi, folosit date reale sau executat comenzi cu sudo.

## Ce s-a verificat local

| Probă | Rezultat |
|---|---|
| `npm run build:manager` | Compilare reușită |
| `npm test` | 675/675. Infra 56, storage 134, sandbox-host 58, sandbox-node 126, manager 178, build-tabs 4, app 66, frontend 43, tooling 10 |
| `npm run test:loopback` | 60/60, server HTTP local și WebSocket real cu conturi sintetice, manager și e-mail simulate |
| Chrome local, același profil, două file | 5 scenarii trecute pe HTTP local. Logout, Înapoi și schimbare de cont, avertismente, confirmare și anulare cu tastatura |
| `bash -n infra/verify/deletion.sh`, `shellcheck -x infra/verify/deletion.sh`, simulare | Trecute. Nu exercită resursele gazdei |
| Laborator cu Docker, runsc, XFS, LUKS2, nftables, oprire și repornire | result: not run |
| HTTPS real, două file, Înapoi și restaurarea browserului | result: not run |
| Livrare prin furnizor real, recuperare independentă a unei platforme și rotație reală | result: not run |

Totalul celor două suite este 735, față de 693 la bază. Cele 43 de teste frontend sunt deja incluse în numărul offline. Chrome este o probă separată. Cazurile vechi pentru OAuth și ștergere verifică acum minimizarea și blocarea contului la eroare. S-au actualizat doar amprentele scripturilor de autentificare și sesiune modificate, păstrând verificările pentru controale și celelalte scripturi.

[Revocarea](../tests/revocation.test.js) verifică imposibilitatea expediției după revocare. [HTTP și socketuri](../tests/account-settings.loopback.test.js) verifică refuzul salvării în curs, bugetul separat de încercări, parola, blocarea accesului, rollback SQL și reconectarea. [Restartul de proces](../tests/deletion-process.loopback.test.js) închide primul proces înainte de răspunsul simulat la `purgeNetwork`. Al doilea pornește cu SQLite pe disc, avansează ceasul de test pentru expirarea rezervării și repetă exact etapa neconfirmată. Baza temporară este eliminată la final.

[Injectarea erorilor](../tests/deletion.test.js) parcurge toate stările inclusiv recuperarea și confirmarea finală. [Probele gazdei simulate](../infra/verify/test_retirement.py) repetă fiecare comandă cu obiecte private, refuză obiectul străin, dispariția doar a numelui și reutilizarea ID-ului. GnuPG criptează și restaurează arbori sintetici reali în directoare temporare. [Lucrul activ](../tests/interactive.test.js) verifică anularea unui Run și a terminalului în timp ce terminalul altui elev rămâne conectat. [Filtrarea](../tests/privacy-logs.test.js) injectează date sintetice inclusiv în erori de transport. [Igiena indexului](../tools/test_hygiene.py) verifică refuzul unei scrieri brute fără ecoul textului.

[Regresia frontend](../frontend/qa/privacy.test.cjs) acoperă inclusiv refuzul API-ului de stocare, copia criptată, revenirea din suspendare, confirmarea și conflictul. [Testul Chrome](../frontend/qa/privacy-browser.js) încarcă Profilul și injectează marcaje pentru ciorne, terminal, Run, transfer, IndexedDB și cache. Folosește o interfață simulată de editor pentru salvarea eșuată. Resursele externe inclusiv fonturile au fost blocate intenționat. HTTP 401 după revocare este rezultatul așteptat. Testul nu demonstrează că motorul a folosit efectiv BFCache.

Pentru repetare folosește un profil de test gol. Pornește `node frontend/qa/privacy-serve.cjs` și într-un alt terminal rulează comanda de mai jos. Închide serverul cu Enter. Datele sunt în memorie, iar serverul are termen de zece minute.

```bash
dev-browser -b synq-privacy-1617 --headless -t 60 run frontend/qa/privacy-browser.js
```

## Laborator dedicat · result: not run

Preflight-ul local fără privilegii a găsit comenzile Docker, runsc, shellcheck și instrumentele XFS. API-ul Docker nu a fost disponibil și montarea XFS observată era doar pentru citire. Aceste constatări nu confirmă izolarea sau criptarea. Nu folosi aici o gazdă care deservește elevi.

Proba presupune instalarea existentă. Pe un laborator nou, pregătirea inițială și verificările generale sunt operații separate ale proprietarului, conform procedurilor de infrastructură. Comenzile aferente sunt `sudo ./infra/setup-gvisor.sh --apply`, `sudo ./infra/setup-storage.sh --apply` și `sudo ./infra/verify/run-all.sh`. Nu le folosi pentru actualizarea unui volum existent sau ca parte din simularea 16–17.

1. Verifică revizia curată, apoi `bash infra/preflight.sh` și `./infra/verify/deletion.sh --dry-run`. Fără argument se face aceeași simulare. Ieșirea începe cu „Simulare · laborator gol”. Nu se acceptă ID-uri, directoare sau alte opțiuni.
2. Folosește numai o gazdă de test separată și goală. Pentru o instalare existentă verifică [pașii 03 și 07](RESULTS-1011.md#reluarea-pe-instalarea-existentă-03-și-07), îndeosebi actualizarea de la pasul 4, inclusiv `account_lifecycle.py`, `backup.py` și `deletion.js`. Nu reinițializa volumul. Reîncarcă unitățile, verifică filtrul și pornește dependențele și socketurile managerului și verificatorului. Oprește webul înainte de probă.
3. Doar operatorul laboratorului rulează blocul de mai jos din rădăcina checkout-ului verificat. Preflight-ul refuză instalare diferită, web activ, conturi, marcaje, containere administrate, workeri sau intenții existente și spațiu liber sub 2 GiB pe volum ori suportul loop. Sunt necesare verificările de criptare, cote, filtru, runtime și imagine.
4. Compară fiecare linie și rezultatul health. La eșec oprește repetarea, lasă webul inactiv și verifică serviciile, inventarul, filtrul și cotele. Nu șterge manual o resursă necunoscută. După succes confirmă zero operații, sesiuni, intenții și workeri orfani și absența blocajelor. Consemnează revizia, sistemul și stările sintetice fără identificatori sau surse.

```bash
sudo systemctl stop educode-web.service &&
sudo ./infra/verify/deletion.sh --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

Ieșirea așteptată a probei, fără rezultatul health, este următoarea.

```text
PASS held
PASS restored
PASS active
PASS drained
PASS stopAccount
PASS purgeContainer
PASS purgeNetwork
PASS purgeHome
PASS purgeQuota
PASS completed
PASS resurse, cote, filtru și martor
PASS curățare
```

[Coordonatorul](../infra/verify/deletion.py) generează doar două identități temporare din afara domeniului SQLite. [Clientul](../infra/verify/deletion.js) rulează ca web fără grupuri suplimentare, fără DB de producție sau livrare de e-mail. Folosește o bază în memorie și un ceas simulat pentru fereastră. Verifică oprirea și repornirea controlată a aceleiași instanțe la recuperare, apoi repetă cu upload început, Run și terminal active. Managerul se repornește între etape inclusiv înaintea confirmărilor de purjare. Nu pornește o instanță după etapa ireversibilă. Martorul trebuie să păstreze metadatele și fișierul. Se controlează ambele proiecte de cote și filtrul înaintea eliminării martorului. Limita globală este 470 s, clientul are 360 s, curățarea în finally încă 180 s. O întrerupere a alimentării ori oprirea forțată a coordonatorului poate necesita intervenție.

## Browser HTTPS · result: not run

1. Configurează o origine HTTPS dedicată de test și un profil de browser fără date reale. Folosește două conturi sintetice A și B și un colector local de e-mail. Nu înregistra antete brute, parole sau capturi cu date de contact. Oprește păstrarea logului de rețea la navigare.
2. Autentifică A în două file. Verifică atributele cookie-ului, lipsa lui în `document.cookie`, `Cache-Control: no-store` și `Referrer-Policy: no-referrer` pe pagini și API. E-mailul, telefonul și școala trebuie să apară doar la încărcarea Profilului. Verifică URL-ul, titlul și sursa paginilor private.
3. Creează în Workspace un text distinctiv, o eroare de salvare și un conflict. Deschide terminal, Run și upload. Verifică lipsa textului în localStorage. Testează separat opțiunea de păstrare a copiei și deschiderea într-o filă nouă a aceleiași sesiuni. Verifică absența textului și cheii în copia criptată.
4. În cealaltă filă încearcă deconectarea și apoi schimbarea contului. Confirmă că mesajul te trimite în fila cu editări. Testează cu tastatura și cititorul de ecran focusul inițial, Tab, Escape, salvarea eșuată, descărcarea, salvarea reușită și renunțarea explicită pe ciorne separate. Verifică avertismentul nativ la reîncărcare. Șterge separat descărcarea de test.
5. Deconectează A. Verifică `Clear-Site-Data`, închiderea ambelor file private și lipsa datelor în Storage, Cache API, IndexedDB și service workers. Repetă cu BroadcastChannel indisponibil și apoi într-un browser fără suport pentru Clear-Site-Data. Verifică revenirea după întreruperea rețelei și reacția unei file suspendate.
6. Autentifică B în același profil. Folosește Înapoi, Înainte, redeschiderea filei și reîncărcarea pe fiecare pagină privată. Nu trebuie să reapară profilul, fragmentele, ciornele, tichetele sau ieșirile lui A. Repetă prin autentificarea directă a lui B în timp ce A are două file deschise.
7. Lasă o ciornă la A fără activitate. La aproximativ 13 minute verifică avertismentul și continuarea sesiunii. Repetă până la 15 minute și apoi după suspendare. Verifică ieșirea, mesajul privind lucrul neconfirmat și imposibilitatea reatașării. Repetă cu schimbarea parolei și revocarea prin operator. Verifică întârzierile de verificare la filele inactive.
8. Cu date sintetice proaspete, verifică refuzul unei sesiuni de peste 5 minute și al parolei greșite, anularea cu Escape, apoi confirmarea. Verifică mesajul primit, lipsa adresei în jurnale și refuzul sesiunii vechi prin HTTP, upload și Socket.IO după restart. Urmează [procedura de restaurare](DELETION-17.md#operare-și-intervenții) înainte de termen și verifică datele după autentificare nouă. Pentru o a doua cerere lasă termenul să expire fără modificarea bazei. Verifică finalizarea, refuzul recuperării tardive și integritatea contului B.
9. Pe infrastructura de test efectuează separat verificarea backupurilor 07, inclusiv restaurarea de probă, refuzul restaurării individuale cu marcaj și controlul setului nou. Confirmă că rotația rămâne o operație explicită.

## Decizii de aprobat

- Câmpurile de profil și serviciile externe necesare, origine dedicată, profil temporar pe PC comun, fără păstrare implicită după închiderea filei. Opțional o copie criptată numai până la finalul sesiunii și descărcare locală explicită.
- Avertisment cu 2 minute înainte, expirare la 15 minute de inactivitate sau 12 ore total, maximum 10 sesiuni și eliminarea ciornelor la expirare chiar dacă dispozitivul era suspendat.
- Parolă locală și sesiune de cel mult 5 minute, maximum 5 încercări în 15 minute, notificare la adresa verificată și intervenție la livrare blocată.
- Recuperare timp de 7 zile exclusiv prin operatorul desemnat de școală după reverificarea identității.
- Retenție SQL 30 zile pentru evenimente, jurnal de serviciu 7 zile și 64 MiB propuși, marcaje pseudonime pe termen nedeterminat. Aprobă și accesul la registrul independent de retrageri.
- Backup după fiecare zi de utilizare și ultimele 3 seturi complete, inclusiv politica pentru seturi parțiale, carantină, copii externe, termen calendaristic maxim și procedura de eliminare anticipată.

## Fișiere modificate

- `backend/controllers` · [authController.js](../backend/controllers/authController.js)
- `backend/middleware` · [auth.js](../backend/middleware/auth.js), [httpSecurity.js](../backend/middleware/httpSecurity.js)
- `backend/models` · [db.js](../backend/models/db.js)
- `backend/scripts` · [accounts.js](../backend/scripts/accounts.js), [installLanguageTools.js](../backend/scripts/installLanguageTools.js), [migrateSudoRuntime.js](../backend/scripts/migrateSudoRuntime.js)
- `backend` · [security.js](../backend/security.js), [server.js](../backend/server.js)
- `backend/services` · [accountDeletion.js](../backend/services/accountDeletion.js), [containerRuntime.js](../backend/services/containerRuntime.js), [emailService.js](../backend/services/emailService.js), [oauthService.js](../backend/services/oauthService.js), [operationScope.js](../backend/services/operationScope.js), [security.js](../backend/services/security.js), [transfers.js](../backend/services/transfers.js)
- `docs` · [DELETION-17.md](../docs/DELETION-17.md), [LIMITS-0809.md](../docs/LIMITS-0809.md), [MANAGER-03.md](../docs/MANAGER-03.md), [PLAN.md](../docs/PLAN.md), [PRIVACY-1617.md](../docs/PRIVACY-1617.md), [RESULTS-1011.md](../docs/RESULTS-1011.md), [RESULTS-1617.md](../docs/RESULTS-1617.md), [STORAGE-07.md](../docs/STORAGE-07.md), [THREAT-03.md](../docs/THREAT-03.md), [THREAT-04.md](../docs/THREAT-04.md), [THREAT-1415.md](../docs/THREAT-1415.md)
- `frontend` · [index.html](../frontend/index.html), [profile.html](../frontend/profile.html), [settings.html](../frontend/settings.html), [workspace.html](../frontend/workspace.html)
- `frontend/js` · [dialogs.js](../frontend/js/dialogs.js), [file-upload.js](../frontend/js/file-upload.js), [page-transitions.js](../frontend/js/page-transitions.js), [private-drafts.js](../frontend/js/private-drafts.js), [project-destination.js](../frontend/js/project-destination.js), [script_auth.js](../frontend/js/script_auth.js), [script_explorer.js](../frontend/js/script_explorer.js), [script_home.js](../frontend/js/script_home.js), [script_profile.js](../frontend/js/script_profile.js), [script_settings.js](../frontend/js/script_settings.js), [script_terminal.js](../frontend/js/script_terminal.js), [script_workspace.js](../frontend/js/script_workspace.js), [semantic-editor.js](../frontend/js/semantic-editor.js), [session.js](../frontend/js/session.js), [workspace-tabs.js](../frontend/js/workspace-tabs.js), [workspace-terminals.js](../frontend/js/workspace-terminals.js)
- `frontend/qa` · [live-browser.js](../frontend/qa/live-browser.js), [privacy-browser.js](../frontend/qa/privacy-browser.js), [privacy-serve.cjs](../frontend/qa/privacy-serve.cjs), [privacy.test.cjs](../frontend/qa/privacy.test.cjs), [regression.test.cjs](../frontend/qa/regression.test.cjs)
- `infra` · [account_lifecycle.py](../infra/account_lifecycle.py), [backup.py](../infra/backup.py), [sandbox_host.py](../infra/sandbox_host.py), [student.py](../infra/student.py)
- `infra/verify` · [deletion.js](../infra/verify/deletion.js), [deletion.py](../infra/verify/deletion.py), [deletion.sh](../infra/verify/deletion.sh), [test_retirement.py](../infra/verify/test_retirement.py)
- `manager` · [containerRuntime.js](../manager/containerRuntime.js), [jobs.js](../manager/jobs.js), [main.js](../manager/main.js), [server.js](../manager/server.js)
- `shared` · [audit.js](../shared/audit.js), [lifecycle.js](../shared/lifecycle.js)
- `tests` · [account-settings.loopback.test.js](../tests/account-settings.loopback.test.js), [auth-controller.test.js](../tests/auth-controller.test.js), [deletion-process.loopback.test.js](../tests/deletion-process.loopback.test.js), [deletion.test.js](../tests/deletion.test.js), [interactive.test.js](../tests/interactive.test.js), [manager.test.js](../tests/manager.test.js), [oauth.loopback.test.js](../tests/oauth.loopback.test.js), [privacy-logs.test.js](../tests/privacy-logs.test.js), [profile-actions.test.js](../tests/profile-actions.test.js), [project-destinations.loopback.test.js](../tests/project-destinations.loopback.test.js), [project-preview.loopback.test.js](../tests/project-preview.loopback.test.js), [revocation.test.js](../tests/revocation.test.js), [security-fixture.cjs](../tests/security-fixture.cjs), [settings.test.js](../tests/settings.test.js)
- `tests/fixtures` · [frontend-1617.json](../tests/fixtures/frontend-1617.json)
- `tools` · [check_repo.py](../tools/check_repo.py), [run_tests.py](../tools/run_tests.py), [test_hygiene.py](../tools/test_hygiene.py)
