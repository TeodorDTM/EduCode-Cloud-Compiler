# Fișă de laborator · sarcina 04

**Validare parțială pe Kubuntu, 22 decembrie 2026, dd8f9b8.** Surse — raport local t01–t10 și rezultatele operatorului. Inventar gol după fiecare probă. Preflight după regresie 1/74 ms (refuz manager / health).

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
| Preflight 04 și servicii | result: passed | LUKS2, XFS prjquota, runsc, filtru activ, inventar gol. Înainte și după actualizare 204/70 și 215/78 ms |
| Manager-access 03 | result: passed | 0660, web fără Docker sau verificator, UID/GID străine refuzate |
| Regression 04 | result: passed | 11/11, curățare confirmată |
| t01 runsc | result: passed | runsc |
| t02 persistență | result: passed | pachet, sys și home |
| t03 cotă sys | result: passed | ENOSPC 536813568/536870912 B |
| t04 cotă home | result: passed | ENOSPC 268435456/268435456 B |
| t05 compatibilitate | result: passed | WARN nmap SYN (cod 1, motiv neconfirmat) și tcpdump loopback (operație interzisă) |
| t06 resurse | result: passed | CPU 0,5, 105 copii, pids.events.max +6 fără OOM la procese. OOM la memorie, martor funcțional |
| t07 alocare | result: passed | Variație XFS 577536 B |
| t08 izolare de bază | result: passed | verificare de bază trecută |
| t09 inode | result: passed | home 128/128, sys 256/256, reluare la 512 home |
| t10 filtru | result: passed | refuz între vecini inclusiv după restart, 17 alte refuzuri cu contor per serie. IPv6 fără rută/stivă |
| t11 ciclul 1 | result: passed | Sentry, UID/GID, cgroup v2, PID greșit refuzat, sudo, oprire |
| t11 ciclul 2 și curățare | result: passed | aceleași verificări după restart, inventar gol |
| Profil 04 și două conturi | result: passed | Retestare cu corecția locală a interpretării runsc. Patru proiecte distincte, inventar gol după curățare. |
| Sentry 04 și restart | result: passed | Trei observații systrap, UID/GID, seccomp, cgroup, UDS/FIFO, bridge și filtru. |
| Observe 04 | result: failed | 26/30 la patru rulări. Ultima probă a raportat char, fuse și net în afara listei aprobate din /dev, dovadă swap absentă, pids.max v1 afișat ca max și legătură ns_cgroup absentă la procesul curent. Gazda a reverificat ambele medii după observații. Inventar gol după curățare. Secvență oprită. |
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
| root | result: passed | effective | result: passed |
| bounding | result: passed | seccomp | result: passed |
| no_new_privs | result: passed | mounts | result: passed |
| devices | result: failed | proc | result: passed |
| sys | result: passed | hostname | result: passed |
| kernel | result: passed | sockets | result: passed |
| host_paths | result: passed | peer | result: passed |
| nofile | result: passed | memory | result: passed |
| swap | result: failed | pids | result: failed |
| cpu | result: passed | ns_mnt | result: passed |
| ns_pid | result: passed | ns_net | result: passed |
| ns_ipc | result: passed | ns_uts | result: passed |
| ns_user | result: passed | ns_cgroup | result: failed |
| home_bytes | result: passed | home_inodes | result: passed |
| sys_bytes | result: passed | sys_inodes | result: passed |

### Interpretarea ultimei rulări

Pe gazdă, [verificatorul](../infra/sandbox_host.py) cere cgroup v2 cu pids.max 256 și memory.swap.max 0. În invitat, interfața v1 expune propriul [contor de procese](https://github.com/google/gvisor/blob/release-20261207.4/pkg/sentry/fsimpl/cgroupfs/pids.go#L292-L301). [Controlerul de memorie v1](https://github.com/google/gvisor/blob/release-20261207.4/pkg/sentry/fsimpl/cgroupfs/memory.go#L86-L89) nu publică limita memsw căutată. [Legătura cgroup](https://github.com/google/gvisor/blob/release-20261207.4/pkg/sentry/fsimpl/proc/task.go#L71-L73) depinde de montarea cgroup2 în invitat. Aceste constatări explică diferențele posibile fără să confirme profilul cerut.

Invitatul a raportat exact trei nume suplimentare. [Directorul char](https://github.com/google/gvisor/blob/release-20261207.4/pkg/sentry/fsimpl/dev/dev.go#L147-L182) este prevăzut în gVisor. [Înregistrarea dispozitivelor](https://github.com/google/gvisor/blob/release-20261207.4/runsc/boot/vfs.go#L158-L175) include FUSE și, condiționat, TUN. Numele singure nu confirmă tipul, originea sau accesul la dispozitivele gazdei. Lista aprobată rămâne neschimbată.

**Decizie de laborator.** Oprire la observe. Înainte de retestare, responsabilul infrastructurii trebuie să revizuiască profilul pentru această versiune, inclusiv identificarea dispozitivelor virtuale și separarea dovezilor din invitat de cele de pe gazdă. Păstrăm cele patru refuzuri. Retragerea marcajului sesiunii rămâne de confirmat.

## Disponibilitate

Completează perechile înainte/după și măsurătorile punctuale în ordinea afișată. Notează separat succesul martorului, revenirea sau oprirea controlată și rezultatul curățării pentru fiecare probă. Nu extrapola la intervalul dintre măsurători.

| Momente de măsurare | Stare | Manager BAD_PEER în ms | Health în ms |
|---|---|---:|---:|
| Înainte și după t01–t11 | result: passed | 1 / 1 | 74 / 70 |
| După t03 sys-bytes | result: passed | 1 | 75 |
| După t04 home-bytes | result: passed | 1 | 75 |
| După t06 pids | result: passed | 1 | 73 |
| După t06 memory | result: passed | 2 | 77 |
| După t09 home-inodes | result: passed | 1 | 69 |
| După t09 sys-inodes | result: passed | 0 | 71 |
| Înainte de profil (prima rulare, oprire la runsc_flags, inventar gol) | result: passed | 1 | 77 |
| Înainte și după profil (retestare) | result: passed | 1 / 1 | 74 / 71 |
| Înainte de observe (patru rulări) | result: passed | 1 / 0 / 0 / 0 | 74 / 71 / 79 / 69 |
| După observe | result: not run | — | — |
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
