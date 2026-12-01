import Link from "next/link";
import { Building2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/app/dashboard/_components/empty-state";
import { LinkTableRow } from "@/app/dashboard/_components/link-table-row";
import { PageHeader } from "@/app/dashboard/_components/page-header";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { listOrganizations, listPlanOptions, ORGANIZATIONS_PAGE_SIZE } from "@/modules/platform/platform.service";
import { formatDate, formatStorage, signupSourceLabel, STATE_LABELS, STATE_ORDER } from "./_components/labels";
import { Pager } from "./_components/pager";
import { StateBadge } from "./_components/state-badge";
import { listHref, originParam, parseListQuery } from "./list-query";

export default async function PlatformOrganizationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Il layout ha gia' chiuso il cancello; qui serve l'attore per le letture.
  const admin = await requirePlatformAdmin();
  const query = parseListQuery(await searchParams);
  const [{ rows, total }, plans] = await Promise.all([listOrganizations(admin, query), listPlanOptions(admin)]);

  const hasFilters = Boolean(query.search || query.state || query.planKey || query.signupSource);
  const headClass = "h-11 font-medium text-muted-foreground";

  return (
    <div className="space-y-4">
      <PageHeader
        title="Aziende"
        meta={
          <span className="text-sm text-muted-foreground tabular-nums">
            {total === 1 ? "1 azienda" : `${total} aziende`}
          </span>
        }
        description="Le aziende clienti, con stato, fascia e consumi del mese."
        actions={
          <Button asChild className="flex-1 sm:flex-none">
            <Link href="/piattaforma/aziende/nuova">
              <Plus />
              Nuova azienda
            </Link>
          </Button>
        }
      />

      <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
        <div className="border-b px-4 py-4">
          <form method="get" className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Input
              name="q"
              defaultValue={query.search ?? ""}
              placeholder="Nome azienda o email dell'owner"
              className="h-9 w-full sm:w-72"
              maxLength={100}
              aria-label="Cerca"
            />
            <NativeSelect name="stato" defaultValue={query.state ?? ""} aria-label="Stato" className="h-9 w-full sm:w-44">
              <option value="">Tutti gli stati</option>
              {STATE_ORDER.map((s) => (
                <option key={s} value={s}>
                  {STATE_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect name="fascia" defaultValue={query.planKey ?? ""} aria-label="Fascia" className="h-9 w-full sm:w-44">
              <option value="">Tutte le fasce</option>
              {plans.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              name="origine"
              defaultValue={originParam(query.signupSource)}
              aria-label="Origine"
              className="h-9 w-full sm:w-44"
            >
              <option value="">Tutte le origini</option>
              <option value="pannello">{signupSourceLabel("platform")}</option>
              <option value="registrazione">{signupSourceLabel("self_registration")}</option>
            </NativeSelect>
            <NativeSelect
              name="ordine"
              defaultValue={query.order === "lastLogin" ? "accesso" : "creazione"}
              aria-label="Ordine"
              className="h-9 w-full sm:w-44"
            >
              <option value="creazione">Per creazione</option>
              <option value="accesso">Per ultimo accesso</option>
            </NativeSelect>
            <Button type="submit" variant="outline" readOnlySafe>
              Filtra
            </Button>
            {hasFilters ? (
              <Link
                href="/piattaforma"
                className="self-center text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                Pulisci
              </Link>
            ) : null}
          </form>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            size="compact"
            icon={Building2}
            title="Nessuna azienda"
            hint="Nessuna azienda corrisponde ai filtri."
          />
        ) : (
          <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={headClass}>Azienda</TableHead>
                <TableHead className={headClass}>Stato</TableHead>
                <TableHead className={headClass}>Fascia</TableHead>
                <TableHead className={`${headClass} hidden md:table-cell`}>Origine</TableHead>
                <TableHead className={`${headClass} hidden lg:table-cell`}>Fine prova</TableHead>
                <TableHead className={headClass}>Utenti</TableHead>
                <TableHead className={`${headClass} hidden lg:table-cell`}>Spazio</TableHead>
                <TableHead className={`${headClass} hidden md:table-cell`}>Ultimo accesso</TableHead>
                <TableHead className={`${headClass} hidden 2xl:table-cell`}>Creata</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <LinkTableRow
                  key={r.id}
                  href={`/piattaforma/aziende/${r.id}`}
                  className="border-border/60 hover:bg-muted/20"
                >
                  <TableCell className="py-3 align-middle">
                    <Link
                      className="text-sm font-medium underline-offset-4 hover:underline"
                      href={`/piattaforma/aziende/${r.id}`}
                      prefetch={false}
                    >
                      {r.name}
                    </Link>
                    <div className="text-sm text-muted-foreground">{r.ownerEmail ?? "-"}</div>
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <StateBadge state={r.state} />
                  </TableCell>
                  <TableCell className="py-3 align-middle">{r.planName}</TableCell>
                  <TableCell className="hidden py-3 align-middle text-muted-foreground md:table-cell">
                    {signupSourceLabel(r.signupSource)}
                  </TableCell>
                  <TableCell className="hidden py-3 align-middle tabular-nums lg:table-cell">
                    {r.state === "trial" ? formatDate(r.trialEndsAt) : "-"}
                  </TableCell>
                  <TableCell className="py-3 align-middle tabular-nums">{r.users}</TableCell>
                  <TableCell className="hidden whitespace-nowrap py-3 align-middle tabular-nums text-muted-foreground lg:table-cell">
                    {formatStorage(r.storageUsedBytes, r.storageLimitBytes)}
                  </TableCell>
                  <TableCell className="hidden py-3 align-middle tabular-nums text-muted-foreground md:table-cell">
                    {formatDate(r.lastLoginAt)}
                  </TableCell>
                  <TableCell className="hidden py-3 align-middle tabular-nums text-muted-foreground xl:table-cell">
                    {formatDate(r.createdAt)}
                  </TableCell>
                </LinkTableRow>
              ))}
            </TableBody>
          </Table>
        )}

        <div className="flex justify-end border-t px-4 py-4">
          <Pager
            page={query.page}
            pageSize={ORGANIZATIONS_PAGE_SIZE}
            total={total}
            hrefFor={(p) => listHref(query, p)}
            itemsLabel="aziende"
          />
        </div>
      </div>
    </div>
  );
}
