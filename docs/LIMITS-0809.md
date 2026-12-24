# Limite de lucru și Run · 08–09

**Validare offline.** Vezi [amenințări](THREAT-0809.md), [procedura de laborator și fișa goală](RESULTS-0809.md) și [verificările 01](SANDBOX-01.md). Nu activa pilotul pe baza testelor simulate.

## Completări pentru 10 și 11

[Publicare și conflicte](FILES-1011.md) · [Procedură și rezultate](RESULTS-1011.md). Plafoanele pe plan și limitele de mai jos pentru 08–09 continuă să se aplice.

| Resursă | Plafon și comportament |
|---|---|
| Fișiere | 3 active global. Per elev 2/2/3 conform planului și 2 în așteptare. Admiterea unei mutații cere zero alte operații de fișiere active pe cont. Cel mult o mutație activă per elev |
| Date | Upload, binary și fișier individual la copy 8/12/16 MiB. Copie totală 16/24/32 MiB. Text și hash pentru editor 5 MiB. Managerul poate reține încă maximum 3 × 16 MiB pentru corpurile în curs de predare. Spațiul necesar include și originalul |
| Cereri | API 300/min/IP. Upload 20/5 min/elev și 1 activ/proces web. JSON 22 MiB upload, 6 MiB normal, inclusiv codificarea. Timeout HTTP 120 s. Maximum 100 de fișiere selectate în Explorer. Coliziunile și reîncercările consumă cereri, iar un lot mare poate primi 429 |
| Salvări | 36/min/elev în SQLite, comun pentru manual, automat și ruta veche. Managerul păstrează 300/min/elev. O filă eligibilă la intervalul configurat de 2, 5, 10 sau 30 s. Reîncercări după 2, 4, 8, 16, 32, apoi 60 s, la primul interval eligibil. Timeout client 45 s. Verificare periodică a filei vizibile la 30 s |
| Conflict | 409 fără text, token de 64 de caractere hex sau indicator metadata- de 73 caractere. Plafon manager 64 KiB pentru write/upload/version. Inspect separat, până la 5 MiB de text. Diff la cerere până la 256 KiB UTF-8 per parte și 1 s de calcul Monaco |
| Recuperare UI | O pereche de texte de maximum 5 MiB UTF-8 fiecare, 15 minute sau până la înlocuire. Copie sessionStorage dacă JSON are cel mult 131072 unități UTF-16. Starea tuturor filelor are plafon separat de 2097152 unități UTF-16 în JSON și expiră la 12 h de la ultima persistare. Verificare la acces sau restaurare |
| Curățare | O intenție per elev, 64 active sau restante global. Citire la pornire limitată la 128 de intrări și 32 KiB per înregistrare. O reconciliere la pornire și câte una la 10 s, termen de anulare 20 s pentru worker, răspuns 256 B. După linkat verifică numele așteptat și cel mult 100 de variante pentru păstrarea ambelor fișiere. La copy verifică perechea în aceeași parcurgere limitată de plan |

## Inventar înainte de schimbare

La `666c2e6` fiecare exec avea plafonul comun de 0,5 CPU, 512 MiB, 256 sarcini pe gazdă și cotele XFS ale elevului. Managerul limita transferul cumulat, durata, cererile active și rata cererilor. Niciun exec nu avea propria frontieră de procese.

