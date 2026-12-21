# Fișă de laborator · sarcina 04

**Necompletată.** Operatorul completează o copie pentru fiecare gazdă și revizie, după [procedura 04](VALIDATION-04.md). Înlocuiește doar stările probelor efectiv executate cu `result: passed` sau `result: failed`. Un pas sărit rămâne `result: not run`. Separă avertismentele de confirmări. Nu include ieșire brută, comenzi din invitat, identificatori de elev, secrete, căi private sau conținut.

| Context | Valoare |
|---|---|
| Data UTC, revizia Git, gazda sintetică Kubuntu sau Ubuntu Server | — |
| Kernel activ, arhitectură, RAM, CPU, hipervizor dacă există | — |
| Docker Engine, containerd, runsc, platforma efectivă și sursa dovezii | — |
| Argumente aprobate, DirectFS live, host UDS/FIFO, opțiuni neașteptate | — |
| LUKS2, loop sau LV, XFS prjquota, spațiu liber volum și suport | — |
| Stare filtru, imagine verificată, inventar gol, înainte sau după reboot | — |

## Regresie și dovezi noi

| Probă | Stare | Date agregate de consemnat |
|---|---|---|
| Preflight 04 și servicii | result: not run | LUKS2, cote, filtru, inventar gol |
| Manager-access 03 | result: not run | permisiuni, refuz UID și GID |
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
| Conținut 04 | result: not run | linkuri, nume, FIFO, socket, xattrs |
| Recuperare 04 | result: not run | tar, moduri, restaurare, export sintetic, XFS |
| Manager-flow 03 | result: not run | Workspace, terminal, Run, ștergere |
| Curățare finală | result: not run | inventar, filtre, marcaj retras, Git |

| Momente de măsurare | Stare | Manager BAD_PEER în ms | Health în ms |
|---|---|---:|---:|
| Înainte și după t01–t11 | result: not run | — | — |
| Înainte și după profil | result: not run | — | — |
| Înainte și după conținut | result: not run | — | — |
| După fluxul integrat | result: not run | — | — |

## Dovezi independente rămase

Aceste rânduri cer dovezi în plus față de scripturile de mai sus. Nu deduce rezultatul din profil sau dintr-un test istoric.

| Domeniu | Stare |
|---|---|
| Vizibilitate gazdă și alte conturi, suprafață kernel și dispozitive | result: not run |
| Izolare între sisteme de fișiere și persistență ostilă | result: not run |
| Rezistența filtrului și a serviciilor la acțiuni din invitat | result: not run |
| Disponibilitate sub sarcină, descriptori, fișiere rare și adâncime reală | result: not run |
| Latențe continue, martor și curățare la fiecare limită | result: not run |
| Recuperare de pe suport independent | result: not run |
| Repetare pe Ubuntu Server și după reboot | result: not run |

**Decizie de pilot — blocat.** Pentru fiecare constatare adaugă severitatea, controlul afectat, dovada minimă, acțiunea, responsabilul și revizia de retestat. Păstrează riscul de identitate separat până la aprobarea [designului](DESIGN-IDENTITY.md).
