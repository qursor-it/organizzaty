<p align="center">
  <img src="docs/immagini/logo.svg" alt="" width="88" height="88">
</p>

<h1 align="center">Organizzaty</h1>

<p align="center">
  <strong>Il gestionale open source per freelance, studi e piccoli team.</strong><br>
  Clienti, progetti, preventivi e cassa in un unico posto. Sul tuo server, con i tuoi dati.
</p>

<p align="center">
  <a href="LICENSE"><img alt="Licenza AGPL-3.0" src="https://img.shields.io/badge/licenza-AGPL--3.0-blue"></a>
  <a href="https://github.com/qursor-it/organizzaty/actions/workflows/test.yml"><img alt="Test" src="https://github.com/qursor-it/organizzaty/actions/workflows/test.yml/badge.svg"></a>
  <img alt="Self-hosted con Docker" src="https://img.shields.io/badge/self--hosted-Docker%20Compose-2496ED?logo=docker&logoColor=white">
  <img alt="Next.js 15" src="https://img.shields.io/badge/Next.js-15-black?logo=next.js">
</p>

<p align="center">
  <a href="https://www.producthunt.com/posts/organizzaty?utm_source=badge-featured&utm_medium=badge"><img src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1371543&theme=light" alt="Organizzaty su Product Hunt" width="250" height="54" /></a><br>
  Siamo su Product Hunt: lasciaci un feedback.
</p>

<p align="center">
  <a href="#-avvio-rapido">Avvio rapido</a> ·
  <a href="#-cosa-puoi-fare">Funzionalità</a> ·
  <a href="docs/SELF_HOSTING.md">Self-hosting</a> ·
  <a href="#-contribuire">Contribuire</a>
</p>

![Dashboard di Organizzaty con riepilogo di incassi, spese e saldi](docs/immagini/dashboard.png)

## Perché Organizzaty

Chi lavora in proprio finisce spesso con un foglio di calcolo per i preventivi, un'app per i task, una per il calendario e una cartella piena di PDF. Organizzaty mette tutto insieme e segue un incarico **dal primo contatto all'ultimo pagamento**.

- 🏠 **I dati restano tuoi.** Database e allegati stanno sulla tua installazione, senza account esterni.
- 🆓 **Gratis, anche per uso commerciale.** Codice aperto sotto AGPL-3.0, nessun limite di utenti o spazio.
- 🇮🇹 **Pensato in italiano.** Interfaccia, documenti e flussi nati per chi lavora in Italia.
- 🐳 **Un comando per partire.** Tutti i servizi girano in Docker Compose.

## ✨ Cosa puoi fare

| | Area | Cosa ci fai |
| --- | --- | --- |
| 👥 | **Clienti e lead** | Anagrafiche, contatti, potenziali clienti e la timeline di ogni rapporto. |
| 📋 | **Progetti e task** | Priorità, responsabili, scadenze, Kanban di team e personale, ore registrate. |
| 📄 | **Preventivi** | Documenti con versioni, PDF pronti da inviare e conversione in fattura. |
| 💶 | **Fatture e cassa** | Fatture, incassi, spese, costi fissi, entrate ricorrenti, conti e previsioni. |
| 📅 | **Calendario e call** | Eventi e proposte di call con scelta degli orari tramite link pubblico. |
| 📝 | **Note e conoscenza** | Note in cartelle con editing in tempo reale e lavagne disegnabili. |
| ✉️ | **Email** | Collega le caselle del team e ritrova la corrispondenza accanto al cliente. |
| 🔐 | **Sicurezza** | Autenticazione a due fattori, ruoli, registro delle attività ed esportazione completa dei dati. |

<details>
<summary>📸 Altre schermate</summary>

| Clienti | Task |
| --- | --- |
| ![Anagrafica clienti con ricerca e filtro per stato](docs/immagini/clienti.png) | ![Elenco dei task con stato, priorità e assegnatario](docs/immagini/task.png) |

</details>

## 🚀 Avvio rapido

Ti serve solo **Docker con Compose v2** e circa 2 GB di RAM liberi per la prima build.

```bash
git clone https://github.com/qursor-it/organizzaty.git
cd organizzaty
cp .env.selfhost.example .env   # poi compila i segreti, vedi sotto
docker compose -f docker-compose.selfhost.yml up -d --build
```

1. Genera i segreti richiesti in `.env` seguendo la [guida alla configurazione](docs/SELF_HOSTING.md#configurazione).
2. Avvia i container con il comando qui sopra. La prima build richiede qualche minuto.
3. Apri **http://localhost:3000/configura**, crea il primo account e attiva l'autenticazione a due fattori.

Vuoi metterlo online? La [guida al self-hosting](docs/SELF_HOSTING.md) spiega HTTPS con reverse proxy, aggiornamenti, backup e ripristino.

## 🧱 Com'è fatto

| Componente | Tecnologia |
| --- | --- |
| App web e API | Next.js 15, React 19, TypeScript |
| Database | PostgreSQL 16 con Prisma e Row-Level Security |
| Editing collaborativo | Servizio dedicato su WebSocket |
| PDF | Servizio dedicato con browser headless |
| Test | Vitest, Playwright, smoke test Docker in CI |

## 🤝 Contribuire

Ogni contributo è benvenuto, dalle segnalazioni alle pull request.

- 🐛 **Hai trovato un bug o hai un'idea?** Apri una [issue](https://github.com/qursor-it/organizzaty/issues).
- 🛠️ **Vuoi lavorare sul codice?** Leggi la [guida per contribuire](CONTRIBUTING.md) e la [guida ai test](docs/TESTING.md).
- 🔒 **Hai trovato una vulnerabilità?** Segnalala in privato come spiegato in [SECURITY.md](SECURITY.md).

Partecipando accetti il [Codice di condotta](CODE_OF_CONDUCT.md). Le novità di ogni versione sono nel [CHANGELOG](CHANGELOG.md).

## 🏢 Il progetto e Qursor

<a href="https://qursor.it/"><img src="docs/immagini/qursor-logo.png" alt="Qursor" width="36" height="37"></a>

Organizzaty è un progetto di **Qursor SRL**, che sviluppa software e prodotti digitali a Firenze. [Visita qursor.it](https://qursor.it/)

## 📜 Licenza

Il codice originale è distribuito sotto la [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). Se modifichi Organizzaty e lo offri ad altri via rete, devi rendere disponibile il codice delle tue modifiche. I componenti e gli asset di terze parti mantengono le proprie [licenze](public/licenses/README.md). Il logo Qursor è usato per identificare l'azienda.

Creatori e titolari dei diritti sul codice originale sono **Qursor SRL, Bernardo Manfriani, Bryan Brucculeri e Gianmarco Ferruzzi**.
