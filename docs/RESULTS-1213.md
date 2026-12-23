# Rezultate și procedură de laborator · 12 și 13

Bază locală main la `50ea9dc`, ramură `codex/resumable-transfers`. Implementarea și validările locale sunt încheiate. Pilotul rămâne blocat până la probele pe gazda dedicată. [Contract HTTP și interfață](TRANSFERS-1213.md) · [Plafoane](LIMITS-0809.md#transferuri-12-și-13) · [Analiza amenințărilor](THREAT-1213.md) · [Plan](PLAN.md).

## Ce s-a schimbat

| Domeniu | Fișiere |
|---|---|
| Admitere, publicare, jurnal și curățare | shared/protocol.js, manager/{jobs,limits,publication,server,uploads}.js și manager/files.py |
| HTTP și flux controlat de consumator | backend/server.js, backend/middleware/httpSecurity.js, backend/services/{capture,containerRuntime,downloads,transfers}.js |
| Interfață | frontend/{explorer,workspace}.html, css/file-upload.css, js/{audio-preview,file-download,file-preview,file-upload,script_explorer,script_workspace,transfer-hash,workspace-state,workspace-tabs}.js din frontend |
| Probe | tests/{uploads.test.js,downloads.test.js,transfers-fixture.cjs,transfers.loopback.test.js}, frontend/qa/{transfers.test.cjs,transfers-serve.cjs,transfers-browser.js}, tools/run_tests.py |
| Laborator | infra/verify/{publication.py,test_transfer_lab.py,transfers.js,transfers.sh} |
| Documentație | docs/{PLAN,LIMITS-0809,RESULTS-1011,TRANSFERS-1213,THREAT-1213,RESULTS-1213}.md. Pasul 4 din instalarea 10–11 include acum și clientul de probă 12–13 |

Nu s-au adăugat dependențe, servicii sau migrări. Lista exactă se obține din `git diff --name-only 50ea9dc HEAD`.

## Rezultate locale

Node.js 22.22.1, Linux. Testele folosesc date sintetice în directoare temporare și baze în memorie. Nicio comandă cu sudo, nicio injecție de defecte în servicii reale, nicio migrare. Simularea preflight a găsit comenzile Docker, runsc, XFS, jq și ShellCheck. Accesul la daemonul Docker a fost refuzat. Starea efectivă a izolării, cotelor și volumului nu s-a validat aici.

| Comandă | Rezultat |
|---|---|
| `npm run build:manager` | Reușit |
| `npm test` | 604/604, față de 572 inițiale. Infra 56, storage 121, sandbox-host 58, sandbox-node 126, manager 156, build-tabs 4, app 47, frontend 27, tooling 9 |
| `npm run test:frontend` | 27/27, incluse și mai sus |
| `npm run test:loopback` | 54/54, față de 46 inițiale |
| `bash -n infra/verify/transfers.sh`, `shellcheck -x infra/verify/transfers.sh`, `./infra/verify/transfers.sh --dry-run` | Reușite. Modul implicit simulează. Argumentele străine și eșecul preflight sunt testate separat |
| Chrome headless, Explorer sintetic | Reușit. Tastatură, SVG ca text, pauză, reload, numai indicii 1 și 2 după confirmarea lui 0, HEX și descărcare verificată |

- [Upload](../tests/uploads.test.js) verifică ID și sesiune, ordine și repetare, conflicte, digest și mărime, cote și inode prin erori injectate, staging redirecționat, întreruperi la start, la corp, după scriere, după rename și la abort. Reîncărcarea jurnalului verifică reluarea, expirarea și limita de confirmări.
- [Download](../tests/downloads.test.js) compară SHA-256 pentru gol, mic, limita planului și rar. Acoperă 200, 206, 416, If-Range, întrerupere, date mutate, forme speciale de fișier, nume ostile, cititor lent, UTF-8 tăiat și metadate peste prag. Dimensiunile blocurilor sunt verificate. Consumul RSS în producție rămâne de măsurat.
- [HTTP local](../tests/transfers.loopback.test.js) trece prin Express, sesiuni și cookie-uri, protocolul managerului și helperul Python. Docker, dovada gazdei și transportul către worker sunt simulate. Verifică inclusiv corp întrerupt, reluare din starea confirmată, alt cont, sesiune revocată, antete pentru conținut activ și digestul copiei reunite.
- [Interfața](../frontend/qa/transfers.test.cjs) compară SHA-256 incremental cu Node, refuză citirea integrală a fișierului de upload, simulează căderea conexiunii, reluarea, schimbarea versiunii la download, date corupte și previzualizarea fără interpretarea marcajelor. Testul Chrome folosește un flux local de salvare simulat, fără scrieri în directorul personal de descărcări.

Pentru reproducere opțională, din rădăcina proiectului, cu dev-browser disponibil, în două terminale separate. Oprește serverul cu Enter după rezultat. Se închide singur după cinci minute.

```bash
node frontend/qa/transfers-serve.cjs
```

```bash
dev-browser -b educode-transfer-qa --headless --idle-timeout 2m --quiet-page -t 45 run frontend/qa/transfers-browser.js
```

## Constatări și decizii

| Impact | Constatare și acțiune |
|---|---|
| Ridicat | O sesiune se poate închide cât timp ajunge corpul lent al cererii. Webul o recitește înainte de a trimite operația către manager. Proba primește 401. Octeții deja transmiși într-un flux autorizat nu se pot retrage |
| Ridicat | O întrerupere după rename poate pierde confirmarea. Confirmarea durabilă permite repetarea sigură. În intervalul ambiguu, UNCERTAIN blochează o a doua publicare automată. Verifică destinația și variantele keep înainte de alt transfer |
| Ridicat | Un flux întrerupt sau o revizie schimbată nu trebuie declarate reușite. S-a corectat închiderea transportului după EXIT. Ultimul bloc așteaptă validarea, iar salvarea în browser prin flux cere digestul corect |
| Mediu | La finalizare în altă ordine decât inițierea, puteau rămâne cinci confirmări. Se păstrează cea curentă și cele mai recente trei anterioare. Workspace evită cererea corpului media peste pragul de 5 MiB |
| Ridicat, rezidual | Trebuie verificate suspendarea reală și I/O deja în curs, Gofer, XFS, fsync și întreruperea alimentării. Managerul depinde de web pentru identitatea elevului. Un sandbox indisponibil sau modificat poate amâna curățarea |
| Mediu, rezidual | Înlocuirea cere loc simultan pentru original, staging și copia atomică. Fiecare fragment pornește un worker. Reluarea descărcării recitește local fișierul pentru ETag. Tichetele expiră și se pierd la restart web. Reluarea nativă depinde de browser |

**Decizie de capacitate.** Plafoanele individuale rămân 8/12/16 MiB pentru free/plus/pro. Nu există majorare de aprobat. Înainte de pilot, validează bugetele de două transferuri, 16/24/32 MiB agregat, expirarea la o oră și pragurile de memorie pe hardware-ul țintă. Confirmă dacă fallback-ul nativ este suficient pe browserele fără showSaveFilePicker. Reîncărcarea filei cere reselectarea sursei, în aceeași sesiune.

[Legături pentru etapele următoare](TRANSFERS-1213.md#puncte-de-reutilizare) · 16 poate elimina indicii locali și tichetele la logout, 29 poate reutiliza manifestul, confirmed, SHA-256 și If-Range, 30 poate verifica originalul și aplica keep sau replace cu baseVersion. Aceste etape rămân deschise.

## Probe rezervate laboratorului

| Probă | Stare |
|---|---|
| Conexiune întreruptă în mijlocul unui fragment | result: not run |
| Oprire forțată a managerului, restart și reluare numai a indicilor lipsă | result: not run |
| Cotă XFS epuizată în timpul transferului, refuz și original intact | result: not run |
| SHA-256 pentru fișier gol, mic și rar, inclusiv Range | result: not run |
| Descărcare mare întreruptă și reluată cu If-Range, digest final | result: not run |
| Cititor lent, RSS client și MemoryPeak manager | result: not run |
| Curățare confirmată a contului, jurnalului și workerilor | result: not run |
| HTTPS, Explorer și Workspace, browser nativ, cititor de ecran și PC slab | result: not run |
| Durabilitate după avarie și suspendarea scriitorilor pe gazda țintă, conform 10–11 | result: not run |

## Pași în ordine pe Kubuntu

1. Folosește numai o gazdă dedicată, fără elevi, containere gestionate, workeri, intenții sau confirmări restante. Izolează accesul, oprește mentenanța și backupurile paralele. Oprește procedura la primul refuz. Din checkout-ul curat și revizuit verifică revizia, reconstruiește extensia Node și rulează probele locale.

```bash
git status --short --branch
git rev-parse HEAD
npm run build:manager && npm test && npm run test:loopback && npm run check:repo &&
./infra/verify/transfers.sh --dry-run
```

2. Urmează [pașii 1–5 ai instalării de laborator 10–11](RESULTS-1011.md#pași-în-ordine-pe-kubuntu). Acoperă deschiderea volumului existent, actualizarea împreună a managerului, webului, interfeței și a clienților de probă, `./infra/verify/publication.sh --check-install`, verificarea stocării, egress, manager-access și manager-flow. Păstrează configurația locală. Pe o gazdă nouă folosește traseul de instalare indicat acolo. Cere stare inactivă și curățare completă înainte de pasul 3.
3. Pentru proba care oprește forțat managerul, oprește serviciul web și rulează din checkout comenzile de mai jos. `--apply` autorizează efectele numai în laboratorul gol. Fără argument scriptul descrie proba.

```bash
sudo systemctl stop educode-web.service &&
sudo ./infra/verify/transfers.sh --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

[Controlul](../infra/verify/publication.py) verifică instalarea, webul oprit, preflight-ul dedicat, cota free de 256 MiB și minimum 2 GiB liberi pe volum și pe suportul loop când există. Generează singur un ID sintetic de 31 cifre. [Clientul](../infra/verify/transfers.js) rulează cu identitatea web fără grupuri suplimentare, direct prin manager. Termen general 900 s, termene per proces, curățare în finally cu încă 100 s. Proba de avarie nu pornește HTTP.

Primul fragment de 512 KiB este confirmat. După 64 KiB din al doilea se închide conexiunea, apoi se repetă întreruperea prin KILL doar pentru procesul principal al serviciului manager, după reverificarea inventarului și a singurului worker. La reluare se verifică indicii confirmați și se trimit 15 fragmente. Urmează SHA-256 pentru 0 B, 3 B, 4 MiB rar și 8 MiB. Pentru fișierul gol Range dă 416. Pentru celelalte se reia după aproximativ un sfert. Cititorul lent simulează circa 512 KiB/s. Creșterea RSS a clientului trebuie să fie sub 48 MiB, iar MemoryPeak al managerului pozitiv și sub 384 MiB. Proba de cotă adaugă 29 × 8 MiB după începerea unui upload de 8 MiB. Publicarea trebuie să dea NO_SPACE și să lase originalul și revizia identice.

4. Compară cu ieșirea așteptată de mai jos. Valorile în octeți sunt măsurate local la rulare. În health cere zero pentru active, queued, ocuparea pool-urilor, pendingPublications și pendingUploads, plus cleanupBlocked fals. Verifică absența contului sintetic și a workerilor. La eșec lasă webul oprit, verifică inventarul și jurnalul conform [procedurii 10–11](RESULTS-1011.md). Nu șterge fișiere după prefix și nu repeta proba pe date de elevi.

```text
PASS conexiune și manager întrerupte
PASS reluare · 1 confirmat, 15 trimise
PASS SHA-256 · gol, mic, rar
PASS SHA-256 · mare, lent · client RSS delta <octeți>
PASS manager MemoryPeak <octeți>
PASS cotă · original intact
PASS curățare
PASS 12+13
```

5. Doar după curățare confirmată pornește `sudo systemctl start educode-web.service` în laboratorul izolat. Cu două conturi sintetice prin HTTPS verifică Explorer și Workspace pe rețea limitată. Întrerupe după prima confirmare, reîncarcă pagina, realege sursa și verifică numai indicii lipsă. Verifică separarea sesiunilor, conflictele, păstrarea ambelor versiuni și refuzul bazei vechi. Verifică SVG, HTML, binar necunoscut, PDF deteriorat, fișier gol, UTF-8 și peste 5 MiB. Folosește tastatura și cititorul de ecran. Confirmă attachment, nosniff, CSP, 206 cu validatorul curent și 200 după editare. Compară prin sha256sum sursa și copia finală atât cu salvarea prin flux cât și în browserul cu descărcare nativă. Verifică RSS web separat. Elimină conturile sintetice conform procedurii de laborator.
6. Notează pentru fiecare probă revizia, ora UTC, versiunile kernel, runsc și Docker, configurația de stocare, planul, memoria și timpii. Păstrează numai rezultate agregate, fără identificatori, tichete, nume, texte sau capturi cu cod. Menține probele neexecutate marcate ca atare.
