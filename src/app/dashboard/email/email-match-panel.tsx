"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Building2,
  Link2,
  Loader2,
  RefreshCw,
  Target,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { useLongTask } from "@/hooks/use-long-task";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TONE_PANEL_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type {
  EmailListItem,
  EntitySuggestion,
} from "@/modules/email-accounts/email-account.types";
import {
  createLeadFromEmailAction,
  linkEmailAction,
  retryEmailMatchAction,
  type EmailAccountState,
} from "./actions";

export interface LinkTargets {
  clients: { id: string; name: string }[];
  leads: { id: string; name: string }[];
}

type Target = { clientId: string } | { leadId: string };

/** Esegue un collegamento con toast d'esito e refresh della casella. */
export function useLinkEmail(emailId: string) {
  const router = useRouter();
  const [pending, run] = useLongTask();
  const link = (target: Target | Record<string, never>) =>
    run(async () => {
      try {
        const result = await linkEmailAction(emailId, target);
        if (result.error) {
          toast.error(result.error);
          return;
        }
        toast.success(result.success);
        router.refresh();
      } catch {
        toast.error("Collegamento non riuscito");
      }
    });
  return [pending, link] as const;
}

function EntityPicker({
  targets,
  onPick,
  children,
}: {
  targets: LinkTargets;
  onPick: (target: Target) => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const pick = (target: Target) => {
    setOpen(false);
    onPick(target);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        <Command>
          <CommandInput placeholder="Cerca cliente o lead…" />
          <CommandList>
            <CommandEmpty>Nessun risultato</CommandEmpty>
            {targets.clients.length > 0 ? (
              <CommandGroup heading="Clienti">
                {targets.clients.map((c) => (
                  <CommandItem
                    key={c.id}
                    value={`client:${c.id}`}
                    keywords={[c.name]}
                    onSelect={() => pick({ clientId: c.id })}
                  >
                    <Building2 />
                    <span className="truncate">{c.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {targets.leads.length > 0 ? (
              <CommandGroup heading="Clienti potenziali">
                {targets.leads.map((l) => (
                  <CommandItem
                    key={l.id}
                    value={`lead:${l.id}`}
                    keywords={[l.name]}
                    onSelect={() => pick({ leadId: l.id })}
                  >
                    <Target />
                    <span className="truncate">{l.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

const initialState: EmailAccountState = {};

function CreateLeadDialog({
  email,
  open,
  onOpenChange,
}: {
  email: EmailListItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, action, pending] = useFormAction(
    createLeadFromEmailAction,
    initialState,
  );
  useActionToast(state, undefined, { errors: false });
  useActionSuccess(state, () => onOpenChange(false));
  const person = email.direction === "inbound" ? email.fromName : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Crea lead</DialogTitle>
          <DialogDescription>
            Il lead avrà l&apos;indirizzo {email.linkCandidate}: questa e le
            prossime email si collegheranno da sole.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-4">
          <input type="hidden" name="emailId" value={email.id} />
          <div className="space-y-2">
            <Label htmlFor="lead-company">Azienda</Label>
            <Input
              id="lead-company"
              name="companyName"
              defaultValue={person ?? ""}
              required
              autoFocus
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="lead-name">Referente</Label>
            <Input id="lead-name" name="name" defaultValue={person ?? ""} />
          </div>
          <DialogFooter className="items-center gap-3">
            {state.error ? (
              <p role="alert" className="text-sm text-destructive">
                {state.error}
              </p>
            ) : null}
            <Button type="submit" disabled={pending}>
              {pending ? "Creazione..." : "Crea e collega"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Dove finisce l'email: il cliente o lead collegato, oppure, se manca, le
 * strade per collegarla (proposta per dominio, scelta a mano, nuovo lead).
 */
export function EmailMatchPanel({
  email,
  suggestion,
  targets,
  canCreateLead,
}: {
  email: EmailListItem;
  suggestion: EntitySuggestion | null;
  targets: LinkTargets;
  canCreateLead: boolean;
}) {
  const router = useRouter();
  const [linking, link] = useLinkEmail(email.id);
  const [retrying, runRetry] = useLongTask();
  const [leadOpen, setLeadOpen] = useState(false);
  const canPick = targets.clients.length + targets.leads.length > 0;

  const entity = email.clientId
    ? { kind: "client" as const, id: email.clientId, name: email.clientName }
    : email.leadId
      ? { kind: "lead" as const, id: email.leadId, name: email.leadName }
      : null;

  if (entity) {
    const Icon = entity.kind === "client" ? Building2 : Target;
    const href =
      entity.kind === "client"
        ? `/dashboard/clienti/${entity.id}`
        : `/dashboard/lead/${entity.id}`;
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground">
          <Icon className="size-4" />
        </div>
        <div className="min-w-0 flex-1 basis-40">
          <p className="truncate text-sm font-medium">
            {entity.name ?? "Scheda non disponibile"}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {entity.kind === "client" ? "Cliente" : "Cliente potenziale"}
            {email.counterpart ? ` · ${email.counterpart}` : null}
          </p>
        </div>
        <div className="flex items-center gap-2 max-sm:w-full max-sm:justify-end">
          {canPick ? (
            <EntityPicker targets={targets} onPick={link}>
              <Button variant="ghost" size="sm" disabled={linking}>
                {linking ? <Loader2 className="animate-spin" /> : null}
                Cambia
              </Button>
            </EntityPicker>
          ) : null}
          <Button variant="outline" size="sm" asChild>
            <Link href={href}>
              Apri scheda
              <ArrowUpRight />
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  // Email solo fra colleghi: niente da collegare.
  if (!email.linkCandidate) return null;

  const retry = () =>
    runRetry(async () => {
      try {
        const result = await retryEmailMatchAction(email.id);
        if (result.error) {
          toast.error(result.error);
          return;
        }
        toast.success(result.success);
        router.refresh();
      } catch {
        toast.error("Nuovo tentativo non riuscito");
      }
    });

  return (
    <div
      className={cn(
        "space-y-3 rounded-lg border p-3",
        TONE_PANEL_CLASS.warning,
      )}
    >
      <div className="space-y-0.5">
        <p className="text-sm font-medium">
          Nessun cliente o lead con questo indirizzo
        </p>
        <p className="text-xs text-muted-foreground">
          {suggestion ? (
            <>
              {email.linkCandidate} ha lo stesso dominio di{" "}
              <span className="font-medium text-foreground">
                {suggestion.name}
              </span>
              .
            </>
          ) : (
            <>
              Collegala una volta: l&apos;indirizzo entra nei contatti e le
              prossime email si collegano da sole.
            </>
          )}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {suggestion ? (
          <Button
            variant="outline"
            size="sm"
            disabled={linking}
            onClick={() =>
              link(
                suggestion.kind === "client"
                  ? { clientId: suggestion.id }
                  : { leadId: suggestion.id },
              )
            }
          >
            {linking ? <Loader2 className="animate-spin" /> : <Link2 />}
            Collega a {suggestion.name}
          </Button>
        ) : null}
        {canPick ? (
          <EntityPicker targets={targets} onPick={link}>
            <Button
              variant={suggestion ? "ghost" : "outline"}
              size="sm"
              disabled={linking}
            >
              {suggestion ? null : linking ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Link2 />
              )}
              {suggestion ? "Scegli un altro…" : "Collega a cliente o lead…"}
            </Button>
          </EntityPicker>
        ) : null}
        {canCreateLead ? (
          <Button variant="ghost" size="sm" onClick={() => setLeadOpen(true)}>
            <UserPlus />
            Crea lead
          </Button>
        ) : null}
        {suggestion ? null : (
          <Button variant="ghost" size="sm" disabled={retrying} onClick={retry}>
            <RefreshCw className={cn(retrying && "animate-spin")} />
            Riprova match
          </Button>
        )}
      </div>
      {canCreateLead ? (
        <CreateLeadDialog
          email={email}
          open={leadOpen}
          onOpenChange={setLeadOpen}
        />
      ) : null}
    </div>
  );
}
