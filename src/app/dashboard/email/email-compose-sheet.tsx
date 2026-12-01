"use client";

import { Loader2, Send } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
import { RichField } from "@/components/editor/rich-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { EmailAccountData } from "@/modules/email-accounts/email-account.types";
import { sendEmailAction, type EmailAccountState } from "./actions";

/** Cosa precompilare: vuoto per una nuova email, dall'originale per risposta e inoltro. */
export interface ComposeDraft {
  /** Cambia a ogni apertura: rimonta il form e l'editor con i nuovi valori. */
  key: number;
  title: string;
  accountId?: string | null;
  to?: string;
  subject?: string;
  body?: string;
  clientId?: string | null;
  leadId?: string | null;
  /** Scheda in cui finirà l'email inviata, se già nota. */
  entityName?: string | null;
}

const initialState: EmailAccountState = {};

function ComposeForm({
  accounts,
  draft,
  onSent,
}: {
  accounts: EmailAccountData[];
  draft: ComposeDraft;
  onSent: () => void;
}) {
  const [state, action, pending] = useFormAction(sendEmailAction, initialState);
  useActionToast(state, undefined, { errors: false });
  useActionSuccess(state, onSent);

  return (
    <form action={action} className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        {draft.clientId ? <input type="hidden" name="clientId" value={draft.clientId} /> : null}
        {draft.leadId ? <input type="hidden" name="leadId" value={draft.leadId} /> : null}
        <div className="space-y-2">
          <Label htmlFor="compose-account">Da</Label>
          <NativeSelect
            id="compose-account"
            name="emailAccountId"
            defaultValue={draft.accountId ?? accounts[0]?.id}
            required
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} ({a.emailAddress})
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-2">
          <Label htmlFor="compose-to">A</Label>
          <Input
            id="compose-to"
            name="to"
            type="email"
            defaultValue={draft.to}
            placeholder="destinatario@email.it"
            required
            autoFocus={!draft.to}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="compose-subject">Oggetto</Label>
          <Input
            id="compose-subject"
            name="subject"
            defaultValue={draft.subject}
            placeholder="Oggetto dell'email"
            required
          />
        </div>
        <div className="flex flex-1 flex-col gap-2">
          <Label>Messaggio</Label>
          <RichField
            mode="create"
            name="body"
            defaultValue={draft.body}
            placeholder="Scrivi il tuo messaggio..."
            minHeightPx={220}
            className="rounded-md border border-input"
          />
        </div>
      </div>

      <SheetFooter className="flex-row items-center justify-end gap-3 border-t px-6 py-3">
        {state.error ? (
          <p role="alert" className="mr-auto text-sm text-destructive">
            {state.error}
          </p>
        ) : draft.entityName ? (
          <p className="mr-auto truncate text-xs text-muted-foreground">
            Finirà nella scheda di {draft.entityName}
          </p>
        ) : null}
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Send />}
          {pending ? "Invio in corso..." : "Invia"}
        </Button>
      </SheetFooter>
    </form>
  );
}

export function EmailComposeSheet({
  accounts,
  draft,
  onClose,
}: {
  accounts: EmailAccountData[];
  draft: ComposeDraft | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={draft !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 sm:max-w-2xl"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <SheetHeader className="shrink-0 border-b px-6 py-4">
          <SheetTitle>{draft?.title ?? "Nuova email"}</SheetTitle>
          <SheetDescription>
            Parte dal tuo account e resta nella casella della board.
          </SheetDescription>
        </SheetHeader>
        {draft ? (
          <ComposeForm key={draft.key} accounts={accounts} draft={draft} onSent={onClose} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
