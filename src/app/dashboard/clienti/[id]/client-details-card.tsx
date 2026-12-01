"use client";

import { useState } from "react";
import { IdCard, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { formatRome } from "@/lib/datetime";
import type { ClientWithContacts } from "@/modules/clients/client.types";
import { ClientForm } from "../client-form";
import { InfoRow, SectionCard } from "../../_components/section-card";

/**
 * Card «Dati»: anagrafica in sola lettura nel rail, modifica in un modal.
 *
 * Il form sta nel modal e non inline per due ragioni: nel rail da 340px la sua
 * griglia a tre colonne sarebbe illeggibile, e il campo Note è un documento
 * collaborativo Yjs (`RichField mode="edit"`) che aprirebbe una connessione al
 * sidecar collab ad ogni visita della scheda. Dentro il modal si monta solo
 * quando serve — come faceva il tab, che era smontato di default.
 */
export function ClientDetailsCard({
  client,
  manage,
}: {
  client: ClientWithContacts;
  manage: boolean;
}) {
  const [open, setOpen] = useState(false);

  // Solo http/https diventa un link cliccabile (v. client-header.tsx).
  const safeWebsiteHref =
    client.website && /^https?:\/\//i.test(client.website) ? client.website : null;

  // Indirizzo su due righe come in una busta: via, poi CAP/città/provincia e
  // paese. Una riga label/valore per ciascun campo sarebbe illeggibile nel
  // rail da 340px — e nessuno legge un indirizzo campo per campo.
  const street =
    [client.addressLine1, client.addressLine2].filter(Boolean).join(", ") || null;
  const locality =
    [
      [client.postalCode, client.city].filter(Boolean).join(" ") || null,
      client.province ? `(${client.province})` : null,
    ]
      .filter(Boolean)
      .join(" ") || null;
  const localityLine =
    [locality, client.country].filter(Boolean).join(", ") || null;

  return (
    <>
      <SectionCard
        id="dati"
        title="Dati"
        icon={IdCard}
        contentClassName="divide-y"
        action={
          manage ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Modifica dati cliente"
              onClick={() => setOpen(true)}
            >
              <Pencil className="size-4" />
            </Button>
          ) : undefined
        }
      >
        <InfoRow label="P. IVA" value={client.vatNumber} mono />
        <InfoRow label="Cod. fiscale" value={client.taxCode} mono />
        <InfoRow
          label="Indirizzo"
          value={street ?? localityLine}
          extra={street && localityLine ? localityLine : null}
        />
        <InfoRow label="Sito" value={client.website} href={safeWebsiteHref} />
        <InfoRow label="Email" value={client.primaryEmail} />
        <InfoRow label="Telefono" value={client.phone} />
        <InfoRow
          label="Cliente dal"
          value={formatRome(client.createdAt, {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
          })}
          tabular
        />
      </SectionCard>

      {manage ? (
        <ResponsiveModal
          open={open}
          onOpenChange={setOpen}
          title="Modifica dati cliente"
          description="Anagrafica, contatti principali e note interne."
          className="sm:max-w-2xl"
          footer={undefined}
        >
          <ClientForm mode="edit" client={client} />
        </ResponsiveModal>
      ) : null}
    </>
  );
}
