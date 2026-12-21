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
./infra/verify/isolation-04.sh profile --dry-run &&
./infra/verify/isolation-04.sh content --dry-run &&
./infra/verify/run-all.sh --dry-run &&
./infra/verify/t11-sentry.sh --dry-run &&
git status --short
```

Așteaptă 417 offline, 38 pe 127.0.0.1 și 200 în subsetul sandbox. Ultimul este deja inclus în offline. Păstrează raportul local anterior t01–t10 dacă există. Runnerul îl înlocuiește. Nu îl adăuga în Git.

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
sudo ./infra/verify/lab.sh --apply &&
sudo ./infra/verify/isolation-04.sh preflight --apply
```

[Runnerul 02](TESTING.md) verifică gazda, rulează t01–t10 și pornește t11 numai după succes. Transcrie stările din `infra/verify/RESULTS.md` și cele două cicluri t11 din terminal. Notează avertismentele de compatibilitate separat. Confirmă consumul măsurat și probele martor disponibile. Nu importa vechiul rezultat XFS. Dacă t11 nu a pornit păstrează `result: not run`.

## 5. Verifică profilul efectiv și conținutul sintetic

```bash
sudo ./infra/verify/isolation-04.sh profile --apply &&
sudo ./infra/verify/isolation-04.sh content --apply &&
sudo ./infra/verify/manager-flow.sh --apply &&
sudo ./infra/verify/isolation-04.sh preflight --apply
```

| Probă | Rezultat așteptat și limite |
|---|---|
| `profile` | PASS pentru înregistrare, profil, trei observații Sentry și curățare. Două conturi sintetice, patru proiecte XFS, repornirea primului cu al doilea activ. Verifică independent câmpurile Docker, UID/GID și seccomp. Folosește și verificatorul existent pentru RPC, cgroup, cote și filtru. Nu acceptă informații de la utilitarele invitatului ca dovadă. |
| Runtime | `runsc --version`, `runsc --help` și `runsc flags` sunt citite local. Înregistrarea trebuie să conțină numai cele trei opțiuni aprobate. DirectFS trebuie să apară dezactivat în argumentele Sentry. Pentru host UDS și FIFO cere implicit none și refuză suprascrierile mai largi. Platforma trebuie să fie concretă în argumente sau în valoarea implicită documentată. `auto` nerezolvat, argumente ascunse sau format nerecunoscut înseamnă FAIL și revizie locală. Nu copia argv brut. |
| `content` | PASS pentru copia criptată, restaurare, export sintetic, refuzul traversării, lipsa atributelor privilegiate, creșterea numărului de inode și curățare. Gazda lucrează exclusiv într-un home temporar nou, cu containerul niciodată pornit. Include FIFO, socket Unix, linkuri, nume brute, atribut de test și înregistrări tar sintetice. Nu creează dispozitive reale. Antetul de probă conține doar text sintetic. Nu se citesc backupuri reale. |
| `manager-flow` | PASS pentru pornire prin manager, Workspace, terminal, Run Python și ștergere. Inventarul final trebuie să fie gol. |
| Durată | Notează perechile manager/health înainte și după fiecare mod. Scripturile noi au alarmă de 300 s per mod și până la 240 s separat pentru curățare. Măsurătorile la capete nu certifică disponibilitatea în timpul sarcinii. |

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

## Acoperire rămasă

Probele existente t03/t04/t06/t09/t10 și verificările de profil nu demonstrează toate scenariile adversariale. Lipsesc evaluarea independentă a suprafeței kernel și a izolării sub UID 0, rezistența la ocolirea filtrului, persistența ostilă completă și măsurarea simultană a gazdei, managerului și unui martor la fiecare limită. Pentru acestea este necesară o evaluare independentă autorizată. Păstrează-le neconfirmate chiar dacă fiecare script de mai sus a trecut.
