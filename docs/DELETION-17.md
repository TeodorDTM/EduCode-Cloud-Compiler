# Ștergerea unui cont · procedură pentru operator

[Motorul de ștergere](../backend/services/accountDeletion.js) folosește rândul SQLite ca sursă de adevăr. [Managerul](../manager/server.js) și [verificatorul](../infra/account_lifecycle.py) confirmă operații fixe. Accesul Docker rămâne în afara webului. Nu porni ștergeri administrative paralele prin vechiul `remove`. Instalează împreună webul, shared, managerul, verificatorul și utilitarele de backup.

## Ce vede elevul

1. În Profil, citește durata configurată de server. Butonul este dezactivat dacă termenul nu este disponibil. Salvează fișierele în toate filele. O copie descărcată rămâne în afara controlului platformei.
2. Autentifică-te din nou dacă sesiunea are peste cinci minute. Introdu parola și confirmă separat „Da, cer ștergerea”. Pentru un cont creat numai prin OAuth trebuie întâi stabilită o parolă locală prin recuperarea e-mailului. Nu există scurtătură fără parolă.
3. Serverul verifică originea, JSON, antetul aplicației, sesiunea, titularul, `ȘTERGE` și parola. La inserare verifică din nou actualitatea sesiunii și hash-ul curent. Maximum cinci cereri în 15 minute per cont. La HTTP 202 contul este deja blocat.
4. Adresa verificată primește termenul în ora României. Până atunci, o autentificare corectă afișează instrucțiunile de contact, fără a deschide mediul. Dacă mesajul lipsește, contactează imediat administratorul. Ceasul curge de la cerere. După termen nu mai este permisă anularea, nici când o operație este blocată.

Propunem `DELETE_HOLD_DAYS=7`, număr întreg între 1 și 30, în configurația privată a webului. O zi durează 24 ore. Modificarea afectează numai cererile noi. Recuperarea este propusă exclusiv prin operatorul școlii după reverificarea identității printr-un canal cunoscut. Accesul la sesiunea veche sau o solicitare dintr-un e-mail neverificat nu sunt suficiente. Școala trebuie să aprobe persoanele desemnate, verificarea, notificarea, termenul și procedura de escaladare.

## Ordinea fixă

Starea din prima coloană este scrisă înainte de efect. O confirmare validă permite avansarea. Niciun pas de ștergere nu solicită crearea sau pornirea unui container.

| Stare SQLite | Efect și condiție de ieșire |
|---|---|
| `requested` | Inserarea unică elimină atomic sesiunile și provocările de autentificare. Prezența rândului interzice conectarea, emiterea unei sesiuni și accesul interactiv. Semnalul local închide socketurile și invalidează tichetele |
| `revoking` | `holdAccount` oprește admiterea, anulează operațiile elevului, așteaptă Run și terminal, verifică mediul și îl oprește reversibil în `held`. Uploadul nu se mai poate publica. Fișierele temporare și intențiile rămase nu se refolosesc în altă sesiune |
| `revoked` | Trimite notificarea. Un răspuns pierdut la livrare poate duce la dublare. Dacă furnizorul refuză, accesul rămâne închis, iar operatorul trebuie să remedieze livrarea după epuizarea încercărilor |
| `hold` | Păstrează containerul oprit, home, sys, rețeaua și cotele până la termen. Anularea este încă posibilă |
| `restoring` | Ramură separată, acceptată înainte de termen din primele patru stări, fără rezervare activă. `releaseAccount` verifică identitatea și starea, marchează mediul `ready`, apoi dispare blocarea SQL. La conectare se verifică din nou același container. Sesiunile, procesele, ciornele locale și transferurile vechi nu revin |
| `stopAccount` | Confirmă din nou oprirea după termen și fixează `sealed`. De aici nu se acceptă anulare |
| `purgeContainer` | Verifică ID, etichete, instanță, imagine, configurație, proiectul sys și oprirea. Eliberează limitele de inode, cere eliminarea stratului prin Docker și verifică utilizarea zero. Docker gestionează limita de blocuri sys |
| `purgeNetwork` | Elimină rețeaua proprie fără alți participanți și referința exactă din politica persistentă și filtrul activ |
| `purgeHome` | Verifică proiectul XFS și șterge prin descriptori arborele propriu, inclusiv staging. Refuză montările și redirecționările nesigure |
| `purgeQuota` | Eliberează limitele de blocuri și inode ale home după dispariția directorului și verifică utilizarea zero |
| `retireAccount` | Persistă marcajul privat înainte de eliminarea metadatelor. La pierderea răspunsului acceptă reluarea finalizării. Managerul elimină intențiile, starea de upload, rezultatele și datele interactive rămase pentru acel titular |
| `erasing` | Șterge utilizatorul și, în aceeași instrucțiune SQL cu trigger, proiectele, setările, asocierile OAuth, sesiunile, provocările și evenimentele legate de cont. La eroare toate modificările acelei instrucțiuni se anulează |
| `completed` | Rând tehnic păstrat pentru a bloca reutilizarea. Nicio nouă încercare automată |

