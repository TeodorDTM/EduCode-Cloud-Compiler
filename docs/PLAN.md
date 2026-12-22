# EduCode – Synq | Evaluarea prototipului și plan de lucru

**Înainte de accesul elevilor la sudo sau CTF pe infrastructură comună**, rezolvă riscurile P0. Începe cu verificarea obligatorie a mediului înainte de pornire. Păstrează aplicația, editorul și fluxurile existente.

Analiză a reviziei `dd6b788` și a fișierelor locale din `tests/`. Referințele indică liniile din acea revizie, cu excepția celor marcate drept locale. Am separat codul activ de simulări, scripturi auxiliare și copiile istorice. Am exclus dependențele, rezultatele de build, fișierele binare, lockfile-urile și resursele grafice. Configurația gazdei, a firewallului și a stocării externe nu a putut fi verificată.

## Starea funcțiilor

`done` înseamnă implementare completă pentru cerința indicată, `partial` acoperire incompletă, `mocked` doar simulare, iar `missing` lipsă din implementarea activă. O funcție parțială poate avea componente funcționale.

| Funcție | Stare | Ce există și ce rămâne |
|---|---|---|
| 1. Linux personal, sudo și CTF | `partial` | Ubuntu, utilizatorul student cu sudo fără parolă, terminal Bash, rețea per cont și volum home pentru containerele noi. Există limite CPU, RAM și procese. Lipsesc garanții verificabile pentru izolarea root, trafic, criptare și disc. Nu este definită o politică distinctă pentru CTF. Vezi `docker/Dockerfile:5-43`, `backend/services/containerRuntime.js:5-22`, `backend/services/dockerService.js:217-248`. |
| 2. Explorer și fișiere cloud | `partial` | Listare, creare, mutare, copiere, redenumire, ștergere și upload. Explorer arată metadate și fragmente de cod. Workspace redă text, PDF, imagini, audio, video, DOCX și foi de calcul. Pentru binare necunoscute oferă metadate și descărcare, fără hex. Lipsește descărcarea directă universală. Vezi `backend/server.js:267-359`, `frontend/js/script_explorer.js:292-328`, `frontend/js/file-preview.js:17-65`. |
| 3. Workspace | `partial` | Monaco, taburi, clangd, diagnostic Python, terminale per proiect și Run interactiv C/C++/Python. Debug verifică sau compilează. Există autosalvare și reluare după deconectare, cu limitele descrise mai jos. Vezi `frontend/js/script_workspace.js:13-17`, `frontend/js/workspace-tabs.js:133-184`, `backend/services/dockerService.js:307-398`, `backend/services/languageServer.js:179-206`. |
| 4. Classroom | `missing` | Mențiune pe pagina publică la `frontend/index.html:328-331`. Schema și rutele nu definesc clase, roluri, teme, predări, evaluare automată, acces temporar al profesorului, prezență sau jurnal de intervenții. Vezi `backend/models/db.js:7-12`, `backend/middleware/httpSecurity.js:43-51`, `backend/server.js:158-234`. |
| 5. Aplicație desktop și backup | `missing` | Nu există client desktop, selecție locală de directoare, istoric de versiuni sau protocol de sincronizare. Coada de upload este manuală în browser. Snapshotul de migrare este administrativ. Vezi `frontend/js/script_explorer.js:550-565`, `backend/scripts/migrateSudoRuntime.js:14-28`. |
| 6. Pagina publică și performanță | `partial` | GSAP, Lenis, parallax, perspectivă CSS și rotație 3D. Există mod redus pentru ecrane compacte, preferința utilizatorului sau GSAP indisponibil. Lipsesc scena încărcată la cerere și selecția după capacitatea dispozitivului. Terminalul demonstrativ este `mocked`. Vezi `frontend/index.html:190-248`, `frontend/js/script_index.js:40-52`, `frontend/js/script_index.js:280-281`, `frontend/js/script_index.js:409-429`, `frontend/css/style_index.css:1381-1445`. |

## Riscuri de securitate și fiabilitate

### P0 · Înainte de utilizare pe o gazdă comună

