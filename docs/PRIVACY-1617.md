# Confidențialitate pe un calculator comun · 16 și 17

Propunere tehnică pentru revizuire cu responsabilul școlii pentru protecția datelor. Valorile sunt configurate în prototip. Punerea în producție, necesitatea câmpurilor, furnizorii, accesul și termenele cer aprobare. Vezi și [ștergerea](DELETION-17.md), [limitele](LIMITS-0809.md#sesiuni-și-ștergere-16-și-17) și [verificările](RESULTS-1617.md).

## Inventarul datelor

Baza SQLite, datele managerului și fișierele persistente se află pe volumul verificat conform [07](STORAGE-07.md). Accesul operatorilor la volum și la chei trebuie limitat și înregistrat de școală. Prin „durata contului” înțelegem până la ștergerea efectivă, inclusiv fereastra de anulare și eventuale blocaje. Copiile mai vechi au un ciclu separat.

| Câmp | Loc și scop | Cine îl vede și cât timp |
|---|---|---|
| ID numeric | `users.id`, relații, asocierea resurselor și a stării din filă | Elevul în sesiunea proprie și serviciile autorizate. După ștergere rămâne un identificator retras pentru a preveni reutilizarea |
| `nume`, inițiale | `users` și rezumatul de navigare, salut și avatar | Elevul în paginile private. Inițialele se calculează la cerere. Valori în memorie până la ieșire |
| `prenume` complet, `created_at` | `users`, afișarea profilului și data creării | Titularul în Profil, durata contului |
| E-mail | `users.email`, identificare, confirmare, resetare și notificarea ștergerii | Titularul în Profil și formularele unde îl introduce, serverul și serviciul de e-mail la livrare. Durata contului. Căsuțele poștale au retenție separată |
| Telefon | `users.telefon`, contact opțional | Titularul în Profil și la completare, durata contului. De aprobat inclusiv eliminarea dacă nu e necesar |
| Școală | `users.scoala`, informație declarată la înregistrare și în Profil | Titularul, durata contului. Nu dovedește apartenența la clasă. Necesitatea obligativității la înregistrarea locală trebuie revizuită |
| Parolă, verificare și resetare | Comparare pe server, hash în `users.parola_hash`. `auth_challenges` conține e-mail, scop, HMAC, număr de încercări și termen | Serverul, hash până la înlocuire sau ștergere. Cod transmis titularului prin e-mail, consum unic, 15 minute, maximum 5 încercări |
| OAuth | Pereche furnizor și subiect, `oauth_identities`. Profilul minim de la furnizor permite asocierea și înscrierea | Furnizorul și webul. Asocierea pe durata contului. Stare și finalizare în memorie, valabile 10 minute, eliminate la consum, curățarea hărții sau restart |
| Sesiune, activitate | SHA-256 al valorii aleatorii, ID, creare, expirare și ultima activitate în `sessions`. `view` este o etichetă derivată pentru comparație | Cookie doar pentru server. Eticheta și termenele ajung la titular. Maximum 10 sesiuni, 15 minute de inactivitate, 12 ore total |
| IP, limite și evenimente | Adresa conexiunii în memoria web, chei de limitare derivate prin hash, contoare și expirare în `security_limits`. `security_events` reține tip, moment și pentru unele acțiuni ID | Operator autorizat. Limitele expiră după fereastra fiecărei operații. Evenimentele expiră la 30 zile, cele legate de cont se șterg cu el. Măturare la 5 minute cât timp serviciul rulează |
| Proiecte, setări, cod și alte fișiere | `projects`, `user_settings`, home, strat sys, versiuni, intenții de publicare, date de transfer, inclusiv eventuale date introduse în terminal | Titularul și serviciile de execuție, durata contului sau până la eliminarea individuală. Ieșirile de Run și PTY au bugete separate [14–15](LIVE-1415.md) |
| Cererea de ștergere | `account_deletions` cu ID, stare, termen și controlul reluării. Marcaj privat `.retired-ID` la final | Operator prin CLI. La anulare dispare cererea. La final rămân rândul tehnic și marcajul pe termen nedeterminat, de aprobat. Sunt date pseudonime |

Numele și fișierele introduse liber de elev pot conține la rândul lor date personale. Nu le copia în telemetrie. Nicio rută de profesor nu primește date în această etapă.

## Harta stării din browser

Pe o origine dedicată, proprietarul este perechea cont–sesiune. `synq-view` delimitează sesiunea curentă a filei, inclusiv după autentificarea din nou a aceluiași elev. La nepotrivire se curăță fila înainte de restaurare. Fără o sesiune verificată, ruta privată trimite la autentificare.

| Date și mecanism | Durată și eliminare |
|---|---|
| Rezumat HTML, `__EDUCODE_USER__`, date din Profil | Scriptul inițial se elimină, `session.js` preia rezumatul și șterge variabila. Profilul complet vine prin `GET /api/profile` la deschiderea paginii. DOM și memoria paginii dispar la ieșire |
| Editor, modele Monaco, selecție, file, versiune, conflicte | Memorie și `sessionStorage` în `educode_workspace_v1_ID` și sufixul `_recovery`. Ciorne până la 12 ore, pereche de recuperare 15 minute, cel mult sesiunea curentă. La ieșire se opresc persistența și modelele |
| Snapshot opțional | `localStorage.synq-draft`, o singură copie a filelor modificate, la comandă și confirmare. AES-GCM cu IV nou, cheie de sesiune obținută prin POST și importată în memorie. Se înlocuiește explicit. Altă sesiune sau expirarea invalidează copia. Logoutul o șterge. Fără WebCrypto opțiunea rămâne ascunsă |
| Upload, download | `synq_upload_v1_ID` în filă, maximum două referințe. Obiectele File, progresul și fluxurile sunt în memorie. Tichete opace legate de sesiune pe server, maximum 30 minute. Revocarea împiedică refolosirea lor |
| Run și terminal | `synq_run_v1_ID`, `educode_project_terminals_v1_ID`, `educode_terminal_tabs_ID`, `educode_term_buf_ID_*` în filă. Socketuri, terminal, coadă de intrare și ieșire în memorie. Se deconectează și se elimină la ieșire |
| Setări și navigare | `educode_editor_settings`, `synq-open`, `educode_sidebar_departure`, `educode_return_to_profile` în filă. Calea către fișier este consumată la deschidere. Marcajul de întoarcere este un indicator fără identitate. Cheile vechi din localStorage se elimină la pornire |
| Cache API, IndexedDB, service workers | Aplicația nu păstrează aici date de elev. Curățarea enumeră și elimină cache-urile și bazele disponibile și dezînregistrează workerii originii |
| HTTP, istoric, BFCache | `no-store`, `no-referrer`, fără date de profil în titlu sau linkurile noi. `pagehide` ascunde documentul, `pageshow` restaurat cere o pagină nouă fără parametrii vechi. Logoutul înlocuiește pagina curentă. Browserul poate păstra rutele generice vizitate |
| Cookie și OAuth | În producție `__Host-educode_session`, fără Domain, Path /, HttpOnly, Secure, SameSite=Lax, fără expirare persistentă în browser. Cookie-urile de flux OAuth sunt HttpOnly și limitate la /api/oauth. Se expiră explicit la ieșire |

[EduPrivacy.purge](../frontend/js/session.js) închide întâi accesul și ascunde DOM-ul, notifică modulele, deconectează socketurile și golește starea, inclusiv `window.name`. O eroare pe un mecanism permite continuarea celorlalte. La eșecul lui clear încearcă eliminarea cheilor pe rând. Dacă rămân date din altă sesiune, refuză să le atribuie noului titular. Curățările asincrone rulează independent, cu cel mult 800 ms înainte de navigare. HTTPS adaugă `Clear-Site-Data` pentru cache, cookies și storage. Rezervă un domeniu dedicat, deoarece ștergerea cookie-urilor poate afecta și alte subdomenii.

Ieșirea și schimbarea contului anunță filele prin BroadcastChannel sau un eveniment storage tranzitoriu. Cererile private ale aplicației și atașarea Socket.IO prezintă `view` pentru a depista o filă veche cu un cookie nou. Eticheta nu oferă acces. Rutele compatibile fără etichetă verifică tot cookie-ul. La 401 sau la eșecul verificării sesiunii se curăță fila. Pentru revocări externe, un socket inactiv se verifică la 15 s, iar pagina la 30 s, la revenire sau reconectare. O filă suspendată poate primi semnalul cu întârziere.

Înainte de deconectare, schimbare sau ștergere se verifică și celelalte file timp de 250 ms. Dacă una semnalează editări, revino la ea. Dialogul local oferă continuare, salvare cu verificarea versiunii din 11, descărcarea `ciorne.json` și renunțarea explicită. Eșecul păstrează dialogul. Închiderea sau reîncărcarea folosește avertismentul nativ când există lucru nesalvat. La 13 minute se afișează avertismentul pentru sesiunea de 15 minute. Activitatea elevului prelungește numai termenul de inactivitate. La expirare datele locale se elimină chiar dacă PC-ul a dormit sau rețeaua lipsește. Când rămâne lucru neconfirmat, autentificarea afișează un mesaj generic. O filă suspendată poate rata avertismentul prealabil.

## Jurnale și amenințări

[Filtrul comun](../shared/audit.js) construiește alt obiect cu moment, eveniment, operație, rezultat, motiv, status HTTP și maximum 40 de verificări din liste fixe. Excepția de laborator este ID-ul sintetic cu 31 de cifre care începe cu 9, în afara domeniului SQLite. Fără ID-uri reale, comenzi, căi, corpuri, chei, destinatari, erori SMTP sau OAuth. Mesajele CLI pentru operator și auditul SQL au acces separat. Unitățile web trimit stdout și stderr la null. Managerul scrie JSON în jurnal. Infrastructura folosește coduri fixe și rezultate administrative locale. Verificarea Git caută ieșiri directe noi în codul JS de serviciu. Revizuiește manual punctele de scriere autorizate, Python, unitățile, proxy-ul, furnizorii și dependențele.

Propunere de rotație pentru colectorul dedicat al gazdei, maximum 7 zile și 64 MiB total, segmente de 8 MiB, fără export sau includere în backup. Configurează și verifică separat retenția efectivă. Nu activa loguri de acces cu URL, IP complet, antete sau corpuri la proxy. Suprimă query-ul OAuth. Retenția configurată în SQLite nu se propagă la furnizori, la exporturi sau la vechile seturi 07.

| Scenariu și severitate inițială | Control și limită |
|---|---|
| Ridicată · următorul elev deschide Înapoi, altă filă sau cache-ul | Curățare comună, etichetă, no-store, reîncărcare și revocare pe server. Browserul poate restaura sesiuni sau bloca ștergerea unei baze deschise |
| Ridicată · colectarea logurilor, e-mailului sau răspunsurilor de eroare | Liste fixe și teste cu date-canari. Un script străin permis de CSP poate vedea DOM-ul în timpul sesiunii. Furnizorii externi și colectorii necesită verificări independente |
| Critică · cont activ cu fișiere deja distruse, restart sau concurență | Revocare SQL atomică înainte de efecte, exclusivitate și confirmări reluabile. Pierderea verificărilor blochează progresul. O publicare deja confirmată nu poate fi anulată retroactiv |
| Ridicată · reutilizarea unei identități ori restaurarea unei copii vechi | ID retras, proprietar, instanță și cote verificate. Restaurarea întregii platforme necesită reconcilierea cu registrul actual înainte de conectare |

Un administrator al PC-ului, extensiile, capturile, clipboardul, istoricul gestionat de browser, completarea automată și fișierele descărcate explicit nu pot fi șterse sigur de o pagină web. Pe calculatoare comune propunem profil de browser temporar, fără salvare de parole sau restaurare a sesiunii, cu resetare între utilizatori. Nu preda calculatorul după o deconectare neconfirmată. Reîncearcă online sau cere operatorului revocarea. Nu se promite ștergere criminalistică a mediului fizic.
