# Mandat pentru evaluarea independentă a izolării EduCode

## Scop și decizie

EduCode (Synq) este o platformă pentru elevi din România, inclusiv minori. În Workspace, elevii editează, compilează și rulează cod, folosesc un terminal Linux și își păstrează proiectele și pachetele între sesiuni. Fiecare elev are un mediu persistent. Poate folosi sudo **numai în propriul invitat**.

Vă cerem o evaluare independentă a riscului pentru o clasă cu mai mulți elevi pe aceeași gazdă. Livrați o recomandare motivată pentru pilot, cu condiții concrete de retestare. Pilotul este blocat. Mandatul tehnic de mai jos nu acordă acces. Înainte de lucru, responsabilul platformei și evaluatorul semnează domeniul, intervalul UTC, revizia, limitele, persoanele de contact, canalul privat de alertare și criteriile de oprire. Operatorul identifică local singura mașină autorizată.

## Arhitectura revizuită

```text
Browser elev
  │ HTTPS și Socket.IO, origine și sesiune verificate pe server
  ▼
Express, educode-web ─────────────── SQLite pentru conturi și sesiuni
  │ socket Unix, SO_PEERCRED, protocol v1 cu ID numeric
  ▼
educode-manager ─── socket Unix ─── verificator root
  │                                   │ metadate, XFS, cgroup, filtru, Sentry
  │ API local Docker                  │
  ▼                                   ▼
Docker Engine / containerd ──────── runsc, Sentry și Gofer
  ├─ A · UID 1000, sudo local, sys A, home A, bridge A
  └─ B · UID 1000, sudo local, sys B, home B, bridge B
               │ ieșire prin filtrul nftables al gazdei
               ▼
         excepții administrate pentru DNS, APT și pip

Gazdă dedicată, XFS cu prjquota pe LUKS2
  ├─ web, stări private, straturi Docker și proiecte home distincte
  └─ operator offline → set GPG verificat → suport separat → carantină
```

**Frontiere de încredere**

- Clientul nu stabilește elevul. Webul verifică sesiunea și originea. Managerul autentifică procesul web, iar verificatorul autentifică managerul. Numai managerul dintre serviciile aplicației are acces la Docker. Acest acces este sensibil la nivelul gazdei.
- Tratați ca ostile fișierele, procesele, programele, mesajele și toate răspunsurile invitatului, inclusiv după restart. Dovada de pe gazdă precedă execuția. Lipsa sau contradicția dovezilor trebuie să blocheze operația.
- Baza de încredere include gazda, hardware-ul, hipervizorul dacă există, kernelul, Docker, containerd, runsc, imaginea de bază revizuită, serviciile administrative și operatorul. Root în invitat rămâne separat de root pe gazdă. Verificați această ipoteză independent.
- LUKS2 protejează datele în repaus. Gazda deblocată, starea administrativă, cheile, exporturile și recuperarea sunt domenii separate de acces privilegiat. Conținutul autentificat al unei copii poate rămâne ostil.

## Active în ordinea impactului

| Ordine | Activ | Efect maxim plauzibil |
|---|---|---|
| 1 | Controlul gazdei, runtime-ul, socketurile administrative, cheile | Critic, controlul întregii platforme sau compromiterea tuturor copiilor |
| 2 | Identitățile, sesiunile, lucrările, terminalele și datele elevilor | Ridicat până la critic, acces între conturi, divulgare sau pierdere în masă |
| 3 | Integritatea și disponibilitatea copiilor, restaurarea și ștergerea | Ridicat, recuperare imposibilă sau date reactivate incorect |
| 4 | Disponibilitatea clasei, resursele gazdei și separarea rețelelor | Ridicat, întreruperi pentru alți elevi ori expunerea infrastructurii |

## Acoperire solicitată

| În domeniu | Dovada cerută |
|---|---|
| Revizia predată, imaginea locală, unitățile, profilul Docker și gVisor | Concordanța dintre cod, instalare și starea live, inclusiv la restart și în caz de refuz |
| Separarea A/B și gazdă/invitat, persistența, accesul la dispozitive, rețea și fișiere | Dovezi independente de ieșirea invitatului, cu limitele observațiilor |
| HTTP, Socket.IO, manager și verificator | Legarea operațiilor de identitate, instanță și sesiune, separarea serviciilor, controlul ștergerii în modelul de amenințări |
| CPU, RAM, procese, descriptori, spațiu și inode | Efect asupra subiectului, martorului, managerului și gazdei, timpi, revenire și curățare |
| Backup, migrare și restaurare în carantină | Limite individuale, integritate, semnalizarea omisiunilor, protecția copiilor anterioare și absența activării automate |

**În afara domeniului** sunt producția, rețelele școlilor, orice host sau infrastructură partajată, alte conturi, servicii terțe, furnizorii OAuth, e-mailul, serviciile publice de pachete ca ținte, datele reale, persoanele și ingineria socială. Fără contact cu elevi sau profesori. Fără colectarea de credențiale, persistență pe gazdă, modificări de profil, probe distructive, încărcare neplafonată sau transfer de date în exterior. Orice extindere necesită acord scris înainte de execuție.

## Pregătire și reguli de lucru

