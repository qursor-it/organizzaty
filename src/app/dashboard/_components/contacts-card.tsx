import { Users } from "lucide-react";
import { initials, userAvatarStyle } from "@/lib/user-color";
import type { ContactRecord } from "@/modules/clients/client.types";
import { ConfirmDeleteButton } from "./confirm-delete-button";
import { ContactDialog } from "./contact-dialog";
import { SectionCard } from "./section-card";
import { EmptyState } from "./empty-state";

/**
 * Card «Contatti», condivisa tra scheda cliente e scheda lead: i referenti
 * come righe con avatar-iniziali.
 *
 * Il colore dell'avatar è derivato dall'**id** del contatto con la stessa
 * funzione degli avatar persona (`userAvatarStyle`): tinta 20% e testo pieno,
 * stabile nel tempo e indipendente dal nome. L'aggiunta è nel modal dietro il
 * "+" dell'header (vedi ContactDialog), non più un form sempre aperto.
 */
export function ContactsCard({
  ownerField,
  ownerId,
  contacts,
  manage,
  addAction,
  removeAction,
  dialogDescription,
  emptyHint,
  intro,
}: {
  ownerField: "clientId" | "leadId";
  ownerId: string;
  contacts: ContactRecord[];
  manage: boolean;
  addAction: (formData: FormData) => Promise<void>;
  removeAction: (formData: FormData) => Promise<void>;
  dialogDescription: string;
  emptyHint: string;
  /** Riga di contesto sopra l'elenco (es. il passaggio dei contatti alla conversione del lead). */
  intro?: string;
}) {
  return (
    <SectionCard
      id="contatti"
      title="Contatti"
      icon={Users}
      count={contacts.length}
      contentClassName="space-y-1"
      action={
        manage ? (
          <ContactDialog
            ownerField={ownerField}
            ownerId={ownerId}
            addAction={addAction}
            description={dialogDescription}
          />
        ) : undefined
      }
    >
      {intro ? <p className="pb-2 text-sm text-muted-foreground">{intro}</p> : null}
      {contacts.length === 0 ? (
        <EmptyState
          title="Nessun contatto"
          hint={emptyHint}
        />
      ) : (
        contacts.map((ct) => {
          const fullName = [ct.firstName, ct.lastName].filter(Boolean).join(" ");
          const detail = [ct.role, ct.email, ct.phone].filter(Boolean).join(" · ");
          return (
            <div key={ct.id} className="group flex items-center gap-3 py-1.5">
              <span
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
                style={userAvatarStyle(ct.id)}
                aria-hidden
              >
                {initials(fullName)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium">{fullName}</span>
                  {ct.isPrimary ? (
                    <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                      Primario
                    </span>
                  ) : null}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {detail || "—"}
                </div>
              </div>
              {manage ? (
                <div className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <ConfirmDeleteButton
                    id={ct.id}
                    action={removeAction}
                    label="Rimuovi contatto"
                    title={`Rimuovere ${fullName}?`}
                    description="Il contatto verrà rimosso dall'anagrafica."
                    success="Contatto rimosso"
                    iconOnly
                  />
                </div>
              ) : null}
            </div>
          );
        })
      )}
    </SectionCard>
  );
}
