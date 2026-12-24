# Resurse și supraveghere · 08 și 09

**Actualizare 14–15.** Pentru paginile actuale, [protocolul de reatașare](LIVE-1415.md) și [revizia de securitate](THREAT-1415.md) înlocuiesc descrierea istorică a registrului web, Stop pe același socket și anularea imediată la deconectare.

**Actualizare 10–11.** [Analiza publicării](THREAT-1011.md) descrie suspendarea scriitorilor din același home, limitele și riscurile rămase pentru operațiile concurente.

Extinde [03](THREAT-03.md), [04](THREAT-04.md) și [07](THREAT-07.md). Pilotul rămâne blocat. Un părinte Docker, un compilator și un terminal cu același UID în același invitat nu oferă frontiere independente. Elevul poate avea sudo, poate modifica interpreții și poate lăsa descendenți cu alte grupuri de procese. Webul compromis poate fabrica mesaje. Managerul și verificatorul sunt de încredere, la fel și imaginea operatorului, Docker, runsc, XFS, sistemul de operare și blocările administrative.

| Impact | Constatare în fluxul inițial | Măsură și probă necesară |
|---|---|---|
| Ridicat | Închiderea fluxului exec nu dovedea dispariția descendenților. Oprirea containerului personal ar fi întrerupt terminalul. | Worker runsc per operație, control extern al întregului container inclusiv după exit normal, termen, Stop, deconectare sau restart. Verifică dispariția workerului și a cgroup, plus continuitatea terminalului. |
| Ridicat | Helperii modificabili prin sudo puteau ignora verificările locale. Copierea și ștergerea foloseau liste complete și nu aveau buget comun de arbore. | Imagine fixată, sistem read-only, fără rețea ori privilegii suplimentare, Python izolat, parcurgere pe descriptori, limite și termen extern. Testele includ linkuri, fișiere rare și directoare adânci. |
| Ridicat | Managerul avea limite de transport, dar 64 de transferuri mari, cadre mici, stderr și Base64 multiplicau costul în web. Un singur elev putea ocupa sloturi comune. | Plafoane separate de octeți, cadre, rate și linii, cozi finite pe proprietar, transferuri reduse și blocuri fixe. Măsoară memoria web, a managerului și a gazdei la sarcină simultană. |
| Mediu | La Stop în timpul pregătirii sau după deconectare, o operație asincronă putea continua și lansa ulterior programul. | Anulare pe durata cererii, inclusiv în coadă și la verificare. Stop se aplică exclusiv cererii de pe același socket. Test separat pentru reconectare și expirarea sesiunii. |
| Ridicat, rezidual | Un worker nou partajează home cu terminalul. O ștergere administrativă sau un backup în paralel ar putea întâlni un scriitor. | Verificare a workerilor înainte de ștergerea unui cont numeric. Oprește webul, golește operațiile și confirmă lipsa workerilor înainte de mentenanță, inclusiv recuperare și schimbări de plan. |

## Cazuri reproduse cu Docker simulat

- **Ridicat.** După anulare, o creare confirmată târziu putea lăsa un worker rezervat. O reconciliere eșuată putea permite noi porniri. Testele cer eliminarea resursei și blocarea pornirilor la eșec.
- **Mediu.** Un descendent putea păstra stdout deschis după ieșirea părintelui. Managerul verifică independent starea exec și identitatea. Rămâne de măsurat întârzierea cu care Docker raportează ieșirea.
- **Mediu.** Un transfer întrerupt putea rămâne în așteptare după închiderea conexiunii. Testele pentru cititor lent și upload întrerupt cer eliberarea fluxului și a ascultătorilor.

## Riscuri reziduale

- Un manager indisponibil nu poate solicita oprirea. Un daemon blocat poate păstra resurse după termen. Refuzul curățării blochează operațiile noi în workeri. Verifică jurnalul și procesele, apoi repornește managerul după remediere. Orice worker rămas, dovadă ambiguă sau depășire a bugetului în laborator blochează promovarea.
- Un terminal deja compromis poate lansa comenzi independent și poate modifica simultan propriile date. Protecțiile nu izolează elevul de propriile procese și nici de modificări concurente în home. Protecția descriptorilor previne urmărirea legăturilor în operațiile de fișiere. Compilatorul și programul pot citi și bibliotecile din imagine. Spațiul, inode-urile și banda I/O rămân resurse comune.
- Limita pe CPU a cgroup controlează rata agregată. Timpul CPU pe proces, timpul real, memoria și numărul sarcinilor din invitat trebuie măsurate separat. Contorul gazdei pentru pids nu dovedește singur numărul proceselor virtualizate. Limitele de fișier la scriere nu limitează dimensiunea unui fișier existent creat în terminal. Legătura dintre cgroup, tmpfs, Gofer și contabilizarea kernelului trebuie validată în laborator.
- Imaginile fixe nu includ instalările locale ale elevului din stratul sys. Timpul de creare al workerilor și folosirea simultană a aceluiași bind de către două sandboxuri necesită test real de coerență. Repetă probele 01, 04–07 pe gazda țintă.
- Identitatea declarată de web, retenția jurnalului și riscurile de întrerupere a scrierii din 10–11 rămân deschise. Nu se înregistrează cod, căi, corpuri, chei de sesiune sau ieșiri. ID-urile pseudonime sunt accesibile operatorilor autorizați. Expiră jurnalele și copiile acestora în maximum șapte zile în laborator. Nu exporta datele elevilor.
