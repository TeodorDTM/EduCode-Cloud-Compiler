# Instalare 07 · Kubuntu și Ubuntu Server

**Numai operatorul, într-o fereastră de mentenanță.** Scripturile reale nu au fost executate de agent. Consultă [modelul de amenințări](THREAT-07.md) și [procedurile de recuperare](STORAGE-07.md). Oprește-te la primul refuz. Nu încerca repetat formatarea. Nicio comandă nu autorizează utilizarea cu elevi reali.

## Pregătirea comună

Gazdă dedicată, nativă, systemd și Docker Engine rootful cu serviciul containerd standard din Ubuntu. Sunt necesare /run tmpfs, comenzi din pachete de încredere, Node 22, Python 3.11+, GNU tar și GnuPG 2.4 cu OCB. Verifică local unitățile, inclusiv suprascrierile, și proprietarii directoarelor părinte. Nu aplica peste daemonul altei persoane sau un containerd cu argumente personalizate. Serviciile depind toate de acest volum. Docker și celelalte proiecte ale gazdei vor fi indisponibile cât timp volumul este închis. Pune deoparte separat configurația instalată și orice date vechi. Verifică spațiul fizic și memoria liberă.

Pe Kubuntu presupunem starea descrisă în [03](DEPLOY-03.md), fără conturi reale, XFS din /srv/educode.xfs încă montat, t11 trecut, egress 05 activ fără elevi în execuție și unitățile instalate în /opt/educode. Docker trebuie să nu mai aibă containere pornite. Serverul nou urmează secțiunea separată de mai jos.

```bash
cd /home/teodor/EduCode
sudo apt-get install cryptsetup-bin dmsetup xfsprogs util-linux gpg tar rsync jq
npm run build:manager
npm test
npm run test:loopback
git status --short
./infra/preflight.sh
./infra/verify/storage-install.sh
./infra/setup-storage.sh create --dev
./infra/setup-storage.sh migrate
./infra/verify/storage-lab.sh plain
sudo ./infra/verify/storage-lab.sh plain --apply
sudo docker --context default ps
free -h
df -h /srv /srv/educode
```

Dacă există containere active, oprește-le controlat înainte de continuare. Nu porni scripturile de migrare pe un sistem care scrie în fișierele sursă. Dacă vechiul laborator are alt fstab, alt proprietar sau dispozitive conectate la bridge-urile elevilor, conservă sursa și investighează local.

### Profilul gazdei dedicate

Comenzile următoare schimbă global jurnalizarea, swapul și tratarea dumpurilor. Prima aplicare presupune destinații de configurare libere. Nu suprascrie configurații proprii. `swapoff` poate epuiza RAM pe o mașină încărcată. Nu continua fără suficientă memorie. Pentru laborator repetă dezactivarea swapului și a hibernării după fiecare reboot. Pentru server elimină activarea swapului prin configurarea proprie și maschează persistent țintele de hibernare. Nu șterge partiții sau fișiere de swap. Oprește kdump, agenții de captură, rsyslog și orice colector care ar persista date din journald în clar înaintea probelor. Controlează și jurnalizarea sesiunilor administrative.

```bash
sudo systemctl stop educode-web.service educode-{manager,verify}.{socket,service}
sudo systemctl stop docker.socket docker.service containerd.service educode-egress.service
sudo swapoff --all
sudo systemctl mask --runtime hibernate.target hybrid-sleep.target suspend-then-hibernate.target
sudo install -D -m 0644 infra/educode-core.conf /etc/sysctl.d/99-educode-core.conf
sudo sysctl -p /etc/sysctl.d/99-educode-core.conf
sudo install -D -m 0644 infra/educode-volatile.conf /etc/systemd/journald.conf.d/99-educode-volatile.conf
sudo systemctl restart systemd-journald
cat /proc/swaps /proc/sys/kernel/core_pattern
```

