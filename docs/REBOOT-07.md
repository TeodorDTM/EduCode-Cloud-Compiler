# Kubuntu · repornire după pierderea parolei unui volum încă deschis

Acest traseu se aplică exclusiv laboratorului de 32 GiB din [instalarea 07](DEPLOY-07.md). Dacă parola LUKS funcționează deja la `sudo ./infra/verify/storage-lab.sh check-unlock --apply`, folosește [deblocarea obișnuită](STORAGE-07.md#operare-și-chei). Pentru o mapare închisă fără parolă sau slot de recuperare funcțional, folosește copia GPG verificată pe un volum nou. Scriptul nu poate recupera parola inițială.

**Starea laboratorului după repornire.** Pe Kubuntu au trecut pregătirea, activarea și health. Noua parolă a deblocat volumul principal, iar imaginea anterioară a fost păstrată. Nu mai rula `prepare` sau `activate` pentru această înlocuire. [Salvarea antetului, restaurarea și exportul local](#după-activare) au trecut pentru noul volum. Au trecut și [blocarea, redeschiderea, extinderea online la 33 GiB și fluxul 03](DEPLOY-07.md#probe-de-creștere-și-recuperare-pe-kubuntu). Laboratorul a depășit dimensiunea inițială de 32 GiB acceptată de scriptul de înlocuire. La repornirile viitoare urmează [pornirea obișnuită](STORAGE-07.md#pornirea-obișnuită-pe-kubuntu).

## Înainte de reboot

Începe cu [salvarea datelor și exportul](STORAGE-07.md#salvare-cu-volumul-deschis). Păstrează și un exemplar pe un suport independent. Copia de înlocuire și exportul local sunt pe același disc. Defectarea discului le poate pierde pe ambele. Pe gazda deschisă pregătește în managerul de parole o parolă LUKS nouă și asigură-te că o vei putea accesa după repornire. Păstrează separat parola GPG.

Este necesară mentenanța fără activitate de elev, cu suficient spațiu liber pentru încă 32 GiB plus 2 GiB rezervă. Verifică starea serviciilor și oprește controlat orice container activ. Rulează următorul bloc o singură dată pe laboratorul pornit.

```bash
cd /home/teodor/EduCode &&
command -v xfs_copy &&
/usr/bin/python3 -IB infra/verify/reboot_copy.py prepare --dry-run &&
active=$(sudo docker --context default ps -q) &&
[ -z "$active" ] &&
sudo systemctl stop educode-web.service educode-{manager,verify}.{socket,service} &&
sudo systemctl stop docker.socket docker.service containerd.service educode-egress.service &&
sudo /usr/bin/python3 -IB infra/verify/reboot_copy.py prepare --apply
```

Verifică destinația `/srv/educode-vault/reboot/data.luks`. Confirmă `CREATE REBOOT COPY 32G` și confirmarea cryptsetup dacă apare. Introdu noua parolă numai în terminal la prompturile cryptsetup. În mod normal o introduci de două ori pentru creare și o dată la fiecare dintre cele două deschideri.

Scriptul verifică identitatea și dimensiunea sursei. Creează exclusiv o imagine rară nouă, verifică lipsa semnăturilor și formatează numai noul loop cu LUKS2. [xfs_copy](https://man7.org/linux/man-pages/man8/xfs_copy.8.html) copiază XFS direct între cele două mapări criptate. Sursa este remontată temporar în mod citire, iar jurnalul temporar stă în /run tmpfs. Nu se închide maparea de origine. Copia primește UUID-uri noi pentru LUKS și XFS. Scriptul închide și redeschide doar copia, verifică montarea și cotele, apoi compară arborii în ambele sensuri cu rsync fără scrieri, inclusiv conținutul, proprietarii, permisiunile, legăturile, ACL și atributele extinse. Comparația nu dovedește funcționarea tuturor cotelor în sarcină.

Așteaptă mesajul următor și evenimentul `prepare` cu rezultat `ok`.

```text
PASS · copie LUKS2 redeschisă, cote XFS și conținut verificate, originalul rămâne deschis
```

La eșec nu reporni. Nu șterge fișierele și nu folosi create, provision, close sau lock. Investighează codul stage. Cu serviciile deja oprite, o parolă tastată eronat la redeschiderea copiei permite repetarea doar a comenzii prepare cu --apply. Dacă apare o semnătură după o copiere incompletă, scriptul refuză suprascrierea. La întrerupere în timpul remontării, verifică local starea sursei înainte de alte operații.

După PASS păstrează serviciile oprite și nu mai scrie pe volumul original. Salvează celelalte lucrări de pe laptop și repornește normal din Kubuntu. Nu porni manual Docker înainte de activare.

## După reboot

Verifică mai întâi cu `free -h` că ai suficientă memorie pentru dezactivarea swapului. Reaplică [profilul dedicat](DEPLOY-07.md#profilul-gazdei-dedicate) pentru laborator. Presupunem că setările de jurnal volatil și core_pattern sunt instalate deja. Activează o singură dată copia verificată.

```bash
cd /home/teodor/EduCode &&
sudo systemctl stop educode-web.service educode-{manager,verify}.{socket,service} docker.socket docker.service containerd.service &&
sudo swapoff --all &&
sudo systemctl mask --runtime hibernate.target hybrid-sleep.target suspend-then-hibernate.target &&
sudo sysctl -p /etc/sysctl.d/99-educode-core.conf &&
/usr/bin/python3 -IB infra/verify/reboot_copy.py activate --dry-run &&
sudo /usr/bin/python3 -IB infra/verify/reboot_copy.py activate --apply &&
sudo systemctl daemon-reload &&
sudo ./infra/setup-storage.sh health
```

Introdu parola LUKS nouă pentru verificare. Confirmă `ACTIVATE VERIFIED COPY` numai pentru copia pregătită. Introdu aceeași parolă la deschiderea finală. Activarea refuză o mapare principală activă sau o semnătură de identitate diferită. Imaginea originală se păstrează la `/srv/educode-vault/reboot/previous.luks`, iar vechiul registru este în câmpul original al fișierului copy.json privat. Noua imagine ocupă calea standard. Dacă după schimbarea registrului eșuează deblocarea finală, folosește `sudo ./infra/setup-storage.sh open --apply` cu parola nouă și verifică health înainte să continui.

## După activare

Continuă doar dacă vezi `PASS · copie activată, original păstrat, stocare reverificată` și health raportează `encrypted` true și `mapping` active. Salvează antetul noului UUID cu parola GPG. Păstrează antetul vechi asociat exclusiv imaginii originale. Creează un set nou înainte de export, deoarece ID-ul setului anterior are deja o destinație și exportul refuză suprascrierea. Păstrează și un [exemplar pe suport independent](STORAGE-07.md#salvare-cu-volumul-deschis). Apoi pornește serviciile și reia controlul integrat.

```bash
sudo /usr/bin/python3 -IB infra/backup.py header --apply &&
sudo ./infra/verify/storage-lab.sh backup --apply &&
sudo ./infra/verify/storage-lab.sh export --apply
```

În laboratorul de 32 GiB, numai la validarea inițială, cu toate serviciile încă oprite, testează blocarea și redeschiderea. Introdu parola LUKS nouă la verificare și la redeschidere. Așteaptă refuzul serviciilor și confirmarea deblocării. Controlează din nou stocarea cu verificatorul instalat. La grow confirmă numai ținta `GROW /srv/educode-vault/data.luks 33G` și introdu parola LUKS nouă pentru redimensionare. La primul eșec oprește-te și păstrează ambele imagini.

```bash
./infra/verify/storage-lab.sh lock --dry-run &&
sudo ./infra/verify/storage-lab.sh lock --apply &&
sudo ./infra/setup-storage.sh health &&
sudo /usr/bin/python3 -IB /opt/educode/infra/storage.py &&
sudo systemctl start educode-egress.service containerd.service docker.service &&
sudo ./infra/setup-egress.sh --apply &&
./infra/verify/storage-lab.sh grow --dry-run &&
sudo ./infra/verify/storage-lab.sh grow --apply &&
sudo ./infra/setup-storage.sh health &&
sudo systemctl start educode-verify.socket educode-manager.socket educode-web.service &&
sudo ./infra/verify/manager-access.sh --apply &&
sudo ./infra/verify/manager-flow.sh --apply
```

La pornirile ulterioare folosește [deblocarea normală](STORAGE-07.md#pornirea-obișnuită-pe-kubuntu). Nu șterge originalul după prima probă.
