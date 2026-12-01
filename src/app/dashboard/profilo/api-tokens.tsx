"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ApiTokenData } from "@/modules/api-tokens/apitoken.types";
import { ConfirmDeleteButton } from "../_components/confirm-delete-button";
import { CopyBox, ScadenzaConnettore } from "../impostazioni/settings-form";
import {
  createTokenAction,
  generateMyMcpUrlAction,
  revokeTokenAction,
  type TokenState,
} from "./actions";
import { TONE_PANEL_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

const initialState: TokenState = {};

export function ApiTokens({ tokens }: { tokens: ApiTokenData[] }) {
  const [state, action, pending] = useFormAction(
    createTokenAction,
    initialState,
  );

  return (
    <div className="space-y-4">
      <QuickMcpUrl />
      <form action={action} className="flex flex-wrap items-end gap-3">
        <div className="space-y-2">
          <Label htmlFor="token-name">Nome token</Label>
          <Input id="token-name" name="name" required placeholder="CI, Claude…" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="token-exp">Scadenza (opz.)</Label>
          <Input id="token-exp" name="expiresAt" type="date" />
        </div>
        {/* Un token normale vale su TUTTE le API con i tuoi permessi; questo
            vale solo sul connettore. È la differenza fra "Claude può fare
            quello che fai tu" e "Claude può usare i suoi quindici tool". */}
        <label
          htmlFor="token-mcp"
          className="flex min-h-10 items-center gap-3 rounded-md border px-3 py-2 text-sm"
        >
          <input id="token-mcp" name="soloConnettore" type="checkbox" className="size-4" />
          <span className="font-medium">Solo per il connettore Claude</span>
        </label>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "…" : "Genera token"}
        </Button>
      </form>

      <p className="text-xs text-muted-foreground">
        Un token normale vale su tutte le API con i tuoi permessi, dati
        economici compresi. Quello «solo per il connettore» vale{" "}
        <em>esclusivamente</em> su <code>/api/mcp</code>: è la forma da usare
        per <code>claude mcp add</code> o come connettore custom su claude.ai
        (ti diamo l&apos;URL pronto), e Claude lavora con i tuoi permessi: le
        sue scritture restano attribuite a te nel registro. Scade dopo 90 giorni se non indichi una
        data.
      </p>

      {state.error ? (
        <p className="text-sm text-destructive">{state.error}</p>
      ) : null}
      {state.token ? (
        <div className={cn("rounded-lg border p-3", TONE_PANEL_CLASS.success)}>
          <p className="text-sm font-medium">
            Token generato (copialo ora, non sarà più mostrato):
          </p>
          <code className="mt-1 block break-all text-sm">{state.token}</code>
          {state.url ? (
            <>
              <p className="mt-3 text-sm font-medium">
                URL del connettore per claude.ai (Impostazioni → Connettori →
                Aggiungi connettore personalizzato):
              </p>
              <code className="mt-1 block break-all text-sm">{state.url}</code>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2">
        {tokens.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessun token.</p>
        ) : (
          tokens.map((t) => (
            <div
              key={t.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{t.name}</span>
                  {/* Distinguere i due canali a colpo d'occhio: da questa
                      lista si revoca, e revocare quello sbagliato costa. */}
                  {t.kind === "mcp" ? (
                    <span className="rounded border px-1.5 py-0.5 text-xs text-muted-foreground">
                      solo connettore
                    </span>
                  ) : null}
                </div>
                <div className="text-sm text-muted-foreground">
                  {t.revokedAt
                    ? "revocato"
                    : t.lastUsedAt
                      ? `usato ${new Date(t.lastUsedAt).toLocaleDateString("it-IT")}`
                      : "mai usato"}
                </div>
              </div>
              {!t.revokedAt ? (
                <ConfirmDeleteButton
                  id={t.id}
                  action={revokeTokenAction}
                  label="Revoca"
                  title={`Revocare «${t.name}»?`}
                  description="Il token smetterà di funzionare immediatamente. Operazione irreversibile."
                  success="Token revocato"
                />
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * Scorciatoia per claude.ai: genera in un clic il token del connettore
 * intestato a te e mostra l'URL pronto, come il bottone delle impostazioni
 * (che però emette per il service account condiviso).
 */
function QuickMcpUrl() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scadenza, setScadenza] = useState("90");

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await generateMyMcpUrlAction(scadenza);
              setUrl(res.url ?? null);
              setError(res.error ?? null);
              // Il token nuovo compare nella lista sotto, da cui si revoca.
              if (res.url) router.refresh();
            })
          }
        >
          {pending ? "Genero..." : "Genera URL per claude.ai"}
        </Button>
        <ScadenzaConnettore
          id="mio-mcp-scadenza"
          value={scadenza}
          onChange={setScadenza}
          disabled={pending}
        />
        <span className="text-xs text-muted-foreground">Intestato al tuo account.</span>
      </div>
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {url ? (
        <div className={cn("space-y-2 rounded-md border p-3", TONE_PANEL_CLASS.warning)}>
          <p className="text-xs font-medium">
            Copialo ora: l&apos;URL contiene il token e non verrà mostrato di nuovo.
          </p>
          <CopyBox label="URL del connettore" value={url} />
        </div>
      ) : null}
    </div>
  );
}
