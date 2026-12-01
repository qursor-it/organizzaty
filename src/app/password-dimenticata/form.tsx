"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestPasswordResetAction, type ForgotPasswordState } from "./actions";

const initialState: ForgotPasswordState = {};

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState(requestPasswordResetAction, initialState);

  if (state.sent) {
    return (
      <div className="space-y-4">
        <p className="text-sm" role="status">
          Se l&apos;indirizzo è registrato, riceverai un&apos;email con il link per scegliere una nuova password.
        </p>
        <Link href="/login" className="block text-center text-sm text-primary hover:underline">
          Torna all&apos;accesso
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </div>
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Invio in corso…" : "Invia il link"}
      </Button>
      <Link href="/login" className="block text-center text-sm text-muted-foreground hover:underline">
        Torna all&apos;accesso
      </Link>
    </form>
  );
}
