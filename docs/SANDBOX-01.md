# Verificarea mediului Linux · sarcina 01

Backendul refuză operația dacă Docker, verificatorul local sau o dovadă obligatorie lipsesc. Răspunsul HTTP este 503 cu `SANDBOX_UNVERIFIED`. Terminalul și Run afișează „Mediul de lucru nu a putut fi verificat.” Run primește și evenimentul de finalizare. Nu există mod de ocolire, nici în dezvoltare.

## Cine poate porni ceva

| Loc | Operație |
|---|---|
| `backend/server.js`, `services/oauthService.js` | La autentificare folosesc ID-ul numeric din baza de date și instanța deja salvată. Rutele HTTP și evenimentele Socket.IO folosesc identitatea din sesiunea verificată. |
| `services/containerRuntime.js` | `ensureSandboxVerified` deține toate apelurile Dockerode de pornire, creare și pornire de exec. Inspectează containerul și rețeaua după ID complet. Verifică și legătura dintre exec și container. La refuz încearcă oprirea imediată. |
| `services/dockerService.js` | Autentificare, directoare, terminal, clangd, compilare, diagnostic și Run. Fiecare comandă trece separat prin verificator. |
| `services/workspaceFiles.js`, `projectDirectories.js`, `fileManagement.js` | Citire, scriere, previzualizare, proiecte, Explorer și upload prin aceeași funcție. |
| `services/terminalSessions.js` | Înainte de reluarea unui flux Docker verifică din nou mediul și compară instanța, ID-urile, PID-ul și momentul pornirii. La refuz închide fluxul înainte de redarea istoricului. |
| `scripts/installLanguageTools.js`, `scripts/migrateSudoRuntime.js` | Instalarea folosește un exec verificat ca student cu sudo în invitat. Migrarea istorică și repornirea ei de recuperare sunt blocate. |
| `services/accountDeletion.js` | Inventariază și șterge numai resurse istorice. Resursele administrate sunt șterse prin verificatorul local. Nicio pornire la ștergere. |
| `infra/sandbox_host.py` | Verifică Docker, runsc, XFS, cgroup v2 și filtrul. Refolosește `student.py` pentru crearea oprită și ștergere. Nu primește căi sau comenzi de la client. Scripturile CLI de laborator rămân operații administrative independente. |

## Ce dovedește verificarea