Un manager oprit poate întârzia confirmarea `revoking`. Webul nu mai admite acțiuni ale titularului încă din `requested`. Conexiunile în curs sunt anulate prin semnalele procesului. Se verifică sesiunea inclusiv la controlul Socket.IO și la expedierea operațiilor în contextul elevului. Operațiile de întreținere ale cozii rulează în afara unei sesiuni de elev. Efectele publicate înainte de revocare pot exista deja pe disc. După o cădere se reia reconcilierea înainte de ștergere.

În SQLite, fiecare încercare obține prin actualizare condiționată un UUID și un termen de exclusivitate de 120 s. Avansarea verifică același UUID și aceeași stare. După o cădere se așteaptă expirarea rezervării. Funcția pornește la ascultarea serverului, la cerere și la 15 s, cu maximum 16 conturi per selecție. Reîncercările încep la 15 s și se dublează cu plafon de o oră. A opta eroare oprește reluarea automată. Contul rămâne blocat. Nu modifica manual ceasul, starea sau termenul.

La manager există și excludere per elev și la verificator blocarea administrativă. Verificarea 01 controlează mediul complet înainte de oprire sau reactivare. Când resursele dispar, fiecare etapă acceptă numai faza așteptată și verifică obiectele care trebuie să mai existe. Se refuză o inconsecvență între nume și ID-ul complet. Marcajul `students/.retired-ID` și interdicția SQL protejează independent. ID-ul SQLite este AUTOINCREMENT, iar cursorul XFS home `.next` avansează. UID/GID 1000 este utilizatorul comun din fiecare mediu izolat, nu o identitate unică de elev pe gazdă. Nu atribui altui cont vechiul director, strat sau legătură de rețea. Refolosirea de către Docker a unui număr de proiect sys ori a unei adrese IP nu este o dovadă de proprietate.

## Operare și intervenții

Folosește terminalul local protejat al operatorului sub identitatea `educode-web`, în `/opt/educode`, cu baza existentă `/srv/educode/web/database.sqlite`. Comenzile nu acceptă cale DB sau obiecte Docker arbitrare. Verifică întâi health. `list` acceptă oricare dintre stările de mai sus, maximum 10.000 de rezultate cu ID tehnic, termen, încercări și următoarea reluare în milisecunde Unix. Nu copia ieșirea într-un tichet public.

```bash
node backend/scripts/accounts.js health
node backend/scripts/accounts.js list hold
node backend/scripts/accounts.js list revoking
node backend/scripts/accounts.js list erasing
```

