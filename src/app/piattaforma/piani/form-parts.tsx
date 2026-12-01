"use client";

import type { ReactNode } from "react";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { Label } from "@/components/ui/label";
import type { PlatformActionState } from "@/modules/platform/platform.actions";

/** Pezzi comuni dei form di /piattaforma/piani: campo con etichetta e suggerimento, esito dell'azione. */
export function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Feedback({ state }: { state: PlatformActionState }) {
  useActionToast(state, undefined, { errors: false });
  if (!state.error) return null;
  return (
    <p className="text-sm text-destructive" role="alert">
      {state.error}
    </p>
  );
}
