# Transferuri reluabile · protocol v1

[Publicare și revizii](FILES-1011.md) · [Limite](LIMITS-0809.md#transferuri-12-și-13) · [Amenințări](THREAT-1213.md) · [Probe și instalare](RESULTS-1213.md)

## Contract HTTP

Prefixul este `/api/fs/transfers/`. Toate cererile cer sesiunea proprie verificată. Folosește HTTPS în instalare, cookie-ul de sesiune, aceeași origine, `Content-Type: application/json` și `X-EduCode-Request: 1` pentru POST. Fără compresia corpului. Webul verifică originea, sesiunea la primire și din nou după citirea corpului. Câmpul opțional userId verifică o filă veche. Numai sesiunea stabilește proprietarul. Nu se trimit credențiale de manager, căi de gazdă sau identificatori de container.

Numele câmpurilor sunt sensibile la majuscule. Octeții și indicii sunt numere JSON întregi. Toate hash-urile, key și uploadId au câte 64 de cifre hexazecimale mici. Căile absolute din invitat sunt canonice sub /home/student, maximum 4095 octeți și 255 pe componentă. Se aplică validarea Explorer, inclusiv refuzul numelor rezervate .synq-part-, al caracterelor de control și al secvenței `..` la încărcare. Creează în prealabil directoarele lipsă prin ruta mkdir existentă. Nu se creează directoare la start.

| POST | Corp | Succes HTTP 200 |
|---|---|---|
| start | key, path, total, chunkSize, sha256, opțional choice și baseVersion | Starea transferului |
| chunk | uploadId, index, sha256, data | Starea după sincronizarea fragmentului și a manifestului |
| status | uploadId | Starea curentă fără acces la conținut |
| finish | uploadId, sha256, opțional choice și baseVersion | success, fileName efectiv, size, sha256, version |
| abort | uploadId | success după eliminarea zonei temporare și a manifestului. Nu șterge fișierul public |
| sample | path | success, size, kind, text, truncated |
| ticket | path | success, url relativ pentru GET sau HEAD |

Starea conține success, uploadId, path, total, chunkSize, sha256, expires în milisecunde Unix, confirmed ca listă exactă de indici în ordine crescătoare și eventual result, răspunsul finish deja confirmat. Un client poate recupera un răspuns pierdut prin status. Durata nu crește la acces. O cheie de inițiere aleatorie de 32 octeți este aleasă o singură dată de client. Repetă exact aceeași cerere start cu aceeași cheie dacă răspunsul s-a pierdut. Un alt manifest pentru aceeași cheie este refuzat. Managerul alege independent uploadId aleatoriu de 32 octeți. Identitatea, sesiunea, containerul, calea, mărimea și SHA-256 rămân fixe.

Exemplu sintetic pentru cei trei octeți ASCII abc, fără LF. Înlocuiește cheile ilustrative cu valori aleatorii și folosește uploadId întors de server.

```json
{"key":"1111111111111111111111111111111111111111111111111111111111111111","path":"/home/student/cloud/a.txt","total":3,"chunkSize":524288,"sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}
```

```json
{"uploadId":"2222222222222222222222222222222222222222222222222222222222222222","index":0,"sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","data":"YWJj"}
```

```json
{"uploadId":"2222222222222222222222222222222222222222222222222222222222222222","sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}
```

## Algoritm pentru browser și viitorul client desktop

1. Calculează SHA-256 peste octeții originali în ordine. Start acceptă total de la zero până la limita planului, iar chunkSize este 65536, 131072, 262144 sau 524288. Numărul fragmentelor este ceil(total / chunkSize). Un fișier gol are zero fragmente și hash-ul șirului vid. Se trece direct la finish.
2. Enumeră indicii de la zero până la număr exclusiv. Pentru fiecare indice lipsă citește exact min(chunkSize, total − index × chunkSize) octeți la poziția index × chunkSize. Codifică doar fragmentul curent în Base64 standard canonic, cu padding. Trimite SHA-256 al octeților acestui fragment. Același indice și conținut se pot retrimite. Serverul scrie la aceeași poziție. Un digest diferit pentru un indice confirmat dă conflict. Ordinea este liberă, scrierile se serializează.
3. Progresul însumează lungimea indicilor confirmați, inclusiv ultimul scurt. După o pauză sau o eroare de transport recitește status și trimite doar diferența. Nu deduce confirmarea din numărul de octeți trimiși prin rețea.
4. Finish verifică digestul integral declarat inițial. La coliziune inspectează versiunea și cere alegerea elevului. `new` este implicit, `keep` păstrează ambele cu cel mult 100 de variante, `replace` cere baseVersion de 64 de cifre din răspunsul verificat. Doar replace admite baseVersion. Indicatorul metadata- nu autorizează înlocuirea. Finish fără choice folosește alegerea de la start. După conflict se repetă doar finish cu alegerea nouă. Un rezultat confirmat se poate reciti cu aceiași parametri. O cerere concurentă incompatibilă nu publică o a doua copie.
5. După UNCERTAIN verifică destinația și numele alternative înainte de alt transfer. Întreruperea între redenumire și confirmarea durabilă poate lăsa fișierul complet deja publicat. Manifestul committing blochează repetarea oarbă inclusiv pentru keep. Abort poate elimina stagingul după reconcilierea intenției. Un ID expirat sau o sesiune schimbată necesită o inițiere nouă.

Browserul folosește [SHA-256 incremental](../frontend/js/transfer-hash.js) pe felii, verificat față de Node la limite de bloc. Digestul Web Crypto dintr-o singură operație ar cere un buffer integral. Costul este o trecere locală de verificare și recitirea feliilor lipsă. Managerul calculează digestul fragmentului prin node:crypto. Workerul verifică independent SHA-256 integral cu hashlib, în timpul copierii către fratele temporar. Hash-ul datelor și revizia Task 11 sunt distincte. Revizia adaugă sufixul cu mărime, mtime_ns și mod.

## Manager și recuperare

[Schema fixă](../manager/jobs.js) adaugă uploadStart, uploadChunk, uploadStatus, uploadFinish, uploadAbort, sample și download la [protocolul 03](MANAGER-03.md). Webul atașează student și scope derivat în domeniul transfer-v1 din ID-ul sesiunii verificat pe server. Corpul uploadChunk circulă brut după READY cu size exact. Status și reluările deja confirmate pot primi direct EXIT cu JSON. Workerii folosesc fluxul 03 normal. Nu există comandă de reconciliere expusă webului.

[Manifestul](../manager/uploads.js) este privat în manager-intents pe XFS criptat, scris cu mod 0600, fsync, rename și fsync de director. Înregistrează asocierea, termenul, politica, tokenul pentru staging, digesturile confirmate și eventual confirmarea finală. Lipsa unui digest înseamnă fragment de retrimis. Nu conține corpul. Stările sunt starting, active, committing, done. Un start întrerupt fără confirmare este reconciliat. La refuz controlat înainte de publicare, inclusiv conflict și spațiu insuficient, manifestul finalizării revine la active.

[Helperul](../manager/files.py) folosește un singur fișier 0600 cu nume rezervat și aleatoriu direct în home, în afara proiectelor, pe același sistem de fișiere. La start scrie efectiv zerouri în blocuri de 64 KiB, fără fișier rar. Cota de inode și blocuri este astfel testată și consumată la început. Fiecare fragment verifică din nou obiectul, lungimea, poziția și rezultatul pwrite, apoi face fsync. La final este necesar spațiu suplimentar pentru copia atomică. Se verifică și copia în timpul scrierii. Un hash incorect oprește publicarea înainte de rename. Se păstrează suspendarea scriitorilor, jurnalul separat al intenției, verificarea bazei, modurile, fsync, rename exclusiv sau linkat și recuperarea [10–11](FILES-1011.md). O confirmare pozitivă urmează sincronizării și ștergerii stagingului.

Înainte de listen și la fiecare 10 s managerul încearcă cel mult un transfer abandonat, prin rotație, și o intenție 10. Se refuză accesul la expirare chiar dacă ștergerea fizică așteaptă un sandbox verificabil. Curățarea folosește doar numele exact, legăturile și proprietarul verificate. Managerul elimină și manifestele la ștergerea confirmată a contului. Nu face backup, restaurare, schimbare de plan sau intervenții în home cu transferuri ori intenții restante.

## Descărcare și previzualizare

Obține url prin ticket. Un GET cu aceeași sesiune acceptă o singură plajă de octeți, de exemplu `Range: bytes=65536-`, `bytes=0-99` sau `bytes=-4096`. La reluare trimite `If-Range` cu valoarea ETag completă între ghilimele. Un validator diferit, slab sau o dată întoarce 200 integral. Nu adăuga acel corp la porțiunea locală. 206 confirmă plaja prin Content-Range inclusiv, 416 întoarce `bytes */N` fără corp pentru un interval imposibil, multiplu sau invalid. Un GET fără Range pentru fișier gol întoarce 200 și Content-Length zero. Un HEAD nu livrează corpul.

Workerul fixează descriptorul, verifică dimensiunea logică inclusiv pentru fișiere rare, apoi parcurge fișierul în blocuri de 64 KiB pentru revizia puternică 11 și SHA-256. A doua trecere transmite numai intervalul cerut pe același descriptor. Costul unei reluări include recitirea locală pentru ETag. Metadatele sunt verificate la sfârșit. Prima linie internă este JSON de maximum 1024 octeți, urmată de octeți bruți. Webul validează plaja, așteaptă drain, ține ultimul bloc până la confirmarea lungimii și a ieșirii și verifică digestul corpurilor integrale. Un răspuns deja început este întrerupt la eroare. Verifică SHA-256 al copiei reunite față de `X-Content-SHA256` înainte de a o declara completă. Ticketul este opac, legat de cont și sesiune, valabil 30 minute în memoria web. După expirare sau restart web cere alt ticket pentru aceeași cale și păstrează If-Range.

Explorer arată metadatele și un eșantion de cel mult 4096 de octeți prin sample. Pentru empty și metadata textul este gol. Textul UTF-8 strict exclude controalele binare, BOM inițial și ultimul caracter incomplet la tăietură. Datele invalide, cu NUL sau necunoscute binare apar în hex cu spații. Peste pragul de 5 MiB se citesc doar metadate pentru sample. Workspace păstrează inspect pentru editare și vizualizatoarele existente pentru formate acceptate. La format necunoscut, SVG, decodare eșuată ori fișier deteriorat folosește textContent într-un pre. Nu se creează URL-uri blob pentru SVG. Descărcarea funcționează separat de bufferul vizualizatorului.

## Interfață și erori

Explorer procesează coada secvențial, cu progres confirmat, Pauză, Reia și Oprește per fișier activ. Workspace oferă transferul unui fișier. După întrerupere ambele așteaptă 2, 4, 8, 16, 32, apoi 60 s, cu cel mult zece reîncercări consecutive, respectând Retry-After la upload. Revenirea online poate trezi așteptarea. După reload, alege din nou fișierul sau folderul la aceeași destinație. Se compară calea, dimensiunea, hash-ul și fragmentarea. Nu se stochează obiecte File, conținut, căi sau nume în coada persistentă. Fără sessionStorage reluarea funcționează doar în fila vie. „Șterge reluările” elimină indicii locali și solicită abort.

Descărcarea cu showSaveFilePicker scrie direct într-un flux local cu progres, pauză, reluare Range și verificare înainte de close. Schimbarea selecției sau închiderea previzualizării anulează fluxul local. La lipsa API-ului se folosește managerul nativ de descărcări, unde progresul și posibilitatea de reluare depind de browser. Nu există fallback prin Blob integral.

| HTTP | Cod sau comportament |
|---|---|
| 400, 413, 415 | INVALID_REQUEST, INVALID_NAME, UNSAFE, INTERRUPTED, destinație invalidă, FILE_LIMIT sau corp prea mare, tip sau codificare neacceptată |
| 401, 403, 404 | Sesiune lipsă, origine sau identitate greșită, UPLOAD_GONE pentru ID necunoscut, străin sau expirat. Ticket indisponibil dă 404 |
| 409 | EXISTS, CONFLICT cu version când există, MISSING, CHUNK_CONFLICT sau INCOMPLETE |
| 416, 422 | Interval imposibil sau HASH_MISMATCH |
| 429 | RATE_LIMIT sau slot web ocupat. Respectă Retry-After |
| 503 | BUSY, TIMEOUT, MANAGER_UNAVAILABLE, refuz de izolare, CLEANUP_FAILED, UNCERTAIN ori rezultat neconfirmat. Nu repeta automat o publicare incertă |
| 507 | NO_SPACE pentru lipsă de spațiu, cotă sau inode |

## Puncte de reutilizare

- **16** poate șterge `synq_upload_v1_<userId>` și revoca imediat tichetele la logout. Astăzi sesiunea veche nu le mai poate folosi. Expirarea logică și ștergerea la acces rămân separate.
- **29** poate reutiliza manifestul de start, SHA-256 pe bloc și întreg, setul confirmed, ETag, If-Range și baseVersion. Clientul va avea nevoie de politica de reautentificare și de propriul manifest local pentru directoarele selectate.
- **30** poate verifica originalul recuperat cu SHA-256 și publica prin keep sau replace condiționat. Nu s-au adăugat istoric de versiuni, restaurare sau propagarea ștergerilor.
