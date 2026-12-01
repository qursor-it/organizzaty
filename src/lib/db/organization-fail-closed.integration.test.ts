import { describe, expect, it } from "vitest";
import { platformDb, prisma } from "@/lib/db";
import { MissingOrganizationError } from "@/lib/organization-context";

/**
 * Importa da `vitest` e non dal modulo del contesto di prova: qui non c'è
 * nessuna azienda nel contesto, ed è proprio il caso da provare.
 */
describe("fallisce chiuso", () => {
  it("una query su un modello dell'azienda senza contesto lancia, non legge tutto", async () => {
    await expect(prisma.client.findMany()).rejects.toBeInstanceOf(MissingOrganizationError);
  });

  it("una INSERT grezza senza app.organization_id fallisce sul vincolo NOT NULL", async () => {
    await expect(platformDb.$executeRaw`INSERT INTO "Tag" ("id", "name", "updatedAt") VALUES ('zinteg-fc', 'zinteg-fc', now())`)
      .rejects.toThrow(/organizationId/);
  });
});
