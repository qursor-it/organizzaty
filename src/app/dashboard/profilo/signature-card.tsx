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
  MAX_SIGNATURE_BYTES,
  SIGNATURE_MIME_TYPES,
} from "@/modules/users/user.schema";
import { ToastForm } from "../_components/toast-form";
import { removeSignatureAction, uploadSignatureAction } from "./actions";

/**
 * Card «Firma» del profilo: l'immagine apposta in fondo ai preventivi di cui
 * l'utente è emittente. Gemella di `brand-logo-card.tsx`: l'`accept` è la
 * stessa lista che il service ricontrolla, e «Rimuovi» cancella il file.
 */
export function SignatureCard({ signatureUrl }: { signatureUrl: string | null }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Firma</CardTitle>
        <CardDescription>
          Compare nello spazio firme in fondo ai preventivi che emetti. Meglio
          un PNG con sfondo trasparente.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {signatureUrl ? (
          <div className="flex h-24 w-full max-w-xs items-center justify-center rounded-lg border bg-background p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={signatureUrl}
              alt="La tua firma"
              className="max-h-full max-w-full object-contain"
            />
          </div>
        ) : (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Nessuna firma. Nei preventivi resta lo spazio vuoto, da firmare a mano.
          </p>
        )}

        <ToastForm
          action={uploadSignatureAction}
          success="Firma aggiornata"
          error="Caricamento non riuscito"
          resetOnSuccess
          className="flex max-w-xs items-center gap-2"
        >
          <Label htmlFor="signature-file" className="sr-only">
            Carica firma
          </Label>
          <input
            id="signature-file"
            type="file"
            name="file"
            accept={SIGNATURE_MIME_TYPES.join(",")}
            required
            className="min-w-0 flex-1 text-xs text-muted-foreground file:mr-2 file:cursor-pointer file:rounded-md file:border-0 file:bg-secondary file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-secondary-foreground hover:file:bg-secondary/80"
          />
          <Button type="submit" variant="outline" size="sm">
            Carica
          </Button>
        </ToastForm>

        {/* I vincoli vanno detti prima di scegliere il file; se il caricamento
            fallisce, il toast riporta comunque il messaggio del service. */}
        <p className="text-xs text-muted-foreground/70">
          PNG, JPEG o WebP, massimo {formatBytes(MAX_SIGNATURE_BYTES)}.
        </p>

        {signatureUrl ? (
          <ToastForm action={removeSignatureAction} success="Firma rimossa">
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
      </CardContent>
    </Card>
  );
}
