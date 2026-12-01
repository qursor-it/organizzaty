import { describe, it, expect, vi, beforeEach } from "vitest";
import { DashboardView, QuoteStatus, Role } from "@/generated/prisma/client";
import { ConflictError, InvalidStateTransitionError, NotFoundError, PermissionDeniedError, ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

// Senza richiesta Next né ripiego, currentOrganizationId lancia: qui serve un'azienda.
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  currentOrganizationId: vi.fn(async () => "org-test"),
}));
vi.mock("./quote.repository");
vi.mock("@/modules/projects/project.service", () => ({ assertProjectOfClient: vi.fn() }));
vi.mock("@/modules/clients/client.repository");
vi.mock("@/modules/users/user.repository");
// Il risolutore dell'emittente legge l'identità aziendale da qui (modalità azienda).
vi.mock("@/modules/settings/settings.repository");
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
  hasAuditEntry: vi.fn(async () => false),
}));
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));
vi.mock("@/lib/pdf/quote-pdf", () => ({
  generateQuotePdf: vi.fn(() => Promise.resolve(new Uint8Array([1, 2, 3]))),
}));
const fakeProvider = {
  put: vi.fn(() => Promise.resolve()),
  get: vi.fn(() => Promise.resolve(Buffer.from("pdf"))),
  delete: vi.fn(() => Promise.resolve()),
  getUrl: vi.fn(() => null),
};
vi.mock("@/lib/storage", () => ({
  createStorageProvider: vi.fn(() => fakeProvider),
  generateStorageKey: vi.fn(() => "quote/abc.pdf"),
}));
vi.mock("@/modules/settings/settings.service", () => ({
  getSettings: vi.fn(),
  reserveQuoteNumber: vi.fn(() => Promise.resolve("PRV-2026-001")),
  getPublicBrand: vi.fn(() =>
    Promise.resolve({ name: "qursor", logoUrl: null, website: "qursor.it" }),
  ),
}));

import * as quoteRepo from "./quote.repository";
import { assertProjectOfClient } from "@/modules/projects/project.service";
import * as clientRepo from "@/modules/clients/client.repository";
import * as userRepo from "@/modules/users/user.repository";
import { getPublicBrand, getSettings } from "@/modules/settings/settings.service";
import * as settingsRepo from "@/modules/settings/settings.repository";
import { hasAuditEntry, writeAuditLog } from "@/modules/audit/audit.service";
import { generateQuotePdf } from "@/lib/pdf/quote-pdf";
import {
  archiveQuote,
  archiveQuoteClauseTemplate,
  createQuoteClauseTemplate,
  generateQuotePdfDocument,
  getQuotePdfDownload,
  changeQuoteStatus,
  createQuote,
  duplicateQuote,
  duplicateTitle,
  getQuote,
  getQuoteDocumentData,
  getQuotesInvoicedTotal,
  getQuotesToInvoiceTotal,
  getQuotesTotal,
  listQuoteClauseTemplates,
  listQuotes,
  QUOTE_TRANSITIONS,
  updateQuote,
  updateQuoteClauseTemplate,
  updateQuoteAttribution,
  updateQuoteDocument,
  updateQuoteTexts,
  deleteDraftQuote,
} from "./quote.service";
import { QUOTE_TEMPLATE_LEGACY, type QuoteWithLines } from "./quote.types";
import { updateQuoteDocumentSchema } from "./quote.schema";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const admin: AuthUser = { id: "a1", role: Role.admin, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
/**
 * Gestore dei preventivi senza il modulo clienti: è l'utente del finding F-05.
 * `clients` va scritto esplicitamente perché un member per default ce l'ha a
 * "read" (vedi DEFAULT_MODULE_ACCESS).
 */
const senzaClienti: AuthUser = {
  id: "m9",
  role: Role.member,
  isActive: true,
  moduleAccess: { quotes: "manage", clients: "none" },
};

function profile(regime: "forfettario" | "ordinario", rate = 0) {
  return {
    userId: "o1",
    taxRegime: regime,
    contributoPrevidenzialeRate: rate,
    displayName: "Mario Rossi",
    firstName: null,
    lastName: null,
    vatNumber: "IT123",
    taxCode: null,
    invoicePrefix: null,
    invoiceCurrentYear: null,
    invoiceNextSequence: 1,
    defaultMoneyAccountId: null,
    email: null,
    phone: null,
    website: null,
    pec: null,
    sdi: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    postalCode: null,
    province: null,
    country: "IT",
    iban: null,
    bankName: null,
    logoUrl: null,
    signatureUrl: null,
    signatureStorageKey: null,
    signatureMimeType: null,
    discordUserId: null,
    googleCalendarEmail: null,
    preferredTheme: null,
    defaultDashboard: DashboardView.data,
  };
}

const baseSettings = {
  quoteDefaultTaxRate: 22,
  quoteDefaultValidityDays: 30,
  marcaDaBolloAmount: 2,
  defaultCurrency: "EUR",
  brandName: "qursor",
  invoicingMode: "professionista",
};

const baseInput = {
  clientId: "c1",
  lines: [{ title: "Sviluppo", quantity: 2, unitPrice: 100 }],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSettings).mockResolvedValue(baseSettings as never);
  vi.mocked(settingsRepo.read).mockResolvedValue({
    companyTaxRegime: "ordinario",
    companyContributoPrevidenzialeRate: 0,
    companyDefaultMoneyAccountId: null,
    companyLegalName: null,
    companyVatNumber: null,
    companyTaxCode: null,
    companyAddressLine1: null,
    brandName: "qursor",
    brandEmail: null,
  } as never);
  vi.mocked(clientRepo.exists).mockResolvedValue(true);
  vi.mocked(quoteRepo.create).mockImplementation(
    async (data) => ({ id: "q1", ...data, lines: [], pdfs: [] }) as unknown as QuoteWithLines,
  );
});

describe("createQuote", () => {
  it("member non può creare", async () => {
    await expect(createQuote(member, baseInput)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("quantità <= 0 rifiutata", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    await expect(
      createQuote(owner, {
        clientId: "c1",
        lines: [{ title: "X", quantity: 0, unitPrice: 100 }],
      }),
    ).rejects.toThrow();
  });

  it("ordinario: calcola IVA e totale, assegna numero", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    await createQuote(owner, baseInput);
    const arg = vi.mocked(quoteRepo.create).mock.calls[0][0];
    expect(arg.subtotalAmount).toBe(200);
    expect(arg.taxAmount).toBe(44);
    expect(arg.totalAmount).toBe(244);
    expect(arg.number).toBe("PRV-2026-001");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "quote.created" }),
    );
  });

  it("forfettario: IVA a zero", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("forfettario"));
    await createQuote(owner, baseInput);
    const arg = vi.mocked(quoteRepo.create).mock.calls[0][0];
    expect(arg.taxAmount).toBe(0);
    expect(arg.totalAmount).toBe(200);
    expect(arg.issuerTaxRegime).toBe("forfettario");
  });

  it("scegliere il cliente richiede la lettura del modulo clienti", async () => {
    // F-05 dall'altra porta: associato un cliente qualsiasi, l'anagrafica si
    // leggerebbe comunque dal PDF della versione, che la contiene per design.
    await expect(createQuote(senzaClienti, baseInput)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(quoteRepo.create).not.toHaveBeenCalled();
    expect(clientRepo.exists).not.toHaveBeenCalled();
  });

  it("contributo previdenziale e marca da bollo non si applicano ai preventivi", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario", 4));
    await createQuote(owner, {
      ...baseInput,
      // Anche forzando questi campi nell'input, il preventivo non li deve considerare.
      contributoPrevidenzialeRate: 4,
      marcaDaBolloApplied: true,
      marcaDaBolloAmount: 2,
    } as typeof baseInput);
    const arg = vi.mocked(quoteRepo.create).mock.calls[0][0];
    expect(arg.contributoPrevidenzialeAmount).toBe(0);
    expect(arg.marcaDaBolloApplied).toBe(false);
    expect(arg.marcaDaBolloAmount).toBe(0);
    expect(arg.totalAmount).toBe(244);
  });
});

