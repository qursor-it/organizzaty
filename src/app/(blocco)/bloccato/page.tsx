import { LogOut } from "lucide-react";
import { redirect } from "next/navigation";
import { logoutAction } from "@/app/dashboard/_components/logout-action";
import { DeleteOrganizationCard } from "@/app/dashboard/impostazioni/delete-organization-card";
import { deleteOrganizationCardProps } from "@/app/dashboard/impostazioni/delete-organization-props";
import { LeaveOrganizationCard } from "@/app/dashboard/profilo/leave-organization-card";
import { leaveOrganizationCardProps } from "@/app/dashboard/profilo/leave-organization-props";
import { OrganizationExportCard } from "@/app/dashboard/impostazioni/organization-export-card";
import { Button } from "@/components/ui/button";
import { Ordi } from "@/components/ordi";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { formatRome } from "@/lib/datetime";
import { hasFeature } from "@/lib/edition";
import { isOwner } from "@/lib/permissions";
import * as deletionRepo from "@/modules/org-deletion/org-deletion.repository";
import { canExportOrganization } from "@/modules/exports/export.permissions";
import { getLatestExport } from "@/modules/exports/export.service";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { cancelDeletionAction } from "./actions";
import { deletionView } from "./deletion-view";

/**
 * La scelta e il pagamento del piano arrivano con D1. `hasFeature("billing")` dice solo che
 * l'edizione li prevede (vero nel team), non che esistano: finche' D1 non c'e' il pulsante
 * resta spento. D1 mettera' qui la rotta di pagamento e togliera' questa costante.
 */
const PLAN_CHECKOUT_READY = false;

const DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };

function deletingDescription(view: ReturnType<typeof deletionView> | null, owner: boolean): string {
  if (view?.kind === "running") return "La cancellazione è in corso.";
  if (view?.kind === "paused") return "Cancellazione in pausa, data da confermare.";
  if (view?.kind === "scheduled") {
    const when = formatRome(view.scheduledFor, DAY);
    return `L'azienda verrà cancellata il ${when}. Fino ad allora i dati ci sono: ${owner ? "scaricali o annulla la cancellazione." : "scarica i tuoi e, se vuoi, lascia l'azienda."}`;
  }
  return "L'azienda è in fase di cancellazione.";
}

/**
 * Pagina di un'azienda che non puo' piu' scrivere: prova finita, sospesa o in cancellazione.
 * Usa `getCurrentUser` e non `requireUser`, che lancerebbe proprio per questi stati: qui lo
 * stato e' il contenuto della pagina. Con l'azienda attiva rimanda alla dashboard.
 */
export default async function BloccatoPage({ searchParams }: { searchParams?: Promise<{ annullo?: string }> }) {
  const cancelFailed = (await searchParams)?.annullo === "errore";
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");
  const entitlements = await getEntitlements(actor.organizationId);
  if (entitlements.writable) redirect("/dashboard");

  const state = entitlements.state;
  const owner = isOwner(actor);
  const since = entitlements.lockedSince ? formatRome(entitlements.lockedSince, DAY) : null;
  const wasSubscription = entitlements.currentPeriodEndsAt !== null;

  const view =
    state === "deleting"
      ? deletionView(await deletionRepo.getDeletion(actor.organizationId), await deletionRepo.getDeletionRunEnabled())
      : null;

  const title =
    state === "suspended"
      ? "Account sospeso"
      : state === "deleting"
        ? "In cancellazione"
        : wasSubscription
          ? "Il tuo abbonamento è scaduto"
          : "La tua prova è finita";
  const description =
    state === "suspended"
      ? "L'azienda è stata sospesa. Per riattivarla contatta l'assistenza."
      : state === "deleting"
        ? deletingDescription(view, owner)
        : `${since ? `Dal ${since} ` : "Ora "}l'azienda è in sola consultazione: non si può più aggiungere o modificare niente. ${
            owner
              ? "Scegli un piano per continuare a lavorare, oppure esporta i tuoi dati."
              : "Rivolgiti al titolare dell'azienda: può scegliere un piano per farti tornare al lavoro."
          }`;

  const showPlan = owner && state === "locked";
  const canCancel = owner && view !== null && view.kind !== "running" && view.cancellable;
  // In `deleting` l'esportazione resta ammessa fino alla Partenza; dopo, nient'altro che lo stato.
  const beforeStart = view !== null && view.kind !== "running";
  const exportVisible = owner && (state !== "deleting" || beforeStart) && canExportOrganization(actor);
  const latestExport = exportVisible ? await getLatestExport(actor) : null;
  // Cancellare l'azienda: l'owner di un'azienda `locked` (cloud, esecuzione accesa); per `suspended` c'e' l'assistenza.
  const deleteCard = state === "locked" ? await deleteOrganizationCardProps(actor, "/bloccato") : null;
  // Lasciare l'azienda: chi non ci puo' piu' lavorare la trova qui (nel Profilo non entra). Dopo la Partenza niente.
  const leaveCard = await leaveOrganizationCardProps(actor, "/bloccato#lascia-azienda");
  const billingReady = hasFeature("billing") && PLAN_CHECKOUT_READY;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <Ordi mood="addormentato" size={72} />
          <CardTitle className="text-xl">{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          {showPlan ? (
            <div className="flex flex-col gap-1">
              <Button type="button" disabled={!billingReady} aria-describedby={billingReady ? undefined : "piano-nota"}>
                Scegli un piano
              </Button>
              {!billingReady ? (
                <span id="piano-nota" className="text-xs text-muted-foreground">
                  Disponibile a breve
                </span>
              ) : null}
            </div>
          ) : null}
          {canCancel && cancelFailed ? (
            <p role="alert" className="w-full text-sm text-destructive">
              Non siamo riusciti ad annullare la cancellazione: riprova tra poco. Se la cancellazione è già iniziata non si può più annullare.
            </p>
          ) : null}
          {canCancel ? (
            <form action={cancelDeletionAction}>
              <Button type="submit">Annulla la cancellazione</Button>
            </form>
          ) : null}
          <form action={logoutAction} className="self-start">
            <Button type="submit" variant="outline">
              <LogOut className="size-4" />
              Esci
            </Button>
          </form>
        </CardContent>
      </Card>
      {leaveCard ? <LeaveOrganizationCard {...leaveCard} /> : null}
      {exportVisible ? <OrganizationExportCard initialJob={latestExport} /> : null}
      {deleteCard ? <DeleteOrganizationCard {...deleteCard} /> : null}
      {owner && state === "suspended" ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cancella l&apos;azienda</CardTitle>
            <CardDescription>Un&apos;azienda sospesa si cancella solo tramite l&apos;assistenza: contattala per chiederlo.</CardDescription>
          </CardHeader>
        </Card>
      ) : null}
    </div>
  );
}
