import { Image as ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatBytes } from "@/lib/format-size";
import { getClientLogo } from "@/modules/clients/client.service";
import {
  CLIENT_LOGO_MIME_TYPES,
  MAX_CLIENT_LOGO_BYTES,
} from "@/modules/clients/client.schema";
import { ToastForm } from "../../_components/toast-form";
import { removeClientLogoAction, uploadClientLogoAction } from "../actions";
import { SectionCard } from "../../_components/section-card";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

/**
 * Card «Logo»: il marchio del cliente che finisce in testata ai preventivi.
 *
 * PNG/JPEG/WebP/SVG (vedi `CLIENT_LOGO_MIME_TYPES`): l'`accept`
 * dell'input è la stessa lista che il service ricontrolla lato server, non una
 * seconda regola. Il file caricato resta anche fra gli allegati del cliente —
 * è lì che vive — e «Rimuovi» stacca il logo senza cancellarlo.
 */
export async function ClientLogoCard({
  clientId,
  manage,
}: {
  clientId: string;
  manage: boolean;
}) {
  const logo = await getClientLogo(clientId);

  return (
    <SectionCard
      id="logo"
      title="Logo"
      icon={ImageIcon}
      contentClassName="space-y-3"
    >
      {logo ? (
        <div className="flex h-24 items-center justify-center rounded-lg border bg-background p-3">
          {/* Route autenticata che serve il file inline; `object-contain` in un
              riquadro fisso: un'immagine enorme non deforma il rail. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={logo.previewUrl}
            alt="Logo del cliente"
            className="max-h-full max-w-full object-contain"
          />
        </div>
      ) : (
        <EmptyState
          title="Nessun logo"
          hint="Comparirà in testata ai preventivi."
        />
      )}

      {manage ? (
        <div className="space-y-2">
          <ToastForm
            action={uploadClientLogoAction}
            success="Logo aggiornato"
            error="Caricamento non riuscito"
            resetOnSuccess
            className="flex items-center gap-2"
          >
            <input type="hidden" name="clientId" value={clientId} />
            <Label htmlFor="client-logo-file" className="sr-only">
              Carica logo
            </Label>
            <input
              id="client-logo-file"
              type="file"
              name="file"
              accept={CLIENT_LOGO_MIME_TYPES.join(",")}
              required
              className="min-w-0 flex-1 text-xs text-muted-foreground file:mr-2 file:cursor-pointer file:rounded-md file:border-0 file:bg-secondary file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-secondary-foreground hover:file:bg-secondary/80"
            />
            <Button type="submit" variant="outline" size="sm">
              Carica
            </Button>
          </ToastForm>

          {/* Detto qui perché il motivo va conosciuto PRIMA di scegliere il
              file (se il caricamento fallisce, il toast riporta comunque il
              messaggio del service). Il tetto viene da `MAX_CLIENT_LOGO_BYTES`;
              i formati sono in parole le stesse di `CLIENT_LOGO_MIME_TYPES`
              (che alimenta l'`accept` qui sopra) e del messaggio d'errore del
              service. */}
          <p className="text-xs text-muted-foreground/70">
            PNG, JPEG, WebP o SVG, massimo {formatBytes(MAX_CLIENT_LOGO_BYTES)}.
          </p>

          {logo ? (
            <ToastForm action={removeClientLogoAction} success="Logo rimosso">
              <input type="hidden" name="clientId" value={clientId} />
              <Button
                type="submit"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
              >
                Rimuovi
              </Button>
            </ToastForm>
          ) : null}
        </div>
      ) : null}
    </SectionCard>
  );
}