1. Operatorul rezervă o gazdă dedicată, deconectată de infrastructura comună, cu date create pentru probă. Furnizează local revizia, imaginea, inventarul versiunilor și o fișă de [rezultate](RESULTS-04.md) goală. Pentru ieșire folosiți numai destinații de laborator aprobate. Dacă nu pot fi izolate, lăsați proba dependentă neexecutată.
2. Operatorul urmează [procedura 04](VALIDATION-04.md) de la verificarea checkoutului până la inventarul gol și marcajul temporar. Operatorul păstrează controlul gazdei, accesul la consolă și toate cheile. Evaluatorul primește doar accesul la cod și la sesiuni sintetice convenit în scris.
3. Pentru probele standard, `isolation-04.sh` creează și șterge singur mediile `zz-test-*` prin CLI. A este subiectul, B este martorul separat. Planul free are 0,5 CPU, 512 MiB RAM, zero swap, 256 procese, 1.024 descriptori per proces, 256 MiB și 50.000 inode pentru home, 512 MiB și 200.000 inode pentru sys. t09 folosește cote mici doar în fixture-ul său. Conturile temporare nu sunt loginuri web. `manager-flow.sh` creează separat un ID sintetic de 31 de cifre, în afara domeniului SQLite, prin clientul local al managerului, apoi îl elimină.
4. Pentru o sesiune interactivă convenită, după curățarea probelor automate, operatorul furnizează două sesiuni de test distincte A și B într-o instalare izolată cu registru sintetic, fără furnizori externi. Folosiți exclusiv date fictive diferite pentru fiecare. Dacă instalarea nu permite acest lucru, limitați partea web la revizia codului și simulările locale, consemnați lipsa. Nu reutilizați conturile automate. Nu puneți parole în raport. La final operatorul revocă sesiunile și elimină resursele sintetice prin fluxul administrativ verificat.
5. O singură probă la un moment dat. Conveniți durata și pragurile de oprire înaintea fiecărei probe. Păstrați limitele și termenele scripturilor. Operatorul urmărește accesul la consolă, spațiul, memoria, sănătatea serviciilor și martorul. Nu rulați acțiuni suplimentare cu privilegii pe gazdă.
6. **Opriți imediat** la date neașteptate, depășirea domeniului, acces neprevăzut, degradarea martorului, lipsa unui control, indisponibilitatea gazdei sau curățare incertă. Nu continuați pentru a demonstra impact mai mare. Alertați responsabilul prin canalul convenit, păstrați doar dovezile minime și lăsați gazda izolată. Operatorul reconciliază inventarul și retrage marcajul. Reluarea cere cauza clarificată și acordul operatorului.

## Punct de plecare și riscuri cunoscute

Sunt disponibile **447 de verificări offline** și **38 de verificări pe server local**. Acestea acoperă politici și refuzuri cu servicii simulate, conținut sintetic, limite individuale de backup, restaurări cu GnuPG real, arhive vechi și interpretarea rapoartelor. Probele 03/07 istorice sunt documentate separat. La predare, probele 04 pe Kubuntu și Ubuntu Server, recuperarea independentă și evaluarea externă sunt încă neconfirmate. Comparați stările cu fișa operatorului pentru revizia primită.

**Risc ridicat deschis pentru identitate.** Un proces web compromis poate declara ID-ul altui elev. SO_PEERCRED confirmă serviciul apelant. Managerul nu deține o dovadă independentă a sesiunii elevului. [Separarea autorității de sesiuni](DESIGN-IDENTITY.md) este o propunere. Evaluați separat cazul elevului cu sudo local și cazul webului compromis.

Alte riscuri includ defecte ale bazei de încredere cu impact critic, canale laterale hardware, costul cumulat al mediilor, stocarea comună, destinații IP partajate și pierderea ultimei copii a unui home omis. Verificarea unui set de date nu demonstrează refacerea funcțională a întregii platforme. Consultați [amenințările 04](THREAT-04.md), [contractul managerului](MANAGER-03.md) și [recuperarea 07](STORAGE-07.md).

## Livrare confidențială

Trimiteți responsabilului desemnat un rezumat al deciziei, inventarul reviziilor și o matrice a acoperirii cu stări confirmat, eșuat, neexecutat sau neconcludent. Separați observațiile de ipoteze și accesul efectiv de impactul posibil. Semnalați imediat constatările critice și ridicate.

Pentru fiecare constatare includeți un ID, titlu, componentă, frontieră, precondiții, severitate și justificare, scop afectat, comportament așteptat și observat, pași minimi de reproducere în laboratorul autorizat, dovadă redactată, remediere sugerată, responsabil propus și criteriu de retestare. Folosiți critic pentru pierderea controlului gazdei ori impact sistemic, ridicat pentru acces între elevi sau pierderi grave, mediu pentru efect limitat și scăzut pentru îmbunătățiri preventive. Precizați încrederea și dificultatea separat.

Fără cod sursă al elevilor, identificatori, hostname-uri, sesiuni, secrete, dumpuri sau jurnale brute. Livrare criptată pe canalul agreat, fără publicare. Ștergeți materialele temporare la acceptarea raportului, cel târziu după șapte zile, și confirmați ștergerea. Păstrați pentru retestare doar constatările redactate și reviziile.