**R1. Controlul Docker și izolarea privilegiilor.** Serverul web folosește direct clientul Docker. Sudo este nelimitat în container. Politica respinge modul privilegiat și montările periculoase, dar nu confirmă că UID 0 este remapat ori izolat de gazdă printr-o mașină virtuală. Pentru containerele existente validarea depinde de modul producție. Pe ruta de creare, pornirea precedă inspecția finală și lipsește apelul la `assertSandboxPolicy`. Nu am constatat o evadare pe gazdă.
Surse — `backend/server.js:16-25`, `backend/services/dockerService.js:1-2`, `backend/services/dockerService.js:90-113`, `backend/services/dockerService.js:118-130`, `backend/services/dockerService.js:149-159`, `backend/services/sandboxPolicy.js:19-37`, `docker/Dockerfile:25-28`.

**R2. Trafic de ieșire necontrolat în proiect.** Fiecare bridge are `Internal:false` și `enable_icc:false`. Codul verifică numele rețelei principale, fără să confirme exclusivitatea conexiunilor sau o politică externă de filtrare. Accesul efectiv la gazdă, LAN, alte medii și servicii de administrare depinde de infrastructură. Instalarea pachetelor și CTF necesită destinații aprobate.
Surse — `backend/services/containerRuntime.js:5-10`, `backend/services/sandboxPolicy.js:24-30`, `docker/CONTAINERS.md:5-9`.

**R3. Stocare fără cotă și criptare verificate.** Configurația limitează CPU la 0,5 în condițiile perioadei implicite, memoria la 512 MiB și procesele la 256. Nu impune cotă pentru volumul home sau stratul inscriptibil. Volumul local și snapshoturile nu au o verificare de criptare. Migrarea fără volum păstrează date în imagine și în containerul vechi. Umplerea discului poate afecta toată clasa.
Surse — `backend/services/containerRuntime.js:12-22`, `backend/services/dockerService.js:118-121`, `backend/scripts/migrateSudoRuntime.js:17-28`, `docker/CONTAINERS.md:13-15`.

**R4. Memorie și timp de execuție în afara limitelor elevului.** Node acumulează stdout și stderr integral la compilare și operații de fișiere. Programele auxiliare din container sunt modificabile prin sudo. Limita de 5 MiB se aplică ieșirii programului după compilare. Închiderea fluxului nu confirmă oprirea întregului grup de procese. Nu există un termen maxim extern pentru compilare și Run. Limitele containerului nu plafonează memoria procesului web.
Surse — `backend/services/dockerService.js:326-354`, `backend/services/dockerService.js:380-398`, `backend/services/fileManagement.js:92-99`, `backend/services/projectDirectories.js:87-105`, `backend/services/workspaceFiles.js:90-108`, `backend/server.js:414-438`.

**R5. Pierdere de date la upload sau autosalvare.** Uploadul deschide și trunchiază destinația existentă înainte de finalizarea scrierii din Node în container. Editorul scrie direct în fișier, fără verificarea versiunii. La restaurare, o ciornă modificată are prioritate inclusiv când serverul s-a schimbat. Într-o simulare în memorie, baza A, serverul B și ciorna C au dus la salvarea lui C peste B cu rezultat de succes. Nu s-au folosit fișiere reale.
Surse — `backend/services/fileManagement.js:65-72`, `backend/services/workspaceFiles.js:37-48`, `backend/server.js:292-296`, `frontend/js/workspace-state.js:80-89`, `frontend/js/workspace-state.js:106-129`, `frontend/js/workspace-tabs.js:133-136`, `frontend/js/workspace-tabs.js:173`.

