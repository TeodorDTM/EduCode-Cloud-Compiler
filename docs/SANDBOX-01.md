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
4. După start și la fiecare exec sau reatașare, procesul gazdă compară `runsc state` cu ID-ul și PID-ul Docker, verifică UID-ul procesului gazdă și citește limitele cgroup v2. Apoi `runsc events --stats` cere prin RPC numărul de sarcini din nucleul invitat. Cere răspuns JSON de tip `stats`, ID identic și `data.pids.current` întreg pozitiv. Se folosesc [comanda runsc](https://github.com/google/gvisor/blob/master/runsc/cmd/events.go), [apelul către sandbox](https://github.com/google/gvisor/blob/master/runsc/container/container.go) și [implementarea din Sentry](https://github.com/google/gvisor/blob/master/runsc/boot/events.go). Un container runc obișnuit nu oferă acest canal Sentry pentru ID-ul și PID-ul lui. Sudo din invitat nu are acces la binarul, starea sau socketul de control de pe gazdă. [Documentația gVisor](https://gvisor.dev/docs/user_guide/quick_start/docker/#verify-the-runtime) avertizează că mesajele dmesg pot fi imitate. Nici uname, fișierele din invitat sau rezultatul scriptului DNS nu autorizează execuția.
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

Pe gazda dedicată de laborator cu [infrastructura existentă](../infra/README.md), filtrul activ, XFS, imaginea de bază și configurația DNS deja verificate, reconstruiește imaginea finală. Folosește un checkout de încredere, fără date reale.

```bash
sudo docker --context default build -f docker/Dockerfile -t eccc-student-env .
sudo ./infra/verify/t11-sentry.sh --apply
```

Scriptul creează un singur cont aleatoriu `zz-test-`, verifică două porniri ale aceleiași instanțe și încearcă ștergerea în toate cazurile. Fără `--apply` afișează doar simularea. Nu modifică raportul celorlalte probe. Ieșire așteptată cu cod 0

```text
PASS 1/2 · runsc, Sentry, cgroup v2, PID greșit refuzat, oprire
PASS 2/2 · runsc, Sentry, cgroup v2, PID greșit refuzat, oprire
PASS t11 · Sentry confirmat după repornire, resurse temporare șterse.
```

Dacă t11 refuză, verifică [rădăcina OCI folosită de Docker](https://gvisor.dev/docs/user_guide/debugging/#stack-traces), aici `/run/docker/runtime-runsc/moby`, versiunea runsc și formatul statisticilor. Confirmă că UID-ul raportat pe gazdă este nenul și că cgroup v2 corespunde profilului. Proba folosește ciclul de viață CLI și sondează Sentry independent de instalarea serviciului. Nu validează integrarea web sau criptarea.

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
