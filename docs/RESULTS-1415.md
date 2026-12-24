# Rezultate și laborator · 14 și 15

Bază main la `4e6c405`, ramură `codex/reconnect-1415`. [Plan](PLAN.md) · [Protocol și matrice de supraviețuire](LIVE-1415.md) · [Limite](LIMITS-0809.md#reconectare-14-și-15) · [Amenințări și constatări](THREAT-1415.md). Acceptarea pentru pilot rămâne blocată. Aprobări solicitate pentru grația inițială de 15 s, 4 shell-uri per elev și 32 global, 30 min de inactivitate, 12 h durată maximă și oprirea generației personale la curățarea unui shell.

## Inventar

| Componentă | Fișiere schimbate |
|---|---|
| Verificator și manager | infra/sandbox_host.py și manager/{containerRuntime,engine,interactive,jobs,limits,main,publication,sandboxHost,server,workers}.js |
| Web | backend/server.js și backend/services/{containerRuntime,dockerService,interactive,terminalSessions}.js |
| Interfață | frontend/{workspace,terminal}.html, frontend/css/live.css și frontend/js/{live,script_terminal,script_workspace,workspace-tabs,workspace-terminals}.js |
| Probe locale | tests/{interactive-fixture.cjs,interactive.test.js,reconnect.loopback.test.js}, frontend/qa/{live.test.cjs,live-serve.cjs,live-browser.js}, tools/run_tests.py |
| Probe pe gazdă | infra/verify/{reconnect.sh,reconnect.py,reconnect.js,publication.py,test_reconnect_lab.py}, infra/setup-storage.sh, infra/volume.py și infra/verify/test_volume.py |
| Documentație | docs/{PLAN,LIVE-1415,THREAT-1415,RESULTS-1415,LIMITS-0809,MANAGER-03,THREAT-0809,RESULTS-1011,STORAGE-07}.md |

Lista exactă se obține cu `git diff --name-only 4e6c405 HEAD`. Fără dependențe, migrări sau schimbări de imagine. Extensia nativă se reconstruiește pentru versiunea Node instalată pe gazdă.

## Probe locale

Node 22.22.1, Linux. Testele folosesc exclusiv date sintetice, fluxuri simulate, SQLite în memorie și porturi loopback. Fără sudo, acces la daemonul Docker, runsc real, repornire de serviciu sau semnale către procese reale pentru simularea căderilor. Pe sistem sunt instalate comenzile Docker, runsc, XFS, jq și ShellCheck. Nu s-au verificat configurația sau izolarea reală.

| Comandă | Rezultat local |
|---|---|
| `npm run build:manager` | Compilare reușită |
| `npm test` | 637/637. Infra 56, storage 128, sandbox-host 58, sandbox-node 126, manager 176, build-tabs 4, app 47, frontend 33, tooling 9 |
| `npm run test:frontend` | 33/33, incluse în offline |
| `npm run test:loopback` | 56/56. Total distinct 693 față de 658 inițiale |
| `bash -n infra/verify/reconnect.sh`, `shellcheck -x infra/verify/reconnect.sh`, `./infra/verify/reconnect.sh --dry-run` | Reușite. Modul implicit este simulare |
| Chrome headless, interfață locală | Run, cădere, reconectare, Stop, nerepetarea ieșirii, expirare, terminal nou în proiect, tastatură și reload cu același ID au trecut. Monaco, xterm și socketurile sunt simulate |

[Probele de manager](../tests/interactive.test.js) includ curse între porniri, refuz de profil modificat, expirare în coadă, control, reatașare, ieșire UTF-8, pierdere de istoric, motivele de finalizare, limite, intrare și curățare. [Testul local](../tests/reconnect.loopback.test.js) folosește WebSocket real cu sesiuni și Socket.IO. Închide ambele conexiuni, închide serverul, încarcă din nou modulul backend și creează alt client către același manager simulat. Verifică directorul și variabila dintr-un PTY simulat, un singur start, intrarea duplicată și ieșirea exactă. Nu repornește sistemul de operare sau Node. [Testele interfeței](../frontend/qa/live.test.cjs) injectează pierdere, dublare, reordonare, temporizări și confirmări pierdute.

Pentru repetarea probei Chrome rulează în două terminale separate. Serverul se oprește la Enter sau după 5 minute. Clientul blochează cererile externe.

```bash
node frontend/qa/live-serve.cjs
```

```bash
dev-browser -b educode-live-qa --headless --idle-timeout 2m --quiet-page -t 25 run frontend/qa/live-browser.js
```

## Reluare după „Instalare incompletă sau diferită”

Pe Kubuntu, operatorul a confirmat simularea și a oprit webul. Prima încercare cu --apply s-a oprit la comparația codului. Nu s-a creat niciun cont sintetic, nu s-a repornit managerul și comanda health de după && nu s-a executat. Compararea separată a celor 58 de fișiere de program a găsit 11 absente și 32 diferite în /opt/educode. Arhiva de la pasul 4 le include pe toate. Fișierele package.json, package-lock.json, educode.env, plans.conf și egress.py au corespuns la verificarea locală.

1. Lasă webul oprit. Din rădăcina proiectului verifică starea curentă, fără sudo. Ultima comandă trebuie să refuze instalarea veche. Compară și fișierele 14–15, inclusiv permisiunile lor, și unitățile manager și web. Nu contactează Docker sau systemd.

```bash
cd /home/teodor/EduCode
git status --short --branch
free -h
cat /proc/swaps
findmnt --mountpoint /srv/educode -o TARGET,FSTYPE
./infra/verify/reconnect.sh --check-install
```

2. Pe laboratorul dedicat și gol, urmează [reluarea instalării existente 03 și 07](RESULTS-1011.md#reluarea-pe-instalarea-existentă-03-și-07). Dacă volumul este închis, începe la pasul 3. Verifică memoria înainte de dezactivarea swapului global. Deschide numai volumul existent. Nu inițializa și nu migra date. Dacă volumul este deja montat și sănătos, păstrează-l deschis și oprește webul, managerul, verificatorul și socketurile lor înainte de pasul 4.
3. Execută integral pasul 4 din aceeași secțiune, inclusiv verificările cmp și reconstruirea extensiei. După actualizare, cere și `./infra/verify/reconnect.sh --check-install` cu rezultat `PASS · instalare 14+15 verificată`. La orice eroare păstrează serviciile oprite și verifică fișierele indicate.
4. Execută pasul 5 din aceeași secțiune. După succesul probelor 03 și confirmarea inventarului gol, continuă de la [pasul 4 pentru reconectare](#pași-în-ordine-pe-kubuntu). Instalarea corectă nu confirmă încă supraviețuirea sesiunilor.

## Fișă Kubuntu

**24 decembrie 2026 · probele automate 03 și 14–15 au trecut.** Operatorul a raportat toate cele șapte confirmări ale scriptului de reconectare, inclusiv curățarea, și a transmis starea managerului înainte și după probă. Codul instalat corespunde reviziei `d9e5a4f`. Până la `1cb3160` s-a schimbat doar acest raport. Transcriptul nu include ora exactă a probei finale, versiunile runtime, RSS sau timpii măsurați.

| Probă | Stare |
|---|---|
| Simulare inițială raportată de operator | result: passed |
| Prima verificare a instalării la --apply, înainte de crearea resurselor | result: failed · cod instalat diferit |
| Reluarea instalării, înainte de actualizarea codului | Deschidere LUKS întreruptă la prompt. [Reluare din open](STORAGE-07.md#diagnostic-la-deschidere). Fără confirmare health |
| Încercarea următoare de redeschidere | result: failed · luks_terminal înainte de cryptsetup. Vezi [verificarea terminalului](STORAGE-07.md#verificarea-terminalului-înainte-de-deblocare) |
| Verificarea terminalului cu sudo.ws | result: failed · grup de procese în fundal. Prima probă fără sudo a permis continuarea, fără PASS vizibil. Deschiderea și health nu au fost executate |
| Repetarea verificării terminalului pe Kubuntu | result: passed · operatorul a confirmat PASS atât direct, cât și cu sudo.ws |
| Redeschiderea volumului existent cu sudo.ws, 24 decembrie 2026 la 13:15:05 UTC | result: passed · open a raportat ok. Verificarea separată cu findmnt a confirmat XFS montat la /srv/educode |
| Verificarea stocării, 24 decembrie 2026 la 13:15:55 UTC | result: passed · health a confirmat encrypted true, mapping active și aes-xts-plain64. Acoperirea ultimei copii rămâne necunoscută (backup_status unknown) |
| Repetarea verificării instalării după redeschidere, înainte de actualizare | result: failed · operatorul a raportat din nou cod diferit. Comparația locală a confirmat 11 fișiere absente și 32 diferite |
| [Actualizarea de la pasul 4](RESULTS-1011.md#reluarea-pe-instalarea-existentă-03-și-07) pe Kubuntu | result: passed · operatorul a confirmat compilarea extensiei, verificările publication și reconnect cu --check-install și controlul instalat al stocării. Comparația separată a confirmat conținut identic pentru toate cele 58 de fișiere verificate |
| Repornirea serviciilor, manager-access, manager-flow și health după actualizare | result: passed · egress activ, identități verificate, LUKS și runsc confirmate. Workspace, terminal, Run Python și ștergerea resurselor au trecut |
| Client întrerupt 2 s, recuperare și Stop | result: passed · PASS inside. Recuperarea a început la următorul număr și Stop a încheiat Run cu motivul STOP |
| Client întrerupt 18,5 s, DISCONNECTED și eliminare | result: passed · PASS outside. După grația de 15 s, reluarea a primit starea finală cu motivul DISCONNECTED |
| Restart proces web dedicat în timpul unui Run și al unei sesiuni PTY | result: passed · PASS web. Procesul web înlocuit a reluat fluxurile de la cursor. Același shell a păstrat directorul și variabila de test |
| Restart manager, întreruperea Run și PTY, verificarea generației și a workerilor | result: passed · PASS manager. Ambele ID-uri au primit MANAGER_RESTART. Generația personală s-a schimbat și managerul a eliminat un worker Run |
| 32 solicitări de reatașare și limitare | result: passed · PASS storm. Au existat atât acceptări, cât și refuzuri. Contorul final RATE_LIMIT a fost 5 |
| Control după fiecare caz și eliminarea contului sintetic la final | result: passed · PASS curățare și PASS 14+15. Fără workeri etichetați sau repere restante. Scriptul a confirmat și dispariția containerului, a rețelei și a directorului contului de test |
| Inspecție independentă a proceselor Sentry și a cgroup-urilor vechi, măsurarea RSS și a latențelor | result: not run |
| Aplicație completă prin HTTPS, două file, accesibilitate, performanță și oprirea unității web instalate | result: not run |
| Repetare după reboot și pe Ubuntu Server | result: not run |

### Interpretarea rezultatelor

- Înainte și după probă, toate grupurile de operații aveau zero elemente active și zero în coadă. La final, `runs.active`, `runs.orphaned`, `sessions.active`, `sessions.detached`, `pendingUploads` și `pendingPublications` erau zero. `cleanupBlocked` și `shellCleanupBlocked` erau false. [Contorul reaped](../manager/workers.js) numără workerii deja eliminați. Restartul resetează contoarele, deci valoarea finală zero pentru expirări nu contrazice proba outside anterioară.
- Înainte de restart, `UNKNOWN_OPERATION=1` și `BAD_PEER=2` corespund refuzurilor cerute de [proba 03](DEPLOY-03.md#probe-manuale-pe-kubuntu). Crearea în Workspace a folosit [publicarea exclusivă prin linkat](RESULTS-1011.md#fluxul-03-confirmat-pe-kubuntu) după EINVAL la renameat2.
- Ambele verificări egress au raportat un bridge înainte de crearea contului sintetic respectiv. [Contorul filtrului](../infra/egress.py) include și [rețele istorice protejate](DEPLOY-07.md#transferul-filtrului). Numărul nu identifică rețeaua și nu justifică ștergerea ei.
- Unitatea educode-web.service a fost oprită pentru probă. PASS web acoperă înlocuirea procesului de test Socket.IO pe loopback. Restartul serviciului web instalat în timpul unei sesiuni HTTPS rămâne separat la pasul 6.

## Pași în ordine pe Kubuntu

1. Folosește exclusiv o gazdă de test dedicată, goală, cu profilul 07, LUKS2, XFS, cote, egress, runsc și imaginea operatorului. Oprește accesul extern și mentenanța concurentă. Folosește un checkout curat și revizuit. Oprește procedura la primul refuz. Nu copia baze de date, configurații private sau conturi reale.
2. Rulează local verificările de mai sus, `npm run check:repo`, `git status --short` și `./infra/verify/reconnect.sh`. Verifică mesajul Simulare.
3. Urmează [pașii 1–5 pentru instalarea 03 și 07](RESULTS-1011.md#pași-în-ordine-pe-kubuntu). Pasul 4 include acum și reconnect.js. Este obligatorie actualizarea simultană a verificatorului Python, a managerului, a webului și a paginilor. Confirmă că serviciile rulează codul instalat, că probele 03 au trecut și că nu au rămas sesiuni, workeri, intenții sau transferuri. Verifică și [08–09](RESULTS-0809.md) înainte de promovare.
4. Din rădăcina checkout-ului, numai pe laboratorul gol, rulează blocul următor. Scriptul cere explicit --apply și privilegii de operator, refuză argumentele suplimentare, verifică instalarea, webul oprit, preflight-ul dedicat și inventarul. Nu modifică firewall-ul, interfețele sau configurația rețelei.

```bash
./infra/verify/reconnect.sh --check-install &&
sudo systemctl stop educode-web.service &&
sudo ./infra/verify/reconnect.sh --apply &&
sudo -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

[Coordonatorul](../infra/verify/reconnect.py) alege un singur ID numeric sintetic de 31 cifre, verifică absența resurselor înainte de creare și lansează [clientul](../infra/verify/reconnect.js) sub UID/GID web, fără grupuri suplimentare. Rulează câte un proces web de test Socket.IO pe un port loopback efemer, autentificat cu o cheie aleatoare per proces. Folosește adaptorul real bindSocket, fără acces la baza aplicației. Oprirea forțată vizează exclusiv acel proces copil de test. Al doilea proces primește prin pipe numai ID-uri și cursoare. La al doilea incident repornește serviciul manager numai după ce confirmă inventarul sintetic. Timp total 360 s și până la 110 s pentru curățarea din finally. Clienții au termene proprii, maximum 45 s, respectiv 115 s pentru cele 32 de cereri. Pragurile inside și outside presupun grația propusă de 15 s.

5. Așteaptă liniile următoare, apoi health cu zero operații active și în coadă, zero sesiuni și Run active ori detașate, zero intenții și transferuri, cleanupBlocked și shellCleanupBlocked false. Contoarele cumulative pot fi nenule.

```text
PASS inside
PASS outside
PASS web
PASS manager
PASS storm
PASS curățare
PASS 14+15
```

Proba cere continuitatea numerelor emise de program, directorul /tmp și variabila de shell după restart web, MANAGER_RESTART după restart manager, refuz RATE_LIMIT în seria finală. După fiecare traseu cere zero workeri etichetați și jurnal gol. La cazurile PTY verifică schimbarea generației personale care conținea și un proces de fundal. Verifică separat dispariția proceselor Sentry și cgroup vechi pe gazdă conform [08–09](RESULTS-0809.md). Dacă apare un refuz ori curățarea nu se confirmă, lasă webul oprit. Verifică numai resursele ID-ului sintetic afișat și jurnalul operatorului, fără a șterge repere sau resurse după prefix. Nu repeta proba pe un inventar neclar.

6. După curățare, urmează [proba HTTPS](#probă-https-cu-serviciul-instalat) într-o instalare dedicată cu sesiune web exclusiv sintetică.
7. Notează separat revizia, ora UTC, versiunile, planul, durata de reconectare, RSS maxim, timpul de oprire, starea fiecărei probe și curățarea. Fără conținut, cookie-uri, chei sau ID-uri de reatașare. Repetă după reboot și pe Ubuntu Server. Pilotul depinde și de blocajele P0 din PLAN.

### Probă HTTPS cu serviciul instalat

Înainte de pornire confirmă [originea HTTPS, certificatul și proxy-ul WebSocket](RESULTS-1011.md#accesul-din-browser-pe-instalarea-de-laborator). Folosește un cont de test al aplicației. Scriptul a eliminat deja contul temporar folosit pentru proba automată. Pe gazda de laborator, în Konsole, rulează

```bash
sudo.ws systemctl start educode-web.service &&
sudo.ws systemctl is-active educode-web.service &&
sudo.ws -u educode-web /usr/bin/node /opt/educode/manager/health.js
```

În terminalul din Workspace rulează `cd /tmp && proba=reluare`. În același proiect salvează un fișier Python nou cu următorul conținut.

```python
import time

print("START", flush=True)
for i in range(1, 16):
    print(i, flush=True)
    time.sleep(1)
print("Scrie gata și apasă Enter", flush=True)
print("Primit", input(), flush=True)
```

1. Pornește Run o singură dată. După 3, comută doar fila în modul offline din DevTools pentru două secunde și revino online. Confirmă că interfața a detectat întreruperea. Dacă socketul a rămas conectat, marchează proba neconcludentă. Așteaptă mesajul, apoi scrie repede `gata` în Output. Cere START o singură dată, numerele 1–15 fără lipsuri sau duplicate, un singur răspuns `Primit gata`, cod 0 și butonul Run disponibil.
2. Repetă cu o rulare nouă, fără modul offline. După 3, în Konsole pe gazdă rulează `sudo.ws systemctl restart educode-web.service`. Măsoară durata întreruperii. Dacă revenirea are loc în cele 15 s de grație, cere aceeași continuitate. În terminalul Workspace verifică `pwd && echo "$proba"` după fiecare incident. Așteaptă /tmp și reluare fără a seta din nou variabila.
3. Pornește alt Run și deschide Workspace în a doua filă a aceluiași cont. Verifică preluarea controlului, notificarea primei file și Stop. Separat, verifică poziția în coadă, Ctrl+C, redimensionarea, revenirea după terminare, limita de ieșire, avertizarea la inactivitate, motivul expirării și activarea „Terminal nou” în același proiect prin Tab și Enter. Verifică efectul asupra celorlalte shell-uri ale aceluiași elev și testează pe PC slab cu cititor de ecran.
4. Elimină contul sintetic prin fluxul aplicației și confirmă din nou inventarul gol și starea managerului. Păstrează serviciul web oprit în afara sesiunii de laborator.
