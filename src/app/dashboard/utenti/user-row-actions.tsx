"use client";

import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { statusOptions } from "@/lib/status-badge";
import { useActionToast } from "../_components/use-action-toast";
import {
  changeRoleAction,
  toggleActiveAction,
  type UserActionState,
} from "./actions";

const initial: UserActionState = {};

export function UserRowActions({
  userId,
  role,
  isActive,
}: {
  userId: string;
  role: string;
  isActive: boolean;
}) {
  const [roleState, roleAction, rolePending] = useFormAction(
    changeRoleAction,
    initial,
  );
  const [activeState, activeAction, activePending] = useFormAction(
    toggleActiveAction,
    initial,
  );

  useActionToast(roleState);
  useActionToast(activeState);

  return (
    <>
      <form action={roleAction} className="flex items-center gap-2">
        <input type="hidden" name="userId" value={userId} />
        <Select name="role" defaultValue={role}>
          <SelectTrigger className="h-8 w-auto" aria-label="Ruolo">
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
        <Button type="submit" variant="outline" size="sm" disabled={rolePending}>
          {rolePending ? "…" : "Aggiorna"}
        </Button>
      </form>
      <form action={activeAction}>
        <input type="hidden" name="userId" value={userId} />
        <input type="hidden" name="isActive" value={isActive ? "false" : "true"} />
        <Button type="submit" variant="ghost" size="sm" disabled={activePending}>
          {isActive ? "Disattiva" : "Riattiva"}
        </Button>
      </form>
    </>
  );
}
