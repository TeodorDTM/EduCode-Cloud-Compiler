# Instalarea managerului · Kubuntu și Ubuntu Server

**Stare la 18 decembrie 2026.** Instalarea npm din cache, compilarea extensiei Node-API și probele cu procese simulate au trecut. Pe Kubuntu, operatorul a confirmat toate cele trei verificări de acces. Fluxul integrat s-a oprit la verificarea stocării. [Contractul și limitele](MANAGER-03.md) și [riscurile reziduale](THREAT-03.md) descriu exact ce poate face un web compromis.

**Actualizare 07, 21 decembrie 2026.** Pe Kubuntu verificatorul instalat a confirmat LUKS2, XFS și cotele active după [corectarea interpretării raportului XFS](DEPLOY-07.md#reluarea-după-prima-montare). [Accesul și fluxul integrat](#fluxul-pe-luks2) au trecut pe volumul deschis. Pentru laboratorul Kubuntu deja instalat urmează [trecerea la LUKS2](DEPLOY-07.md), inclusiv schimbarea stocării pentru web, containerd și egress. Nu repeta crearea utilizatorilor. Pentru server nou instalează întâi codul, apoi revino la pașii 07 înainte de orice pornire cu date.

**Actualizare 10–11.** Pe un volum 07 existent, cu serviciile oprite și conturile deja create, rulează din checkout `sudo ./infra/setup-storage.sh open --apply` înainte de a porni serviciile actualizate. Aceasta verifică volumul și pregătește directorul privat manager-intents inclusiv pe un volum deja montat. Nu recrea volumul. Urmează [ordinea pentru laborator](RESULTS-1011.md).

## Pregătire

Folosește o gazdă de laborator dedicată, fără elevi sau date reale, cu Node 22 la /usr/bin/node, antetele corespunzătoare în /usr/include/node, npm, compilator C, Python 3.11+, systemd și iproute2. Pornește din rădăcina unei clone curate și verificate, la revizia de instalat. Unitățile presupun instalare nativă, fără Compose. Nu porni manual Express dintr-un cont cu acces la Docker. Nu monta niciun socket al daemonului în web.

Pregătește [infrastructura](../infra/README.md) și [profilul 01](SANDBOX-01.md). Sunt obligatorii Docker rootful local cu API v1.44 și overlay2, runsc cu DirectFS dezactivat, cgroup v2, XFS cu prjquota direct pe maparea LUKS2 educode-data, deasupra loop sau LV, planurile, filtrul și DNS active. t11 singur nu probează criptarea. Nu continua pe XFS necriptat. Imaginea trebuie să conțină /educode-init static. Dacă lipsește, [reconstruiește imaginile](../docker/CONTAINERS.md) pe gazda de test. Daemonul trebuie să asculte numai pe socketul local al grupului docker. Elimină proxy-urile către Docker, endpointurile TCP și orice cale alternativă la daemon sau containerd. Nu partaja cu webul configurații, SSH, ACL-uri, grupuri privilegiate, sudo, copii de siguranță sau directoare de administrare.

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

Operatorul instalează unitățile. Comenzile următoare presupun o **instalare nouă**, cu /opt/educode, conturile de serviciu și /srv/educode/private/web.env nefolosite. La actualizare oprește întâi vechiul backend și toate serviciile și socketurile EduCode implicate, inclusiv vechiul verificator. Păstrează datele și configurația locală. Nu suprapune codul peste o instalare modificabilă de web. Înlocuiește doar codul și unitățile dintr-un checkout revizuit. Repornește și socketurile pentru schimbarea grupului verificatorului. Retrage vechile permisiuni de daemon și repornește toate procesele care le-au moștenit. Nu migra datele prin aceste probe.

```bash
sudo useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin educode-web
sudo useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin educode-manager
sudo install -d -o root -g root -m 0755 /opt/educode /etc/educode
git archive HEAD backend shared manager frontend package.json package-lock.json |
  sudo tar -x --no-same-owner -C /opt/educode
tar -cf - node_modules manager/build/peer.node |
  sudo tar -x --no-same-owner -C /opt/educode
sudo install -d -o root -g root -m 0755 /opt/educode/infra/verify
sudo install -o root -g root -m 0644 infra/{educode.env,plans.conf,student.py,storage.py,egress.py,sandbox_host.py} /opt/educode/infra/
sudo install -o root -g root -m 0644 infra/verify/{manager_flow,operations,publication}.js /opt/educode/infra/verify/
sudo chmod -R go-w /opt/educode/{backend,shared,manager,frontend,node_modules,infra}
sudo install -o root -g root -m 0644 infra/educode-{verify,manager}.{socket,service} infra/educode-web.service /etc/systemd/system/
```

Folosește aceleași valori revizuite pentru educode.env și plans.conf în checkout și la instalare. Numai unitatea managerului adaugă grupul docker. Grupurile principale ale celor două conturi trebuie să fie private. Directorul /srv/educode/web de pe volumul verificat este singurul director persistent inscriptibil de web. Verificatorul separă crearea și ștergerea ca root de procesul managerului. Niciun serviciu nu trebuie să încarce cod din data.

Încarcă definițiile prin `sudo systemctl daemon-reload`. **Oprește aici instalarea 03** și urmează [pașii 07 pentru gazda aleasă](DEPLOY-07.md). Aceștia instalează și protecțiile Docker și containerd, pregătesc volumul și configurează /srv/educode/private/web.env root 0600 pe XFS criptat. În laboratorul gol folosește doar profilul web sintetic. Pe server păstrează NODE_ENV din unitate, originea HTTPS exactă și secretele aplicației independente de cheile 07. Managerul și verificatorul se activează la cerere prin socketuri.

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
- Operatorul a confirmat că fișierul loop XFS se afla pe o partiție ext4 direct pe disc, fără mapare LUKS. Cotele XFS și filtrul nu înlocuiesc această garanție. În configurația 07, LUKS2 se află în noul fișier loop de pe ext4. Păstrează intacte datele și verificările existente.

Pentru diagnosticarea unei încercări anterioare, înlocuiește `ID_SINTETIC` cu identificatorul temporar de 31 de cifre afișat la rularea respectivă.

```bash
sudo ./infra/verify/manager-flow.sh --diagnose ID_SINTETIC
```

Comanda este doar de citire. Afișează ultimul refuz recunoscut din jurnal pentru ID-ul indicat și verifică starea **actuală** a criptării din configurația checkout-ului. Nu contactează Docker, nu creează medii și nu schimbă stocarea. Dacă jurnalul a expirat, verificarea LUKS funcționează în continuare. Aceste modificări de diagnostic se folosesc din checkout fără reinstalarea serviciilor.

## Fluxul pe LUKS2

La 21 decembrie 2026 operatorul a repetat cele două probe pe Kubuntu, cu Docker Engine 29.10.2, overlay2, runsc release-20261207.4 și XFS prjquota pe LUKS2. După [separarea verificării de pornire](DEPLOY-07.md#verificarea-serviciilor-cu-dispozitive-izolate), ambele probe au trecut.

- `manager-access.sh` a confirmat proprietarii și modul 0660 al socketurilor, refuzul accesului direct din web la Docker și verificator, accesul la manager și respingerea identităților UID/GID greșite.
- `manager-flow.sh` a confirmat verificarea LUKS, pornirea runsc prin manager, crearea, editarea și citirea unui fișier în Workspace, terminalul interactiv cu revalidare, Run Python cu intrare, ieșire și cod final și curățarea resurselor.

Pe 22 decembrie, ora României, operatorul a repetat cu succes ambele probe după reboot, activarea volumului de înlocuire, blocare și deblocare manuală, [extinderea online la 33 GiB și schimbarea planului](DEPLOY-07.md#probe-de-creștere-și-recuperare-pe-kubuntu). Proba folosește un cont sintetic prin clientul backendului. Interfața din browser și afișarea erorii prin proxy în timpul blocării necesită verificări separate.

## Probe manuale pe Kubuntu

Rulează în ordine, în checkout-ul instalat, numai în laborator. Scripturile fără `--apply` descriu proba. Sunt separate de suita t01–t11 și nu înlocuiesc RESULTS.md. Înregistrează rezultatele separat, cu versiunea Node și versiunile Docker și runsc.

```bash
sudo ./infra/verify/manager-access.sh --apply &&
sudo ./infra/verify/manager-flow.sh --apply
```

Prima probă cere procesul web real. Unitatea web pornește cu `Type=exec`. Pentru refuzul la pornire din 23 decembrie urmează [reluarea cu unitatea actualizată](RESULTS-1011.md#reluarea-după-refuzul-de-identitate). Verifică proprietarii și permisiunile, identitatea, grupurile, privilegiile și variabilele procesului live, configurațiile uzuale și listenerii daemonului. Un proces cu identitatea web în afara protecțiilor suplimentare systemd trebuie să primească EACCES la daemon și verificator și răspuns de protocol de la manager. Două conexiuni cu acces la nivelul grupului, dar cu UID sau GID greșit, trebuie să primească BAD_PEER. Un proxy ascuns ori acreditări stocate în altă parte necesită și auditul operatorului.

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

Pentru proba de indisponibilitate, pe aceeași gazdă fără utilizatori oprește simultan serviciul și socketul prin `sudo systemctl stop educode-manager.socket educode-manager.service`. Verifică dintr-o sesiune sintetică existentă răspunsul 503 și mesajul „Managerul mediului de lucru este indisponibil” la deschiderea unui terminal sau la Run. Reactivează prin `sudo systemctl start educode-manager.socket`. Repetă probele pe Ubuntu Server, inclusiv după reboot, înainte de pilot. Urmărește separat latența, clangd, proiectele C/C++, expirarea terminalelor și limitele sub încărcare.
