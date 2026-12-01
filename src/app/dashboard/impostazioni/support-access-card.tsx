import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRome } from "@/lib/datetime";
import { SUPPORT_ACCESS_HOURS } from "@/modules/support/support.schema";
import type { SupportEntryView, SupportGrantView } from "@/modules/support/support.service";
import { ToastForm } from "../_components/toast-form";
import { grantSupportAccessAction, revokeSupportAccessAction } from "./actions";

const WHEN: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" };

/**
 * Card «Accesso del supporto»: l'owner autorizza il supporto di Organizzaty a guardare i dati
 * dell'azienda, in sola lettura, per 72 ore e revocabile subito. L'admin vede lo stato ma non
 * lo cambia (i permessi li ricontrolla il service). Elenca gli ingressi gia' avvenuti.
 */
export function SupportAccessCard({
  grant,
  entries,
  canManage,
}: {
  grant: SupportGrantView | null;
  entries: SupportEntryView[];
  canManage: boolean;
}) {
  return (
    <Card id="supporto">
      <CardHeader>
        <CardTitle>Accesso del supporto</CardTitle>
        <CardDescription>
          Se serve aiuto, puoi autorizzare il supporto di Organizzaty a guardare i dati dell&apos;azienda in sola lettura.
          L&apos;autorizzazione dura {SUPPORT_ACCESS_HOURS} ore, la puoi revocare subito e ogni ingresso resta scritto qui sotto.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {grant ? (
          <p className="rounded-lg border p-4 text-sm">
            <strong>Accesso attivo</strong> fino al {formatRome(grant.expiresAt, WHEN)}, autorizzato da {grant.grantedByName || "un owner"}.
          </p>
        ) : (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Il supporto non ha accesso ai dati dell&apos;azienda.
          </p>
        )}

        {canManage ? (
          grant ? (
            <ToastForm action={revokeSupportAccessAction} success="Accesso del supporto revocato">
              <Button type="submit" variant="outline">
                Revoca ora
              </Button>
            </ToastForm>
          ) : (
            <ToastForm action={grantSupportAccessAction} success="Accesso del supporto attivato">
              <Button type="submit">Autorizza il supporto per {SUPPORT_ACCESS_HOURS} ore</Button>
            </ToastForm>
          )
        ) : (
          <p className="text-sm text-muted-foreground">Solo l&apos;owner può attivare o revocare l&apos;accesso.</p>
        )}

        <div className="space-y-2">
          <h3 className="text-sm font-medium">Ingressi del supporto</h3>
          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessun ingresso finora.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {entries.map((e) => (
                <li key={e.id}>{formatRome(e.at, WHEN)}</li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
