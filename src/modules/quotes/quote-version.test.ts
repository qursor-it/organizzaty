import { describe, it, expect, vi, beforeEach } from "vitest";
import { QuoteStatus, Role } from "@/generated/prisma/client";
import {
  ConflictError,
  NotFoundError,
  PermissionDeniedError,
  StorageUnavailableError,
  ValidationError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { createQuote } from "@/tests/factories";

// Senza richiesta Next né ripiego, currentOrganizationId lancia: qui serve un'azienda.
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  currentOrganizationId: vi.fn(async () => "org-test"),
}));
vi.mock("./quote.repository");
vi.mock("@/modules/clients/client.repository");
vi.mock("@/modules/attachments/attachment.repository");
vi.mock("@/modules/users/user.repository");
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));
vi.mock("@/modules/timeline/timeline.service", () => ({
  recordTimelineEvent: vi.fn(),
}));
vi.mock("@/modules/settings/settings.service", () => ({
  getSettings: vi.fn(() =>
    Promise.resolve({
      brandName: "qursor",
      brandLogoUrl: "/logo-icon.svg",
      brandWebsite: "qursor.it",
      brandEmail: null,
      brandPhone: null,
    }),
  ),
  // Il logo caricato dalle Impostazioni: di default non ce n'e' uno, i test che
  // lo vogliono lo dichiarano.
  getBrandLogo: vi.fn(() => Promise.resolve(null)),
}));
// La transazione si esegue in linea: qui si provano l'ORDINE dei passaggi e i
// dati scritti, non l'atomicità (che è del database e la copre l'integration).
vi.mock("@/lib/db", () => ({
  transaction: vi.fn((fn: (tx: unknown) => unknown) => fn("tx")),
  prisma: {},
}));
vi.mock("@/lib/pdf/html-to-pdf", () => ({
  renderHtmlToPdf: vi.fn(() => Promise.resolve(new Uint8Array([37, 80, 68, 70]))),
}));
const provider = {
  backend: "s3" as const,
  // Firme tipizzate (e non dedotte dal corpo): i test leggono gli argomenti
  // delle chiamate, a partire dalle chiavi di storage.
  put: vi.fn<(key: string, data: Buffer, contentType: string) => Promise<void>>(
    async () => {},
  ),
  get: vi.fn<(key: string) => Promise<Buffer>>(async () => Buffer.from("logo")),
  delete: vi.fn<(key: string) => Promise<void>>(async () => {}),
  getUrl: vi.fn(() => null),
};
// Mock PARZIALE: `quoteVersionAssetKey` è puro e le chiavi sono proprio ciò
// che questi test verificano — rifarlo nel mock significherebbe provare il mock.
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  createStorageProvider: vi.fn(() => provider),
}));
// Letture da disco (font e file di `public/`): finte, il resto del modulo
// (estensioni, data-URI) resta vero.
vi.mock("./quote-version.assets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./quote-version.assets")>()),
  pdfFontSources: vi.fn(() => Promise.resolve([])),
  readPublicAsset: vi.fn(() =>
    Promise.resolve({ data: Buffer.from("<svg />"), mimeType: "image/svg+xml" }),
  ),
}));

import * as attachmentRepo from "@/modules/attachments/attachment.repository";
import * as clientRepo from "@/modules/clients/client.repository";
import * as userRepo from "@/modules/users/user.repository";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { getBrandLogo, getSettings } from "@/modules/settings/settings.service";
import { renderHtmlToPdf } from "@/lib/pdf/html-to-pdf";
import * as quoteRepo from "./quote.repository";
import { pdfFontSources } from "./quote-version.assets";
import {
  consumeQuoteVersionRateLimit,
  createQuoteVersion,
  getQuoteVersionPdfDownload,
  listQuoteVersions,
  regenerateVersionPdf,
} from "./quote-version.service";
import { QUOTE_TEMPLATE_LEGACY, type QuoteVersionData } from "./quote.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
/** Member con accesso "manage" ai preventivi: passa il permesso di modulo ma
 * non è amministratore — è il caso che la regola sui preventivi accettati
 * esiste per fermare. */
const manager: AuthUser = {
  id: "m2",
  role: Role.member,
  isActive: true,
  moduleAccess: { quotes: "manage" },
};

const quote = () =>
  createQuote({
    id: "q1",
    clientId: "c1",
    number: "PRV-2026-001",
    title: "Portale clienti",
  });

