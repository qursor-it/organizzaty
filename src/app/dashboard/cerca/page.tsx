import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { searchAll } from "@/modules/search/search.service";
import type { SearchHit } from "@/modules/search/search.repository";
import { PageHeader } from "@/app/dashboard/_components/page-header";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

function Group({
  title,
  hits,
  href,
}: {
  title: string;
  hits: SearchHit[];
  href: (id: string) => string;
}) {
  if (hits.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="divide-y">
        {hits.map((h) => (
          <Link
            key={h.id}
            href={href(h.id)}
            className="flex items-center justify-between gap-3 py-2 hover:bg-muted/50"
          >
            <span className="font-medium">{h.label}</span>
            {h.sublabel ? (
              <span className="text-sm text-muted-foreground">{h.sublabel}</span>
            ) : null}
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}

export default async function CercaPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const { q } = await searchParams;
  const query = q ?? "";
  const results = await searchAll(actor, query);
  const total =
    results.clients.length +
    results.leads.length +
    results.projects.length +
    results.quotes.length +
    results.invoices.length +
    results.communications.length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ricerca"
        description={query ? `${total} risultati per "${query}"` : "Digita una query…"}
      />

      {total === 0 ? (
        <EmptyState title="Nessun risultato" hint="Prova con un altro termine o controlla l'ortografia." size="default" />
      ) : (
        <div className="space-y-4">
          <Group title="Clienti" hits={results.clients} href={(id) => `/dashboard/clienti/${id}`} />
          <Group title="Lead" hits={results.leads} href={(id) => `/dashboard/lead/${id}`} />
          <Group title="Progetti" hits={results.projects} href={(id) => `/dashboard/progetti/${id}`} />
          <Group title="Preventivi" hits={results.quotes} href={(id) => `/dashboard/preventivi/${id}`} />
          <Group title="Fatture" hits={results.invoices} href={(id) => `/dashboard/fatture/${id}`} />
          <Group title="Comunicazioni" hits={results.communications} href={(id) => `/dashboard/clienti/${id}`} />
        </div>
      )}
    </div>
  );
}