| Intrări | Ce exista | Ce lipsea |
|---|---|---|
| Debug, diagnostics, Run C, C++, Python | Compilare a unui singur fișier, ciornă Python de 1 MiB, citire de 5 MiB, build de 120 s cu 32 MiB de ieșire | Bugete distincte pentru compilator, stderr și rezultat. Fișierul din /tmp putea rămâne după anulare |
| clangd | 1 fir, 60 sugestii, 30 min, 128 MiB, 24 cereri LSP în curs, 8 MiB per mesaj, 10 MiB de documente per conexiune | Control extern al descendenților și al scrierilor blocate |
| init, mkdirWorkspace, projectInspect, projectList, projectMkdir, projectCreate | Nume de folder 255 B, proiect 80 caractere, text 5 MiB | Numărarea tuturor intrărilor înainte de sortare, restricții de adâncime |
| Explorer list, create, mkdir, rename și mutare, copy, delete | Helper cu timeout intern 60 s, copiere cu adâncime 64, renameat2 fără înlocuire, protecție pentru directoare fixe | Liste complete în memorie, ștergere recursivă fără plafon, copiere fără buget de octeți |
| Workspace read, write, inspect, snippet, binary, Explorer upload | Text 5 MiB, fragment 4096 B și 14 linii, binar și upload 150 MiB în Base64, un upload HTTP per proces | Citire inspect fără limită după stat, amplificare RAM în Python și Express, rezultat brut de la helper |
| Run și shell | Run 15 min, 5 MiB, stdin 8 MiB. Terminal 12 h, 256 MiB și 16 MiB/10 s | Stop în timpul pregătirii, echitate, reaping, linii, inactivitate |
| Căutare, arhivare, extragere | Nu există operații server pentru elev. Nici compilare multi-fișier prin Make/CMake în API | Nu s-au adăugat comenzi noi. Listele limitează orice filtrare locală. Arhivele administrative au politica separată [04](THREAT-04.md) |

## Unde se aplică limitele

Configurația operatorului se află în [limits.js](../manager/limits.js) și [scheduler.js](../manager/scheduler.js). Cheile sunt cele din [plans.conf](../infra/plans.conf). Managerul cere planul activ pentru admitere. Înainte de lansare verificatorul recitește planul și cotele pe suport criptat, iar managerul refuză schimbarea între cele două citiri. Eticheta planului inițial rămâne doar pentru identitatea containerului. Nu există alegerea planului sau opțiuni Docker în protocolul web. Modifică numai instalarea protejată de operator și repornește managerul după golirea cozilor. Valorile sunt provizorii până la calibrare. În limits.js, cheia overrides a fiecărui plan admite reduceri numerice pe operație, de exemplu `free:{build:{ms:20000,cpu:10}}`. Verificatorul admite numai 192, 256 sau 512 MiB și 96 sau 128 sarcini pentru workeri. Parametrii globali se reglează în defaults din scheduler.js.

| Parametru | free | plus | pro |
|---|---:|---:|---:|
| `depth`, componente de la / | 32 | 40 | 48 |
| `listing`, intrări scanate inclusiv cele ascunse sau excluse | 512 | 768 | 1024 |
| `entries`, operație recursivă cu rădăcină | 2048 | 3072 | 4096 |
| `transfer` MiB, fișier la upload, binary, copy și scrieri build/Run | 8 | 12 | 16 |
| `bytes` MiB, copie totală | 16 | 24 | 32 |
| `files` active per elev | 2 | 2 | 3 |
| `run` active și `queue` în așteptare per elev | 1 + 1 | 1 + 2 | 1 + 2 |
| `seconds` Run | 30 | 45 | 60 |

Fiecare cale normalizată are maximum 4095 octeți, fiecare componentă 255 octeți. Fără traversare prin `..`. Fișierele persistente și proiectele se află sub `/home/student`. Interfața de fișiere refuză căile din afara home pentru a nu raporta salvări în sistemul temporar. Terminalul personal păstrează accesul la propriul sistem și instalările locale. Workerii văd imaginea inițială și home. Nu văd pachetele adăugate numai în sys. Codul rulat nu are rețea, sudo sau acces la terminal.

