import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { platformDb } from "@/lib/db";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { currentOrganizationId, currentOrganizationIdOrNull } from "@/lib/organization-context";
import { anonymousBrandOrganizationId } from "./public-brand";
import {
  organizationOfCallProposalToken,
  organizationOfFileShareToken,
  withPublicTokenOrganization,
} from "./public-tokens";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * L'azienda di una pagina pubblica è quella della riga del token. Le righe si
 * creano nell'azienda B, diversa da quella di default: il ripiego del ponte di
 * A2 darebbe la default, e un test su questa non proverebbe nulla.
 */
const orgIds: string[] = [];
const stamp = Date.now();

async function organization() {
  const created = await createTestOrganization({ data: { name: "ZIntegTest Token" } });
  orgIds.push(created.id);
  return created.id;
}

async function share(organizationId: string, token: string, deletedAt: Date | null = null) {
  return platformDb.fileShare.create({
    data: {
      organizationId,
      type: "download",
      title: "ZIntegTest share",
      publicToken: token,
      passwordHash: "x",
      deletedAt,
    },
  });
}

async function proposal(organizationId: string, token: string, deletedAt: Date | null = null) {
  return platformDb.callProposal.create({
    data: { organizationId, title: "ZIntegTest proposta", publicToken: token, deletedAt },
  });
}

afterEach(async () => {
  const ids = orgIds.splice(0);
  await platformDb.fileShare.deleteMany({ where: { organizationId: { in: ids } } });
  await platformDb.callProposal.deleteMany({ where: { organizationId: { in: ids } } });
  await deleteTestOrganizations({ where: { id: { in: ids } } });
});

describe("azienda di un token pubblico", () => {
  it("restituisce l'azienda della riga, null per un token sconosciuto o cancellato", async () => {
    const b = await organization();
    await share(b, `zinteg-share-${stamp}`);
    await share(b, `zinteg-share-del-${stamp}`, new Date());
    await proposal(b, `zinteg-call-${stamp}`);
    await proposal(b, `zinteg-call-del-${stamp}`, new Date());

    expect(await organizationOfFileShareToken(`zinteg-share-${stamp}`)).toBe(b);
    expect(await organizationOfFileShareToken(`zinteg-share-del-${stamp}`)).toBeNull();
    expect(await organizationOfFileShareToken(`zinteg-share-nope-${stamp}`)).toBeNull();
    expect(await organizationOfCallProposalToken(`zinteg-call-${stamp}`)).toBe(b);
    expect(await organizationOfCallProposalToken(`zinteg-call-del-${stamp}`)).toBeNull();
    expect(await organizationOfCallProposalToken(`zinteg-call-nope-${stamp}`)).toBeNull();
  });

  it("withPublicTokenOrganization esegue nell'azienda del token, non in quella di default", async () => {
    const b = await organization();
    await share(b, `zinteg-share-ctx-${stamp}`);
    await proposal(b, `zinteg-call-ctx-${stamp}`);
    expect(b).not.toBe(DEFAULT_ORGANIZATION_ID);

    const insideShare = await withPublicTokenOrganization(
      "fileShare",
      `zinteg-share-ctx-${stamp}`,
      async () => [await currentOrganizationIdOrNull(), await currentOrganizationId()],
      () => [null, null],
    );
    expect(insideShare).toEqual([b, b]);

    const insideProposal = await withPublicTokenOrganization(
      "callProposal",
      `zinteg-call-ctx-${stamp}`,
      async () => currentOrganizationIdOrNull(),
      () => null,
    );
    expect(insideProposal).toBe(b);
  });

  it("un token sconosciuto chiama notFound e non esegue fn", async () => {
    let ran = false;
    const result = await withPublicTokenOrganization(
      "fileShare",
      `zinteg-share-missing-${stamp}`,
      async () => {
        ran = true;
        return "fn";
      },
      () => "notFound",
    );
    expect(result).toBe("notFound");
    expect(ran).toBe(false);
  });
});

describe("azienda del brand delle pagine anonime", () => {
  it("con una sola azienda e' quella, con due e' null", async () => {
    // Il database di sviluppo puo' avere altre aziende: si mettono da parte
    // per la durata del test e si rimettono in ogni caso.
    const others = await platformDb.organization.findMany({
      where: { deletedAt: null, id: { not: DEFAULT_ORGANIZATION_ID } },
      select: { id: true },
    });
    const otherIds = others.map((o) => o.id);
    await platformDb.organization.updateMany({ where: { id: { in: otherIds } }, data: { deletedAt: new Date() } });
    try {
      expect(await anonymousBrandOrganizationId()).toBe(DEFAULT_ORGANIZATION_ID);
      await organization();
      expect(await anonymousBrandOrganizationId()).toBeNull();
    } finally {
      await platformDb.organization.updateMany({ where: { id: { in: otherIds } }, data: { deletedAt: null } });
    }
  });
});
