import Link from "next/link";
import { redirect } from "next/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getCurrentUser } from "@/lib/auth";
import { dayKeyInTz, formatRome } from "@/lib/datetime";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { canReadClients } from "@/modules/clients/client.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import {
  canManageFileShares,
  canReadFileShares,
} from "@/modules/file-shares/file-share.permissions";
import {
  listFilesByShares,
  listShares,
  listSubmissions,
} from "@/modules/file-shares/file-share.service";
import { PageHeader } from "../_components/page-header";
import { ReceivedTable, type ReceivedRowData } from "./received-table";
import { ShareDialog } from "./share-dialog";
import { shareState } from "./share-state";
import { ShareTable, type ShareRowData } from "./share-table";

const BASE_PATH = "/dashboard/condivisioni";

/**
 * I tre tab della sezione. "invio" e "richieste" sono i due versi dello stesso
 * oggetto (una `FileShare` di tipo download o upload); "ricevuti" è l'inbox
 * degli invii arrivati dall'esterno.
 */
const TABS = [
  { value: "invio", label: "Invio file" },
  { value: "richieste", label: "Richieste file" },
  { value: "ricevuti", label: "Ricevuti" },
] as const;

type ShareTab = (typeof TABS)[number]["value"];

const TAB_VALUES: readonly string[] = TABS.map((t) => t.value);
const STATE_FILTERS: readonly string[] = ["active", "inactive"];
const STATUS_FILTERS: readonly string[] = ["new", "handled"];

/** Data e ora dell'invio ricevuto, nel formato del gestionale (Europe/Rome). */
const RECEIVED_AT_FORMAT: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

/** Numero da query string, se è un intero positivo; altrimenti il default dello schema. */
function positiveInt(value: string | undefined, max?: number): number | undefined {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return undefined;
  return max ? Math.min(n, max) : n;
}

