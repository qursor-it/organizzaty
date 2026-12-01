"use client";

import { useRef } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { MODULE_KEYS, type ModuleKey } from "@/lib/access-control/modules";
import { useActionToast } from "../_components/use-action-toast";
import {
  ModuleAccessFields,
  useModuleLevels,
  type ModuleAccessLevel,
} from "./module-access-fields";
import { updateModuleAccessAction, type UserActionState } from "./actions";

const initial: UserActionState = {};

/**
 * Griglia modulo × livello. Renderizzata solo per un target non-owner, da un
 * actor owner (unico che può vedere/modificare questi permessi, vedi
 * user.permissions.ts#canManageModuleAccess). Il livello "manage" sul modulo
 * "users" non è mai selezionabile: bloccato anche lato service, qui è solo
 * per non mostrare un'opzione che verrebbe comunque rifiutata.
 */
export function ModuleAccessGrid({
  userId,
  initialAccess,
}: {
  userId: string;
  initialAccess: { module: ModuleKey; level: ModuleAccessLevel }[];
}) {
  const [levels, setLevels] = useModuleLevels(initialAccess);
  const [state, action, pending] = useFormAction(updateModuleAccessAction, initial);
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  const grantsInputRef = useRef<HTMLInputElement>(null);

  // Il valore corrente di `levels` è calcolato client-side (Select controllati)
  // e non ha un proprio <input name>: lo scriviamo nel campo nascosto appena
  // prima che il form si sottometta, così l'azione lo riceve nella FormData
  // senza dover chiamare dispatch manualmente fuori da una transition.
  function syncGrantsField() {
    if (grantsInputRef.current) {
      grantsInputRef.current.value = JSON.stringify(
        MODULE_KEYS.map((module) => ({ module, level: levels[module] })),
      );
    }
  }

  return (
    <form action={action} onSubmit={syncGrantsField} className="space-y-3 rounded-lg border p-3">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="grants" ref={grantsInputRef} defaultValue="[]" />

      <div>
        <p className="text-sm font-medium">Permessi per modulo</p>
        <p className="text-xs text-muted-foreground">
          Livello di accesso per ciascuna area applicativa, in aggiunta al ruolo.
        </p>
      </div>

      <ModuleAccessFields
        levels={levels}
        onChange={(module, level) => setLevels((prev) => ({ ...prev, [module]: level }))}
      />

      <div className="flex items-center justify-end gap-3">
        {state.error ? (
          <span className="text-xs text-destructive" role="alert">
            {state.error}
          </span>
        ) : null}
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Salvataggio…" : "Salva permessi"}
        </Button>
      </div>
    </form>
  );
}
