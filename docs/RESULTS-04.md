# Fișă de laborator · sarcina 04

**Necompletată.** Operatorul completează o copie pentru fiecare gazdă și revizie, după [procedura 04](VALIDATION-04.md). Înlocuiește doar stările probelor efectiv executate cu `result: passed` sau `result: failed`. Un pas sărit rămâne `result: not run`. Separă avertismentele de confirmări. Nu include ieșire brută, comenzi din invitat, identificatori de elev, secrete, căi private sau conținut.

| Context | Valoare |
|---|---|
| Data UTC, revizia Git, gazda sintetică Kubuntu sau Ubuntu Server | — |
| Kernel activ, arhitectură, RAM, CPU, hipervizor dacă există | — |
| Docker Engine, containerd, runsc, platforma efectivă și sursa dovezii | — |
| Argumente aprobate, DirectFS live, host UDS/FIFO, opțiuni neașteptate | — |
| LUKS2, loop sau LV, XFS prjquota, spațiu liber volum și suport | — |
| Versiuni systemd și util-linux, sursa pachetelor confirmată | — |
| Stare filtru, imagine verificată, inventar gol, înainte sau după reboot | — |

## Regresie și dovezi noi

| Probă | Stare | Date agregate de consemnat |
|---|---|---|
| Preflight 04 și servicii | result: not run | LUKS2, cote, filtru, inventar gol |
| Manager-access 03 | result: not run | permisiuni, refuz UID și GID |
| Regression 04 | result: not run | t01–t11, oprire la primul eșec, inventar gol după fiecare probă |
| t01 runsc | result: not run | runtime |
| t02 persistență | result: not run | pachet, sys și home după restart |
| t03 cotă sys | result: not run | limită, consum, martor |
| t04 cotă home | result: not run | limită, martor, upgrade live |
| t05 compatibilitate | result: not run | sudo, probe obligatorii și WARN |
| t06 resurse | result: not run | CPU, evenimente PID și OOM, martor |
| t07 alocare | result: not run | variații XFS și suport |
| t08 izolare de bază | result: not run | home, sudo, marker, socket |
| t09 inode | result: not run | sys, home, martor, upgrade |
| t10 filtru | result: not run | refuzuri, contoare, excepții, restart |
| t11 ciclul 1 | result: not run | UID/GID, cgroup, RPC, PID refuzat, sudo |
| t11 ciclul 2 și curățare | result: not run | aceleași dovezi după restart |
| Profil 04 și două conturi | result: not run | montări, privilegii, namespace-uri, patru proiecte |
| Sentry 04 și restart | result: not run | trei observații, seccomp, bridge-uri, filtru |
| Observe 04 | result: not run | 30 verdicte individuale în tabelul următor |
| Nofile 04 | result: not run | 1024/1024, EMFILE, redeschidere, două scrieri, curățare |
| Audit systemd 04 | result: not run | scoruri din 10 pentru docker, containerd, web, manager și verify, diferențe justificate |
| Audit setpriv 04 | result: not run | UID, EUID, no_new_privs, concordanța ambelor seturi de capabilități, curățare |
| Conținut 04 | result: not run | linkuri, nume, FIFO, socket, xattrs |
| Recuperare 04 | result: not run | tar, moduri, restaurare, export sintetic, XFS |
| Set parțial 04 | result: not run | omisiune semnalată, home refuzat, vecin restaurat |
| Manager-flow 03 | result: not run | Workspace, terminal, Run, ștergere |
| Curățare finală | result: not run | inventar, filtre, marcaj retras, Git |

## Observe 04

Transcrie fiecare verdict conform [așteptărilor](VALIDATION-04.md#așteptări-în-invitat). La FAIL, consemnează dacă dovada lipsește, formatul este necunoscut sau valoarea diferă, numai când acest lucru poate fi confirmat. Păstrează celelalte câmpuri neexecutate dacă poarta a refuzat proba.

| Control | Stare | Control | Stare |
|---|---|---|---|
| root | result: not run | effective | result: not run |
| bounding | result: not run | seccomp | result: not run |
| no_new_privs | result: not run | mounts | result: not run |
| devices | result: not run | proc | result: not run |
| sys | result: not run | hostname | result: not run |
| kernel | result: not run | sockets | result: not run |
| host_paths | result: not run | peer | result: not run |
| nofile | result: not run | memory | result: not run |
| swap | result: not run | pids | result: not run |
| cpu | result: not run | ns_mnt | result: not run |
| ns_pid | result: not run | ns_net | result: not run |
| ns_ipc | result: not run | ns_uts | result: not run |
| ns_user | result: not run | ns_cgroup | result: not run |
| home_bytes | result: not run | home_inodes | result: not run |
| sys_bytes | result: not run | sys_inodes | result: not run |

## Disponibilitate

Completează perechile înainte/după și măsurătorile punctuale în ordinea afișată. Notează separat succesul martorului, revenirea sau oprirea controlată și rezultatul curățării pentru fiecare probă. Nu extrapola la intervalul dintre măsurători.

| Momente de măsurare | Stare | Manager BAD_PEER în ms | Health în ms |
|---|---|---:|---:|
| Înainte și după t01–t11 | result: not run | — | — |
| După t03 sys-bytes | result: not run | — | — |
| După t04 home-bytes | result: not run | — | — |
| După t06 pids | result: not run | — | — |
| După t06 memory | result: not run | — | — |
| După t09 home-inodes | result: not run | — | — |
| După t09 sys-inodes | result: not run | — | — |
| Înainte și după profil | result: not run | — | — |
| Înainte și după observe | result: not run | — | — |
| Înainte și după nofile | result: not run | — | — |
| Înainte și după audit | result: not run | — | — |
| Înainte și după conținut | result: not run | — | — |
| După fluxul integrat | result: not run | — | — |

## Export 21 decembrie pe gazda de recuperare

| Probă separată | Stare | Dovadă minimă |
|---|---|---|
| Sursă verificată și copie privată | result: not run | suport independent, inventar, sume |
| Restore-test strict | result: not run | PASS sau motiv fix de refuz |
| Restore-test explicit legacy dacă a fost necesar | result: not run | verificarea arborelui original, număr de omisiuni |
| Carantină opțională și curățare | result: not run | moduri, lipsa linkurilor și a nodurilor speciale, decuplare |

## Dovezi independente rămase

Aceste rânduri cer dovezi în plus față de scripturile de mai sus. Nu deduce rezultatul din profil sau dintr-un test istoric.

| Domeniu | Stare |
|---|---|
| [Evaluare externă](ASSESSMENT-BRIEF-04.md) și retestare | result: not run |
| Vizibilitate gazdă și alte conturi, suprafață kernel și dispozitive | result: not run |
| Izolare între sisteme de fișiere și persistență ostilă | result: not run |
| Rezistența filtrului și a serviciilor la acțiuni din invitat | result: not run |
| Disponibilitate sub sarcină, descriptori, fișiere rare și adâncime reală | result: not run |
| Latențe continue în timpul fiecărei probe și izolarea sub încărcare simultană | result: not run |
| Recuperare de pe suport independent | result: not run |
| Repetare pe Ubuntu Server și după reboot | result: not run |

**Decizie de pilot — blocat.** Pentru fiecare constatare adaugă severitatea, controlul afectat, dovada minimă, acțiunea, responsabilul și revizia de retestat. Păstrează riscul de identitate separat până la aprobarea [designului](DESIGN-IDENTITY.md).
