# Containere personale cu sudo

La cererea utilizatorului, `student` are sudo real fără parolă în propriul container. Sunt disponibile `sudo apt update`, `sudo apt install`, actualizări și comenzi administrative obișnuite. Nu mai există brokerul de pachete, catalogul sau proxy-ul permanent `educode-managed-packages`.

Containerele noi sunt create din `eccc-student-env`, cu o rețea bridge separată pentru fiecare cont, conexiuni externe și fără porturi publicate. Docker socket, directoarele hostului, dispozitivele și namespace-urile hostului nu sunt expuse. Nu se folosește modul privileged și nu se adaugă capabilități peste setul standard Docker. Limitele CPU/RAM/procese rămân pentru protejarea resurselor hostului.

Sudo poate șterge fișierele proprii și sistemul din container. Protecțiile pentru calea fișierelor din API nu sunt restricții impuse unui terminal cu root. Docker folosește kernelul hostului; root în container nu echivalează cu o mașină virtuală independentă. Pentru lansare publică, serviciul de execuție trebuie izolat de serverul web și baza de date, ideal pe un host/VM separat.

O rețea bridge nu blochează automat accesul TCP la serviciile hostului sau LAN. Politica `enable_icc=false` și rețelele distincte separă containerele, dar producția necesită și firewall de egress pentru adresele hostului, LAN, metadata cloud și serviciile de administrare. Nu expune Docker API și nu considera această configurație un pentest sau o garanție împotriva evadării din container.

Construire: `docker build -f docker/Dockerfile -t eccc-student-env .`.

Pentru containere vechi fără volume: `node backend/scripts/migrateSudoRuntime.js ID`. Oprește backendul în timpul migrării și salvează fișierele din editor. Scriptul oprește containerul, creează un snapshot local complet al filesystem-ului, configurează sudo în noul mediu și păstrează originalul oprit cu numele `eccc-user-ID-migration-backup-UUID`. Fișierele din afara home sunt păstrate de asemenea. Snapshoturile pot conține date personale și nu trebuie publicate într-un registry. Containerele care folosesc volume sunt refuzate de acest instrument: volumele necesită backup separat.

Backupurile nu sunt șterse automat după migrare. La ștergerea contului sunt eliminate containerele canonice și backupurile cu numele create de platformă, volumul și rețeaua personală. Imaginile snapshot etichetate de platformă pentru acel cont sunt eliminate și ele; imaginile copiate sau exportate manual rămân în responsabilitatea administratorului. O întrerupere brutală în timpul migrării necesită verificarea manuală a containerului canonic și backupului înainte de reluare.
