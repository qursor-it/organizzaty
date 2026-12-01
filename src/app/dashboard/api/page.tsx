import { redirect } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { isOwner } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { TONE_CLASS, type Tone } from "@/lib/status-badge";
import { PageHeader } from "@/app/dashboard/_components/page-header";

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

interface Endpoint {
  method: Method;
  path: string;
  desc: string;
  query?: string;
  body?: string;
  note?: string;
}

interface Group {
  title: string;
  intro?: string;
  endpoints: Endpoint[];
}

const METHOD_TONE: Record<Method, Tone> = {
  GET: "info",
  POST: "success",
  PATCH: "warning",
  PUT: "warning",
  DELETE: "danger",
};

const GROUPS: Group[] = [
  {
    title: "Autenticazione & token",
    endpoints: [
      { method: "POST", path: "/auth/login", desc: "Login email/password (browser). Il campo code è facoltativo: serve solo a chi ha il codice a due passaggi attivo.", body: `{ "email": "user@qursor.it", "password": "********", "code": "123456" }` },
      { method: "POST", path: "/auth/logout", desc: "Logout della sessione corrente." },
      { method: "GET", path: "/auth/tokens", desc: "Elenco dei propri token API." },
      { method: "POST", path: "/auth/tokens", desc: "Crea un token API: il valore in chiaro è restituito una sola volta.", body: `{ "name": "Integrazione Zapier", "expiresAt": "2027-01-01" }` },
      { method: "DELETE", path: "/auth/tokens/:id", desc: "Revoca un token." },
    ],
  },
  {
    title: "Clienti",
    endpoints: [
      { method: "GET", path: "/clients", desc: "Elenco clienti.", query: "page, pageSize, status, type, search" },
      { method: "POST", path: "/clients", desc: "Crea un cliente.", body: `{\n  "name": "ACME S.r.l.",\n  "type": "company",\n  "status": "active",\n  "primaryEmail": "info@acme.it",\n  "vatNumber": "IT01234567890",\n  "city": "Milano"\n}` },
      { method: "GET", path: "/clients/:id", desc: "Dettaglio cliente." },
      { method: "PATCH", path: "/clients/:id", desc: "Aggiorna cliente (stessi campi, opzionali)." },
      { method: "DELETE", path: "/clients/:id", desc: "Archivia (soft delete)." },
      { method: "GET", path: "/clients/:id/timeline", desc: "Timeline aggregata del cliente." },
    ],
  },
  {
    title: "Lead",
    endpoints: [
      { method: "GET", path: "/leads", desc: "Elenco lead.", query: "page, pageSize, status, search" },
      { method: "POST", path: "/leads", desc: "Crea un lead.", body: `{\n  "name": "Mario Rossi",\n  "companyName": "Rossi Web",\n  "email": "mario@rossiweb.it",\n  "status": "new",\n  "estimatedValue": 5000\n}` },
      { method: "GET", path: "/leads/:id", desc: "Dettaglio lead." },
      { method: "PATCH", path: "/leads/:id", desc: "Aggiorna lead." },
      { method: "DELETE", path: "/leads/:id", desc: "Archivia lead." },
      { method: "POST", path: "/leads/:id/convert", desc: "Converte il lead in cliente." },
    ],
  },
  {
    title: "Progetti",
    endpoints: [
      { method: "GET", path: "/projects", desc: "Elenco progetti.", query: "page, pageSize, status, clientId, search" },
      { method: "POST", path: "/projects", desc: "Crea un progetto.", body: `{\n  "clientId": "clnt_123",\n  "name": "Sito vetrina",\n  "status": "active",\n  "budgetAmount": 8000\n}` },
      { method: "GET", path: "/projects/:id", desc: "Dettaglio progetto." },
      { method: "PATCH", path: "/projects/:id", desc: "Aggiorna progetto." },
      { method: "DELETE", path: "/projects/:id", desc: "Archivia progetto." },
    ],
  },
  {
    title: "Task",
    endpoints: [
      { method: "GET", path: "/tasks", desc: "Elenco task.", query: "page, pageSize, status, priority, clientId, projectId, assignedToId, search" },
      { method: "POST", path: "/tasks", desc: "Crea un task.", body: `{\n  "title": "Bozza homepage",\n  "projectId": "proj_123",\n  "assignedToId": "user_123",\n  "priority": "high",\n  "dueDate": "2026-06-15"\n}` },
      { method: "GET", path: "/tasks/:id", desc: "Dettaglio task." },
      { method: "PATCH", path: "/tasks/:id", desc: "Aggiorna task." },
      { method: "DELETE", path: "/tasks/:id", desc: "Archivia task." },
    ],
  },
  {
    title: "Preventivi",
    intro: "I totali sono calcolati dalle righe (quantity > 0, unitPrice ≥ 0).",
    endpoints: [
      { method: "GET", path: "/quotes", desc: "Elenco preventivi.", query: "page, pageSize, status, search" },
      { method: "POST", path: "/quotes", desc: "Crea un preventivo con righe.", body: `{\n  "clientId": "clnt_123",\n  "title": "Preventivo sito",\n  "validUntil": "2026-06-30",\n  "taxRate": 22,\n  "lines": [\n    { "title": "Design UI", "quantity": 1, "unitPrice": 1500, "taxRate": 22 },\n    { "title": "Sviluppo", "quantity": 1, "unitPrice": 3000, "taxRate": 22 }\n  ]\n}` },
      { method: "GET", path: "/quotes/:id", desc: "Dettaglio preventivo." },
      { method: "PATCH", path: "/quotes/:id", desc: "Aggiorna (gli accettati sono immutabili per i non-admin)." },
      { method: "DELETE", path: "/quotes/:id", desc: "Archivia preventivo." },
      { method: "POST", path: "/quotes/:id/status", desc: "Cambia stato.", body: `{ "status": "sent" }` },
      { method: "POST", path: "/quotes/:id/pdf", desc: "Genera il PDF." },
      { method: "GET", path: "/quotes/:id/pdf", desc: "Scarica l'ultimo PDF generato." },
    ],
  },
  {
    title: "Fatture (owner/admin)",
    endpoints: [
      { method: "GET", path: "/invoices", desc: "Elenco fatture.", query: "page, pageSize, status, search" },
      { method: "POST", path: "/invoices", desc: "Crea una fattura con righe.", body: `{\n  "clientId": "clnt_123",\n  "dueDate": "2026-07-01",\n  "taxRate": 22,\n  "lines": [\n    { "title": "Acconto", "quantity": 1, "unitPrice": 2000, "taxRate": 22 }\n  ]\n}` },
      { method: "GET", path: "/invoices/:id", desc: "Dettaglio fattura." },
      { method: "PATCH", path: "/invoices/:id", desc: "Aggiorna fattura." },
      { method: "DELETE", path: "/invoices/:id", desc: "Archivia fattura." },
      { method: "POST", path: "/invoices/:id/status", desc: "Cambia stato.", body: `{ "status": "issued" }` },
      { method: "POST", path: "/invoices/from-quote/:quoteId", desc: "Crea una fattura da un preventivo accettato." },
    ],
  },
  {
    title: "Incassi / Pagamenti (owner/admin)",
    intro: "Con status: received viene generato un movimento in entrata sul conto toAccountId.",
    endpoints: [
      { method: "GET", path: "/payments", desc: "Elenco incassi.", query: "page, pageSize, status, clientId, invoiceId" },
      { method: "POST", path: "/payments", desc: "Registra un incasso.", body: `{\n  "clientId": "clnt_123",\n  "amount": 1500,\n  "method": "bank_transfer",\n  "status": "received",\n  "paymentDate": "2026-06-10",\n  "toAccountId": "acc_123",\n  "notes": "Acconto sito"\n}` },
      { method: "GET", path: "/payments/:id", desc: "Dettaglio incasso." },
      { method: "PATCH", path: "/payments/:id", desc: "Aggiorna (al cambio importo il movimento è risincronizzato)." },
      { method: "DELETE", path: "/payments/:id", desc: "Elimina incasso." },
    ],
  },
  {
    title: "Spese (owner/admin)",
    intro: "Con status: paid viene generato un movimento in uscita dal conto paidFromAccountId.",
    endpoints: [
      { method: "GET", path: "/expenses", desc: "Elenco spese.", query: "page, pageSize, status, categoryId, projectId" },
      { method: "POST", path: "/expenses", desc: "Registra una spesa.", body: `{\n  "description": "Hosting annuale",\n  "amount": 120,\n  "categoryId": "cat_123",\n  "status": "paid",\n  "expenseDate": "2026-06-01",\n  "paidFromAccountId": "acc_123",\n  "supplierName": "OVH"\n}` },
      { method: "GET", path: "/expenses/:id", desc: "Dettaglio spesa." },
      { method: "PATCH", path: "/expenses/:id", desc: "Aggiorna spesa." },
      { method: "DELETE", path: "/expenses/:id", desc: "Elimina spesa." },
      { method: "GET", path: "/expense-categories", desc: "Elenco categorie di spesa." },
      { method: "POST", path: "/expense-categories", desc: "Crea una categoria.", body: `{ "name": "Hosting", "color": "#22c55e", "isActive": true }` },
    ],
  },
  {
    title: "Costi fissi (owner/admin)",
    endpoints: [
      { method: "GET", path: "/fixed-costs", desc: "Elenco costi fissi.", query: "page, pageSize, categoryId, frequency, activeOnly" },
      { method: "POST", path: "/fixed-costs", desc: "Crea un costo fisso.", body: `{\n  "name": "Abbonamento software",\n  "amount": 29,\n  "frequency": "monthly",\n  "startDate": "2026-01-01"\n}` },
      { method: "GET", path: "/fixed-costs/:id", desc: "Dettaglio." },
      { method: "PATCH", path: "/fixed-costs/:id", desc: "Aggiorna." },
      { method: "DELETE", path: "/fixed-costs/:id", desc: "Elimina." },
    ],
  },
  {
    title: "Conti & Movimenti (owner/admin)",
    intro: "Tipi conto: company_account, cash, founder_wallet, receivable, payable, tax_reserve, project_budget, other.",
    endpoints: [
      { method: "GET", path: "/money-accounts", desc: "Elenco conti con saldo." },
      { method: "POST", path: "/money-accounts", desc: "Crea un conto.", body: `{ "name": "Conto BancaSella", "type": "company_account", "initialBalance": 1000 }` },
      { method: "GET", path: "/money-accounts/:id/balance", desc: "Saldo derivato (initialBalance + entrate − uscite)." },
      { method: "GET", path: "/money-movements", desc: "Elenco movimenti.", query: "page, pageSize, accountId, clientId, projectId" },
      { method: "POST", path: "/money-movements", desc: "Crea un movimento (almeno uno tra from/toAccountId, non uguali).", body: `{\n  "fromAccountId": "acc_1",\n  "toAccountId": "acc_2",\n  "amount": 250,\n  "reason": "Giroconto"\n}` },
    ],
  },
  {
    title: "Note",
    endpoints: [
      { method: "GET", path: "/notes", desc: "Elenco note di un'entità.", query: "page, pageSize, clientId|leadId|projectId|taskId|quoteId|invoiceId" },
      { method: "POST", path: "/notes", desc: "Crea una nota.", body: `{ "content": "Chiamata fatta, richiamare lunedì", "clientId": "clnt_123", "title": "Call" }` },
      { method: "GET", path: "/notes/:id", desc: "Dettaglio." },
      { method: "PATCH", path: "/notes/:id", desc: "Aggiorna." },
      { method: "DELETE", path: "/notes/:id", desc: "Elimina." },
    ],
  },
  {
    title: "Calendario",
    endpoints: [
      { method: "GET", path: "/calendar-events", desc: "Elenco eventi.", query: "page, pageSize, from, to, clientId" },
      { method: "POST", path: "/calendar-events", desc: "Crea un evento.", body: `{\n  "title": "Call kickoff",\n  "startAt": "2026-06-12T10:00:00Z",\n  "endAt": "2026-06-12T11:00:00Z",\n  "clientId": "clnt_123"\n}` },
      { method: "GET", path: "/calendar-events/:id", desc: "Dettaglio." },
      { method: "PATCH", path: "/calendar-events/:id", desc: "Aggiorna." },
      { method: "DELETE", path: "/calendar-events/:id", desc: "Elimina." },
    ],
  },
  {
    title: "Comunicazioni",
    intro: "kind: email|call|meeting · direction: inbound|outbound|internal · externalId univoco per import idempotente.",
    endpoints: [
      { method: "GET", path: "/communications", desc: "Elenco per cliente oppure ricerca full-text.", query: "clientId | q, limit" },
      { method: "POST", path: "/communications", desc: "Registra una comunicazione.", body: `{\n  "clientId": "clnt_123",\n  "kind": "email",\n  "direction": "inbound",\n  "subject": "Richiesta preventivo",\n  "body": "Buongiorno, vorrei...",\n  "occurredAt": "2026-06-10T09:30:00Z"\n}` },
      { method: "DELETE", path: "/communications/:id", desc: "Elimina." },
    ],
  },
  {
    title: "Tag",
    endpoints: [
      { method: "GET", path: "/tags", desc: "Elenco tag." },
      { method: "POST", path: "/tags", desc: "Crea un tag.", body: `{ "name": "premium", "color": "#8b5cf6" }` },
      { method: "POST", path: "/tags/:id/assign", desc: "Assegna un tag a un'entità.", body: `{ "entityType": "client", "entityId": "clnt_123" }` },
      { method: "DELETE", path: "/tags/:id/assign", desc: "Rimuove l'assegnazione (stesso body)." },
    ],
  },
  {
    title: "Allegati",
    intro: "POST in multipart/form-data con i campi file, entityType, entityId (opzionale clientId).",
    endpoints: [
      { method: "GET", path: "/attachments", desc: "Elenco allegati di un'entità.", query: "entityType, entityId" },
      { method: "POST", path: "/attachments", desc: "Carica un file (multipart/form-data)." },
      { method: "GET", path: "/attachments/:id/download", desc: "Scarica il file." },
      { method: "DELETE", path: "/attachments/:id", desc: "Elimina l'allegato." },
    ],
  },
  {
    title: "Utenti (solo owner)",
    endpoints: [
      { method: "GET", path: "/users", desc: "Elenco utenti." },
      { method: "POST", path: "/users", desc: "Crea/invita un utente.", body: `{ "name": "Giulia", "email": "giulia@qursor.it", "password": "********", "role": "member" }` },
    ],
  },
  {
    title: "Impostazioni (owner/admin)",
    endpoints: [
      { method: "GET", path: "/settings", desc: "Impostazioni applicative." },
      { method: "PATCH", path: "/settings", desc: "Aggiorna le impostazioni." },
    ],
  },
  {
    title: "Dashboard, ricerca e report (read-only)",
    endpoints: [
      { method: "GET", path: "/dashboard", desc: "KPI e contatori della dashboard." },
      { method: "GET", path: "/forecast", desc: "Proiezioni economiche." },
      { method: "GET", path: "/search", desc: "Ricerca globale cross-entità.", query: "q" },
      { method: "GET", path: "/audit-logs", desc: "Log delle operazioni sensibili.", query: "page, pageSize, entityType, entityId, userId, action" },
    ],
  },
];

