import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { canReadClients } from "@/modules/clients/client.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { canManageQuotes } from "@/modules/quotes/quote.permissions";
import {
  getQuoteDocumentData,
  listQuoteClauseTemplates,
} from "@/modules/quotes/quote.service";
import { QuoteEditorShell } from "./quote-editor-shell";

/**
 * Editor del documento preventivo: modulo a sinistra, anteprima A4 a destra.
 *
 * Una sola lettura (`getQuoteDocumentData`) porta documento, anagrafica
 * cliente e brand: da lì in poi il lavoro è tutto lato client, con
 * autosalvataggio — la pagina non si ricarica mentre si scrive.
 */
export default async function PreventivoEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const { id } = await params;
  const data = await getQuoteDocumentData(actor, id).catch((e) => {
    if (e instanceof NotFoundError) return null;
    throw e;
  });
  if (!data) notFound();

  // Chi non può modificare non ha nulla da fare qui: il dettaglio mostra già
  // il preventivo in sola lettura.
  if (!canManageQuotes(actor)) redirect(`/dashboard/preventivi/${id}`);

  // Letture indipendenti: l'elenco clienti e la libreria clausole non
  // dipendono l'uno dall'altra.
  //
  // L'elenco clienti è del modulo CLIENTI: senza `clients: read`
  // `listClientOptions` lancerebbe e la pagina non si aprirebbe più. Il
  // selettore resta quindi senza opzioni — coerente con `updateQuoteDocument`,
  // che a quell'utente rifiuta comunque il cambio di cliente (F-05) — e il
  // documento si modifica in tutto il resto.
  const [clients, clauseTemplates] = await Promise.all([
    canReadClients(actor) ? listClientOptions(actor) : [],
    listQuoteClauseTemplates(actor, { onlyActive: true }),
  ]);

  return (
    <>
      <QuoteEditorShell
        quote={data.quote}
        client={data.client}
        brand={data.brand}
        fontKey={data.fontKey}
        issuer={data.issuer}
        clients={clients}
        // Solo i campi che il selettore copia nel documento: date e flag della
        // libreria non servono al client.
        clauseTemplates={clauseTemplates.map((t) => ({
          id: t.id,
          title: t.title,
          bodyHtml: t.bodyHtml,
        }))}
        canManage
      />
    </>
  );
}
