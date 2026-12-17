# Integrarea ulterioară cu backendul

Pentru implementarea curentă a sarcinilor 01 și 03, vezi [verificarea mediului](../docs/SANDBOX-01.md), [API-ul managerului](../docs/MANAGER-03.md) și [instalarea](../docs/DEPLOY-03.md).

Referințele istorice de mai jos indică revizia `dd6b788` și sarcinile din [docs/PLAN.md](../docs/PLAN.md). Etapa 1 lasă aplicația și editorul pe fluxul existent. Scripturile sunt pentru administrarea unui laborator. Procesul web nu trebuie să primească drepturi sudo pentru a le executa.

## 01 · Verificare înainte de pornire și execuție

| Loc | Modificare viitoare |
|---|---|
| `backend/services/dockerService.js:81–113, 116–130` | Unește verificarea cazurilor existent și nou. Rezolvă proprietarul din sesiune, creează resursa oprită și inspectează înainte de orice start. Elimină condiționarea de `NODE_ENV`. Folosește ID-ul inspectat. |
| `backend/services/dockerService.js:18–33, 39–66, 149–159` | Revalidează înaintea repornirii și execuției, inclusiv în retry. Erorile de pornire, expirarea așteptării și imposibilitatea inițializării directoarelor trebuie propagate. |
| `backend/services/sandboxPolicy.js:4–18, 19–37` | Înlocuiește așteptarea volumului cu o singură montare bind verificată la sursă și destinație. Solicită etichetele de proprietate, instanța cunoscută, rețeaua unică, runsc și limitele efective. Refuză destinatarii diferiți, symlinkurile, namespace-urile partajate și orice resursă suplimentară. |
| `backend/services/containerRuntime.js:2–10, 16–22` | Mapează o singură dată ID-ul intern verificat la `edu_<id>`. Păstrează regula de identificare a conturilor din aplicație. ID-urile de test acceptate de CLI nu extind permisiunile HTTP. Înlocuiește etichetele vechi și centralizează crearea rețelei. |

**Acceptare.** Un test cu Docker simulat trebuie să acopere crearea, refolosirea și repornirea. La orice nepotrivire se așteaptă zero apeluri start/exec. Un schimb de nume după inspectare nu trebuie să schimbe destinația.

## 03 · Acces Docker separat

| Loc | Modificare viitoare |
|---|---|
| `backend/server.js:16–25` și `backend/services/dockerService.js:1–8, 81–144` | Înlocuiește accesul direct la daemon cu un serviciu local separat. Definește operații limitate și autentificate. Serviciul validează proprietarul și planul la fiecare acțiune, inclusiv citirea consumului și ștergerea. |
| `backend/services/dockerService.js:195–212, 217–258, 307–355, 362–399, 405–415, 429–433` | Rutează terminalul, clangd, Run, compilarea și fișierele prin același control. Verifică sesiunea inclusiv la reconectarea Socket.IO. Nu transmite opțiuni Docker, comenzi administrative, căi de gazdă sau ID-uri arbitrare primite de la browser. |
| `backend/services/accountDeletion.js:26–48` | Înlocuiește căutarea după numele vechi și ștergerea volumului cu o operație autorizată, reluabilă, legată de instanță. Menține evidența resurselor istorice până la migrarea lor verificată. |

**Acceptare.** Procesul web rulează fără acces la daemon. Testele refuză operații pe alt cont, accesul după revocare și opțiunile nepermise. Nu expune interfața administrativă `student-usage.sh` fără ID unui elev.

## 04 · Izolarea UID 0

| Loc | Modificare viitoare |
|---|---|
| `backend/services/containerRuntime.js:16–22` și `backend/services/sandboxPolicy.js:19–36` | Cere explicit `HostConfig.Runtime=runsc`. Verifică din serviciul de încredere configurația activă a daemonului, identitatea runtime-ului, separarea proceselor și limitele cgroup. Păstrează `student` ca utilizator inițial. |
| `backend/services/dockerService.js:90–113, 121–129, 149–159` | Blochează pornirea sau execuția dacă lipsesc dovezile externe. Mesajele de la `uname`, `id` și programele din invitat pot fi falsificate. Rulează inițializarea DNS numai după verificarea externă a containerului pornit. Nu comuta la runtime-ul implicit. |

