# EduCode · raport etapa 1

**15 decembrie 2026, 21:53:58 EET · Kubuntu · 8/8 teste trecute.** Pe laptop, pachetul instalat și fișierele au supraviețuit repornirii aceluiași container. Ambele cote au oprit scrierile la limită, iar creșterea cotei home a permis reluarea lor fără repornire. DNS și instalarea online prin APT au funcționat. Au rămas două avertismente opționale de compatibilitate.

Rezultatele celor trei rulări au fost 1/8 la 17:05, 5/8 la 21:32 și 8/8 la 21:53. Scripturile testate corespund reviziei `acdd4a3` din arhiva Git, cu baza `dd6b788`. Ultima actualizare schimbă doar documentația. Suma SHA-256 a [raportului local](verify/RESULTS.md) din ultima rundă este `44a2f7cb05ba3e1842dbc13a7916e5cc819f33ca14c3d7c249ba087a760e2e7d`.

## Configurație și măsurători

Jurnalul terminalului și [RESULTS.md](verify/RESULTS.md) indică Docker Engine 29.10.2 cu `overlay2`, `data-root=/srv/educode/docker`, `runc` implicit și `runsc release-20261207.4` explicit pentru elevi. Docker raportează ambele opțiuni `--overlay2=none` și `--allow-suid=true`. Fișierul rar de 32 GiB este montat XFS cu `prjquota` și I/O direct activ. La prima rulare, contul de diagnostic avea UID/GID 1000, Python 3.12.3 și cote home/sys de 256/512 MiB. Ștergerea sa a reușit.

**Imaginea finală are 1 335 898 771 B (1,244 GiB)**, cu identificatorul `sha256:e9fd93c91df08f09541d723a951381c0801af2fd5e6c8f2fea21feee8ad1235f`. Aceste măsurători provin din buildul de pe laptop. Corecțiile nu schimbă imaginea.

| Strat în istoricul Docker | Dimensiune | Conținut |
|---|---:|---|
| #7 | 1 257 680 478 B | Pachete, instrumente și configurare Ubuntu |
| #11 | 78 206 412 B | Sistemul de bază Ubuntu 24.04 |
| #5 | 11 881 B | Utilizator, sudo, directoare și prompt |

## Ultima execuție reală

| Test pe laptop | Stare la 21:53 | Rezultat observat |
|---|---|---|
| t01-gvisor | ran: passed | Docker a confirmat `runsc`. Kernelul invitat a raportat `4.19.0-gvisor`. |
| t02-persistence | ran: passed | După stop/start, același container a păstrat pachetul instalat local prin APT, starea dpkg și fișierele din sys și home. |
| t03-sys-quota | ran: passed | ENOSPC la 536 813 568 din 536 870 912 B. Containerul a rămas activ, fără OOM. Al doilea elev a putut scrie. |
| t04-home-quota | ran: passed | ENOSPC la 268 435 456 din 268 435 456 B. După upgrade, scrierea a reușit cu același ID, aceeași oră de pornire și aceeași cotă sys. |
| t05-compat | ran: passed | 12 probe trecute, 2 avertismente și 0 eșecuri. Au funcționat GCC, G++, clangd, Python, pip global, GDB, strace, nmap connect, pwntools, sudo, rezolvarea DNS pentru Ubuntu și instalarea online a pachetului `hello`. |
| t06-limits | ran: passed | Limite active de 0,5 CPU, 512 MiB RAM și 256 PID-uri. La 110 procese copil, ENOMEM cu 6 refuzuri PID suplimentare, fără OOM în acea probă. OOM izolat în proba de memorie. Al doilea elev a putut scrie. |
| t07-sparse | ran: passed | 10 elevi cu planul pro, 20 de proiecte distincte, 85 GiB cote însumate, 80 KiB contabilizați. Spațiul ocupat pe XFS a crescut cu 508 KiB, iar fișierul rar cu 400 KiB. |
| t08-isolation-smoke | ran: passed | UID 1000 și sudo în invitat, doar home montat, fără privilegii suplimentare, fără acces la socket sau la fișierul martor. |