const client = {
  id: "c1",
  name: "Acme SRL",
  logoAttachmentId: "att1",
  vatNumber: "IT123",
  taxCode: null,
  addressLine1: "Via Roma 1",
  addressLine2: null,
  city: "Milano",
  postalCode: "20100",
  province: "MI",
  country: "IT",
};

function version(over: Partial<QuoteVersionData> = {}): QuoteVersionData {
  return {
    id: "v1",
    quoteId: "q1",
    versionNumber: 1,
    templateId: "qursor-standard-v1",
    createdById: "o1",
    createdAt: new Date("2026-03-12T10:00:00.000Z"),
    assetManifest: {},
    snapshot: {
      ...({} as QuoteVersionData["snapshot"]),
      templateId: "qursor-standard-v1",
      number: "PRV-2026-001",
      currency: "EUR",
      title: "Portale clienti",
      subtitle: null,
      subject: null,
      introHtml: null,
      status: QuoteStatus.draft,
      issueDate: "2026-03-12T10:00:00.000Z",
      validUntil: null,
      totals: {
        subtotalAmount: 200,
        discountAmount: 0,
        taxRate: 22,
        taxAmount: 44,
        contributoPrevidenzialeRate: 0,
        contributoPrevidenzialeAmount: 0,
        marcaDaBolloApplied: false,
        marcaDaBolloAmount: 0,
        totalAmount: 244,
      },
      lines: [],
      clauses: [],
      timelineItems: [],
      sections: [],
      client: { ...client, logoAttachmentId: "att1" },
      brand: {
        name: "qursor",
        logoUrl: "/logo-icon.svg",
        website: "qursor.it",
        email: null,
        phone: null,
      },
    },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(quoteRepo.findById).mockResolvedValue(quote());
  vi.mocked(userRepo.findById).mockResolvedValue({ id: "u1", name: "Gianmarco" } as never);
  vi.mocked(clientRepo.findById).mockResolvedValue(client as never);
  vi.mocked(attachmentRepo.findById).mockResolvedValue({
    id: "att1",
    mimeType: "image/png",
    storageKey: "clients/c1/logo.png",
  } as never);
  vi.mocked(quoteRepo.nextVersionNumber).mockResolvedValue(1);
  vi.mocked(quoteRepo.createQuoteVersion).mockImplementation(
    async (data) => version({ ...data, id: "v1", createdAt: new Date() }) as never,
  );
  vi.mocked(quoteRepo.addPdf).mockResolvedValue({
    id: "pdf1",
    version: 1,
    fileName: "preventivo-PRV-2026-001-v1.pdf",
    fileSize: 4,
    createdAt: new Date(),
  });
  vi.mocked(quoteRepo.getPdfByVersion).mockResolvedValue(null);
  vi.mocked(quoteRepo.latestPdfVersion).mockResolvedValue(0);
  vi.mocked(quoteRepo.getPdfForVersion).mockResolvedValue(null);
  vi.mocked(quoteRepo.getQuoteVersion).mockResolvedValue(version());
});

