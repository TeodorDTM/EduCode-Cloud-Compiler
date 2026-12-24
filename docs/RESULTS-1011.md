# Rezultate și procedură de laborator · 10 și 11

[Protocol și interfață](FILES-1011.md) · [Amenințări](THREAT-1011.md) · [Limite](LIMITS-0809.md#completări-pentru-10-și-11) · [Plan](PLAN.md)

## Sinteza livrării

[Probele automate de publicare pe Kubuntu](#publicare-pe-kubuntu--23-decembrie-2026) au trecut de două ori. [Repetarea după corecția de audit](#repetarea-confirmată-pe-kubuntu) a trecut fără avertismentul inițial. [Proba Chrome](#chrome-cu-două-file-și-stocare-simulată) a verificat separat interfața. [Proba modificărilor externe](#rezultatul-probei-externe-pe-kubuntu) a trecut după redeschiderea volumului. Vezi [concluziile pentru dezvoltare](#concluzii-pentru-dezvoltare). Rămân scrierile externe deja în curs, verificările integrate prin HTTPS și probele manuale din pașii 8–9.

Ramura `feat/atomic-versioned-files` modifică 65 de fișiere față de `c1230f3`. Lista completă se obține cu `git diff --name-only c1230f3 HEAD`.

| Zonă | Modificări principale |
|---|---|
| Manager și protocol comun | [files.py](../manager/files.py), [publication.js](../manager/publication.js), [server.js](../manager/server.js), runtime, workeri, joburi și validarea căilor. Publicare, revizii, suspendare și recuperare |
| Backend | [server.js](../backend/server.js), middleware HTTP, servicii de fișiere și clientul managerului. Salvare condiționată, conflicte, limite și cereri întrerupte |
| Interfață | Workspace și Explorer, stiluri, [conflicte](../frontend/js/workspace-conflict.js), file, stare și [încărcări](../frontend/js/file-upload.js). Ciorne recuperabile, comparație și rezultate per fișier |
| Infrastructură și probe | Unități systemd, stocare, [laborator](../infra/verify/publication.py), teste în infra/verify, tests și frontend/qa, praguri în tools/run_tests.py și documentație |

**Severitate ridicată.** Trunchierea, suprascrierea unei versiuni mai noi și redirecționarea prin legături sunt riscurile principale tratate. Rămân de verificat scrierile externe deja în curs și durabilitatea la pierderea alimentării. Mutarea și redenumirea în Explorer cer în continuare RENAME_NOREPLACE și pot fi refuzate pe montarea partajată. Testează separat aceste operații.

**Severitate medie.** Avertismentul de curățare în timpul unei scrieri active îngreuna diagnosticarea. Mai rămân riscurile de pierdere a ciornei la închiderea forțată a browserului, de efecte parțiale într-un lot și de latență la suspendare. [Punctele de extensie](FILES-1011.md#extensii-separate) acoperă publicarea segmentelor pentru 12, ștergerea datelor locale pentru 16, revizia operației inverse pentru 19 și baza ciornelor incrementale pentru 21.

## Verificări locale

Baza este `c1230f3`. Node 22.22.1, teste sintetice fără Docker, runsc, XFS sau operații privilegiate asupra serviciilor.

| Comandă | Rezultat |
|---|---|
| npm run build:manager | Compilare reușită |
| npm test | 572/572 offline, anterior 514. Grupe în ordinea runnerului 56, 121, 58, 126, 135, 4, 47, 16, 9 |
| npm run test:frontend | 16/16, incluse în offline. Modele, DOM și Monaco simulate |
| npm run test:loopback | 46/46 locale, anterior 38. Server HTTP pe 127.0.0.1, sesiuni reale, SQLite în memorie și runtime simulat |
| bash -n, shellcheck -x și --dry-run pentru publication.sh | Au trecut. Fără --apply |

[Fișierele sintetice](../infra/verify/test_atomic_files.py) exercită helperul real pe disc, inclusiv scriere scurtă, defecțiune după un bloc, linkuri, FIFO, quota, fsync, rename, curățare și instantanee înainte și după publicare. [Testele managerului](../tests/publication.test.js) simulează conexiunile, operații simultane, restart, suspendare și reconciliere. [Testele HTTP](../tests/publication.loopback.test.js) trec prin autentificare, rutele aplicației, serviciile de fișiere, validarea planului și helperul Python într-un home temporar. Nu pornesc daemonul managerului. [Conflictele](../frontend/qa/conflict.test.cjs) și [încărcările](../frontend/qa/upload.test.cjs) acoperă recuperare, tastatură, stare offline, reconectare, alegeri și loturi.

### Chrome cu două file și stocare simulată

**Test local separat · result: passed.** Două file Chrome fără interfață, cu aceeași sesiune sintetică, au deschis editorul Monaco real. [Serverul de test](../frontend/qa/workspace-serve.cjs) folosește rutele aplicației, sesiunea prin cookie, SQLite în memorie și un singur fișier simulat. Terminalul, Docker și stocarea sunt simulate. Pagina încarcă dependențele CDN existente. Această probă nu necesită acces la instalarea privilegiată.

La prima reconectare, statusul păstra eroarea de rețea și promitea o reîncercare deși conflictul suspendase salvarea automată. După `da3402e`, o citire reușită care confirmă conflictul lasă doar „Nesalvat · conflict”. [Proba repetată](../frontend/qa/conflict-browser.js) a confirmat următoarele comportamente.

1. Pornind din A, o filă a păstrat C la eșecul autosalvării offline. Cealaltă a salvat B cu Ctrl+S. Reconectarea a păstrat C în editor și B pe disc.
2. Alt+Shift+S, Tab și Enter au deschis comparația cu B și C. Esc a readus focusul în editor. La 390 × 768 px, ambele opțiuni și statusul se aflau în ecran. După „Preiau de pe disc” au rămas selectabile ambele texte cu API-ul clipboard indisponibil.
3. La o nouă modificare a discului înainte de „Păstrez versiunea mea”, serverul a răspuns 409. După afișarea versiunii mai noi și reconfirmare, textul local s-a salvat. Copia anterioară de pe disc a rămas disponibilă și după reîncărcarea paginii.

Pentru repetare, din rădăcina checkout-ului pornește `node frontend/qa/workspace-serve.cjs`. În alt terminal cu dev-browser disponibil, rulează comanda de mai jos. Folosește o instanță proaspătă a serverului pentru fiecare rulare. Închide serverul cu Enter în primul terminal. Se oprește automat după 15 minute.

```bash
dev-browser -b educode-files-1011 --headless --idle-timeout 5m --quiet-page -t 90 run frontend/qa/conflict-browser.js
```

## Încercare blocată pe Kubuntu · 23 decembrie 2026

Operatorul a obținut simularea din rădăcina checkout-ului. Deschiderea volumului a fost refuzată cu `stage: null`. A lipsit socketul managerului, verificarea LUKS a oprit manager-flow și publication înainte de crearea contului, iar health.js nu era instalat. În timpul diagnosticării, /proc/swaps indica un swap activ, core_pattern era cel cerut, montarea și maparea lipseau. Instalarea 03 din /opt/educode era mai veche decât codul din checkout. Nu există un rezultat al probelor de întrerupere, concurență sau cotă din această încercare.

La open, verificarea swapului precede citirea registrului și solicitarea parolei. Refuzul în această etapă nu permite concluzii despre parolă sau integritatea volumului. Actualizarea raportează coduri fixe pentru swap, core_pattern, registru, suport, deblocare și montare. Verificarea locală `./infra/verify/publication.sh --check-install` a semnalat codul vechi. Extracția într-un director temporar a confirmat conținutul arhivei de actualizare. Serviciile și volumul se verifică separat de operator.

## Redeschidere pe Kubuntu · 23 decembrie 2026

La 13:24 UTC operatorul a confirmat că, după oprirea serviciilor și reaplicarea profilului 07, `open` și `health` au dat `ok`. Maparea este activă și criptarea confirmată. Starea `backup_status: unknown` indică lipsa informațiilor despre acoperirea ultimului set. Nu stabilește dacă setul este complet. Înainte de actualizare, verificarea `--check-install` a semnalat fișiere lipsă sau diferite în /opt/educode și o unitate systemd veche.

După actualizare, operatorul a confirmat compilarea extensiei native, concordanța fișierelor verificate și a unității managerului cu revizia de lucru, precum și succesul controlului de stocare din /opt/educode. Aceste verificări preced pornirea serviciilor și probele de acces și de flux 03.

## Verificarea identității web pe Kubuntu · 23 decembrie 2026

Operatorul a confirmat aplicarea filtrului și verificarea proprietarilor și a modului 0660 pentru socketuri. La prima pornire cu unitatea web `Type=simple`, manager-access s-a oprit la „identitatea procesului web”. Fluxul 03 și health al managerului nu s-au executat în acel bloc. Ulterior, verificarea doar în citire a identității procesului Node activ a confirmat utilizatorul, grupul privat, lipsa capabilităților efective și NoNewPrivs. Mesajul inițial nu identifica exact condiția refuzată.

Este posibil ca proba să fi citit procesul în timpul pregătirii lui. Începând cu `4fea007`, unitatea web folosește [Type=exec](https://man7.org/linux/man-pages/man5/systemd.service.5.html#OPTIONS) pentru ca systemd să aștepte execuția binarului înainte de a raporta pornirea. Verificarea accesului păstrează toate condițiile și indică acum ce câmpuri au eșuat. Verificarea statică a unității web a dat cod 0, cu avertisment pentru legătura egress inaccesibilă contului fără privilegii. Repetarea de către operator a trecut.

### Reluarea după refuzul de identitate

Doar pentru laboratorul gol cu volumul deschis, instalarea anterioară confirmată și serviciile de infrastructură deja pornite. Verificarea --check-install include acum și unitatea web. Dacă singura diferență este infra/educode-web.service, actualizează doar această unitate. Repornirea webului închide conexiunile lui. Rulează din checkout-ul verificat, fără sesiuni de elev.

```bash
cd /home/teodor/EduCode &&
sudo systemctl stop educode-web.service &&
sudo install -o root -g root -m 0644 infra/educode-web.service /etc/systemd/system/educode-web.service &&
./infra/verify/publication.sh --check-install &&
sudo systemctl daemon-reload &&
sudo systemctl start educode-web.service &&
sudo ./infra/verify/manager-access.sh --apply &&
sudo ./infra/verify/manager-flow.sh --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

Dacă revine refuzul, notează doar numele verificărilor eșuate. Nu transmite /proc/*/environ, configurația web sau chei. Nu continua la proba de întrerupere până când ambele verificări 03 trec și health confirmă starea inactivă și curățarea completă.

## Refuz la prima creare Workspace · 23 decembrie 2026

După actualizarea unității web, operatorul a confirmat concordanța instalării, toate verificările manager-access, LUKS și pornirea runsc. Manager-flow a eșuat la exercise și a confirmat curățarea. În jurnalul filtrat pentru contul sintetic apar open și init permise, verificarea exec permisă și refuzul create cu NONZERO_EXIT, urmat de remove permis. Prima încercare nu a înregistrat apelul de sistem sau errno. Lanțul de comenzi s-a oprit înainte de health.

[Gofer partajat poate refuza RENAME_NOREPLACE](https://github.com/google/gvisor/blob/master/pkg/sentry/fsimpl/gofer/filesystem.go#L1451-L1455). Începând cu `0b074e9` clientul de laborator arată etapa și codurile recunoscute, iar diagnosticul din checkout filtrează și refuzurile managerului. De la `c941a29`, pentru un nume liber, EINVAL la renameat2 declanșează [publicarea exclusivă prin linkat](FILES-1011.md#protocolul-de-publicare). Testele cu EINVAL injectat au trecut, inclusiv coliziune târzie, curățarea după întrerupere, lipsa diagnosticului în HTTP și verificarea versiunii la următoarea salvare.

### Reluarea după refuzul create

Pe același laborator dedicat gol, fără sesiuni, cu stocarea și infrastructura încă active, verifică dacă doar cele cinci fișiere din arhiva de mai jos diferă. La alte diferențe folosește procedura completă. Arhiva a fost verificată separat într-un director temporar. Oprirea managerului și a webului închide conexiunile lor.

```bash
cd /home/teodor/EduCode &&
set -o pipefail &&
git diff --quiet HEAD -- &&
sudo systemctl stop educode-web.service educode-manager.socket educode-manager.service &&
git -c tar.umask=0022 archive HEAD manager/{files.py,publication.js,server.js} backend/services/capture.js infra/verify/manager_flow.js |
sudo tar -x --no-same-owner --no-overwrite-dir -C /opt/educode &&
./infra/verify/publication.sh --check-install &&
sudo systemctl start educode-manager.socket educode-web.service &&
sudo ./infra/verify/manager-access.sh --apply &&
sudo ./infra/verify/manager-flow.sh --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

Mesajul opțional `INFO · create · renameat2 EINVAL · linkat` indică folosirea variantei compatibile la această rulare. Cere în continuare PASS pentru Workspace, terminal, Run și curățare. La eșec notează doar liniile INFO, FAIL și Refuz în jurnal. Dacă actualizarea sau o probă eșuează, oprește procedura. Abia după succesul ambelor probe 03 și confirmarea stării inactive în health continuă cu pasul 6.

### Fluxul 03 confirmat pe Kubuntu

După actualizarea celor cinci fișiere la revizia `ae76f4c`, operatorul a confirmat concordanța instalării, accesul 03, LUKS și pornirea runsc. Linia `INFO · create · renameat2 EINVAL · linkat` confirmă că la această rulare montarea a refuzat RENAME_NOREPLACE și publicarea exclusivă a reușit prin linkat. Au trecut crearea, editarea și citirea în Workspace, terminalul interactiv cu revalidare, Run Python cu intrare, ieșire și cod final și curățarea contului sintetic.

Health a raportat `active=0`, `queued=0`, `pendingPublications=0`, `cleanupBlocked=false` și zero operații în fiecare grup. Contoarele `UNKNOWN_OPERATION=1` și `BAD_PEER=2` corespund cererii invalide și celor două identități străine testate deliberat în [manager-access](../infra/verify/manager_lab.py). Această probă a verificat fluxul obișnuit.

## Publicare pe Kubuntu · 23 decembrie 2026

**publication.sh --apply · result: passed** la revizia de lucru `fce55ff`. Operatorul a executat proba cu webul oprit. Evenimentele filtrate ale contului sintetic acoperă intervalul 14:16:47–14:17:25 UTC. Nu s-au păstrat identificatorul și liniile brute.

- **Manager și sandbox.** În două transferuri separate, clientul a transmis 64 KiB din 8 MiB declarați. După oprirea managerului a dispărut workerul rămas. După oprirea sandboxului s-a restabilit accesul. În ambele cazuri originalul a rămas intact, iar verificarea directorului și a intențiilor a trecut.
- **Salvări concurente.** În fiecare dintre cele patru runde, o singură scriere cu baza comună a reușit. Reluarea celeilalte a dat CONFLICT. Repetarea scrierii acceptate a returnat aceeași versiune și citirea a confirmat textul câștigător. Proba folosește două conexiuni la manager, pentru același cont.
- **Cotă XFS.** Au fost acceptate 31 de încărcări a câte 8 MiB pe planul free cu home de 256 MiB. Înlocuirea următoare a dat NO_SPACE. Conținutul și versiunea veche s-au păstrat.
- **Curățare și health.** Operatorul a obținut `PASS curățare` și `PASS 10+11`. Contul, rețeaua și workerii de test au fost eliminați. Toate grupurile au raportat zero operații active sau în coadă, `pendingPublications=0` și `cleanupBlocked=false`. Singurul contor din limits, `SANDBOX_RESTART=1`, corespunde întreruperii provocate de script.

Aceste întreruperi au avut loc în timpul primirii corpului cererii. Pierderea alimentării, întreruperea între linkat și unlink și întreruperea în timpul fsync au doar acoperire prin simulări. Concurența cu procese din terminal, Run sau git și rezolvarea conflictelor în browser cer probe distincte.

### Avertisment de audit și repetarea probei

În timpul umplerii cotei, jurnalul filtrat a conținut un eveniment `file_reap · CLEANUP_FAILED` la 14:17:21.504 UTC. Încărcarea în curs a reușit 121 ms mai târziu. Verificările de final au găsit jurnalul de intenții gol. [Testul de regresie](../tests/publication.test.js) a reprodus același avertisment când verificarea periodică a întâlnit blocarea exclusivă a unei publicări active. Înregistrarea inițială nu precizează cauza internă.

Începând cu `6ee57bd`, managerul amână verificarea dacă primește BUSY la intrarea în secțiunea exclusivă. Păstrează intenția. Erorile apărute după obținerea accesului sunt în continuare raportate. Această corecție ulterioară a trecut testele locale.

Pentru repetare pe același laborator dedicat gol, cu webul încă oprit și health inactiv, dacă singura diferență instalată este `manager/server.js`, rulează din checkout-ul curat următorul bloc.

```bash
cd /home/teodor/EduCode &&
git diff --quiet HEAD -- &&
sudo systemctl stop educode-manager.socket educode-manager.service &&
sudo install -o root -g root -m 0644 manager/server.js /opt/educode/manager/server.js &&
./infra/verify/publication.sh --check-install &&
sudo systemctl start educode-manager.socket &&
sudo ./infra/verify/publication.sh --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

Reverifică rezultatele și jurnalul conform pasului 7 înainte de repornirea webului. Suprapunerea verificării periodice cu scrierea este deterministă în testul offline. Momentul exact depinde de planificare în laborator.

### Repetarea confirmată pe Kubuntu

**publication.sh --apply · result: passed.** La revizia de lucru `7ec9ad3` cu remedierea `6ee57bd`, operatorul a confirmat concordanța instalării și toate liniile PASS pentru manager, sandbox, concurență, cotă și curățare. Health a raportat din nou zero operații active sau în coadă, zero publicări restante, `cleanupBlocked=false` și o singură întrerupere a sandboxului, cea provocată de script.

Cele 153 de evenimente filtrate pentru acest cont sintetic în 23 decembrie 2026, 14:53:15–14:53:54 UTC, includ eliminarea workerului după restart, 31 de încărcări acceptate și eliminarea contului. Nu s-a repetat `file_reap · CLEANUP_FAILED`. Momentul suprapunerii rămâne acoperit determinist prin testul offline.

### Modificări din terminal, Run și git

**publication.sh --external --apply · result: passed.** Vezi [rezultatul după redeschidere](#rezultatul-probei-externe-pe-kubuntu). Proba suplimentară rulează cu webul oprit, independent de proxy. Folosește aceleași verificări de instalare, laborator dedicat gol, stocare, imagine, limite, inventar și curățare ca la pasul 6. Creează un singur cont sintetic nou. Clientul folosește exclusiv managerul sub UID web, cu termen de 120 s pentru scenariu. Nu repetă opririle și umplerea cotei. Fără --apply, modul --external rămâne o simulare.

Pentru instalarea care a trecut proba la `7ec9ad3`, verificarea ar trebui să indice doar `frontend/js/workspace-state.js` pentru mesajul de reconectare și `infra/verify/publication.js` pentru clientul sintetic. Pe același laborator gol, cu serviciul web inactiv și managerul disponibil, rulează din checkout-ul curat.

```bash
cd /home/teodor/EduCode &&
git diff --quiet HEAD -- &&
./infra/verify/publication.sh --external --dry-run &&
sudo install -o root -g root -m 0644 frontend/js/workspace-state.js /opt/educode/frontend/js/workspace-state.js &&
sudo install -o root -g root -m 0644 infra/verify/publication.js /opt/educode/infra/verify/publication.js &&
./infra/verify/publication.sh --check-install &&
sudo ./infra/verify/publication.sh --external --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

1. Terminalul schimbă fișierul de test și pregătește indexul git local. O încercare de salvare cu baza anterioară trebuie să întoarcă CONFLICT cu versiunea corectă și să păstreze textul.
2. Run Python citește textul scris din terminal, modifică fișierul și așteaptă pe stdin. Se repetă verificarea conflictului.
3. Clientul salvează pe baza actuală, cu terminalul și Run deschise. După reluare ambele trebuie să citească textul nou. Durata save_ms include întreaga cerere de salvare. Pauza izolată poate fi mai scurtă.
4. Git restaurează fișierul din indexul local. Se cere al treilea conflict. Proba nu folosește repo-ul operatorului sau un server git. Controlează absența temporarelor și a workerilor înainte de ștergerea resurselor sintetice. Se verifică schimbări ordonate între citire și salvare. O scriere în zbor în momentul suspendării rămâne un caz separat.

Ieșirea așteptată include `PASS terminal`, `PASS run`, `PASS resume · save_ms` cu un număr, `PASS git`, `PASS external`, `PASS curățare` și `PASS 10+11 external`. Verifică health conform pasului 7. La refuz, păstrează webul oprit.

### Reluarea probei externe după reboot

La `d69a3b9`, operatorul a confirmat simularea și concordanța ambelor fișiere instalate. Prima încercare cu --external --apply a fost refuzată la verificarea LUKS, înainte de crearea contului sintetic. Comanda health a managerului nu s-a executat. Pe 23 decembrie 2026 la 22:19 UTC, după repornirea gazdei, verificarea în citire a găsit swap activ, maparea și montarea absente, serviciile oprite și docker.socket activ. Controlul refuză inclusiv swap activ cu zero octeți utilizați. Aceste constatări nu stabilesc starea datelor de pe volumul închis.

Pentru acest caz, pe laboratorul dedicat gol, fără alte sarcini Docker și cu instalarea confirmată, reia [profilul 07](STORAGE-07.md#pornirea-obișnuită-pe-kubuntu). Verifică întâi `free -h`. Dezactivarea swapului afectează întreaga gazdă. Continuă doar dacă memoria disponibilă este suficientă și maparea și montarea lipsesc în continuare. Introdu parola numai la promptul local al volumului existent. Nu recrea volumul. Lasă webul oprit.

```bash
cd /home/teodor/EduCode &&
sudo systemctl stop educode-web.service educode-{manager,verify}.{socket,service} docker.socket docker.service containerd.service &&
sudo swapoff --all &&
sudo systemctl mask --runtime hibernate.target hybrid-sleep.target suspend-then-hibernate.target &&
sudo sysctl -p /etc/sysctl.d/99-educode-core.conf &&
sudo ./infra/setup-storage.sh open --apply &&
sudo systemctl daemon-reload &&
sudo ./infra/setup-storage.sh health &&
sudo systemctl start educode-egress.service containerd.service docker.service &&
sudo ./infra/setup-egress.sh --apply &&
sudo systemctl start educode-verify.socket educode-manager.socket &&
sudo ./infra/verify/publication.sh --external --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

La refuz oprește procedura. Verificarea preliminară poate adăuga [coduri fixe de diagnostic](STORAGE-07.md#diagnostic-la-deschidere). Ea rulează din checkout și păstrează refuzul inițial chiar dacă starea se schimbă în timpul diagnosticului.

### Rezultatul probei externe pe Kubuntu

**23 decembrie 2026 · revizia de lucru `d124b0b` · result: passed.** După reaplicarea profilului 07, operatorul a confirmat la 22:22 UTC deschiderea volumului existent, maparea activă, criptarea și filtrul de ieșire. Au trecut terminal, Run Python, reluarea, git, verificarea directorului și curățarea. Linia finală a fost `PASS 10+11 external`.

- [Clientul sintetic](../infra/verify/publication.js) a verificat trei răspunsuri CONFLICT cu revizia de pe disc. După fiecare refuz a recitit textul și revizia și a confirmat că ambele s-au păstrat.
- Salvarea cu baza actuală a durat **445 ms** pentru întregul apel prin manager, cu shell-ul deschis și programul Python în așteptare la stdin. După reluare ambele au citit versiunea publicată. E o singură măsurătoare. Nu estimează durata suspendării sau o percentilă.
- În jurnalul filtrat pentru contul sintetic, cele trei refuzuri write au motivul NONZERO_EXIT. Clientul a verificat cauza fiecăruia. Au fost permise o scriere, Run, resume și remove. DISCONNECTED la terminal corespunde închiderii explicite a fluxului la final. Nu s-au păstrat liniile brute sau ID-ul.
- Health a raportat zero operații active sau în coadă în fiecare grup, zero publicări restante, `cleanupBlocked=false` și contoarele kills și limits goale.

Proba confirmă modificări încheiate înainte de fiecare salvare. Nu acoperă o scriere aflată în curs la suspendare, o pană de curent sau traseul complet din browser.

### Concluzii pentru dezvoltare

1. **Păstrăm verificarea bazei în manager.** Cele trei conflicte și recitirile confirmă protecția pentru schimbări încheiate între deschidere și salvare pe această combinație de runsc, Gofer și XFS. Un terminal sau un Run deschis nu impune închiderea editorului. Verificarea periodică din browser ajută elevul să afle mai repede despre schimbare. Decizia se ia din nou la fiecare salvare.
2. **Prioritatea de integritate rămâne suprapunerea cu scrierile externe.** Urmează [proba cu un descriptor deschis](#scriere-concurentă-din-run) și verificarea separată a operațiilor de intrare și ieșire în curs la suspendare. Rezultatul din 23 decembrie nu acoperă aceste cazuri sau pierderea alimentării.
3. **Păstrăm limitele și ritmul de autosalvare.** Cei 445 ms includ costurile managerului și workerului. Măsoară separat timpul de la browser la confirmare și durata suspendării, pe mai multe salvări, cu și fără Run. Compară p50 și p95 pe echipamentul țintă înainte de ajustări. Cozile goale după curățare confirmă starea finală, fără să măsoare capacitatea unei clase.
4. **Validarea integrată rămâne deschisă.** Verifică prin HTTPS cu două sesiuni sintetice că 409 păstrează ciorna, ambele versiuni sunt recuperabile și reconcilierea după reconectare cere alegerea elevului. Verifică separat [acoperirea ultimei copii](STORAGE-07.md). La redeschidere, `backup_status=unknown` și `failed_homes=null` indică lipsa informațiilor de acoperire. Nu deduce că backupul este complet sau că a eșuat.

### Scriere concurentă din Run

**publication.sh --writer --apply · result: not run.** Proba opțională din `cd0d2a5` folosește aceleași condiții, cont sintetic, verificări ale directorului și curățare ca --external. Clientul are termen de 120 s, Run păstrează limita de 30 s pe planul free. Scriptul nu cere întreruperea serviciilor sau umplerea cotei.

1. Un program Python păstrează deschis fișierul sintetic și rescrie șapte octeți per pas, cel mult 2048 de pași cu așteptare de 5 ms între scrieri. Păstrează în memorie reviziile produse. După primele două scrieri clientul încearcă o salvare cu baza anterioară.
2. Se cere CONFLICT cu o revizie produsă de program. Acesta verifică dacă textul curent îi aparține și oprește bucla. Clientul recitește fișierul și salvează condiționat pe baza curentă.
3. Programul verifică vechiul conținut prin descriptorul păstrat, scrie și sincronizează încă o dată prin el, apoi redeschide calea. Clientul verifică textul nou și revizia publicată. Descoperirea unei rescrieri în loc, a unei revizii străine sau a unui succes al salvării vechi oprește proba.

[Testul offline](../tests/publication.test.js) execută programul Python fix într-un director temporar cu manager simulat. Verifică succesul și cele trei erori injectate. [Testele de laborator simulate](../infra/verify/test_publication_lab.py) acoperă refuzul preliminar și curățarea inclusiv după eșec. Chiar dacă proba trece în laborator, momentul exact al suspendării în raport cu un apel de sistem rămâne necunoscut.

Pe același laborator dedicat gol, cu volumul deschis, filtrul activ, webul oprit și managerul disponibil, singura diferență față de instalarea confirmată la `d124b0b` este clientul de laborator. Dacă instalarea diferă și în alte puncte, verifică pasul 4. Pentru actualizarea clientului și proba opțională folosește un checkout curat.

```bash
cd /home/teodor/EduCode &&
git diff --quiet HEAD -- &&
./infra/verify/publication.sh --writer --dry-run &&
sudo install -o root -g root -m 0644 infra/verify/publication.js /opt/educode/infra/verify/publication.js &&
./infra/verify/publication.sh --check-install &&
sudo ./infra/verify/publication.sh --writer --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

Așteaptă în ordine `PASS conflict`, `PASS descriptor`, `PASS writer`, `PASS curățare` și `PASS 10+11 writer`. Aplică verificările de la pasul 7. La eroare păstrează webul oprit și notează etapa și codul fix. Nu publica identificatori, conținut sau jurnale brute.

### Accesul din browser pe instalarea de laborator

La verificarea în citire după proba externă, webul era oprit, portul TCP 443 nu avea ascultător local și systemd nu a găsit unitățile nginx, caddy sau apache2. [Profilul de laborator 07](../infra/verify/storage_lab.py) propune `https://localhost` la crearea configurației. O configurație existentă poate avea altă origine. Înainte de pasul 8 confirmă local originea HTTPS, certificatul, proxy-ul autorizat, transmiterea schemei HTTPS și conexiunile WebSocket conform [07](DEPLOY-07.md). Nu transmite web.env și nu dezactiva validările HTTPS. Folosește numai un cont sintetic verificat al aplicației. Contul temporar din script a fost șters și nu are sesiune web.

## Fișa probelor

| Probă | Rezultat |
|---|---|
| Redeschidere LUKS2, actualizare, --check-install și verificarea instalată a stocării | result: passed · confirmat de operator |
| Aplicarea filtrului și verificarea modului socketurilor | result: passed · confirmat de operator |
| Acces 03 la prima pornire după actualizare | result: failed · identitatea procesului web |
| Acces 03 după instalarea unității web Type=exec | result: passed · confirmat de operator |
| Flux 03 după actualizarea web | result: failed · create, pornire runsc și curățare confirmate |
| Repetarea 03 cu diagnosticul și publicarea exclusivă prin linkat | result: passed · confirmat de operator |
| Health manager după fluxul 03 | result: passed · fără operații sau intenții restante, curățare deblocată |
| Oprire manager în transfer, eliminare worker, verificarea originalului | result: passed · PASS manager |
| Oprire sandbox în transfer și redeschidere | result: passed · PASS sandbox |
| Patru runde de salvări concurente din două conexiuni ale aceluiași cont sintetic | result: passed · PASS race |
| Epuizarea cotei XFS la înlocuire | result: passed · PASS quota |
| Curățare finală și health | result: passed · avertisment de audit investigat separat |
| Repetare după corecția de audit din 6ee57bd | result: passed · confirmată de operator, fără avertismentul anterior |
| Întrerupere între linkat și unlink sau în timpul fsync pe gazdă | result: not run |
| Instalarea pentru --external și verificarea codului | result: passed · confirmată de operator |
| Prima verificare preliminară --external după reboot | result: failed · volum închis și swap activ, fără cont creat |
| Modificări din terminal, Run și git, coerență după reluare și timp de salvare | result: passed · trei conflicte, o salvare de 445 ms, curățare și health confirmate |
| Buclă de scrieri din Run și descriptor vechi după publicare (--writer) | result: not run |
| Operație de intrare sau ieșire în curs la suspendare și durata efectivă a pauzei | result: not run |
| Chrome local, Monaco, două file, reconectare și tastatură cu stocare simulată | result: passed · probă separată de laborator |
| Browser prin HTTPS cu gVisor, cititor de ecran și dispozitiv slab | result: not run |
| Durabilitate pe suportul țintă după oprire necontrolată | result: not run |
| Repetarea suitei complete după reboot și pe Ubuntu Server | result: not run |

Notează separat revizia, ora UTC, versiunile Linux, Docker și runsc, configurația de stocare, planul, memoria disponibilă, latențele și fiecare rezultat. Nu include secrete, texte de elev, capturi cu cod sau identificatori de sesiune.

## Pași în ordine pe Kubuntu

1. Folosește exclusiv o gazdă de laborator dedicată, goală, cu date sintetice. Asigură inventarul și condițiile [01](SANDBOX-01.md), [03](DEPLOY-03.md), [04](VALIDATION-04.md), [05–07](DEPLOY-07.md) și [08–09](RESULTS-0809.md). Verifică imaginea cu /educode-init, filtrul, DNS, DirectFS dezactivat, spațiul și cotele. Interzice accesul altor utilizatori, joburile de mentenanță și backupurile paralele. Oprește-te la orice refuz.
2. Din checkout-ul curat, instalează dependențele și reconstruiește extensia pentru Node de pe gazdă conform 03. Verifică înainte de instalare.

```bash
npm run build:manager
npm test
npm run test:loopback
npm run check:repo
git status --short
./infra/verify/publication.sh --dry-run
```

### Reluarea pe instalarea existentă 03 și 07

3. Acest traseu se aplică laboratorului Kubuntu deja instalat, după reboot, cu volumul închis, profilul 07 instalat, servicii fără activitate și fără alte containere în lucru. Pentru o instalare nouă urmează [03](DEPLOY-03.md#instalare-de-laborator) și [07](DEPLOY-07.md). Oprește-te la primul refuz din oricare bloc. Înainte de swapoff verifică memoria disponibilă. Salvează lucrul deschis. Dezactivarea swapului este globală și poate epuiza memoria unei gazde încărcate. Nu șterge fișierul de swap.

```bash
cd /home/teodor/EduCode &&
free -h &&
cat /proc/swaps /proc/sys/kernel/core_pattern
```

Dacă memoria permite, aplică [profilul după reboot](STORAGE-07.md#pornirea-obișnuită-pe-kubuntu). Introdu parola volumului existent numai la promptul local cryptsetup. Nu rula create, provision, activate, migrate sau grow pentru această actualizare.

```bash
cd /home/teodor/EduCode &&
sudo systemctl stop educode-web.service educode-{manager,verify}.{socket,service} docker.socket docker.service containerd.service &&
sudo swapoff --all &&
sudo systemctl mask --runtime hibernate.target hybrid-sleep.target suspend-then-hibernate.target &&
sudo sysctl -p /etc/sysctl.d/99-educode-core.conf &&
sudo ./infra/setup-storage.sh open --apply &&
sudo ./infra/setup-storage.sh health
```

Așteaptă `encrypted: true`, `mapping: active` și rezultat ok. Open pregătește inclusiv manager-intents pe volumul verificat. La refuz păstrează imaginea și registrul. Consultă [codurile de refuz](STORAGE-07.md#diagnostic-la-deschidere).

4. Actualizează codul dintr-o revizie curată și revizuită. Blocul Bash este pentru instalarea 03 existentă cu directoare de cod controlate de root, fără legături simbolice sau acces la scriere pentru web. Presupune că pachetele, configurația locală, egress și restul unităților corespund deja reviziei. Comenzile cmp opresc procedura la diferențe. În acel caz verifică instalarea din [03](DEPLOY-03.md) înainte de a continua. Păstrează configurația locală, node_modules și datele. Nu recrea utilizatorii.

```bash
cd /home/teodor/EduCode &&
set -o pipefail &&
git diff --quiet HEAD -- &&
npm run build:manager &&
cmp package.json /opt/educode/package.json &&
cmp package-lock.json /opt/educode/package-lock.json &&
cmp infra/educode.env /opt/educode/infra/educode.env &&
cmp infra/plans.conf /opt/educode/infra/plans.conf &&
cmp infra/egress.py /opt/educode/infra/egress.py &&
git -c tar.umask=0022 archive HEAD backend shared manager frontend infra/{student,storage,sandbox_host,account_lifecycle,backup}.py infra/verify/{manager_flow,operations,publication,transfers,reconnect,deletion}.js |
  sudo tar -x --no-same-owner --no-overwrite-dir -C /opt/educode &&
sudo install -o root -g root -m 0755 manager/build/peer.node /opt/educode/manager/build/peer.node &&
sudo install -o root -g root -m 0644 infra/educode-{manager,web}.service /etc/systemd/system/ &&
./infra/verify/publication.sh --check-install &&
sudo /usr/bin/python3 -IB /opt/educode/infra/storage.py &&
echo "PASS · verificarea instalată a stocării"
```

Verificarea --check-install este doar de citire și se poate rula separat înainte de actualizare. Compară fișierele de cod necesare probelor și unitățile manager și web. Nu pornește servicii și nu confirmă starea runtime. Dacă actualizarea a fost întreruptă, lasă serviciile oprite și repetă blocul complet din aceeași revizie după remediere.

5. După PASS la verificarea instalării și succesul controlului de stocare, reîncarcă unitățile, inclusiv serviciul egress de pe volumul montat. Pornește dependențele 07 înainte de manager și web.

```bash
sudo systemctl daemon-reload &&
sudo systemctl start educode-egress.service containerd.service docker.service &&
sudo ./infra/setup-egress.sh --apply &&
sudo systemctl start educode-verify.socket educode-manager.socket educode-web.service &&
sudo ./infra/verify/manager-access.sh --apply &&
sudo ./infra/verify/manager-flow.sh --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

6. După PASS la 03 și curățare completă, oprește webul. Rulează [scriptul](../infra/verify/publication.sh) din checkout. Fără argument sau cu --dry-run descrie doar proba. Numai --apply permite execuția.

```bash
sudo systemctl stop educode-web.service &&
sudo ./infra/verify/publication.sh --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

[Controlul](../infra/verify/publication.py) cere web inactiv, preflight-ul dedicat, zero conturi și workeri existenți, jurnal gol, cel puțin 2 GiB liberi pe volumul de date și pe suportul loop când există, plan free de 256 MiB pentru home. Generează singur ID-ul de 31 cifre, în afara domeniului SQLite. [Clientul](../infra/verify/publication.js) rulează cu UID/GID web, fără grupuri suplimentare. Nu acceptă ID-uri de elev de la operator. Termen general 900 s, curățare în finally cu încă 100 s și termene separate pentru clienți și comenzi.

În primele două cazuri se trimit 64 KiB din 8 MiB declarați. După verificarea inventarului se întrerupe procesul principal al serviciului manager, apoi, într-o încercare separată, doar sandboxul sintetic pe ID complet. După fiecare caz se verifică textul inițial, directorul direct pe descriptori, lipsa temporarelor și a workerilor. Aceste opriri acoperă primirea corpului. Defecțiunile din timpul scrierii și de după rename sunt simulate offline. Scriptul nu întrerupe alimentarea gazdei.

Urmează patru runde cu două conexiuni independente ale managerului, o singură bază și două texte distincte. Se cere un singur succes. La reluare, perdantul primește CONFLICT și câștigătorul obține aceeași versiune. Apoi 31 de fișiere de câte 8 MiB ocupă 248 MiB. O înlocuire de încă 8 MiB trebuie să dea NO_SPACE și să păstreze textul și versiunea veche. Cota este cea a elevului sintetic. Nu umple discul gazdei.

Ieșirea așteptată include identificatorul temporar și, în ordine, liniile următoare cu exit 0.

```text
PASS manager
PASS sandbox
PASS race
PASS quota
PASS curățare
PASS 10+11
```

7. Verifică în health că toate cozile și operațiile active sunt la zero, pendingPublications=0 și cleanupBlocked=false. Confirmă lipsa workerilor, a proceselor orfane, a resurselor temporare ale contului și a erorilor de reluare. La eșec păstrează webul oprit. Consultă local jurnalul managerului și verificatorului. Folosește [recuperarea 03](DEPLOY-03.md#probe-manuale-pe-kubuntu) numai după confirmarea ID-ului sintetic și proprietarului. Nu șterge manual intenții sau fișiere după prefix. La blocarea daemonului ori pierderea gazdei, curățarea automată trebuie verificată din nou.
8. După curățare, pornește webul numai în laborator. Folosește două sesiuni sintetice cu baza A. Salvează B într-una și editează C în cealaltă, inclusiv offline. Verifică „Nesalvat”, refuzul după reconnect, Alt+Shift+S, copierea ambelor texte cu clipboard blocat, Compară, Esc, fiecare alegere, recuperarea și expirarea. Modifică din nou discul înainte de „Păstrez versiunea mea” și cere un nou conflict. Repetă cu modificări din terminal, git și Run, inclusiv în timpul salvării. Măsoară pauzele și confirmă reluarea shell-ului și a celorlalți workeri. Repetă cu folder, coliziune, anulare, fișier prea mare și rezultat parțial pe un ecran mic. Elimină conturile sintetice conform procedurii 03.
9. Repetă verificările de izolare și supraveghere în condițiile 04 și 08–09. Confirmă separat pe infrastructura țintă semantica de persistență, coerența Gofer/XFS și comportamentul după restart. Repetă pe Ubuntu Server înainte de pilot. Nu deduce durabilitatea la pierderea alimentării doar din teste cu semnale sau reboot controlat.