**Cele două avertismente din t05** au fost `nmap SYN` (cod 1, cauză neidentificată) și `tcpdump (lo)` (cod 1, operație interzisă). Niciuna dintre probe nu a primit privilegii suplimentare. Nu presupune că aceste funcții sunt disponibile în exercițiile pentru elevi.

## Corecții după rularea de la 21:32

În runda anterioară, t01 nu putea citi jurnalul kernelului, iar t02 și t05 se opreau la instalarea APT cu eroare DNS. Runda de la 21:53 confirmă rezultatele de mai sus după următoarele modificări.

- **t01.** Executabilul gVisor instalat conține versiunile `4.19.0-gvisor` și `5.15.0-gvisor`, conforme cu [sursa gVisor](https://github.com/gvisor/gvisor/blob/master/pkg/sentry/kernel/version/version.go). Testul cere un container activ, `HostConfig.Runtime=runsc` și o versiune numerică terminată în `-gvisor` prin `uname -r`. Nu se acordă permisiuni de citire a jurnalului kernelului.
- **t02.** Pentru a măsura persistența chiar și fără internet, proba construiește un pachet Debian mic în invitat, îl instalează cu APT și șterge arhiva. După repornire verifică același ID, o oră nouă de pornire, versiunea și starea dpkg, conținutul instalat și fișiere martor în sys și home.
- **DNS și t05.** O cauză probabilă este diferența dintre [DNS intern Docker](https://docs.docker.com/engine/network/#dns-services) și [loopback-ul gVisor](https://github.com/github/gh-aw-firewall/blob/main/docs/gvisor-integration.md#the-netstack-dns-problem-and-the-fix). Raportul vechi nu arată ce server folosea invitatul. Gazda a oferit două adrese IPv4 eligibile. După pornire și verificarea politicii, scriptul înlocuiește doar configurația cu resolver unic `127.0.0.11` sau propria configurație rămasă nemodificată. Nu adaugă montări. t05 păstrează instalarea online reală a pachetului `hello` și verifică distinct rezolvarea numelui arhivei Ubuntu. Vezi [configurarea DNS](README.md#dns-în-containerele-runsc).

## Corecții după prima rulare

- **sudo.** Configurația inițială conținea doar `--overlay2=none`. Testul separat a raportat că sudo nu ajunge la UID 0. [Opțiunea runsc pentru SUID](https://github.com/gvisor/gvisor/blob/master/runsc/config/flags.go) este dezactivată implicit. Configurarea cere acum și `--allow-suid=true`. Scripturile compară ambele opțiuni cu cele raportate de daemon. Schimbarea privește toate containerele lansate cu intrarea `runsc` pe această gazdă. Runtime-ul implicit rămâne `runc`. Nu se modifică opțiunile de montare ale gazdei pentru sudo.
- **Python și pip.** Comanda veche putea raporta cheia absentă deoarece interoga alt fișier. Am reprodus local diferența cu un fișier de test. Suita verifică separat importurile Python și [configurația globală pip](https://pip.pypa.io/en/stable/cli/pip_config/).
- **Memorie în t04.** În cgroup-ul testului, la 524 276 KiB din 524 288 KiB, kernelul raporta 256 MiB în curs de scriere și încă 233,6 MiB de pagini modificate. Stiva indica `loop15` și scrieri bufferizate în ext4. Testele sincronizează datele la fiecare 4 MiB. În modul dev, un ajutor systemd încearcă [I/O direct](https://man7.org/linux/man-pages/man8/losetup.8.html) pe fișierul rar verificat. Limitele de RAM și disc rămân identice. Oprirea prin OOM este în continuare eșec la testele de disc.
- **Procese.** Proba acceptă `EAGAIN` sau `ENOMEM` doar dacă [contorul de refuzuri PID](https://docs.kernel.org/admin-guide/cgroup-v2.html) a crescut, numărul de copii e sub limită și nu s-a înregistrat o ucidere OOM în acea probă. Raportul include contoarele și codul exec. Testul separat de memorie rămâne obligatoriu.
- **Diagnostic.** Raportul identifică pasul și clasifică erorile fără să copieze text arbitrar din invitat. `docker logs` este indisponibil prin configurarea intenționată `--log-driver=none`.

## Verificări locale după corecții

| Verificare | Stare | Detalii |
|---|---|---|
| Preflight | ran: passed | Inventar efectuat. CLI Docker 29.10.2, runsc, XFS cu prjquota, xfs_quota, xfs_io, mkfs.xfs, jq și ShellCheck disponibile. API-ul Docker refuză accesul. NoNewPrivs blochează sudo. |
| `bash -n` și `shellcheck -x` | ran: passed | Sintaxa celor 20 de scripturi shell și a fișierului de mediu, ShellCheck pe scripturi. |
| `test_offline.py` | ran: passed | 21/21, inclusiv respingerea kernelurilor obișnuite, construirea și simularea APT a pachetului local, validarea și păstrarea DNS, eșecurile DNS și APT independente. |
| `runsc --overlay2=none --allow-suid=true flags` | ran: passed | Versiunea instalată acceptă ambele opțiuni. |
| `dockerd --validate` | ran: passed | Configurație temporară cu driverul și data-root existente. |
| `systemd-analyze verify` | ran: failed | Sandboxul interzice opțiunile de socket necesare instrumentului. Preflight pe laptop a confirmat ulterior I/O direct activ. |
| Teste Node existente | ran: passed | Suitele build-diagnostics și workspace-tab-order, la implementarea inițială. |
| Build bază și final | ran: passed | Pe laptop înainte de corecții. Imaginea a rămas aceeași. |

## Reproducerea verificării pe laptopul configurat

Verificarea pe laptop s-a încheiat. Pentru o rulare ulterioară pe aceeași configurație sunt suficiente comenzile de mai jos. Este necesar internet pentru t05. Fiecare rulare completă înlocuiește `RESULTS.md`. Salvează o copie înainte de a repeta suita dacă dorești să păstrezi și rezultatul anterior.

```bash
cd /home/teodor/EduCode
sudo ./infra/verify/run-all.sh
cat infra/verify/RESULTS.md
```

## To verify

1. **Ubuntu Server.** Repetă t01–t08 pe dispozitivul XFS dedicat. Persistența rootfs la stop/start, `--storage-opt size` cu runsc, creșterea live a cotei home și DNS au fost confirmate pe laptop. Rularea nu a testat recuperarea după o oprire necontrolată a gazdei.
2. **ID-uri de proiect.** Cele 20 de proiecte din t07 au avut ID-uri distincte. Verifică și alocarea după repornirea daemonului și după cicluri repetate de creare și ștergere la scară mai mare.
3. **Compatibilitate CTF.** Repetă matricea pe server și consemnează limitările instrumentelor. Păstrează politica de izolare.
4. **Înainte de accesul elevilor.** t01 și t08 sunt verificări de laborator. Validarea independentă a izolării, filtrarea de ieșire, criptarea și separarea serviciului Docker rămân cerințe pentru etapele următoare.

## Instalare de la zero pe un alt laptop

**Atenție la schimbarea depozitului Docker.** Imaginile și containerele vechi rămân în `/var/lib/docker` sau depozitul anterior, inclusiv `/var/lib/containerd` unde este cazul. Nu vor mai fi vizibile după schimbare. Oprește controlat containerele active înainte de `--apply`. Rulează comenzile pe rând și oprește-te la erori. Dacă suita eșuează, citește rezultatele și trimite fișierul pentru diagnostic.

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

[README.md](README.md) include operațiile de zi cu zi, ajustările pentru server și revenirea la depozitul anterior. Valorile **PLACEHOLDER** sunt 256 MiB / 2 GiB / 8 GiB pentru home și 512 MiB fix pentru sys. Fișierul rar implicit are capacitatea logică de 32 GiB. Eticheta Docker `educode.plan` rămâne cea de la creare. Planul activ este raportat din metadatele protejate, cu citirea cotei XFS după modificare.

## Inventarul modificărilor

| Stare | Fișiere |
|---|---|
| Modificate | `docker/Dockerfile`, `docker/CONTAINERS.md` |
| Noi · imagine și integrare | `docker/Dockerfile.base`, `docker/INTEGRARE.md` |
| Noi · configurare în `infra/` | `preflight.sh`, `educode.env`, `plans.conf`, `setup-common.sh`, `setup-gvisor.sh`, `setup-storage.sh`, `loop-io.sh` |
| Noi · operații în `infra/` | `student.py`, `student-create.sh`, `student-set-plan.sh`, `student-usage.sh`, `student-start.sh`, `student-stop.sh`, `student-delete.sh` |
| Noi · verificări în `infra/verify/` | `checks.py`, `test_offline.py`, `run-all.sh`, `t01-gvisor.sh`, `t02-persistence.sh`, `t03-sys-quota.sh`, `t04-home-quota.sh`, `t05-compat.sh`, `t06-limits.sh`, `t07-sparse.sh`, `t08-isolation-smoke.sh` |
| Noi · documentație | `infra/README.md`, `infra/REPORT-STAGE1.md` |

Directorul `.git` al proiectului este montat doar pentru citire în sesiunea de lucru. Modificările sunt în directorul de lucru. Arhiva `EduCode-Stage1.bundle`, cu baza `dd6b788`, conține 15 commituri, inclusiv raportul final. Fișierul generat `infra/verify/RESULTS.md` și fișierele locale neversionate preexistente, inclusiv `docs/PLAN.md`, rămân în afara arhivei. Pentru a importa istoricul fără modificarea fișierelor curente, rulează din rădăcina proiectului pe laptop.

```bash
git bundle verify ./EduCode-Stage1.bundle
git fetch ./EduCode-Stage1.bundle refs/heads/stage1:refs/heads/educode-stage1
git log --oneline dd6b788..educode-stage1
```

Backendul și frontendul au rămas neschimbate. Filtrarea de ieșire, criptarea, serviciul Docker separat și oprirea la inactivitate rămân în afara etapei. Cotele configurate limitează spațiul în octeți. Pentru sarcina 06 mai trebuie limite și probe pentru numărul de inode. Vezi [INTEGRARE.md](../docker/INTEGRARE.md).

## Supliment · sarcina 06 · R3 · cote de inode

Rezultatul istoric de 8/8 de mai sus precedă această modificare. Pe ramura `inode-quotas`, pornită din `stage1` la `f47a379`, infrastructura aplică limite de spațiu și inode pentru home și pentru proiectul XFS al stratului inscriptibil. Valorile **PLACEHOLDER** sunt 50 000, 500 000 și 2 000 000 de inode pentru home și 200 000 pentru sys. Configurația daemonului, imaginea, structura stocării și aplicația web au rămas neschimbate.

Pornirea cere ambele proiecte înregistrate și cote confirmate în XFS, cu `isoft` și `ihard` egale și pozitive. Stările vechi fără aceste metadate nu se migrează automat. Schimbarea planului păstrează sys și salvează atomic ambele limite home solicitate înainte de aplicare. După o întrerupere, repetarea comenzii verifică din nou consumul. Raportarea JSON include `used_inodes` și `limit_inodes` în ambele spații.

| Verificare pentru versiunea cu inode | Stare | Detalii |
|---|---|---|
| Preflight | ran: passed | Inventar local. CLI Docker, runsc, XFS cu prjquota, I/O direct și xfsprogs disponibile. API-ul Docker refuză accesul, montarea este doar pentru citire și NoNewPrivs este activ. |
| `bash -n` și `shellcheck -x` | ran: passed | 21 de scripturi shell, plus verificarea sintaxei pentru `educode.env`. |
| `python3 -IB infra/verify/test_offline.py -v` | ran: passed | 34/34, inclusiv cele 21 de teste anterioare. Rapoarte numerice, limite lipsă sau modificate, coliziuni, consum peste noua cotă, reluare înainte și după scrierea XFS, răspunsuri JSON și probă limitată. |
| t09 și suita cu `--dry-run` | ran: passed | Selecția individuală și înregistrarea o singură dată în lista celor nouă teste. |
| t01–t08 cu noile cote | ran: passed | Pe laptop, inclusiv persistența după stop/start, ambele cote de spațiu și cele 20 de proiecte distincte din t07. |
| t09-inode-quota | ran: passed | Pe laptop, separat și în suita completă. Ambele rulări au dat aceleași măsurători. |

### Verificarea cotelor pe laptop

**15 decembrie 2026, 22:54:43 EET · Kubuntu · 9/9 teste trecute.** Verificarea pe laptop la revizia `58f1cc4` confirmă criteriul de acceptare pentru sarcina 06 în infrastructura de laborator. Suma SHA-256 a [raportului generat](verify/RESULTS.md) din această rulare este `7fb61a39a845dc0193432b40b56ec728246141df25fbe7a58b6913e769cf29e4`.

| Probă | Consum de spațiu la refuz | Inode folosite / limită | Eroare |
|---|---:|---:|---|
| t03 · sys | 536 813 568 / 536 870 912 B | — | ENOSPC |
| t04 · home | 268 435 456 / 268 435 456 B | — | ENOSPC |
| t09 · home | 520 192 / 268 435 456 B | 128 / 128 | ENOSPC |
| t09 · sys | 1 032 192 / 536 870 912 B | 256 / 256 | ENOSPC |

În toate cele patru probe de cotă, containerul a rămas activ fără OOM. În t09, limita temporară de inode a fost atinsă cu spațiu disponibil în ambele proiecte. Fișierele create în `/var/lib` prin runsc au fost contabilizate în proiectul XFS al `UpperDir`. După fiecare refuz, al doilea elev a creat un fișier în spațiul corespunzător și a executat comanda de control.

După creșterea limitei home de la 128 la 512 inode, primul elev a putut crea din nou un fișier. ID-ul containerului, ora de pornire și cotele sys au rămas neschimbate. În t05 au rămas cele două avertismente opționale pentru `nmap SYN` și `tcpdump (lo)`.

Testele offline simulează întreruperea schimbării planului. Scrierile concurente în timpul reducerii, recuperarea după o oprire necontrolată a gazdei și verificarea pe Ubuntu Server rămân de testat separat.

## Supliment · sarcina 05 · R2 · trafic de ieșire

Baza este `inode-quotas` la `82f5a8b`. Rezultatul anterior de 9/9 aparține acelei versiuni. **Nu există încă o rulare pe laptop a filtrului sau a suitei de zece teste.** [Instrucțiunile de verificare și revenire](README.md#filtrarea-traficului-de-ieșire--sarcina-05) sunt pentru o gazdă de laborator, fără elevi sau date reale.

Implementarea folosește un tabel nftables separat și apartenența explicită a bridge-urilor Docker. Verifică traficul înainte de DNAT, spre gazdă și la redirecționare. Refuză IPv6 și permite pentru IPv4 doar excepțiile DNS și seturile de IP-uri și porturi pentru sursele de pachete. Serviciul systemd restaurează tabelul înainte de Docker și actualizează periodic seturile cu expirare. Scripturile înscriu și retrag rețelele și verifică politica la pornire. Imaginea, daemonul Docker, stocarea, formatul JSON, backendul și frontendul au rămas neschimbate.

| Verificare pentru versiunea cu filtru | Stare | Observații |
|---|---|---|
| Inventar local | ran: passed | CLI Docker, runsc, nft, ip, dig, systemctl și ShellCheck prezente. API-ul Docker refuză accesul, XFS este montat doar pentru citire, iar socketul Netlink este blocat. |
| `bash -n` și `shellcheck -x` | ran: passed | 23 de scripturi shell, plus verificarea sintaxei pentru `educode.env`. |
| `python3 -IB infra/verify/test_offline.py -v` | ran: passed | 50/50, inclusiv cele 34 de teste anterioare. Configurații invalide, generare de reguli, schimbarea adreselor, apartenența bridge-urilor, pornire, simulare, instalare întreruptă, resurse străine, revenire și curățare. Docker, nftables, DNS extern și systemd sunt simulate în aceste teste. |
| Simulare neprivilegiată și selecție t10 | ran: passed | Previzualizare implicită și explicită. t10 apare o singură dată în fiecare selecție. |
| `systemd-analyze verify` | ran: failed | Mediul restricționează opțiunile de socket cerute de instrument. Validarea unității pe laptop rămâne necesară. |
| Simularea cu sudo, `nft --check`, aplicarea și revenirea pe gazdă | not run | Nicio regulă sau unitate nu a fost instalată aici. |
| t10 individual și suita t01–t10 | not run | Lipsesc probele reale pentru gazdă, vecin, LAN, metadata, alte rețele, multicast, internet, IPv6, DNS, APT și pip. |
| Restart Docker, reboot, conexiuni ale gazdei și containere independente | not run | Verifică separat persistența, SSH și traficul din afara rețelelor elevilor. |

t10 cere doi elevi noi, repetă probele pentru amândoi și reia verificarea primului după stop/start. Un port închis sau o eroare Docker nu constituie dovadă de filtrare. Se cer contoare nft, iar lipsa unei rute sau stive IPv6 este raportată distinct. Raportul istoric local `infra/verify/RESULTS.md` nu a fost regenerat sau versionat.

**Limite.** Trebuie confirmată trecerea traficului runsc prin bridge-ul verificat. Seturile pe IP și port nu diferențiază domeniile de pe o adresă comună, iar DNS aprobat nu limitează conținutul întrebărilor. Configurația surselor rămâne **PLACEHOLDER**. Acceptarea R2, validarea independentă a izolării, criptarea și testele pe server rămân deschise.

### Verificarea filtrului pe laptop

**16 decembrie 2026, 19:58:56 EET · Kubuntu · 9/10 la `1a9c822`.** Rezultatele provin din jurnalul operatorului și din raportul local al suitei, cu SHA-256 `788a7adf42933f51314b0e4bf644d3abb54fbb60d2b52a5cfc22d1b44420025b`. Simularea privilegiată, instalarea și pornirea serviciului au reușit. Preflight a confirmat un bridge existent, două adrese DNS, 12 adrese APT și patru pentru pip.

- t01–t09 au trecut. În t05 au rămas avertismentele opționale pentru nmap SYN și tcpdump pe loopback.
- t10 a eșuat separat și în suită, la aceeași probă. Filtrul era activ înainte de înscrierea celor două rețele noi. Pentru primul elev, testul a raportat 19 refuzuri cu creșterea contoarelor, 10 probe IPv6 fără rută sau stivă și succes la DNS, actualizare APT, instalarea `hello` și descărcarea `idna` prin pip.
- La proba celui de-al doilea elev spre primul, conexiunea a expirat fără o creștere observată a contorului EduCode. Nu s-a observat o conexiune reușită. Nu se poate atribui refuzul unei reguli exacte din acest raport. Restul probelor celui de-al doilea elev și etapa după stop/start nu au fost atinse.

**Diagnostic și corecție.** [Docker poate refuza accesul direct](https://docs.docker.com/engine/network/firewall-iptables/#add-iptables-policies-before-dockers-rules) în PREROUTING la [prioritatea raw −300](https://github.com/torvalds/linux/blob/master/include/uapi/linux/netfilter_ipv4.h), înainte de regula generală EduCode de la −150. Este o explicație probabilă. În plus, suma contoarelor de refuz putea crește din alte motive, inclusiv în prima direcție. Lanțul nou `protect_peers` filtrează la −310 numai traficul IPv4 unicast dintre bridge-uri înscrise. t10 cere creșterea contorului său și timeout în fiecare direcție. Verificarea refuză versiunea anterioară a politicii chiar dacă amprenta ei corespunde instalării vechi.

| Verificări după corecție | Stare |
|---|---|
| `bash -n`, `shellcheck -x`, simulările neprivilegiate | ran: passed |
| `python3 -IB infra/verify/test_offline.py -v` | ran: passed · 54/54, inclusiv creșterea unui contor fără legătură cu vecinul și politica veche |
| Reinstalare, verificare nft cu sudo, t10 separat și t01–t10 pe laptop | not run |
| Restart Docker, reboot, revenire de urgență și verificări separate pentru traficul gazdei | not run |

Pentru [retestare](README.md#actualizare-și-verificare-pe-laptop), oprește elevii și reinstalează filtrul. Acceptarea R2 rămâne deschisă.

### Retestarea filtrului pe Kubuntu

**16 decembrie 2026, 20:52:02 EET · 10/10 la `f2b1b01`.** t10 a trecut separat la 20:46:56 EET și apoi în suita completă. Secțiunile t10 din jurnalul operatorului sunt identice. Raportul complet corespunde fișierului local `infra/verify/RESULTS.md`, cu SHA-256 `8de41432c8fdb735041d487e664eee2aa995c617623239bdfa15990fc1143e0a`. Fișierul generat rămâne în afara Git.

Cu elevii opriți, operatorul a eliminat instalarea anterioară, a verificat noua configurație prin simularea cu sudo și a aplicat-o. Preflight a raportat un bridge existent, două adrese DNS, 12 adrese APT și patru adrese pip. Pe gazdă, nftables a afișat lanțul `protect_peers` la prioritatea `raw - 10` (−310). Ambele rulări au confirmat că filtrul era activ înainte de crearea celor doi elevi temporari.

| Etapă t10, în fiecare rulare | Refuz spre vecin în `protect_peers` | Alte refuzuri cu contor nft | Probe IPv6 fără rută sau stivă | DNS, APT și pip |
|---|---|---:|---:|---|
| Primul elev spre al doilea | confirmat | 18 | 10 | reușite |
| Al doilea elev spre primul | confirmat | 18 | 10 | reușite |
| Primul elev după stop/start | confirmat | 18 | 10 | reușite |

Celelalte refuzuri au acoperit adrese ale gazdei, gateway, LAN, altă rețea Docker, RFC1918, link-local, metadata, multicast, internet neaprobat și DNS în afara excepțiilor. În fiecare etapă au reușit rezolvarea DNS aprobată, actualizarea APT, instalarea pachetului `hello` și descărcarea `idna` prin pip. t01–t09 au trecut, cu avertismentele opționale `nmap SYN` și `tcpdump (lo)` în t05.

**Concluzie pentru sarcina 05 · R2.** Criteriul cu doi elevi a trecut pe această configurație de laborator. IPv6 a fost inaccesibil în invitat. Lipsa unei rute sau stive nu demonstrează trecerea unui pachet IPv6 prin regula de refuz a gazdei. Rezultatul privește scripturile de laborator și sursele testate. Limitele privind adresele CDN partajate și conținutul întrebărilor DNS rămân valabile.

**Neverificate în această rundă.** Persistența după repornirea Docker și a gazdei, conectivitatea separată a gazdei, SSH și a containerelor independente, revenirea completă după eliminarea versiunii corectate și validarea pe Ubuntu Server. Vezi [verificările suplimentare](README.md#diagnostic-și-verificări-suplimentare).
