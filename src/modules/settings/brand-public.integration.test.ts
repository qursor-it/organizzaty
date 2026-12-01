import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import type { AuthUser } from "@/lib/permissions";

/**
 * `/s/[token]` di A mostra il marchio e il logo di A, quello di B il suo (A4,
 * task 5): la pagina apre il contesto dall'azienda della riga del token e legge
 * il brand da lì. Lo storage è finto in memoria, il resto è vero.
 */
const stored = new Map<string, Buffer>();
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  createStorageProvider: () => ({
    backend: "local",
    put: async (key: string, data: Buffer) => {
      stored.set(key, data);
    },
    get: async (key: string) => {
      const data = stored.get(key);
      if (!data) throw new Error(`chiave assente: ${key}`);
      return data;
    },
    delete: async (key: string) => {
      stored.delete(key);
    },
    getUrl: () => null,
  }),
}));

import { getPublicBrand, readBrandLogoContent, setBrandLogo } from "./settings.service";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

const PNG_A = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
// Un secondo PNG valido, diverso nei byte (colore del pixel).
const PNG_B = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

const orgIds: string[] = [];
const userIds: string[] = [];
const stamp = randomUUID().slice(0, 8);

afterEach(async () => {
  stored.clear();
  await platformDb.fileShare.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  orgIds.length = 0;
  userIds.length = 0;
});

async function aziendaConLogo(nome: string, png: Buffer) {
  const org = await createTestOrganization({ data: { name: `ZIntegTest Brand ${nome}` } });
  orgIds.push(org.id);
  await platformDb.organizationSettings.create({ data: { organizationId: org.id, brandName: `Marchio ${nome} ${stamp}` } });
  const user = await platformDb.user.create({
    data: {
      name: `ZIntegTest ${nome}`,
      email: `zinteg.brand.${nome.toLowerCase()}.${randomUUID()}@test.local`,
      memberships: { create: { organizationId: org.id, role: Role.owner } },
    },
  });
  userIds.push(user.id);
  const owner: AuthUser = { id: user.id, role: Role.owner, isActive: true };
  await withOrganization(org.id, () => setBrandLogo(owner, { mimeType: "image/png", size: png.length, data: png }));
  await platformDb.fileShare.create({
    data: {
      organizationId: org.id,
      type: "download",
      title: `ZIntegTest share ${nome}`,
      publicToken: `zinteg-brand-${nome}-${stamp}`,
      passwordHash: "x",
    },
  });
  return { organizationId: org.id, token: `zinteg-brand-${nome}-${stamp}`, nome: `Marchio ${nome} ${stamp}` };
}

describe("brand pubblico per azienda", () => {
  it("il token di A mostra marchio e logo di A, quello di B i suoi", async () => {
    const a = await aziendaConLogo("A", PNG_A);
    const b = await aziendaConLogo("B", PNG_B);

    const daA = await withPublicTokenOrganization("fileShare", a.token, () => getPublicBrand(), () => null);
    const daB = await withPublicTokenOrganization("fileShare", b.token, () => getPublicBrand(), () => null);

    expect(daA?.name).toBe(a.nome);
    expect(daB?.name).toBe(b.nome);
    // Il logo è servito dalla rotta con l'azienda nell'indirizzo.
    expect(daA?.logoUrl).toContain(`org=${a.organizationId}`);
    expect(daB?.logoUrl).toContain(`org=${b.organizationId}`);
  });

  it("la rotta del logo legge i byte dell'azienda dell'indirizzo, mai quelli dell'altra", async () => {
    const a = await aziendaConLogo("A", PNG_A);
    const b = await aziendaConLogo("B", PNG_B);

    const logoA = await withOrganization(a.organizationId, () => readBrandLogoContent());
    const logoB = await withOrganization(b.organizationId, () => readBrandLogoContent());

    expect(logoA.data).toEqual(PNG_A);
    expect(logoB.data).toEqual(PNG_B);
    expect(logoA.data).not.toEqual(logoB.data);
  });

  it("un token sconosciuto non apre nessuna azienda", async () => {
    const risultato = await withPublicTokenOrganization("fileShare", `zinteg-nope-${stamp}`, async () => "dentro", () => "fuori");
    expect(risultato).toBe("fuori");
  });
});
