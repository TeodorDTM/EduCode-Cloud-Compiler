# Instalarea managerului · Kubuntu și Ubuntu Server

**Stare la 18 decembrie 2026.** Instalarea npm din cache, compilarea extensiei Node-API și probele cu procese simulate au trecut. Pe Kubuntu, operatorul a confirmat toate cele trei verificări de acces. Fluxul integrat s-a oprit la verificarea stocării. [Contractul și limitele](MANAGER-03.md) și [riscurile reziduale](THREAT-03.md) descriu exact ce poate face un web compromis.

## Pregătire

Folosește o gazdă de laborator dedicată, fără elevi sau date reale, cu Node 22 la /usr/bin/node, antetele corespunzătoare în /usr/include/node, npm, compilator C, Python 3.11+, systemd și iproute2. Pornește din rădăcina unei clone curate și verificate, la revizia de instalat. Unitățile presupun instalare nativă, fără Compose. Nu porni manual Express dintr-un cont cu acces la Docker. Nu monta niciun socket al daemonului în web.

Pregătește [infrastructura](../infra/README.md) și [profilul 01](SANDBOX-01.md). Sunt obligatorii Docker rootful local cu API v1.44 și overlay2, runsc cu DirectFS dezactivat, cgroup v2, XFS cu prjquota pe LUKS inclusiv pentru fișierul loop, planurile, filtrul și DNS active. t11 singur nu probează criptarea. Nu continua pe XFS necriptat. Imaginea trebuie să conțină /educode-init static. Dacă lipsește, [reconstruiește imaginile](../docker/CONTAINERS.md) pe gazda de test. Daemonul trebuie să asculte numai pe socketul local al grupului docker. Elimină proxy-urile către Docker, endpointurile TCP și orice cale alternativă la daemon sau containerd. Nu partaja cu webul configurații, SSH, ACL-uri, grupuri privilegiate, sudo, copii de siguranță sau directoare de administrare.

Din checkout, ca utilizator obișnuit

```bash
npm ci
npm run build:manager
npm test
npm run test:loopback
git status --short
```

Cu un cache complet, comanda de instalare verificată fără internet a fost `npm_config_build_from_source=true npm_config_nodedir=/usr npm ci --offline --no-audit --no-fund`. Compilarea produce numai `manager/build/peer.node`, ignorat de Git. Recompilează pentru arhitectura și instalarea Node de destinație.

## Instalare de laborator

Operatorul instalează unitățile. Comenzile următoare presupun o **instalare nouă**, cu /opt/educode, conturile de serviciu și /etc/educode/web.env nefolosite. La actualizare oprește întâi vechiul backend și toate serviciile și socketurile EduCode implicate, inclusiv vechiul verificator. Păstrează datele și configurația locală. Nu suprapune codul peste o instalare modificabilă de web. Înlocuiește doar codul și unitățile dintr-un checkout revizuit. Repornește și socketurile pentru schimbarea grupului verificatorului. Retrage vechile permisiuni de daemon și repornește toate procesele care le-au moștenit. Nu migra datele prin aceste probe.

```bash
sudo useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin educode-web
sudo useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin educode-manager
sudo install -d -o root -g root -m 0755 /opt/educode /etc/educode
git archive HEAD backend shared manager frontend package.json package-lock.json |
  sudo tar -x --no-same-owner -C /opt/educode
tar -cf - node_modules manager/build/peer.node |
  sudo tar -x --no-same-owner -C /opt/educode
sudo install -d -o root -g root -m 0755 /opt/educode/infra/verify
sudo install -o root -g root -m 0644 infra/{educode.env,plans.conf,student.py,egress.py,sandbox_host.py} /opt/educode/infra/
sudo install -o root -g root -m 0644 infra/verify/manager_flow.js /opt/educode/infra/verify/
sudo chmod -R go-w /opt/educode/{backend,shared,manager,frontend,node_modules,infra}
sudo install -d -o educode-web -g educode-web -m 0700 /opt/educode/data
sudo install -o root -g root -m 0644 infra/educode-{verify,manager}.{socket,service} infra/educode-web.service /etc/systemd/system/
```

