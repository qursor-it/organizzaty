import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { canManageQuotes, canReadQuotes } from "@/modules/quotes/quote.permissions";
import { listQuoteClauseTemplates } from "@/modules/quotes/quote.service";
import { PageHeader } from "../../_components/page-header";
import { ClauseTemplateDialog } from "./clause-template-dialog";
import { ClauseTemplateRow, type ClauseTemplateRowData } from "./clause-template-list";
import { clauseExcerpt } from "./clause-utils";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

export default async function ClausolePage() {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canReadQuotes(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Non hai i permessi per vedere i preventivi.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const manage = canManageQuotes(actor);
  // Anche le disattivate: chi gestisce la libreria deve poterle rivedere e
  // riattivare. Le archiviate (soft delete) il service non le restituisce.
  const templates = await listQuoteClauseTemplates(actor);

  const rows: ClauseTemplateRowData[] = templates.map((template) => ({
    id: template.id,
    title: template.title,
    bodyHtml: template.bodyHtml,
    excerpt: clauseExcerpt(template.bodyHtml),
    isActive: template.isActive,
  }));

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link href="/dashboard/preventivi">
            <ArrowLeft className="size-4" />
            Preventivi
          </Link>
        </Button>
        <PageHeader
          title="Clausole standard"
          description="Libreria riutilizzabile: inserendo una clausola in un preventivo se ne copia il testo, le modifiche successive alla libreria non lo toccano."
          actions={manage ? <ClauseTemplateDialog /> : undefined}
        />
      </div>

      <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
        {rows.length === 0 ? (
          <EmptyState title="Nessuna clausola in libreria" />
        ) : (
          <div className="divide-y divide-border/60">
            {rows.map((row, index) => (
              <ClauseTemplateRow
                key={row.id}
                template={row}
                canManage={manage}
                isFirst={index === 0}
                isLast={index === rows.length - 1}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
