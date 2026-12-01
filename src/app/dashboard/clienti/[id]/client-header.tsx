import { Globe, Mail, MapPin, Phone, type LucideIcon } from "lucide-react";
import { StatusBadge, statusOptions } from "@/lib/status-badge";
import { initials } from "@/lib/user-color";
import { cn } from "@/lib/utils";
import type { ClientWithContacts } from "@/modules/clients/client.types";
import { StatusAutoSelect } from "../../_components/status-auto-select";
import { EVENT_TINT_CLASS, eventTone } from "../../calendario/event-tone";
import { changeClientStatusAction } from "../actions";
import { ClientHeaderMenu } from "./client-header-menu";

/**
 * Etichetta del sito nella striscia contatti: il solo host, senza protocollo
 * («https://bianchiarredamenti.it» → «bianchiarredamenti.it»). L'URL intero
 * mangiava mezza riga su telefono senza aggiungere informazione; resta
 * nell'href e nel `title`. Tocca solo il testo mostrato: un valore che non è
 * http/https esce identico a prima, e resta comunque senza href.
 */
function websiteLabel(website: string): string {
  if (!/^https?:\/\//i.test(website)) return website;
  try {
    return new URL(website).host || website;
  } catch {
    return website;
  }
}

interface ContactItem {
  icon: LucideIcon;
  label: string;
  /** Valore intero quando l'etichetta è abbreviata (solo il sito, per ora). */
  title?: string;
  href: string | null;
  external: boolean;
}

/**
 * Testata della scheda cliente: tile con le iniziali nel tono del cliente
 * (lo stesso hash che colora i suoi eventi in calendario), nome, stato/tipo,
 * contatti in linea e, a destra, stato + kebab.
 */
export function ClientHeader({
  client,
  manage,
}: {
  client: ClientWithContacts;
  manage: boolean;
}) {
  // Solo http/https può diventare un href cliccabile: un client.website
  // storico con schema javascript:/data:/vbscript: viene mostrato come testo
  // semplice, mai come link (difesa in profondità oltre alla validazione Zod
  // in client.schema.ts).
  const safeWebsiteHref =
    client.website && /^https?:\/\//i.test(client.website) ? client.website : null;

  const contactItems: ContactItem[] = [
    client.primaryEmail
      ? {
          icon: Mail,
          label: client.primaryEmail,
          href: `mailto:${client.primaryEmail}`,
          external: false,
        }
      : null,
    client.phone
      ? { icon: Phone, label: client.phone, href: `tel:${client.phone}`, external: false }
      : null,
    client.website
      ? {
          icon: Globe,
          label: websiteLabel(client.website),
          title: client.website,
          href: safeWebsiteHref,
          external: true,
        }
      : null,
    client.city ? { icon: MapPin, label: client.city, href: null, external: false } : null,
  ].filter((c): c is ContactItem => c !== null);

  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden
          className={cn(
            "flex size-12 shrink-0 items-center justify-center rounded-xl text-sm font-semibold",
            EVENT_TINT_CLASS[eventTone(client.id)],
          )}
        >
          {initials(client.name)}
        </span>
        <div className="min-w-0 space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight">{client.name}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge kind="client" value={client.status} />
            <StatusBadge kind="clientType" value={client.type} />
          </div>
          {contactItems.length > 0 ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              {contactItems.map((c, i) => {
                const Icon = c.icon;
                // `min-w-0` + `wrap-anywhere`: su telefono un'email o un sito
                // lunghi sono più larghi della riga e senza questi sporgerebbero
                // dallo schermo invece di andare a capo (`break-words` non
                // basta: non riduce la larghezza minima dell'elemento flex).
                const inner = (
                  <span className="flex min-w-0 items-center gap-1.5 wrap-anywhere">
                    <Icon className="size-3.5 shrink-0" />
                    {c.label}
                  </span>
                );
                return c.href ? (
                  <a
                    key={i}
                    href={c.href}
                    title={c.title}
                    className="min-w-0 hover:text-foreground hover:underline"
                    {...(c.external
                      ? { target: "_blank", rel: "noopener noreferrer" }
                      : {})}
                  >
                    {inner}
                  </a>
                ) : (
                  <span key={i} className="min-w-0" title={c.title}>
                    {inner}
                  </span>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {manage ? (
          <>
            <StatusAutoSelect
              id={client.id}
              status={client.status}
              options={statusOptions("client")}
              action={changeClientStatusAction}
              successMessage="Stato cliente aggiornato"
              triggerClassName="h-8 w-auto"
            />
            <ClientHeaderMenu clientId={client.id} clientName={client.name} />
          </>
        ) : null}
      </div>
    </div>
  );
}
