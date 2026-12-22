# Rezultate și procedură de laborator · 10 și 11

[Protocol și interfață](FILES-1011.md) · [Amenințări](THREAT-1011.md) · [Limite](LIMITS-0809.md#completări-pentru-10-și-11) · [Plan](PLAN.md)

## Verificări locale

Baza este `c1230f3`. Node 22.22.1, teste sintetice fără Docker, runsc, XFS sau operații privilegiate asupra serviciilor.

| Comandă | Rezultat |
|---|---|
| npm run build:manager | Compilare reușită |
| npm test | 550/550 offline, anterior 514. Grupe în ordinea runnerului 56, 119, 58, 126, 117, 4, 47, 15, 8 |
| npm run test:frontend | 15/15, incluse în offline. Modele, DOM și Monaco simulate |
| npm run test:loopback | 44/44 locale, anterior 38. Server HTTP pe 127.0.0.1, sesiuni reale, SQLite în memorie și runtime simulat |
| bash -n, shellcheck -x și --dry-run pentru publication.sh | Au trecut. Fără --apply |

[Fișierele sintetice](../infra/verify/test_atomic_files.py) exercită helperul real pe disc, inclusiv scriere scurtă, defecțiune după un bloc, linkuri, FIFO, quota, fsync, rename, curățare și instantanee înainte și după publicare. [Testele managerului](../tests/publication.test.js) simulează conexiunile, operații simultane, restart, suspendare și reconciliere. [Testele HTTP](../tests/publication.loopback.test.js) trec prin autentificare, rutele aplicației, serviciile de fișiere, validarea planului și helperul Python într-un home temporar. Nu pornesc daemonul managerului. [Conflictele](../frontend/qa/conflict.test.cjs) și [încărcările](../frontend/qa/upload.test.cjs) acoperă recuperare, tastatură, stare offline, reconectare, alegeri și loturi.

## Fișă de completat de operator

**Laborator 10–11 · result: not run**

| Probă | Rezultat |
|---|---|
| Instalare pe LUKS2, acces și flux 03 cu noua revizie | result: not run |
| Oprire manager în transfer, eliminare worker, verificarea originalului | result: not run |
| Oprire sandbox în transfer și redeschidere | result: not run |
| Patru curse de salvare din două conexiuni ale aceluiași cont sintetic | result: not run |
| Epuizarea cotei XFS la înlocuire | result: not run |
| Curățare finală, stare health și jurnal | result: not run |
| Terminal, Run, git, coerență între instanțe și latență la suspendare | result: not run |
| Browser real, tastatură, cititor de ecran, dispozitiv slab și reconnect | result: not run |
| Durabilitate pe suportul țintă după oprire necontrolată | result: not run |
| Repetare pe Ubuntu Server și după reboot | result: not run |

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

3. Confirmă că nu există operații active. La actualizare oprește webul, apoi serviciile și socketurile vechi 03. Actualizează ca un ansamblu codul, modulul nativ, storage.py, clienții de verificare inclusiv publication.js și unitățile din [instalarea 03](DEPLOY-03.md#instalare-de-laborator). Păstrează configurația locală verificată și conturile de serviciu. Pe volumul existent 07, din același checkout, pregătește directorul privat, verifică stocarea și pornește serviciile după ce dependențele 07 sunt satisfăcute. Nu folosi create sau migrate la actualizare.

```bash
sudo ./infra/setup-storage.sh open --apply
sudo /usr/bin/python3 -IB /opt/educode/infra/storage.py
sudo systemctl daemon-reload
sudo systemctl start educode-verify.socket educode-manager.socket educode-web.service
sudo ./infra/verify/manager-access.sh --apply
sudo ./infra/verify/manager-flow.sh --apply
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

4. După PASS la 03 și curățare completă, oprește webul. Rulează [scriptul](../infra/verify/publication.sh) din checkout. Fără argument sau cu --dry-run descrie doar proba. Numai --apply permite execuția.

```bash
sudo systemctl stop educode-web.service
sudo ./infra/verify/publication.sh --apply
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

5. Verifică în health că toate cozile și operațiile active sunt la zero, pendingPublications=0 și cleanupBlocked=false. Confirmă lipsa workerilor, a proceselor orfane, a resurselor temporare ale contului și a erorilor de reluare. La eșec păstrează webul oprit. Consultă local jurnalul managerului și verificatorului. Folosește [recuperarea 03](DEPLOY-03.md#probe-manuale-pe-kubuntu) numai după confirmarea ID-ului sintetic și proprietarului. Nu șterge manual intenții sau fișiere după prefix. La blocarea daemonului ori pierderea gazdei, curățarea automată trebuie verificată din nou.
6. După curățare, pornește webul numai în laborator. Folosește două sesiuni sintetice cu baza A. Salvează B într-una și editează C în cealaltă, inclusiv offline. Verifică „Nesalvat”, refuzul după reconnect, Alt+Shift+S, copierea ambelor texte cu clipboard blocat, Compară, Esc, fiecare alegere, recuperarea și expirarea. Modifică din nou discul înainte de „Păstrez versiunea mea” și cere un nou conflict. Repetă cu modificări din terminal, git și Run, inclusiv în timpul salvării. Măsoară pauzele și confirmă reluarea shell-ului și a celorlalți workeri. Repetă cu folder, coliziune, anulare, fișier prea mare și rezultat parțial pe un ecran mic. Elimină conturile sintetice conform procedurii 03.
7. Repetă verificările de izolare și supraveghere în condițiile 04 și 08–09. Confirmă separat pe infrastructura țintă semantica de persistență, coerența Gofer/XFS și comportamentul după restart. Repetă pe Ubuntu Server înainte de pilot. Nu deduce durabilitatea la pierderea alimentării doar din teste cu semnale sau reboot controlat.
