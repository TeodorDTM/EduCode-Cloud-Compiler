# Managerul mediilor · sarcina 03

**Actualizare 14–15.** Pentru paginile actuale, [protocolul de reatașare](LIVE-1415.md) și [revizia de securitate](THREAT-1415.md) înlocuiesc descrierea istorică a registrului web, Stop pe același socket și anularea imediată la deconectare.

**Actualizare 10–11.** Instalează împreună [protocolul de publicare](FILES-1011.md), interfețele, clientul și [directorul de recuperare](RESULTS-1011.md). Pause, unpause și reap sunt interne managerului. Nicio rută web nu acceptă aceste comenzi.

**Actualizare 08–09.** Referința de mai jos descrie protocolul inițial. [Limitele, workerii, stdin Run și cadrele de stare](LIMITS-0809.md) înlocuiesc valorile istorice. Actualizează managerul, verificatorul și clientul împreună.

[Model de amenințări](THREAT-03.md) · [Instalare și probe Kubuntu](DEPLOY-03.md) · [Verificări obligatorii](SANDBOX-01.md)

Express rulează ca `educode-web`. Clientul [containerRuntime.js](../backend/services/containerRuntime.js) deschide exclusiv `/run/educode-manager.sock`. Nu există configurare de adresă, mod direct sau fallback. Socketul, deținut de root cu grupul privat al webului, are modul 0660. [Managerul](../manager/main.js) primește un singur descriptor de la systemd. [Modulul Linux](../manager/peer.c) validează AF_UNIX, calea ascultătorului și contul de serviciu. La fiecare conexiune, înainte de citire, verifică PID pozitiv, UID și GID efective din SO_PEERCRED față de contul web. Niciun câmp din mesaj nu autentifică procesul. Dacă Node nu expune descriptorul intern, cererea se refuză.

Numai `educode-manager` are și grupul Docker și dreptul de a cere dovezi la `/run/educode-verify.sock`. Verificatorul root controlează separat UID și GID prin SO_PEERCRED. [Adaptorul local](../manager/engine.js) folosește HTTP pe socketul Unix al daemonului, API v1.44, fără configurație Docker din mediu. Managerul nu are dependențe npm. Acceptă numai operațiile necesare aplicației. Nu există rute generice pentru Docker, shell pe gazdă, listarea resurselor, modificarea profilului sau oprirea la cererea webului.

## Contract v1

O conexiune pentru fiecare operație. Antet UTF-8 JSON pe o linie, terminat cu LF. Toate obiectele cer `op` și `student`. Ultimul este un șir de 1–32 cifre zecimale, prima nenulă, derivat în Express din sesiunea verificată sau din contul autentificat la login. Cheile suplimentare, tipurile greșite și câmpurile obligatorii lipsă se refuză. Tabelul indică doar câmpurile suplimentare. Parantezele drepte indică opțiuni.

| op | Câmpuri | Efect |
|---|---|---|
| `open` | [`expected`] | Dacă lipsește legătura salvată, permite pregătirea oprită pe planul free. Refolosește mediul înregistrat. Pornește numai după verificare, apoi cere dovada live și inițializează DNS. Întoarce ID-ul complet. |
| `init` | `expected` | Asigură directoarele fixe workspace și cloud în instanța deschisă. |
| `mkdirWorkspace` | `path` | Asigură directorul de pornire pentru terminalul fără cale explicită în workspace. |
| `terminal`, `language` | `path` | Bash interactiv cu PTY sau clangd prin supervisor cu stdio binar. |
| `resume` | `session` | Revalidează fluxul deschis, elevul și generația înainte de reluarea istoricului. Întoarce true. |
| `projectList`, `projectInspect` | `path` | Destinații și validarea unui director. |
| `projectMkdir` | `path`, `name` | Director nou cu nume de cel mult 255 octeți. |
| `projectCreate` | `path`, `name`, `fileName`, `size` | Proiect nou, nume ASCII alfanumeric cu _ și - de 1–80 caractere. Fișier main.c, main.cpp sau main.py. |
| `read`, `inspect`, `version`, `snippet`, `binary` | `path` | Text, metadate, fragment sau conținut binar prin helperul Workspace. |
| `write` | `path`, `size`, `baseVersion` | Salvare condiționată pe versiunea citită. |
| `create` | `path`, `size` | Creare exclusivă. |
| `upload` | `path`, `size`, [`choice`], [`baseVersion`] | new implicit, keep pentru păstrarea ambelor sau replace. Doar replace cere și acceptă baseVersion. |
| `list`, `mkdir`, `delete` | `path` | Operații Explorer în invitat. Directoarele protejate nu se pot șterge. |
| `rename`, `copy` | `path`, `destination` | Redenumire sau copiere, fără destinație în interiorul sursei. |
| `build` | `path`, `lang`, [`artifact` sau `size`] | Verificare Python, opțional pe ciornă cu dimensiune declarată. Pentru C/C++ compilează, opțional păstrează rezultatul pentru Run. |
| `run` | `path`, `lang`, `artifact` doar pentru C/C++ | Execută Python sau rezultatul compilării cu intrare interactivă. Verificare nouă după build. |
| `install` | — | Comanda fixă pentru clangd și clang-format, cu sudo în invitat. |
| `remove` | — | Șterge mediul prin operația administrată a verificatorului. Cere metadate private și verifică ID-urile și etichetele obiectelor existente. Întoarce true. Resursele istorice sau fără stare se tratează manual. |

