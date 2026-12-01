"use client";

import { ArrowLeft, Copy, Forward, MoreHorizontal, Reply, Unlink } from "lucide-react";
import { toast } from "sonner";
import { RichContent } from "@/components/editor/rich-content";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/app/dashboard/_components/empty-state";
import type {
  EmailAccountData,
  EmailDetail,
  EmailListItem,
  EntitySuggestion,
} from "@/modules/email-accounts/email-account.types";
import { contactInitials, fullDateLabel } from "./email-format";
import { counterpartLabel } from "./email-list";
import { EmailMatchPanel, useLinkEmail, type LinkTargets } from "./email-match-panel";

export type DetailState = { email?: EmailDetail; error?: string };

/**
 * Corpo dell'email: l'HTML (email inviate dalla board) passa dal renderer
 * sanificato dell'app, il testo semplice delle email sincronizzate resta
 * testo — React lo escapa, e gli a capo si vedono.
 */
function EmailBody({ body }: { body: string }) {
  if (body.trimStart().startsWith("<")) {
    return <RichContent content={body} className="prose prose-sm dark:prose-invert max-w-none" />;
  }
  return <div className="text-sm leading-relaxed break-words whitespace-pre-wrap">{body}</div>;
}

function BodySkeleton() {
  return (
    <div className="space-y-2" aria-label="Caricamento dell'email">
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}

export function EmailReadingPane({
  email,
  detail,
  suggestion,
  accounts,
  targets,
  canCreateLead,
  onReply,
  onForward,
  onRetry,
  onBack,
}: {
  email: EmailListItem | null;
  detail: DetailState | undefined;
  suggestion: EntitySuggestion | null;
  accounts: EmailAccountData[];
  targets: LinkTargets;
  canCreateLead: boolean;
  onReply: () => void;
  onForward: () => void;
  onRetry: () => void;
  onBack: () => void;
}) {
  if (!email) {
    return (
      <EmptyState
        size="default"
        title="Nessuna email selezionata"
        className="h-full"
        action={
          <Button variant="outline" size="sm" className="lg:hidden" onClick={onBack}>
            <ArrowLeft />
            Torna alla posta
          </Button>
        }
      />
    );
  }
  return (
    <OpenEmail
      // Una per email: pending e dialog (Crea lead) non passano da un'email all'altra.
      key={email.id}
      email={email}
      detail={detail}
      suggestion={suggestion}
      accounts={accounts}
      targets={targets}
      canCreateLead={canCreateLead}
      onReply={onReply}
      onForward={onForward}
      onRetry={onRetry}
      onBack={onBack}
    />
  );
}

function OpenEmail({
  email,
  detail,
  suggestion,
  accounts,
  targets,
  canCreateLead,
  onReply,
  onForward,
  onRetry,
  onBack,
}: {
  email: EmailListItem;
  detail: DetailState | undefined;
  suggestion: EntitySuggestion | null;
  accounts: EmailAccountData[];
  targets: LinkTargets;
  canCreateLead: boolean;
  onReply: () => void;
  onForward: () => void;
  onRetry: () => void;
  onBack: () => void;
}) {
  const [unlinking, link] = useLinkEmail(email.id);
  const account = accounts.find((a) => a.id === email.accountId);
  const inbound = email.direction === "inbound";
  const sender = inbound ? (email.fromName ?? email.fromAddress ?? "") : (account?.label ?? "Tu");
  const ready = Boolean(detail?.email);
  const linked = Boolean(email.clientId || email.leadId);

  const copyAddress = async () => {
    if (!email.counterpart) return;
    try {
      await navigator.clipboard.writeText(email.counterpart);
      toast.success("Indirizzo copiato");
    } catch {
      toast.error("Copia non riuscita");
    }
  };

  return (
    <article className="flex min-h-0 flex-1 flex-col" aria-label={email.subject ?? "Email"}>
      <header className="flex items-start gap-3 border-b px-4 py-4 sm:px-6">
        <Button
          variant="ghost"
          size="icon-sm"
          className="-ml-1 lg:hidden"
          onClick={onBack}
          aria-label="Torna alla posta"
        >
          <ArrowLeft />
        </Button>
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-lg leading-snug font-semibold break-words">
            {email.subject ?? "(nessun oggetto)"}
          </h2>
          <p className="text-xs text-muted-foreground tabular-nums">
            {fullDateLabel(email.occurredAt)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="outline" size="sm" onClick={onReply} disabled={!ready}>
            <Reply />
            <span className="max-sm:sr-only">Rispondi</span>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onForward}
            disabled={!ready}
            aria-label="Inoltra"
            title="Inoltra"
          >
            <Forward />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Altre azioni">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {email.counterpart ? (
                <DropdownMenuItem onSelect={copyAddress}>
                  <Copy />
                  Copia {email.counterpart}
                </DropdownMenuItem>
              ) : null}
              {linked ? (
                <DropdownMenuItem disabled={unlinking} onSelect={() => link({})}>
                  <Unlink />
                  Scollega da {email.clientName ?? email.leadName ?? "scheda"}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="flex items-center gap-3">
          <div
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-full border bg-muted text-xs font-medium text-muted-foreground"
          >
            {contactInitials(sender || "?")}
          </div>
          <div className="min-w-0 text-sm">
            <p className="truncate">
              <span className="font-medium">{sender}</span>{" "}
              {email.fromAddress && sender !== email.fromAddress ? (
                <span className="text-muted-foreground">&lt;{email.fromAddress}&gt;</span>
              ) : null}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              A: {email.toAddresses ?? "—"}
              {account ? ` · account ${account.label}` : null}
            </p>
          </div>
        </div>

        <EmailMatchPanel
          email={email}
          suggestion={suggestion}
          targets={targets}
          canCreateLead={canCreateLead}
        />

        {detail?.email ? (
          <EmailBody body={detail.email.body} />
        ) : detail?.error ? (
          <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
            {detail.error}
            <Button variant="outline" size="sm" onClick={onRetry}>
              Riprova
            </Button>
          </div>
        ) : (
          <BodySkeleton />
        )}
      </div>

      <div className="border-t p-3">
        <button
          type="button"
          onClick={onReply}
          disabled={!ready}
          className="flex w-full items-center gap-2 rounded-lg border bg-background px-3 py-2 text-left text-sm text-muted-foreground shadow-xs transition-colors hover:bg-muted/40 disabled:opacity-50"
        >
          <Reply className="size-4" />
          <span className="min-w-0 flex-1 truncate">
            Rispondi a {counterpartLabel(email)}…
          </span>
          <kbd className="rounded border bg-muted px-1.5 font-mono text-xs max-sm:hidden">R</kbd>
        </button>
      </div>
    </article>
  );
}