describe("createQuoteVersion", () => {
  it("member senza accesso al modulo non genera versioni", async () => {
    await expect(createQuoteVersion(member, "q1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("preventivo accettato: non lo congela chi non è amministratore", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(
      createQuote({ id: "q1", status: QuoteStatus.accepted }),
    );
    await expect(createQuoteVersion(manager, "q1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("preventivo legacy: nessuna versione, resta sul PDF classico", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(
      createQuote({ id: "q1", templateId: QUOTE_TEMPLATE_LEGACY }),
    );
    await expect(createQuoteVersion(owner, "q1")).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(quoteRepo.createQuoteVersion).not.toHaveBeenCalled();
  });

  it.each([
    [
      "cliente inesistente",
      () => vi.mocked(clientRepo.findById).mockResolvedValue(null),
      "cliente",
    ],
    [
      "senza titolo",
      () =>
        vi
          .mocked(quoteRepo.findById)
          .mockResolvedValue(createQuote({ id: "q1", title: null })),
      "titolo",
    ],
    [
      "senza fasi",
      () =>
        vi
          .mocked(quoteRepo.findById)
          .mockResolvedValue({ ...createQuote({ id: "q1", title: "X" }), lines: [] }),
      "fase",
    ],
  ])("bozza incompleta (%s): errore che dice cosa manca", async (_caso, arrange, atteso) => {
    arrange();
    await expect(createQuoteVersion(owner, "q1")).rejects.toThrow(
      new RegExp(atteso),
    );
    expect(quoteRepo.createQuoteVersion).not.toHaveBeenCalled();
  });

  it("congela la versione PRIMA di stampare, copia gli asset sotto la versione e lascia traccia", async () => {
    await createQuoteVersion(owner, "q1");

    // Il numero di versione nasce prima della stampa: entra nelle chiavi dei file.
    const versionCall = vi.mocked(quoteRepo.createQuoteVersion).mock.invocationCallOrder[0];
    const renderCall = vi.mocked(renderHtmlToPdf).mock.invocationCallOrder[0];
    const pdfCall = vi.mocked(quoteRepo.addPdf).mock.invocationCallOrder[0];
    expect(versionCall).toBeLessThan(renderCall);
    expect(renderCall).toBeLessThan(pdfCall);

    const snapshot = vi.mocked(quoteRepo.createQuoteVersion).mock.calls[0][0].snapshot;
    expect(snapshot.assets).toEqual({
      clientLogoKey: "org/org-test/quotes/q1/versions/1/client-logo.png",
      clientLogoMimeType: "image/png",
      brandLogoKey: "org/org-test/quotes/q1/versions/1/brand-logo.svg",
      brandLogoMimeType: "image/svg+xml",
    });
    expect(provider.put.mock.calls.map((c) => c[0])).toEqual([
      "org/org-test/quotes/q1/versions/1/client-logo.png",
      "org/org-test/quotes/q1/versions/1/brand-logo.svg",
      "org/org-test/quotes/q1/versions/1/document.pdf",
    ]);
    expect(vi.mocked(quoteRepo.addPdf).mock.calls[0][0]).toMatchObject({
      quoteVersionId: "v1",
      version: 1,
      fileName: "preventivo-PRV-2026-001-v1.pdf",
      storageKey: "org/org-test/quotes/q1/versions/1/document.pdf",
    });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "quote.version_created",
        after: { number: "PRV-2026-001", versionNumber: 1 },
      }),
    );
  });

  it.each([
    ["stampa", () => vi.mocked(renderHtmlToPdf).mockRejectedValueOnce(new Error("sidecar spento"))],
    [
      "archiviazione",
      () => provider.put.mockRejectedValueOnce(new StorageUnavailableError()),
    ],
  ])("%s fallita: la versione si annulla, prima i file e poi la riga", async (_fase, fail) => {
    fail();

    await expect(createQuoteVersion(owner, "q1")).rejects.toThrow();

    expect(provider.delete.mock.calls.map((c) => c[0]).sort()).toEqual([
      "org/org-test/quotes/q1/versions/1/brand-logo.svg",
      "org/org-test/quotes/q1/versions/1/client-logo.png",
      "org/org-test/quotes/q1/versions/1/document.pdf",
    ]);
    expect(quoteRepo.deleteUnprintedQuoteVersion).toHaveBeenCalledWith("v1");
    expect(Math.max(...provider.delete.mock.invocationCallOrder)).toBeLessThan(
      vi.mocked(quoteRepo.deleteUnprintedQuoteVersion).mock.invocationCallOrder[0],
    );
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("annullamento che fallisce anche lui: risale l'errore della stampa, il suo va nei log", async () => {
    vi.mocked(renderHtmlToPdf).mockRejectedValueOnce(new Error("sidecar spento"));
    vi.mocked(quoteRepo.deleteUnprintedQuoteVersion).mockRejectedValueOnce(new Error("db giù"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(createQuoteVersion(owner, "q1")).rejects.toThrow("sidecar spento");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("v1"), expect.any(Error));
    log.mockRestore();
  });

  it("emittente uscito dall'azienda: la versione si crea comunque (nell'editor l'emittente non si cambia)", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    await createQuoteVersion(owner, "q1");
    expect(quoteRepo.createQuoteVersion).toHaveBeenCalled();
  });

  it("firma dell'emittente: congelata nello snapshot, copiata nella versione, incorporata nel PDF", async () => {
    vi.mocked(userRepo.findById).mockResolvedValueOnce({ id: "u1", name: "Gianmarco" } as never);
    vi.mocked(userRepo.getProfile).mockResolvedValueOnce({
      displayName: null,
      firstName: null,
      lastName: null,
      signatureUrl: "/api/v1/users/u1/signature?v=a",
      signatureStorageKey: "users/u1/signature-a.png",
      signatureMimeType: "image/png",
    } as never);

    await createQuoteVersion(owner, "q1");

    const snapshot = vi.mocked(quoteRepo.createQuoteVersion).mock.calls[0][0].snapshot;
    expect(snapshot.issuer).toMatchObject({
      name: "Gianmarco",
      signatureStorageKey: "users/u1/signature-a.png",
    });
    expect(snapshot.assets?.issuerSignatureKey).toBe(
      "org/org-test/quotes/q1/versions/1/issuer-signature.png",
    );
    expect(provider.get).toHaveBeenCalledWith("users/u1/signature-a.png");
    expect(vi.mocked(renderHtmlToPdf).mock.calls[0][0]).toContain(
      'class="qdoc-signature-img" src="data:image/png;base64,',
    );
  });

  it("il font scelto in Impostazioni si congela nello snapshot e veste il PDF", async () => {
    vi.mocked(getSettings).mockResolvedValueOnce({
      brandName: "qursor",
      brandLogoUrl: null,
      quoteFontFamily: "inter",
    } as never);

    await createQuoteVersion(owner, "q1");

    const snapshot = vi.mocked(quoteRepo.createQuoteVersion).mock.calls[0][0].snapshot;
    expect(snapshot.fontKey).toBe("inter");
    expect(pdfFontSources).toHaveBeenCalledWith("inter");
  });

  it("numero già preso (corsa fra due generazioni): riprova una volta col successivo", async () => {
    vi.mocked(quoteRepo.nextVersionNumber)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);
    vi.mocked(quoteRepo.createQuoteVersion)
      .mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }))
      .mockResolvedValueOnce(version({ versionNumber: 2 }));

    const result = await createQuoteVersion(owner, "q1");

    expect(result.versionNumber).toBe(2);
    expect(
      vi.mocked(quoteRepo.createQuoteVersion).mock.calls.map((c) => c[0].versionNumber),
    ).toEqual([1, 2]);
  });

  it("logo caricato dalle Impostazioni: copiato nella versione dallo storage", async () => {
    // La copia e' il punto: il documento mandato al sidecar non fa richieste di
    // rete, e la versione resta una fotografia anche se domani la board cambia
    // logo.
    vi.mocked(getSettings).mockResolvedValueOnce({
      brandName: "qursor",
      brandLogoUrl: "/api/v1/settings/brand-logo?v=abc",
      brandWebsite: "qursor.it",
      brandEmail: null,
      brandPhone: null,
    } as never);
    vi.mocked(getBrandLogo).mockResolvedValue({
      previewUrl: "/api/v1/settings/brand-logo?v=abc",
      storageKey: "settings/brand-logo-abc.png",
      mimeType: "image/png",
    } as never);

    await createQuoteVersion(owner, "q1");

    const snapshot = vi.mocked(quoteRepo.createQuoteVersion).mock.calls[0][0].snapshot;
    expect(snapshot.brand.logoUrl).toBe("/api/v1/settings/brand-logo?v=abc");
    expect(snapshot.assets).toEqual({
      clientLogoKey: "org/org-test/quotes/q1/versions/1/client-logo.png",
      clientLogoMimeType: "image/png",
      brandLogoKey: "org/org-test/quotes/q1/versions/1/brand-logo.png",
      brandLogoMimeType: "image/png",
    });
    // I byte vengono dal file caricato, non da `public/`.
    expect(provider.get).toHaveBeenCalledWith("settings/brand-logo-abc.png");
  });

  it("indirizzo del logo caricato ma nessun file dietro: il documento esce senza marchio", async () => {
    // Caso limite (impostazioni ripulite a mano a meta'): un asset che non si
    // risolve semplicemente non entra nel piano, non fa fallire la stampa.
    vi.mocked(getSettings).mockResolvedValueOnce({
      brandName: "qursor",
      brandLogoUrl: "/api/v1/settings/brand-logo?v=abc",
      brandWebsite: "qursor.it",
      brandEmail: null,
      brandPhone: null,
    } as never);
    vi.mocked(getBrandLogo).mockResolvedValue(null);

    await createQuoteVersion(owner, "q1");

    const snapshot = vi.mocked(quoteRepo.createQuoteVersion).mock.calls[0][0].snapshot;
    expect(snapshot.assets).toEqual({
      clientLogoKey: "org/org-test/quotes/q1/versions/1/client-logo.png",
      clientLogoMimeType: "image/png",
    });
  });

  it("logo di brand su indirizzo esterno: registrato, mai scaricato", async () => {
    // Scaricarlo significherebbe far partire una richiesta dal server verso un
    // indirizzo scritto a mano nelle impostazioni (SSRF): si annota e basta,
    // in stampa il marchio degrada sul nome dell'emittente.
    vi.mocked(getSettings).mockResolvedValueOnce({
      brandName: "qursor",
      brandLogoUrl: "https://cdn.example.com/logo.png",
      brandWebsite: "qursor.it",
      brandEmail: null,
      brandPhone: null,
    } as never);

    await createQuoteVersion(owner, "q1");

    const snapshot = vi.mocked(quoteRepo.createQuoteVersion).mock.calls[0][0].snapshot;
    expect(snapshot.assets).toEqual({
      clientLogoKey: "org/org-test/quotes/q1/versions/1/client-logo.png",
      clientLogoMimeType: "image/png",
      brandLogoExternalUrl: "https://cdn.example.com/logo.png",
    });
    expect(provider.put.mock.calls.map((c) => c[0])).toEqual([
      "org/org-test/quotes/q1/versions/1/client-logo.png",
      "org/org-test/quotes/q1/versions/1/document.pdf",
    ]);
  });

  it("numero già occupato dal PDF classico: il file prende il primo libero", async () => {
    // `QuotePdf.version` è condivisa col PDF pdf-lib per-preventivo e ha un
    // unique per preventivo: il legame vero con la versione è `quoteVersionId`.
    vi.mocked(quoteRepo.getPdfByVersion).mockResolvedValue({ id: "pdf-legacy" } as never);
    vi.mocked(quoteRepo.latestPdfVersion).mockResolvedValue(3);

    await createQuoteVersion(owner, "q1");

    expect(vi.mocked(quoteRepo.addPdf).mock.calls[0][0]).toMatchObject({
      quoteVersionId: "v1",
      version: 4,
    });
  });
});