export default async function CondivisioniPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    q?: string;
    clientId?: string;
    state?: string;
    status?: string;
    page?: string;
    pageSize?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canReadFileShares(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>
            Non hai i permessi per vedere le condivisioni.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const tab: ShareTab = TAB_VALUES.includes(sp.tab ?? "")
    ? (sp.tab as ShareTab)
    : "invio";
  const canManage = canManageFileShares(actor);
  const type = tab === "richieste" ? "upload" : "download";

  // Ogni parametro passa da una whitelist (o da un taglio di lunghezza) prima
  // di arrivare allo schema Zod del service: un valore inventato nella query
  // string deve degradare al default, non far esplodere la pagina con un
  // ZodError (stessa regola della pagina File).
  const q = (sp.q ?? "").trim().slice(0, 200);
  const clientId = sp.clientId ?? "";
  const state = STATE_FILTERS.includes(sp.state ?? "") ? (sp.state as string) : "";
  const status = STATUS_FILTERS.includes(sp.status ?? "") ? (sp.status as string) : "";

  const [clients, result, inbox] = await Promise.all([
    // Serve sia ai nomi cliente della tabella sia al selettore dei dialog: una
    // query sola per tutta la pagina, nessuna risoluzione riga per riga.
    canReadClients(actor) ? listClientOptions(actor) : Promise.resolve([]),
    // Si interroga SOLO il tab attivo: gli altri due si caricheranno quando ci
    // si naviga (i tab sono link, non stato client).
    tab === "ricevuti"
      ? Promise.resolve(undefined)
      : listShares(actor, {
          type,
          q: q || undefined,
          clientId: clientId || undefined,
          state: state || undefined,
          page: positiveInt(sp.page),
          pageSize: positiveInt(sp.pageSize, 100),
        }),
    tab === "ricevuti"
      ? listSubmissions(actor, {
          status: status || undefined,
          clientId: clientId || undefined,
          page: positiveInt(sp.page),
          pageSize: positiveInt(sp.pageSize, 100),
        })
      : Promise.resolve(undefined),
  ]);

  // I file servono solo agli invii (sulle richieste le righe Attachment della
  // share sono quelle RICEVUTE): una query per l'intera pagina, non una per riga.
  const filesByShare =
    tab === "invio" && result && result.items.length > 0
      ? await listFilesByShares(actor, result.items.map((s) => s.id))
      : {};

  const clientName = new Map(clients.map((c) => [c.id, c.name]));

  const rows: ShareRowData[] = (result?.items ?? []).map((share) => ({
    id: share.id,
    title: share.title,
    description: share.description,
    type: share.type,
    clientId: share.clientId,
    clientName: share.clientId ? (clientName.get(share.clientId) ?? null) : null,
    files: (filesByShare[share.id] ?? []).map((file) => ({
      id: file.id,
      fileName: file.fileName,
      fileSize: file.fileSize,
    })),
    submissionCount: share._count.submissions,
    expiresAtLabel: share.expiresAt
      ? formatRome(share.expiresAt, {
          day: "2-digit",
          month: "short",
          year: "numeric",
        })
      : "—",
    // Il giorno di parete italiano, non quello UTC: la scadenza è salvata a
    // fine giornata Europe/Rome, e il campo deve riproporre quello stesso
    // giorno (vedi `fineGiornataItaliana` nello schema).
    expiresAtInput: share.expiresAt ? dayKeyInTz(share.expiresAt) : "",
    publicToken: share.publicToken,
    state: shareState(share),
  }));

  // Il nome cliente lo porta già il service (risolto in blocco, e senza
  // perdere i clienti cestinati): qui non si passa dalla mappa delle opzioni.
  const receivedRows: ReceivedRowData[] = (inbox?.items ?? []).map((submission) => ({
    id: submission.id,
    uploaderName: submission.uploaderName,
    receivedAtLabel: submission.completedAt
      ? formatRome(submission.completedAt, RECEIVED_AT_FORMAT)
      : "—",
    shareTitle: submission.share.title,
    clientId: submission.clientId,
    clientName: submission.clientName ?? null,
    message: submission.message,
    files: submission.files.map((file) => ({
      id: file.id,
      fileName: file.fileName,
      fileSize: file.fileSize,
    })),
    reviewed: submission.reviewedAt !== null,
  }));

  const receivedTotal = inbox?.total ?? 0;
  const description =
    tab === "ricevuti"
      ? `${receivedTotal} ${receivedTotal === 1 ? "invio ricevuto" : "invii ricevuti"}. I file arrivati dalle richieste condivise all'esterno.`
      : tab === "richieste"
        ? `${result?.total ?? 0} richieste file. Link per farti mandare file da fuori.`
        : `${result?.total ?? 0} invii. Link protetti da password per far scaricare file a chi non ha un account.`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Condivisioni"
        description={description}
        actions={
          canManage ? (
            <ShareDialog
              clients={clients}
              defaultType={tab === "invio" ? "download" : "upload"}
            />
          ) : null
        }
      />

      {/* Tab pilotati dall'URL: sono link, così il tab attivo è condivisibile
          e la pagina interroga soltanto quello (niente stato client da
          risincronizzare). */}
      <Tabs value={tab}>
        <TabsList>
          {TABS.map((item) => (
            <TabsTrigger key={item.value} value={item.value} asChild>
              <Link href={`${BASE_PATH}?tab=${item.value}`}>{item.label}</Link>
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value={tab} className="mt-2">
          {inbox ? (
            <ReceivedTable
              rows={receivedRows}
              clients={clients}
              canManage={canManage}
              basePath={BASE_PATH}
              searchParams={{
                tab,
                status: status || undefined,
                clientId: clientId || undefined,
                pageSize: sp.pageSize,
              }}
              page={inbox.page}
              pageSize={inbox.pageSize}
              total={inbox.total}
              status={status}
              clientId={clientId}
            />
          ) : result ? (
            <ShareTable
              rows={rows}
              type={type}
              clients={clients}
              canManage={canManage}
              maxUploadBytes={MAX_UPLOAD_BYTES}
              basePath={BASE_PATH}
              searchParams={{
                tab,
                q: q || undefined,
                clientId: clientId || undefined,
                state: state || undefined,
                pageSize: sp.pageSize,
              }}
              page={result.page}
              pageSize={result.pageSize}
              total={result.total}
              q={q}
              clientId={clientId}
              state={state}
            />
          ) : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