describe("createQuote: l'emittente fiscale segue la modalità", () => {
  it("professionista forfettario: IVA 0 dal profilo di chi emette", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("forfettario"));
    await createQuote(admin, baseInput);
    expect(vi.mocked(quoteRepo.create).mock.calls[0][0]).toMatchObject({
      issuerTaxRegime: "forfettario",
      taxRate: 0,
    });
  });

  it("azienda: regime dall'azienda anche se il profilo di chi firma è forfettario", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      ...baseSettings,
      invoicingMode: "azienda",
    } as never);
    vi.mocked(settingsRepo.read).mockResolvedValue({
      companyTaxRegime: "ordinario",
      companyContributoPrevidenzialeRate: 0,
    } as never);
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("forfettario"));
    await createQuote(admin, baseInput);
    expect(vi.mocked(quoteRepo.create).mock.calls[0][0]).toMatchObject({
      issuerTaxRegime: "ordinario",
      taxRate: 22,
    });
  });
});

describe("duplicateQuote", () => {
  // `as unknown as QuoteWithLines`: il cast evita di dover riscrivere ogni
  // campo di QuoteData che duplicateQuote non legge (viene ricalcolato).
  const sourceQuote = {
    id: "q1",
    clientId: "c1",
    projectId: "p1",
    issuedByUserId: "o1",
    number: "PRV-2025-050",
    title: "Sito web",
    status: QuoteStatus.accepted,
    issueDate: new Date("2025-06-01"),
    validUntil: new Date("2025-07-01"),
    currency: "EUR",
    discountAmount: 0,
    taxRate: 22,
    notes: "nota",
    terms: "termini",
    subtitle: "Sottotitolo",
    subject: "Oggetto",
    introHtml: "<p>intro</p>",
    timelineItems: [{ label: "Fase 1", period: "Giu 2025" }],
    sectionsConfig: [],
    templateId: "qursor-standard-v1",
    acceptedAt: new Date("2025-06-10"),
    rejectedAt: null,
    lines: [
      {
        id: "l1",
        position: 0,
        title: "Sviluppo",
        description: null,
        subtitle: null,
        deliverable: null,
        effortDays: null,
        descriptionHtml: null,
        quantity: 2,
        unitPrice: 100,
        taxRate: 22,
        discountAmount: 0,
        lineTotal: 200,
      },
    ],
    pdfs: [{ id: "pdf1", version: 1, fileName: "x.pdf", fileSize: 10, createdAt: new Date() }],
    clauses: [
      {
        id: "cl1",
        quoteId: "q1",
        position: 0,
        title: "Pagamento",
        bodyHtml: "<p>30gg</p>",
        sourceTemplateId: "tpl1",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
  } as unknown as QuoteWithLines;

  beforeEach(() => {
    vi.mocked(quoteRepo.createDuplicate).mockImplementation(
      async (data) => ({ id: "q2", pdfs: [], ...data }) as unknown as QuoteWithLines,
    );
  });

  it("member non può duplicare", async () => {
    await expect(duplicateQuote(member, "q1")).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("preventivo non trovato", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(null);
    await expect(duplicateQuote(owner, "q1")).rejects.toBeInstanceOf(NotFoundError);
  });

  // Regola esplicita: duplicare un preventivo accettato è permesso, perché la
  // copia non lo tocca — a differenza di updateQuote (v. "accepted quote
  // guard" sotto), che un member con manage NON può fare sull'accettato.
  it("un member con manage sui preventivi può duplicare un preventivo accettato", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    vi.mocked(quoteRepo.findById).mockResolvedValue(sourceQuote);
    const memberWithManage: AuthUser = {
      id: "m1",
      role: Role.member,
      isActive: true,
      moduleAccess: { quotes: "manage" as never },
    };
    await expect(duplicateQuote(memberWithManage, "q1")).resolves.toBeDefined();
  });

  it("copia cliente/progetto/documento/righe/clausole con un numero nuovo, senza stato né date dell'originale", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    vi.mocked(quoteRepo.findById).mockResolvedValue(sourceQuote);

    await duplicateQuote(owner, "q1");

    const arg = vi.mocked(quoteRepo.createDuplicate).mock.calls[0][0];
    // Numero nuovo (riserva di createQuote), non quello dell'originale.
    expect(arg.number).toBe("PRV-2026-001");
    expect(arg.clientId).toBe("c1");
    expect(arg.projectId).toBe("p1");
    expect(arg.title).toBe("Sito web (copia)");
    expect(arg.subtitle).toBe("Sottotitolo");
    expect(arg.subject).toBe("Oggetto");
    expect(arg.introHtml).toBe("<p>intro</p>");
    expect(arg.templateId).toBe("qursor-standard-v1");
    expect(arg.timelineItems).toEqual([{ label: "Fase 1", period: "Giu 2025" }]);
    expect(arg.clauses).toEqual([
      { position: 0, title: "Pagamento", bodyHtml: "<p>30gg</p>", sourceTemplateId: "tpl1" },
    ]);
    expect(arg.lines).toHaveLength(1);
    expect(arg.lines[0]).toMatchObject({
      title: "Sviluppo",
      quantity: 2,
      unitPrice: 100,
      lineTotal: 200,
    });
    // Data fresca: non è una fotocopia dello stato dell'originale.
    expect(arg.issueDate).not.toEqual(sourceQuote.issueDate);
    // Niente stato, data di accettazione/rifiuto, PDF né versioni: non sono
    // campi del payload di persistenza della copia.
    expect(arg).not.toHaveProperty("status");
    expect(arg).not.toHaveProperty("acceptedAt");
    expect(arg).not.toHaveProperty("rejectedAt");
    expect(arg).not.toHaveProperty("pdfs");

    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "quote.duplicated",
        entityId: "q2",
        after: expect.objectContaining({ sourceId: "q1" }),
      }),
    );
  });

  it("ricalcola i totali dalle righe, non li copia così come sono salvati", async () => {
    // L'emittente è diventato forfettario dopo la creazione dell'originale:
    // la copia deve avere IVA zero, anche se l'originale l'aveva al 22%.
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("forfettario"));
    vi.mocked(quoteRepo.findById).mockResolvedValue(sourceQuote);

    await duplicateQuote(owner, "q1");

    const arg = vi.mocked(quoteRepo.createDuplicate).mock.calls[0][0];
    expect(arg.taxAmount).toBe(0);
    expect(arg.totalAmount).toBe(200);
    expect(arg.issuerTaxRegime).toBe("forfettario");
  });
});

describe("duplicateTitle", () => {
  it.each([
    ["Sito web", "Sito web (copia)"],
    [null, null],
  ])("%s → %s", (title, expected) => {
    expect(duplicateTitle(title)).toBe(expected);
  });
});

