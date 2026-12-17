# EduCode · infrastructura de laborator

Etapa 1 se testează pe o gazdă locală dedicată, fără elevi sau date reale. Folosește Docker Engine cu systemd, cgroup v2, Python 3.10+ și un checkout de încredere. Scripturile administrative citesc cod și configurare ca root. Nu permite elevilor să le modifice. Pentru integrarea web instalează separat [managerul din sarcina 03](../docs/DEPLOY-03.md). Nu acorda contului web acces la Docker sau la verificatorul root.

> **Schimbarea stocării repornește Docker.** Imaginile și containerele vechi rămân în `/var/lib/docker` sau în depozitul anterior. Instalările recente pot păstra straturi și în `/var/lib/containerd`. După schimbare, Docker nu le mai afișează. Nu se copiază și nu se șterg. Salvează lucrul și oprește controlat containerele active înainte de `--apply`.

## Actualizare pe laptopul configurat

**16 decembrie 2026, 20:52 EET · Kubuntu · [10/10 teste trecute](REPORT-STAGE1.md#retestarea-filtrului-pe-kubuntu)** la `f2b1b01`. t10 a trecut și separat. S-au confirmat refuzul traficului între cei doi elevi în ambele direcții, accesul la DNS, APT și pip prin excepțiile aprobate și păstrarea filtrării după stop/start. În t05 au rămas două avertismente opționale. Vezi și [rezultatele pentru cotele de inode](REPORT-STAGE1.md#verificarea-cotelor-pe-laptop).

Dacă filtrul de la `f2b1b01` este deja activ, actualizarea documentației nu cere reinstalare. Pentru versiuni anterioare ale filtrului urmează [pașii pentru filtrare](#filtrarea-traficului-de-ieșire--sarcina-05).

Pentru o instalare EduCode mai veche fără opțiunile runsc sau configurarea XFS necesare, oprește întâi containerele active. Pașii următori repornesc Docker. Prima instalare pe o gazdă goală este descrisă în secțiunea următoare.

```bash
cd /home/teodor/EduCode
sudo docker --context default ps
./infra/setup-gvisor.sh --configure-only --dry-run
./infra/setup-storage.sh --dev --dry-run
sudo ./infra/setup-gvisor.sh --configure-only --apply
sudo ./infra/setup-storage.sh --dev --apply
sudo ./infra/preflight.sh
sudo ./infra/setup-egress.sh --dry-run
sudo ./infra/setup-egress.sh --apply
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
sudo apt-get install -y ca-certificates curl gnupg jq xfsprogs util-linux python3 shellcheck nftables iproute2 dnsutils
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
sudo ./infra/setup-egress.sh --dry-run
sudo ./infra/setup-egress.sh --apply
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

## Filtrarea traficului de ieșire · sarcina 05

**Stare de laborator.** După [prima verificare cu filtru](REPORT-STAGE1.md#verificarea-filtrului-pe-laptop) cu 9/10, [retestarea pe Kubuntu](REPORT-STAGE1.md#retestarea-filtrului-pe-kubuntu) a confirmat 10/10. Probele IPv6 au indicat lipsa unei rute sau stive utilizabile. Persistența la repornirea Docker și a gazdei rămâne de verificat. Pentru utilizare sunt necesare un checkout de încredere, Docker Engine local, systemd, Python 3.10+, nftables cu suport JSON, iproute2 și `dig` (dnsutils). Pe o gazdă deja configurată verifică întâi `./infra/preflight.sh`. Dacă lipsesc utilitare, pregătește-le separat. Scriptul nu instalează pachete și nu pornește serviciul global nftables. Nu încărca un fișier care conține `flush ruleset`.

### Actualizare și verificare pe laptop

Oprește elevii prin `student-stop.sh` înainte de aplicare. Alte containere pot rămâne active. Verifică sursele din [egress.conf](egress.conf) și adresele DNS înainte de a continua. Prima comandă de simulare este și comportamentul fără argumente. Fără privilegii afișează șablonul, serviciul și căile. Cu sudo inventariază rețelele, citește rutele, interoghează DNS, afișează tranzacția concretă și rulează `nft --check`. În simulare, tokenul unei noi instalări e reprezentat prin zerouri. La aplicare se recitesc datele și se generează un token aleatoriu. DNS și rutele se pot schimba între comenzi.

**Actualizare de la `1a9c822`.** Copia din `/etc/educode-egress` se actualizează separat de checkout. Fă mai întâi simularea neprivilegiată. Verifică prin `sudo docker --context default ps -q --filter label=educode.managed=true` că nu există elevi activi. Comanda trebuie să reușească și să nu afișeze niciun ID. Oprește prin `student-stop.sh` orice elev încă activ. Abia apoi rulează `sudo ./infra/setup-egress.sh --remove` o singură dată pentru instalarea anterioară și continuă cu simularea privilegiată de mai jos. Unitatea systemd a rămas identică. Versiunea nouă poate elimina instalarea anterioară. Nu porni elevi până la reaplicarea cu succes a filtrului.

Rulează pe rând. Oprește-te la prima eroare și păstrează diagnosticul. Nu sunt necesare reconstrucția imaginii sau repornirea Docker. t05 și t10 necesită internet. t10 adaugă o secțiune la raport, iar suita completă îl înlocuiește. Salvează secțiunea înainte de a rula suita.

```bash
cd /home/teodor/EduCode
./infra/setup-egress.sh --dry-run
sudo ./infra/setup-egress.sh --dry-run
sudo ./infra/setup-egress.sh --apply
sudo ./infra/preflight.sh
sudo ./infra/verify/t10-egress.sh
awk '/^## t10-egress/{t=""; show=1} show{t=t $0 "\n"} END{printf "%s", t}' infra/verify/RESULTS.md
sudo ./infra/verify/run-all.sh
cat infra/verify/RESULTS.md
```

**Revenire de urgență** din rădăcina proiectului, cu o singură comandă.

```bash
sudo ./infra/setup-egress.sh --remove
```

Revenirea nu cere acces la Docker sau DNS. **Un elev deja activ își pierde filtrarea** la eliminarea tabelului. Oprește elevii înainte de o revenire planificată. Comanda verifică proprietatea, oprește serviciul EduCode, șterge numai tabelul propriu, cele două legături systemd și directorul instalat și reîncarcă definițiile systemd. Nu restaurează o copie veche a întregului firewall. Repetarea este permisă. Pornirile prin versiunea nouă a scripturilor rămân blocate în absența filtrului. Pentru revenirea la codul anterior folosește revizia de bază numai în laboratorul fără elevi.

### Cum se aplică regulile

- [gVisor cu netstack](https://gvisor.dev/docs/architecture_guide/networking/) ar trebui să trimită traficul din afara loopback prin veth. Identificăm bridge-ul Linux `br-<primele 12 cifre hexazecimale din ID>` din rețeaua Docker privată a elevului. Verificăm proprietarul, instanța, exclusivitatea, driverul, opțiunile, absența IPv6 Docker, existența bridge-ului și adresa gateway. Verifică traseul real prin contoarele din t10. Nu folosi rețea host, rootless sau alt runtime în această probă.
- [Tabelul nftables](https://netfilter.org/projects/nftables/manpage.html) `inet educode_egress` selectează numai interfețele de intrare din setul `students`. Niciun prefix generic de bridge și nicio selecție după IP-ul sursă. Politica lanțurilor de bază lasă restul traficului să continue. Filtrul elevului se termină cu `drop`, inclusiv pentru conexiuni existente. În PREROUTING, `protect_peers` refuză la prioritatea −310 traficul IPv4 unicast venit de pe un bridge de elev și rutat spre un bridge de elev. Consultă ruta prin `fib daddr oifname`. Regula precedă [refuzul Docker din raw](https://docs.docker.com/engine/network/firewall-iptables/#add-iptables-policies-before-dockers-rules). Filtrul general rămâne la −150, înainte de DNAT. INPUT refuză traficul spre gazdă. FORWARD respinge DNAT și ieșirile prin bridge-uri, apoi verifică din nou destinația. Ambele au prioritatea −10. Regulile existente, inclusiv [cele Docker](https://docs.docker.com/engine/network/firewall-nftables/) și DOCKER-USER unde există, rămân în vigoare. O permisiune EduCode nu anulează un refuz ulterior.
- IPv6 este refuzat integral. Pentru IPv4 sunt blocate destinațiile locale ale gazdei, rutele direct conectate, RFC1918, link-local, metadata, multicast și intervalele speciale prevăzute în [egress.py](egress.py). Excepția DNS permite numai UDP/TCP 53 către cele 1–3 IPv4 aprobate din configurația de pornire. Resolverele din spațiul partajat 100.64.0.0/10 pot fi folosite exclusiv pentru DNS dacă sunt rutate, cu excluderea adresei metadata 100.100.100.200. Nu se acceptă un resolver pe gazdă, în RFC1918 sau direct în LAN. Dacă `auto` alege routerul, stabilește explicit în [educode.env](educode.env) adresele aprobate din afara acestor intervale. Nu există o excepție pentru întregul LAN.
- Sursele **PLACEHOLDER** pentru Ubuntu amd64 sunt `archive.ubuntu.com` și `security.ubuntu.com` pe TCP 80/443. Pentru pip sunt `pypi.org` și `files.pythonhosted.org` pe TCP 443. Configurația acceptă cel mult 12 nume DNS distincte, scrise cu litere mici, fără wildcard, URL sau port. Sunt necesare ambele categorii. Alte arhitecturi pot necesita alte surse aprobate.
- Serviciul cere răspunsuri A prin `dig` în ordinea resolverelor, reține prima rezolvare validă a fiecărui nume și respinge adresele de pachete nepublice sau locale. Înlocuiește împreună seturile de adrese după o rundă reușită. Așteaptă 45 s între runde. La eroare de actualizare, excepțiile existente expiră în cel mult 180 s de la ultima încărcare. La o pornire fără tabel excepțiile sunt inițial goale. Un răspuns DNS nou poate diferi de cel văzut de invitat, iar o rotație poate întrerupe o descărcare. Verifică din nou după actualizare.
- Alegerea seturilor IP păstrează APT și pip nemodificate și evită un serviciu proxy accesibil din containere. **Controlul este pe IP și port.** Alte domenii de pe aceeași adresă CDN pot fi accesibile. Nu se verifică Host, SNI, URL, pachete individuale sau conținutul întrebărilor DNS. Resolverele aprobate pot răspunde și pentru alte nume. Rămân riscuri de tunelare DNS și de răspunsuri compromise. O restricție strictă la domenii necesită control suplimentar la nivel de aplicație. Nu acorda acces elevilor pe baza acestor probe.
- La aplicare, scriptul refuză coliziuni și inventariază rețelele existente etichetate `educode.managed=true`. Creează privat `/etc/educode-egress/` cu ajutorul Python, unitatea și `policy.json`, plus legăturile `/etc/systemd/system/educode-egress.service` și `/etc/systemd/system/multi-user.target.wants/educode-egress.service`. O eroare în instalarea inițială declanșează revenirea. Repetarea cu aceeași configurație verifică instalarea și reîncarcă adresele. Pentru modificări de surse, DNS sau ajutor, oprește elevii, folosește `--remove` din versiunea instalată, apoi repetă simularea și aplicarea.
- `student-create.sh` înscrie rețeaua nouă, iar `student-delete.sh` o retrage. Lista conține ID-uri de rețea, fără cod sursă sau nume de elevi. Fișierul de stare se înlocuiește atomic sub blocare. Serviciul sincronizează o actualizare întreruptă. Pornirea verifică serviciul, identitatea tabelului, amprenta regulilor, lista bridge-urilor și configurația DNS înainte și după start. O abatere depistată după pornire determină oprirea. JSON-ul păstrează formatul anterior. Oprirea și ștergerea rămân disponibile separat de autorizarea pornirii.
- La boot, `ExecStartPre` restaurează regulile după serviciul nftables și înainte de Docker, fără a avea nevoie de Docker, de checkout sau de rezolvarea numelor. Serviciul independent rămâne pornit la restartul Docker. Nu porni manual containerele elevilor și nu activa repornirea lor automată. Un administrator care golește firewallul poate crea o fereastră fără protecție până la reverificare. După o astfel de intervenție oprește elevii și repetă verificările.

### Diagnostic și verificări suplimentare

`sudo ./infra/preflight.sh` raportează serviciul și dimensiunile seturilor. Pentru diagnostic local folosește `sudo nft list table inet educode_egress` și `sudo journalctl -u educode-egress.service -n 20 --no-pager`. Nu publica adresele gazdei, lista de rețele, tokenul sau jurnalele brute. Trimite secțiunea t10 individuală, apoi raportul complet și, dacă a eșuat configurarea, eroarea și starea din preflight fără adrese.

Pe gazda de test, verifică separat internetul gazdei, SSH și un container fără etichete EduCode înainte și după instalare. Când poți întrerupe în siguranță celelalte sarcini, repetă preflight și t10 după repornirea Docker și după reboot. După revenire verifică absența tabelului și a unității și repetă probele gazdei. Suita nu repornește servicii și nu aplică ori elimină filtrul.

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

Folosește identificatori opaci care respectă `^[a-z0-9][a-z0-9_-]{0,31}$`. Valorile din [plans.conf](plans.conf) sunt **PLACEHOLDER**.

| Plan | Spațiu home | Inode home | Spațiu sys | Inode sys |
|---|---:|---:|---:|---:|
| free | 256 MiB | 50 000 | 512 MiB | 200 000 |
| plus | 2 GiB | 500 000 | 512 MiB | 200 000 |
| pro | 8 GiB | 2 000 000 | 512 MiB | 200 000 |

În fișier, cele două coloane de spațiu preced cele două coloane de inode. Unitățile `M` și `G` sunt binare. Pentru inode scrie între 1 și 9 cifre zecimale, fără zero inițial, separatori sau sufix. Ambele cote home cresc strict de la free la pro. Cele două cote sys rămân identice în toate planurile. Directoarele și fișierele goale consumă și ele inode.

- La creare, `edu_<id>` rămâne oprit. Docker fixează imaginea, eticheta `educode.plan` și cota de spațiu sys. Scriptul verifică proiectul XFS al `UpperDir` și limita Docker înainte de a aplica și cota de inode. Pentru fiecare proiect, o singură comandă [xfs_quota](https://man7.org/linux/man-pages/man8/xfs_quota.8.html) stabilește `bhard` și limitele egale `isoft` și `ihard`. Scriptul recitește limitele din XFS.
- Planul activ, proiectele și limitele se păstrează în `students/<id>/state.json`, scris atomic în afara montării. Repetarea creării cu planul curent păstrează starea. `student-set-plan.sh` modifică ambele cote home fără repornire. Refuză reducerea sub consumul observat în octeți sau inode. După întrerupere, repetă aceeași comandă cu aceleași limite. Scriptul verifică din nou consumul și acceptă numai perechea veche de limite sau perechea solicitată.
- `student-usage.sh --json` livrează o listă. Cu ID livrează un obiect cu `id`, `container_id`, `status`, `plan`, `initial_plan`, `home` și `sys`. Fiecare cotă conține `project_id`, `used_bytes`, `limit_bytes`, `used_inodes` și `limit_inodes`. Valorile provin din rapoartele numerice XFS pentru blocuri și inode. Erorile au cod nenul și câmpul `error`.
- Directorul `students` este privat. Contorul `.next` pornește la 100000000, operațiile sunt serializate prin `flock` și ID-urile deja raportate sunt sărite. Proiectul sys trebuie să fie pozitiv și sub acest prag. Înainte și după pornire se verifică proiectele, moștenirea, montarea și limitele. O abatere după pornire determină oprirea containerului.
- **Stările vechi fără cote de inode și ID sys blochează pornirea.** Nu există migrare automată. Oprirea și ștergerea explicită rămân disponibile. Folosește elevi fictivi noi pentru verificări.
- Păstrarea datelor durează până la ștergerea explicită. După verificarea identității, `--yes` eliberează cota de inode sys înainte de eliminarea containerului și șterge ireversibil rețeaua, home, cotele home și metadatele administrate. Imaginea comună rămâne. Nu există ștergere garantată la nivelul blocurilor, politică de backup sau criptare în această etapă.

## DNS în containerele runsc

Pe [rețelele proprii Docker](https://docs.docker.com/engine/network/#dns-services), adresa DNS internă este `127.0.0.11`. [gVisor are un loopback separat](https://github.com/github/gh-aw-firewall/blob/main/docs/gvisor-integration.md#the-netstack-dns-problem-and-the-fix). După o pornire efectivă și reverificarea containerului, `student-start.sh` înlocuiește în invitat acel unic resolver cu serverele IPv4 aprobate. Nu montează fișiere ale gazdei. Păstrează serverele personalizate și actualizează o configurație EduCode anterioară numai dacă suma de control corespunde. Repetarea comenzii pe un container activ nu rescrie DNS.

Cu `EDUCODE_DNS_SERVERS=auto`, scriptul citește adrese din `/etc/resolv.conf` pe gazdă. Pentru stubul systemd-resolved folosește `/run/systemd/resolve/resolv.conf`. Trimite cel mult trei adrese IPv4 validate, fără domeniile de căutare ale gazdei și fără resolver public prestabilit. Adresele sunt vizibile în invitat. Dacă rețeaua folosește VPN, DNS diferențiat pe domenii sau o adresă locală inaccesibilă din bridge, setează în [educode.env](educode.env) variabila `EDUCODE_DNS_SERVERS` la o listă între ghilimele cu una până la trei adrese IPv4 aprobate, separate prin spații. Reinstalează politica cu elevii opriți când se schimbă adresele.

La pornirea din starea oprită, câmpul JSON `dns` indică `configured` (configurație aplicată), `preserved` (fișier păstrat), `unavailable` (lipsesc servere IPv4) sau `error` (actualizare eșuată). Un eșec de scriere în invitat permite lucrul offline. Filtrul impune servere valide înainte de pornire, deci în fluxul nou lipsa lor blochează comanda înainte să poată apărea starea istorică `unavailable`. Starea DNS nu dovedește conectivitatea și nu constituie o politică de filtrare a traficului.

## Interpretarea verificărilor

`run-all.sh` regenerează `infra/verify/RESULTS.md` după fiecare probă. O probă individuală, de exemplu `sudo ./infra/verify/t02-persistence.sh`, adaugă rezultatul în același fișier. Trimite raportul pentru diagnostic dacă o probă eșuează. Conține stări, măsurători și eventual ID-uri artificiale pentru curățare. Evită publicarea jurnalelor brute.

Testele folosesc elevi temporari `zz-test-*`. Rulează pe un sistem fără alte sarcini de stocare.

- t01 cere un container activ cu `runsc` și semnătura `-gvisor` în versiunea kernelului invitat. Nu necesită acces la jurnalul kernelului.
- t02 construiește un mic pachet local, îl instalează cu APT și șterge arhiva. După oprire și repornire verifică identitatea containerului, starea dpkg, conținutul instalat și fișierele martor din sys și home.
- t03 și t04 scriu cel mult cota plus 4 MiB și verifică spațiul liber pe ambele sisteme de fișiere.
- t05 verifică separat DNS și instalarea online a pachetului Ubuntu `hello`. Ambele sunt obligatorii. Dacă DNS eșuează, verifică și rezolvarea pe gazdă. Incompatibilitățile opționale rămân `WARN`. Probele de rețea pentru instrumentele CTF folosesc doar loopback.
- t06 verifică mai întâi cgroup v2 și limitează numărul de procese și memoria cerută. t07 cere zece rețele bridge temporare. t08 verifică privilegiile, montarea home, absența socketului și invizibilitatea unui fișier martor al gazdei.
- t09 folosește o copie temporară privată a configurării pentru primul elev, cu 128 de inode în home și 256 în sys. Încearcă cel mult 264 de fișiere de câte un octet pe proiect. Cere `EDQUOT` sau `ENOSPC`, cel mult două inode rămase, spațiu liber în cota de octeți și container activ fără OOM. După fiecare refuz verifică scrierea și execuția la al doilea elev. Apoi mărește cota home la 512 inode și verifică o nouă scriere, același ID, aceeași oră de pornire și cote sys neschimbate.

- t10 creează doi elevi după confirmarea filtrului, verifică fiecare direcție și repetă probele pentru primul elev după stop/start. Testează adresele gazdei din afara loopback, gateway-ul, LAN-ul prin gateway-ul IPv4 implicit, IP-ul vecinului, o adresă din bridge-ul Docker implicit, RFC1918, link-local, metadata, multicast, IPv6 public și ULA, `example.org`, DNS neaprobat pe TCP și UDP și alt port la resolverul aprobat. Cere timeout și creșterea contorului de refuz. Pentru vecin verifică exclusiv lanțul `protect_peers`, în ambele direcții și din nou după repornire. Pentru celelalte destinații verifică lanțul `student_out` separat. La eșec raportul indică etapa, proba și, în caz de timeout fără dovadă, valorile contorului înainte și după. Pentru IPv6 raportează separat lipsa stivei sau a unei rute. Rezolvarea DNS, actualizarea APT, instalarea pachetului `hello` și descărcarea fără cache a pachetului `idna==3.10` prin pip trebuie să reușească și să crească fiecare contorul categoriei sale. Contoarele sunt comune elevilor. Rulează fără alt trafic de elev. Curățarea reîncearcă ștergerea la eroare. La o întrerupere brutală sau un daemon indisponibil, verifică ID-urile de test rămase și folosește `student-delete.sh` cu ID-ul confirmat și `--yes`.

Aceste verificări nu autorizează accesul elevilor. Repetă suita pe Ubuntu Server și verifică izolarea independent pe gazda țintă. Criptarea, validarea pe server și separarea serviciului Docker rămân de făcut. Vezi [integrarea ulterioară](../docker/INTEGRARE.md).
