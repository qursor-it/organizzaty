"use client";

import { useRef, useState } from "react";
import { Mail } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MODULE_KEYS } from "@/lib/access-control/modules";
import { statusOptions } from "@/lib/status-badge";
import { createInvitationAction, type InvitationActionState } from "./actions";
import { describeEmailError } from "./invitation-labels";
import { InvitationLinkNotice } from "./invitation-link-notice";
import { ModuleAccessFields, useModuleLevels } from "./module-access-fields";

const initialState: InvitationActionState = {};

/**
 * Il modulo e, a invito creato, l'esito. Sta dentro la finestra e si smonta con lei: il link
 * (se c'e') non sopravvive alla chiusura.
 */
function InviteByEmailForm({
  canChooseRole,
  canGrantModules,
  onClose,
}: {
  canChooseRole: boolean;
  canGrantModules: boolean;
  onClose: () => void;
}) {
  const [state, action, pending] = useFormAction(createInvitationAction, initialState);
  const [levels, setLevels] = useModuleLevels();
  const grantsInputRef = useRef<HTMLInputElement>(null);

  // Il valore dei Select controllati si scrive nel campo nascosto appena prima dell'invio.
  function syncGrantsField() {
    if (grantsInputRef.current) {
      grantsInputRef.current.value = JSON.stringify(
        MODULE_KEYS.map((module) => ({ module, level: levels[module] })),
      );
    }
  }

  if (state.ok) {
    return (
      <div className="space-y-4">
        {state.link ? (
          <InvitationLinkNotice link={state.link} email={state.email ?? ""} />
        ) : (
          <p className="text-sm" role="status">
            {state.emailError
              ? `Invito creato per ${state.email}, ma l'email non è partita: ${describeEmailError(state.emailError)}. Puoi rinviarla dall'elenco degli inviti.`
              : `Abbiamo mandato l'invito a ${state.email}. Il link vale 7 giorni.`}
          </p>
        )}
        <div className="flex justify-end">
          <Button type="button" onClick={onClose}>
            Chiudi
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form action={action} onSubmit={syncGrantsField} className="space-y-4">
      <input type="hidden" name="grants" ref={grantsInputRef} defaultValue="[]" />
      {!canChooseRole ? <input type="hidden" name="role" value="member" /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="invitation-name">Nome</Label>
          <Input id="invitation-name" name="name" maxLength={100} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="invitation-email">Email</Label>
          <Input id="invitation-email" name="email" type="email" maxLength={254} required />
        </div>
      </div>
      {canChooseRole ? (
        <div className="space-y-2">
          <Label htmlFor="invitation-role">Ruolo</Label>
          <Select name="role" defaultValue="member">
            <SelectTrigger id="invitation-role" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {statusOptions("role").map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          La persona entra come membro. Solo l&apos;owner può invitare con un altro ruolo.
        </p>
      )}
      {canGrantModules ? (
        <div className="space-y-3 rounded-lg border p-3">
          <div>
            <p className="text-sm font-medium">Permessi per modulo</p>
            <p className="text-xs text-muted-foreground">
              Livello di accesso per ciascuna area, in aggiunta al ruolo. Lascia &quot;Nessuno&quot; dove
              non serve.
            </p>
          </div>
          <ModuleAccessFields
            levels={levels}
            onChange={(module, level) => setLevels((prev) => ({ ...prev, [module]: level }))}
          />
        </div>
      ) : null}
      <div className="flex items-center justify-end gap-3">
        {state.error ? (
          <span className="mr-auto text-sm text-destructive" role="alert">
            {state.error}
          </span>
        ) : null}
        <Button type="button" variant="ghost" onClick={onClose}>
          Annulla
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Invio…" : "Invia l'invito"}
        </Button>
      </div>
    </form>
  );
}

/** Via principale per aggiungere una persona: un invito per email, la password la sceglie lei. */
export function InviteByEmailDialog({
  canChooseRole,
  canGrantModules,
}: {
  canChooseRole: boolean;
  canGrantModules: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Mail className="mr-2 h-4 w-4" />
        Invita per email
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Invita per email"
        description="La persona riceve un link per scegliere la sua password ed entrare nella tua azienda."
        className="sm:max-w-2xl"
      >
        <InviteByEmailForm
          canChooseRole={canChooseRole}
          canGrantModules={canGrantModules}
          onClose={() => setOpen(false)}
        />
      </ResponsiveModal>
    </>
  );
}