| Clasă | Durată / inactivitate | RAM / pids | CPU secunde per proces | Ieșire totală / stderr | Rată / linie |
|---|---|---|---:|---|---|
| Fișiere uzuale și proiecte | 15 s | 192 MiB / 96 | 8 | 64 KiB / 32 KiB | bugetul răspunsului |
| read și inspect, list, projectList | 15 s | 192 MiB / 96 | 8 | 31, 2, 8 MiB respectiv / 32 KiB | bugetul răspunsului |
| delete, copy, upload, binary | 60 s | 192 MiB / 96 | 30 | 64 KiB, pentru binary Base64 plus 1 KiB / 32 KiB | bugetul răspunsului |
| build C, C++, Python | 30 s | 512 MiB / 128 | 15 | 512 KiB / 512 KiB | 512 KiB/s / 32 KiB |
| Run | conform planului / 25 s | 256 MiB / 128 | 15, 23, 30 | 5 MiB / 1 MiB | 1 MiB/s / 16 KiB |
| clangd | 1800 s / 120 s | 512 MiB / 128 | 900 | 128 MiB / 32 KiB | 8 MiB/s / 8 MiB |
| terminal personal | 12 h / 30 min | profil 01 | agregat 01 | 256 MiB PTY | 16 MiB/10 s / 8 MiB |
| instalare administrativă fixă | 300 s | profil 01 | agregat 01 | 32 MiB / 4 MiB | 4 MiB/s / 64 KiB |

- [Poarta 01](../manager/containerRuntime.js) verifică întâi containerul personal, instanța, filtrul, LUKS2 și proiectele XFS. Sub aceeași blocare, managerul creează un [worker](../manager/workers.js) cu imaginea fixată prin ID și numai home al elevului ca bind. Verifică profilul înainte și după start, iar [verificatorul](../infra/sandbox_host.py) confirmă stratul cu limită de octeți XFS, init static, Sentry, UID/GID și cgroup v2 live. Se repetă inspecția înainte de exec. Rădăcină read-only, tmpfs /tmp 64 MiB și 4096 inode, no-new-privileges, capabilități eliminate, network none, log driver none, fără restart. Fără fallback pe containerul personal.
- `cpu.max` 50000/100000 controlează rata întregului worker, `memory.max` și `pids.max` limitează cgroup, swap zero. Docker configurează limite hard și soft. La intrarea în programele fixe, Python setează și recitește RLIMIT_CPU, FSIZE, NPROC, NOFILE 1024 și CORE 0. Timpul CPU per proces este rotunjit în sus din 0,5 × durata reală. Nu există contor CPU cumulativ exact pentru arbore. Managerul aplică termenul independent de invitat. Montarea home păstrează cotele 06. Fișierele editate, sursa principală și scrierile auxiliare uzuale sunt limitate la 5 MiB, ciorna Python la 1 MiB. `inspect` poate întoarce numai metadate pentru fișiere mari. HTTP acceptă maximum 22 MiB JSON pentru upload și 6 MiB pentru rutele normale. Transferurile încă folosesc Base64.
- [files.py](../manager/files.py) folosește scandir incremental și descriptori cu O_NOFOLLOW. Ștergerea elimină linkul, copierea îl refuză. Rename mută o singură intrare fără a deschide ținta. Se numără inclusiv fișierele rare după dimensiunea logică, iar copierea reverifică fiecare bloc de 64 KiB. La eroare pot exista efecte parțiale. Reîncarcă lista înainte de orice reîncercare. Anularea HTTP închide cererea managerului. Sarcina 10 adaugă publicarea atomică per fișier, fără rollback de arbore sau reluarea transferului.
- [Managerul](../manager/server.js) numără stdout, stderr și suma, inclusiv linii tăiate între cadre, cu ferestre fixe de o secundă sau zece pentru terminal. Cadre Docker maximum 1 MiB, transport spre web maximum 64 KiB. Buget de 4096 cadre, 8192 la Run, 65536 la clangd și 262144 la terminal. Liniile JSON și LSP sunt date structurate, nu se injectează text în ele. Depășirea produce `OUTPUT_LIMIT` cu `[output truncated]`. Executabilul C/C++ circulă separat pe stdout la build, maximum 4 MiB și 4096 cadre. Diagnosticul merge pe stderr. [Memoria temporară](../manager/artifacts.js) acceptă 48 MiB, 64 rezultate, două per elev, 180 s. Transferul e de unică folosință, legat de cont, cale, UUID și container. Executabilul ajunge în /tmp al workerului Run înainte de stdin. [Webul](../backend/services/capture.js) limitează și el acumularea și elimină erorile brute.

