# Securitate EduCode — verificare 18 septembrie 2026

Această revizie întărește aplicația și verifică scenarii concrete. Nu reprezintă o certificare, un pentest independent sau o garanție că toate vulnerabilitățile au fost eliminate. Nu au fost publicate modificări și nu au fost șterse containere sau date reale pentru teste.

## Probleme găsite și remediate

| Zonă | Problemă identificată | Modificare |
| --- | --- | --- |
| Fișiere și cod | Rute de citire, salvare, listare, upload, copiere și ștergere fără autentificare | Toate API-urile private trec prin verificarea sesiunii înainte de procesarea cererii. Identitatea vine din sesiunea serverului. |
| Conturi | ID-ul din URL/body putea selecta profilul, setările sau contul altcuiva | Verificarea proprietarului pentru parametri, query și body; cererile cu alt ID primesc 403. |
| Sesiuni | JWT de șapte zile în localStorage, fără revocare reală la logout/reset | Identificator aleator de 256 biți în cookie HttpOnly; în SQLite se păstrează numai hashul. Expirare absolută 12 ore și după o oră de inactivitate. Maximum 10 sesiuni/cont. |
| Revocare | Schimbarea parolei și „all devices” nu eliminau accesul existent | Revocare server-side, întreruperea socketurilor și închiderea terminalelor la revocarea tuturor sesiunilor. |
| Parole | Politică minimă slabă și bcrypt fără migrare | Parole noi: 12–128 caractere Unicode, literă mare și mică, cifră și caracter special; scrypt N=32768, r=8, p=3, salt aleator. Parolele bcrypt existente continuă să funcționeze și sunt migrate după login corect. |
| Coduri | Coduri în clar; verificarea contului nu avea expirare efectivă sau limită de încercări | HMAC, expirare în 15 minute, maximum 5 încercări, consumare unică inclusiv la cereri concurente. |
| Încercări repetate | Protecție limitată la resend, în memoria procesului | Limite persistente în SQLite pentru IP, cont, emailuri, socketuri, porniri de terminal și execuții. Retry-After la HTTP 429. |
| Recuperare | Răspunsul indica existența contului | Răspuns generic pentru emailuri existente/inexistente; livrarea SMTP nu ține deschis răspunsul HTTP. |
| CSRF/WebSocket | Origine permisivă și autentificare doar pe unele evenimente | Origine verificată, cereri JSON cu antet dedicat, autentificare WebSocket la conectare și la fiecare pachet. JWT-urile vechi nu mai sunt acceptate. |
| Pagini | Fișiere HTML private servite direct, protecție doar în browser | Pagini private verificate pe server; redirecționare la login dacă sesiunea lipsește. |
| URL-uri | Navigare cu extensii .html | `/home`, `/workspace`, `/explorer`, `/terminal`, `/settings`, `/profile`, `/auth` și `/`. Linkurile vechi redirecționează 308, păstrând query-ul. |
| Browser | Lipseau politici explicite pentru resurse, framing și caching | CSP cu nonce și fără handler-e inline, anti-framing, nosniff, no-referrer, Permissions-Policy și no-store pe pagini/API. Secure + HSTS pe HTTPS. |
| Operații Linux | Comenzi shell construite din căi și nume furnizate de client | Operații Python cu argumente JSON și descriptori de directoare; componentele symlink nu sunt urmărite. Rename fără suprascriere; fișiere speciale refuzate. |
| Upload | Extragere tar prin Docker cu privilegii root | Scriere ca student, fără shell/tar, cu validarea numelui și conținutului base64; un upload activ pe proces și limită per cont. |
| Containere | sudo fără parolă și izolare insuficientă | Configurația a fost schimbată explicit la cererea utilizatorului: sudo complet în container, rețea bridge personală, fără mount-uri de host, fără Docker socket și fără privileged. Limitele de resurse rămân. |
| Resurse | Ieșire de program nelimitată | Limită de 5 MB pentru output-ul Run; oprirea fluxului terminalului la peste 16 MB în 10 secunde; limite pentru corpuri HTTP și fișiere text. |

