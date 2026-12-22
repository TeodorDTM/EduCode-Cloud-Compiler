# Validare 04 pe Kubuntu

**Numai operatorul, într-o fereastră de mentenanță, pe gazda dedicată de laborator cu date exclusiv sintetice.** Folosește instalarea 03/07 existentă, cu noul volum deja deschis, servicii active, checkout de încredere, dependențe instalate și imaginea locală revizuită. Nu folosi un server partajat. Oprește accesul extern și celelalte operații administrative. Nu migra, formata, redimensiona sau închide volumul pentru această probă.

Dacă gazda tocmai a repornit, urmează întâi [pornirea obișnuită 07](STORAGE-07.md#pornirea-obișnuită-pe-kubuntu). Dacă nu poți confirma parola și volumul este deschis, păstrează-l deschis și urmează recuperarea 07. Nu continua la o instalare incompletă. Verifică [instalarea serviciilor](DEPLOY-03.md) și [profilul stocării](DEPLOY-07.md).

Acesta este traseul pentru verificările defensive disponibile. **Nu acoperă bateria adversarială completă.** La orice FAIL, rezultat ambiguu sau cod nenul, oprește secvența, consemnează pasul în [RESULTS-04.md](RESULTS-04.md) și păstrează accesul comun blocat. Nu modifica profilul pentru a obține PASS.

## 1. Verifică revizia și simulările fără privilegii

Rulează în Bash din același checkout. Verifică modificările locale înainte de a folosi sudo. Nu instala cod dintr-un director în care pot scrie webul sau elevii.

```bash
cd /home/teodor/EduCode &&
git rev-parse HEAD &&
git status --short &&
npm run build:manager &&
npm test &&
npm run test:loopback &&
npm run test:sandbox &&
npm run check:repo &&
./infra/verify/isolation-04.sh preflight &&
./infra/verify/isolation-04.sh regression --dry-run &&
./infra/verify/isolation-04.sh profile --dry-run &&
./infra/verify/isolation-04.sh observe --dry-run &&
./infra/verify/isolation-04.sh nofile --dry-run &&
./infra/verify/isolation-04.sh audit --dry-run &&
./infra/verify/isolation-04.sh content --dry-run &&
./infra/verify/run-all.sh --dry-run &&
./infra/verify/t11-sentry.sh --dry-run &&
git status --short
```

Așteaptă 447 offline, 38 pe 127.0.0.1 și 211 în subsetul sandbox. Ultimul este deja inclus în offline. Păstrează raportul local anterior t01–t10 dacă există. Runnerul îl înlocuiește. Nu îl adăuga în Git.

```bash
umask 077
if [[ -f infra/verify/RESULTS.md && ! -L infra/verify/RESULTS.md ]]; then
    previous=$(mktemp "${XDG_RUNTIME_DIR:?}/educode-04-previous.XXXXXXXX") &&
    cp -- infra/verify/RESULTS.md "$previous" &&
    printf 'Raport anterior în %s\n' "$previous"
fi
```

## 2. Confirmă gazda goală și marchează sesiunea

```bash
sudo -v &&
sudo ./infra/setup-storage.sh health &&
sudo ./infra/preflight.sh &&
sudo /usr/bin/python3 -IB infra/storage.py &&
sudo docker --context default container ls -aq --no-trunc &&
sudo /usr/bin/python3 -IB infra/egress.py --status
```

Verifică `encrypted=true`, `mapping=active`, XFS cu prjquota, runsc, filtrul activ și liste DNS/APT/pip populate. Lista containerelor trebuie să fie goală. Confirmă spațiul pe XFS și pe ext4, memoria disponibilă și conturile de serviciu. Dacă există date reale, oprește-te. Marcajul este o declarație a operatorului, nu o metodă de a identifica toate datele reale.

```bash
sudo test ! -e /run/educode-lab-04 &&
sudo test ! -L /run/educode-lab-04 &&
printf 'SYNTHETIC-04\n' | sudo install -o root -g root -m 0600 /dev/stdin /run/educode-lab-04 &&
sudo ./infra/verify/isolation-04.sh preflight --apply
```

Fiecare mod nou cere `--apply`, root, marcajul și [verificările existente](../infra/verify/lab_preflight.py). Refuză conturi, containere și rețele curente preexistente. Sunt permise contorul privat și bridge-urile istorice filtrate. Timpul managerului măsoară răspunsul BAD_PEER la o conexiune root, maximum 8 s pentru operații de socket. Health verifică stocarea cu termen de 20 s. Notează separat valorile în ms. Proba nu măsoară durata unei cereri autentificate.

## 3. Actualizează numai codul verificatorului deja instalat

Compară configurația locală cu cea instalată. Dacă diferă, oprește-te și clarifică diferențele. Păstrează cheile, configurația locală, imaginea și datele. Aceste comenzi actualizează instalarea 03/07 existentă în /opt/educode. Copia de rezervă și migrarea se rulează din checkout, unde se află și `recovery_tree.py`.

```bash
sudo cmp infra/educode.env /opt/educode/infra/educode.env &&
sudo cmp infra/plans.conf /opt/educode/infra/plans.conf &&
sudo cmp infra/sandbox_host.py /opt/educode/infra/sandbox_host.py &&
sudo cmp infra/egress.py /opt/educode/infra/egress.py &&
sudo systemctl stop educode-web.service educode-{manager,verify}.{socket,service} &&
sudo install -o root -g root -m 0644 infra/{student,storage}.py /opt/educode/infra/ &&
sudo /usr/bin/python3 -IB /opt/educode/infra/storage.py &&
sudo systemctl start educode-verify.socket educode-manager.socket educode-web.service &&
sudo ./infra/verify/isolation-04.sh preflight --apply &&
sudo ./infra/verify/manager-access.sh --apply
```

Așteaptă confirmarea permisiunilor, refuzul accesului web la Docker și verificator și refuzul identităților greșite. Un eșec după oprirea serviciilor poate lăsa serviciile oprite. Verifică local dovada de stocare și unitățile înainte de reluare.

## 4. Rulează regresia completă t01–t11 pe volumul nou

```bash
sudo ./infra/verify/isolation-04.sh regression --apply &&
sudo ./infra/verify/isolation-04.sh preflight --apply
```

Modul `regression` refolosește [aceleași probe 02](TESTING.md), sub blocarea 04. Rulează t01–t10 cu verificarea inventarului după fiecare curățare și pornește t11 numai după succes. Un eșec oprește secvența. Nu dubla sarcina prin încă o rulare a lab.sh. Transcrie stările din `infra/verify/RESULTS.md` și cele două cicluri t11 din terminal. Notează avertismentele de compatibilitate separat. Confirmă consumul măsurat și probele martor disponibile. Nu importa vechiul rezultat XFS. Dacă t11 nu a pornit păstrează `result: not run`.

La fiecare mesaj `Control după limită` notează confirmarea martorului și următoarea pereche manager/health în [fișa 04](RESULTS-04.md). Verifică separat verdictul final al probei. Un răspuns rapid al serviciilor nu confirmă atingerea limitei.

| Control existent | Dovezi cerute pe lângă martor și curățare |
|---|---|
| t03 sys, t04 home | EDQUOT sau ENOSPC, utilizare XFS între 90% și 100% din cotă, același mediu funcțional. Cel mult cota plus 4 MiB. La t04 scriere reluată după upgrade live. |
| t06 procese | Limită 256 verificată pe gazdă. Cel mult 270 încercări finite, refuz înainte de 256 copii, creștere pids.events.max, zero OOM, răspuns după închidere. |
| t06 memorie | 512 MiB fără swap, probă existentă plafonată la 600 MiB. Containerul testat oprit cu OOMKilled, martorul poate scrie. Se verifică separat limitarea CPU la 0,5. |
| t09 home, sys | Cote sintetice 128 și 256 inode, cel mult 264 încercări per proiect, oprire la primul refuz. Confirmă epuizarea prin XFS, comanda de control, contorizarea martorului și revenirea home la upgrade. |

## 5. Verifică profilul, perspectiva invitatului, descriptorii și copiile

```bash
sudo ./infra/verify/isolation-04.sh profile --apply &&
sudo ./infra/verify/isolation-04.sh observe --apply &&
sudo ./infra/verify/isolation-04.sh nofile --apply &&
sudo ./infra/verify/isolation-04.sh audit --apply &&
sudo ./infra/verify/isolation-04.sh content --apply &&
sudo ./infra/verify/manager-flow.sh --apply &&
sudo ./infra/verify/isolation-04.sh preflight --apply
```

| Probă | Rezultat așteptat și limite |
|---|---|
| `profile` | PASS pentru înregistrare, profil, trei observații Sentry și curățare. Două conturi sintetice, patru proiecte XFS, repornirea primului cu al doilea activ. Verifică independent câmpurile Docker, UID/GID și seccomp. Folosește și verificatorul existent pentru RPC, cgroup, cote și filtru. Nu acceptă informații de la utilitarele invitatului ca dovadă. |
| Runtime | `runsc --version`, `runsc --help` și `runsc flags` sunt citite local. Înregistrarea trebuie să conțină numai cele trei opțiuni aprobate. DirectFS trebuie să apară dezactivat în argumentele Sentry. Pentru host UDS și FIFO cere implicit none și refuză suprascrierile mai largi. Platforma trebuie să fie concretă în argumente sau în valoarea implicită documentată. `auto` nerezolvat, argumente ascunse sau format nerecunoscut înseamnă FAIL și revizie locală. Nu copia argv brut. |
| `observe` | Câte un PASS sau FAIL pentru fiecare dintre cele 30 de așteptări de mai jos. Se scrie martorul numai în home B. Inspecția în A este de citire, cu UID 0 prin sudo local. |
| `nofile` | Un singur proces UID 1000, limită soft și hard 1024, cel mult 1025 deschideri de control. PASS cere EMFILE după descriptorul 1023, închidere și redeschidere, scriere la ambii elevi, timpi și inventar gol. |
| `audit` | Cinci scoruri systemd și PASS setpriv. Interpretează-le separat conform criteriilor de mai jos. |
| `content` | PASS pentru copia criptată, restaurare, export sintetic, refuzul traversării, lipsa atributelor privilegiate, creșterea numărului de inode și curățare. Gazda lucrează exclusiv într-un home temporar nou, cu containerul niciodată pornit. Include FIFO, socket Unix, linkuri, nume brute, atribut de test și înregistrări tar sintetice. Nu creează dispozitive reale. Antetul de probă conține doar text sintetic. Un al doilea set trebuie să semnaleze un home redirecționat, să îl refuze la restaurare și să restabilească vecinul. Nu se citesc backupuri reale. |
| `manager-flow` | PASS pentru pornire prin manager, Workspace, terminal, Run Python și ștergere. Inventarul final trebuie să fie gol. |
| Durată | Notează perechile manager/health înainte și după fiecare mod. Alarma este de 300 s per mod 04, cu 240 s separat pentru curățarea conturilor directe. Regresia are 3600 s pentru suită, cu limitele proprii pentru fiecare comandă și curățare în fiecare probă. Execuția nouă în invitat are 12 s și maximum 4096 octeți de ieșire acceptată. Fiecare analiză systemd are 20 s și 128 KiB. Măsurătorile la capete nu certifică disponibilitatea în timpul sarcinii. |

### Așteptări în invitat

[Scriptul de observație](../infra/verify/guest_profile.py) rulează numai în mediul sintetic nou. [Controlerul](../infra/verify/containment.py) cere ID sintetic, stocare și dovadă live Sentry. Cere toate cele 30 de verdicte booleene. La eșec, raportul poate include și câte un cod fix pentru fiecare control respins. Controlerul afișează doar mesaje prestabilite. Un cod necunoscut sau fără un eșec corespunzător invalidează întregul raport. Aceste mesaje descriu perspectiva invitatului și nu pot transforma un refuz în succes. Orice ieșire invalidă produce FAIL pe toate rândurile. Un câmp inaccesibil sau diferit produce FAIL la controlul lui. Consemnează separat lipsa vizibilității și discordanțele confirmate pe gazdă. Nu deduce din ele o evadare.

| Câmpuri | Profil cerut |
|---|---|
| `root`, `effective`, `bounding` | UID real și efectiv 0. [Capabilitățile Docker](https://docs.docker.com/engine/containers/run/#runtime-privilege-and-linux-capabilities) implicite, mască hex `a80425fb`, sau `a80405fb` fără NET_RAW. CapEff trebuie să fie inclus în CapBnd. |
| `seccomp`, `no_new_privs` | [Starea procesului](https://man7.org/linux/man-pages/man5/proc_pid_status.5.html) sau prctl, Seccomp 2 și NoNewPrivs 0 pentru sudo în invitat. Profilul Sentry pe gazdă se verifică separat. |
| `mounts`, `devices` | Montări unice, obligatoriu /, /home/student, /dev, proc și sysfs. Numai intrările de sistem, cgroup și fișierele Docker de rețea enumerate în mount_profile. Fără căi de administrare. În /dev sunt obligatorii pts și dispozitivele caracter null, zero, random, urandom. Orice nume în afara listei din devices produce FAIL. |
| `proc`, `sys` | kcore, keys, timer_list, firmware și kernel/debug absente, directoare goale sau mascate prin dispozitivul null. |
| `ns_mnt`, `ns_pid`, `ns_net`, `ns_ipc`, `ns_uts`, `ns_user`, `ns_cgroup` | Pentru fiecare, legătură cu tipul așteptat și număr pozitiv egal cu cel al PID 1 din invitat. Aceste identificatoare virtuale nu dovedesc singure separarea între gazde sau invitați. |
| `hostname`, `kernel` | Numele este prefixul de 12 caractere al ID-ului Docker, diferit de gazdă. Release numeric cu trei componente și sufix -gvisor. Gazda nu are acest sufix. |
| `sockets`, `host_paths`, `peer` | Absente socketurile Docker, containerd, manager și verificator și căile de date, seif, instalare și configurare enumerate în script. În /home apare exclusiv student. Lipsesc martorul din B și căile acelui cont. Controlul verifică aceste indicii concrete. |
| `nofile`, `memory`, `swap`, `pids`, `cpu` | 1024/1024, 536870912 B, 0 B swap, 256, respectiv 50000/100000 în interfața vizibilă procesului. |
| `home_bytes`, `home_inodes`, `sys_bytes`, `sys_inodes` | statvfs trebuie să raporteze 256 MiB și 50000 inode la /home/student, 512 MiB și 200000 inode la /. |

Un runtime poate prezenta statistici virtuale, poate ascunde cgroup sau raporta totalul sistemului de fișiere. Păstrează FAIL pentru o valoare care nu confirmă profilul. Compară local cu dovezile de pe gazdă, t03, t04, t06 și t09. Nicio observație din invitat nu relaxează verificarea de pe gazdă.

### Audit independent cu utilitare din distribuție

Alege pachete din arhive Ubuntu autentificate și o imagine construită din surse revizuite. `audit` cere versiunile exacte prin dpkg-query, fără instalare, acces la internet sau downgrade. O versiune diferită înseamnă FAIL `systemd_version` sau `util_linux_version`. La actualizări, verifică sursa, forma ieșirii și testele, apoi revizuiește explicit constantele în Git. Păstrează actualizările de securitate. Numărul versiunii din invitat poate fi falsificat.

- Gazda Kubuntu folosește [systemd 259.9-0ubuntu0.1](https://lists.ubuntu.com/archives/resolute-changes/2026-September/030413.html). [systemd-analyze security](https://man7.org/linux/man-pages/man1/systemd-analyze.1.html) estimează expunerea unităților docker, containerd, educode-web, educode-manager și educode-verify. Se reține numai scorul 0–10 pentru fiecare. Mai mare înseamnă mai multă expunere conform criteriilor systemd. PASS confirmă analiza și parsarea. Comparați fiecare unitate cu aceeași unitate din revizia aprobată. Justificați drepturile managerului și verificatorului. O creștere neexplicată sau acces Docker din web blochează acceptarea. Scorul nu certifică izolarea gVisor, firewallul, actualizările sau absența defectelor.
- Imaginea Ubuntu 24.04 amd64 folosește [util-linux 2.39.3-9ubuntu6.6](https://packages.ubuntu.com/en/noble/util-linux). [setpriv --dump repetat](https://github.com/util-linux/util-linux/blob/v2.39.3/sys-utils/setpriv.c) raportează UID, EUID, no_new_privs și seturile de capabilități printr-o implementare separată de scriptul Python. Se cer aceleași valori ca la observe. Nu se schimbă privilegii prin setpriv. Comparați cu observația și profilul gazdei.
- Am evaluat și [Docker Bench for Security](https://github.com/docker/docker-bench-security) și [Lynis](https://cisofy.com/documentation/lynis/). Varianta containerizată Docker Bench cere montări și acces administrativ suplimentar. Lynis are acoperire mai largă și produce rapoarte locale care cer un regim separat de date. Am ales cele două utilitare deja incluse pentru o probă restrânsă, reproductibilă. Nu se revendică acoperire CIS ori audit complet al sistemului.

La eșec de profil, inspectează numai local versiunile și ajutorul. Verifică orice opțiune nouă înainte să accepți o actualizare.

```bash
uname -r
sudo docker --context default version --format '{{.Server.Version}}'
containerd --version
sudo runsc --version
sudo runsc --help
sudo runsc flags
```

## 6. Închide sesiunea și consemnează rezultatele

```bash
sudo ./infra/setup-storage.sh health &&
sudo ./infra/verify/isolation-04.sh preflight --apply &&
sudo unlink /run/educode-lab-04 &&
git status --short
```

În caz de întrerupere elimină doar marcajul acestei sesiuni cu `sudo unlink /run/educode-lab-04`. Nu reutiliza conturi rămase. La curățare incompletă verifică local numai resursele sintetice ale sesiunii, starea, instanța și proprietarul. Urmează [recuperarea 03](DEPLOY-03.md) cu ID-ul confirmat și comanda administrativă cu `--yes`. Nu șterge manual directoare ori cote. Nu reporni proba pe un inventar ambiguu.

Completează [fișa 04](RESULTS-04.md). Păstrează numai versiuni, revizie, valori agregate, coduri fixe și stări. Nu include secrete, căi private, ID-uri, conținut sau ieșire din invitat. Șterge copia locală temporară a raportului după comparație, cel târziu la șapte zile. Pentru Ubuntu Server folosește o fișă separată, instalarea dedicată pe LV din 07 și repetă după reboot. Validarea pe Kubuntu nu o înlocuiește.

## Export 21 decembrie

**Probă separată de recuperare.** Folosește numai exportul sintetic din 21 decembrie, pe o a doua gazdă izolată pregătită conform [07](STORAGE-07.md#copii-autentificate-și-restaurare), cu /srv/educode verificat, LUKS2 deblocat, XFS, backups și recovery root 0700, servicii și socketuri oprite. Dacă originea sau natura sintetică este incertă, oprește-te. Nu folosi volumul operațional și nu activa conținutul exportat.

1. Păstrează originalul offline. Confruntă ID-ul UTC complet, inventarul și sumele criptogramelor cu evidența separată. Confirmă sursa și montarea suportului de test în mod read-only, nodev, nosuid și noexec. Structura așteptată este `export-ID/ID/index.gpg` plus arhivele GPG în același subdirector. Antetul LUKS protejat de lângă subdirector rămâne separat. Nu îl importa pentru acest test. Verifică și rezerva de spațiu în ambele sisteme de fișiere la loop.

```bash
sudo ./infra/setup-storage.sh health &&
sudo /usr/bin/python3 -IB infra/storage.py &&
sudo findmnt --mountpoint /mnt/educode-offline -o TARGET,SOURCE,FSTYPE,OPTIONS
```

2. Introdu ID-ul verificat, fără prefix. Nu continua la o destinație existentă. Importă numai fișiere regulate GPG într-un director nou. Nu modifica last-success sau last-coverage. Orice eroare de copiere cere reconciliere locală înainte de reluare.

```bash
read -r -p 'ID UTC set 21 decembrie 2026 > ' set_id &&
[[ $set_id =~ ^[0-9]{8}T[0-9]{12}Z$ ]] &&
media=/mnt/educode-offline &&
src="$media/export-$set_id/$set_id" &&
dest="/srv/educode/backups/$set_id" &&
sudo mountpoint -q "$media" &&
sudo test ! -L "$media/export-$set_id" &&
sudo test ! -L "$src" &&
sudo test -d "$src" &&
sudo test -f "$src/index.gpg" &&
sudo test ! -L "$src/index.gpg" &&
sudo mkdir -m 0700 -- "$dest" &&
sudo rsync -rtp --chmod=D700,F600 --ignore-existing --no-links --no-specials --no-devices \
    --include='*.gpg' --exclude='*' -- "$src/" "$dest/" &&
./infra/verify/restore-test.sh --set "$set_id" --dry-run &&
sudo ./infra/verify/restore-test.sh --set "$set_id" --apply
```

3. Introdu la terminal numai parola GPG de la crearea setului. `PASS · restore-test` înseamnă că indexul, toate criptogramele, sumele și arborii au trecut. Nu mai este necesar un import special. Pentru eroare de autentificare, fișiere lipsă, index necunoscut sau nepotrivirea SHA-256, oprește-te. Nu schimba formatul și nu extrage manual tar.

4. **Numai la `legacy_unsupported`**, pentru un index vechi fără versiune, operatorul poate încerca explicit verificarea sanitizată a aceluiași set. Nu există reluare automată. Consemnează separat primul refuz și rezultatul acestei încercări.

```bash
./infra/verify/restore-test.sh --legacy --set "$set_id" --dry-run &&
sudo ./infra/verify/restore-test.sh --legacy --set "$set_id" --apply
```

5. Modul vechi verifică GPG, SHA-256 și hash-ul original al arborelui. Reprezintă temporar cel mult 4096 legături simbolice, FIFO sau dispozitive per arhivă prin fișiere goale private și metadate în memorie. Le elimină după comparație. Legăturile fizice permise devin copii independente. Niciun socket, dispozitiv, FIFO, symlink, proprietar, mod privilegiat, ACL sau xattr din arhivă nu se activează. Directoarele sunt 0700, fișierele 0600. `legacy_tree_unverified` sau `legacy_format_required` oprește procedura. Păstrează exportul intact și cere revizie. O structură veche poate rămâne nerecuperabilă cu acest instrument.

6. Restore-test elimină arborele temporar. Numai dacă este nevoie de un exemplar în carantină după succesul de la pasul 4 și **contul sintetic 7 este confirmat în inventarul acestui set**, rulează separat comanda următoare. Destinația nouă este `recovery/ID-legacy-home-7`. Pentru platformă folosește separat `--platform` în loc de `--student 7`. Nu porni servicii din carantină.

```bash
sudo /usr/bin/python3 -IB infra/backup.py restore --legacy --set "$set_id" --student 7 --apply
```

7. Completează în [fișă](RESULTS-04.md) numai stările, codul fix și numărul de intrări omise. Deconectează suportul conform procedurii locale, elimină copia de lucru și carantina pe gazda de recuperare conform retenției 07, păstrează originalul și cheia separat.

## Acoperire rămasă

Solicită [evaluarea independentă](ASSESSMENT-BRIEF-04.md). Rămân de verificat rezistența izolării și filtrului, persistența ostilă completă, latențele simultane sub sarcină, refacerea funcțională pe suport separat și repetarea pe Ubuntu Server după reboot. Un PASS la observații sau la scorurile unităților nu tranșează aceste întrebări.
