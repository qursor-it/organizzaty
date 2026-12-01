/**
 * Come l'estensione di db.ts cambia gli argomenti di una query su un modello
 * dell'azienda. Funzione pura: i casi stanno in organization-scope.test.ts.
 *
 * - Letture, modifiche e cancellazioni: l'azienda va nel `where`.
 * - Creazioni: niente da aggiungere, l'azienda la mette il default della
 *   colonna (`hub_current_organization_id()`), anche nelle creazioni
 *   annidate che l'estensione non vede. Per questo ogni operazione gira con
 *   `app.organization_id` impostato (db.ts, inSessionOf).
 * - Un'altra azienda scritta a mano, nel where o nei dati, è un errore:
 *   riscriverla in silenzio nasconderebbe un bug.
 */
type Args = Record<string, unknown>;

const WHERE_OPERATIONS = new Set([
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy",
  "update", "updateMany", "updateManyAndReturn", "delete", "deleteMany", "upsert",
]);

export class CrossOrganizationError extends Error {
  constructor(found: unknown) {
    super(`Query con un'azienda diversa da quella del contesto: ${String(found)}`);
    this.name = "CrossOrganizationError";
  }
}

function assertSameOrganization(value: unknown, organizationId: string): void {
  if (!value || typeof value !== "object") return;
  const found = (value as Args).organizationId;
  if (found !== undefined && found !== organizationId) throw new CrossOrganizationError(found);
}

export function scopeArgs(operation: string, args: Args | undefined, organizationId: string): Args {
  const scoped: Args = { ...(args ?? {}) };
  if (WHERE_OPERATIONS.has(operation)) {
    assertSameOrganization(scoped.where, organizationId);
    scoped.where = { ...((scoped.where as Args | undefined) ?? {}), organizationId };
  }
  const data = scoped.data;
  for (const row of Array.isArray(data) ? data : [data]) assertSameOrganization(row, organizationId);
  if (operation === "upsert") {
    assertSameOrganization(scoped.create, organizationId);
    assertSameOrganization(scoped.update, organizationId);
  }
  return scoped;
}