## Cozi, protocol și oprire

Maximum 64 conexiuni cu tot cu verificări și curățare, 12 operații în curs și 300 cereri/minut per cont, 40 în așteptare per clasă de operații. Run primește minim un slot, maximum patru, câte unul la două procesoare disponibile și la 2 GiB de RAM totală. Build primește cel mult două din aceeași formulă, în grup separat. Fișiere 3 global, clangd 4, terminale 32, instalare 1. Per elev, build 1 + 2 în așteptare, fișiere conform planului + 2, clangd 2, terminale 4, instalare 1. Ultimele trei refuză imediat dacă nu există loc. Ordinea este FIFO per elev cu mutarea cererilor repetate după ceilalți. Poziția afișată se poate schimba. Admiterea în coadă expiră în 120 s. Verificarea are termen propriu de 10 s. Suprasarcina produce BUSY sau RATE_LIMIT.

Workspace pregătește sursa, o verifică și cere Run după build reușit. Fiecare operație admisă primește UUID propriu, proprietar și stare în manager. `queued → starting → running → finished`, cu ieșiri anticipate `killed`, `timed-out` sau `failed`. EXIT și NONZERO_EXIT sunt rezultate ale procesului. STOP, DISCONNECTED, IDLE, OUTPUT_LIMIT, TIMEOUT, SANDBOX_RESTART, MANAGER_RESTART și CLEANUP_FAILED identifică întreruperea. Starea și motivul final apar în jurnalul structurat. Nu se reia automat o comandă.

Instalează simultan clientul și managerul. Pe lângă [cadrele 03](MANAGER-03.md), cadrul 5 transmite progres JSON înainte de READY. Numai stdin Run folosește lungime uint32 big-endian urmată de maximum 262144 octeți. Lungime zero înseamnă Stop, inclusiv în coadă. Socketul actual este singurul canal de control. Închiderea lui anulează operația. Stdin total 8 MiB Run, 64 MiB terminal și clangd. Terminalul rămâne separat și se poate reatașa în condițiile 03.

La fiecare secundă managerul verifică generația containerului personal. Pentru Run verifică și starea exec pe ID-ul complet și apartenența sa la worker. Dacă Docker raportează ieșirea cât timp un descendent ține încă fluxul deschis, managerul așteaptă cel mult încă 100 ms pentru cadrele finale, apoi închide workerul. Verifică separat în laborator când devine vizibil codul de ieșire în Docker. La încheiere solicită stop cu grație de 1 s pentru PID 1 al workerului, apoi KILL la eroare sau expirare, eliminare forțată și confirmare 404 pe ID. Termene pe apel de 1250, 500, 1500 și 500 ms. Semnalul de grație vizează init. Programul elevului nu are garanția executării unui handler de oprire. Slotul se eliberează după curățare. Dacă Docker răspunde cu ID-ul după anulare, managerul verifică identitatea și elimină resursa fără a o porni. O eroare la eliminare sau la reconcilierea periodică blochează pornirea altor workeri până la intervenție și repornirea managerului. Managerul reconciliază workerii înainte de listen și la 10 s. systemd repornește procesul după cădere.

Health folosește exclusiv cererea exactă `{"op":"health"}` cu SO_PEERCRED. Comanda de operator este `sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js`. Afișează JSON cu active, queued, capacity, oldestRunningMs, kills, limits, pools și cleanupBlocked. Contoarele sunt locale procesului. Consultă jurnalul pentru istoricul după restart. Nu se expun ID-uri de elev în health. Pentru investigație vezi [procedura](RESULTS-0809.md).