describe("changeQuoteStatus", () => {
  it("cambia stato e scrive audit col numero del preventivo", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      number: "PRV-2026-001",
      status: QuoteStatus.draft,
    } as QuoteWithLines);
    vi.mocked(quoteRepo.changeStatus).mockResolvedValue({} as never);
    await changeQuoteStatus(owner, "q1", { status: "sent" });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "quote.status_changed",
        // Il numero, non l'id: nel registro "PRV-2026-001" si riconosce.
        before: { number: "PRV-2026-001", status: QuoteStatus.draft },
        after: { number: "PRV-2026-001", status: "sent" },
      }),
    );
  });

  it("invoiced è uno stato valido e non tocca acceptedAt/rejectedAt", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      status: QuoteStatus.accepted,
    } as QuoteWithLines);
    vi.mocked(quoteRepo.changeStatus).mockResolvedValue({} as never);
    await changeQuoteStatus(owner, "q1", { status: "invoiced" });
    expect(quoteRepo.changeStatus).toHaveBeenCalledWith(
      "q1",
      QuoteStatus.invoiced,
      {},
      owner.id,
      QuoteStatus.accepted,
    );
  });

  it("stesso stato: no-op consentito", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      status: QuoteStatus.sent,
    } as QuoteWithLines);
    vi.mocked(quoteRepo.changeStatus).mockResolvedValue({} as never);
    await expect(
      changeQuoteStatus(owner, "q1", { status: "sent" }),
    ).resolves.toBeDefined();
  });

  it("stato cambiato da un altro utente nel frattempo → Conflict (repository count 0)", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      status: QuoteStatus.draft,
    } as QuoteWithLines);
    vi.mocked(quoteRepo.changeStatus).mockRejectedValue(
      new ConflictError("Stato cambiato da un altro utente, ricarica la pagina"),
    );
    await expect(
      changeQuoteStatus(owner, "q1", { status: "sent" }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  // La regola di business è la MAPPA: la si fissa con l'atteso scritto a
  // mano. (La vecchia matrice N×N derivava l'atteso dalla stessa costante
  // sotto test: una modifica sbagliata alla mappa passava inosservata.)
  it("la mappa delle transizioni è quella concordata (snapshot)", () => {
    expect(QUOTE_TRANSITIONS).toEqual({
      draft: ["sent", "accepted", "cancelled"],
      sent: ["draft", "accepted", "rejected", "expired", "cancelled"],
      accepted: ["sent", "invoiced", "cancelled"],
      invoiced: ["accepted"],
      rejected: ["draft", "sent"],
      expired: ["draft", "sent"],
      cancelled: ["draft"],
    });
  });

  // Che il service CONSULTI la mappa lo dimostrano pochi campioni nei due
  // versi; la matrice completa la protegge lo snapshot qui sopra.
  it.each([
    ["draft", "sent", "ammessa"],
    ["invoiced", "accepted", "ammessa"], // il ritorno manuale dal fatturato
    ["rejected", "accepted", "vietata"], // il rifiutato deve ripassare da draft/sent
    ["invoiced", "sent", "vietata"],
    ["cancelled", "accepted", "vietata"],
  ] as const)("da %s a %s: %s", async (from, to, esito) => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      status: from,
    } as QuoteWithLines);
    vi.mocked(quoteRepo.changeStatus).mockResolvedValue({} as never);
    const promise = changeQuoteStatus(owner, "q1", { status: to });
    if (esito === "ammessa") {
      await expect(promise).resolves.toBeDefined();
    } else {
      await expect(promise).rejects.toBeInstanceOf(InvalidStateTransitionError);
    }
  });
});

describe("updateQuote", () => {
  const legacy = {
    id: "q1", clientId: "c1", issuedByUserId: "exm", templateId: QUOTE_TEMPLATE_LEGACY,
    issueDate: new Date("2026-01-01"), validUntil: new Date("2026-02-01"),
  } as QuoteWithLines;

  it("cambio di emittente verso un utente fuori dall'azienda: rifiutato", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(legacy);
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    await expect(updateQuote(owner, "q1", { ...baseInput, issuedByUserId: "altro" })).rejects.toThrow("scegline un altro");
  });

  it("cambio di emittente da un ex membro verso un membro attivo: accettato", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(legacy);
    vi.mocked(userRepo.findById).mockResolvedValue({ id: "o1", name: "Attivo" } as never);
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    vi.mocked(quoteRepo.replaceLinesAndUpdate).mockResolvedValue({} as QuoteWithLines);
    await updateQuote(owner, "q1", { ...baseInput, issuedByUserId: "o1" });
    expect(quoteRepo.replaceLinesAndUpdate).toHaveBeenCalledWith(
      "q1", expect.objectContaining({ issuedByUserId: "o1" }), owner.id, undefined,
    );
  });

  it("persiste il nuovo clientId quando cambia in modifica", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      clientId: "c1",
      issuedByUserId: "o1",
      templateId: QUOTE_TEMPLATE_LEGACY,
      issueDate: new Date("2026-01-01"),
      validUntil: new Date("2026-02-01"),
    } as QuoteWithLines);
    vi.mocked(quoteRepo.replaceLinesAndUpdate).mockResolvedValue({} as QuoteWithLines);

    await updateQuote(owner, "q1", { ...baseInput, clientId: "c2" });

    expect(clientRepo.exists).toHaveBeenCalledWith("c2");
    expect(quoteRepo.replaceLinesAndUpdate).toHaveBeenCalledWith(
      "q1",
      expect.objectContaining({ clientId: "c2" }),
      owner.id,
      undefined,
    );
  });

  it("rifiuta il nuovo cliente se non esiste", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      clientId: "c1",
      issuedByUserId: "o1",
      templateId: QUOTE_TEMPLATE_LEGACY,
    } as QuoteWithLines);
    vi.mocked(clientRepo.exists).mockResolvedValue(false);

    await expect(
      updateQuote(owner, "q1", { ...baseInput, clientId: "c2" }),
    ).rejects.toThrow();
    expect(quoteRepo.replaceLinesAndUpdate).not.toHaveBeenCalled();
  });

  it("cambiare cliente richiede la lettura del modulo clienti", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      clientId: "c1",
      issuedByUserId: "o1",
      templateId: QUOTE_TEMPLATE_LEGACY,
    } as QuoteWithLines);

    await expect(
      updateQuote(senzaClienti, "q1", { ...baseInput, clientId: "c2" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(quoteRepo.replaceLinesAndUpdate).not.toHaveBeenCalled();
    expect(clientRepo.exists).not.toHaveBeenCalled();
  });

  it("senza i clienti il preventivo si salva comunque, col cliente che ha già", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      clientId: "c1",
      issuedByUserId: "o1",
      templateId: QUOTE_TEMPLATE_LEGACY,
      issueDate: new Date("2026-01-01"),
      validUntil: new Date("2026-02-01"),
    } as QuoteWithLines);
    vi.mocked(quoteRepo.replaceLinesAndUpdate).mockResolvedValue({} as QuoteWithLines);

    // `baseInput` porta lo stesso clientId che il preventivo ha già: il form
    // classico lo rimanda a ogni salvataggio, e non è un'assegnazione nuova.
    await expect(updateQuote(senzaClienti, "q1", baseInput)).resolves.toBeDefined();
    expect(quoteRepo.replaceLinesAndUpdate).toHaveBeenCalledWith(
      "q1",
      expect.objectContaining({ clientId: "c1" }),
      senzaClienti.id,
      undefined,
    );
  });

  it("inoltra expectedUpdatedAt al repository (concorrenza ottimistica)", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      clientId: "c1",
      issuedByUserId: "o1",
      templateId: QUOTE_TEMPLATE_LEGACY,
      issueDate: new Date("2026-01-01"),
      validUntil: new Date("2026-02-01"),
    } as QuoteWithLines);
    vi.mocked(quoteRepo.replaceLinesAndUpdate).mockResolvedValue({} as QuoteWithLines);
    const token = new Date("2026-01-01T10:00:00.000Z");

    await updateQuote(owner, "q1", { ...baseInput, expectedUpdatedAt: token.toISOString() });

    expect(quoteRepo.replaceLinesAndUpdate).toHaveBeenCalledWith(
      "q1",
      expect.anything(),
      owner.id,
      token,
    );
  });

  it("token di concorrenza ormai vecchio (repo in Conflict) → ConflictError", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      clientId: "c1",
      issuedByUserId: "o1",
      templateId: QUOTE_TEMPLATE_LEGACY,
    } as QuoteWithLines);
    vi.mocked(quoteRepo.replaceLinesAndUpdate).mockRejectedValueOnce(
      new ConflictError("Preventivo modificato da un altro utente: ricarica la pagina"),
    );

    await expect(
      updateQuote(owner, "q1", { ...baseInput, expectedUpdatedAt: new Date().toISOString() }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
  it("un documento dell'editor non passa dal form classico (ne cancellerebbe le fasi)", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      clientId: "c1",
      issuedByUserId: "o1",
      templateId: "qursor-standard-v1",
    } as QuoteWithLines);

    await expect(updateQuote(owner, "q1", baseInput)).rejects.toBeInstanceOf(ValidationError);
    expect(quoteRepo.replaceLinesAndUpdate).not.toHaveBeenCalled();
  });
});

