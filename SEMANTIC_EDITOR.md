# Asistență semantică C/C++ în EduCode

Implementare inițială: 25 octombrie 2026.

## Disponibil acum

Monaco comunică prin Socket.IO autentificat cu un proces clangd din containerul personal. C și C++ folosesc sugestii semantice, nu furnizorul anterior care colecta cuvinte din fișier. Python păstrează temporar completarea textuală existentă și snippet-urile.

- Completare pentru simbolurile accesibile și pentru membrii de după `.`, `->`, `::`.
- Semnături și overloaduri la apelarea unei funcții; acceptarea funcției inserează paranteze și cere afișarea parametrilor.
- Informații despre simbol la hover.
- Erori și avertismente pentru cod nesalvat, prin markerii Monaco.
- Go to Definition (Ctrl+F12 în browser pe Linux), Find References (Shift+F12), lista de simboluri (Ctrl+Shift+O) și formatarea documentului prin acțiunile Monaco. Definițiile din alte fișiere se deschid în taburi Workspace.
- Tab acceptă sugestia vizibilă. Enter păstrează linia nouă, Esc închide lista. Ctrl+Space cere explicit sugestii. Tab în afara listei păstrează indentarea/navigarea snippet-urilor.

Nu sunt implementate încă rename semantic, quick fixes, un panou Problems separat, inlay hints, postfix/statement completion avansat, Pyright sau predicție AI.

## Instalare

Containere noi:

```bash
docker build -f docker/Dockerfile -t eccc-student-env .
```

Containere existente: reconstruirea imaginii nu le modifică automat. Administratorul poate instala uneltele în containerul unui cont, păstrând filesystem-ul și volumul:

```bash
node backend/scripts/installLanguageTools.js ID_CONT
```

Scriptul verifică politica și proprietarul containerului înainte de instalare. Nu șterge conturi sau proiecte. Containerul trebuie să ruleze și să aibă acces la repository-urile Ubuntu. Instalarea nu se execută automat la fiecare cerere de completare.

După modificarea backendului, repornește `node backend/server.js` și reîncarcă Workspace. Indicatorul din bara de jos arată `C/C++ · Ready`, conectare sau indisponibilitate. Editorul și drafturile rămân utilizabile dacă serviciul de analiză nu este disponibil.

## Contextul compilării

clangd citește configurația de compilare a proiectului, inclusiv `compile_commands.json`. În lipsa acesteia, fallback-ul este GNU C17 sau GNU C++17, corespunzător standardelor implicite ale GCC 11 din imaginea actuală. Proiectele care folosesc alte standarde, macro-uri sau biblioteci trebuie să furnizeze comenzile de compilare corecte; altfel pot apărea diagnostice diferite de rezultatul compilării.

Nu este introdus un nou sistem de build multifile. Butoanele Run/Debug își păstrează comportamentul anterior.

## Drafturi, izolare și resurse

- Modificările se transmit incremental după o pauză scurtă de tastare și se sincronizează înainte de cereri. Nu se salvează pe disc pentru fiecare tastă.
- Buffer-ele sunt separate pe conexiune de browser. Backendul determină containerul din sesiune și rădăcina din proiectele contului; identificatorii trimiși suplimentar de client nu selectează contul.
- Se sincronizează și modelele restaurate din același proiect și limbaj, inclusiv headere nesalvate.
- Diagnosticele și rezultatele cererilor se aplică numai versiunii modelului pentru care au fost calculate.
- Cel mult două contexte proiect/limbaj sunt păstrate pe fereastră; cele mai vechi sunt eliminate la deschiderea altora. Modelele și drafturile editorului nu se închid.
- Limite: patru procese pe cont, 32 global, 32 documente/conexiune, 5 MB/fișier și 10 MB cumulat pentru buffer-ele unei conexiuni. clangd folosește un worker.
- Un context fără documente se închide după 30 de secunde. Deconectarea închide fluxul; supervisorul oprește grupul de procese clangd. Durata maximă a unui proces este 30 de minute; la o cerere ulterioară poate fi repornit.
- Cererile disponibile sunt limitate explicit. Nu sunt executate comenzi sau editări solicitate de serverul de limbaj. Documentația Markdown nu este marcată drept conținut de încredere.

## Validare

```bash
npm test
npm run test:language
```

A doua suită are nevoie de Docker și de imaginea reconstruită. Folosește baze în memorie și containere temporare. Verifică transportul LSP, Unicode/UTF-16, editări incrementale, izolarea conturilor și revocarea accesului, precum și clangd real: STL, vizibilitate, headere, semnături, hover, definiții, formatare, erori pentru text nesalvat și oprirea proceselor.

Testul Docker semantic rulează cu 512 MB RAM și 0,5 CPU. Aceasta verifică scenariile mici din suită; nu este un benchmark pentru proiecte mari sau mai mulți utilizatori simultan.

Testul browser izolat este disponibil prin `node tests/semantic-browser-server.cjs`. Acesta servește interfața reală, cu conturi fictive și clangd într-un container temporar. Nu folosește baza sau fișierele utilizatorilor reali.

Fișierele din `tests/` sunt ignorate de Git conform regulii existente a proiectului.