1. Procesul web cere dovada prin `/run/educode-verify.sock`. Numai prima autentificare fără ID salvat poate cere crearea cu planul `free`. Verificatorul refuză o stare incompletă, o coliziune sau pierderea instanței. Nu recreează datele la eroare.
2. Pentru fiecare cerere verifică înregistrarea runsc din daemon și configurația locală, proiectele XFS și limitele de octeți și inode față de planul activ, moștenirea, montările, dispozitivul criptat, bridge-ul, gateway-ul și politica egress activă. Eticheta Docker păstrează planul inițial. Profilul CLI folosește [capabilitățile implicite Docker](https://docs.docker.com/engine/containers/run/#runtime-privilege-and-linux-capabilities), fără adăugări sau eliminări explicite. Orice suprascriere a acestor liste sau a opțiunilor de securitate este refuzată.
3. Un container oprit nu are un Sentry activ. Înainte de start verificatorul acceptă numai imaginea înregistrată și comanda statică `/educode-init`, fără shell, încărcător dinamic, healthcheck sau repornire automată. Verifică absența unei copii ori ștergeri a fișierului în stratul inscriptibil. Procesul așteaptă semnale și nu citește configurația elevului.
4. După start și la fiecare exec sau reatașare, procesul gazdă verifică UID, GID, mapările lor și limitele cgroup v2. Compară `runsc state` cu ID-ul și PID-ul Docker. Apoi `runsc events --stats` cere prin RPC numărul de sarcini din nucleul invitat. Cere răspuns JSON de tip `stats`, ID identic și `data.pids.current` întreg pozitiv. Se folosesc [comanda runsc](https://github.com/google/gvisor/blob/master/runsc/cmd/events.go), [apelul către sandbox](https://github.com/google/gvisor/blob/master/runsc/container/container.go) și [implementarea din Sentry](https://github.com/google/gvisor/blob/master/runsc/boot/events.go). Un container runc obișnuit nu oferă acest canal Sentry pentru ID-ul și PID-ul lui. Sudo din invitat nu are acces la binarul, starea sau socketul de control de pe gazdă. [Documentația gVisor](https://gvisor.dev/docs/user_guide/quick_start/docker/#verify-the-runtime) avertizează că mesajele dmesg pot fi imitate. Nici uname, fișierele din invitat sau rezultatul scriptului DNS nu autorizează execuția.
5. Docker este reinspectat înainte de start și între crearea și lansarea exec. Nu se păstrează rezultate pozitive în cache. Verificatorul ține blocările de configurare și administrare până la închiderea conexiunii. La pornire, actualizarea DNS folosește programul existent al operatorului abia după confirmarea live. Cererea de verificare are termen de 10 s, fiecare comandă runsc de 2 s și oprirea de urgență de 1,5 s.

**Limita de încredere.** Gazda, Docker, runsc instalat, imaginea construită de operator și metadatele private trebuie să fie de încredere. Docker nu oferă o tranzacție comună pentru inspect și start. ID-urile complete, blocările și reinspectarea reduc intervalul de cursă. Un administrator care modifică direct daemonul, cotele sau firewallul în afara blocărilor poate invalida dovezile. Operațiile deja lansate nu sunt monitorizate continuu. Un daemon indisponibil poate împiedica oprirea. Verifică urgent `stop_failed` sau `unidentified`. Sarcina 03 rămâne necesară deoarece Node încă are acces direct la daemon. Nu acorda sudo sau CAP_NET_ADMIN procesului web.

Fiecare decizie scrie un eveniment JSON `sandbox_verification` cu data UTC, ID-ul numeric, ID-ul containerului dacă este cunoscut, operația, rezultatul, verificările eșuate și rezultatul opririi. Nu se salvează comenzile, codul, căile, parolele, ieșirea brută sau datele de contact. Backendul nu creează o bază nouă de jurnale. Înaintea pilotului stabilește accesul, rotația și termenul de ștergere pentru colectorul de stdout, inclusiv copiile de siguranță. Ștergerea contului nu elimină jurnalele externe.

## Verificare offline

Din rădăcina proiectului, cu Node 22 și Python 3.11+ pentru testele noi, fără daemon sau privilegii.

```bash
npm run test:sandbox
python3 -IB infra/verify/test_offline.py
node --test tests/build-diagnostics.test.js tests/workspace-tab-order.test.js frontend/qa/regression.test.cjs
```

Testul structural inventariază apelurile Docker din backend. Este un control de regresie pentru surse, fără garanții împotriva codului ascuns intenționat. Testele cu Docker simulat verifică și ordinea efectivă a apelurilor, schimbarea configurației între faze și refuzul după o compilare reușită.

## Kubuntu · proba reală a Sentry

**t11 pe profilul cu DirectFS dezactivat — ran: passed.** La 17 decembrie 2026, operatorul a rulat proba pe Kubuntu cu `runsc release-20261207.4` (OCI 1.2.1). Ambele porniri ale aceluiași container au confirmat Sentry, mapările UID/GID și limitele cgroup v2. Verificatorul a respins PID-ul greșit în ambele cicluri. Sudo a funcționat în invitat, containerul s-a oprit de fiecare dată, iar proba a șters resursele temporare.

**Rezultat pe profilul inițial — ran: failed.** Pe Kubuntu, a doua rulare a indicat `host_uid_zero · sentry=confirmed`. Sentry a răspuns, dar procesul său avea cel puțin un UID zero pe gazdă. Acest rezultat nu dovedește o evadare din container.

Profilul cere acum `--overlay2=none --allow-suid=true --directfs=false` atât în configurația Docker, cât și în daemon. În [versiunea instalată](https://github.com/google/gvisor/blob/release-20261207.4/runsc/config/flags.go#L162), DirectFS este activ implicit. Cu Docker pornit de root, fără rețea gazdă și cu DirectFS dezactivat, [runsc pornește Sentry într-un spațiu de utilizatori separat](https://github.com/google/gvisor/blob/release-20261207.4/runsc/sandbox/sandbox.go#L1341-L1434). Se cer toate cele patru valori UID și GID egale cu 65534 și [o singură mapare](https://man7.org/linux/man-pages/man7/user_namespaces.7.html) `65534 65534 1` în fiecare dintre `uid_map` și `gid_map`, citite din `/proc` pe gazdă. Operațiile cu multe fișiere [pot deveni mai lente](https://gvisor.dev/blog/2023/06/27/directfs/). Măsoară compilarea pe hardware-ul țintă.

### Reproducerea probei

Folosește gazda dedicată cu [infrastructura existentă](../infra/README.md), filtrul activ, XFS și DNS verificate, fără date reale. Din rădăcina unui checkout de încredere, construiește imaginea dacă lipsește sau dacă nu conține programul static `/educode-init`.

```bash
sudo docker --context default build -f docker/Dockerfile -t eccc-student-env .
```

Dacă profilul este deja activ, rulează doar comanda t11. Pentru trecerea de la profilul inițial, rulează ambele comenzi într-o fereastră de mentenanță. Configurarea folosește pachetul instalat, refuză containerele active, salvează configurația înainte de înlocuire și **repornește Docker**. Modificarea se aplică tuturor containerelor care folosesc intrarea `runsc`. Implicit rămâne `runc`.

```bash
sudo ./infra/setup-gvisor.sh --configure-only --apply &&
sudo ./infra/verify/t11-sentry.sh --apply
```

Scriptul t11 creează un singur cont aleatoriu `zz-test-` și încearcă ștergerea în toate cazurile. Testează compatibilitatea sudo după confirmarea izolării pe gazdă. Fără `--apply` afișează doar simularea. Nu modifică raportul celorlalte probe. La succes întoarce codul 0 și afișează liniile de mai jos, confirmate pe Kubuntu.

```text
PASS 1/2 · Sentry, UID/GID izolate, cgroup v2, PID greșit refuzat, sudo, oprire
PASS 2/2 · Sentry, UID/GID izolate, cgroup v2, PID greșit refuzat, sudo, oprire
PASS t11 · Sentry confirmat după repornire, resurse temporare șterse.
```

### Persistență și izolare cu DirectFS dezactivat

Operatorul a repetat ambele probe pe Kubuntu la 17 decembrie 2026, după reconfigurarea runsc. Rezultatele sunt în ultimele două secțiuni din `infra/verify/RESULTS.md`.

| Probă | Rezultat | Ce s-a confirmat |
|---|---|---|
| t02-persistence | ran: passed | După oprire și repornire, același container a păstrat pachetul instalat local prin APT, starea dpkg și fișierele din sys și home. |
| t08-isolation-smoke | ran: passed | Containerul a rulat fără mod privilegiat, cu o singură montare pentru home. Sudo a funcționat în invitat. Fișierul martor de pe gazdă și socketul Docker au rămas inaccesibile la căile testate. |

Pentru reproducere, pornește din directorul proiectului. Ambele scripturi adaugă rezultate la raport. Exemplu pentru checkout-ul de pe Kubuntu

```bash
cd ~/EduCode &&
sudo ./infra/verify/t02-persistence.sh &&
sudo ./infra/verify/t08-isolation-smoke.sh
```

### Verificări rămase

Probele t02, t08 și t11 folosesc scripturile administrative. Integrarea backendului cu serviciul de verificare, criptarea și durata operațiilor pe hardware-ul țintă se verifică separat. Înainte de pilot, repetă suita completă cu noul profil. Arhivează raportul anterior deoarece `run-all.sh` îl înlocuiește.

### Diagnostic t11

La refuz, păstrează doar liniile `FAIL t11`. Ele indică ciclul (`0/2` pentru pregătire), pasul, controlul gazdei dacă este disponibil și motivul. Un eșec la curățare apare pe o linie separată.

| Motiv | Ce verifici |
|---|---|
| `oci_state_missing`, `oci_state_ambiguous`, `oci_state_unsafe` | [Docker poate folosi directorul runtime-runc](https://github.com/moby/moby/blob/master/daemon/runtime_unix.go#L52-L60) și pentru runsc. Verificatorul caută [fișierul de stare al ID-ului complet](https://github.com/google/gvisor/blob/master/runsc/container/state_file.go#L425-L434) într-un singur director dintre [`/run/docker/runtime-runc/moby`](https://gvisor.dev/docs/user_guide/observability/) și [`/run/docker/runtime-runsc/moby`](https://gvisor.dev/docs/user_guide/debugging/#stack-traces). Directorul și fișierul trebuie să aparțină lui root, fără legături simbolice sau drept de scriere pentru grup ori alții. Ambele comenzi folosesc exclusiv runsc și aceeași cale. |
| `runtime`, `host_uid_*`, `host_gid_*`, `uid_map*`, `gid_map*` | Verifică cele trei opțiuni runsc, versiunea binarului și mapările procesului pe gazdă. Menține refuzul la orice abatere, inclusiv dacă apare `sentry=confirmed`. |
| `cgroup_scope`, `cpu.max`, `memory.max`, `memory.swap.max`, `pids.max` | Verifică apartenența procesului și limita indicată în cgroup v2. La refuzul unui control cgroup, câmpul suplimentar `sentry` arată rezultatul unei sonde independente, fără a autoriza execuția. |
| `runsc_state_*`, `runsc_events_*`, `runsc_pid_mismatch` | Verifică versiunea runsc, starea, PID-ul și formatul statisticilor. Pasul `pid` trece numai la refuzul explicit al PID-ului greșit. O eroare JSON eșuează proba. |

## Instalarea verificatorului pentru testul integrat

Pe gazda izolată, folosește un grup dedicat `educode-backend` în care se află numai serviciul web. Socketul autorizează operații administrative de creare și ștergere pentru ID-uri numerice. Instalează numai fișiere revizuite și deținute de root, într-un director cu părinți protejați. Sunt necesare și schimbările locale pentru egress din `student.py` și `egress.py`. Acestea au rămas în afara commiturilor sarcinii 01. Verifică `educode.env` și planurile înainte de instalare.

```bash
sudo install -d -o root -g root -m 0755 /opt/educode/infra
sudo install -o root -g root -m 0644 infra/{educode.env,plans.conf,student.py,egress.py,sandbox_host.py} /opt/educode/infra/
sudo install -o root -g root -m 0644 infra/educode-verify.{socket,service} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now educode-verify.socket
```

Pentru actualizări repornește și `educode-verify.service`. Verificatorul acceptă stocare în spatele unei mapări LUKS active, inclusiv un fișier loop protejat de LUKS. O gazdă cu XFS necriptat va fi refuzată chiar dacă t11 trece. Recuperarea cheilor și criptarea backupurilor rămân la sarcina 07. Nu migra implicit containerele vechi.

Pe Kubuntu și Ubuntu Server verifică deschiderea cu un cont sintetic, oprirea și repornirea, editarea, compilarea, Run, clangd și reatașarea terminalului. Verifică refuzul fără socketul de verificare, filtre sau cote și repetă probele de izolare după restartul gazdei. Măsoară durata pe hardware-ul țintă. Păstrează accesul comun blocat până la închiderea riscurilor P0.
