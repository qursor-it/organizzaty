import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { formatBytes } from "@/lib/format-size";
import {
  BRAND_LOGO_MIME_TYPES,
  MAX_BRAND_LOGO_BYTES,
} from "@/modules/settings/settings.schema";
import { ToastForm } from "../_components/toast-form";
import { removeBrandLogoAction, uploadBrandLogoAction } from "./actions";

/**
 * Card «Logo» delle Impostazioni: il marchio della board, uno solo per tutti.
 *
 * Gemella di `client-logo-card.tsx` (quella è il logo del cliente, questa
 * quello di chi emette) e con le stesse scelte: solo raster, e l'`accept`
 * dell'input è la stessa lista che il service ricontrolla lato server, non una
 * seconda regola.
 *
 * Differenza voluta: qui «Rimuovi» cancella davvero il file. Il logo del
 * cliente resta fra i suoi allegati perché è lì che vive; questo file esiste
 * solo per essere il logo, quindi staccarlo senza cancellarlo lascerebbe
 * soltanto spazio occupato che nessuno può più raggiungere.
 */
export function BrandLogoCard({
  logoUrl,
  canEdit,
}: {
  logoUrl: string | null;
  canEdit: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Logo</CardTitle>
        <CardDescription>
          Marchio condiviso della board: compare in testata ai preventivi di
          tutti gli emittenti e sulle pagine che aprono i destinatari esterni
          (proposta di call, condivisione file).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {logoUrl ? (
          <div className="flex h-24 w-full max-w-xs items-center justify-center rounded-lg border bg-background p-3">
            {/* `object-contain` in un riquadro fisso: un'immagine enorme non
                deforma la pagina. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={logoUrl}
              alt="Logo della board"
              className="max-h-full max-w-full object-contain"
            />
          </div>
        ) : (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Nessun logo. I preventivi escono con il marchio incluso
            nell&apos;applicazione.
          </p>
        )}

        {canEdit ? (
          <div className="space-y-2">
            <ToastForm
              action={uploadBrandLogoAction}
              success="Logo aggiornato"
              error="Caricamento non riuscito"
              resetOnSuccess
              className="flex max-w-xs items-center gap-2"
            >
              <Label htmlFor="brand-logo-file" className="sr-only">
                Carica logo
              </Label>
              <input
                id="brand-logo-file"
                type="file"
                name="file"
                accept={BRAND_LOGO_MIME_TYPES.join(",")}
                required
                className="min-w-0 flex-1 text-xs text-muted-foreground file:mr-2 file:cursor-pointer file:rounded-md file:border-0 file:bg-secondary file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-secondary-foreground hover:file:bg-secondary/80"
              />
              <Button type="submit" variant="outline" size="sm">
                Carica
              </Button>
            </ToastForm>

            {/* Detto qui perché il motivo va conosciuto PRIMA di scegliere il
                file; se il caricamento fallisce, il toast riporta comunque il
                messaggio del service. */}
            <p className="text-xs text-muted-foreground/70">
              PNG, JPEG, WebP o SVG, massimo {formatBytes(MAX_BRAND_LOGO_BYTES)}.
            </p>

            {logoUrl ? (
              <ToastForm action={removeBrandLogoAction} success="Logo rimosso">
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
      </CardContent>
    </Card>
  );
}