- Monitorizează `pending`, care include ferestrele deschise, și `stuck`. Health returnează cod nenul la blocaje. Corelează cu `manager/health.js`, `security_events` și serviciul de e-mail. Alertează operatorul la primul blocaj sau la depășirea termenului fără progres.
- Pentru revocare separată folosește `node backend/scripts/accounts.js revoke ID`. Aceasta șterge sesiunile și cere închiderea lucrului live. La refuzul managerului sesiunile rămân revocate. Reîncearcă după verificarea serviciului. Elevul se poate autentifica din nou dacă nu există cerere de ștergere.
- Pentru anulare verifică titularul și termenul, apoi folosește `node backend/scripts/accounts.js restore ID`. Înlocuiește ID cu numărul verificat. Așteaptă dispariția din `list restoring` și confirmă o autentificare nouă cu aceleași fișiere. Dacă există rezervare, așteaptă eliberarea și verifică termenul din nou.
- Pentru blocaje verifică funcționarea serviciilor, starea LUKS/XFS, spațiul, filtrul, proprietarul și identitatea resurselor. După remediere folosește `node backend/scripts/accounts.js retry ID`. Verifică revenirea la `hold`, ieșirea din `restoring` sau `completed` după caz. Nu șterge manual metadatele și nu ocoli un refuz 01.
- Tranzițiile scriu evenimente `deletion.*` fără titular. Listarea, revocarea, reluarea și recuperarea scriu `operator.*`. Comanda health afișează doar numere. Pentru responsabilitatea individuală, limitează accesul local la operatorii nominalizați și ține separat evidența aprobării, fără surse sau date de contact în jurnalele aplicației.

## Copii 07 și termenul real al ștergerii

În fereastra recuperabilă, datele există încă și pot apărea în backupuri. Un set pornit înainte de finalizare poate include și date parțial șterse. După `completed`, seturile noi nu includ un home, cont sau strat activ al fostului elev. [backup.py](../infra/backup.py) tratează marcajul ca metadată și refuză o sursă home reapărută lângă el. Metadatele minime, contoarele și eventuale urme în fișiere tehnice ale platformei pot persista. `secure_delete` în SQLite nu certifică ștergerea fizică a paginilor, jurnalelor sau a copiilor de pe disc.

Seturile istorice rămân criptate, neschimbate și testabile integral. Restaurarea individuală cu marcaj local e refuzată inclusiv dintr-un set anterior. O gazdă nouă poate să nu aibă marcajele recente. Utilitarul avertizează să verifici registrul curent înainte de folosirea carantinei. La recuperare completă ține serviciile inaccesibile, compară cu registrul de retrageri și cererile curente dintr-o sursă independentă, reconciliază ID-urile, cotele și resursele, invalidează sesiunile și verifică din nou. Dacă lipsește registrul, nu repune datele online. Nu există reconciliere automată între două epoci de backup.

Propunem politica [07](STORAGE-07.md#copii-autentificate-și-restaurare) cu un set după fiecare zi de utilizare și ultimele trei seturi complete validate. Pot rămâne seturi parțiale intercalate. Retenția pe număr de seturi nu garantează un număr de zile. Exporturile, copiile externe, imaginile vechi și carantina se inventariază și se rotesc separat. Operatorul trebuie să aprobe termenul maxim calendaristic și tratarea copiilor care nu pot fi retrase anticipat.

Pentru eliminare anticipată aprobată, inventariază toate seturile afectate și dependențele celorlalți elevi. După finalizare creează suficiente seturi curate, criptate și independente în condițiile 07. Rulează `restore-test` pe fiecare, verifică recuperarea altui elev în carantină și simulează `python3 -IB infra/backup.py prune --keep 3`. Revizuiește lista și aplică numai procedura confirmată din 07 cu `--apply`. Elimină controlat și copiile externe aprobate, apoi consemnează rezultatul și excepțiile. Nu edita manual o arhivă comună, nu distruge singura cheie și nu șterge ultimul set recuperabil. Dacă rotația sigură nu acoperă termenul cerut, escaladează responsabilului școlii.