function Code({ children }: { children: string }) {
  return (
    <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-3 text-xs leading-relaxed">
      <code>{children}</code>
    </pre>
  );
}

function MethodBadge({ method }: { method: Method }) {
  return (
    <span
      className={cn(
        "inline-flex w-16 shrink-0 justify-center rounded px-2 py-0.5 text-xs font-semibold",
        TONE_CLASS[METHOD_TONE[method]],
      )}
    >
      {method}
    </span>
  );
}

export default async function ApiDocsPage() {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!isOwner(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>
            La documentazione API è riservata all&apos;owner.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="API"
        description={
          <>
            Endpoint REST sotto <code className="rounded bg-muted px-1">/api/v1</code> per usare
            HUB dall&apos;esterno. Documento completo:{" "}
            <code className="rounded bg-muted px-1">docs/API.md</code>.
          </>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Come iniziare</CardTitle>
          <CardDescription>Autenticazione, formato risposte ed errori.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div>
            <p className="font-medium">Autenticazione</p>
            <p className="text-muted-foreground">
              Genera un token da <strong>Profilo → Token API</strong> (formato{" "}
              <code className="rounded bg-muted px-1">hub_…</code>, mostrato una sola
              volta) e invialo nell&apos;header a ogni richiesta:
            </p>
            <Code>{`Authorization: Bearer hub_xxxxxxxx`}</Code>
          </div>
          <div>
            <p className="font-medium">Formato delle risposte</p>
            <Code>{`Singolo:  { "data": { ... } }
Lista:    { "data": [ ... ], "pagination": { "page": 1, "pageSize": 20, "total": 42 } }
Errore:   { "error": { "code": "VALIDATION_ERROR", "message": "…", "details": { } } }`}</Code>
          </div>
          <div>
            <p className="font-medium">Codici di errore</p>
            <p className="text-muted-foreground">
              <code className="rounded bg-muted px-1">VALIDATION_ERROR</code> (400),{" "}
              <code className="rounded bg-muted px-1">UNAUTHORIZED</code> (401),{" "}
              <code className="rounded bg-muted px-1">FORBIDDEN</code> (403),{" "}
              <code className="rounded bg-muted px-1">NOT_FOUND</code> (404),{" "}
              <code className="rounded bg-muted px-1">CONFLICT</code> (409),{" "}
              <code className="rounded bg-muted px-1">INVALID_STATE_TRANSITION</code> (409),{" "}
              <code className="rounded bg-muted px-1">INTERNAL_ERROR</code> (500).
            </p>
          </div>
          <div>
            <p className="font-medium">Paginazione</p>
            <p className="text-muted-foreground">
              Le liste accettano <code className="rounded bg-muted px-1">page</code> (default 1) e{" "}
              <code className="rounded bg-muted px-1">pageSize</code> (default 20, max 100), più i
              filtri indicati per ciascun endpoint. Date in ISO 8601, importi in EUR.
            </p>
          </div>
          <div>
            <p className="font-medium">Esempio</p>
            <Code>{`curl -X POST https://host/api/v1/clients \\
  -H "Authorization: Bearer hub_xxx" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"ACME S.r.l.","type":"company"}'`}</Code>
          </div>
        </CardContent>
      </Card>

      {GROUPS.map((group) => (
        <Card key={group.title}>
          <CardHeader>
            <CardTitle className="text-base">{group.title}</CardTitle>
            {group.intro ? (
              <CardDescription>{group.intro}</CardDescription>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-4">
            {group.endpoints.map((ep) => (
              <div key={ep.method + ep.path} className="border-b pb-3 last:border-b-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <MethodBadge method={ep.method} />
                  <code className="break-all text-sm font-medium">
                    /api/v1{ep.path}
                  </code>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{ep.desc}</p>
                {ep.query ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    <span className="font-medium">Query:</span> {ep.query}
                  </p>
                ) : null}
                {ep.body ? <Code>{ep.body}</Code> : null}
                {ep.note ? (
                  <p className="mt-1 text-xs text-muted-foreground">{ep.note}</p>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
