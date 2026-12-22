# 08 și 09 · laborator Kubuntu

**result: not run**

Verificări fără Docker pe Node 22.22.1 — 514/514 offline și 38/38 pe 127.0.0.1. Au trecut bash -n, ShellCheck și simulările cu 4 și 30 de elevi fără --apply.

Fișă de completat de operator. Nu folosi rezultate 01–07 în locul acestor probe. Pentru fiecare rulare păstrează o copie separată a fișei. Notează revizia, versiunile Linux, Docker și runsc, hardware-ul, planurile, ora UTC, numărul elevilor, capacitatea raportată, presiunea memoriei și spațiul XFS. Nu copia surse, intrări, ieșiri, date de cont sau secrete.

| Probă | Stare | Observații |
|---|---|---|
| Poarta 01–07, acces manager și flux integrat | result: not run | |
| N=4, apoi N=30 dacă gazda permite, martori plus CPU | result: not run | queue_ms, first_ms, elapsed_ms |
| Build și Run C, C++, Python, stdin | result: not run | |
| Upload prea mare, listă, operație validă ulterioară | result: not run | |
| Output, memorie și pids | result: not run | cgroup, OOM, stare martor |
| Ieșire normală cu descendent care păstrează stdout deschis | result: not run | sub 5000 ms după primul octet |
| Stop cu descendent detașat și terminal păstrat | result: not run | kill_ms |
| Deconectare, restart manager, reconciliere și martor | result: not run | reap_ms |
| Restart sandbox, expirare, consum după ieșire | result: not run | |
| Curățare, coerență home, clangd, retestare pe Ubuntu Server | result: not run | |

## Ordinea manuală

1. Gazdă dedicată, fără elevi sau date reale. Confirmă [profilul runsc](SANDBOX-01.md), [stocarea](DEPLOY-07.md), nftables, DNS și resursele disponibile. Păstrează refuzul la dovezi lipsă. Rezervă memorie pentru containerele personale, manager, verificator, workeri și sistem. Nu porni proba de clasă dacă gazda nu are rezervă suficientă.
2. Din checkout-ul revizuit, rulează verificările fără privilegii. Ultima comandă trebuie să înceapă cu „Simulare”.

```bash
npm test
npm run test:loopback
bash -n infra/verify/operations.sh
shellcheck -x infra/verify/operations.sh
./infra/verify/operations.sh --dry-run --students 4
```

3. Urmează [instalarea 03](DEPLOY-03.md) din aceeași revizie. Oprește întâi webul, managerul, verificatorul și socketurile vechi pentru actualizare. Păstrează configurația locală verificată. Instalează inclusiv manager/*.py, backend/services, shared, frontend, infra/student.py, infra/sandbox_host.py, unitatea manager și infra/verify/operations.js. Nu suprapune fișiere într-o instalare modificabilă de web. Verifică imaginea aprobată cu init static, clangd, Python și GCC. Pe gazda pregătită pornește serviciile și verifică accesul.

```bash
sudo systemctl daemon-reload
sudo systemctl start educode-verify.socket educode-manager.socket educode-web.service
sudo ./infra/verify/manager-access.sh --apply
sudo ./infra/verify/manager-flow.sh --apply
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

4. Oprește webul. Scriptul refuză directoare de elev existente, cu excepția contorului .next, și workeri existenți. Folosește numai ID-uri aleatorii de 31 cifre în afara domeniului SQLite. Creează și elimină prin clientul instalat sub UID web. **Proba repornește serviciul manager** în timp ce un Run sintetic este activ. Opțiunea --apply este obligatorie. Scriptul nu schimbă configurația gazdei.

```bash
sudo systemctl stop educode-web.service
sudo ./infra/verify/operations.sh --apply
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

5. Așteaptă linii JSON cu `mode`, `queue_ms`, `first_ms`, `elapsed_ms` și pentru Stop `kill_ms` sub 5000. Valoarea null indică lipsa primului octet. Coada se măsoară de la prima notificare queued până la starting, iar primul octet de la cererea Run, fără compilare. Durata Stop include confirmarea ștergerii. Proba de clasă lansează simultan Run pe surse pregătite. Martorii trebuie să termine cu succes și bucla CPU să expire. Testul pids folosește un singur părinte, maximum 128 încercări, copii care așteaptă cel mult 8 s, fără recursie. Celelalte programe sunt finite și au termene exterioare. Proba stdin trimite o linie sintetică. La inherited, părintele scrie un mesaj și iese, iar un copil moștenește stdout și așteaptă cel mult 12 s. Cererea trebuie să se încheie în mai puțin de 5 s de la primul octet, iar verificarea Docker să confirme dispariția workerului. Caută PASS pentru files, native, stdin, inherited, output, memory, pids, stop, disconnect, restart cu reap_ms, curățare și în final PASS 08+09. Un cod nenul sau o verificare lipsă impune investigație. Confirmă separat evenimentele OOM ale cgroup și refuzul la limita pids. O eroare de proces singură nu dovedește cauza.
6. Verifică pe gazdă că nu există workeri sau cgroup populate după fiecare terminare. Health trebuie să revină la active=queued=0 și cleanupBlocked=false. În jurnal caută worker_reaped și MANAGER_RESTART. Pentru o gazdă dimensionată corespunzător repetă cu `sudo ./infra/verify/operations.sh --apply --students 30`. Sunt admise 2–30 conturi. Nu extrapola de la patru. În timpul încărcării eșantionează health din altă sesiune și consemnează și latența maximă. Dacă un eșec întrerupe curățarea, verifică numai ID-urile sintetice imprimate și proprietatea din metadate. După remedierea daemonului și reconcilierea workerilor, folosește procedura de recuperare [03](DEPLOY-03.md). Nu elimina resurse după nume.
7. După curățare, repornește webul numai în laborator. Cu un cont sintetic verifică tastatura, statusul accesibil, Stop în coadă și în execuție, expirarea sesiunii, deconectarea și lipsa relansării. Verifică modificările în ambele sensuri terminal–Explorer, inclusiv după restart, diagnosticele clangd și reatașarea shell-ului. În timpul unei rulări sintetice oprește doar sandboxul acelui cont prin CLI administrativ. Verifică SANDBOX_RESTART, dispariția workerului și absența proceselor. Repetă pe Ubuntu Server după reboot. Nu porni pilotul înaintea [validării independente 04](VALIDATION-04.md) și a celorlalte condiții P0.