Sunt așteptate doar antetul listei de swap și `|/bin/false`. Verifică politica efectivă cu `systemd-analyze cat-config systemd/journald.conf`. Faptul că procesul web nu poate scrie loguri nu protejează jurnalizarea unui proxy sau a gazdei.

## Kubuntu · trecerea de pe vechiul loop

Introdu confirmările tastate exact cum apar, doar după ce verifici ținta. Cryptsetup cere parola la formatare și la deblocare. Pentru antet și seturile de backup folosește o parolă separată de cea LUKS. Generează în managerul tău de parole 48 de caractere aleatorii din litere și cifre, salvează parola înainte de prima copie și păstrează o copie de recuperare offline, separată de server și de arhive. Introdu parola numai la promptul ascuns. La header și backup o introduci de două ori, la restore-test o singură dată. Nu folosi sudo -S, pipe-uri cu parole sau înregistrări ale terminalului.

```bash
sudo ./infra/verify/storage-lab.sh retire --apply &&
sudo ./infra/verify/storage-install.sh --apply &&
sudo ./infra/verify/storage-lab.sh provision --apply &&
sudo ./infra/setup-storage.sh health &&
sudo /usr/bin/python3 -IB /opt/educode/infra/storage.py
```

Dacă provision a fost întrerupt, urmează [reluarea după prima montare](#reluarea-după-prima-montare). Continuă de aici numai după verificarea instalării și dacă migrarea nu a creat deja directorul legacy.

```bash
sudo ./infra/setup-storage.sh migrate --apply &&
sudo ./infra/verify/storage-lab.sh web --apply &&
sudo ./infra/verify/storage-lab.sh diagnose-egress &&
sudo ./infra/verify/storage-lab.sh egress --apply
```

După transferul verificat, salvează antetul protejat.

```bash
sudo /usr/bin/python3 -IB infra/backup.py header --apply
```

- **retire** acceptă exact vechea intrare de laborator, verifică refuzul XFS simplu, face copie timestamped a fstab, demontează, comentează intrarea și închide accesul la directorul gol prin mod 000. Nu șterge imaginea. Pentru o imagine legacy lipsă nu simula această probă ca trecută.
- **storage-install** instalează diferențele peste codul 03 oprit. Combină configurarea Docker prin jq, validează cu dockerd și păstrează copii datate ale fișierelor de configurare Docker și containerd modificate. Înlocuiește vechiul drop-in educode.conf. Nu repornește daemonii. Nu acorda drepturi de scriere serviciilor asupra instalării.
- **provision** creează exclusiv fișierul nou, verifică lipsa semnăturilor, montărilor și dependențelor înainte de fiecare formatare și montează. Numele de dispozitiv, registrul, antetul și suportul trebuie să corespundă la refolosire. Nu folosi fstab sau crypttab pentru această cale. Dacă apare o întrerupere înainte de salvarea registrului, un fișier sau LV deja creat blochează o nouă formatare. Păstrează-l și verifică manual identitatea, antetul și XFS înainte de recuperare.
- **migrate** montează vechea imagine numai pentru citire cu norecovery, nosuid, nodev și noexec. Copiază arborele vechi, inclusiv Docker, și /opt/educode/data dacă există, în `recovery/legacy/{xfs,web}`. Din [sarcina 04](THREAT-04.md), migrarea copiază numai datele acceptate în carantină și compară din nou arborele prin SHA-256. Omite tipurile speciale și nu reproduce privilegiile originale. Refuză suprapunerea. Nu activează automat datele copiate, nu reface ID-urile de proiect XFS și nu șterge sursa. Vechiul XFS trebuie demontat curat. Pentru date utile, înainte de activare, urmează [recuperarea în carantină](STORAGE-07.md), verifică proprietarii, integritatea SQLite, legăturile, imaginile, proiectele și cotele. Laboratorul pornește cu o bază nouă. Nu reutiliza cheile aplicației vechi. Datele istorice rămân expuse în vechile imagini, jurnale și copii de pe ext4 până la retragerea controlată a suportului.
- **web** creează exclusiv o configurație sintetică root 0600 pe XFS, cu secret JWT nou și origine HTTPS localhost. **egress** transferă politica 05 verificată fără să șteargă tabelul nft sau fișierele anterioare. Păstrează semnătura și toate bridge-urile protejate. Pentru rețele vechi vezi [transferul filtrului](#transferul-filtrului). Un tabel absent, modificat sau cu o listă diferită oprește transferul.
- **header** publică numai antetul criptat după o comparație SHA-256. Exportă-l acum pe suport separat conform [procedurii de backup](STORAGE-07.md). Păstrează registrul UUID separat pentru recuperare.

Construiește imaginile în depozitul nou. Verifică profilul runsc cu DirectFS dezactivat și filtrul înaintea probei care creează un elev temporar. Proba grow folosește ținta fixă de 33 GiB pentru imaginea de laborator de 32 GiB. La întrerupere între fișier, loop, LUKS2 și XFS, reia aceeași țintă. Alte dimensiuni folosesc comanda administrativă cu țintă explicită. Pentru ambele, cryptsetup cere parola LUKS de la provision.

```bash
sudo systemctl start containerd.service docker.service &&
sudo ./infra/setup-egress.sh --apply &&
sudo docker --context default build -f docker/Dockerfile.base -t eccc-student-base:24.04 . &&
sudo docker --context default build -f docker/Dockerfile -t eccc-student-env . &&
sudo ./infra/preflight.sh
```

Oprește-te la orice avertisment de stocare, egress, Docker sau runsc. Preflight este informativ. După verificarea rezultatelor, confirmă parola LUKS fără demontare. Dacă verificarea sau resize refuză parola, lasă volumul deschis și urmează [procedura de salvare](STORAGE-07.md#salvare-cu-volumul-deschis).

```bash
sudo ./infra/verify/storage-lab.sh check-unlock --apply &&
sudo ./infra/verify/storage-lab.sh grow --apply &&
sudo systemctl stop docker.socket docker.service containerd.service educode-egress.service &&
sudo ./infra/verify/storage-lab.sh backup --apply &&
sudo ./infra/setup-storage.sh health
```

Exportă setul publicat și testează și copia externă înainte de utilizare reală. Proba lock cere mai întâi parola volumului prin test-passphrase. La refuz se oprește înainte de demontare. La succes verifică unitățile instalate, închide volumul, încearcă să pornească serviciile și cere refuz. Introdu din nou parola LUKS pentru redeschidere. Așteaptă ca webul să fie activ înainte de proba de acces.

```bash
sudo ./infra/verify/storage-lab.sh lock --apply &&
sudo systemctl start educode-egress.service containerd.service docker.service &&
sudo ./infra/setup-egress.sh --apply &&
sudo systemctl start educode-verify.socket educode-manager.socket educode-web.service &&
sudo ./infra/verify/manager-access.sh --apply &&
sudo ./infra/verify/manager-flow.sh --apply
```

### Reluarea după prima montare

Pe Kubuntu la 21 decembrie 2026, operatorul a confirmat refuzul XFS simplu, păstrarea imaginii vechi și instalarea protecțiilor. Prima rulare de provision s-a oprit după înregistrarea UUID-ului și montarea XFS, înainte de crearea directoarelor. Raportul `xfs_quota -x -c 'state -p'` din xfsprogs 6.18 avea contabilizarea și aplicarea active, urmate de șase rânduri despre grație și avertismente. Parserul inițial a refuzat acel format. Cu verificatorul corectat, operatorul a confirmat diagnosticul, open, health cu LUKS2 activ, aes-xts-plain64 și AES-NI și controlul din /opt/educode. La această etapă last_backup era null.

Dacă întâlnești acest caz cu imaginea deja înregistrată și montată, păstrează ambele imagini și serviciile oprite. Nu repeta retire, instalarea completă sau provision. Din checkout-ul verificat rulează mai întâi diagnosticul fără scrieri. La refuz păstrează doar codul stage. Fără registru sau cu o altă eroare oprește-te pentru investigație. Nu recrea antetul sau sistemul de fișiere.

```bash
sudo ./infra/verify/storage-lab.sh diagnose &&
sudo ./infra/setup-storage.sh open --apply &&
sudo ./infra/setup-storage.sh health &&
sudo /usr/bin/python3 -IB infra/storage.py &&
sudo install -o root -g root -m 0644 infra/storage.py /opt/educode/infra/storage.py &&
sudo /usr/bin/python3 -IB /opt/educode/infra/storage.py &&
echo 'PASS · verificator instalat'
```

Open validează întâi montarea existentă și apoi completează directoarele. Verificarea pentru servicii include căile private și configurația daemonului. La succes revino la pasul migrate de mai sus. Nu relua o migrare întreruptă peste o destinație deja creată.

### Transferul filtrului

Pe Kubuntu migrarea în carantină și configurarea web au trecut. Prima probă egress a refuzat lista veche cu o rețea. Un `docker ps` gol confirmă doar că nu rulează containere. Diagnosticul a verificat că regulile și lista din kernel corespundeau, depozitul nou era gol și nu existau interfețe conectate la bridge-ul vechi. Operatorul a instalat verificatorul actualizat și a confirmat `PASS · politică egress pe LUKS2, reguli active`.

La o instalare întreruptă **după web și înainte de transfer**, folosește blocul următor cu Docker și serviciile aplicației oprite, din checkout-ul verificat. La o instalare nouă, storage-install a copiat deja codul potrivit. Nu repeta migrarea, nu șterge rețelele vechi și nu goli tabelul nft.

```bash
sudo ./infra/verify/storage-lab.sh diagnose-egress &&
sudo install -o root -g root -m 0644 infra/egress.py /opt/educode/infra/egress.py &&
sudo ./infra/verify/storage-lab.sh egress --apply
```

Dacă există rețele vechi, confirmarea `MOVE EGRESS KEEP N` trebuie să corespundă numărului raportat. După confirmare scriptul repetă verificările. În configurația criptată, legacy_networks păstrează vechile ID-uri în setul nft filtrat la restaurare și la fiecare actualizare. Numai lista networks din inventarul Docker nou permite verificarea unei rețele pentru pornirea unui elev. O coliziune de nume de bridge blochează operația. Lista istorică rămâne protejată până la retragerea controlată a vechiului depozit. Nu publica policy.json sau ieșirea brută din nft. După succes continuă cu antetul.

### Probe de creștere și recuperare pe Kubuntu

La 21 decembrie 2026 operatorul a confirmat antetul criptat, pornirea Docker cu overlay2 în /srv/educode/docker și construirea ambelor imagini. Preflight a raportat maparea activă, aes-xts-plain64, XFS cu prjquota, runsc cu DirectFS dezactivat și filtrul activ.

Proba de creștere s-a oprit la autentificarea pentru resize după ce fișierul și dispozitivul loop ajunseseră la 33 GiB. XFS nu fusese încă extins. Verificarea separată a parolei a refuzat deblocarea de probă. Cu volumul încă montat și serviciile oprite, operatorul a confirmat `PASS · backup`, `PASS · tamper`, `PASS · restore-test` și prezența mărcii last_backup. Exportul GPG verificat lângă imaginea loop a trecut și el. Această probă verifică restaurarea în carantină pe volumul deschis. Exportul este pe același disc și nu înlocuiește proba pe suport separat. Recuperarea pe o gazdă separată rămâne de validat.

Pe 21 decembrie 2026 operatorul a confirmat și rezultatul `prepare` cu `ok` pentru imaginea de înlocuire de 32 GiB. Parola nouă a permis redeschiderea copiei. Verificarea cotelor și comparația în ambele sensuri au trecut cu serviciile oprite. Parola originală rămâne neconfirmată. După repornire, [activarea copiei verificate](REBOOT-07.md#după-reboot) și health au trecut pe Kubuntu. Maparea principală era activă, cu aes-xts-plain64 și AES-NI. Imediat după activare last_backup indica încă setul anterior. Operatorul a salvat apoi antetul noului volum și a confirmat backup, tamper, restore-test și exportul GPG local. Valoarea last_backup din health a corespuns noului export. Activarea este unică. La următoarea pornire folosește [deblocarea obișnuită](STORAGE-07.md#pornirea-obișnuită-pe-kubuntu).

Pe 22 decembrie, ora României, proba lock a verificat parola, a închis maparea și a confirmat refuzul pornirii pentru web, manager, verificator, socketurile EduCode, Docker și containerd. Directorul de sub montare a rămas gol, cu permisiuni 000. Parola nouă a redeschis volumul principal. Verificarea și health au trecut din nou.

După redeschidere, operatorul a pornit filtrul egress și Docker. Pe volumul de înlocuire, grow a extins fișierul loop la 33 GiB, maparea LUKS2 și XFS online. Schimbarea planului unui elev sintetic a mărit atât limita de octeți cât și cea de inode-uri pentru home. Limitele sys, ID-ul containerului și momentul pornirii au rămas identice. Scrierea de control a trecut. Health a raportat criptare activă și aceeași marcă de backup. Au trecut apoi [accesul și fluxul integrat al managerului](DEPLOY-03.md#fluxul-pe-luks2).

### Verificarea serviciilor cu dispozitive izolate

Pe Kubuntu verificarea din /opt/educode a trecut după pornirea Docker, dar vechiul ExecStartPre pentru web s-a oprit cu status 1. Pentru o instalare anterioară cu această problemă, păstrează volumul montat, webul și managerul oprite și ambele protecții PrivateDevices active. Instalează noile unități în mentenanță. Acestea rulează [verificarea de gazdă](STORAGE-07.md#dovada-folosită-la-fiecare-operație) separat și așteaptă succesul. La prima instalare aceste fișiere sunt incluse în storage-install.

```bash
sudo /usr/bin/python3 -IB /opt/educode/infra/storage.py &&
sudo systemctl stop educode-web.service educode-manager.socket educode-manager.service &&
sudo install -o root -g root -m 0644 infra/educode-{web,manager}.service /etc/systemd/system/ &&
sudo systemctl daemon-reload &&
sudo systemctl start educode-verify.socket educode-manager.socket educode-web.service &&
sudo ./infra/verify/manager-access.sh --apply &&
sudo ./infra/verify/manager-flow.sh --apply
```

Operatorul a confirmat pe Kubuntu pornirea și [toate probele de acces și de flux](DEPLOY-03.md#fluxul-pe-luks2) pe volumul deschis, inclusiv ștergerea resurselor sintetice. Dacă ExecStartPre refuză din nou pornirea, verifică local `sudo journalctl -b -t educode-storage-check -n 5 -o cat --no-pager` și comunică doar codul stage. Nu publica unitatea cu variabile de mediu, fișierul de configurare sau jurnalele brute.

### Rezultate așteptate pentru o instalare completă

```text
PASS · XFS pe loop simplu refuzat
PASS · imaginea veche păstrată, intrarea fstab dezactivată
PASS · protecții instalate, serviciile rămân oprite
PASS · loop EduCode, LUKS2 activ, aes-xts-plain64, XFS prjquota
PASS · configurație privată pe volumul criptat
PASS · politică egress pe LUKS2, reguli active
PASS · header
PASS · parola LUKS verificată, volumul rămâne deschis
PASS · XFS extins online, cote mărite fără repornire, sys păstrat
PASS · backup
PASS · tamper
PASS · restore-test
PASS · servicii refuzate la blocare, directorul gol
PASS · deblocare manuală, volum reverificat
```

La final sunt necesare și [liniile PASS din 03](DEPLOY-03.md#probe-manuale-pe-kubuntu). Pentru refuzuri folosește health, check și jurnalele filtrate. Confirmă local montarea prin findmnt, contabilizarea și aplicarea prin xfs_quota, starea, cifrul și unitățile de măsură prin cryptsetup status. Nu publica diagnosticele brute. Testele suplimentare înainte de pilot sunt t01–t11 pe volumul nou, o pornire obișnuită la rece cu imaginea de 33 GiB și verificarea proxy-ului și latența p50/p95 la deschidere, compilare și reluare comparativ cu gazda de referință. Salvează separat raportul vechi înainte de `sudo ./infra/verify/lab.sh --apply`, care îl rescrie.

## Ubuntu Server · instalare nouă

1. Instalează dependențele comune, LVM2, Docker Engine rootful, nftables, dnsutils și iproute2. Folosește o gazdă goală, cu un VG dedicat educode_vg provisionat separat de administrator și spațiu liber pentru un LV nou. Nu utiliza un LV existent. Pregătește [03](DEPLOY-03.md) până la instalarea codului și unităților, fără pornirea serviciilor. Pe daemonul gol rulează `./infra/setup-gvisor.sh --dry-run` și `sudo ./infra/setup-gvisor.sh --apply`. Confirmă runc implicit și cele trei opțiuni runsc. Nu crea elevi și nu construi imaginile încă.
2. Aplică profilul comun de mai sus. La prima oprire omite unitatea egress încă neinstalată. Verifică inclusiv politicile de jurnal și swap după reboot. Pentru exemplul de 128 GiB, după verificarea spațiului în VG

```bash
sudo ./infra/verify/storage-install.sh --apply
./infra/setup-storage.sh create --new-lv /dev/educode_vg/educode_data --size-gib 128
sudo ./infra/setup-storage.sh create --new-lv /dev/educode_vg/educode_data --size-gib 128 --apply
sudo ./infra/setup-storage.sh health
sudo python3 -IB infra/backup.py header --apply
sudo systemctl start containerd.service docker.service
sudo ./infra/setup-egress.sh --dry-run
sudo ./infra/setup-egress.sh --apply
```

3. Exportă antetul criptat. Furnizează prin mecanismul de secrete al operatorului `/srv/educode/private/web.env` root 0600 cu origine HTTPS exactă, JWT independent, SMTP și OAuth după caz. Nu introduce chei de volum sau de backup. Construiește ambele imagini cu comenzile de pe Kubuntu și verifică preflight. Reia backup, lock, deblocare, acces și fluxul managerului. Pentru testul de creștere pe LV folosește o țintă absolută mai mare cu setup-storage.sh grow și verifică t04/t09 înainte și după. Proba storage-lab grow este numai pentru loop.
4. Redeschiderea după fiecare boot se face [manual](STORAGE-07.md). Unitățile folosesc Requisite, After, PartOf, AssertPathIsMountPoint și [ExecStartPre](https://www.freedesktop.org/software/systemd/man/249/systemd.service.html) cu o verificare de gazdă privilegiată, instalată de root. Procesul web rămâne neprivilegiat. Oprește accesul direct la portul 3000 și interfețele administrative.

## Comportament la indisponibilitate

Cu web activ, verificarea refuzată întoarce răspunsul existent SANDBOX_UNVERIFIED, iar lipsa socketului întoarce MANAGER_UNAVAILABLE. Terminalul și Run folosesc tratarea existentă. Cu volumul complet închis, Express nu poate porni în siguranță. Include [fragmentul Nginx](../infra/educode-unavailable.nginx.conf) în serverul TLS dedicat pentru un răspuns JSON 503 la conexiune refuzată sau timeout. Configurează /run/educode-proxy în tmpfs prin tmpfiles.d cu proprietarul workerului și mod 0700. Păstrează upgrade-ul WebSocket și dezactivează orice suprascriere de cache, jurnal sau [buffering pe disc](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) în location. Validează nginx -t și testează separat HTTP și WebSocket în mentenanță. Fără un proxy activ nu există proces HTTP care să poată afișa mesajul cât timp SQLite este blocat. Nu promite reluarea unui flux pierdut după repornire.
