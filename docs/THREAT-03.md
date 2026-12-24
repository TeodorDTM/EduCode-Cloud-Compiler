# Sarcina 03 · model de amenințări

Presupunem că atacatorul controlează complet Express, inclusiv SQLite, sesiunile, variabilele de mediu și fiecare octet trimis de utilizatorul web. În invitat poate înlocui programe și falsifica răspunsuri, inclusiv ca root. Protejăm gazda, daemonul, datele operatorului și resursele din afara mediilor EduCode. Avem încredere în kernel, systemd, Docker local, runsc, imaginea operatorului, manager, verificator și starea privată a gazdei. Accesul managerului la daemon echivalează cu root.

| Atac | Control cerut |
|---|---|
| Acces direct, inclusiv prin verificator, un alt socket, grup moștenit, TCP sau un fișier de configurare | Conturi distincte, cod și unități deținute de root, fără credențiale ori grupuri administrative pentru web. Daemon exclusiv local, socketul verificatorului doar pentru manager. Verificare pe gazda instalată. |
| Client local străin, protocol falsificat | Socket AF_UNIX creat de systemd în /run, 0660, grup privat. Verificarea UID și GID prin SO_PEERCRED înainte de citire. |
| Injectare de comenzi, căi gazdă, opțiuni Docker sau proprietar diferit | Listă închisă de operații cu schemă exactă. Numai managerul alege comenzile din invitat. Crearea folosește profilul operatorului din student.py. Stare privată, ID-uri complete, etichete și instanță verificate. Fără ștergere după nume a resurselor istorice. |
| Schimbare între inspecție și execuție, reluare pe altă instanță | Managerul deține integral poarta 01, inclusiv blocările, reinspecția, DirectFS dezactivat, mapările UID/GID, verificările live, cotele, criptarea și filtrul. Revalidare la fiecare lansare și reluare, refuz la lipsa dovezilor sau expirare. |
| Fluxuri ostile, exces de conexiuni, client lent, scurgeri prin jurnal | Limite de timp, volum, frecvență și concurență, propagarea contrapresiunii și închiderea fluxurilor. Jurnal cu câmpuri fixe, fără corpuri, chei de sesiune, ieșiri sau erori brute. |

**Risc rezidual.** Identitatea de la kernel dovedește doar cine apelează serviciul. Un web compromis poate pretinde orice ID numeric, inclusiv pentru a citi, modifica sau șterge datele acelui elev, crea conturi fictive sau consuma capacitatea comună. Verificarea proprietarului leagă resursele de ID-ul declarat. Izolarea, cotele, filtrul și limitele reduc efectul asupra gazdei. Autorizarea independentă a persoanei ar cere o sursă de identitate din afara webului. Nu există atomicitate între Docker și SQLite sau între inspect și start. O întrerupere poate lăsa o operație deja expediată în curs. Închiderea unui flux nu garantează dispariția descendenților din invitat. Nu deschide pilotul înaintea celorlalte controale P0.

[Modelul 08–09](THREAT-0809.md) descrie izolarea operațiilor de fișiere și Run, inclusiv curățarea după închiderea fluxului. Riscurile de identitate și de indisponibilitate a daemonului rămân.

## Actualizare 16–17

[Modelul pentru PC comun și loguri](PRIVACY-1617.md#jurnale-și-amenințări) acoperă file vechi, cache, revocare și limitele browserului. [Ștergerea recuperabilă](DELETION-17.md) adaugă ordinea efectelor, protecția la reutilizarea ID-ului și limita restaurării dintr-un set anterior.