Folosește aceleași valori revizuite pentru educode.env și plans.conf în checkout și la instalare. Numai unitatea managerului adaugă grupul docker. Grupurile principale ale celor două conturi trebuie să fie private. Directorul data este singurul director al aplicației inscriptibil de web. Verificatorul separă crearea și ștergerea ca root de procesul managerului. Niciun serviciu nu trebuie să încarce cod din data.

Pentru un laborator izolat, creează o configurație minimă o singură dată. Originea HTTPS de mai jos este rezervată laboratorului. Nu expune portul 3000 public. Probele nu folosesc SMTP, OAuth sau autentificările reale. Pentru test manual din browser configurează întâi proxy-ul HTTPS și originea exactă. Înlocuiește configurația sintetică la instalarea pe server.

```bash
sudo sh -ec 'umask 077; set -C; { echo APP_URL=https://localhost; printf "JWT_SECRET="; openssl rand -hex 32; } > /etc/educode/web.env'
sudo systemctl daemon-reload
sudo systemctl enable --now educode-verify.socket educode-manager.socket
sudo systemctl enable --now educode-web.service
```

Fișierul web.env trebuie să rămână root:root 0600. Păstrează NODE_ENV din unitate. Nu copia .env din alt mediu. Managerul și verificatorul se activează la cerere. Nu activa serviciile lor direct. Nu relaxa controalele în caz de refuz.

## Verificarea instalării înainte de probe

Dacă versiunea inițială a probei a afișat `KeyError` înainte de primul `PASS`, verifică întâi conturile locale. Comenzile următoare sunt doar de citire și nu necesită sudo.

```bash
for user in educode-web educode-manager nobody; do
  getent passwd "$user" >/dev/null || echo "Cont negăsit — $user"
done
getent group docker >/dev/null || echo "Grup negăsit — docker"
```

