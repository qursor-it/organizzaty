import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CalendarCheck2, CalendarX2, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatRome } from "@/lib/datetime";
import { NotFoundError } from "@/lib/errors";
import { buildGoogleCalendarUrl } from "@/lib/google-calendar-link";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { getPublicProposal } from "@/modules/call-proposals/call-proposal.service";
import { getPublicBrand } from "@/modules/settings/settings.service";
import { ProposalResponseForm, type PublicSlot } from "./proposal-response-form";

/**
 * Il link contiene un token: non deve finire nei motori di ricerca né essere
 * seguito dai crawler che lo trovassero in una mail inoltrata.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

const GIORNO: Intl.DateTimeFormatOptions = {
  weekday: "long",
  day: "2-digit",
  month: "long",
};
const ORA: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

/**
 * Gli orari sono formattati **sul server** in Europe/Rome e mostrati con il
 * fuso esplicito: chi riceve il link può essere ovunque, e una data resa nel
 * fuso del suo browser sposterebbe l'appuntamento senza che se ne accorga.
 */
function toPublicSlot(slot: { id: string; startAt: Date; endAt: Date }): PublicSlot {
  const day = formatRome(slot.startAt, GIORNO);
  const time = `${formatRome(slot.startAt, ORA)} – ${formatRome(slot.endAt, ORA)}`;
  return { id: slot.id, day, time, label: `${day}, ${time}` };
}

export default async function PublicCallProposalPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  // L'azienda è quella della riga del token: un link sconosciuto è un 404, e
  // il brand mostrato è quello di chi ha emesso il link.
  const loaded = await withPublicTokenOrganization(
    "callProposal",
    token,
    async () => {
      const [proposal, brand] = await Promise.all([
        getPublicProposal(token).catch((e) => {
          if (e instanceof NotFoundError) return null;
          throw e;
        }),
        getPublicBrand(),
      ]);
      return proposal ? { proposal, brand } : null;
    },
    () => null,
  );
  if (!loaded) notFound();
  const { proposal, brand } = loaded;

  const slots = proposal.slots.map(toPublicSlot);
  const confirmed = proposal.slots.find((s) => s.id === proposal.confirmedSlotId);

  return (
    <main className="flex min-h-svh flex-col items-center bg-muted/40 px-4 py-8 sm:justify-center sm:py-12">
      <div className="w-full max-w-md space-y-6">
        <header className="flex flex-col items-center gap-2 text-center">
          {brand.logoUrl ? (
            // Host arbitrario, configurato dall'utente nelle impostazioni: non
            // è nei `images.remotePatterns` di next.config, quindi next/image
            // fallirebbe a runtime. La CSP consente già img-src https:.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={brand.logoUrl}
              alt={brand.name}
              className="size-9 rounded-full bg-muted object-contain"
            />
          ) : null}
          <span className="text-sm font-medium text-muted-foreground">{brand.name}</span>
        </header>

        <section className="space-y-6 rounded-2xl border bg-background p-5 shadow-sm sm:p-6">
          <div className="space-y-2">
            <h1 className="text-xl font-semibold tracking-tight">{proposal.title}</h1>
            {proposal.description ? (
              <p className="text-sm text-muted-foreground">{proposal.description}</p>
            ) : null}
          </div>

          {proposal.status === "cancelled" ? (
            <Esito
              icon={<CalendarX2 className="size-6 text-muted-foreground" />}
              title="Proposta annullata"
              body="L'organizzatore ha annullato questa proposta. Se serve, vi risentirete per fissare una nuova data."
            />
          ) : proposal.status === "confirmed" ? (
            <Esito
              icon={<CalendarCheck2 className="size-6 text-primary" />}
              title="Call confermata"
              body={
                confirmed
                  ? `Ci vediamo ${toPublicSlot(confirmed).label}.`
                  : "L'appuntamento è confermato."
              }
            >
              {confirmed ? (
                <Button asChild variant="outline" className="w-full">
                  <a
                    href={buildGoogleCalendarUrl({
                      title: proposal.title,
                      description: proposal.description,
                      startAt: confirmed.startAt,
                      endAt: confirmed.endAt,
                      allDay: false,
                      detailsUrl: null,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Aggiungi a Google Calendar
                  </a>
                </Button>
              ) : null}
            </Esito>
          ) : proposal.expired ? (
            <Esito
              icon={<Clock className="size-6 text-muted-foreground" />}
              title="Proposta scaduta"
              body="Gli orari proposti sono ormai passati. Scrivi all'organizzatore per fissare una nuova data."
            />
          ) : (
            <ProposalResponseForm
              token={token}
              slots={slots}
              initialSelected={proposal.externalSelectedSlotIds}
              declined={proposal.externalDeclinedAt !== null}
            />
          )}
        </section>

        <footer className="space-y-1 text-center text-xs text-muted-foreground">
          <p>Tutti gli orari sono indicati nel fuso orario italiano (Europe/Rome).</p>
          {brand.website ? (
            <p>
              <a
                href={brand.website}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4"
              >
                {brand.name}
              </a>
            </p>
          ) : null}
        </footer>
      </div>
    </main>
  );
}

function Esito({
  icon,
  title,
  body,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="space-y-4 text-center">
      <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted">
        {icon}
      </div>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{body}</p>
      </div>
      {children}
    </div>
  );
}
