import { vi } from "vitest";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  TEST_ORGANIZATION_ID,
} from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import { getOrCreate, setBrandLogo } from "@/modules/settings/settings.repository";
import { QUOTE_TEMPLATE_STANDARD_V1 } from "./quote.types";

/**
 * Integration test delle versioni di preventivo su PostgreSQL vero.
 *
 * Finti solo i due confini che escono dal processo: lo storage degli oggetti e
 * il sidecar di stampa. Tutto il resto — transazioni, vincolo
 * `@@unique([quoteId, versionNumber])`, legame `QuotePdf.quoteVersionId` — è
 * quello vero, che è esattamente ciò che questi test devono provare.
 *
 * DB condiviso: si creano solo le righe necessarie e si cancellano per id.
 */

const stored = new Map<string, Buffer>();
/** Chiavi la cui scrittura fallisce, per simulare lo storage giù. */
const failingPuts = new Set<string>();
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  createStorageProvider: () => ({
    backend: "local",
    put: async (key: string, data: Buffer) => {
      if (failingPuts.has(key)) {
        const { StorageUnavailableError } = await import("@/lib/errors");
        throw new StorageUnavailableError();
      }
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

const renderHtmlToPdf = vi.fn<(html: string) => Promise<Uint8Array>>(
  async () => new Uint8Array([37, 80, 68, 70, 45]),
);
vi.mock("@/lib/pdf/html-to-pdf", () => ({
  renderHtmlToPdf: (html: string) => renderHtmlToPdf(html),
}));

/**
 * Numeri di versione da imporre alle prossime chiamate, per simulare la corsa
 * fra due generazioni: l'unica cosa che una transazione non può creare da sola
 * dentro un test sequenziale. Coda vuota = numerazione vera.
 */
const forcedVersionNumbers: number[] = [];
vi.mock("./quote.repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./quote.repository")>();
  return {
    ...actual,
    nextVersionNumber: vi.fn(
      async (...args: Parameters<typeof actual.nextVersionNumber>) =>
        forcedVersionNumbers.shift() ?? actual.nextVersionNumber(...args),
    ),
  };
});

import {
  createQuoteVersion,
  listQuoteVersions,
  regenerateVersionPdf,
} from "./quote-version.service";

let userId: string | undefined;
let clientId: string | undefined;
let quoteId: string | undefined;
let actor: AuthUser;

beforeEach(async () => {
  stored.clear();
  failingPuts.clear();
  forcedVersionNumbers.length = 0;
  renderHtmlToPdf.mockClear();
  renderHtmlToPdf.mockImplementation(async () => new Uint8Array([37, 80, 68, 70, 45]));

  const user = await platformDb.user.create({
    data: {
      name: "ZIntegTest Owner Versioni",
      email: `zinteg-ver-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
      memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.owner } },
    },
  });
  userId = user.id;
  actor = { id: user.id, role: Role.owner, isActive: true };

  const client = await prisma.client.create({
    data: { name: "ZIntegTest Cliente Versioni" },
  });
  clientId = client.id;

  const quote = await prisma.quote.create({
    data: {
      clientId: client.id,
      issuedByUserId: user.id,
      number: `ZINTEG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      issuerTaxRegime: "ordinario",
      title: "Portale clienti",
      templateId: QUOTE_TEMPLATE_STANDARD_V1,
      totalAmount: 1220,
      subtotalAmount: 1000,
      taxRate: 22,
      taxAmount: 220,
      lines: {
        create: [
          {
            position: 0,
            title: "Analisi",
            quantity: 1,
            unitPrice: 1000,
            lineTotal: 1000,
          },
        ],
      },
    },
  });
  quoteId = quote.id;
});

afterEach(async () => {
  if (quoteId) {
    await prisma.auditLog.deleteMany({ where: { entityId: quoteId } });
    await prisma.timelineEvent.deleteMany({ where: { entityId: quoteId } });
    // QuoteVersion e QuotePdf cadono con il preventivo (onDelete: Cascade).
    await prisma.quote.deleteMany({ where: { id: quoteId } });
  }
  if (clientId) await prisma.client.deleteMany({ where: { id: clientId } });
  if (userId) await platformDb.user.deleteMany({ where: { id: userId } });
  userId = clientId = quoteId = undefined;
});

describe("createQuoteVersion su database reale", () => {
  it("scrive versione e PDF, collegati fra loro", async () => {
    const { brandLogoUrl, brandLogoStorageKey, brandLogoMimeType, updatedById } = await getOrCreate();
    const storageKey = `org/${TEST_ORGANIZATION_ID}/settings/test-logo.png`;
    const logo = Buffer.from("logo fixture");
    stored.set(storageKey, logo);
    await setBrandLogo({
      brandLogoUrl: "/api/v1/settings/brand-logo",
      brandLogoStorageKey: storageKey,
      brandLogoMimeType: "image/png",
    }, actor.id);
    const result = await createQuoteVersion(actor, quoteId!).finally(() =>
      setBrandLogo({ brandLogoUrl, brandLogoStorageKey, brandLogoMimeType }, updatedById),
    );

    const versions = await prisma.quoteVersion.findMany({
      where: { quoteId: quoteId! },
      include: { pdf: true },
    });
    expect(versions).toHaveLength(1);
    expect(versions[0].versionNumber).toBe(1);
    expect(versions[0].pdf?.id).toBe(result.pdf.id);
    expect(versions[0].pdf?.storageKey).toBe(
      `org/${TEST_ORGANIZATION_ID}/quotes/${quoteId}/versions/1/document.pdf`,
    );
    expect(stored.has(`org/${TEST_ORGANIZATION_ID}/quotes/${quoteId}/versions/1/document.pdf`)).toBe(true);
    expect(stored.get(`org/${TEST_ORGANIZATION_ID}/quotes/${quoteId}/versions/1/brand-logo.png`)).toEqual(logo);
    expect(versions[0].assetManifest).toMatchObject({
      brandLogo: { copied: true },
    });
  });

  it.each([
    ["stampa fallita", () => renderHtmlToPdf.mockRejectedValueOnce(new Error("sidecar spento"))],
    ["archiviazione fallita", () => failingPuts.add(`org/${TEST_ORGANIZATION_ID}/quotes/${quoteId}/versions/1/document.pdf`)],
  ])(
    "%s: non resta nessuna versione, e il tentativo dopo riprende lo stesso numero",
    async (_caso, fail) => {
      fail();
      await expect(createQuoteVersion(actor, quoteId!)).rejects.toThrow();

      expect(await prisma.quoteVersion.count({ where: { quoteId: quoteId! } })).toBe(0);
      // Neanche i file della versione annullata.
      expect([...stored.keys()].filter((k) => k.startsWith(`org/${TEST_ORGANIZATION_ID}/quotes/${quoteId}/`))).toEqual([]);

      failingPuts.clear();
      const retry = await createQuoteVersion(actor, quoteId!);
      expect(retry.versionNumber).toBe(1);
      expect(await listQuoteVersions(actor, quoteId!)).toMatchObject([
        { versionNumber: 1, hasPdf: true },
      ]);
    },
  );

  it("versione rimasta senza PDF (nata prima dell'annullamento): la rigenerazione la completa", async () => {
    const { id } = await createQuoteVersion(actor, quoteId!);
    await prisma.quotePdf.deleteMany({ where: { quoteVersionId: id } });

    await regenerateVersionPdf(actor, quoteId!, id);

    expect(await listQuoteVersions(actor, quoteId!)).toMatchObject([
      { id, versionNumber: 1, hasPdf: true },
    ]);
  });

  it("numero già preso: l'unique del database ferma il doppione e la seconda riprova", async () => {
    await createQuoteVersion(actor, quoteId!);
    // La prossima generazione parte convinta che il numero libero sia ancora
    // l'1: è ciò che succede a due generazioni simultanee sotto READ COMMITTED.
    forcedVersionNumbers.push(1);

    const seconda = await createQuoteVersion(actor, quoteId!);

    expect(seconda.versionNumber).toBe(2);
    const numeri = (
      await prisma.quoteVersion.findMany({
        where: { quoteId: quoteId! },
        orderBy: { versionNumber: "asc" },
        select: { versionNumber: true },
      })
    ).map((v) => v.versionNumber);
    expect(numeri).toEqual([1, 2]);
  });
});
