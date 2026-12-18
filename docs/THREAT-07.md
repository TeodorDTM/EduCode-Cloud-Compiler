# Sarcina 07 · model de amenințări

Protejăm conținutul persistent al elevilor, conturile, metadatele Docker și copiile de recuperare. Considerăm ostile fișierele, procesele, legăturile și răspunsurile din invitat, procesul web și mediul de transport al copiilor. Avem încredere în operator, sursele instalate de root, kernel, systemd, utilitarele gazdei și managerul din [03](THREAT-03.md). Gazda este dedicată.

| Situație | Control și limită |
|---|---|
| Disc furat, casat sau acces fizic la serverul oprit | LUKS2 sub XFS, parolă introdusă după boot, fără cheie locală în clar. Rămân vizibile dimensiunea, alocările fișierului rar și antetul. Un volum XTS nu autentifică sectoarele. Nu detectează toate modificările sau revenirea la o versiune veche. |
| Copie pierdută, publicată, modificată sau trunchiată | Cheie independentă, criptare autentificată înaintea exportului, verificarea integrală înaintea extragerii, restaurare izolată și comparație SHA-256. Un inventar separat, de încredere, trebuie să detecteze ștergerea sau înlocuirea setului cu unul vechi valid. |
| Proces web sau elev compromis | Niciun acces la cheile volumului ori copiilor, dispozitive, arhive sau directoarele altor elevi prin montări. Webul are nevoie de SQLite în clar la rulare. Rămâne riscul de a declara identitatea altui elev prin protocolul 03. |
| Eroare de montare, suspendare, configurare greșită | Refuz înainte de scriere sau lansare. Verificăm gazda, dispozitivul și activarea cotelor. Nu autorizăm pe baza etichetei XFS, numelui mapperului, unui răspuns din invitat sau unui rezultat vechi. |
| Scurgeri indirecte | Fără swap, hibernare, dumpuri, jurnale persistente în afara volumului sau copii temporare publice. Datele istorice de pe discul vechi nu devin criptate prin copiere. |
| Root compromis pe gazda pornită, acces la RAM sau boot modificat înainte de deblocare | Atacatorul poate citi și schimba datele montate, captura parole, falsifica verificări și extrage chei. Criptarea în repaus nu oferă protecție în aceste condiții. Izolează gazda, reconstruiește din surse sigure, rotește cheile și restaurează dintr-o copie anterioară verificată. |

Nu garantăm disponibilitatea la umplerea discului, distrugerea ambelor chei ori pierderea tuturor copiilor. Nu revocăm retroactiv fluxuri deja expediate, descărcări sau copii din browser. Oprește controlat serviciile înainte de întreținere. Nu autoriza pilotul numai pe baza simulărilor.
