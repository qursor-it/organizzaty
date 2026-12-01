"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  CircleHelp,
  Loader2,
  Mail,
  MoreHorizontal,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useLongTask } from "@/hooks/use-long-task";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/app/dashboard/_components/confirm-dialog";
import { SOFT_TONE_CLASS, TONE_DOT_CLASS, TONE_TEXT_CLASS, type Tone } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type {
  EmailAccountOverview,
  EmailSyncStatus,
} from "@/modules/email-accounts/email-account.types";
import {
  deleteEmailAccountAction,
  forceResyncAction,
  setEmailSyncAction,
  syncEmailAccountAction,
  testConnectionAction,
} from "./actions";
import { AddAccountDialog, EditAccountDialog } from "./email-account-dialogs";
import { syncTimeLabel } from "./email-format";

const SYNC_STATUS: Record<EmailSyncStatus, { label: string; tone: Tone }> = {
  ok: { label: "Sincronizzato", tone: "success" },
  stale: { label: "Sync in ritardo", tone: "warning" },
  never: { label: "Mai sincronizzato", tone: "neutral" },
  disabled: { label: "Sync spenta", tone: "muted" },
};

/** Esegue un'azione dell'account con toast d'esito e refresh dei dati. */
function useAccountTask() {
  const router = useRouter();
  const [pending, run] = useLongTask();
  const start = (
    task: () => Promise<{ error?: string; success?: string }>,
    fallbackError: string,
  ) =>
    run(async () => {
      try {
        const result = await task();
        if (result.error) {
          toast.error(result.error);
        } else {
          if (result.success) toast.success(result.success);
          router.refresh();
        }
      } catch {
        toast.error(fallbackError);
      }
    });
  return [pending, start] as const;
}

function AccountPanel({ account, now }: { account: EmailAccountOverview; now: Date }) {
  const [syncing, startSync] = useAccountTask();
  const [resyncing, startResync] = useAccountTask();
  const [toggling, startToggle] = useAccountTask();
  const [deleting, startDelete] = useAccountTask();
  const [testing, runTest] = useLongTask();
  const [testResult, setTestResult] = useState<{
    imap: boolean;
    smtp: boolean;
    error?: string;
  } | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const status = SYNC_STATUS[account.syncStatus];
  const busy = syncing || resyncing;

  const handleTest = () =>
    runTest(async () => {
      try {
        const result = await testConnectionAction(account.id);
        if (result.testResult) {
          setTestResult(result.testResult);
          if (result.testResult.imap && result.testResult.smtp) {
            toast.success("Connessione riuscita");
          } else {
            toast.error(result.testResult.error ?? "Connessione fallita");
          }
        } else if (result.error) {
          toast.error(result.error);
        }
      } catch {
        toast.error("Prova della connessione non riuscita");
      }
    });

  return (
    <div className="space-y-4 rounded-xl border bg-card p-4 shadow-xs">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted text-muted-foreground">
          <Mail className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{account.label}</p>
          <p className="truncate text-sm text-muted-foreground">{account.emailAddress}</p>
        </div>
        <Badge variant="outline" className={cn("gap-1.5", SOFT_TONE_CLASS[status.tone])}>
          <span className={cn("size-1.5 rounded-full", TONE_DOT_CLASS[status.tone])} />
          {status.label}
        </Badge>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Altre azioni per ${account.label}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setEditOpen(true)}>
              <Pencil />
              Modifica
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy}
              onSelect={() =>
                startResync(
                  () => forceResyncAction(account.id),
                  "Risincronizzazione non riuscita",
                )
              }
            >
              <RotateCcw />
              Risincronizza tutto
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
              <Trash2 />
              Rimuovi
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <dl className="grid grid-cols-3 gap-3 rounded-lg border px-3 py-2.5 text-sm">
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Ultima sync</dt>
          <dd className="mt-0.5 truncate font-medium tabular-nums">
            {account.lastSyncAt ? syncTimeLabel(account.lastSyncAt, now) : "Mai"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Email importate</dt>
          <dd className="mt-0.5 font-medium tabular-nums">{account.emailCount}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Server</dt>
          <dd className="mt-0.5 truncate font-mono text-xs leading-5 text-muted-foreground">
            {account.imapHost}:{account.imapPort}
          </dd>
        </div>
      </dl>

      {testResult ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-3 py-2 text-sm">
          {(["imap", "smtp"] as const).map((k) => (
            <span key={k} className="flex items-center gap-1.5">
              {testResult[k] ? (
                <Check className={cn("size-4", TONE_TEXT_CLASS.success)} aria-label="riuscita" />
              ) : (
                <X className="size-4 text-destructive" aria-label="fallita" />
              )}
              {k.toUpperCase()}
            </span>
          ))}
          {testResult.error ? (
            <span className="text-xs text-destructive">{testResult.error}</span>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            startSync(() => syncEmailAccountAction(account.id), "Sincronizzazione non riuscita")
          }
        >
          {syncing ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          Sincronizza ora
        </Button>
        <Button variant="ghost" size="sm" disabled={testing} onClick={handleTest}>
          {testing ? <Loader2 className="animate-spin" /> : <Plug />}
          Prova connessione
        </Button>
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          <Switch
            checked={account.syncEnabled}
            disabled={toggling}
            onCheckedChange={(checked) =>
              startToggle(
                () => setEmailSyncAction(account.id, checked),
                "Impostazione non salvata",
              )
            }
          />
          Sync automatica
        </label>
      </div>

      <EditAccountDialog account={account} open={editOpen} onOpenChange={setEditOpen} />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Rimuovere «${account.label}»?`}
        description="L'account email verrà rimosso dalla board. Le email già importate resteranno."
        confirmLabel="Rimuovi"
        pendingLabel="Rimozione..."
        pending={deleting}
        onConfirm={() =>
          startDelete(async () => {
            const result = await deleteEmailAccountAction(account.id);
            if (!result.error) setConfirmDelete(false);
            return result;
          }, "Rimozione non riuscita")
        }
      />
    </div>
  );
}

/**
 * Gestione degli account in un pannello laterale: si configura una volta,
 * quindi non occupa la pagina della posta.
 */
export function EmailAccountsSheet({
  accounts,
  open,
  onOpenChange,
}: {
  accounts: EmailAccountOverview[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // Un solo "adesso" per tutti i pannelli: le etichette "Oggi/Ieri" restano
  // coerenti fra loro.
  const [now] = useState(() => new Date());

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 sm:max-w-xl">
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle>Account email</SheetTitle>
          <SheetDescription>Le caselle da cui la board legge e invia la posta.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-5">
          {accounts.map((account) => (
            <AccountPanel key={account.id} account={account} now={now} />
          ))}
          <AddAccountDialog
            trigger={
              <button
                type="button"
                className="flex w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-4 py-6 text-sm text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
              >
                <Plus className="mb-1 size-5" />
                <span className="font-medium">Aggiungi account</span>
                <span className="text-xs">Aruba o qualsiasi provider IMAP/SMTP</span>
              </button>
            }
          />
          <p className="flex items-start gap-1.5 pt-1 text-xs text-muted-foreground">
            <CircleHelp className="mt-px size-3.5 shrink-0" />
            Le email in arrivo si collegano da sole a clienti e lead con lo stesso indirizzo. Le
            password sono cifrate (AES-256-GCM).
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
