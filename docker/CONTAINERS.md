# Containere personale EduCode

## Laboratorul din etapa 1

Folosește [pașii de instalare](../infra/README.md) înainte de a crea conturi de test. Configurarea poate reporni Docker și schimba depozitul vizibil pe întregul laptop. Construiește după mutarea stocării, din rădăcina proiectului.

```bash
sudo docker --context default build -f docker/Dockerfile.base -t eccc-student-base:24.04 .
sudo docker --context default build -f docker/Dockerfile -t eccc-student-env .
```

Imaginea de bază Ubuntu 24.04 LTS include compilatoare, clangd, Python, editoare, utilitare de rețea și instrumente de laborator. Imaginea finală adaugă contul `student` cu UID/GID 1000, Bash, sudo fără parolă și directorul de lucru `/home/student/workspace`. Pentru modificări ale utilizatorului sau promptului este suficient al doilea build. Pachetele provin din arhive actualizabile. Pentru rezultate comparabile consemnează ID-ul imaginii și versiunile de pe ambele gazde. Reconstruirea etichetei nu actualizează automat containerele existente.

Listele APT rămân în imagine. Arhivele descărcate sunt curățate. Dacă indexul a expirat, actualizează-l înaintea instalării. Configurarea pip permite modificarea mediului Python global în invitat. Un elev poate deteriora propriul sistem prin sudo.

| Resursă | Configurație administrată prin `infra/` |
|---|---|
| Container | `edu_<id>`, creat o singură dată, oprit inițial, `runsc` explicit. Etichetele includ elevul, planul inițial, administrarea și un identificator de instanță. |
| Home | Singura montare explicită, `$EDUCODE_DATA_ROOT/students/<id>/home` la `/home/student`. Scriptul inițializează `workspace` și `cloud` înainte de prima pornire. |
| Sistem | Stratul inscriptibil Docker are o cotă fixă. Pe laptop, t02 a confirmat păstrarea pachetului instalat prin APT după oprirea și repornirea aceluiași container. Imaginea de bază este comună. |
| Limite | 0,5 CPU, RAM și RAM plus swap de câte 512 MiB, 256 de procese, 1024 de descriptori. |
| Rețea | `educode-user-<id>`, bridge separat cu `enable_icc=false`, fără porturi publicate. La pornire, scriptul gestionează [DNS în invitat](../infra/README.md#dns-în-containerele-runsc) pentru loopback-ul izolat. |
| Utilizare | `student-usage.sh` citește limitele și consumul ambelor proiecte XFS. Planul activ este în metadatele de pe gazdă. |

Crearea și pornirea verifică configurația locală. Nu acorda privilegii suplimentare pentru a remedia un test. Bridge-ul lasă deschise destinații din exterior, inclusiv potențial gazda și LAN. Criptarea și filtrarea de ieșire sunt încă în lucru. Testele de laborator nu demonstrează singure izolarea root pe o gazdă comună.

## Fluxul existent al aplicației

Backendul existent creează `eccc-user-<id>` cu volum Docker `educode-home-<id>` și folosește clientul Docker direct. El nu folosește scripturile noi. Numele de rețea coincide pentru același ID numeric, însă proprietatea și validarea diferă. Nu combina cele două fluxuri în același depozit pentru aceleași conturi. Nu porni aplicația cu elevi reali în laborator.

Pentru containerele istorice fără volume există `backend/scripts/migrateSudoRuntime.js`. O astfel de migrare necesită oprirea backendului și salvarea fișierelor. Instrumentul păstrează un snapshot local și originalul oprit sub numele `eccc-user-ID-migration-backup-UUID`. Refuză volumele, care necesită backup separat. Nu folosi această migrare pentru etapa 1.

Snapshoturile pot conține date personale. Nu le publica. Fluxul vechi de ștergere urmărește containerele canonice, backupurile de migrare, volumul, rețeaua și imaginile snapshot etichetate pentru cont. Copiile manuale rămân în responsabilitatea administratorului. Pentru resursele noi, exclusiv scriptul `student-delete.sh <id> --yes` șterge datele administrate de etapa 1. Vezi [INTEGRARE.md](INTEGRARE.md).