describe("regenerateVersionPdf", () => {
  it("versione senza PDF: lo rifà dallo snapshot e lo registra", async () => {
    await regenerateVersionPdf(owner, "q1", "v1");
    expect(quoteRepo.createQuoteVersion).not.toHaveBeenCalled();
    expect(vi.mocked(quoteRepo.addPdf).mock.calls[0][0]).toMatchObject({
      quoteVersionId: "v1",
      storageKey: "org/org-test/quotes/q1/versions/1/document.pdf",
    });
  });

  it("versione nata prima della multi-azienda: ristampa sulle sue chiavi senza prefisso", async () => {
    const old = version();
    vi.mocked(quoteRepo.getQuoteVersion).mockResolvedValue({
      ...old,
      snapshot: {
        ...old.snapshot,
        assets: {
          brandLogoKey: "quotes/q1/versions/1/brand-logo.png",
          brandLogoMimeType: "image/png",
        },
      },
    } as never);

    await regenerateVersionPdf(owner, "q1", "v1");

    expect(vi.mocked(quoteRepo.addPdf).mock.calls[0][0]).toMatchObject({
      storageKey: "quotes/q1/versions/1/document.pdf",
    });
    expect(provider.put.mock.calls.map((c) => c[0])).toContain("quotes/q1/versions/1/document.pdf");
  });

  it("versione nata con la multi-azienda: ristampa sotto il prefisso dell'azienda", async () => {
    const recent = version();
    vi.mocked(quoteRepo.getQuoteVersion).mockResolvedValue({
      ...recent,
      snapshot: {
        ...recent.snapshot,
        assets: {
          brandLogoKey: "org/org-test/quotes/q1/versions/1/brand-logo.png",
          brandLogoMimeType: "image/png",
        },
      },
    } as never);

    await regenerateVersionPdf(owner, "q1", "v1");

    expect(vi.mocked(quoteRepo.addPdf).mock.calls[0][0]).toMatchObject({
      storageKey: "org/org-test/quotes/q1/versions/1/document.pdf",
    });
  });

  it("snapshot nato prima della scelta del font: si ristampa in Geist", async () => {
    await regenerateVersionPdf(owner, "q1", "v1");
    expect(pdfFontSources).toHaveBeenCalledWith("geist");
  });

  it("versione che ha già un PDF: non si riscrive", async () => {
    vi.mocked(quoteRepo.getPdfForVersion).mockResolvedValue({
      id: "pdf1",
    } as never);
    await expect(
      regenerateVersionPdf(owner, "q1", "v1"),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(quoteRepo.addPdf).not.toHaveBeenCalled();
  });

  it("frammento ostile già congelato: non raggiunge l'HTML mandato al sidecar", async () => {
    // Difesa in profondità: lo snapshot è JSON immutabile e può essere più
    // vecchio del sanitizer di scrittura (o venire da API dirette). A valle c'è
    // un Chromium che esegue quell'HTML.
    const ostile = version();
    vi.mocked(quoteRepo.getQuoteVersion).mockResolvedValue({
      ...ostile,
      snapshot: {
        ...ostile.snapshot,
        introHtml: '<p>Ciao</p><script>fetch("http://evil/")</script>',
        clauses: [
          {
            title: "Clausola",
            bodyHtml: '<p onclick="rubaTutto()">Testo<img src=x onerror="rubaTutto()"></p>',
            position: 0,
          },
        ],
      },
    });

    await regenerateVersionPdf(owner, "q1", "v1");

    const html = vi.mocked(renderHtmlToPdf).mock.calls[0][0];
    expect(html).not.toMatch(/<script|onerror|onclick|rubaTutto/);
    // Il testo legittimo resta: la difesa non deve svuotare il documento.
    expect(html).toContain("Ciao");
  });

  it("sorgente sparita: si ristampa dalla copia congelata nella versione", async () => {
    // L'allegato-logo del cliente è stato cestinato dopo la generazione: lo
    // storage non ha più la chiave originale, ma la copia sotto la versione sì.
    // È il punto del versionamento — il documento si rifà identico anni dopo.
    provider.get
      .mockRejectedValueOnce(new Error("chiave assente"))
      .mockResolvedValueOnce(Buffer.from("logo-della-versione"));

    await regenerateVersionPdf(owner, "q1", "v1");

    const copiaLogo = provider.put.mock.calls.find(
      ([key]) => key === "org/org-test/quotes/q1/versions/1/client-logo.png",
    );
    expect(copiaLogo?.[1].toString()).toBe("logo-della-versione");
    expect(quoteRepo.addPdf).toHaveBeenCalled();
  });
});

describe("listQuoteVersions", () => {
  it("elenca le versioni con autore e stato del PDF", async () => {
    vi.mocked(quoteRepo.listQuoteVersionsWithPdf).mockResolvedValue([
      {
        id: "v2",
        versionNumber: 2,
        templateId: "qursor-standard-v1",
        createdAt: new Date("2026-03-13T10:00:00.000Z"),
        // Autore disattivato: la riga resta, con "Ex membro".
        createdById: "utente-rimosso",
        pdf: null,
      },
      {
        id: "v1",
        versionNumber: 1,
        templateId: "qursor-standard-v1",
        createdAt: new Date("2026-03-12T10:00:00.000Z"),
        createdById: "o1",
        pdf: { id: "pdf1", fileName: "preventivo-PRV-2026-001-v1.pdf", fileSize: 4 },
      },
    ]);
    vi.mocked(userRepo.resolveUserNames).mockResolvedValue(
      new Map([["o1", "Owner"]]),
    );

    expect(await listQuoteVersions(owner, "q1")).toMatchObject([
      { versionNumber: 2, createdByName: "Ex membro", hasPdf: false, pdfFileSize: null },
      {
        versionNumber: 1,
        createdByName: "Owner",
        hasPdf: true,
        pdfFileName: "preventivo-PRV-2026-001-v1.pdf",
      },
    ]);
  });

  it("nessuna versione: elenco vuoto senza risolvere i nomi", async () => {
    vi.mocked(quoteRepo.listQuoteVersionsWithPdf).mockResolvedValue([]);
    expect(await listQuoteVersions(owner, "q1")).toEqual([]);
    expect(userRepo.resolveUserNames).not.toHaveBeenCalled();
  });

  it("preventivo inesistente: NotFoundError", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue(null);
    await expect(listQuoteVersions(owner, "q1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("chi non ha accesso ai preventivi non ne vede la storia", async () => {
    const escluso = { ...member, moduleAccess: { quotes: "none" as const } };
    await expect(listQuoteVersions(escluso, "q1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});

describe("getQuoteVersionPdfDownload", () => {
  it("restituisce nome file e byte del PDF congelato", async () => {
    vi.mocked(quoteRepo.getPdfForVersion).mockResolvedValue({
      id: "pdf1",
      fileName: "preventivo-PRV-2026-001-v1.pdf",
      storageKey: "quotes/q1/versions/1/document.pdf",
    } as never);
    provider.get.mockResolvedValueOnce(Buffer.from("%PDF-1.7"));

    const file = await getQuoteVersionPdfDownload(owner, "q1", "v1");

    expect(file.fileName).toBe("preventivo-PRV-2026-001-v1.pdf");
    expect(file.data.toString()).toBe("%PDF-1.7");
  });

  it("versione di un altro preventivo: NotFoundError, nessun byte", async () => {
    // La ricerca è per (preventivo, versione): un id di versione da solo non
    // autorizza il download del documento di un altro preventivo.
    vi.mocked(quoteRepo.getQuoteVersion).mockResolvedValue(null);
    await expect(
      getQuoteVersionPdfDownload(owner, "q1", "v-altrui"),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(provider.get).not.toHaveBeenCalled();
  });

  it("versione senza PDF: NotFoundError", async () => {
    vi.mocked(quoteRepo.getPdfForVersion).mockResolvedValue(null);
    await expect(
      getQuoteVersionPdfDownload(owner, "q1", "v1"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("preventivo archiviato: NotFoundError, nessun byte", async () => {
    // Il soft delete vale anche per i documenti già stampati: `findById` filtra
    // `deletedAt: null`, e il PDF è ciò che di un preventivo esce dall'azienda.
    // Il PDF c'è ed è scaricabile: senza la guardia questa chiamata riuscirebbe.
    vi.mocked(quoteRepo.getPdfForVersion).mockResolvedValue({
      id: "pdf1",
      fileName: "preventivo-PRV-2026-001-v1.pdf",
      storageKey: "quotes/q1/versions/1/document.pdf",
    } as never);
    vi.mocked(quoteRepo.findById).mockResolvedValue(null);
    await expect(
      getQuoteVersionPdfDownload(owner, "q1", "v1"),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(provider.get).not.toHaveBeenCalled();
  });
});

// Il rate limiter è in-memory e vive per tutto il file: ogni test usa attori e
// preventivi propri, così i contatori non si passano lo sporco a vicenda.
describe("consumeQuoteVersionRateLimit", () => {
  it("il tetto per attore ferma la generazione successiva", async () => {
    // Preventivi diversi a ogni giro: l'unico bucket che si riempie è il suo.
    const esiti = await Promise.all(
      Array.from({ length: 10 }, (_, i) => consumeQuoteVersionRateLimit("rl-a1", `rl-q1-${i}`)),
    );
    expect(esiti.every((e) => e.ok)).toBe(true);

    const oltre = await consumeQuoteVersionRateLimit("rl-a1", "rl-q1-oltre");
    expect(oltre.ok).toBe(false);
    expect(oltre.retryAfterMs).toBeGreaterThan(0);
  });

  it("il tetto per preventivo vale anche se cambiano gli attori", async () => {
    // Un attore diverso per ogni richiesta: nessuno arriva al proprio tetto,
    // ma il documento smette comunque di accumulare versioni.
    for (let i = 0; i < 20; i++) {
      expect((await consumeQuoteVersionRateLimit(`rl-a2-${i}`, "rl-q2")).ok).toBe(true);
    }
    expect((await consumeQuoteVersionRateLimit("rl-a2-ultimo", "rl-q2")).ok).toBe(false);
  });

  it("attore bloccato che martella non consuma il bucket del preventivo", async () => {
    // 40 richieste dallo stesso attore: 10 passano (e valgono 10 posti sul
    // preventivo), le altre 30 le respinge il suo tetto e NON devono pesare sul
    // contatore condiviso — altrimenti chi martella blocca i colleghi.
    for (let i = 0; i < 40; i++) await consumeQuoteVersionRateLimit("rl-a3", "rl-q3");

    // Al preventivo restano esattamente i 10 posti non consumati: li usano
    // altri attori, e solo l'undicesimo trova il tetto.
    for (let i = 0; i < 10; i++) {
      expect((await consumeQuoteVersionRateLimit(`rl-a4-${i}`, "rl-q3")).ok).toBe(true);
    }
    expect((await consumeQuoteVersionRateLimit("rl-a4-oltre", "rl-q3")).ok).toBe(false);
  });
});