Conturile cu emailuri care diferă doar prin litere mari/mici sunt prevenite prin index unic normalizat. În baza locală s-au verificat numai numărul duplicatelor (zero), fără modificarea datelor.

## Compatibilitate și prima pornire

- Repornește backendul și reîncarcă paginile. Autentificarea veche din localStorage nu mai acordă acces.
- Toți utilizatorii trebuie să se autentifice din nou. Nu trebuie schimbate imediat parolele vechi; politica nouă se aplică la înregistrare, schimbare și resetare.
- Codurile vechi de activare/resetare sunt invalidate; utilizatorii pot solicita un cod nou.
- Migrarea bazei de date adaugă tabelele de sesiuni, coduri, limite și evenimente și păstrează conturile/proiectele/setările. Serverul așteaptă finalizarea migrărilor înainte să accepte trafic.
- Înainte de actualizarea unui server cu date importante, realizează și verifică un backup SQLite și al fișierelor din containere.
- Nu servi directorul frontend direct cu un server static în producție: protecția paginilor și bootstrap-ul sesiunii sunt în Express.
- În dezvoltare serverul ascultă numai pe 127.0.0.1. În producție ascultă pe interfețele hostului și trebuie accesibil prin proxy-ul HTTPS configurat.

## Configurație necesară înainte de publicare

1. Setează `NODE_ENV=production`, `APP_URL=https://domeniul-tau` și un `JWT_SECRET` aleator de cel puțin 32 de caractere. Numele existent al secretului este păstrat pentru configurare; acum este folosit la protejarea codurilor, nu pentru emiterea de JWT-uri către browser. Nu pune secrete în Git.
2. Configurează TLS la proxy. `TRUST_PROXY` trebuie să conțină doar IP-urile/subrețelele proxy-urilor controlate. Nu seta încredere globală în antetele trimise de clienți. Blochează accesul public direct la portul Node și la Docker API.
3. Păstrează callbackurile Google/GitHub la `/api/oauth/google/callback` și `/api/oauth/github/callback`, pe originea exactă din APP_URL. Testează ulterior cu conturile reale de provider; această revizie folosește furnizori simulați în teste.
4. Reconstruiește imaginea `eccc-student-env` din Dockerfile și migrează containerele vechi cu backup/restaurare verificată. Datele pot exista și în directoare personalizate, nu numai în workspace/cloud; nu șterge containerele vechi înainte de inventarierea și verificarea tuturor fișierelor. Aplicația refuză în producție containerele care nu au politica de izolare cerută. Această revizie nu recreează automat containerele existente.
5. Configurează cote reale de disc, limite globale de containere, limitarea traficului la proxy și monitorizarea memoriei/discului. Limitele din aplicație nu înlocuiesc protecția împotriva DDoS sau cotele de stocare ale hostului. Uploadul maxim de 150 MB necesită memorie suplimentară deoarece transportul curent folosește JSON/base64.
6. Verifică livrarea SMTP, SPF/DKIM/DMARC, alerte pentru erori și backupuri cu restaurare testată. În implementarea actuală livrarea emailurilor este asincronă, fără coadă durabilă sau retry automat după restart; utilizatorul poate cere un cod nou.

## Limite rămase și următoarele etape

### Operații administrative în mediul elevului

La cererea explicită a utilizatorului, terminalul permite sudo real fără parolă și instalarea liberă de pachete în containerul personal. Implementarea de pachete controlate și proxy-ul permanent au fost eliminate. Aceasta reduce protecțiile față de configurația anterioară: utilizatorul poate modifica sau șterge fișierele de sistem din container. Detalii și limite: [docker/CONTAINERS.md](docker/CONTAINERS.md).

În producție, politica containerului este verificată și înainte de operațiile de fișiere, terminal și execuție, nu doar la login. Sunt refuzate containerele privilegiate, capabilitățile adăugate, partajarea namespace-urilor cu hostul, mount-urile arbitrare, dispozitivele expuse, dezactivarea explicită a seccomp/AppArmor și lipsa limitelor CPU/RAM/swap/PID. Este permis doar volumul personal verificat `educode-home-ID` la `/home/student`, cu driver local fără opțiuni și proprietar validat. Operațiile folosesc ID-ul inspectat al containerului. Aceste controale nu înlocuiesc izolarea serviciului Docker de serverul web și actualizarea hostului.

