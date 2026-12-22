# Limite de lucru și Run · 08–09

**Validare offline.** Vezi [amenințări](THREAT-0809.md), [procedura de laborator și fișa goală](RESULTS-0809.md) și [verificările 01](SANDBOX-01.md). Nu activa pilotul pe baza testelor simulate.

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
- [files.py](../manager/files.py) folosește scandir incremental și descriptori cu O_NOFOLLOW. Ștergerea elimină linkul, copierea îl refuză. Rename mută o singură intrare fără a deschide ținta. Se numără inclusiv fișierele rare după dimensiunea logică, iar copierea reverifică fiecare bloc de 64 KiB. La eroare pot exista efecte parțiale. Reîncarcă lista înainte de orice reîncercare. Anularea HTTP închide cererea managerului. Nu există rollback, reluare ori publicare atomică în această schimbare.
- [Managerul](../manager/server.js) numără stdout, stderr și suma, inclusiv linii tăiate între cadre, cu ferestre fixe de o secundă sau zece pentru terminal. Cadre Docker maximum 1 MiB, transport spre web maximum 64 KiB. Buget de 4096 cadre, 8192 la Run, 65536 la clangd și 262144 la terminal. Liniile JSON și LSP sunt date structurate, nu se injectează text în ele. Depășirea produce `OUTPUT_LIMIT` cu `[output truncated]`. Executabilul C/C++ circulă separat pe stdout la build, maximum 4 MiB și 4096 cadre. Diagnosticul merge pe stderr. [Memoria temporară](../manager/artifacts.js) acceptă 48 MiB, 64 rezultate, două per elev, 180 s. Transferul e de unică folosință, legat de cont, cale, UUID și container. Executabilul ajunge în /tmp al workerului Run înainte de stdin. [Webul](../backend/services/capture.js) limitează și el acumularea și elimină erorile brute.

## Cozi, protocol și oprire

Maximum 64 conexiuni cu tot cu verificări și curățare, 12 operații în curs și 300 cereri/minut per cont, 40 în așteptare per clasă de operații. Run primește minim un slot, maximum patru, câte unul la două procesoare disponibile și la 2 GiB de RAM totală. Build primește cel mult două din aceeași formulă, în grup separat. Fișiere 3 global, clangd 4, terminale 32, instalare 1. Per elev, build 1 + 2 în așteptare, fișiere conform planului + 2, clangd 2, terminale 4, instalare 1. Ultimele trei refuză imediat dacă nu există loc. Ordinea este FIFO per elev cu mutarea cererilor repetate după ceilalți. Poziția afișată se poate schimba. Admiterea în coadă expiră în 120 s. Verificarea are termen propriu de 10 s. Suprasarcina produce BUSY sau RATE_LIMIT.

Workspace pregătește sursa, o verifică și cere Run după build reușit. Fiecare operație admisă primește UUID propriu, proprietar și stare în manager. `queued → starting → running → finished`, cu ieșiri anticipate `killed`, `timed-out` sau `failed`. EXIT și NONZERO_EXIT sunt rezultate ale procesului. STOP, DISCONNECTED, IDLE, OUTPUT_LIMIT, TIMEOUT, SANDBOX_RESTART, MANAGER_RESTART și CLEANUP_FAILED identifică întreruperea. Starea și motivul final apar în jurnalul structurat. Nu se reia automat o comandă.

Instalează simultan clientul și managerul. Pe lângă [cadrele 03](MANAGER-03.md), cadrul 5 transmite progres JSON înainte de READY. Numai stdin Run folosește lungime uint32 big-endian urmată de maximum 262144 octeți. Lungime zero înseamnă Stop, inclusiv în coadă. Socketul actual este singurul canal de control. Închiderea lui anulează operația. Stdin total 8 MiB Run, 64 MiB terminal și clangd. Terminalul rămâne separat și se poate reatașa în condițiile 03.

La fiecare secundă managerul verifică generația containerului personal. Pentru Run verifică și starea exec pe ID-ul complet și apartenența sa la worker. Dacă Docker raportează ieșirea cât timp un descendent ține încă fluxul deschis, managerul așteaptă cel mult încă 100 ms pentru cadrele finale, apoi închide workerul. Verifică separat în laborator când devine vizibil codul de ieșire în Docker. La încheiere solicită stop cu grație de 1 s pentru PID 1 al workerului, apoi KILL la eroare sau expirare, eliminare forțată și confirmare 404 pe ID. Termene pe apel de 1250, 500, 1500 și 500 ms. Semnalul de grație vizează init. Programul elevului nu are garanția executării unui handler de oprire. Slotul se eliberează după curățare. Dacă Docker răspunde cu ID-ul după anulare, managerul verifică identitatea și elimină resursa fără a o porni. O eroare la eliminare sau la reconcilierea periodică blochează pornirea altor workeri până la intervenție și repornirea managerului. Managerul reconciliază workerii înainte de listen și la 10 s. systemd repornește procesul după cădere.

Health folosește exclusiv cererea exactă `{"op":"health"}` cu SO_PEERCRED. Comanda de operator este `sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js`. Afișează JSON cu active, queued, capacity, oldestRunningMs, kills, limits, pools și cleanupBlocked. Contoarele sunt locale procesului. Consultă jurnalul pentru istoricul după restart. Nu se expun ID-uri de elev în health. Pentru investigație vezi [procedura](RESULTS-0809.md).
