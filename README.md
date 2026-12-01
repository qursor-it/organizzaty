<p align="center">
  <img src="docs/immagini/logo.svg" alt="" width="80" height="80">
</p>

<h1 align="center">Organizzaty</h1>

<p align="center"><strong>Il gestionale open source per freelance, studi e piccoli team.</strong></p>

<p align="center">
  <a href="#cosa-puoi-fare">Funzionalità</a> ·
  <a href="#installazione">Installazione</a> ·
  <a href="#contribuire">Contribuire</a> ·
  <a href="#licenza">Licenza</a>
</p>

![Dashboard di Organizzaty con riepilogo di incassi, spese e saldi](docs/immagini/dashboard.png)

## Cosa puoi fare

Organizzaty riunisce clienti, progetti, preventivi e cassa. Puoi seguire un incarico dal primo colloquio all'ultimo pagamento.

| Area | Cosa puoi fare |
| --- | --- |
| **Clienti e contatti** | Gestisci anagrafiche, clienti potenziali e storico delle attività. |
| **Progetti e task** | Assegna priorità e responsabilità, segui le scadenze in Kanban e nel calendario. |
| **Preventivi** | Prepara documenti, salva le versioni e scarica i PDF. |
| **Fatture e cassa** | Registra manualmente fatture, pagamenti, spese e trasferimenti tra conti. |

<details>
<summary>Guarda le schermate Clienti e Task</summary>

| Clienti | Task |
| --- | --- |
| ![Anagrafica clienti con ricerca e filtro per stato](docs/immagini/clienti.png) | ![Elenco dei task con stato, priorità e assegnatario](docs/immagini/task.png) |

</details>

## Installazione

Puoi usare Organizzaty gratuitamente sul tuo computer o su un tuo server, anche per uso commerciale. Ti serve Docker Compose. Il database e gli allegati risiedono sulla tua installazione, che funziona senza account Qursor.

1. Clona il repository e copia `.env.selfhost.example` in `.env`.
2. Compila i valori richiesti nella [guida al self-hosting](docs/SELF_HOSTING.md#configurazione) e avvia i container.

   ```bash
   docker compose -f docker-compose.selfhost.yml up -d --build
   ```

3. Apri `http://localhost:3000/configura`, crea il primo account e imposta l'autenticazione a due fattori.

La [guida al self-hosting](docs/SELF_HOSTING.md) copre anche accesso remoto con HTTPS, aggiornamenti, backup e ripristino.

## Contribuire

Per segnalare un problema o proporre una modifica, apri una [issue](https://github.com/qursor-it/organizzaty/issues). Per lavorare sul codice, consulta la [guida ai test](docs/TESTING.md).

## Il progetto e Qursor

<a href="https://qursor.it/"><img src="docs/immagini/qursor-logo.png" alt="Qursor" width="36" height="37"></a>

Organizzaty è un progetto di **Qursor SRL**, che sviluppa software e prodotti digitali a Firenze. [Visita qursor.it](https://qursor.it/)

## Licenza

Il codice originale è distribuito sotto la [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). I componenti e gli asset di terze parti mantengono le proprie [licenze](public/licenses/README.md). Il logo Qursor è usato per identificare l'azienda.

Creatori e titolari dei diritti sul codice originale sono **Qursor SRL, Bernardo Manfriani, Bryan Brucculeri e Gianmarco Ferruzzi**.