Dacă lipsesc conturile EduCode, verifică [instalarea de laborator](#instalare-de-laborator) integral, inclusiv copierea fișierelor și activarea unităților. Într-o instalare parțială păstrează conturile și configurația existente. Pentru `nobody` verifică rezolvarea contului de sistem pe Kubuntu. Nu adăuga utilizatorul web în grupul docker. Proba de acces nu creează resurse de elev. Dacă se oprește, operatorul `&&` împiedică pornirea probei de flux.

## Prima probă pe Kubuntu · 18 decembrie 2026

- **manager-access · ran: passed.** Proprietari și mod 0660 corecte, web fără acces la daemon și la verificator, manager accesibil, UID și GID străine refuzate.
- **manager-flow · ran: failed.** Managerul a refuzat `open` cu `SANDBOX_UNVERIFIED`, `failedChecks=["storage"]`, fără ID de container. Proba de curățare a trecut. Nu s-au verificat pornirea, Workspace, terminalul sau Run pe această instalare.
- **manager-flow --diagnose · refuz confirmat pe Kubuntu.** La revizia `4be6a97`, operatorul a obținut `Refuz în jurnal · open · storage` pentru aceeași încercare. Verificarea locală a raportat că nu a putut confirma criptarea LUKS. În aceste condiții, comanda de diagnostic se termină intenționat cu un cod nenul. Reia `manager-flow.sh --apply` numai după ce stocarea laboratorului îndeplinește cerința de criptare.
- Operatorul a confirmat că fișierul loop XFS se afla pe o partiție ext4 direct pe disc, fără mapare LUKS. Cotele XFS și filtrul nu înlocuiesc această garanție. Folosește o gazdă de laborator cu suportul stocării deja criptat. Păstrează intacte datele și verificările existente.

Pentru diagnosticarea unei încercări anterioare, înlocuiește `ID_SINTETIC` cu identificatorul temporar de 31 de cifre afișat la rularea respectivă.

```bash
sudo ./infra/verify/manager-flow.sh --diagnose ID_SINTETIC
```

Comanda este doar de citire. Afișează ultimul refuz recunoscut din jurnal pentru ID-ul indicat și verifică starea **actuală** a criptării din configurația checkout-ului. Nu contactează Docker, nu creează medii și nu schimbă stocarea. Dacă jurnalul a expirat, verificarea LUKS funcționează în continuare. Aceste modificări de diagnostic se folosesc din checkout fără reinstalarea serviciilor.

## Probe manuale pe Kubuntu

Rulează în ordine, în checkout-ul instalat, numai în laborator. Scripturile fără `--apply` descriu proba. Sunt separate de suita t01–t11 și nu înlocuiesc RESULTS.md. Înregistrează rezultatele separat, cu versiunea Node și versiunile Docker și runsc.

```bash
sudo ./infra/verify/manager-access.sh --apply &&
sudo ./infra/verify/manager-flow.sh --apply
```

Prima probă cere procesul web real. Verifică proprietarii și permisiunile, identitatea, grupurile, privilegiile și variabilele procesului live, configurațiile uzuale și listenerii daemonului. Un proces cu identitatea web în afara protecțiilor suplimentare systemd trebuie să primească EACCES la daemon și verificator și răspuns de protocol de la manager. Două conexiuni cu acces la nivelul grupului, dar cu UID sau GID greșit, trebuie să primească BAD_PEER. Un proxy ascuns ori acreditări stocate în altă parte necesită și auditul operatorului.

A doua probă verifică întâi suportul LUKS prin aceeași funcție ca laboratorul complet. La refuz se oprește înainte de a cere un cont sintetic. Managerul verifică independent toate garanțiile din sarcina 01. După acest control proba folosește clientul aplicației sub UID/GID web, fără SQLite. Generează un ID numeric de 31 de cifre, în afara intervalului de conturi SQLite și compatibil cu verificatorul. Verifică absența resurselor înainte de creare, confirmă etichetele și runsc prin inspecție și încearcă ștergerea prin manager inclusiv după erori. Nu pornește și nu execută programe direct prin CLI. La succes se obțin codul 0 și următoarele mesaje, plus identificatorul temporar.

```text
PASS · socketuri root:educode-web și root:educode-manager, 0660
PASS · web fără acces la Docker și verificator, manager accesibil
PASS · UID și GID străine refuzate de manager
PASS · suportul stocării EduCode este protejat prin LUKS
PASS · pornire runsc prin manager
PASS · creare, editare și citire Workspace
PASS · terminal interactiv și revalidare
PASS · Run Python cu intrare, ieșire și cod final
PASS · resurse temporare șterse
```

La eșec verifică local `sudo journalctl -u educode-manager.service -u educode-verify.service --since '10 minutes ago'`. Verifică orice `stop_failed` sau `unidentified`. Dacă lipsește confirmarea de curățare, inspectează ID-ul sintetic afișat și starea privată. Numai după confirmarea proprietarului folosește `sudo ./infra/student-delete.sh ID_SINTETIC --yes` pentru recuperare. Nu elimina manual volume după nume. O operație deja expediată poate continua după întrerupere.

Pentru proba de indisponibilitate, pe aceeași gazdă fără utilizatori oprește simultan serviciul și socketul prin `sudo systemctl stop educode-manager.socket educode-manager.service`. Verifică dintr-o sesiune sintetică existentă răspunsul 503 și mesajul „Managerul mediului de lucru este indisponibil” la deschiderea unui terminal sau la Run. Reactivează prin `sudo systemctl start educode-manager.socket`. Repetă probele după reboot și pe Ubuntu Server înainte de pilot. Urmărește separat latența, clangd, proiectele C/C++, expirarea terminalelor și limitele sub încărcare.