## Transferuri 12 și 13

[Protocol](TRANSFERS-1213.md) · [Riscuri](THREAT-1213.md) · [Validare](RESULTS-1213.md). Valorile de mai sus rămân pentru rutele inițiale. Nu s-au mărit limitele fișierelor.

| Resursă | Plafon |
|---|---|
| Upload și download, inclusiv fișiere rare și plaje | 8/12/16 MiB logici free/plus/pro. Doi workeri de fișiere per elev pe free/plus, trei pe pro, trei global. O mutație admisă la zero alte fișiere active. O descărcare activă per elev și 12 cereri de descărcare simultane per web înainte de coada 08 |
| Staging | Două transferuri per elev, sumă cel mult 16/24/32 MiB. Un fișier dens per transfer în cota home, plus copia temporară finală și eventual originalul. Alocarea la start verifică spațiul stagingului. Cota este aplicată și la scrieri, fsync și publicare |
| Fragmente | 64, 128, 256 sau 512 KiB. Browserul alege 512 KiB. Maximum 256 indici. O cerere de scriere upload per proces web, în comun cu ruta veche. JSON cel mult 700 KiB pentru chunk, 16 KiB pentru restul rutelor noi. Raport worker la mutație cel mult 64 KiB |
| Rate și termene | IP și manager păstrează 300/min fiecare în domeniul propriu. Start și upload vechi împart 20/5 min/elev. Chunk, finish și abort împart 120/min/elev. HTTP 120 s, antete 15 s, operații upload/download 60 s după lansare, sample 15 s. Worker 192 MiB, 96 sarcini. Coada și celelalte plafoane 08 rămân active |
| Jurnal | Maximum 256 manifeste private a câte 32 KiB distincte de cele 64 de intenții 10. Transfer 60 min de la inițiere, până la patru confirmări recente per elev, 15 min. Startup și la 10 s câte un transfer expirat sau start întrerupt și o intenție. Termen de anulare 20 s pentru fiecare curățare. Accesul expiră și dacă mediul oprit amână ștergerea |
| Browser și tichete | sessionStorage, maximum două ID-uri cu termen sub cheia synq_upload_v1_ urmată de ID-ul contului, citire JSON limitată la 512 unități. Cel mult 100 de fișiere selectate în Explorer. Ticket GET de 256 biți, 30 min, 16 per elev și 1024 per web, verificat la acces și curățat la un minut |
| Citire | Pentru descărcări ieșirea brută este plafonul planului plus 1024 octeți pentru antet. Blocuri de 64 KiB, cadre Docker cel mult 1 MiB. Un singur Range. Eșantion cel mult 4096 octeți, text sau 12.287 caractere hex cu spații. Peste 5 MiB sample returnează exclusiv metadate |

## Reconectare 14 și 15

[Contractul nou](LIVE-1415.md) înlocuiește anularea imediată la închiderea conexiunii Workspace și descrierea registrului web 03 pentru paginile actualizate. Plafoanele 08, coada echitabilă, Stop și eliminarea workerilor rămân active. În limits.js operatorul poate reduce grace la run și concurrent, idle, ms la terminal prin overrides pe free, plus și pro. Aceleași valori inițiale pentru toate planurile, supuse aprobării.

