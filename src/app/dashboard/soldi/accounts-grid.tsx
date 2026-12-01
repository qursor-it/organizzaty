"use client";

import { useMemo, useState } from "react";
import { MoreHorizontal, Pencil, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatMoney } from "@/lib/money";
import { StatusBadge } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { MoneyAccountWithBalance } from "@/modules/money/money.types";
import { AccountStatementDialog } from "./account-statement-dialog";
import { EditAccountDialog } from "./account-card";

/**
 * Griglia dei conti. Il click sulla card apre l'estratto conto (l'operazione
 * che si fa di continuo); la modifica dell'anagrafica sta nel menu "…", che è
 * dove sta in tutte le altre schede dell'app.
 *
 * Solo conti aziendali (la pagina li mostra già filtrati da money.service):
 * niente proprietario da esporre qui, i conti personali vivono solo nella
 * Finanza personale di ciascuno.
 */
export function AccountsGrid({
  accounts,
}: {
  accounts: MoneyAccountWithBalance[];
}) {
  const [statementId, setStatementId] = useState<string | null>(null);
  const [editing, setEditing] = useState<MoneyAccountWithBalance | null>(null);

  const accountNames = useMemo(
    () => Object.fromEntries(accounts.map((a) => [a.id, a.name])),
    [accounts],
  );

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {accounts.map((a) => {
          return (
            <div
              key={a.id}
              className={cn(
                "group relative flex flex-col gap-3 rounded-xl border bg-card p-4 transition-all hover:border-foreground/25 hover:bg-muted/20 hover:shadow-sm",
                !a.isActive && "opacity-70",
              )}
            >
              {/* Il bottone copre la card ma sta *sotto* al menu: così tutta
                  la superficie apre l'estratto senza inghiottire il "…".
                  `cursor-pointer` esplicito: il reset di Tailwind mette
                  `cursor: default` sui bottoni, e su una card che non sembra
                  un bottone era l'unico indizio che mancava. */}
              <button
                type="button"
                onClick={() => setStatementId(a.id)}
                className="absolute inset-0 z-0 cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Apri l'estratto conto di ${a.name}`}
              />

              <div className="pointer-events-none relative z-10 flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted text-muted-foreground">
                    <Wallet className="size-4" />
                  </span>
                  {/* Sottolineatura al passaggio, come le note in dashboard:
                      dice "questo porta da qualche parte" senza aggiungere
                      niente a riposo. */}
                  <span className="min-w-0 truncate text-sm font-semibold underline-offset-2 group-hover:underline">
                    {a.name}
                  </span>
                </div>
                <div className="pointer-events-auto shrink-0">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                        aria-label={`Azioni per ${a.name}`}
                      >
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setStatementId(a.id)}>
                        Estratto conto
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setEditing(a)}>
                        <Pencil className="mr-2 size-4" />
                        Modifica conto
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>

              <p
                className={cn(
                  "pointer-events-none relative z-10 text-2xl font-semibold tabular-nums",
                  a.balance >= 0
                    ? "text-foreground"
                    : "text-destructive",
                )}
              >
                {formatMoney(a.balance)}
              </p>

              <div className="pointer-events-none relative z-10 flex flex-wrap items-center gap-1.5">
                <StatusBadge kind="moneyAccount" value={a.type} />
                {!a.isActive ? <Badge variant="outline">Inattivo</Badge> : null}
              </div>
            </div>
          );
        })}
      </div>

      <AccountStatementDialog
        accountId={statementId}
        accountNames={accountNames}
        open={statementId !== null}
        onOpenChange={(o) => {
          if (!o) setStatementId(null);
        }}
      />

      <EditAccountDialog
        account={editing}
        open={editing !== null}
        onOpenChange={(o) => {
          if (!o) setEditing(null);
        }}
      />
    </>
  );
}
