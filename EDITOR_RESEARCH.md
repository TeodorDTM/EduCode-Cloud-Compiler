# EduCode — cercetare editor VS Code / CLion

Data: 25 octombrie 2026. Cercetare și propunere de implementare, nu listă de funcții deja implementate.

Actualizare: implementarea inițială C/C++ este descrisă separat în [SEMANTIC_EDITOR.md](SEMANTIC_EDITOR.md). Restul acestui document păstrează cercetarea și etapele propuse.

## Concluzie

Direcția recomandată este păstrarea interfeței EduCode și a Monaco, cu servicii de analiză semantică pentru limbaje. Primul obiectiv este completarea corectă pentru codul și bibliotecile proiectului. Predicția AI de linii întregi este un proiect separat.

Implementarea actuală din `frontend/js/code-completion.js` colectează identificatori din fișierul curent, ignorând anumite tokenuri. Nu rezolvă declarații, tipuri, domenii de vizibilitate, overloaduri sau legături între fișiere. Clasifică un nume ca funcție după textul care îl urmează. Această abordare explică limitele observate și trebuie înlocuită ca sursă principală de sugestii.

## Ce oferă CLion și de ce contează

| Funcționalitate | Comportament relevant pentru EduCode |
| --- | --- |
| Completare semantică | Propune nume accesibile în contextul cursorului. |
| Potrivire flexibilă | Recunoaște abrevieri CamelCase/snake_case și fragmente ale numelui. |
| Smart completion | Restrânge propunerile după context și tipul așteptat. |
| Semnături | Arată parametrii și variantele unei funcții în timpul apelului. |
| Completarea instrucțiunilor | Ajută la închiderea corectă a construcțiilor sintactice. |
| Clasarea sugestiilor cu ML | Reordonează candidați existenți; nu inventează implementări. |

