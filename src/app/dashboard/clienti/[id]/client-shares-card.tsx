import { Share2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { CurrentUser } from "@/lib/auth";
import {
  canManageFileShares,
  canReadFileShares,
} from "@/modules/file-shares/file-share.permissions";
import { listShares } from "@/modules/file-shares/file-share.service";
import type {
  FileShareListRow,
  FileShareType,
} from "@/modules/file-shares/file-share.types";
import { ShareDialog } from "../../condivisioni/share-dialog";
import { ShareCopyLinkButton } from "../../condivisioni/share-public-link";
import { shareState, ShareStateBadge } from "../../condivisioni/share-state";
import { SectionCard, SectionLink } from "../../_components/section-card";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

/** Righe mostrate in card: l'elenco completo è nella sezione Condivisioni. */
const MAX_ROWS = 5;

/** Etichetta del verso del flusso, con le parole della console. */
const TYPE_LABEL: Record<FileShareType, string> = {
  download: "Invio",
  upload: "Richiesta",
};

/**
 * Card «Condivisioni» della scheda cliente: i link esterni intestati a questo
 * cliente, nei due versi (invii e richieste), con stato e copia del link.
 *
 * I file RICEVUTI da una richiesta non stanno qui: nascono già come allegati
 * del cliente e compaiono da soli nella card «Allegati» qui sopra. Questa card
 * parla solo dei link.
 *
 * DUE CHIAMATE a `listShares` invece di una funzione dedicata nel service:
 * `type` è obbligatorio nella query della lista (una pagina per tab), e i due
 * `pageSize: MAX_ROWS` bastano — le prime 5 righe dell'unione, ordinate per
 * `createdAt desc`, stanno per forza dentro le prime 5 di ciascun tipo. Sono
 * due chiamate in parallelo a numero fisso (nessun N+1) su un service già
 * testato e già sotto permesso: una `listSharesForClient` avrebbe aggiunto
 * superficie al modulo per risparmiare una query di conteggio.
 */
export async function ClientSharesCard({
  actor,
  clientId,
  clientName,
}: {
  actor: CurrentUser;
  clientId: string;
  clientName: string;
}) {
  if (!canReadFileShares(actor)) return null;

  const [sent, requested] = await Promise.all([
    listShares(actor, { type: "download", clientId, pageSize: MAX_ROWS }).catch(
      () => null,
    ),
    listShares(actor, { type: "upload", clientId, pageSize: MAX_ROWS }).catch(
      () => null,
    ),
  ]);
  if (!sent || !requested) return null;

  const rows: FileShareListRow[] = [...sent.items, ...requested.items]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, MAX_ROWS);
  const total = sent.total + requested.total;
  const canManage = canManageFileShares(actor);

  return (
    <SectionCard
      id="condivisioni"
      title="Condivisioni"
      icon={Share2}
      count={total}
      action={
        <SectionLink
          href={`/dashboard/condivisioni?clientId=${clientId}`}
          label="Tutte"
        />
      }
    >
      {rows.length === 0 ? (
        <EmptyState
          title="Nessuna condivisione per questo cliente"
          hint="Un link protetto da password per mandargli file o farseli mandare."
        />
      ) : (
        <div className="space-y-2">
          {rows.map((share) => (
            <div
              key={share.id}
              className="flex items-center gap-2 rounded-lg border bg-background p-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{share.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{TYPE_LABEL[share.type]}</Badge>
                  <ShareStateBadge state={shareState(share)} />
                </div>
              </div>
              <ShareCopyLinkButton token={share.publicToken} title={share.title} />
            </div>
          ))}
        </div>
      )}

      {/* Quick-create già intestato al cliente: il selettore mostra solo lui
          (siamo nella sua scheda), il resto del form è quello della console.
          Sta FUORI dal ramo vuoto/pieno di proposito: dopo la creazione il
          chiamante fa `router.refresh()`, la card passa da vuota a piena e un
          dialog montato dentro il ramo verrebbe smontato proprio mentre mostra
          il link appena creato (l'unico momento in cui si può copiare). */}
      {canManage ? (
        <div className="mt-3 flex justify-center">
          <ShareDialog
            clients={[{ id: clientId, name: clientName }]}
            defaultClientId={clientId}
          />
        </div>
      ) : null}
    </SectionCard>
  );
}
