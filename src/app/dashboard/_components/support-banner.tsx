import { SUPPORT_EXIT_PATH } from "@/modules/support/support.constants";

const TIME = new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });

/**
 * Fisso in alto per tutta la sessione di supporto: dice in quale azienda si e' e che si legge
 * soltanto. "Esci" e' un form verso l'unica richiesta che il middleware lascia passare.
 */
export function SupportBanner({ organizationName, until }: { organizationName: string; until: Date }) {
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-50 flex h-9 items-center justify-center gap-3 bg-amber-500 px-4 text-sm font-medium text-black"
    >
      <span>
        Modalità supporto: {organizationName}, sola lettura, fino alle {TIME.format(until)}
      </span>
      <form action={SUPPORT_EXIT_PATH} method="post">
        <button type="submit" className="rounded bg-black/15 px-2 py-0.5 hover:bg-black/25">
          Esci
        </button>
      </form>
    </div>
  );
}
