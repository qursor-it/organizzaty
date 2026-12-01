"use client";

import { useEffect, useRef, useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { statusOptions } from "@/lib/status-badge";
import { useActionToast } from "../_components/use-action-toast";
import { createUserWithPasswordAction, type UserActionState } from "./actions";

const initialState: UserActionState = {};

export function CreateUserWithPasswordForm({ onSuccess }: { onSuccess?: () => void }) {
  const [state, action, pending] = useFormAction(createUserWithPasswordAction, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  // Il Select Radix non risponde a form.reset(): lo rimontiamo cambiando key.
  const [resetKey, setResetKey] = useState(0);

  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  useEffect(() => {
    if (state.ok) {
      formRef.current?.reset();
      setResetKey((k) => k + 1);
      onSuccess?.();
    }
  }, [state, onSuccess]);

  return (
    <form ref={formRef} action={action} className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="name">Nome</Label>
        <Input id="name" name="name" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="create-email">Email</Label>
        <Input id="create-email" name="email" type="email" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="create-password">Password iniziale</Label>
        <Input
          id="create-password"
          name="password"
          type="password"
          minLength={8}
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="create-role">Ruolo</Label>
        <Select key={resetKey} name="role" defaultValue="member">
          <SelectTrigger id="create-role" className="w-full">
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
      <div className="sm:col-span-2 flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Creazione…" : "Crea utente"}
        </Button>
        {state.error ? (
          <span className="text-sm text-destructive" role="alert">
            {state.error}
          </span>
        ) : null}
      </div>
    </form>
  );
}
