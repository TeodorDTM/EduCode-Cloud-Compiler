# Identitatea elevului la manager · decizie propusă

**Stare — propunere pentru o sarcină separată.** Contractul v1 și serviciile rămân neschimbate în 04.

[Managerul 03](MANAGER-03.md) verifică prin SO_PEERCRED ce proces se conectează. Cât timp webul este integru, serverul leagă cererile HTTP și Socket.IO de sesiunea verificată. După compromiterea lui, toate câmpurile furnizate de web devin necredibile. Inclusiv ID-ul numeric, cookie-urile vizibile webului și conținutul SQLite. Verificarea proprietarului containerului față de un ID fals declarat poate reuși. Citirea, modificarea și ștergerea în alt cont rămân un **risc ridicat**.

## Opțiuni

| Opțiune | Ce schimbă | Ce oprește | Ce rămâne | Cost și complexitate |
|---|---|---|---|---|
| A. Autoritate separată de sesiuni și permise scurte la manager | Un serviciu separat controlează autentificarea, sesiunea și revocarea. Un proxy de încredere elimină antetele furnizate de client și ține cookie-ul de sesiune departe de Express. Managerul acceptă emiterea unui permis opac numai pe canalul autentificat al autorității. | Declararea arbitrară a altui ID, folosirea după revocare sau pentru altă operație, reluarea pe altă instanță. | Un web compromis poate abuza de cereri active pe care le primește. O interfață compromisă poate induce utilizatorul să aprobe acțiuni. Compromiterea autorității rămâne gravă. | Ridicat. Serviciu și depozit separate, rutare HTTP și WebSocket, migrarea autentificării și recuperării contului, apel suplimentar și stare la manager. |
| B. Separarea operațiilor sensibile | Principal și socket separat pentru aprovizionare și ștergere. Webul obișnuit pierde accesul la ele. Un serviciu independent cere reautentificare și aprobă un singur cont și o singură acțiune. | Ștergerea directă sau crearea în masă prin principalul web obișnuit. | Citirea, scrierea, terminalul și Run pe ID declarat rămân posibile. Două credențiale păstrate de același proces compromis nu separă drepturile. | Mediu. Unități, drepturi, două contracte, tratarea întreruperilor dintre manager și baza de date. |
| C. Limite și detecție | Bugete distincte pentru operații, cont, proces și total. Alarme la multe identități într-un interval, refuzuri repetate, ștergeri sau volume neobișnuite. | Reduce amploarea incidentelor și timpul de detecție. | Nu confirmă persoana. O singură cerere falsă poate reuși. Blocările automate pot afecta o clasă întreagă. | Mic spre mediu. Extinde contoarele existente și necesită praguri calibrate pe ore reale, alarme și răspuns operațional. |

## Recomandare pentru aprobare

A este controlul principal. Include separarea ștergerii din B și măsurătorile din C. Într-o primă etapă pot intra B și C, cu riscul de acces între conturi încă deschis. Un permis emis numai la cererea Express sau semnat cu un secret cunoscut de Express ar păstra problema.

1. Unitatea independentă deține datele de autentificare și legăturile OAuth, inclusiv operațiile de schimbare a identității. Webul pierde permisiunea de a le rescrie. Autoritatea și managerul se autentifică reciproc pe canalul local. Niciun ID din corp sau din antetele clientului nu stabilește elevul.
2. Managerul păstrează în memorie un identificator opac aleatoriu legat de sesiune, elev, operație, instanță și termen. Pentru prima deschidere permite doar aprovizionarea acelui elev. Pentru acțiuni finite propun un permis consumat o singură dată în maximum 30 s. La concurență consumul este atomic. La timeout cu rezultat necunoscut se reconciliază starea înainte de o nouă scriere.
3. Pentru terminal, leagă și UUID-ul fluxului și generația. Reconfirmă periodic autorizația, obligatoriu înainte de reatașare și redarea istoricului. Închide fluxul la logout, revocare, expirare sau pierderea confirmării. La reconectare cere dovadă nouă. Păstrează toate verificările 01/03 la fiecare operație.
4. Refuză la pierderea autorității, repornire cu tabel gol sau neconcordanță. Nu introduce fallback pe v1. Nu transmite permise în URL, browser, jurnale sau copii. Pentru alarme păstrează doar contoare și coduri de motiv, cu acces limitat și expirare în maximum șapte zile în laborator.

**Criterii de acceptare propuse.** Cu doi elevi sintetici, un client cu UID-ul web și control asupra bazei web nu poate emite permise, alege alt cont, folosi un permis de citire la scriere, repeta consumul, relua un terminal străin sau șterge fără reautentificare. Verifică și două cereri simultane, logout în timpul fluxului, restartul fiecărui serviciu, întreruperea rețelei și autentificarea legitimă după recuperare. Măsoară latența și refuzurile incorecte la începutul unei ore.