**Acceptare.** t01, t06 și t08 furnizează indicii de laborator. Mai trebuie un control extern de izolare pe gazda țintă și teste negative cu runtime lipsă ori modificat. Nu acorda acces comun până nu sunt închise și cerințele P0 pentru trafic și criptare.

## 05 · Filtrarea traficului de ieșire

În laborator, [setup-egress.sh](../infra/setup-egress.sh) instalează tabelul nftables `inet educode_egress` și serviciul de actualizare a adreselor. [Politica](../infra/README.md#filtrarea-traficului-de-ieșire--sarcina-05) privește numai bridge-urile administrate de scripturile de laborator. Fluxul web actual rămâne separat și nu beneficiază automat de aceste reguli.

| Loc | Modificare viitoare |
|---|---|
| `backend/services/containerRuntime.js:16–22` | Serviciul local de încredere trebuie să înscrie bridge-ul real înainte de pornire și să retragă înscrierea la ștergere. Leagă ID-ul de rețea, proprietarul și instanța de starea privată. Nu accepta de la client nume de interfețe, adrese DNS, destinații sau reguli. |
| `backend/services/sandboxPolicy.js:4–37` | Verifică extern serviciul, identitatea tabelului, regulile active, apartenența bridge-ului, gateway-ul și configurația DNS. Pentru indisponibilitate sau abatere, refuză pornirea și execuția. Nu acorda procesului web CAP_NET_ADMIN, sudo sau acces la daemon. |
| `backend/services/dockerService.js:18–33, 39–66, 81–144` | Aplică verificările la prima pornire, reutilizare, reconectare și retry. Dacă verificarea de după pornire eșuează, oprește instanța. `dns=configured` descrie scrierea în invitat. Nu confirmă filtrarea sau funcționarea DNS. Un fișier DNS personalizat nu extinde excepțiile gazdei. |

**Acceptare în laborator.** La [retestarea pe Kubuntu](../infra/REPORT-STAGE1.md#retestarea-filtrului-pe-kubuntu), t10 a trecut separat și în suita de zece teste. Contorul `protect_peers` a confirmat refuzul între cele două medii în ambele direcții și după stop/start. Probele IPv6 au indicat lipsa rutei sau a stivei.

**După integrare.** Repetă [t10](../infra/verify/t10-egress.sh) cu două conturi, inclusiv după repornirea Docker și a gazdei. Testează separat serviciul inactiv, absența tabelului și schimbarea rețelei. Regula pe IP și port permite și alte nume găzduite la aceeași adresă. Evaluează riscul adreselor CDN comune și al tunelării DNS înainte de accesul elevilor. Nu presupune că probele din laborator validează serverul sau vechiul backend.

## 06 · Cote și persistență

| Loc | Modificare viitoare |
|---|---|
| `backend/services/containerRuntime.js:3, 12–15, 19–22` și `backend/services/dockerService.js:94, 118–125, 155` | Înlocuiește volumul cu home-ul individual pe XFS. Solicită cota fixă `StorageOpt.size` la creare. Verifică proiectele și limitele XFS reale pentru ambele spații, inclusiv moștenirea. |
| `backend/services/sandboxPolicy.js:10–18, 29–36` | Preia verificările din `infra/student.py`. Infrastructura acoperă spațiul și numărul de inode pe ambele proiecte. Refuză cotele lipsă sau diferite de cele înregistrate, valorile `isoft` și `ihard` inegale, proiectele schimbate sau suprapuse și alte montări. |
| `backend/services/dockerService.js:110–112, 125–128, 289–302, 405–415, 429–433` | Păstrează aceleași căi din invitat pentru Workspace și Explorer. Raportează distinct spațiul epuizat. La schimbarea planului folosește planul curent și cota XFS citită înapoi. Eticheta Docker păstrează planul inițial. |

**Acceptare în laborator.** [Rularea pe Kubuntu](../infra/REPORT-STAGE1.md#verificarea-cotelor-pe-laptop) a confirmat cotele de spațiu și inode pentru home și sys. În [t09](../infra/verify/t09-inode-quota.sh), al doilea elev a putut salva și rula după fiecare refuz, iar primul a reluat scrierea în home după creșterea cotei fără repornire. Repetă t02–t04, t07 și t09 pe Ubuntu Server și după integrarea în backend. Verifică și scrierea concurentă la reducerea planului și recuperarea după o întrerupere. Migrarea datelor istorice necesită o etapă separată cu backup verificat.