Repere pentru verificarea infrastructurii — [controlul daemonului Docker](https://docs.docker.com/engine/security/), [remaparea utilizatorilor](https://docs.docker.com/engine/security/userns-remap/) și [rețele bridge](https://docs.docker.com/engine/network/drivers/bridge/).

### P1 · Continuitate, confidențialitate și operare

| Risc | Dovezi și efect |
|---|---|
| R6. Conexiune slabă | `frontend/js/script_explorer.js:650-713`, `frontend/js/script_workspace.js:357-402`, `backend/server.js:29-43`, `backend/middleware/httpSecurity.js:35-41`. Fișierul devine Base64 într-o singură cerere JSON de până la 201 MiB, cu un singur upload activ per proces și timeout HTTP de 120 s. Nu există reluare. La descărcare, serverul refuză peste 150 MiB și browserul materializează întregul rezultat. Vezi `backend/services/workspaceFiles.js:60-78` și `frontend/js/file-preview.js:45-65`. |
| R7. Terminal și Run | `backend/services/terminalSessions.js:6-17`, `backend/services/terminalSessions.js:25-33`, `backend/services/terminalSessions.js:47-61`. Reatașarea folosește secvențe și istoric limitat. Shell-ul detașat expiră după 12 h, iar repornirea Node pierde registrul. `frontend/js/workspace-terminals.js:81-102` reatașează shell-ul. Run are alt socket, iar indicatorul de execuție se resetează la finalizare, fără tratarea deconectării în cursul rulării. Vezi `frontend/js/script_workspace.js:195-237`, `backend/server.js:434-438`. |
| R8. Datele minorilor pe PC-uri partajate | `backend/middleware/httpSecurity.js:56-58`, `frontend/js/session.js:3-19`, `frontend/js/workspace-state.js:53-61`, `frontend/js/script_terminal.js:26-34`. Profilul cu e-mail, telefon și școală ajunge pe paginile private și în localStorage. Logoutul obișnuit nu curăță ciornele sau istoricul din sessionStorage. Sunt chei per cont, dar copiile rămân în filă. `backend/services/emailService.js:31-35` și `backend/services/emailService.js:58-62` scriu destinatari și erori în loguri. |
| R9. Ștergerea contului | `backend/server.js:110-125`, `backend/services/accountDeletion.js:2-23`, `backend/services/accountDeletion.js:41-47`. Resursele Docker sunt șterse înainte de tranzacția SQLite. La eroare intermediară contul poate rămâne activ cu date lipsă. Blocarea în memorie dispare la restart. |
| R10. Coerența proiectelor și Undo | `backend/server.js:167-173`, `backend/server.js:317-333`, `backend/models/projectPathMigration.js:7-12`. Crearea în container precedă inserarea SQL. Mutarea nu actualizează calea. Ștergerea folderului de la rădăcina Workspace elimină după titlu și ID din corpul cererii, verificat de middleware doar dacă este prezent. Proiecte omonime din alte directoare ale aceluiași elev pot dispărea din listă. `frontend/js/script_explorer.js:458-465` anunță succes fără a verifica răspunsul și nu aplică operațiile create/copy în Undo. |
| R11. Dependențe externe și cost local | `frontend/workspace.html:21-22`, `frontend/workspace.html:206-207`, `frontend/terminal.html:12-15`, `frontend/terminal.html:87`, `frontend/js/script_workspace.js:13-16`. Indisponibilitatea CDN poate opri editorul sau terminalul. CSP permite `unsafe-eval` pe toate paginile la `backend/middleware/httpSecurity.js:53`. Fiecare editare serializează toate taburile, inclusiv conținutul salvat, la `frontend/js/workspace-state.js:53-61` și `frontend/js/workspace-state.js:87-90`. |
| R12. Autorizarea viitoare a profesorului | `backend/middleware/auth.js:4-6` verifică proprietarul, iar `backend/services/projectDirectories.js:6-11` și `backend/services/workspaceFiles.js:5-12` acceptă căi absolute în containerul personal. Terminalul poate folosi sudo. Aceste operații personale sunt prea largi pentru o temă partajată. Nu există în prezent o rută de profesor. |
| R13. Laborator în spatele aceleiași adrese IP | `backend/middleware/httpSecurity.js:20-31`, `backend/server.js:36-37`. Limitele de 300 cereri API/minut și 40 de operații de autentificare/15 minute se împart pe IP. Socket.IO numără după adresa conexiunii directe. O clasă sau un proxy poate atinge limitele în comun. |
| R14. Inițializare și disponibilitate | `backend/server.js:52-55`, `backend/services/oauthService.js:86-89`, `backend/services/dockerService.js:55-64`, `backend/services/dockerService.js:103-125`. Loginul depinde de Docker. Expirarea așteptării și unele erori de creare a directoarelor nu opresc fluxul. Sesiunea poate fi emisă fără Workspace funcțional. |

### P2 · Prezentare

La `frontend/index.html:276-300` apar promisiuni de pornire sub două secunde, memorie nelimitată a sesiunii și confidențialitate absolută. Nu există măsurători în analiza curentă care să le susțină. Scripturile de animație sunt cerute la `frontend/index.html:407-411` înainte de verificarea preferințelor în JavaScript.

## Verificări inițiale la `dd6b788`

- Node 22.22.1, fără schimbări de cod. Cele două fișiere versionate fără Docker au trecut, cu 4 cazuri în total. Comanda este `node --test tests/build-diagnostics.test.js tests/workspace-tab-order.test.js`.
- `npm test` a trecut cu 4 din 7 fișiere declarate. Două sunt locale și ignorate, iar `code-completion.test.js`, `language-server.test.js` și `semantic-editor.test.js` lipsesc. `npm run test:language` a eșuat, lipsesc toate cele patru fișiere. Vezi `package.json:6-10` și `.gitignore:6`.
- `git ls-files tests` listează doar cele două teste de mai sus și `tests/build-diagnostics-docker.test.js`. Cele 20 de cazuri locale din `tests/sandbox-policy.test.js:4-26` au trecut pe configurații simulate. Testele locale de sesiuni, stare Workspace și terminale per proiect au trecut de asemenea.
- Suitele locale `security` și `account-settings` s-au oprit la `listen EPERM` pe 127.0.0.1. Pentru `oauth`, serverul de test nu a furnizat un port. Aceste rezultate nu stabilesc comportamentul serviciului în producție.
- Docker CLI și socketul local nu au fost disponibile. Nu am rulat containere, browser, SMTP sau furnizori OAuth reali. Serverul local de browser simulează fișiere și socketuri și încă așteaptă un token la `tests/browser-server.js:6-35` (fișier ignorat). Aplicația folosește sesiuni prin cookie la `backend/services/security.js:36-51`.

## Sarcini prioritizate

Ordinea propusă ține cont de impact și dependențe. Fiecare rând descrie o schimbare verificabilă separat. P0 este condiția propusă pentru pilotul pe infrastructură comună.

**Progres la 22 decembrie 2026 · 7 din 32 de sarcini implementate anterior, 08 și 09 în validare**

- **01** a trecut testele offline cu Docker simulat și [probele t11, t02 și t08 pe Kubuntu](SANDBOX-01.md#kubuntu--proba-reală-a-sentry). Cu `--directfs=false`, t11 a confirmat Sentry, izolarea UID/GID, limitele cgroup v2, refuzul unui PID greșit și sudo în invitat la ambele porniri. Retestarea a confirmat persistența pachetelor și a fișierelor, izolarea montării home și absența socketului Docker la căile testate. Fluxul integrat cu Python prin manager a trecut pe Kubuntu cu LUKS2. Fluxul 03 a trecut din nou după reboot. Rămân validarea pe Ubuntu Server, măsurarea duratei și repetarea întregii suite de izolare pe volumul nou. Sarcina 04 rămâne deschisă.
- **02** a trecut [verificările de selecție și igienă Git](TESTING-02.md) într-o clonă cu o singură revizie. Au trecut 274 de cazuri offline și 38 cu porturi locale. Rămân rularea pe gazda dedicată a noii comenzi de laborator, portarea celor opt teste Docker vechi și actualizarea simulărilor istorice de browser. Cele cinci fișiere lipsă pentru limbaje nu au fost recuperate.
- **03** a separat procesul web de daemon și de verificatorul root. [Managerul](MANAGER-03.md) autentifică procesul web prin SO_PEERCRED și controlează comenzile, proprietarul și poarta 01. În clona curată au trecut 295 de cazuri offline și 38 locale. Pe Kubuntu au trecut permisiunile, izolarea web de Docker și verificator și refuzul UID/GID greșite. După refuzul pe XFS simplu, [fluxul integrat pe LUKS2](DEPLOY-03.md#fluxul-pe-luks2) a trecut pe Kubuntu pentru pornire runsc, Workspace, terminal, Run Python și ștergerea resurselor. Accesul și fluxul 03 au trecut din nou după restartul gazdei și redeschiderea volumului. Rămân validarea pe Ubuntu Server și măsurarea latenței. Un web compromis poate încă declara ID-ul altui elev.
- **04 · parțial.** [Auditul defensiv](THREAT-04.md) acoperă pornirea administrativă, metadatele, ștergerea, migrarea și recuperarea. Publicarea izolează refuzurile per home, semnalează acoperirea și protejează rotația. Importul vechi este explicit și limitat la carantină. Au trecut 447 teste offline (62 din 04), inclusiv 211 sandbox, și 38 locale. [Procedura Kubuntu](VALIDATION-04.md) adaugă observații UID 0, limite, martor, audit cu versiuni fixe și recuperarea exportului din 21 decembrie. [Fișa](RESULTS-04.md) rămâne necompletată. Lipsesc t01–t11 și rezultatele 04 pe volumul nou, [evaluarea externă](ASSESSMENT-BRIEF-04.md), disponibilitatea sub sarcină simultană, restaurarea independentă și validarea pe Ubuntu Server după reboot. [Identitatea elevului](DESIGN-IDENTITY.md) cere o decizie separată. Pilotul rămâne blocat.
- **05 și 06** au trecut verificările de laborator pe Kubuntu. Verificatorul folosește politica activă și cotele XFS. Managerul le-a verificat pe gazda reală în fluxul 03. Repetă probele de epuizare a cotelor și de izolare a traficului pe volumul nou.
- **07** are [stocare XFS cu prjquota pe LUKS2, verificare la fiecare operație și copii GPG AES-OCB](STORAGE-07.md). Testele offline acoperă inclusiv refuzul cheii greșite, trunchierii și alterării.
  - **Kubuntu.** Au trecut refuzul XFS simplu, instalarea pe loop, migrarea în carantină, [transferul filtrului](DEPLOY-07.md#transferul-filtrului) și fluxul 03. După refuzul parolei inițiale la resize, operatorul a verificat o copie cu parolă nouă, a repornit gazda și [a activat copia](REBOOT-07.md#după-reboot). Originalul a fost păstrat.
  - **După reboot.** Au trecut antetul criptat, backupul, detecția alterării, restaurarea cu SHA-256 și exportul GPG local. Serviciile au refuzat pornirea cu volumul blocat, iar directorul a rămas gol. După deblocare au trecut [creșterea online la 33 GiB și schimbarea planului fără repornirea containerului](DEPLOY-07.md#probe-de-creștere-și-recuperare-pe-kubuntu), apoi [accesul și fluxul 03](DEPLOY-03.md#fluxul-pe-luks2).
  - **Înainte de pilot.** Rămân recuperarea de pe suport independent, suita completă t01–t11 pe volumul nou, verificarea proxy-ului, latența și validarea pe Ubuntu Server, inclusiv repornirea gazdei.
- **08 și 09 · implementate cu validare offline, acceptare de laborator deschisă.** [Inventar, limite și protocol](LIMITS-0809.md), [amenințări](THREAT-0809.md) și [probe pentru operator](RESULTS-0809.md). Managerul separă build, fișiere, clangd și Run în workeri runsc temporari, cu home comun și fără acces la rețea. Terminalul rămâne în mediul persistent. Au trecut 514 teste offline și 38 locale. Simulările acoperă inclusiv coada cu 30 de elevi, refuzul, Stop și curățarea. Lipsesc confirmarea efectivă a limitelor, dispariția proceselor pe toate căile, compatibilitatea imaginii, coerența home și latențele pe Kubuntu și Ubuntu Server. Pilotul rămâne blocat.
- **31** a fost verificată pe ramura separată `feat/index-3d`. Raportul se află în `frontend/REPORT-INDEX-3D.md` la revizia `a9cde77`.

### P0 · Protecția gazdei și a datelor

| Ordine | Sarcină | Criteriu de acceptare |
|---|---|---|
| 01 · R1 | ✅ **Implementată și verificată offline. Probele t11, t02 și t08 au trecut pe Kubuntu.** Politică obligatorie la creare și reutilizare, înainte de start și exec, pe ID-ul inspectat. | `npm run test:sandbox` verifică ambele ramuri, schimbarea configurației, refuzul și oprirea. Proprietar greșit, montare nepermisă sau limită lipsă înseamnă zero apeluri start/exec. |
| 02 | ✅ **[Finalizată](TESTING.md)** · `npm test` rulează suitele offline și verifică indexul Git. Comenzile pentru porturi locale și laborator sunt separate. | În clona curată, toate căile npm există. O cale greșită, un import eșuat, o suită goală și eliminarea unui caz obligatoriu au produs cod nenul. Scripturile istorice rămân excluse. |
| 03 · R1 | ✅ **[Implementată și verificată offline](MANAGER-03.md)** · Serviciu separat cu operații limitate și identitate verificată. [Accesul și fluxul integrat pe LUKS2](DEPLOY-03.md#fluxul-pe-luks2) au trecut pe Kubuntu. | Procesul web rulează fără acces la daemon. Serviciul refuză operații pe alt cont și opțiuni Docker arbitrare. |
| 04 · R1 | **[Parțial](VALIDATION-04.md)** · Alege și validează izolarea UID 0 pe gazda de test, cu mediu dedicat per elev dacă este necesar. | Sudo funcționează în mediul elevului. Verificarea externă confirmă separarea de root pe gazdă. Lipsa confirmării blochează pornirea. |
| 05 · R2 | ✅ **[Finalizată în laborator](../infra/REPORT-STAGE1.md#retestarea-filtrului-pe-kubuntu)**<br>Aplică o politică implicit restrictivă pentru IPv4, IPv6 și DNS din afara containerului. | Cu două conturi de test, destinațiile neaprobate, mediul vecin, gazda, LAN și metadata sunt inaccesibile. Instalarea și actualizarea din sursele convenite reușesc. |
| 06 · R3 | ✅ **[Finalizată în laborator](../infra/REPORT-STAGE1.md#verificarea-cotelor-pe-laptop)**<br>Impune cote de spațiu și inode pentru home și stratul inscriptibil. | Atingerea fiecărei cote afectează doar elevul de test. Al doilea elev încă poate salva și rula. |
| 07 · R3 | **[Implementată, cu probe de stocare și flux 03 trecute pe Kubuntu](STORAGE-07.md)** · Criptarea datelor, imaginilor de migrare și copiilor. [Model de amenințări](THREAT-07.md), gestiunea cheilor și [validări pe gazdă](DEPLOY-07.md). | O copie de test nu se poate citi fără cheia autorizată. Restaurarea cu cheia corectă reproduce conținutul verificat prin hash. |
| 08 · R4 | **[Verificată offline](LIMITS-0809.md)** · Bugete per plan pentru fișiere și build, inclusiv stdout, stderr, timp și parcurgere pe descriptori. | Fluxurile simulate prea mari sau blocate se termină cu eroare controlată. O cerere validă ulterioară reușește. |
| 09 · R4 | **[Verificată offline](LIMITS-0809.md)** · Worker dedicat, cozi per elev și globale, control Stop, verificarea curățării și health. | La expirare sau anulare dispare întregul grup de procese al rulării. Shell-ul interactiv rămâne disponibil. |
| 10 · R5 | Publică uploadul dintr-un temporar verificat, atomic, fără înlocuire implicită. | La întrerupere sau disc plin originalul rămâne intact. La coliziune rămân ambele versiuni, iar UI arată numele lor. |
| 11 · R5 | Introdu revizie la citire și scriere condiționată atomică pentru editor, inclusiv după restaurare. | Două editoare și o schimbare din terminal reproduc cazul A/B/C. Versiunea B rămâne intactă, C rămâne recuperabilă și UI semnalează conflictul. |

### P1 · Workspace, Explorer și operare

| Ordine | Sarcină | Criteriu de acceptare |
|---|---|---|
| 12 · R6 | Adaugă transfer pe bucăți cu ID asociat contului, progres confirmat și hash final. | După întrerupere se trimit doar bucățile lipsă. Repetarea unei bucăți nu dublează datele. Un alt cont nu poate relua transferul. |
| 13 · R6 | Oferă descărcare directă în Explorer, prin flux cu reluare, și un eșantion text/hex limitat. | Fișiere goale, UTF-8, binare necunoscute, corupte și peste pragul actual afișează metadate. Originalul descărcat are același hash, fără preîncărcare integrală. |
| 14 · R7 | Adaugă ID de rulare și reconcilierea stării Run după reconectare. | Întreruperea conexiunii în timpul rulării nu dublează execuția și nu lasă butonul blocat. |
| 15 · R7 | Separă durata shell-ului de procesul web și semnalizează sesiunile expirate. | După căderea rețelei și restartul web se păstrează directorul și variabilele shell-ului încă valid. Ieșirea nu se dublează. Expirarea este vizibilă. |
| 16 · R8 | Redu profilul trimis paginilor, elimină datele personale din loguri și izolează cache-ul contului. | Pe un PC partajat, după logout și schimbarea contului, istoricul, ciornele și profilul anterior nu sunt vizibile. Elevul este avertizat înainte de abandonarea modificărilor nesalvate. |
| 17 · R9 | Persistă starea ștergerii contului, revocă accesul și reia operațiile rămase după restart. | O eroare injectată după fiecare etapă permite reluarea fără recrearea containerului și fără afectarea altui elev. |
| 18 · R10 | Reconciliază proiectele după calea completă și proprietarul autentificat la creare, mutare și ștergere. | Două proiecte omonime din directoare distincte rămân independente. O eroare SQL nu lasă un proiect imposibil de redeschis. |
| 19 · R10 | Corectează istoricul Undo/Redo și confirmă rezultatul fiecărei operații. | Crearea, copierea și mutarea au inversă verificată. La eroare nu apare succes. Un fișier modificat ulterior nu este șters automat. |
| 20 · R11 | Servește local dependențele critice, încarcă funcțiile opționale la cerere și restrânge CSP per pagină. | Cu CDN blocate se pot deschide editorul și terminalul. Paginile simple nu cer Monaco sau 3D și nu permit evaluare dinamică inutilă. |
| 21 · R11 | Salvează local incremental doar ciornele schimbate, cu avertizare la depășirea spațiului. | Editarea unei file nu rescrie toate modelele. Măsoară latența tastării, memoria și traficul pe PC-ul țintă și repetă testul offline. |
| 22 · R13 | Testează și calibrează limitele pentru o clasă în spatele aceluiași IP. | La efectivul agreat, autentificarea și autosalvarea simultane funcționează. Un singur cont excesiv este limitat separat. |
| 23 · R14 | Separă sesiunea web de starea mediului Linux și propagă erorile de inițializare. | Cu Docker indisponibil, elevul vede starea reală și poate reîncerca. Nu se raportează succes când lipsesc directoarele. |

### P2 · Classroom, desktop și pagina publică

| Ordine | Sarcină | Criteriu de acceptare |
|---|---|---|
| 24 · R12 | Modelează clasa, apartenența, profesorul, tema și predarea cu revizie. | Un elev își vede tema și predarea. Un profesor din altă clasă nu le poate lista sau deschide. |
| 25 · R12 | Introdu acces temporar la tema selectată, cu indicator pentru elev și jurnal minimal. | Deschiderea, citirea, modificarea, rularea și închiderea sunt atribuite actorului. Expirarea sau revocarea oprește inclusiv socketurile. Jurnalul nu conține sursa. |
| 26 · R12 | Permite editarea condiționată și execuția într-un mediu separat, cu doar fișierele temei. | Profesorul poate citi, edita și rula în timpul orei. Nici căile indirecte, nici programul rulat nu pot accesa home-ul elevului sau o altă temă. |
| 27 | Adaugă evaluarea automată a unei predări pe cazuri de test izolate. | Soluții etalon corecte, greșite și cu timp depășit primesc rezultate reproductibile pe revizia predată. |
| 28 | Construiește selectorul desktop și manifestul local pentru directoarele incluse. | Un director exclus și legăturile care ies din arbore nu sunt sincronizate. Reindexarea fără modificări nu transferă date. |
| 29 | Refolosește reviziile și transferurile reluabile pentru sincronizare bidirecțională. | După lucru offline pe două dispozitive, ambele versiuni rămân recuperabile. Restartul clientului reia transferul fără duplicate. |
| 30 | Adaugă confirmarea ștergerilor și restaurarea unei versiuni din backup. | Ștergerea locală nu elimină automat copia de la distanță. Restaurarea păstrează și versiunea curentă până la alegerea explicită. |
| 31 | ✅ **Finalizată pe `feat/index-3d`**<br>Fă pagina publică statică implicit și încarcă scena 3D doar când devine vizibilă pe un dispozitiv potrivit. | Cu mișcare redusă, hardware slab sau 3D indisponibil, conținutul și navigarea rămân funcționale fără descărcarea scenei. Testează și eroarea de încărcare. |
| 32 | Înlocuiește promisiunile neverificate cu limite și rezultate măsurate. | Textul public corespunde testelor de pornire, retenției reale și politicii de acces. |

## Decizii deschise

- Ce runtime, sistem de fișiere și mecanisme de criptare, cote și filtrare există pe gazda pilot? Cine gestionează recuperarea cheilor?
- Ce surse de pachete și destinații CTF trebuie permise? Este necesar acces liber la surse noi sau un flux de aprobare?
- Câți elevi lucrează simultan, pe ce configurație minimă de PC și la ce viteză de internet? Ce limite de stocare și durate de reconectare sunt necesare?
- Cine validează rolul profesorului, apartenența la clasă și intervalul orei? Ce date sunt necesare și cât se păstrează jurnalele, ciornele și backupurile?
- Ce sistem de operare are prioritate pentru clientul desktop?
