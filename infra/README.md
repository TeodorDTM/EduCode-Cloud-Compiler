# EduCode · infrastructura de laborator

Etapa 1 se testează pe o gazdă locală dedicată, fără elevi sau date reale. Folosește Docker Engine cu systemd, cgroup v2, Python 3.10+ și un checkout de încredere. Scripturile administrative citesc cod și configurare ca root. Nu permite elevilor să le modifice. Aplicația web folosește încă vechiul flux.

> **Schimbarea stocării repornește Docker.** Imaginile și containerele vechi rămân în `/var/lib/docker` sau în depozitul anterior. Instalările recente pot păstra straturi și în `/var/lib/containerd`. După schimbare, Docker nu le mai afișează. Nu se copiază și nu se șterg. Salvează lucrul și oprește controlat containerele active înainte de `--apply`.

## Actualizare pe laptopul configurat

Pe laptopul Kubuntu, [toate cele opt teste au trecut](REPORT-STAGE1.md#ultima-execuție-reală) pe 15 decembrie 2026. Au rămas două avertismente de compatibilitate în t05. Dacă preflight confirmă `--overlay2=none`, `--allow-suid=true`, XFS cu `prjquota` și I/O direct activ, poți reproduce verificarea fără reconfigurare sau build nou. Păstrează conexiunea la internet pentru t05.

```bash
cd /home/teodor/EduCode
sudo ./infra/verify/run-all.sh
cat infra/verify/RESULTS.md
```

Pentru o instalare EduCode mai veche căreia îi lipsesc opțiunile de mai sus, oprește întâi containerele active. Pașii următori repornesc Docker. Prima instalare pe o gazdă goală este descrisă în secțiunea următoare.

```bash
cd /home/teodor/EduCode
sudo docker --context default ps
./infra/setup-gvisor.sh --configure-only --dry-run
./infra/setup-storage.sh --dev --dry-run
sudo ./infra/setup-gvisor.sh --configure-only --apply
sudo ./infra/setup-storage.sh --dev --apply
sudo ./infra/preflight.sh
sudo ./infra/verify/run-all.sh
cat infra/verify/RESULTS.md
```

`--configure-only` folosește pachetul runsc instalat. Preflight trebuie să raporteze `--overlay2=none` și `--allow-suid=true`. Opțiunea SUID permite funcționarea sudo în invitat și se aplică tuturor containerelor pornite prin intrarea Docker `runsc`. Runtime-ul implicit rămâne `runc`.

Doar în modul dev, `setup-storage.sh` instalează `loop-io.sh` ca `/usr/local/libexec/educode-loop-io` și adaugă un pas înainte de pornirea Docker. Acesta verifică dispozitivul XFS și fișierul rar asociat, apoi activează I/O direct pentru a evita încărcarea dublă a memoriei la scrieri mari. Verifică valoarea 1 în preflight. Dacă gazda nu acceptă I/O direct, Docker poate porni în continuare, dar testele de scriere pot epuiza memoria. La revenirea la configurația anterioară, restaurează și fișierul systemd și elimină ajutorul instalat dacă nu se mai folosește.

## Kubuntu · prima instalare

Rulează în ordine, câte o comandă. Oprește-te la prima eroare. După un eșec al suitei, citește totuși rezultatele. Comenzile presupun Docker Engine deja instalat și valorile implicite din [educode.env](educode.env). Pentru un daemon nou, construiește ambele imagini **după** mutarea stocării.

```bash
cd /home/teodor/EduCode
./infra/preflight.sh
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg jq xfsprogs util-linux python3 shellcheck
for f in infra/*.sh infra/verify/*.sh infra/educode.env; do bash -n "$f" || break; done
shellcheck -x infra/*.sh infra/verify/*.sh
python3 -IB infra/verify/test_offline.py -v

sudo docker --context default ps
./infra/setup-gvisor.sh --dry-run
./infra/setup-storage.sh --dev --dry-run
sudo ./infra/setup-gvisor.sh --apply
sudo ./infra/setup-storage.sh --dev --apply
sudo ./infra/preflight.sh
sudo xfs_quota -x -c 'state -p' /srv/educode
sudo docker --context default build -f docker/Dockerfile.base -t eccc-student-base:24.04 .
sudo docker --context default build -f docker/Dockerfile -t eccc-student-env .
sudo docker --context default image inspect --format '{{.Id}} {{.Size}} B' eccc-student-env
sudo docker --context default image history --no-trunc --human=false --format '{{.Size}} {{.CreatedBy}}' eccc-student-env | sort -nr | head -3
sudo ./infra/verify/run-all.sh
cat infra/verify/RESULTS.md
```

Verifică în al doilea preflight că Docker indică `/srv/educode/docker`, driverul `overlay2`, runtime implicit `runc` și intrarea `runsc`. XFS trebuie să raporteze contabilizarea și aplicarea cotelor active. Inspectează `sudo runsc flags` dacă instalarea nu confirmă opțiunea. Nu folosi alt runtime ca soluție de rezervă.

### Ce modifică instalarea

- `setup-gvisor.sh` folosește [depozitul APT oficial](https://gvisor.dev/docs/user_guide/install/), verifică opțiunea cu binarul instalat și înregistrează [`--overlay2=none`](https://gvisor.dev/docs/user_guide/filesystem/). Pachetul poate modifica automat configurarea Docker. Scriptul salvează configurația existentă înainte de instalare și înaintea înlocuirii fișierului.
- `setup-storage.sh` creează implicit `/srv/educode.xfs`, fișier rar de 32 GiB. XFS folosește spațiu pentru metadate și datele efectiv scrise. `discard` permite recuperarea blocurilor pe un sistem compatibil. Un fișier rar poate depăși spațiul fizic disponibil. Verifică periodic `df -h /srv /srv/educode` și `sudo du -h /srv/educode.xfs`.
- Configurarea adaugă o intrare în `/etc/fstab` și un fișier `/etc/systemd/system/docker.service.d/educode.conf`. Docker depinde de montarea XFS la pornire. Configurațiile existente care se modifică primesc copii `.bak.<timestamp>`. Scripturile combină cheile în `daemon.json` și validează rezultatul cu `dockerd --validate`.
- [Docker Engine 29](https://docs.docker.com/engine/storage/containerd/) poate folosi depozitul containerd. Configurarea selectează explicit driverul clasic `overlay2` și `features.containerd-snapshotter=false`. [Cota Docker](https://docs.docker.com/reference/cli/docker/container/run/#set-storage-driver-options-per-container---storage-opt) cere XFS cu `pquota`, echivalent cu `prjquota`. Setarea cu același nume din runsc controlează separat persistența sistemului invitat.

Repetarea configurării verifică sursa și refolosește XFS etichetat `EDUCODE`. O intrare diferită în fstab, altă montare sau un dispozitiv cu alt sistem de fișiere opresc operația. Dacă ajustarea daemonului eșuează, verifică `sudo journalctl -u docker -n 60` și copiile salvate. Pentru revenire, oprește Docker și activarea lui prin socket, restaurează configurațiile anterioare, inclusiv fișierul systemd și fstab. Înlătură doar cheile sau fișierele nou introduse dacă anterior lipseau. Rulează `sudo systemctl daemon-reload` și `sudo systemctl start docker`. Păstrează ambele depozite până verifici datele.

## Ubuntu Server · sursa XFS

Aceeași ordine, cu aceeași versiune a surselor. Ajustează `educode.env` și [plans.conf](plans.conf) înainte de configurare. Directoarele părinte trebuie să existe, să aparțină lui root, să nu permită scriere altor utilizatori și să nu conțină legături simbolice. Înlocuiește doar cele două comenzi `setup-storage.sh --dev`. Folosește o partiție sau un LV gol dedicat. Exemplul presupune că ai identificat deja volumul `/dev/vg0/educode` pe server.

```bash
lsblk -o NAME,TYPE,SIZE,FSTYPE,LABEL,MOUNTPOINTS
device=/dev/vg0/educode
sudo wipefs --no-act "$device"
./infra/setup-storage.sh --prod --device "$device" --dry-run
# Exclusiv la prima formatare. Verifică înainte calea, datele și copiile de siguranță.
sudo ./infra/setup-storage.sh --prod --device "$device" --format-empty-device "$device" --apply
```

**Formatarea distruge datele.** Pentru un XFS EduCode deja pregătit folosește `sudo ./infra/setup-storage.sh --prod --device "$device" --apply`, fără confirmare de formatare. La prima creare, opțiunea lungă trebuie să repete exact dispozitivul. Scriptul refuză discuri întregi și volume cu semnături străine. Montarea de server folosește UUID. Dacă ai schimbat rădăcina sau imaginea, adaptează calea din comanda de diagnostic și eticheta imaginii finale.

## Operații

Exemplu cu un ID fictiv nou. Comenzile folosesc contextul Docker local `default`. `--dry-run` validează argumentele și descrie intenția, fără să modifice date sau să confirme starea gazdei.

```bash
./infra/student-create.sh demo-01 free --dry-run --json
sudo ./infra/student-create.sh demo-01 free --json
sudo ./infra/student-start.sh demo-01 --json
sudo ./infra/student-set-plan.sh demo-01 plus --json
sudo ./infra/student-usage.sh demo-01 --json
sudo ./infra/student-usage.sh --json
sudo ./infra/student-stop.sh demo-01 --json
sudo ./infra/student-delete.sh demo-01 --yes --json
```

- ID permis `^[a-z0-9][a-z0-9_-]{0,31}$`. Folosește identificatori opaci. Planurile **PLACEHOLDER** sunt `free` 256 MiB, `plus` 2 GiB și `pro` 8 GiB. Toate au `sys` 512 MiB. Unitățile `M` și `G` sunt binare.
- La creare, `edu_<id>` rămâne oprit. Repetarea comenzii cu planul curent păstrează starea. Docker fixează imaginea și eticheta `educode.plan` la creare. Planul activ se citește din `students/<id>/state.json`, scris atomic în afara montării. Schimbarea planului modifică direct limita XFS pentru home. O reducere sub consumul observat se refuză. După întrerupere, repetă aceeași comandă.
- `student-usage.sh --json` livrează o listă. Cu ID livrează un obiect cu `id`, `container_id`, `status`, `plan`, `initial_plan`, `home` și `sys`. Fiecare cotă conține `project_id`, `used_bytes` și `limit_bytes` măsurate din XFS. Erorile au cod nenul și câmpul `error`. De exemplu, verifică `sudo ./infra/student-usage.sh demo-01 --json | jq '.home'` înainte de ștergere.
- Directorul `students` este privat. Contorul `.next` pornește la 100000000, operațiile sunt serializate prin `flock` și ID-urile deja raportate sunt sărite. `sys` se verifică prin proiectul XFS al `UpperDir`. O limită absentă, un proiect sys în intervalul home sau o montare neașteptată blochează pornirea.
- Păstrarea datelor durează până la ștergerea explicită. `--yes` elimină ireversibil containerul, rețeaua, home, cota home și metadatele administrate, după verificarea identității. Imaginea comună rămâne. Nu există ștergere garantată la nivelul blocurilor, politică de backup sau criptare în această etapă.

## DNS în containerele runsc

Pe [rețelele proprii Docker](https://docs.docker.com/engine/network/#dns-services), adresa DNS internă este `127.0.0.11`. [gVisor are un loopback separat](https://github.com/github/gh-aw-firewall/blob/main/docs/gvisor-integration.md#the-netstack-dns-problem-and-the-fix). După o pornire efectivă și reverificarea containerului, `student-start.sh` înlocuiește în invitat acel unic resolver cu serverele IPv4 din rețeaua locală. Nu montează fișiere ale gazdei. Păstrează serverele personalizate și actualizează o configurație EduCode anterioară numai dacă suma de control corespunde. Repetarea comenzii pe un container activ nu rescrie DNS.

Cu `EDUCODE_DNS_SERVERS=auto`, scriptul citește adrese din `/etc/resolv.conf` pe gazdă. Pentru stubul systemd-resolved folosește `/run/systemd/resolve/resolv.conf`. Trimite cel mult trei adrese IPv4 validate, fără domeniile de căutare ale gazdei și fără resolver public prestabilit. Adresele sunt vizibile în invitat. Dacă rețeaua folosește VPN, DNS diferențiat pe domenii sau o adresă locală inaccesibilă din bridge, setează în [educode.env](educode.env) variabila `EDUCODE_DNS_SERVERS` la o listă între ghilimele cu una până la trei adrese IPv4 aprobate, separate prin spații. Modificarea se aplică la următoarea pornire prin script.

La pornirea din starea oprită, câmpul JSON `dns` indică `configured` (configurație aplicată), `preserved` (fișier păstrat), `unavailable` (lipsesc servere IPv4) sau `error` (actualizare eșuată). Ultimele două stări permit lucrul offline. O valoare explicită invalidă oprește comanda înainte de pornire. Starea DNS nu dovedește conectivitatea și nu constituie o politică de filtrare a traficului.

## Interpretarea verificărilor

`run-all.sh` regenerează `infra/verify/RESULTS.md` după fiecare probă. O probă individuală, de exemplu `sudo ./infra/verify/t02-persistence.sh`, adaugă rezultatul în același fișier. Trimite raportul pentru diagnostic dacă o probă eșuează. Conține stări, măsurători și eventual ID-uri artificiale pentru curățare. Evită publicarea jurnalelor brute.

Testele folosesc elevi temporari `zz-test-*`. Rulează pe un sistem fără alte sarcini de stocare.

- t01 cere un container activ cu `runsc` și semnătura `-gvisor` în versiunea kernelului invitat. Nu necesită acces la jurnalul kernelului.
- t02 construiește un mic pachet local, îl instalează cu APT și șterge arhiva. După oprire și repornire verifică identitatea containerului, starea dpkg, conținutul instalat și fișierele martor din sys și home.
- t03 și t04 scriu cel mult cota plus 4 MiB și verifică spațiul liber pe ambele sisteme de fișiere.
- t05 verifică separat DNS și instalarea online a pachetului Ubuntu `hello`. Ambele sunt obligatorii. Dacă DNS eșuează, verifică și rezolvarea pe gazdă. Incompatibilitățile opționale rămân `WARN`. Probele de rețea pentru instrumentele CTF folosesc doar loopback.
- t06 verifică mai întâi cgroup v2 și limitează numărul de procese și memoria cerută. t07 cere zece rețele bridge temporare. t08 verifică privilegiile, montarea home, absența socketului și invizibilitatea unui fișier martor al gazdei.

Aceste verificări nu autorizează accesul elevilor. Rămân de rezolvat izolarea demonstrată independent, cotele de inode, criptarea, politica de ieșire și separarea serviciului Docker. Vezi [integrarea ulterioară](../docker/INTEGRARE.md).