Surse: [completare CLion](https://www.jetbrains.com/help/clion/auto-completing-code.html), [smart editor](https://www.jetbrains.com/clion/features/smart-editor.html), [statement completion](https://www.jetbrains.com/help/clion/advanced-code-completion.html).

CLion mai oferă informații discrete în cod: nume de parametri, tipuri deduse pentru `auto` și indicii despre conversii. Acestea ajută la citirea apelurilor fără să modifice sursa. [Inlay Hints](https://www.jetbrains.com/help/clion/inlay-hints.html)

Refactorizările includ redenumire cu actualizarea referințelor, extragere de funcții/variabile, inline și schimbarea semnăturii. Ele trebuie tratate ca transformări de cod analizat, nu ca înlocuiri globale de text. [Refactoring](https://www.jetbrains.com/help/clion/refactoring-source-code.html), [Rename](https://www.jetbrains.com/help/clion/rename-refactorings.html)

Full Line completion folosește modele locale pentru propuneri de linii sau mai multe linii și se acceptă prin Tab. Este distinctă de identificarea simbolurilor existente. Integrarea unui language server nu furnizează automat această capacitate. [Full Line completion](https://www.jetbrains.com/help/clion/full-line-code-completion.html)

### Atenție la versiuni

Documentația consultată este pentru CLion 2026.2. Motorul implicit este cel cunoscut anterior drept Nova; Classic este separat. Nu echivalăm integrarea clangd în EduCode cu întregul motor CLion. [Motoarele CLion](https://www.jetbrains.com/help/clion/working-with-source-code.html), [detalii ale platformei](https://plugins.jetbrains.com/docs/intellij/clion.html)

Pentru postfix completion, documentația oficială este contradictorie: pagina dedicată începe spunând că nu este disponibilă pentru C/C++, dar mai jos descrie suportul; pagina de prezentare îl menționează de asemenea. Pentru acest punct este necesară verificarea într-o versiune concretă CLion. În EduCode ar fi o funcție opțională, implementată și testată separat, fără promisiunea copierii comportamentului exact. [Postfix completion](https://www.jetbrains.com/help/clion/postfix-code-completion.html), [prezentare smart editor](https://www.jetbrains.com/clion/features/smart-editor.html)

## Ce preluăm din experiența VS Code

Interfață aerisită, acțiuni accesibile din tastatură, multicursor, selecții multiple, navigare rapidă și completare controlabilă. VS Code separă sugestiile limbajului, fragmentele predefinite și cuvintele găsite în text. Amestecarea lor fără prioritizare produce zgomot. [IntelliSense](https://code.visualstudio.com/docs/editing/intellisense), [editare](https://code.visualstudio.com/docs/editing/codebasics)

Monaco provine din sursele VS Code, dar nu include automat întregul produs sau extensiile lui. Extensiile VS Code nu pot fi instalate pur și simplu în Monaco standalone. [Monaco FAQ](https://github.com/microsoft/monaco-editor#faq)

Eficiența trebuie măsurată în EduCode: latență la tastare, apariția sugestiilor, utilizarea memoriei și numărul de proiecte simultane. Nu există o garanție de performanță obținută numai din alegerea bibliotecii.

## Arhitectura recomandată

```text
Monaco în browser
        ↕ modificări de text + cereri de analiză
Transport autentificat prin backendul EduCode
        ↕ protocol LSP
Serviciu de limbaj în containerul personal
        ├─ C/C++: clangd
        └─ Python: Pyright
```

Aceasta este propunerea pentru proiect, nu arhitectura internă a CLion.

Pentru C/C++, clangd oferă sugestii contextuale, semnături, informații la hover, navigare, referințe, diagnosticare, formatare și anumite refactorizări. Nu acoperă automat toate funcțiile CLion; și redenumirea are limite, de exemplu în anumite macro-uri și template-uri. [Funcții clangd](https://clangd.llvm.org/features)

Pentru Python, Pyright expune prin LSP completare, semnături, hover, navigare, referințe și rename. Capacitățile se negociază cu serverul, fără a presupune că Pyright este identic cu extensia Pylance. [Implementare language server](https://github.com/microsoft/pyright/blob/main/packages/pyright-internal/src/languageServerBase.ts), [instalare](https://github.com/microsoft/pyright/blob/main/docs/installation.md)

Conexiunea cu Monaco poate folosi un client LSP existent. Alegerea versiunilor trebuie verificată într-un prototip: proiectul are Monaco 0.39.0 încărcat prin AMD, iar soluțiile moderne pot cere schimbarea integrării și a modului de build. Nu instalăm ultima versiune a unui client presupunând compatibilitate. [Monaco Language Client](https://github.com/TypeFox/monaco-languageclient/blob/main/docs/introduction.md)

### Cerințe tehnice pentru EduCode

- Analiza trebuie să primească și modificările nesalvate, fără scriere pe disc la fiecare tastă și fără schimbarea regulilor de autosalvare.
- Fiecare proiect are rădăcină și context propriu. Răspunsurile vechi se anulează sau sunt ignorate după schimbarea fișierului/versiunii.
- Serverul stabilește utilizatorul și containerul; clientul nu poate selecta resursele altui cont.
- Rezultatele cu editări în alte fișiere sunt validate și coordonate cu drafturile. Rename nu trebuie să suprascrie modificări nesalvate.
- Căile proiectelor personalizate rămân suportate; nu limităm totul la o cale implicită hardcodată.
- Serviciile pornesc la nevoie, sunt reutilizate controlat și se opresc după inactivitate/logout/reset.
- Containerul are acum 512 MB RAM și 0,5 CPU. Bugetul trebuie testat împreună cu compilarea și terminalele; indexarea C++ poate necesita schimbări de resurse. Nu mărim limitele implicit.
- Toolchain-ul analizat trebuie să corespundă compilării: standard, macro-uri, biblioteci și căi de headere.

clangd are nevoie de comenzile reale de compilare. Pentru exemple simple putem furniza configurație explicită; proiectele cu mai multe fișiere trebuie să aibă o bază de compilare, de regulă `compile_commands.json`. Altfel pot apărea erori false chiar când programul compilează. [Configurare proiect clangd](https://clangd.llvm.org/installation.html#project-setup)

## Experiența propusă pentru utilizator

- La text obișnuit: prag configurabil, implicit două caractere.
- După `.`, `->`, `::`: cerere imediată de membri/nume aplicabile.
- `Ctrl+Space`: cerere explicită, inclusiv înainte de două caractere.
- `Tab`: acceptă sugestia vizibilă; în afara completării păstrează indentarea. Într-un snippet, navighează între câmpuri conform contextului.
- `Enter`: inițial păstrează linia nouă, cu opțiune pentru acceptarea sugestiilor.
- `Esc`: închide sugestia fără să modifice textul.
- Funcțiile pot insera paranteze fără dublare; parametrul activ este evidențiat.
- Numele locale relevante precedă cuvintele generice și snippet-urile; fără alegerea forțată a tuturor candidaților ca favoriți.
- Hover afișează tipul și documentația; erorile apar și într-un panou Problems.

Acestea sunt decizii propuse pentru EduCode, nu scurtături atribuite tuturor IDE-urilor.

## Ordinea implementării

1. **C/C++ semantic:** integrare clangd și context de compilare, completare, semnături, hover și erori în timp ce scrii. Înlocuim furnizorul textual ca sursă principală, fără o a doua listă concurentă.
2. **Navigare și transformări:** definiție, referințe, outline, rename cu preview, quick fixes și formatare.
3. **Python:** Pyright, importuri și mediul Python real din container; fără a promite formatare din Pyright.
4. **Productivitate:** fragmente configurabile, hints discrete, completarea construcțiilor și eventual postfix.
5. **Predicție AI opțională:** evaluare separată a modelului, resurselor, confidențialității și costului. Fără dependență de AI pentru completarea semantică de bază.

## Criterii de acceptare

1. O variabilă locală apare unde este accesibilă, iar una din altă funcție nu poluează lista.
2. `std::vector<int> values; values.` propune membri ai vectorului chiar dacă nu au mai fost scriși în fișier.
3. Un apel afișează parametrii și overloadurile, actualizând parametrul activ după virgulă.
4. Funcțiile din headerele proiectului sunt găsite și se poate naviga la definiție.
5. Propunerile se actualizează pentru cod nesalvat, fără pierderea drafturilor la schimbarea tabului.
6. Rename distinge două variabile cu același text, dar cu identitate diferită.
7. Tab, Enter, Esc, snippets și multicursor nu produc inserări accidentale.
8. Nu există contaminare între conturi/proiecte sau aplicarea unui diagnostic vechi pe tabul nou.
9. Sunt măsurate latențele la rece/după indexare și consumul de resurse. Un obiectiv inițial de evaluat este P95 sub 300 ms pentru sugestii după încălzire, pe proiecte mici, cu hardware și concurență documentate; nu este un rezultat deja obținut.

Nu s-au instalat dependențe și nu s-a modificat implementarea editorului în această etapă de cercetare.