Testele configurației actuale verifică păstrarea datelor la migrare, sudo real, apt update/install și absența mount-urilor de host. Testele pentru brokerul eliminat nu mai descriu configurația actuală.

- MFA/passkeys, lista de parole compromise și administrarea vizuală a dispozitivelor nu sunt implementate în această revizie. Sunt recomandate înaintea utilizării cu conturi administrative sau date importante.
- SQLite și starea OAuth/terminalelor din memorie vizează o singură instanță Node. Pentru mai multe instanțe sunt necesare stocare partajată, coordonarea sesiunilor/socketurilor și limite distribuite.
- CSP permite încă `unsafe-eval` pentru compatibilitatea editorului Monaco existent și permite CDN-urile folosite de proiect. Următoarea etapă: dependențe de browser găzduite local/verificate și eliminarea necesității de evaluare dinamică. Fișierele Office sunt sanitizate înainte de randare.
- Docker standard nu este o garanție împotriva evadării din container. Pentru execuție publică de cod neîncrezut, izolează serviciul de execuție de aplicație și bază de date, folosește un runtime mai puternic/VM-uri și menține kernelul/Docker actualizate. Containerele au acum acces la internet. Bridge-ul Docker nu blochează automat accesul la servicii de pe host/LAN; producția necesită firewall de egress și separarea hostului de execuție de aplicație.
- Evenimentele de autentificare sunt păstrate local 30 de zile, fără parole/coduri/tokenuri. Nu există încă export centralizat sau alertare automată pentru incidente.
- Un pentest independent și verificarea configurației hostului rămân necesare înaintea unei afirmații de tip „enterprise-ready”. Configurația domeniului/proxy-ului nu a fost furnizată și nu poate fi certificată prin testele locale.

## Validare

Revizia inițială a trecut 67 de teste raportate de runner (inclusiv două teste părinte), plus testul suplimentar pentru limitarea output-ului terminalului. După adăugarea pachetelor administrate au trecut 80 de teste de regresie/politici, cele 13 verificări raportate de suita principală de securitate, trei teste Docker pentru fișiere/proiecte/terminale și trei teste Docker pentru proxy/pachete/migrare. Suitele de autentificare se rulează în procese separate, deoarece fixture-urile lor înlocuiesc modulele din cache și închid baza SQLite după fiecare suită.

Docker Desktop este din nou disponibil. Testele pentru serviciul de pachete și migrare au fost executate pe containere și volume temporare; eroarea anterioară de pornire Docker nu mai blochează aceste verificări. Nu s-a făcut resetare și nu s-au șters containere reale.

Testele folosesc baze SQLite în memorie, emailuri capturate și furnizori OAuth simulați; verificările Docker folosesc containere temporare. Testele rămân excluse din Git conform configurării existente.

- API: acces anonim, IDOR, CSRF, tokenuri vechi, expirare, logout, resetare/schimbare parolă, coduri expirate/reutilizate/concurente și limitarea încercărilor.
- WebSocket real: origine străină respinsă, sesiune absentă respinsă, terminal autentificat și deconectare imediată după revocare.
- OAuth: PKCE/state, cookie de legare la browser, replay, email verificat Google/GitHub, asociere cu un cont existent numai după parolă corectă.
- Regresii: proiecte în directoare personalizate, taburi/drafturi, salvare, setări și terminale separate pe proiect.
- Browser: login, Home, Workspace/Monaco, mai multe terminale, setări, PDF cu zoom/paginare, Word, profil, logout global și blocarea Home după logout.
- `npm audit --omit=dev`: zero vulnerabilități raportate la verificare. Acest rezultat acoperă dependențele npm, nu întregul cod sau toate bibliotecile vendor/CDN.

Referințe: [OWASP Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html), [Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), [Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), [Forgot Password](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).