[Extensia 17](DELETION-17.md#ordinea-fixă) acceptă numai numele din [lista fixă](../shared/lifecycle.js) și studentul validat, fără opțiuni, căi sau corp. La revocare se închid vizualizările și se cere oprirea inclusiv prin `forgetSessions`. Verificatorul validează faza, proprietarul și resursele, sub blocare exclusivă. Numai conectarea ulterioară unei recuperări poate reporni mediul. [14–15](LIVE-1415.md) descrie registrul actual de sesiuni interactive.

Regulile exacte sunt în [jobs.js](../manager/jobs.js) și [paths.js](../shared/paths.js). Căile absolute din invitat au cel mult 4096 caractere JS, fără componente `..`, caractere de control sau backslash. Helperii de fișiere păstrează verificările pe descriptori și O_NOFOLLOW. `expected` este un ID hexazecimal complet de 64 de caractere, folosit numai pentru comparație. `session` este un UUID v4 emis de manager, legat de conexiunea terminalului. `artifact` este un UUID v4 generat în backend, folosit exclusiv în numele fix din /tmp al invitatului. `lang` corespunde extensiei py, c sau cpp prin valorile python, c și cpp.

Exemple de antet

```json
{"op":"open","student":"7"}
{"op":"read","student":"7","path":"/home/student/workspace/Demo/main.py"}
{"op":"write","student":"7","path":"/home/student/workspace/Demo/main.py","size":9,"baseVersion":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
```

- Așteaptă răspunsul înainte de corp. [Protocolul](../shared/protocol.js) folosește cadre cu un octet de tip, lungime uint32 big-endian și exact atâția octeți. 0 anunță deschiderea cu obiect JSON, inclusiv `session` pentru terminal. 1 și 2 transportă octeții stdout și stderr. PTY combină ieșirile în 1. 3 încheie cu valoarea JSON sau codul întreg de ieșire. 4 încheie cu codul de eroare JSON. Operațiile fără flux întorc direct 3 sau 4.
- După 0, câmpul `size` cere exact acel număr de octeți bruti, inclusiv pentru zero. Text UTF-8 de maximum 5 MiB, ciornă Python de 1 MiB, upload de 8/12/16 MiB în funcție de plan. Managerul produce el însuși instrucțiunile fixe pentru helper. Terminalul, Run și clangd primesc intrare interactivă. Închiderea conexiunii anulează fluxul. Nicio comandă transmisă de invitat nu se interpretează pe gazdă.
- [Managerul](../manager/server.js) permite 64 de cereri active, inclusiv fluxurile și curățarea în curs, 300 de operații pe minut per elev, maximum 4096 de ferestre distincte. Antet de 32 KiB în 3 s. Deschidere în 25 s, verificări individuale în 10 s. Clientul întrerupe așteptarea inițială după 28 s. Cadrele de ieșire sunt de maximum 64 KiB, cu așteptarea golirii cozilor și suspendarea citirii la contrapresiune.

| Flux | Durată maximă după deschidere | Intrare interactivă | Ieșire totală |
|---|---:|---:|---:|
| Terminal | 12 h | 64 MiB | 256 MiB și 16 MiB pe fereastră de 10 s |
| clangd | 30 min | 64 MiB | 128 MiB |
| Run | 15 min | 8 MiB | 5 MiB |
| Instalare | 5 min | — | 32 MiB |
| Fișier binar | 2 min | — | 201 MiB pentru răspunsul Base64 |
| Celelalte execuții | 2 min | — | 32 MiB |

La deconectarea browserului, shell-ul rămâne detașat în registrul web existent până la expirare. Reluarea verifică studentul, ID-urile, instanța, PID-ul și momentul pornirii. Terminarea managerului sau a backendului pierde fluxul. Aceste limite de transport nu implementează supravegherea grupurilor de procese, bugetele separate de compilare sau reluarea uploadului din sarcinile ulterioare.

## Refuzuri și jurnal

| Cod | Semnificație |
|---|---|
| `BAD_PEER` | Identitatea procesului nu corespunde sau nu se poate determina. |
| `INVALID_REQUEST`, `UNKNOWN_OPERATION` | Schemă, argumente sau operație neacceptate. |
| `TOO_LARGE`, `TIMEOUT` | Plafon de transfer sau termen depășit. |
| `BUSY`, `RATE_LIMIT` | Capacitate epuizată sau prea multe operații pe cont. |
| `SANDBOX_UNVERIFIED` | Verificare, legătură cu resursa sau operație privilegiată neconfirmată. Verifică și evenimentul sandbox_verification. |
| `SESSION_EXPIRED` | Sesiune necunoscută, închisă sau străină. |
| `MANAGER_UNAVAILABLE` | Clientul nu poate contacta managerul, expiră așteptarea sau fluxul se întrerupe fără rezultat. |

Express întoarce HTTP 503 cu `success:false`, cod și mesaj sigur. Terminalul și Run primesc mesajul prin evenimentele existente. Run primește și finalizarea. Un cod de ieșire nenul al programului este un rezultat al invitatului. Nu se reîncearcă automat o operație cu rezultat necunoscut.

În 16–17, [filtrul comun](../shared/audit.js) selectează câmpurile JSON înainte de scriere. Nu trimite ID de elev real, ID de container, comandă, cale, corp sau eroare brută. Identificatorul de laborator din 31 de cifre care începe cu 9 rămâne doar pentru verificările sintetice. Configurează separat retenția jurnalului și accesul operatorilor conform [politicii propuse](PRIVACY-1617.md#jurnale-și-amenințări).