describe("updateQuoteDocument", () => {
  const TOKEN_FRESCO = new Date("2026-02-02T10:00:00.000Z");

  function documento(over: Partial<QuoteWithLines> = {}): QuoteWithLines {
    return {
      id: "q1",
      clientId: "c1",
      issuedByUserId: "o1",
      status: QuoteStatus.draft,
      discountAmount: 0,
      lines: [],
      clauses: [],
      updatedAt: new Date("2026-01-01T10:00:00.000Z"),
      ...over,
    } as QuoteWithLines;
  }

  beforeEach(() => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    vi.mocked(quoteRepo.findById).mockResolvedValue(documento());
    vi.mocked(quoteRepo.updateDocument).mockImplementation(
      async (_id, data) =>
        ({ ...documento(), ...data, updatedAt: TOKEN_FRESCO }) as unknown as QuoteWithLines,
    );
  });

  it("member senza gestione non può salvare il documento", async () => {
    await expect(
      updateQuoteDocument(member, "q1", { title: "Nuovo" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("preventivo accettato: un member con permesso di gestione non lo modifica", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(
      documento({ status: QuoteStatus.accepted }),
    );
    const gestore: AuthUser = {
      id: "m9", role: Role.member, isActive: true, moduleAccess: { quotes: "manage" },
    };
    await expect(
      updateQuoteDocument(gestore, "q1", { title: "Nuovo" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("una bozza può restare senza fasi", async () => {
    await updateQuoteDocument(owner, "q1", { lines: [] });
    expect(quoteRepo.updateDocument).toHaveBeenCalledWith(
      "q1",
      expect.objectContaining({ lines: [], subtotalAmount: 0, totalAmount: 0 }),
      owner.id,
      undefined,
    );
  });

  it("ricalcola i totali quando arrivano le fasi", async () => {
    await updateQuoteDocument(owner, "q1", {
      lines: [{ title: "Sviluppo", quantity: 2, unitPrice: 100 }],
    });
    const arg = vi.mocked(quoteRepo.updateDocument).mock.calls[0][1];
    expect(arg.subtotalAmount).toBe(200);
    expect(arg.taxAmount).toBe(44);
    expect(arg.totalAmount).toBe(244);
  });

  it("un campo svuotato dall'editor viene azzerato sul DB, non ignorato", async () => {
    await updateQuoteDocument(owner, "q1", {
      subtitle: "",
      introHtml: "",
      validUntil: "",
    });
    expect(quoteRepo.updateDocument).toHaveBeenCalledWith(
      "q1",
      expect.objectContaining({ subtitle: null, introHtml: null, validUntil: null }),
      owner.id,
      undefined,
    );
  });

  it("una sezione personalizzata ancora vuota conserva il titolo", async () => {
    await updateQuoteDocument(owner, "q1", {
      sectionsConfig: [
        { key: "custom-abc", title: "Tecnologie", enabled: true, position: 0, contentHtml: "" },
      ],
    });
    const arg = vi.mocked(quoteRepo.updateDocument).mock.calls[0][1];
    expect(arg.sectionsConfig).toEqual([
      { key: "custom-abc", title: "Tecnologie", enabled: true, position: 0 },
    ]);
  });

  it.each([
    ["sezione personalizzata", [{ key: "custom-abc", enabled: true, position: 0 }], true],
    ["chiave sconosciuta", [{ key: "altro", enabled: true, position: 0 }], false],
    [
      "chiave duplicata",
      [
        { key: "custom-abc", enabled: true, position: 0 },
        { key: "custom-abc", enabled: false, position: 1 },
      ],
      false,
    ],
  ])("schema delle sezioni: %s", (_caso, sectionsConfig, valido) => {
    expect(updateQuoteDocumentSchema.safeParse({ sectionsConfig }).success).toBe(valido);
  });

  it("autosave delle sole fasi conserva l'aliquota personalizzata del preventivo", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(documento({ taxRate: 10 }));
    await updateQuoteDocument(owner, "q1", {
      lines: [{ title: "Sviluppo", quantity: 2, unitPrice: 100 }],
    });
    const arg = vi.mocked(quoteRepo.updateDocument).mock.calls[0][1];
    expect(arg.taxRate).toBe(10);
    expect(arg.taxAmount).toBe(20);
    expect(arg.totalAmount).toBe(220);
  });

  it("descriptionHtml genera la descrizione in testo semplice per fattura e PDF legacy", async () => {
    await updateQuoteDocument(owner, "q1", {
      lines: [
        {
          title: "Sviluppo",
          quantity: 1,
          unitPrice: 100,
          descriptionHtml: "<p>Prima riga</p><p>Seconda</p>",
        },
      ],
    });
    const riga = vi.mocked(quoteRepo.updateDocument).mock.calls[0][1].lines![0];
    expect(riga.description).toBe("Prima riga\nSeconda");
  });

  it("l'HTML in arrivo è sanitizzato prima di essere scritto", async () => {
    await updateQuoteDocument(owner, "q1", {
      introHtml: "<p>Ciao</p><script>alert(1)</script>",
    });
    const arg = vi.mocked(quoteRepo.updateDocument).mock.calls[0][1];
    expect(arg.introHtml).toBe("<p>Ciao</p>");
  });

  it("cambiare cliente richiede la lettura del modulo clienti", async () => {
    await expect(
      updateQuoteDocument(senzaClienti, "q1", { clientId: "c2" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(quoteRepo.updateDocument).not.toHaveBeenCalled();
    // Nemmeno l'esistenza dell'id viene sondata: chi non legge i clienti non
    // scopre da qui quali ci sono.
    expect(clientRepo.exists).not.toHaveBeenCalled();
  });

  it("senza i clienti il documento si salva comunque, col cliente che ha già", async () => {
    await expect(
      updateQuoteDocument(senzaClienti, "q1", { clientId: "c1", title: "Nuovo" }),
    ).resolves.toBeDefined();
    expect(quoteRepo.updateDocument).toHaveBeenCalledWith(
      "q1",
      expect.objectContaining({ clientId: "c1", title: "Nuovo" }),
      senzaClienti.id,
      undefined,
    );
  });

  it("non scrive audit: il salvataggio è continuo, la traccia del contenuto sono le versioni", async () => {
    await updateQuoteDocument(owner, "q1", { title: "Nuovo" });
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("restituisce l'updatedAt aggiornato (token di concorrenza ottimistica)", async () => {
    const updated = await updateQuoteDocument(owner, "q1", { title: "Nuovo" });
    expect(updated.updatedAt).toEqual(TOKEN_FRESCO);
  });
});

describe("libreria clausole (QuoteClauseTemplate)", () => {
  const template = {
    id: "t1",
    title: "Garanzia",
    bodyHtml: "<p>Testo</p>",
    position: 0,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  };

  beforeEach(() => {
    vi.mocked(quoteRepo.findClauseTemplateById).mockResolvedValue(template);
    vi.mocked(quoteRepo.createClauseTemplate).mockResolvedValue(template);
    vi.mocked(quoteRepo.updateClauseTemplate).mockResolvedValue(template);
    vi.mocked(quoteRepo.softDeleteClauseTemplate).mockResolvedValue(template);
  });

  it("chi non legge i preventivi non vede la libreria", async () => {
    const senzaAccesso: AuthUser = {
      id: "m9", role: Role.member, isActive: true, moduleAccess: { quotes: "none" },
    };
    await expect(listQuoteClauseTemplates(senzaAccesso)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("member non può creare una clausola di libreria", async () => {
    await expect(
      createQuoteClauseTemplate(member, { title: "X", bodyHtml: "<p>x</p>" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  // Il contenuto della libreria finisce nei documenti inviati ai clienti:
  // ogni modifica deve lasciare riga nel registro.
  it.each([
    ["quote_clause_template.created", () =>
      createQuoteClauseTemplate(owner, { title: "X", bodyHtml: "<p>x</p>" })],
    ["quote_clause_template.updated", () =>
      updateQuoteClauseTemplate(owner, "t1", { title: "Y" })],
    ["quote_clause_template.deleted", () => archiveQuoteClauseTemplate(owner, "t1")],
  ] as const)("%s finisce in audit", async (action, esegui) => {
    await esegui();
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action, entityType: "QuoteClauseTemplate" }),
    );
  });
});

describe("getQuotesToInvoiceTotal", () => {
  it("somma solo gli accettati, ignorando il filtro stato passato", async () => {
    vi.mocked(quoteRepo.sumAcceptedAmount).mockResolvedValue(500);
    const total = await getQuotesToInvoiceTotal(owner, {
      status: QuoteStatus.sent,
      search: "acme",
      clientId: "c1",
    });
    expect(total).toBe(500);
    expect(quoteRepo.sumAcceptedAmount).toHaveBeenCalledWith({
      search: "acme",
      clientId: "c1",
    });
  });

  it("member non attivo non può leggerlo", async () => {
    const inactive: AuthUser = { id: "i1", role: Role.member, isActive: false };
    await expect(getQuotesToInvoiceTotal(inactive, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});

describe("getQuotesInvoicedTotal", () => {
  it("somma i preventivi fatturati", async () => {
    vi.mocked(quoteRepo.sumInvoicedAmount).mockResolvedValue(800);
    const total = await getQuotesInvoicedTotal(owner, {
      search: "acme",
      clientId: "c1",
    });
    expect(total).toBe(800);
    expect(quoteRepo.sumInvoicedAmount).toHaveBeenCalledWith({
      search: "acme",
      clientId: "c1",
    });
  });
});

describe("getQuotesTotal", () => {
  it("utente non attivo non può vedere il totale", async () => {
    const inactive: AuthUser = { id: "i1", role: Role.member, isActive: false };
    await expect(getQuotesTotal(inactive, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("somma il totale rispettando i filtri passati", async () => {
    vi.mocked(quoteRepo.sumTotalAmount).mockResolvedValue(1234.5);
    const total = await getQuotesTotal(owner, { status: QuoteStatus.sent });
    expect(total).toBe(1234.5);
    expect(quoteRepo.sumTotalAmount).toHaveBeenCalledWith(
      expect.objectContaining({ status: QuoteStatus.sent }),
    );
  });
});

// --- getQuote ---
describe("getQuote", () => {
  it("member non attivo non può leggere", async () => {
    const inactive: AuthUser = { id: "i1", role: Role.member, isActive: false };
    await expect(getQuote(inactive, "q1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("preventivo inesistente → NotFoundError", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(null);
    await expect(getQuote(owner, "missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("owner ottiene il preventivo", async () => {
    const q = { id: "q1", status: QuoteStatus.draft, lines: [], pdfs: [] } as unknown as QuoteWithLines;
    vi.mocked(quoteRepo.findById).mockResolvedValue(q);
    const result = await getQuote(owner, "q1");
    expect(result.id).toBe("q1");
  });
});

// --- getQuoteDocumentData (editor + renderer) ---
describe("getQuoteDocumentData", () => {
  beforeEach(() => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      clientId: "c1",
      status: QuoteStatus.draft,
      lines: [],
      pdfs: [],
      clauses: [],
    } as unknown as QuoteWithLines);
  });

  it("richiede il permesso di lettura sul modulo", async () => {
    const inactive: AuthUser = { id: "i1", role: Role.member, isActive: false };
    await expect(getQuoteDocumentData(inactive, "q1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("preventivo inesistente → NotFoundError", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(null);
    await expect(getQuoteDocumentData(owner, "missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("restituisce documento, anagrafica cliente e brand", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue({
      id: "c1",
      name: "Acme SRL",
      vatNumber: "IT01234567890",
      taxCode: null,
      addressLine1: "Via Roma 1",
      addressLine2: null,
      city: "Milano",
      postalCode: "20100",
      province: "MI",
      country: "IT",
    } as unknown as Awaited<ReturnType<typeof clientRepo.findById>>);

    const data = await getQuoteDocumentData(owner, "q1");
    expect(data.quote.id).toBe("q1");
    expect(data.client?.name).toBe("Acme SRL");
    // Brand senza logo in impostazioni: nessun logo di ripiego.
    expect(data.brand).toEqual({
      name: "qursor",
      logoUrl: null,
      website: "qursor.it",
    });
  });

  it("logo configurato in impostazioni: e' quello del documento", async () => {
    // Precedenza in testata: `brandLogoUrl` (ora popolato dal caricamento nella
    // pagina Impostazioni) e solo dopo il marchio incluso nel bundle.
    vi.mocked(clientRepo.findById).mockResolvedValue({
      id: "c1",
      name: "Acme SRL",
    } as unknown as Awaited<ReturnType<typeof clientRepo.findById>>);
    vi.mocked(getPublicBrand).mockResolvedValueOnce({
      name: "qursor",
      logoUrl: "/api/v1/settings/brand-logo?v=abc",
      website: "qursor.it",
    });

    const data = await getQuoteDocumentData(owner, "q1");
    expect(data.brand.logoUrl).toBe("/api/v1/settings/brand-logo?v=abc");
  });

  it("logo del cliente risolto in URL di anteprima", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue({
      id: "c1",
      name: "Acme SRL",
    } as unknown as Awaited<ReturnType<typeof clientRepo.findById>>);
    vi.mocked(clientRepo.findLogoAttachment).mockResolvedValue({
      id: "att1",
      mimeType: "image/png",
    });

    const data = await getQuoteDocumentData(owner, "q1");
    expect(data.client?.logoUrl).toBe("/api/v1/attachments/att1/preview");
  });

  it("cliente senza logo: nessuna immagine nel blocco cliente", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue({
      id: "c1",
      name: "Acme SRL",
    } as unknown as Awaited<ReturnType<typeof clientRepo.findById>>);
    vi.mocked(clientRepo.findLogoAttachment).mockResolvedValue(null);

    const data = await getQuoteDocumentData(owner, "q1");
    expect(data.client?.logoUrl).toBeNull();
  });

  it("cliente archiviato: il documento si apre comunque, senza intestazione", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(null);
    const data = await getQuoteDocumentData(owner, "q1");
    expect(data.client).toBeNull();
  });

  // F-05: l'anagrafica fiscale è del modulo clienti, non del preventivo.
  const anagrafica = {
    id: "c1",
    name: "Acme SRL",
    vatNumber: "IT01234567890",
    taxCode: "RSSMRA80A01H501U",
    addressLine1: "Via Roma 1",
    addressLine2: "Scala B",
    city: "Milano",
    postalCode: "20100",
    province: "MI",
    country: "IT",
  } as unknown as Awaited<ReturnType<typeof clientRepo.findById>>;

  it("senza il permesso clienti l'anagrafica è redatta: resta il solo nome", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(anagrafica);
    const data = await getQuoteDocumentData(senzaClienti, "q1");
    // Nessun errore e stessa forma del payload: l'editor resta usabile.
    expect(data.client).toEqual({
      id: "c1",
      name: "Acme SRL",
      logoUrl: null,
      vatNumber: null,
      taxCode: null,
      addressLine1: null,
      addressLine2: null,
      city: null,
      postalCode: null,
      province: null,
      country: null,
    });
    // Il logo non si legge nemmeno: è un dato del cliente.
    expect(clientRepo.findLogoAttachment).not.toHaveBeenCalled();
  });

  it("con il permesso clienti l'anagrafica esce intera", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(anagrafica);
    const conClienti: AuthUser = {
      id: "m8",
      role: Role.member,
      isActive: true,
      moduleAccess: { quotes: "read", clients: "read" },
    };

    const data = await getQuoteDocumentData(conClienti, "q1");
    expect(data.client).toMatchObject({
      vatNumber: "IT01234567890",
      taxCode: "RSSMRA80A01H501U",
      addressLine1: "Via Roma 1",
      city: "Milano",
    });
  });
});

// --- listQuotes ---
describe("listQuotes", () => {
  it("member non attivo non può listare", async () => {
    const inactive: AuthUser = { id: "i1", role: Role.member, isActive: false };
    await expect(listQuotes(inactive, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("owner ottiene la lista paginata", async () => {
    vi.mocked(quoteRepo.list).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
    const result = await listQuotes(owner, {});
    expect(result.total).toBe(0);
  });
});

// --- archiveQuote ---
describe("archiveQuote", () => {
  it("member non può archiviare", async () => {
    await expect(archiveQuote(member, "q1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("preventivo inesistente → NotFoundError", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(null);
    await expect(archiveQuote(owner, "missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("owner archivia con successo", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      status: QuoteStatus.draft,
    } as QuoteWithLines);
    vi.mocked(quoteRepo.softDelete).mockResolvedValue(undefined as never);
    await expect(archiveQuote(owner, "q1")).resolves.toBeUndefined();
  });
});

// --- assertCanModifyAcceptedQuote (via updateQuote) ---
describe("updateQuote — accepted quote guard", () => {
  it("member non può modificare un preventivo accettato", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      clientId: "c1",
      issuedByUserId: "o1",
      templateId: QUOTE_TEMPLATE_LEGACY,
      status: QuoteStatus.accepted,
    } as QuoteWithLines);
    const memberWithManage: AuthUser = {
      id: "m1",
      role: Role.member,
      isActive: true,
      moduleAccess: { quotes: "manage" as never },
    };
    await expect(
      updateQuote(memberWithManage, "q1", baseInput),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("admin può modificare un preventivo accettato", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      clientId: "c1",
      issuedByUserId: "o1",
      templateId: QUOTE_TEMPLATE_LEGACY,
      issueDate: new Date("2026-01-01"),
      validUntil: new Date("2026-02-01"),
      status: QuoteStatus.accepted,
    } as QuoteWithLines);
    vi.mocked(quoteRepo.replaceLinesAndUpdate).mockResolvedValue({} as QuoteWithLines);
    await expect(
      updateQuote(admin, "q1", baseInput),
    ).resolves.toBeDefined();
  });
});

describe("createQuote: emittente e creatore", () => {
  it("un emittente fuori dall'azienda è rifiutato prima di riservare il numero", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    await expect(
      createQuote(owner, { ...baseInput, issuedByUserId: "fuori" }),
    ).rejects.toThrow("scegline un altro");
    expect(quoteRepo.create).not.toHaveBeenCalled();
  });

  it("il creatore nominato finisce nel repository al posto di chi crea", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue({ id: "u2" } as never);
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    await createQuote(owner, { ...baseInput, createdById: "u2" });
    expect(quoteRepo.create).toHaveBeenCalledWith(expect.anything(), owner.id, "u2");
  });
});

describe("updateQuoteAttribution", () => {
  const esistente = {
    id: "q1",
    clientId: "c1",
    issuedByUserId: "vecchio",
    createdById: "svc",
    status: QuoteStatus.draft,
    taxRate: 22,
    discountAmount: 0,
    lines: [
      {
        id: "l1", title: "Sviluppo", quantity: 2, unitPrice: 100, taxRate: 0, discountAmount: 0,
        description: null, subtitle: null, deliverable: null, effortDays: null, descriptionHtml: null,
      },
    ],
  } as unknown as QuoteWithLines;

  beforeEach(() => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(esistente);
    vi.mocked(userRepo.findById).mockResolvedValue({ id: "nuovo" } as never);
    vi.mocked(quoteRepo.updateAttribution).mockImplementation(
      async (_id, data) =>
        ({ ...esistente, issuedByUserId: data.issuedByUserId ?? "vecchio", createdById: data.createdById ?? "svc" }) as QuoteWithLines,
    );
  });

  it("nuovo emittente forfettario: regime e totali ricalcolati dalle righe esistenti", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("forfettario"));
    await updateQuoteAttribution(owner, "q1", { issuedByUserId: "nuovo" });
    expect(quoteRepo.updateAttribution).toHaveBeenCalledWith(
      "q1",
      expect.objectContaining({
        issuedByUserId: "nuovo",
        fiscal: expect.objectContaining({ issuerTaxRegime: "forfettario", taxAmount: 0, totalAmount: 200 }),
      }),
      owner.id,
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "quote.attribution_changed",
        before: { issuedByUserId: "vecchio", createdById: "svc" },
        after: { issuedByUserId: "nuovo", createdById: "svc" },
      }),
    );
  });

  it("solo il creatore: nessun ricalcolo fiscale", async () => {
    await updateQuoteAttribution(owner, "q1", { createdById: "nuovo" });
    expect(quoteRepo.updateAttribution).toHaveBeenCalledWith("q1", { createdById: "nuovo" }, owner.id);
  });

  it("un utente fuori dall'azienda è rifiutato", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    await expect(
      updateQuoteAttribution(owner, "q1", { createdById: "fuori" }),
    ).rejects.toThrow("scegline un altro");
    expect(quoteRepo.updateAttribution).not.toHaveBeenCalled();
  });

  it("senza nessun campo l'input è invalido", async () => {
    await expect(updateQuoteAttribution(owner, "q1", {})).rejects.toThrow();
  });

  it("un member con manage non tocca un preventivo accettato", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({ ...esistente, status: QuoteStatus.accepted } as QuoteWithLines);
    const gestore: AuthUser = { id: "m1", role: Role.member, isActive: true, moduleAccess: { quotes: "manage" as never } };
    await expect(
      updateQuoteAttribution(gestore, "q1", { createdById: "nuovo" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});


/** Member con `quotes: manage`: gestisce i preventivi ma non intesta ad altri. */
const gestore: AuthUser = { id: "m1", role: Role.member, isActive: true, moduleAccess: { quotes: "manage" as never } };
const connettore: AuthUser = { ...gestore, id: "svc1", isServiceAccount: true };

describe("attribuzione: chi può intestare a un altro", () => {
  beforeEach(() => {
    vi.mocked(userRepo.findById).mockResolvedValue({ id: "u2" } as never);
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
  });

  it.each([
    ["owner", owner, true],
    ["admin", admin, true],
    ["account di servizio", connettore, true],
    ["member con manage", gestore, false],
  ])("createQuote, emittente altrui: %s", async (_chi, actor, ammesso) => {
    const esito = createQuote(actor, { ...baseInput, issuedByUserId: "u2", createdById: "u2" });
    if (ammesso) await expect(esito).resolves.toBeDefined();
    else await expect(esito).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("un member con manage può intestare il preventivo a sé", async () => {
    await expect(
      createQuote(gestore, { ...baseInput, issuedByUserId: gestore.id, createdById: gestore.id }),
    ).resolves.toBeDefined();
  });

  it("updateQuoteAttribution: il member non assegna ad altri, né il creatore né l'emittente", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1", status: QuoteStatus.draft, issuedByUserId: "vecchio", createdById: "svc", taxRate: 22, discountAmount: 0, lines: [],
    } as unknown as QuoteWithLines);

    await expect(updateQuoteAttribution(gestore, "q1", { createdById: "u2" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(updateQuoteAttribution(gestore, "q1", { issuedByUserId: "u2" })).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(quoteRepo.updateAttribution).not.toHaveBeenCalled();
  });
});

describe("updateQuoteAttribution: IVA al cambio di regime", () => {
  const base = {
    id: "q1", clientId: "c1", status: QuoteStatus.draft, createdById: "svc", discountAmount: 0,
    lines: [
      {
        id: "l1", title: "Sviluppo", quantity: 1, unitPrice: 100, taxRate: 0, discountAmount: 0,
        description: null, subtitle: null, deliverable: null, effortDays: null, descriptionHtml: null,
      },
    ],
  };
  const fiscale = () =>
    vi.mocked(quoteRepo.updateAttribution).mock.calls[0][1].fiscal as { taxRate: number; taxAmount: number };

  beforeEach(() => {
    vi.mocked(userRepo.findById).mockResolvedValue({ id: "nuovo" } as never);
    vi.mocked(quoteRepo.updateAttribution).mockResolvedValue({} as QuoteWithLines);
  });

  it.each([
    ["da forfettario a ordinario: l'aliquota torna al default delle impostazioni", "forfettario", 0, "ordinario", 22],
    ["da ordinario a forfettario: IVA a 0", "ordinario", 10, "forfettario", 0],
    ["da ordinario a ordinario: l'aliquota scelta resta", "ordinario", 10, "ordinario", 10],
  ] as const)("%s", async (_caso, vecchio, aliquota, nuovo, attesa) => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      ...base, issuedByUserId: "vecchio", issuerTaxRegime: vecchio, taxRate: aliquota,
    } as unknown as QuoteWithLines);
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile(nuovo));

    await updateQuoteAttribution(owner, "q1", { issuedByUserId: "nuovo" });

    expect(fiscale().taxRate).toBe(attesa);
  });
});

describe("updateQuoteTexts", () => {
  const esistente = { id: "q1", number: "PRV-1", status: QuoteStatus.draft, notes: "<p>vecchie</p>", terms: "<p>t</p>" } as unknown as QuoteWithLines;

  beforeEach(() => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(esistente);
    vi.mocked(quoteRepo.updateTexts).mockResolvedValue({ ...esistente, notes: null } as QuoteWithLines);
  });

  it("\"\" svuota il campo (null) e lascia stare quello non passato; finisce in audit", async () => {
    await updateQuoteTexts(owner, "q1", { notes: "" });

    expect(quoteRepo.updateTexts).toHaveBeenCalledWith("q1", { notes: null }, owner.id);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "quote.texts_updated", entityId: "q1" }));
  });

  it("il testo si sanifica come ogni campo rich-text", async () => {
    await updateQuoteTexts(owner, "q1", { terms: "<p>ok</p><script>alert(1)</script>" });

    expect(quoteRepo.updateTexts).toHaveBeenCalledWith("q1", { terms: "<p>ok</p>" }, owner.id);
  });

  it("un accettato lo modifica solo un amministratore; senza manage nessuno", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({ ...esistente, status: QuoteStatus.accepted } as QuoteWithLines);

    await expect(updateQuoteTexts(gestore, "q1", { notes: "x" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(updateQuoteTexts(member, "q1", { notes: "x" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(updateQuoteTexts(admin, "q1", { notes: "x" })).resolves.toBeDefined();
  });
});

describe("updateQuoteDocument: progetto e audit", () => {
  const esistente = {
    id: "q1", number: "PRV-1", clientId: "c1", status: QuoteStatus.draft, issuedByUserId: "o1", taxRate: 22, discountAmount: 0,
    sectionsConfig: [{ key: "garanzia", enabled: false, position: 0 }], lines: [],
  } as unknown as QuoteWithLines;

  beforeEach(() => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(esistente);
    vi.mocked(quoteRepo.updateDocument).mockResolvedValue({
      ...esistente, sectionsConfig: [{ key: "garanzia", enabled: true, position: 0 }],
    } as QuoteWithLines);
  });

  it("il progetto si verifica contro il cliente nuovo, se cambia, altrimenti contro l'attuale", async () => {
    await updateQuoteDocument(owner, "q1", { projectId: "p1" });
    expect(assertProjectOfClient).toHaveBeenLastCalledWith("p1", "c1");

    await updateQuoteDocument(owner, "q1", { projectId: "p1", clientId: "c2" });
    expect(assertProjectOfClient).toHaveBeenLastCalledWith("p1", "c2");
    expect(quoteRepo.updateDocument).toHaveBeenLastCalledWith("q1", expect.objectContaining({ projectId: "p1" }), owner.id, undefined);
  });

  it("un progetto di un altro cliente blocca la scrittura", async () => {
    vi.mocked(assertProjectOfClient).mockRejectedValueOnce(new ValidationError("non appartiene al cliente"));

    await expect(updateQuoteDocument(owner, "q1", { projectId: "p9" })).rejects.toBeInstanceOf(ValidationError);
    expect(quoteRepo.updateDocument).not.toHaveBeenCalled();
  });

  it("senza opts.audit (autosave dell'editor) non scrive nessuna entry", async () => {
    await updateQuoteDocument(owner, "q1", { title: "Nuovo" });

    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("con opts.audit registra i campi toccati e chiave+stato delle sezioni prima e dopo", async () => {
    await updateQuoteDocument(
      owner,
      "q1",
      { title: "Nuovo", sectionsConfig: [{ key: "garanzia", enabled: true, position: 0, contentHtml: "<p>12 mesi</p>" }] },
      { audit: true },
    );

    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "quote.document_updated",
        before: { number: "PRV-1", sectionsConfig: [{ key: "garanzia", enabled: false }] },
        after: { number: "PRV-1", campi: ["title", "sectionsConfig"], sectionsConfig: [{ key: "garanzia", enabled: true }] },
      }),
    );
  });
});

describe("deleteDraftQuote", () => {
  const bozza = { id: "q1", number: "PRV-7", title: "T", clientId: "c1", totalAmount: 100, status: QuoteStatus.draft, pdfs: [] } as unknown as QuoteWithLines;

  beforeEach(() => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(bozza);
    vi.mocked(quoteRepo.listQuoteVersions).mockResolvedValue([]);
    vi.mocked(hasAuditEntry).mockResolvedValue(false);
  });

  it("elimina una bozza mai usata e scrive l'audit col numero", async () => {
    await deleteDraftQuote(owner, "q1");

    expect(quoteRepo.softDelete).toHaveBeenCalledWith("q1", owner.id);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "quote.deleted", before: expect.objectContaining({ number: "PRV-7" }) }),
    );
  });

  it.each([
    ["non è una bozza", () => vi.mocked(quoteRepo.findById).mockResolvedValue({ ...bozza, status: QuoteStatus.sent } as QuoteWithLines), InvalidStateTransitionError],
    ["ha un PDF", () => vi.mocked(quoteRepo.findById).mockResolvedValue({ ...bozza, pdfs: [{ id: "p" }] } as unknown as QuoteWithLines), ConflictError],
    ["ha una versione", () => vi.mocked(quoteRepo.listQuoteVersions).mockResolvedValue([{ id: "v" }] as never), ConflictError],
    ["è già stata inviata e riportata in bozza", () => vi.mocked(hasAuditEntry).mockResolvedValue(true), ConflictError],
  ])("rifiuta se %s", async (_caso, prepara, errore) => {
    prepara();

    await expect(deleteDraftQuote(owner, "q1")).rejects.toBeInstanceOf(errore);
    expect(quoteRepo.softDelete).not.toHaveBeenCalled();
  });

  it("senza manage non si elimina nemmeno una bozza", async () => {
    await expect(deleteDraftQuote(member, "q1")).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

function quotePdfBase(over: Record<string, unknown> = {}) {
  return {
    id: "q1",
    number: "PRV-2026-001",
    title: "Sito web",
    status: QuoteStatus.draft,
    issuedByUserId: "o1",
    clientId: "c1",
    issueDate: new Date("2026-01-15"),
    validUntil: new Date("2026-02-15"),
    currency: "EUR",
    lines: [{ title: "Riga", quantity: 1, unitPrice: 100, lineTotal: 100 }],
    subtotalAmount: 100,
    discountAmount: 0,
    contributoPrevidenzialeAmount: 0,
    taxAmount: 22,
    marcaDaBolloAmount: 0,
    totalAmount: 122,
    notes: null,
    terms: null,
    ...over,
  } as unknown as QuoteWithLines;
}

describe("generateQuotePdfDocument", () => {
  const pdfRecord = {
    id: "pdf1",
    quoteId: "q1",
    version: 2,
    fileName: "PRV-2026-001.pdf",
    storageBackend: "local",
    storageKey: "quote/abc.pdf",
    fileSize: 3,
    generatedById: "o1",
    createdAt: new Date(),
  };

  beforeEach(() => {
    vi.mocked(quoteRepo.latestPdfVersion).mockResolvedValue(1);
    vi.mocked(quoteRepo.addPdf).mockResolvedValue(pdfRecord as never);
    vi.mocked(clientRepo.findById).mockResolvedValue({
      name: "ACME", vatNumber: "IT123", addressLine1: "Via Roma 1",
    } as never);
    vi.mocked(userRepo.findById).mockResolvedValue({ id: "o1", name: "Studio" } as never);
    vi.mocked(userRepo.getProfile).mockResolvedValue({
      displayName: "Studio", taxRegime: "ordinario",
    } as never);
  });

  it("member non può generare il PDF", async () => {
    await expect(generateQuotePdfDocument(member, "q1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(generateQuotePdf).not.toHaveBeenCalled();
  });

  it("preventivo inesistente → NotFound", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(null);
    await expect(generateQuotePdfDocument(owner, "x")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("preventivo accettato: un member con permesso di gestione non lo rigenera", async () => {
    // Regola di dominio: gli accettati sono immutabili per i non-admin.
    const gestore: AuthUser = {
      id: "m9", role: Role.member, isActive: true, moduleAccess: { quotes: "manage" },
    };
    vi.mocked(quoteRepo.findById).mockResolvedValue(
      quotePdfBase({ status: QuoteStatus.accepted }),
    );
    await expect(generateQuotePdfDocument(gestore, "q1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(generateQuotePdf).not.toHaveBeenCalled();
  });

  it("admin può rigenerare il PDF di un preventivo accettato", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(
      quotePdfBase({ status: QuoteStatus.accepted }),
    );
    await expect(generateQuotePdfDocument(admin, "q1")).resolves.toMatchObject({
      id: "pdf1",
    });
  });

  it("genera, salva su storage e registra la versione successiva", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(quotePdfBase());
    const rec = await generateQuotePdfDocument(owner, "q1");
    expect(fakeProvider.put).toHaveBeenCalledWith(
      "quote/abc.pdf", expect.anything(), "application/pdf",
    );
    expect(quoteRepo.addPdf).toHaveBeenCalledWith(
      expect.objectContaining({ quoteId: "q1", version: 2, generatedById: owner.id }),
    );
    expect(rec.version).toBe(2);
  });

  it("le note rich-text sono degradate a testo semplice per il PDF", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(
      quotePdfBase({ notes: "<p>Prima riga</p><p>Seconda</p>" }),
    );
    await generateQuotePdfDocument(owner, "q1");
    const arg = vi.mocked(generateQuotePdf).mock.calls.at(-1)![0];
    expect(arg.notes).not.toContain("<p>");
    expect(arg.notes).toContain("Prima riga");
  });

  it("senza cliente il PDF usa l'etichetta di ripiego invece di fallire", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(quotePdfBase());
    vi.mocked(clientRepo.findById).mockResolvedValue(null);
    await generateQuotePdfDocument(owner, "q1");
    const arg = vi.mocked(generateQuotePdf).mock.calls.at(-1)![0];
    expect(arg.client.name).toBe("Cliente");
  });

  it("membro attivo senza riga di profilo: il PDF esce con l'etichetta di ripiego", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(quotePdfBase());
    vi.mocked(userRepo.getProfile).mockResolvedValue(null);
    await generateQuotePdfDocument(owner, "q1");
    expect(vi.mocked(generateQuotePdf).mock.calls.at(-1)![0].issuer.displayName).toBe("Emittente");
  });

  it("modalita' azienda con emittente uscito: il PDF e' dell'azienda, nessun rifiuto", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(quotePdfBase());
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    vi.mocked(getSettings).mockResolvedValue({ ...baseSettings, invoicingMode: "azienda" } as never);
    await expect(generateQuotePdfDocument(owner, "q1")).resolves.toMatchObject({ id: "pdf1" });
  });

  it("emittente uscito dall'azienda (nessuna membership): rifiuta invece di stampare una lettera senza dati", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(quotePdfBase());
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    vi.mocked(generateQuotePdf).mockClear();
    await expect(generateQuotePdfDocument(owner, "q1")).rejects.toThrow(
      "L'emittente non e' piu' nell'azienda: scegline un altro",
    );
    expect(generateQuotePdf).not.toHaveBeenCalled();
  });

  it("il nome emittente si compone da nome+cognome quando manca displayName", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(quotePdfBase());
    vi.mocked(userRepo.getProfile).mockResolvedValue({
      displayName: null, firstName: "Mario", lastName: "Rossi",
    } as never);
    await generateQuotePdfDocument(owner, "q1");
    const arg = vi.mocked(generateQuotePdf).mock.calls.at(-1)![0];
    expect(arg.issuer.displayName).toBe("Mario Rossi");
  });

  it("azienda: il blocco emittente è dell'azienda, non della persona che firma", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(quotePdfBase());
    vi.mocked(getSettings).mockResolvedValue({
      ...baseSettings,
      invoicingMode: "azienda",
    } as never);
    vi.mocked(settingsRepo.read).mockResolvedValue({
      companyTaxRegime: "ordinario",
      companyContributoPrevidenzialeRate: 0,
      companyLegalName: "Acme Srl",
      companyVatNumber: "IT999",
      companyTaxCode: null,
      companyAddressLine1: "Via Sede 1",
      brandName: "qursor",
      brandEmail: "info@acme.it",
    } as never);
    await generateQuotePdfDocument(owner, "q1");
    const arg = vi.mocked(generateQuotePdf).mock.calls.at(-1)![0];
    expect(arg.issuer).toEqual({
      displayName: "Acme Srl",
      vatNumber: "IT999",
      taxCode: undefined,
      address: "Via Sede 1",
      email: "info@acme.it",
    });
  });
});

describe("getQuotePdfDownload", () => {
  beforeEach(() => {
    // Il preventivo del PDF, non archiviato: il download lo verifica sempre.
    vi.mocked(quoteRepo.findById).mockResolvedValue(quotePdfBase());
  });

  it("chi non ha lettura sui preventivi non scarica", async () => {
    const senzaAccesso: AuthUser = {
      id: "m9", role: Role.member, isActive: true, moduleAccess: { quotes: "none" },
    };
    await expect(getQuotePdfDownload(senzaAccesso, "pdf1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("pdf inesistente → NotFound", async () => {
    vi.mocked(quoteRepo.getPdf).mockResolvedValue(null);
    await expect(getQuotePdfDownload(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("scarica dal backend con cui il PDF era stato salvato", async () => {
    vi.mocked(quoteRepo.getPdf).mockResolvedValue({
      quoteId: "q1",
      fileName: "PRV-2026-001.pdf", storageBackend: "local", storageKey: "quote/abc.pdf",
    } as never);
    const res = await getQuotePdfDownload(owner, "pdf1");
    expect(fakeProvider.get).toHaveBeenCalledWith("quote/abc.pdf");
    expect(res.fileName).toBe("PRV-2026-001.pdf");
  });

  it("preventivo archiviato → NotFound, nessun byte", async () => {
    // Il file esiste ancora (l'archiviazione non cancella i PDF già generati),
    // ma `findById` filtra `deletedAt: null`: senza la guardia chi ha il link
    // scaricherebbe il documento di un preventivo archiviato come prima.
    vi.mocked(quoteRepo.getPdf).mockResolvedValue({
      quoteId: "q1",
      fileName: "PRV-2026-001.pdf", storageBackend: "local", storageKey: "quote/abc.pdf",
    } as never);
    vi.mocked(quoteRepo.findById).mockResolvedValue(null);
    await expect(getQuotePdfDownload(owner, "pdf1")).rejects.toBeInstanceOf(NotFoundError);
    expect(fakeProvider.get).not.toHaveBeenCalled();
  });
});

// Il progetto a cui si collega un preventivo (es. dalla pagina progetto) deve
// essere del cliente del preventivo: il controllo vive in project.service.
describe("preventivo collegato a un progetto", () => {
  it("il progetto è verificato sul cliente, e se non torna nulla viene salvato", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(profile("ordinario"));
    vi.mocked(assertProjectOfClient).mockRejectedValueOnce(new ValidationError("x"));
    await expect(
      createQuote(owner, { ...baseInput, projectId: "p1" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(assertProjectOfClient).toHaveBeenCalledWith("p1", baseInput.clientId);
    expect(quoteRepo.create).not.toHaveBeenCalled();
  });
});
