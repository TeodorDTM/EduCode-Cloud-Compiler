# Testele EduCode

Din rădăcina unei clone Git pe Linux, instalează dependențele cu `npm ci`. Pentru verificarea obișnuită rulează **`npm test`**. Am verificat și o clonă cu o singură revizie, cu Node 22.22.1 și Python 3.14.4.

Suita offline cere Node 22, Python 3.11+ cu pip, Git, Bash, GNU tar, GnuPG 2.4 cu OCB, `dpkg-deb` și `apt-get`. Folosește un pachet local și simularea APT, fără instalare. Ai nevoie de un director temporar în care se pot executa scripturi. Prima instalare npm poate necesita internet și compilatoare pentru modulele native. Cu cache complet poți folosi `npm ci --offline --no-audit --no-fund`. Testele nu cer `.env`, baza de date a aplicației, porturi deschise, acces la internet, root, Docker, runsc sau nftables.

| Comandă | Ce verifică |
|---|---|
| `npm test` | Indexul Git și 447 cazuri offline, inclusiv cele 274 din [inventarul 02](TESTING-02.md) |
| `npm run test:frontend` | Cele 3 regresii statice din `frontend/qa`, fără browser sau istoric Git |
| `npm run test:sandbox` | 211 cazuri, inclusiv managerul, cu gazda și Docker simulate |
| `npm run test:loopback` | Separat, 38 de cazuri HTTP și WebSocket. Cere porturi efemere pe 127.0.0.1. SQLite este în memorie, iar e-mailul, OAuth și Docker sunt simulate |
| `npm run check:repo` | Verifică numele căilor și tipare de chei sau tokenuri în conținutul din index, inclusiv după `git add -f`. Afișează doar căile |

**Selecție.** Folosește `*.test.js` în `tests/`, `*.loopback.test.js` pentru servere locale, `*.test.cjs` în `frontend/qa/` și `test_*.py` în `infra/verify/` sau `tools/`. Adaugă fișierul și pragul minim în [SUITES](../tools/run_tests.py). Selectorul compară inventarul cu fișierele găsite. O cale lipsă, un fișier neclasificat, un import eșuat, o suită goală, un caz omis sau un număr sub prag produc cod nenul. Fiecare fișier Node rulează într-un proces separat. Numărăm cazurile și subtestele TAP din `node:test` și cazurile descoperite de `unittest`. Pragurile nu pot detecta înlocuirea unui caz cu altul în același fișier.

## Manager · sarcina 03

`npm run build:manager` compilează extensia Linux SO_PEERCRED cu cc și antetele Node. Testele offline nu o încarcă. Cele 28 de cazuri noi sunt în `tests/manager.test.js` (15), `tests/manager-boundary.test.js` (3), `infra/verify/test_manager.py` (9) și `infra/verify/test_sandbox_host.py` (+1). Simulează inclusiv conexiunile via fluxuri în memorie, API-ul Engine și acreditările procesului. [Probele separate de instalare](DEPLOY-03.md) folosesc systemd și Docker reale și cer operatorului o gazdă izolată. Nu fac parte din `test:lab`.

## Izolarea UID 0 · sarcina 04

Cele 62 de regresii 04 acoperă conținutul și recuperarea (18), administrarea (7), simularea inițială a laboratorului (7), declarațiile din invitat și auditul (11), izolarea erorilor, exportul și retenția (12) și arhivele vechi (7). Un caz reproduce opțiunile GNU tar din decembrie și ordinea originală a hash-ului pe un arbore sintetic. Testele folosesc directoare temporare pe Linux cu suport pentru atribute user, FIFO și hardlinkuri. Tipurile de dispozitive și socketul sunt simulate offline. [Validarea 04](VALIDATION-04.md) folosește un socket Unix real într-un cont sintetic oprit. Nu pornește din npm test. Pentru 04 folosește secvența din procedură, inclusiv `isolation-04.sh regression --apply`, care adaugă controale de disponibilitate și curățare la t01–t11.

## Laborator · numai operatorul

`npm run test:lab` fără confirmare refuză cu codul 2 și afișează cerințele. Folosește o gazdă Linux dedicată, fără elevi sau date reale, și o copie verificată a codului. Urmează [pregătirea infrastructurii](../infra/README.md) și [cerințele de izolare](SANDBOX-01.md). Sunt necesare Docker local cu overlay2, imaginea `eccc-student-env` cu `/educode-init`, runsc configurat pentru EduCode, cgroup v2, XFS inscriptibil pe LUKS cu cote de proiect active, systemd și filtrul nftables EduCode cu DNS, APT și pip permise.

**Stocare 07.** Cele 81 de cazuri din test_storage.py, test_volume.py, test_backup.py, test_recovery.py și test_reboot.py folosesc topologii simulate și directoare sintetice. Testele de reluare acoperă raportul complet XFS din Kubuntu, refuzul la cote dezactivate sau rezultate neclare și deschiderea unui volum deja montat fără reformatare. Acoperă și transferul politicii egress, cu încă două probe în test_offline.py pentru protecția bridge-urilor vechi. Reluarea la 33 GiB, refuzul parolei și verificarea înainte de blocare se testează cu dispozitive și procese simulate. GnuPG și GNU tar rulează efectiv fără privilegii, inclusiv pentru exportul verificat al criptogramelor. Folosește [instalarea 07](DEPLOY-07.md) înainte de probele cu Docker. XFS trebuie să se afle direct pe maparea LUKS2. Pe laptop, imaginea nouă conține LUKS2 și poate sta pe ext4 simplu. Probele cu privilegii storage-lab și restore-test rămân separate de npm test și t01–t11.

Operatorul rulează **`./infra/verify/lab.sh --apply`** din rădăcina proiectului într-o sesiune root pe gazda pregătită. Echivalentul npm este `npm run test:lab -- --apply`. Probele consumă resurse până la limite și folosesc rețeaua. La eșec verifică raportul și eventualele resurse `zz-test-*` rămase.

1. `run-all.sh` rulează t01 gVisor, t02 persistență, t03 cotă sys, t04 cotă home, t05 compatibilitate, t06 limite, t07 spațiu rar, t08 izolare, t09 inode și t10 egress. Rescrie raportul local `infra/verify/RESULTS.md`.
2. Dacă toate trec, `t11-sentry.sh --apply` verifică Sentry înainte și după repornire. Rezultatul apare în terminal.

În sarcina 02 s-au testat refuzul și verificările simulate. Probele reale nu au fost reluate. Raportul local anterior consemnează t01–t10 și repetările t02/t08, iar rezultatul anterior t11 se află în [raportul sarcinii 01](SANDBOX-01.md).

Vezi [inventarul, rezultatele și auditul Git din sarcina 02](TESTING-02.md) pentru probele vechi, limitări și fișierele scoase din index.
