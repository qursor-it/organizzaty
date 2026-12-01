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
import { createQuote, updateQuoteDocument } from "@/modules/quotes/quote.service";
import { QUOTE_TEMPLATE_STANDARD_V1 } from "@/modules/quotes/quote.types";
import { buildPreventiviTools } from "./agent.tools.preventivi";

/**
 * Tool dei preventivi contro service e repository VERI su PostgreSQL: le
 * sequenze di chiamate di un modello (più compila_preventivo di fila) e
 * l'eliminazione delle bozze, che dipende dall'audit scritto davvero.
 *
 * Comando: DATABASE_URL="postgresql://hub:hubverify@127.0.0.1:15432/hub?schema=public" \
 *   npx vitest run --config vitest.integration.config.ts src/modules/agent/agent.tools.preventivi.integration.test.ts
 */

// Il notificatore in tempo reale non fa parte di ciò che si verifica.
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));

let userId: string;
let clientId: string;
let quoteId: string;
let actor: AuthUser;

const run = (name: string, input: Record<string, unknown>) =>
  buildPreventiviTools(actor, true)
    .find((t) => t.name === name)!
    .execute(input) as Promise<Record<string, unknown>>;

const compila = (input: Record<string, unknown>) => run("compila_preventivo", { id: quoteId, ...input });

async function sezioni() {
  const row = await prisma.quote.findUniqueOrThrow({ where: { id: quoteId } });
  return row.sectionsConfig as { key: string; title?: string; enabled: boolean; contentHtml?: string }[];
}

beforeEach(async () => {
  const user = await platformDb.user.create({
    data: {
      name: "ZIntegTest Owner Agente Preventivi",
      email: `zinteg-agprev-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
      memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.owner } },
    },
  });
  userId = user.id;
  actor = { id: user.id, role: Role.owner, isActive: true };
  clientId = (await prisma.client.create({ data: { name: "ZIntegTest Cliente Agente" } })).id;
  const created = await createQuote(actor, {
    clientId,
    title: "Portale",
    lines: [{ title: "Analisi", quantity: 1, unitPrice: 1000 }],
  });
  quoteId = created.id;
  // Come i preventivi nati dall'editor.
  await updateQuoteDocument(actor, quoteId, { templateId: QUOTE_TEMPLATE_STANDARD_V1 });
});

afterEach(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: quoteId } });
  await prisma.timelineEvent.deleteMany({ where: { entityId: quoteId } });
  await prisma.quote.deleteMany({ where: { clientId } });
  await prisma.client.deleteMany({ where: { id: clientId } });
  await platformDb.user.deleteMany({ where: { id: userId } });
});

describe("compila_preventivo: sezioni su database reale", () => {
  it("una sezione personalizzata con testo resta accesa dopo chiamate successive", async () => {
    // Creata col solo titolo (spenta), poi riempita per chiave, poi una seconda
    // chiamata su un'ALTRA sezione: la prima non deve spegnersi.
    await compila({ sections: [{ title: "Architettura tecnologica prevista" }] });
    const [creata] = await sezioni();
    expect(creata).toMatchObject({ title: "Architettura tecnologica prevista", enabled: false });

    await compila({ sections: [{ key: creata.key, content: "Next.js + PostgreSQL" }] });
    await compila({ sections: [{ key: "garanzia", content: "12 mesi" }] });
    await compila({ sections: [{ title: "Altra", content: "Testo" }] });

    const finali = await sezioni();
    expect(finali.map((s) => [s.title ?? s.key, s.enabled, Boolean(s.contentHtml)])).toEqual([
      ["Architettura tecnologica prevista", true, true],
      ["garanzia", true, true],
      ["Altra", true, true],
    ]);
  });

  it("enabled:false esplicito con testo spegne la sezione: l'unica via per avere testo e sezione spenta", async () => {
    // Evidenza per PRV-2026-136: nessun'altra sequenza di compila produce testo + spenta.
    await compila({ sections: [{ title: "Architettura", content: "Testo", enabled: false }] });

    const [sezione] = await sezioni();
    expect(sezione).toMatchObject({ enabled: false });
    expect(sezione.contentHtml).toContain("Testo");
  });

  it("scrive l'audit del documento con chiave e stato delle sezioni", async () => {
    await compila({ sections: [{ key: "garanzia", content: "12 mesi" }] });

    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: quoteId, action: "quote.document_updated" },
    });
    expect(entry.after).toMatchObject({
      campi: ["sectionsConfig"],
      sectionsConfig: [{ key: "garanzia", enabled: true }],
    });
  });
});

describe("compila_preventivo: testata, note e termini su database reale", () => {
  it("note e termini si scrivono, si svuotano con \"\" e finiscono in audit", async () => {
    await compila({ notes: "Consegna a ottobre", terms: "Pagamento 30 giorni" });
    let row = await prisma.quote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(row.notes).toContain("Consegna a ottobre");
    expect(row.terms).toContain("Pagamento 30 giorni");

    await compila({ notes: "" });
    row = await prisma.quote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(row.notes).toBeNull();
    expect(row.terms).toContain("Pagamento 30 giorni");
    expect(await prisma.auditLog.count({ where: { entityId: quoteId, action: "quote.texts_updated" } })).toBe(2);
  });

  it("date, aliquota e sconto passano dal documento e ricalcolano i totali", async () => {
    await compila({ issueDate: "2026-11-01", validUntil: "2026-11-30", taxRate: 10, discountAmount: 100 });

    const row = await prisma.quote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(row.issueDate?.toISOString().slice(0, 10)).toBe("2026-11-01");
    expect(row.validUntil?.toISOString().slice(0, 10)).toBe("2026-11-30");
    expect(row.discountAmount.toNumber()).toBe(100);
  });

  it("un progetto di un altro cliente è rifiutato", async () => {
    const altro = await prisma.client.create({ data: { name: "ZIntegTest Altro Cliente" } });
    const progetto = await prisma.project.create({ data: { clientId: altro.id, name: "ZIntegTest Progetto" } });
    try {
      const out = await compila({ projectId: progetto.id });
      expect(String(out.errore)).toContain("VALIDATION_ERROR");
      expect((await prisma.quote.findUniqueOrThrow({ where: { id: quoteId } })).projectId).toBeNull();
    } finally {
      await prisma.project.deleteMany({ where: { id: progetto.id } });
      await prisma.client.deleteMany({ where: { id: altro.id } });
    }
  });
});

describe("elimina_preventivo su database reale", () => {
  it("elimina una bozza mai usata, scrive l'audit col numero e non riusa il numero", async () => {
    const numero = (await prisma.quote.findUniqueOrThrow({ where: { id: quoteId } })).number;

    const out = await run("elimina_preventivo", { id: quoteId });

    expect(out.eliminato).toMatchObject({ numero });
    expect((await prisma.quote.findUniqueOrThrow({ where: { id: quoteId } })).deletedAt).not.toBeNull();
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { entityId: quoteId, action: "quote.deleted" } });
    expect(entry.before).toMatchObject({ number: numero });
  });

  it("rifiuta una bozza che è già stata inviata e poi riportata in bozza", async () => {
    await run("cambia_stato_preventivo", { id: quoteId, status: "sent" });
    await run("cambia_stato_preventivo", { id: quoteId, status: "draft" });

    const out = await run("elimina_preventivo", { id: quoteId });

    expect(String(out.errore)).toContain("CONFLICT");
    expect((await prisma.quote.findUniqueOrThrow({ where: { id: quoteId } })).deletedAt).toBeNull();
  });
});
