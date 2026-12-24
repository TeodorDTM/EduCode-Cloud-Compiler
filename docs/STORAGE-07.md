# Sarcina 07 · stocare, chei și recuperare

[Model de amenințări](THREAT-07.md) · [Pași Kubuntu și Ubuntu Server](DEPLOY-07.md) · [Poarta 01](SANDBOX-01.md) · [Managerul 03](MANAGER-03.md)

**Stare la 22 decembrie 2026.** Verificări offline cu dispozitive simulate și recuperare reală GnuPG în directoare temporare sintetice. Pe Kubuntu operatorul a confirmat refuzul vechiului loop simplu, verificarea LUKS2 cu XFS, redeschiderea volumului montat și controlul instalat pentru servicii. Vezi [raportul și pașii de reluare](DEPLOY-07.md#reluarea-după-prima-montare). Au trecut și antetul GPG, backupul, refuzul alterării, restaurarea, exportul local și [fluxul integrat 03](DEPLOY-03.md#fluxul-pe-luks2). Autentificarea LUKS pentru creștere a fost refuzată pe original. Operatorul a redeschis și verificat o copie LUKS2 cu parolă nouă și a confirmat [activarea după reboot](REBOOT-07.md#după-reboot). Au trecut și backupul cu noul antet, refuzul serviciilor cât timp volumul era închis și deblocarea manuală. Pe 22 decembrie operatorul a confirmat și [extinderea la 33 GiB, schimbarea planului fără restart și fluxul 03](DEPLOY-07.md#probe-de-creștere-și-recuperare-pe-kubuntu). Rămân restaurarea independentă, testele complete de izolare, proxy-ul, măsurarea latenței și validarea pe Ubuntu Server. Niciun rezultat anterior pentru XFS simplu nu dovedește funcționarea pe volumul nou.

## Un singur volum pentru date

Pe Kubuntu, ext4 poate rămâne necriptat. Imaginea rară cu dimensiune inițială de 32 GiB `/srv/educode-vault/data.luks` este root 0600 într-un director 0700. Ordinea este fișier → loop cu I/O direct → LUKS2 → `/dev/mapper/educode-data` → XFS cu `prjquota` la `/srv/educode`. Pe server înlocuim fișierul și loop cu un LV **nou**, exclusiv `/dev/educode_vg/educode_data`. VG-ul dedicat trebuie să existe deja. Evităm un argument generic pentru disc sau partiție. Aceeași stivă deasupra LUKS permite creștere online și păstrează proiectele și limitele de inode și octeți din 06. Cotele rămân limite, fără rezervări per elev.

| Subdirector pe XFS | Conținut și acces |
|---|---|
| `students` | Director root 0700, contor, stare, proiecte, cloud, uploaduri și home. Doar home propriu intră în invitat. UID-ul web nu are acces. |
| `docker` | Întregul data-root overlay2, imagini, diff-uri persistente, eventuale snapshoturi istorice deja importate, configurarea containerelor și rețelelor. `containerd-snapshotter=false`, fără live-restore. Migrarea istorică din backend rămâne blocată. |
| `containerd`, `runtime-tmp` | Rădăcina persistentă a daemonului separat și temporarele daemonilor. Starea de rulare și socketurile rămân în /run pe tmpfs. |
| `private` | Director root 0700 pentru web.env. Numai systemd citește fișierul pentru serviciul web. Secretele aplicației se regenerează separat la recuperare și nu intră în arhivele de date. |
| `manager-intents` | 0700 educode-manager. [Intenții de publicare](FILES-1011.md#reluarea-curățării) 0600, fără text. Excluse din arhiva platformei. Cere reconciliere completă înainte de backup. La actualizare aplică [procedura 10–11](RESULTS-1011.md) înainte de repornirea serviciilor. |
| `web` | 0700 educode-web. SQLite, WAL, SHM și rollback journal. Singura zonă persistentă inscriptibilă de Express. Testele pot folosi SQLite în memorie. Pornirea manuală nu mai creează o bază în checkout. |
| `educode-egress` | Politica 05 privată, inclusiv ID-urile de rețea, serviciul și ajutorul instalat de root. [Bridge-urile istorice](DEPLOY-07.md#transferul-filtrului) rămân filtrate separat și nu autorizează porniri. După deblocare este necesar daemon-reload pentru legătura systemd. |
| `backups`, `recovery` | 0700 root. Arhive, antete protejate, fișiere de lucru, recuperări în carantină și importul vechi. Nu se montează în invitat. Nu se includ recursiv în copii. |

Pe gazda dedicată elimină swapul, hibernarea, kdump, dumpurile de procese și exportul jurnalelor. Verificatorul refuză orice intrare în /proc/swaps și cere exact `|/bin/false` pentru core_pattern. LimitCORE și profilul sysctl se completează deoarece un handler prin pipe poate primi date și când limita obișnuită este zero. Inventariază separat zswap, capturile VM, rapoartele de erori, agentul de backup al gazdei și snapshoturile furnizorului. Niciunul nu trebuie să copieze RAM sau conținutul montat în clar.

Temporarele web, manager și verificator sunt tmpfs private cu limite. Compilarea și /tmp ale invitatului sunt pe stratul criptat. Scrollback-ul din backend este în memorie, iar istoricul Bash rămâne în home. Datele deja descărcate sau păstrate de browser pe calculatorul elevului sunt în afara volumului. Profilul Docker cere log-driver none. Webul nu trimite stdout/stderr cu conținut personal. Evenimentele 01/03 se păstrează în journald volatil cel mult șapte zile, cu plafon global de 64 MiB pe gazda dedicată. Oprește și cititorii care copiază jurnalul. Instrumentele 07 emit JSON pe stderr, cu timp, operație și rezultat. Nu redirecționa sesiunea terminalului într-un fișier. După oprire se pierde auditul volatil. Un colector persistent cere stocare criptată, acces restrâns și expirare independentă.

## Dovada folosită la fiecare operație

[storage.py](../infra/storage.py) verifică în procfs montarea exactă văzută de PID 1 și procesul curent, rădăcina /, sursa, tipul, rw, prjquota și numărul major/minor raportat și prin stat. Respinge montări suprapuse, inclusiv bind peste home sau diff. Permite numai montările temporare overlay merged și shm ale Docker în locațiile prevăzute. Pentru XFS cere un singur raport de proiect pentru montarea respectivă, pe același dispozitiv, cu Accounting și Enforcement ON. Acceptă raportul scurt sau raportul Kubuntu cu inode și toate cele trei perechi de valori pentru grație în zile și avertismente. Câmpurile lipsă din aceste perechi, ordinea diferită și textul în plus duc la refuz. Urmează identificatorul în sysfs până la un singur dispozitiv subiacent. Cere numele fix și UUID-ul DM LUKS2 corelat cu antetul și cu `/etc/educode/volume.json`, root 0600. Acest fișier păstrează doar UUID și tipul suportului.

Cere stare [nesuspendată](https://docs.kernel.org/6.15/admin-guide/abi-testing.html), o singură țintă crypt pe toată maparea, tipul și parametrii activi și un antet LUKS2. Pentru loop verifică fișierul, proprietarul, modul, numărul de legături, dispozitivul și inode-ul suportului, offsetul și lipsa unei limite de lungime. Pentru LV corelează numele și dispozitivul. Fără chei ori tabel DM brut în diagnostic. Formatul C necunoscut, un utilitar absent, stderr neașteptat, timeout peste două secunde per utilitar sau rezultate contradictorii refuză operația.

Verificarea este înaintea accesului la metadatele elevului în [evidence](../infra/sandbox_host.py). Managerul cere o dovadă nouă la open, live, exec, Run și reluare. Durata cache-ului pozitiv între cereri este zero. Blocarea comună ține până la lansare. Rămân reinspecția, proprietarul, DirectFS dezactivat, mapările UID/GID, cgroup, Sentry, DNS și nft. CLI-ul și probele de laborator reutilizează dovada. La eroare se aplică refuzul 503 și oprirea din 01. Modificările root în afara blocărilor și procesele deja pornite rămân limite ale modelului.

Webul și managerul păstrează `PrivateDevices=true`. Protecția aplică [DevicePolicy=closed](https://man7.org/linux/man-pages/man5/systemd.exec.5.html) întregului cgroup și [prefixul +](https://man7.org/linux/man-pages/man5/systemd.service.5.html) nu anulează această limită. La fiecare pornire ExecStartPre lansează prin [systemd-run --wait](https://man7.org/linux/man-pages/man1/systemd-run.1.html) o verificare separată pe gazdă, într-o unitate temporară cu o comandă fixă instalată de root. Procesul nu primește configurația web. Verificarea durează cel mult 20 de secunde de execuție. Un eșec de lansare, timeout sau cod nenul blochează pornirea. Diagnosticul folosește identificatorul educode-storage-check. Nici webul, nici managerul nu au nevoie de drept de citire pe dispozitivele bloc. Verificatorul 01 repetă dovada independent înainte de fiecare operație.

## Operare și chei

[cryptsetup luksFormat](https://man7.org/linux/man-pages/man8/cryptsetup-luksformat.8.html) folosește LUKS2, aes-xts-plain64, 512 biți în total pentru cele două chei AES, sectoare de 512 B, payload la 32768 sectoare și Argon2id cu maximum 256 MiB, două fire și țintă de 2 s la calibrare. Nu activăm discard prin dm-crypt. Eliberarea unui fișier în XFS poate lăsa blocurile alocate în ext4. Monitorizează și spațiul gazdei.

`health` raportează indicatorul aes din cpuinfo. Pe x86 fără AES-NI păstrăm același cifru și implementarea software a kernelului. CPU poate limita debitul și crește latența la compilări și copii concurente. Nu schimbăm transparent formatul. Măsoară pe gazda țintă cu `sudo cryptsetup benchmark --cipher aes-xts-plain64 --key-size 512` și separat cu fluxul managerului. [Benchmarkul în memorie](https://man7.org/linux/man-pages/man8/cryptsetup-benchmark.8.html) nu estimează debitul complet loop–XFS. Nu există încă valori măsurate în laborator pentru 07.

Implicit operatorul introduce parola în terminalul local la fiecare boot. Folosește o parolă aleatorie lungă, păstrată separat de gazdă. Nu o pune în variabile de mediu, în fișierele de servicii, în istoricul shell sau într-o sesiune înregistrată. Păstrează un slot de recuperare independent, sigilat separat. Pentru copii generează o parolă independentă într-un manager de parole, de exemplu 48 de caractere aleatorii alfanumerice. Salveaz-o separat de server și păstrează o copie de recuperare offline. Limitele sunt 32–256 octeți. Introdu aceeași parolă la ambele prompturi ascunse pentru header și backup. La restore-test sau restore introdu o singură dată parola folosită la crearea setului. O confirmare diferită oprește operația. Scriptul nu cunoaște parola LUKS și nu poate depista reutilizarea ei. Niciun secret 07 nu ajunge în web.env, Git, Docker sau argumentele GPG.

Dacă apare `backup_passphrase_length`, prima intrare în promptul de backup a fost refuzată înainte să fie folosită de GnuPG. Verifică dacă ai selectat parola completă de backup. Introdu-o pe o singură linie, fără NUL, doar după ce apare promptul ascuns. Dacă ai pierdut parola, poți crea un antet și un set noi cu o altă parolă de backup salvată separat. Seturile vechi cer în continuare parola lor. Folosește aceeași parolă de backup pentru antetul și setul exportate împreună.

**Opțiune cu garanții mai slabe pentru acasă.** Un operator poate înscrie un slot TPM2 cu politică de boot măsurat și PIN pe un sistem compatibil sau folosi un keyfile de pe un sistem de fișiere separat, protejat și montat exclusiv de root. Automatizarea trebuie să deschidă aceeași mapare, apoi se aplică exact aceeași verificare. Testează întâi slotul independent pentru recuperare după actualizarea firmware-ului. Un fișier 0400 pe același disc necriptat este recuperabil offline. Deblocarea automată fără PIN poate face un server furat funcțional pentru atacator. Aceste variante sunt dezactivate implicit.

Comenzi administrative cu serviciile instalate, din checkout-ul verificat. Oprește întâi toate containerele controlat. Refuză întreținerea dacă mai există activitate. Pentru oprire, mai întâi oprește traficul și verifică lista Docker.

```bash
sudo docker --context default ps
sudo systemctl stop educode-web.service educode-{manager,verify}.{socket,service}
sudo systemctl stop docker.socket docker.service containerd.service educode-egress.service
sudo ./infra/setup-storage.sh close --apply
```

### Diagnostic la deschidere

La un refuz, oprește succesiunea de comenzi. Păstrează codul `stage` și numele operației. Nu trimite parole, registrul volumului, configurația web, ieșiri din invitat sau istoricul terminalului.

La deschiderea volumului, așteaptă cererea de parolă a utilitarului cryptsetup într-un terminal local privat. Scriptul dezactivează afișarea caracterelor înainte de prompt. Tastează parola LUKS și apasă Enter o dată. Dacă apar caracterele tastate, oprește-te cu Ctrl+C. Dacă parola a fost expusă, urmează [rotația](#rotație-antet-și-pierdere) după redeschidere, cu serviciile oprite. Păstrează accesul existent până când ai verificat noul slot și recuperarea.

| Cod | Ce verifici înainte de reluare |
|---|---|
| swap_active, swap_status, core_pattern | Verifică `free -h`, `cat /proc/swaps` și `cat /proc/sys/kernel/core_pattern`. Sunt necesare doar antetul listei de swap și `\|/bin/false`. Reaplică profilul 07 după reboot |
| mapper_node, mount_identity | Verifică dispozitivul `/dev/mapper/educode-data` și montarea exactă `/srv/educode`. După reboot, dacă ambele lipsesc, urmează redeschiderea volumului existent. Pentru [proba modificărilor externe](RESULTS-1011.md#reluarea-probei-externe-după-reboot) lasă webul oprit |
| setup_context, setup_lock | Verifică ruta de operare, identitatea operatorului și eventualele operații administrative concurente. Nu elimina blocarea |
| volume_record, mountpoint, backing_device | Verifică instalarea 07, proprietarii, registrul existent, montările și suportul dedicat. Nu recrea volumul și nu suprascrie registrul |
| luks_terminal | La refuz înainte de prompt, verifică terminalul și modul de lansare conform pașilor de mai jos. Nu presupune că parola a fost verificată |
| luks_open_cancelled | Deschiderea a fost întreruptă. Rezultatul autentificării este necunoscut. Dacă profilul 07 este încă activ și serviciile au rămas oprite, rulează `sudo ./infra/setup-storage.sh open --apply && sudo ./infra/setup-storage.sh health` din rădăcina proiectului |
| luks_open, luks_open_exit, luks_open_timeout | Confirmă local identitatea suportului și diagnosticul cryptsetup. Codul singur nu identifică o parolă greșită |
| xfs_identity, xfs_mount, xfs_quotas, layout | Verifică identitatea XFS, montarea, prjquota și directoarele private. Păstrează serviciile oprite până la confirmarea completă |

La actualizarea din 03/07 către 10–11 urmează [reluarea cu serviciile oprite](RESULTS-1011.md#reluarea-pe-instalarea-existentă-03-și-07) înainte de repornirea Docker.

### Verificarea terminalului înainte de deblocare

Într-o fereastră Konsole locală, fără înregistrare, rulează din rădăcina proiectului comenzile separat. `check-terminal` verifică prim-planul, dezactivează temporar afișarea caracterelor și verifică restabilirea setărilor. Nu citește parola, nu accesează volumul și nu pornește servicii. Autentificarea sudo poate cere parola contului local.

**Dacă lipsește primul PASS și apare cererea sudo**, prima probă legată cu && a reușit, dar ieșirea ei poate fi capturată. Copierea delimitatorilor Markdown împreună cu comenzile poate porni un al doilea Bash în [substituția de comandă](https://man7.org/linux/man-pages/man1/bash.1.html). Cu ieșirea redirecționată, [sudo poate porni procesul în fundal](https://github.com/sudo-project/sudo/blob/main/src/exec_pty.c). Lasă fereastra respectivă deoparte. Deschide Konsole din meniul KDE și tastează doar `cd ~/EduCode && ./infra/setup-storage.sh check-terminal`. Verifică dacă vezi PASS înainte de sudo. Nu lipi liniile delimitatoare ale blocului. Nu forța trecerea unui proces în prim-plan.

```bash
./infra/setup-storage.sh check-terminal
sudo ./infra/setup-storage.sh check-terminal
```

Dacă prima probă eșuează, deschide un terminal local nou și verifică mesajul. Dacă doar a doua eșuează, verifică lansarea în prim-plan. Pe instalările Ubuntu cu ambele [implementări sudo](https://ubuntu.com/os/docs/latest/reference/system-utilities/sudo-rs/), operatorul autorizat poate compara în aceeași fereastră cu `/usr/bin/sudo.ws ./infra/setup-storage.sh check-terminal`. Comanda folosește politica locală de acces. Nu modifica furnizorul implicit. Dacă lansatorul transmite intrarea printr-o conductă și stderr este terminal, scriptul conectează intrarea la /dev/tty pentru probă și open --apply. Verificarea de prim-plan și controlul afișării rămân obligatorii.

Continuă cu același lansator care a afișat PASS, numai dacă profilul 07 este pregătit și serviciile au rămas oprite. Exemplu pentru sudo.ws pe gazda de laborator

```bash
/usr/bin/sudo.ws ./infra/setup-storage.sh check-terminal &&
/usr/bin/sudo.ws ./infra/setup-storage.sh open --apply &&
/usr/bin/sudo.ws ./infra/setup-storage.sh health
```

PASS confirmă numai terminalul. Pentru volum verifică și succesul comenzii health, encrypted true și mapping active. La refuz transmite doar mesajul fix și codul stage, fără istoricul terminalului.

### Pornirea obișnuită pe Kubuntu

După fiecare reboot al laboratorului dedicat verifică memoria cu `free -h`. Continuă numai dacă există suficientă memorie pentru dezactivarea swapului și [profilul gazdei](DEPLOY-07.md#profilul-gazdei-dedicate) este deja instalat. Introdu parola LUKS a volumului activ la promptul cryptsetup. Oprește-te la primul refuz și păstrează imaginea. Comanda open verifică volumul deja înregistrat. Nu relua crearea, migrarea sau activarea copiei.

```bash
cd /home/teodor/EduCode &&
sudo systemctl stop educode-web.service educode-{manager,verify}.{socket,service} docker.socket docker.service containerd.service &&
sudo swapoff --all &&
sudo systemctl mask --runtime hibernate.target hybrid-sleep.target suspend-then-hibernate.target &&
sudo sysctl -p /etc/sysctl.d/99-educode-core.conf &&
sudo ./infra/setup-storage.sh open --apply &&
sudo systemctl daemon-reload &&
sudo ./infra/setup-storage.sh health &&
sudo systemctl start educode-egress.service containerd.service docker.service &&
sudo ./infra/setup-egress.sh --apply &&
sudo systemctl start educode-verify.socket educode-manager.socket educode-web.service
```

`health` oferă JSON cu encrypted, cipher, mapping, free_bytes, last_backup, aes_ni și backing_free_bytes pentru loop. O mapare închisă, suspendată sau neconfirmată dă cod nenul. `last_backup` indică ultimul set publicat, inclusiv unul incomplet. Verifică separat `backup_status` și `failed_homes`. Starea `complete` are dicționar gol, `partial` listează ID-urile și codurile fixe, `missing` (fără set) și `unknown` (fără informații de acoperire) au lista null. Un marcaj contradictoriu blochează verificarea. Fișierul local `backups/last-coverage` este 0600 pe XFS criptat, înlocuit la publicare, legat de marca `last-success`. Folosește ieșirea doar în consola operatorului. Nu trimite ID-uri în jurnale sau rapoarte. Verifică și starea suportului extern. Un succes local nu garantează exportul.

Pentru extindere, alege dimensiunea finală în GiB. Exemplu pentru un volum mai mic de 48 GiB

```bash
./infra/setup-storage.sh grow --size-gib 48
sudo ./infra/setup-storage.sh grow --size-gib 48 --apply
```

Se extinde fișierul și se actualizează capacitatea loop sau se extinde LV-ul, apoi [cryptsetup resize](https://www.man7.org/linux/man-pages/man8/cryptsetup-resize.8.html) și xfs_growfs. Nu se remontează. Nu se micșorează. Repetă aceeași țintă după o întrerupere. Schimbarea planului folosește în continuare student-set-plan.sh independent de extinderea fizică. Blocarea exclusivă poate amâna temporar operațiile noi ale managerului. Alege o fereastră liniștită.

### Rotație, antet și pierdere

1. În fereastră de mentenanță, oprește serviciile și păstrează volumul montat. Verifică `check`, apoi `sudo cryptsetup status educode-data`. Identifică dispozitivul brut de la rubrica device, confirmă UUID-ul cu registrul și păstrează o copie de antet protejată. Nu folosi mapperul XFS drept sursă LUKS.
2. Pe dispozitivul brut confirmat folosește interactiv `cryptsetup luksAddKey` cu Argon2id și noua parolă. Verifică separat noul slot și slotul de recuperare prin `cryptsetup open --type luks2 --test-passphrase --key-slot NUMĂR DISPOZITIV_CONFIRMAT`. Identifică sloturile local cu luksDump, fără opțiuni pentru cheia volumului și fără colectarea ieșirii în raport.
3. Elimină exclusiv slotul vechi cu `cryptsetup luksKillSlot DISPOZITIV_CONFIRMAT NUMĂR_VECHI` după reconfirmare. Nu elimina ultimul slot. Verifică deblocarea la rece. Creează antet nou, verifică exportul și retrage controlat toate antetele vechi. Un antet vechi poate reactiva o parolă retrasă. La compromiterea cheii de volum reconstruiește pe volum nou și transferă controlat datele.
4. Pentru copie rulează `sudo python3 -IB infra/backup.py header --apply`. Unealta salvează antetul pe XFS în privat, îl criptează și compară SHA-256 după decriptare. Exportă imediat numai `header-*.gpg` conform secțiunii următoare. Înregistrează asocierea cu UUID-ul într-un inventar separat, fără secrete.
5. La avarie lucrează pe o clonă izolată, fără montări și fără servicii. Recuperează antetul din copia externă, decriptează-l cu GnuPG într-un tmpfs privat fără swap, verifică succesul autentificării, UUID-ul și slotul cu antet detașat înainte de [luksHeaderRestore](https://www.man7.org/linux/man-pages/man8/cryptsetup-luksHeaderRestore.8.html). Operația înlocuiește toate sloturile. Cere revizie independentă și confirmare manuală, fără automatizare pe original. Dacă toate parolele sunt pierdute, antetul singur este insuficient. Recuperează din setul GPG pe un volum nou. Pierderea și a cheii copiilor poate însemna pierdere definitivă.

### Salvare cu volumul deschis

Dacă parola LUKS este incertă și maparea încă funcționează, nu reporni calculatorul, nu demonta volumul, nu executa close, lock, provision sau formatarea. Nici antetul salvat, nici parola copiilor GPG nu deblochează singure volumul. Folosește o parolă sau un slot de recuperare deja păstrat separat. Proba următoare verifică parola la terminal cu [cryptsetup --test-passphrase](https://man7.org/linux/man-pages/man8/cryptsetup-open.8.html), pe dispozitivul brut identificat de verificator. Nu creează o mapare nouă.

```bash
sudo ./infra/verify/storage-lab.sh check-unlock --apply
```

Dacă proba a eșuat, prioritatea este copia datelor. Cu toate containerele și serviciile oprite controlat, păstrează XFS montat și urmează pașii 1–3 de mai jos. Dacă backup, tamper și restore-test au trecut deja, continuă direct cu exportul. Pe Kubuntu există o destinație de urgență lângă imaginea loop. Nu se acceptă un argument pentru destinație.

```bash
./infra/verify/storage-lab.sh export --dry-run &&
sudo ./infra/verify/storage-lab.sh export --apply
```

Introdu parola copiilor. Exportul cere ca ultimul set publicat și ultimul antet să folosească această parolă. Reface restaurarea și verifică antetul pe XFS, copiază doar fișiere GPG autentificate și compară SHA-256 înaintea publicării. Rezultatul este `/srv/educode-vault/export-ID_SET/` root 0700, cu antetul protejat și subdirectorul ID_SET. O destinație existentă blochează suprascrierea. Nu copia fișierul loop sau temporarele odată cu exportul. Arhivele nu includ web.env sau carantina recovery. Păstrează separat sursa legacy și regenerează configurația web la recuperare.

Această copie permite recuperarea după închiderea accidentală a mapării. Este pe același disc. Copiază setul și antetul criptat pe un suport independent, verifică sumele și testează restaurarea pe o gazdă separată înainte de a retrage originalul. Dacă nicio parolă sau metodă de recuperare înregistrată nu mai funcționează, pregătește un volum nou pe o altă gazdă conform procedurii de instalare. Păstrează imaginea și registrul vechi intacte. Restaurează în carantină și reverifică proprietarii și cotele. Nu considera finalizate testele de extindere sau reboot până la proba pe un volum care se poate redeschide.

Pentru al doilea exemplar, folosește un suport dedicat de încredere, deja montat la `/mnt/educode-offline`, cu proprietari și permisiuni Unix. Verifică local identitatea lui și faptul că este fizic separat. Alege ID_SET din rezultatul PASS al exportului și înlocuiește doar textul ID_SET din prima linie. Nu crea un director la locul montării dacă lipsește suportul. Copierea cere o destinație nouă, fără suprascriere. A doua trecere rsync compară conținutul fără scrieri. Orice diferență sau eroare oprește confirmarea.

```bash
set_id=ID_SET
source_dir="/srv/educode-vault/export-$set_id"
copy_dir="/mnt/educode-offline/export-$set_id"
[[ $set_id =~ ^[0-9]{8}T[0-9]{12}Z$ ]] &&
sudo mountpoint -q /mnt/educode-offline &&
sudo test -d "$source_dir" &&
sudo mkdir -m 0700 -- "$copy_dir" &&
sudo rsync -rt --ignore-existing -- "$source_dir/" "$copy_dir/" &&
sudo sync -f "$copy_dir" &&
differences=$(sudo rsync -rcni -- "$source_dir/" "$copy_dir/") &&
[ -z "$differences" ] &&
echo 'PASS · fișierele exportului corespund pe suportul separat'
```

Reimportă apoi subdirectorul ID_SET pe gazda de recuperare conform pasului 4 de mai jos. Compararea fișierelor nu certifică restaurarea operațională.

Pentru cazul concret al laboratorului Kubuntu de 32 GiB cu maparea încă activă există o [procedură de înlocuire înainte de reboot](REBOOT-07.md). Aceasta creează o copie LUKS2 cu parolă nouă și verifică redeschiderea și datele înainte de a permite trecerea la pasul de după reboot. Nu încerca procedura pe un volum de producție.

## Copii autentificate și restaurare

Pentru copiile inițiale am ales GNU tar și GnuPG 2.4 cu [OCB forțat](https://www.gnupg.org/documentation/manuals/gnupg/OpenPGP-Options.html), disponibile prin distribuție, fără serviciu permanent sau compresie intensivă. Libgcrypt a avut [evaluări independente pe configurații specifice](https://csrc.nist.gov/projects/cryptographic-module-validation-program/Certificate/4793). Acestea nu certifică versiunea locală, modul OCB sau scripturile EduCode. Păstrează pachetele actualizate. Criptarea simetrică folosește AES-256-OCB și S2K SHA-256 cu parametrul 65011712. Parola intră prin descriptorul 0, cu agentul automat și cache-ul dezactivate. Nu se acceptă trecerea la CFB. Sunt validate codul procesului și mesajele de stare pentru AEAD înaintea extragerii.

Din [sarcina 04](THREAT-04.md), arhivele noi folosesc formatul GNU tar prin biblioteca Python. Citirea și scrierea în carantină folosesc același parser și limite explicite. Păstrează backup.py, recovery_tree.py, storage.py și volume.py din aceeași revizie.

1. Cu volumul deschis, oprește scrierile, toate containerele, serviciile și socketurile ca mai sus. Nu executa close. Verifică lipsa proceselor rămase și spațiul disponibil pentru seturile anterioare, setul nou, tar și arborele restaurat. Pentru loop verifică și ext4. Nu se ia o copie live a SQLite sau a overlay2.
2. Rulează secvența următoare. Comanda backup publică atomic platforma, arhivele home verificate prin restaurare și indexul autentificat. La cod nenul verifică imediat health înainte de a continua. Proba tamper folosește o cheie efemeră separată.

```bash
python3 -IB infra/backup.py backup
sudo python3 -IB infra/backup.py backup --apply
sudo python3 -IB infra/backup.py tamper --apply
sudo ./infra/verify/restore-test.sh --apply
sudo ./infra/setup-storage.sh health
```

3. În `backups/ID_SET` rămân numai indexul criptat și arhive cu nume aleatorii. ID_SET este marca UTC last_backup. Platforma include web, Docker, containerd, egress, contorul și stările elevilor, cu home exclus. Fiecare home are arhivă separată. Indexul leagă scopul de hash-ul arhivei și de arbore. Se compară numele, tipurile de date acceptate, țintele legăturilor simbolice și SHA-256 al conținutului. Copiile noi omit dispozitivele, FIFO și socketurile și raportează numărul omis. Hardlinkurile interne devin exemplare independente. Un eșec al platformei, al indexului sau al stocării comune poate opri întregul set. Un index invalid, o arhivă trunchiată sau cheia greșită blochează recuperarea afectată.

   **Dacă lipsește un home**, indexul v2 criptat îl trece exclusiv în `failed_homes`. Limitele alese per home sunt 8 GiB logici, 2.100.000 intrări inclusiv rădăcina, adâncime 96 și 1.800 s pentru inventar, copiere, criptare și verificare. Codurile sunt `size`, `entries`, `depth`, `time` sau `unverified` pentru restul refuzurilor. Se elimină temporarele acelui home și se continuă cu următorul. Numai arhivele verificate pot intra în set.

   **Un set parțial cere intervenție.** Backup iese cu cod nenul după publicare. Verifică local `health`, păstrează ultimul set complet și exporturile anterioare, investighează cauza pentru fiecare ID, repetă copia și cere `complete` plus restore-test reușit. Nu modifica limitele ca să ascunzi omisiuni. Testul verifică toate arhivele prezente și semnalează `backup_incomplete` dacă lista nu e goală. Recuperarea unui home prezent rămâne posibilă. Un home omis dă `home_unavailable`, fără selectarea implicită a unei versiuni vechi. Alege explicit un set anterior prin `--set`. Exportul de urgență poate salva arhivele disponibile, avertizează și păstrează indexul incomplet. La recuperare contează exclusiv indexul autentificat.

4. Exportă după încheierea proceselor, exclusiv seturile publicate și antetele GPG, pe un suport dedicat deja montat și controlat de operator. În exemplu `/mnt/educode-offline` este o destinație de laborator verificată în prealabil. Nu continua dacă lipsește montarea sau identitatea suportului este incertă. Nu copia directorul backups recursiv. După întrerupere pot rămâne temporare în clar pe XFS criptat.

```bash
sudo mountpoint -q /mnt/educode-offline &&
sudo rsync -rt --ignore-existing --include='/header-*.gpg' --include='/????????T????????????Z/' --include='/????????T????????????Z/*.gpg' --exclude='*' /srv/educode/backups/ /mnt/educode-offline/
```

Păstrează două copii independente, una offline, fără cheie pe același suport. Verifică inventarul și suma criptogramelor separat la destinație. Reimportă setul extern, inclusiv indexul, într-un director nou root 0700 cu același ID sub backups pe o gazdă de recuperare verificată. Rulează `sudo ./infra/verify/restore-test.sh --set ID_SET --apply`. Nu lăsa suportul conectat permanent. Un set autentic mai vechi poate fi reprodus integral de un atacator.

5. Restaurarea selectivă este exclusiv pentru operator. Exemplele folosesc identificatorul sintetic 7 și ultimul set local. Un director existent blochează repetarea. Pentru alt set adaugă `--set ID_SET`.

```bash
sudo python3 -IB infra/backup.py restore --student 7 --apply
sudo python3 -IB infra/backup.py restore --platform --apply
```

Prima comandă decriptează doar indexul și home cerut în `recovery/ID_SET-home-7`. Nu oferi elevului cheia comună, indexul sau acces direct la recovery. A doua comandă este separată, conține și metadate ale altor elevi și straturi sys, se folosește numai la recuperarea platformei. Recuperarea individuală nu furnizează SQLite ori sys. Nu executa programe restaurate. Copiază fișierele revizuite într-un proiect nou al proprietarului verificat, prin mecanismul de fișiere, cu cote active și fără suprascriere. Păstrează ambele versiuni până la confirmare.

Arhivele noi conțin date fără proprietarii originali, ACL sau atribute extinse. Restaurarea folosește directoare 0700 și fișiere regulate 0600. Păstrează legăturile simbolice fără a le urma. Nu intra prin linkuri. Testează separat arhivele 07 mai vechi înainte de rotație. Pentru `legacy_unsupported` urmează [importul explicit din 21 decembrie](VALIDATION-04.md#export-21-decembrie). Modul `--legacy` cere ID-ul exact și omite toate legăturile simbolice și nodurile speciale. Nu poate recupera un arbore care nu confirmă hash-ul original ori depășește bugetele. Reconstruiește straturile Docker din imagini de încredere. Testul verifică datele și structura, fără a demonstra pornirea Docker, proprietarii, capabilitățile sau refacerea limitelor XFS. Pentru recuperare completă păstrează gazda izolată, refă identitățile și proiectele XFS din starea privată verificată, reconstruiește din imagini de încredere sau validează compatibilitatea daemonului și a metadatelor înainte de orice activare. Verifică SQLite în carantină, apoi repetă 01/03/05/06 și fluxul integrat.

6. Politica inițială propusă este o copie după fiecare zi de utilizare și ultimele trei seturi validate. `python3 -IB infra/backup.py prune --keep 3` simulează. Cu `sudo` și `--apply` refuză ștergerea când cel mai nou set are acoperire incertă sau parțială. La rotație cere parola GPG și autentifică indexurile de la cel mai recent până la numărul cerut de seturi complete. Păstrează și seturile parțiale intercalate. Dacă nu există suficiente seturi complete, nu șterge nimic. Dacă un index necesar nu se poate verifica, oprește rotația. Verifică separat arhivele cu restore-test înainte de confirmarea tastată. Ștergerea vizează numai seturile locale mai vechi cu structură recunoscută. Nu șterge antete, surse sau seturi externe. Expiră separat exporturile după aceeași politică, curăță carantina după confirmarea recuperării și documentează eliminarea datelor conturilor șterse înainte de repunerea online. Nu păstra temporare abandonate. Rotația cheii de backup cere set nou, test cu cheia nouă și păstrarea securizată a cheii anterioare până expiră ultimele sale seturi și antete.

## Conturi retrase în sarcina 17

Aplică și [procedura de ștergere și reconciliere](DELETION-17.md#copii-07-și-termenul-real-al-ștergerii). Marcajele private din students trebuie păstrate. Restaurarea individuală verifică marcajul înainte de decriptare. Un restore-test complet poate verifica în carantină un set istoric inclusiv pentru un fost elev. Nu îl publica. Un set de platformă mai vechi poate preceda atât cererea cât și marcajul. Înainte de repunerea online verifică registrul curent pe o sursă independentă. Rotația rămâne explicită și necesită verificarea seturilor păstrate.
