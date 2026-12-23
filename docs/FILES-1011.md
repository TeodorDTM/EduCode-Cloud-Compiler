# Publicarea fișierelor și recuperarea conflictelor · 10 și 11

[Limite](LIMITS-0809.md#completări-pentru-10-și-11) · [Amenințări și condiții de siguranță](THREAT-1011.md) · [Rezultate și procedură Kubuntu](RESULTS-1011.md)

## Inventarul scrierilor la c1230f3

| Flux prin platformă | Ce era atomic | Comportament după modificare |
|---|---|---|
| Upload Workspace, Explorer și loturi | Nicio protecție după trunchierea destinației | Un fișier per cerere, publicare exclusivă implicită. Alegere la coliziune |
| Workspace, Ctrl+S, autosalvare, închidere, schimbarea filei, restaurare, ruta veche /api/save | Scriere directă cu trunchiere. Sincronizarea datelor nu proteja versiunea veche | Toate folosesc aceeași salvare condiționată. Restaurarea păstrează baza ciornei |
| Run și Debug fără cale explicită | Puteau salva implicit codul primit | Se cere calea. Workspace așteaptă salvarea. Build folosește discul, analiza Python poate primi o ciornă separată |
| Explorer create, proiect nou cu main, copy | Creare exclusivă, conținut vizibil în cursul scrierii | Publicare exclusivă a fiecărui fișier. La eroare de șablon se încearcă eliminarea directorului încă gol |
| Rename și move, inclusiv operații reemise din istoricul Explorer | Mutare atomică fără înlocuire pe același sistem de fișiere | Se validează sursa, se păstrează RENAME_NOREPLACE și se sincronizează ambii părinți. Nu există fallback prin copiere |
| init, mkdirWorkspace, mkdir, projectMkdir, directoarele create de copy | mkdir atomic pentru fiecare intrare | mkdir cu drepturi restrictive și sincronizarea părintelui. Un arbore poate rămâne parțial |
| Delete, inclusiv ștergerile recursive | Fiecare unlink/rmdir separat | Ștergerea limitată din 08 poate elimina legătura însăși. Nu urmează ținta. Fără tranzacție pentru arbore |
| Extragere, restaurare din arhivă | Nicio rută pentru elev | Recuperare administrativă separată, în carantină, conform 04 și 07. Nu restaura peste un home activ |

Terminalul, programele elevului, git, compilatorul și clangd pot modifica home independent. Sunt scriitori externi. Executabilul temporar Run, instalarea pachetelor și DNS în sistemul invitatului nu sunt salvări de proiect. Nu se extinde garanția la tranzacția SQLite a proiectelor, comenzi arbitrare sau operații de întreținere pe gazdă.

## Protocolul de publicare

1. Webul autentifică sesiunea, verifică originea, corpul și limita. [Managerul](../manager/jobs.js) verifică din nou operația, câmpurile, dimensiunea, numele și planul activ. Fiecare operație folosește un worker verificat conform 01, 03 și 08. Nici calea unui temporar, nici comenzi Docker nu se primesc prin API.
2. Scrierile au un singur loc per elev în coada de fișiere 08. Pentru corpuri nenule managerul așteaptă exact dimensiunea declarată înainte de a trimite antetul către helper. Un transfer lent ocupă locul, fără să suspende terminalul. Corpul întrerupt în acest punct lasă destinația intactă.
3. [Managerul](../manager/server.js) exclude lansările concurente pentru același cont. [Jurnalul privat](../manager/publication.js) înregistrează intenția pe volumul criptat înainte de publicare. [Workerii](../manager/workers.js) verifică și suspendă prin Docker mediul personal și ceilalți workeri activi ai aceluiași elev, inclusiv Run. Managerul verifică ID-ul, proprietarul, instanța, generația și starea după pause. O verificare eșuată refuză scrierea. O blocare voluntară a fișierului ar putea fi ignorată de terminal.
4. [Helperul fix](../manager/files.py) din imaginea operatorului deschide componentele din /home/student pe descriptori cu O_DIRECTORY și O_NOFOLLOW. Pentru citire fixează obiectul cu O_PATH și O_NOFOLLOW, verifică tipul regulat și nlink=1 înainte de redeschidere prin /proc/self/fd. Verifică identitatea și metadatele înainte și după citire. Refuză traversarea, caracterele de control, numele invalide, speciale, symlinkuri și hardlinkuri. Modelul de parcurgere urmează recovery_tree.py din 04.
5. După verificarea versiunii, creează în același director un frate `.synq-part-<32 cifre hex>` cu O_EXCL și O_NOFOLLOW. Tokenul aleatoriu de 128 biți aparține managerului. Helperul scrie, face flush și fsync, verifică lungimea, modul, proprietarul și identitatea temporarului. Fișierul nou aparține utilizatorului student, mod 0600. Se pierd intenționat biții de execuție, setuid/setgid și celelalte atribute ale inode-ului înlocuit.
6. Pentru o destinație liberă folosește renameat2 cu RENAME_NOREPLACE. [Gofer în modul partajat](https://github.com/google/gvisor/blob/master/pkg/sentry/fsimpl/gofer/filesystem.go#L1451-L1455) poate întoarce EINVAL pentru acest fanion. Exclusiv la această eroare, pentru publicarea unui temporar nou, helperul reverifică inode-ul, creează numele final prin [linkat](https://man7.org/linux/man-pages/man2/link.2.html) în același director și elimină numele temporar. Publicarea este atomică la linkat. Dacă altcineva a ocupat numele, operația eșuează fără suprascriere. Orice altă eroare de renameat2 oprește încercarea. Redenumirea și mutarea unei intrări existente în Explorer cer în continuare RENAME_NOREPLACE.
7. Pentru o înlocuire autorizată reverifică identitatea intrării și folosește os.replace pe descriptorii directorului. Un cititor care avea deja deschis vechiul inode poate continua să îl citească. În toate variantele urmează fsync pe director.
8. La eroare înainte de publicare se șterge temporarul și se sincronizează directorul. După publicare, o eroare de sincronizare sau pierderea răspunsului cere reverificare. Fișierul nou poate fi deja publicat. Managerul reia procesele suspendate după ieșirea verificată sau după eliminarea confirmată a workerului anulat. Păstrează locul în coadă până după curățare.

Unitatea atomică este fișierul. O oprire înainte de publicare lasă versiunea anterioară sau absența inițială. După publicare, conținutul nou este întreg. Persistența după o pană de curent depinde de implementarea rename și fsync pe traseul runsc–Gofer–XFS și de dispozitiv. Simulările acoperă stări posibile la întrerupere. Confirmarea pe infrastructura țintă rămâne obligatorie.

## Reluarea curățării

În `/srv/educode/manager-intents` managerul scrie un fișier privat 0600, îl sincronizează, îl redenumește după ID-ul elevului și sincronizează directorul 0700. Înregistrarea conține ID-ul elevului, ID-ul containerului, directorul din invitat și tokenul. Doar pentru creări exclusive păstrează și numele așteptat, inclusiv opțiunea „Păstrează ambele” când se aplică. Pentru copy indică subarborele destinație. Nu conține text, versiuni sau numele fișierului la salvare ori înlocuire. Se șterge sincronizat la finalizarea confirmată, la reconciliere sau după ștergerea confirmată a contului. În caz de eroare rămâne până la remediere. Nu face backup, schimbare de plan sau intervenții în home cu intenții active.

La pornire, înainte de listen, managerul elimină workerii orfani 08 și încearcă o înregistrare. La fiecare 10 s face încă o încercare prin rotație, fără suprapunere. O înregistrare activă blochează alte mutații pe cont. Un container găsit suspendat după restart este trimis spre oprire pe ID-ul confirmat. Un container oprit așteaptă redeschiderea normală cu verificarea 01. Managerul nu pornește și nu reia arbitrar medii pentru curățare.

Operația internă reap folosește un worker de fișiere verificat și aceeași suspendare. Cere numele temporar exact, tip regulat, proprietarul student, 0600 și un singur link. La întrerupere între linkat și unlink poate exista încă un nume pentru același inode. Numai pentru o creare exclusivă înregistrată permite exact două legături și verifică prin stat fără urmărirea legăturilor simbolice că numele public așteptat din același director indică același inode. Pentru „Păstrează ambele” verifică cel mult 100 de variante. Într-un arbore copiat caută perechea numai în directorul respectiv, în aceeași parcurgere limitată a destinației. Reverifică temporarul înainte de unlink. Nu șterge numele public. Operațiile obișnuite pe fișiere refuză în continuare inode-ul până rămâne un singur link.

Nu există ștergere după prefix sau comandă reap pentru web. Înregistrările private de pregătire rămase înainte de publicarea intenției se elimină la pornire. Urmărește `pendingPublications`, `cleanupBlocked` și evenimentele `file_reap`. Un refuz persistent cere intervenția operatorului.

## API și revizii

Toate cererile de mai jos sunt POST JSON, cu sesiunea proprie și antetul X-EduCode-Request. Se aplică no-store. Valorile din invitat sunt validate și răspunsurile de eroare au mesaje fixe.

| Rută | Intrare | Răspuns util pe succes |
|---|---|---|
| /api/fs/inspect | filePath | size, binary, version, content numai pentru text editabil |
| /api/fs/read | filePath | content, version |
| /api/fs/version | filePath | version |
| /api/fs/write | filePath, content, baseVersion | version |
| /api/read și /api/save | projectName, lang și la salvare code, baseVersion | code la citire, version la ambele |
| /api/fs/upload | targetPath, fileName, fileContentBase64, opțional choice și baseVersion | fileName efectiv, version |

Revizia editabilă este SHA-256 în hexazecimal minuscul al octeților urmați de sufixul ASCII `:dimensiune:mtime_ns:st_mode` cu valorile în zecimal. Se detectează modificări de aceeași lungime cu mtime restaurat. Numerele de dispozitiv și inode pot diferi între instanțe runsc și servesc numai verificărilor locale. Peste plafon se poate returna `metadata-` plus 64 cifre hex din metadate, fără citirea conținutului. Acest indicator nu autorizează înlocuirea. Revizia reprezintă o stare, fără istoric al schimbărilor intermediare.

- La salvare, conținutul deja identic cu cel solicitat întoarce versiunea actuală fără rescriere. Repetarea după un răspuns pierdut nu schimbă inode-ul sau mtime. Deducerea din starea curentă funcționează și după restart, fără registru nelimitat de cereri. O altă editare diferită între încercări produce conflict.
- Altfel, o bază diferită dă HTTP 409 CONFLICT și doar versiunea curentă, fără cod sursă. UI citește separat prin inspect. MISSING semnalează dispariția țintei la salvare. Lipsa bazei dă 428, datele invalide 400, depășirea mărimii 413, cota sau inode-urile epuizate 507, rata 429. BUSY și UNCERTAIN dau 503. Reîncearcă salvarea cu baza cunoscută. Verifică destinația înainte de repetarea unui upload incert.
- Upload implicit `new` refuză coliziunea cu 409 EXISTS. „Păstrează ambele” trimite `keep` și caută un nume liber, de exemplu main (1).py, cel mult 100 de variante. „Înlocuiește” trimite `replace` cu versiunea primită și poate întâlni un nou conflict. „Anulează” oprește încercarea. Transferurile nu au reluare sau deduplicare automată după pierderea răspunsului.
- Explorer citește fișierele pe rând. Validează calea relativă înainte de mkdir pentru selecția de folder. Raportează fiecare cale, rezultatul, numele efectiv sau eroarea și un rezumat. O eroare lasă celelalte fișiere confirmate intacte. Directoarele deja create pot rămâne goale. Selectorul de foldere nu transmite directoare goale. Anularea cozii se aplică elementelor încă neîncepute.

## Workspace și recuperare

| Stare | Eveniment și tranziție |
|---|---|
| Salvat | Editarea modelului trece la Nesalvat. Verificarea filei active se face la activare, revenirea în pagină, focus, online și la 30 s cât pagina este vizibilă |
| Nesalvat | Ctrl+S sau ⌘S, autosalvarea și schimbarea filei folosesc aceeași coadă per model și baza cunoscută. O verificare veche nu are prioritate asupra salvării |
| Se salvează | Succesul avansează baza pentru textul trimis. Editările apărute între timp rămân nesalvate. Eroarea păstrează textul, starea vizibilă și reîncercarea cu întârziere |
| Conflict | Discul și modelul diferă la schimbarea versiunii. Salvarea și închiderea internă sunt blocate. În două sesiuni cu baza A câștigă prima publicare B. C rămâne locală în a doua sesiune, inclusiv după restaurare. La BUSY următoarea salvare verifică din nou A |
| Rezolvare | „Păstrez versiunea mea” salvează condiționat pe revizia afișată. Dacă discul s-a schimbat iar, conflictul revine. „Preiau de pe disc” încarcă textul afișat. Ambele rețin înainte perechea de texte |
| Disc indisponibil, binar sau prea mare | Copiază ciorna și reverifică după remediere. Nu se oferă înlocuire oarbă. Dacă perechea nu încape în limite, rezolvarea distructivă se oprește |

Panoul este în pagină, cu stare anunțată și butoane native. Alt+Shift+S mută focusul la copiere. Tab și Enter aleg acțiunea. Esc revine la editor. „Compară” alocă la cerere un diff Monaco doar pentru citire. Blocarea clipboardului lasă textul selectat pentru Ctrl+C sau ⌘C, inclusiv când diff-ul nu este disponibil.

Ultima pereche local/disc per Workspace rămâne în memoria filei 15 minute sau până la următoarea rezolvare. Pentru perechi mici există și o copie în sessionStorage la `educode_workspace_v1_<id>_recovery`. Starea integrală a filelor se salvează separat sub aceeași cheie fără sufix, cu baza originală. La restaurare, o ciornă veche fără bază se reconciliază cu discul înainte de salvare. Expirările se verifică la acces sau restaurare. Stocarea poate fi refuzată sau plină. Avertizarea și protecția înainte de părăsirea paginii nu pot preveni pierderea memoriei la închiderea forțată a browserului. Copiază textul înainte de a părăsi fila dacă salvarea nu este confirmată.

## Extensii separate

- **12** poate valida segmentele și dimensiunea totală înainte de aceeași publicare finală și aceleași alegeri la coliziune.
- **16** poate elimina cele două chei per cont și goli memoria `backup` la logout sau schimbarea utilizatorului.
- **19** poate înregistra calea efectivă, rezultatul confirmat și versiunea pentru verificarea operației inverse.
- **21** poate înlocui persistarea întregii stări cu salvarea incrementală a filelor modificate păstrând baseVersion și termenul de expirare.

Coerența proiectelor din 18 și politica pentru întreaga clasă din 22 rămân separate.