| Resursă | Plafon |
|---|---|
| Run | Grație propusă 15.000 ms. Rezultat și coadă de ieșire 120 s după finalizare. Durata Run rămâne 30/45/60 s, inactivitatea 25 s |
| Terminal | 4 active per cont inclusiv detașate, 32 global. 30 min fără intrare sau ieșire, maximum 12 h. Avertizare în ultimul minut. După 120 s rămâne motivul încă cel mult 12 h, eliminabil mai devreme la presiune |
| Registru manager | 256 intrări global. Maximum 64 Run și 16 terminale per cont inclusiv rezultate, câte 4 rezervări neconsumate per tip timp de 30 s. 30 begin și follow combinate/minut/cont, 4096 ferestre. Sloturile 08 se aplică atât abonamentelor cât și fazelor interne |
| Istoric | 128 KiB UTF-8 și 1.024 fragmente per ID, maximum 8 MiB Run și 2 MiB terminale per cont, 32 MiB global înainte de costul obiectelor JS. Feliere la 8192 octeți înainte de decodificare. Cititor lent detașat la depășirea bugetului de transport |
| Control | after între 0 și 30 milioane. JSON control cel mult 400.000 caractere pe linie, stdin cel mult 65.536 unități UTF-16 per mesaj. UI păstrează cel mult 256 fragmente și 131.072 unități neconfirmate, un singur mesaj în zbor, 4 s până la reverificare. PTY 2–500 coloane, 1–250 rânduri |
| Web | 60 rezervări/minut, 30 starturi Run/minut, 60 shell/minut și 60 reluări/minut pe cont, în limitele globale Socket.IO existente. Peste 64 pachete în așteptare se închide transportul. Numai ID-ul Run și termenul, cel mult 10 min la restaurare. Fără ieșire Run în storage |
| Terminal în browser | xterm 5.000 linii. Pagina Terminal serializează până la 600 linii în sessionStorage per filă, cu ID-ul shell-ului, cursorul procesat și termen verificat la restaurare de 12 h. Workspace reține proiectul și ID-ul, fără copie de ecran. Fără storage, reconectarea rămâne disponibilă pe pagina vie |

Cât timp există operații interactive, managerul păstrează ultimul loc din cele 64 globale și din cele 12 ale fiecărui cont cu astfel de operații pentru control (Stop, revocare, ștergere). Fiecare abonament și fiecare fază internă activă ocupă câte un loc. În lipsa altor sarcini, încap 31 de terminale cu abonament simultan sau până la 32 dacă unele sunt detașate. Un val de conexiuni în curs de validare ori atingerea limitei de cereri poate produce în continuare BUSY sau RATE_LIMIT. Stop se poate repeta cu același ID.

## Sesiuni și ștergere 16 și 17

| Mecanism | Valoare în prototip |
|---|---|
| Sesiuni SQLite | 10 per elev, 15 min de inactivitate, 12 h absolut. Curățare la 5 min. `security_events` expiră la 30 zile |
| Browser | Avertizare cu 2 min înainte, control la 2 s, activitate obișnuită cel mult o dată la 30 s, verificare HTTP la 30 s, Socket.IO la 15 s și la fiecare mesaj. Verificarea altor file așteaptă 250 ms, curățarea asincronă cel mult 800 ms |
| Ciorne | În filă cel mult sesiunea și termenul propriu, 12 h pentru Workspace și 15 min pentru perechea de recuperare. O singură copie criptată opțională, limitată de stocarea browserului și de sesiune |
| Solicitarea ștergerii | JSON maximum 16 KiB, 5 încercări per cont în 15 min, autentificare veche de cel mult 5 min și parola actuală. `DELETE_HOLD_DAYS` 1–30, implicit 7 |
| Reluare | La pornire, la cerere și la fiecare 15 s. Cel mult 16 conturi per selecție, rezervare 120 s, 8 încercări per etapă. Întârziere 15 s × 2 la puterea numărului de erori precedente, plafon 1 h |
| Verificator și manager | Maximum 32 de cifre pentru identificatorul de mediu, fără argumente libere la operațiile de retragere. Alarmă verificator 15 s, termen client de verificare 16 s. Refuzurile păstrează starea pentru reluare |
| Operator | `accounts.js list` cel mult 10.000 de rezultate per stare, `health` doar agregate. [Intervenții și aprobări](DELETION-17.md) |

Orele sunt termene de politică și limite software. Întârzierea unui tab suspendat, a serverului sau a furnizorului de e-mail se verifică separat.
