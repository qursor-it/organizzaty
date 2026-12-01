"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Mail, PenSquare, Plus, RefreshCw, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { useLongTask } from "@/hooks/use-long-task";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/app/dashboard/_components/page-header";
import { EmptyState } from "@/app/dashboard/_components/empty-state";
import { cn } from "@/lib/utils";
import type {
  EmailAccountOverview,
  EmailInbox as EmailInboxData,
  EmailListItem,
} from "@/modules/email-accounts/email-account.types";
import { getEmailAction, syncAllEmailAction } from "./actions";
import { AddAccountDialog } from "./email-account-dialogs";
import { EmailAccountsSheet } from "./email-accounts-sheet";
import { EmailComposeSheet, type ComposeDraft } from "./email-compose-sheet";
import { forwardSubject, quotedBody, replySubject, syncTimeLabel } from "./email-format";
import { EmailList, type InboxFilters } from "./email-list";
import type { LinkTargets } from "./email-match-panel";
import { EmailReadingPane, type DetailState } from "./email-reading-pane";

/** True se il tasto arriva mentre si scrive: lì "r" è una lettera, non un comando. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    target.closest("[role=dialog],[role=menu],[role=listbox]") !== null
  );
}

export function EmailInbox({
  accounts,
  inbox,
  filters,
  targets,
  canCreateLead,
  now,
}: {
  accounts: EmailAccountOverview[];
  inbox: EmailInboxData;
  filters: InboxFilters;
  targets: LinkTargets;
  canCreateLead: boolean;
  now: Date;
}) {
  const router = useRouter();
  const { items } = inbox;
  // `index` ricorda la posizione dell'email aperta: se sparisce dalla lista
  // (collegata mentre si guardano le "Da collegare") si apre quella che ne
  // prende il posto, così lo smistamento procede senza cliccare.
  const [selection, setSelection] = useState({ id: items[0]?.id ?? null, index: 0 });
  // Filtri nuovi → lista nuova: la selezione riparte dalla prima email.
  const filterKey = JSON.stringify({ ...filters, page: inbox.page });
  const [seenFilterKey, setSeenFilterKey] = useState(filterKey);
  if (seenFilterKey !== filterKey) {
    setSeenFilterKey(filterKey);
    setSelection({ id: items[0]?.id ?? null, index: 0 });
  }
  const [mobilePane, setMobilePane] = useState(false);
  const [draft, setDraft] = useState<ComposeDraft | null>(null);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [details, setDetails] = useState<Record<string, DetailState>>({});
  const [syncing, runSync] = useLongTask();

  const selected: EmailListItem | null =
    items.find((i) => i.id === selection.id) ??
    items[Math.min(selection.index, items.length - 1)] ??
    null;
  const detail = selected ? details[selected.id] : undefined;
  // Su mobile si vede o la lista o l'email: se l'email aperta sparisce e la
  // lista resta vuota, si torna alla lista invece di un pannello senza uscita.
  const showPane = mobilePane && selected !== null;

  const loadDetail = useCallback((id: string) => {
    getEmailAction(id)
      .then((result) => setDetails((prev) => ({ ...prev, [id]: result })))
      .catch(() =>
        setDetails((prev) => ({ ...prev, [id]: { error: "Email non caricata" } })),
      );
  }, []);

  useEffect(() => {
    if (selected && !details[selected.id]) loadDetail(selected.id);
  }, [selected, details, loadDetail]);

  const select = (id: string) => {
    setSelection({ id, index: Math.max(0, items.findIndex((i) => i.id === id)) });
    setMobilePane(true);
  };

  const openReply = useCallback(() => {
    const email = selected ? details[selected.id]?.email : undefined;
    if (!selected || !email) return;
    setDraft({
      key: Date.now(),
      title: "Rispondi",
      accountId: selected.accountId,
      to: selected.counterpart ?? "",
      subject: replySubject(selected.subject),
      body: quotedBody(
        {
          body: email.body,
          from: selected.fromName ?? selected.fromAddress ?? "",
          date: selected.occurredAt,
        },
        "reply",
      ),
      clientId: selected.clientId,
      leadId: selected.leadId,
      entityName: selected.clientName ?? selected.leadName,
    });
  }, [selected, details]);

  const openForward = () => {
    const email = selected ? details[selected.id]?.email : undefined;
    if (!selected || !email) return;
    setDraft({
      key: Date.now(),
      title: "Inoltra",
      accountId: selected.accountId,
      subject: forwardSubject(selected.subject),
      body: quotedBody(
        {
          body: email.body,
          from: selected.fromName ?? selected.fromAddress ?? "",
          date: selected.occurredAt,
        },
        "forward",
      ),
    });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "r" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (draft || accountsOpen || isTyping(event.target)) return;
      event.preventDefault();
      openReply();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft, accountsOpen, openReply]);

  const syncAll = () =>
    runSync(async () => {
      try {
        const result = await syncAllEmailAction();
        if (result.error) toast.error(result.error);
        else toast.success(result.success);
        router.refresh();
      } catch {
        toast.error("Sincronizzazione non riuscita");
      }
    });

  const lastSync = accounts
    .map((a) => a.lastSyncAt)
    .filter((d): d is Date => d !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  const header = (
    <PageHeader
      title="Email"
      description="La posta dei tuoi account, abbinata a clienti e lead."
      actions={
        accounts.length > 0 ? (
          <>
            {lastSync ? (
              <span className="text-xs text-muted-foreground tabular-nums max-sm:hidden">
                Ultima sync: {syncTimeLabel(lastSync, now).toLowerCase()}
              </span>
            ) : null}
            <Button variant="outline" onClick={syncAll} disabled={syncing}>
              {syncing ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Sincronizza
            </Button>
            <Button variant="outline" onClick={() => setAccountsOpen(true)}>
              <Settings2 />
              Account
            </Button>
            <Button onClick={() => setDraft({ key: Date.now(), title: "Nuova email" })}>
              <PenSquare />
              Scrivi email
            </Button>
          </>
        ) : null
      }
    />
  );

  if (accounts.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <div className="rounded-xl border bg-card shadow-xs">
          <EmptyState
            icon={Mail}
            size="default"
            title="Nessun account email collegato"
            hint="Collega la tua casella Aruba (o un altro provider IMAP/SMTP) per leggere e inviare email dalla board e ritrovarle nelle schede dei clienti."
            action={
              <AddAccountDialog
                trigger={
                  <Button>
                    <Plus />
                    Aggiungi account
                  </Button>
                }
              />
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}

      <div className="overflow-hidden rounded-xl border bg-card shadow-xs lg:grid lg:h-[calc(100svh-11.5rem)] lg:min-h-[480px] lg:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]">
        <div className={cn("flex min-h-0 flex-col lg:border-r", showPane && "max-lg:hidden")}>
          <EmailList
            items={items}
            total={inbox.total}
            page={inbox.page}
            pageSize={inbox.pageSize}
            unmatchedTotal={inbox.unmatchedTotal}
            accounts={accounts}
            filters={filters}
            selectedId={selected?.id ?? null}
            onSelect={select}
            now={now}
          />
        </div>
        <div className={cn("flex min-h-0 flex-col", !showPane && "max-lg:hidden")}>
          <EmailReadingPane
            email={selected}
            detail={detail}
            suggestion={selected ? (inbox.suggestions[selected.id] ?? null) : null}
            accounts={accounts}
            targets={targets}
            canCreateLead={canCreateLead}
            onReply={openReply}
            onForward={openForward}
            onRetry={() => selected && loadDetail(selected.id)}
            onBack={() => setMobilePane(false)}
          />
        </div>
      </div>

      <EmailComposeSheet accounts={accounts} draft={draft} onClose={() => setDraft(null)} />
      <EmailAccountsSheet accounts={accounts} open={accountsOpen} onOpenChange={setAccountsOpen} />
    </div>
  );
}
