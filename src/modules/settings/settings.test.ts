import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError, ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./settings.repository");
vi.mock("@/modules/users/user.repository");
vi.mock("@/modules/users/user.service", () => ({ createServiceAccount: vi.fn() }));
vi.mock("@/modules/money/money.service", () => ({ assertCompanyAccount: vi.fn(async () => {}) }));
// Senza richiesta Next né ripiego, currentOrganizationId lancia: qui serve un'azienda.
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  currentOrganizationId: vi.fn(async () => "default-organization"),
}));
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));
const storage = {
  put: vi.fn<(key: string, data: Buffer, contentType: string) => Promise<void>>(
    async () => {},
  ),
  get: vi.fn<(key: string) => Promise<Buffer>>(async () => Buffer.from("logo")),
  delete: vi.fn<(key: string) => Promise<void>>(async () => {}),
  getUrl: vi.fn(() => null),
};
// Mock PARZIALE: `brandLogoKey` è puro e la forma della chiave è proprio cio'
// che questi test verificano - rifarla nel mock significherebbe provare il mock.
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  createStorageProvider: vi.fn(() => storage),
}));

import * as settingsRepo from "./settings.repository";
import * as userRepo from "@/modules/users/user.repository";
import { createServiceAccount } from "@/modules/users/user.service";
import { writeAuditLog } from "@/modules/audit/audit.service";
import {
  brandLogoRouteUrl,
  formatQuoteNumber,
  getBrandLogo,
  getDefaultTaxRateForIssuer,
  getSettingsForActor,
  removeBrandLogo,
  reserveQuoteNumber,
  setBrandLogo,
  updateCompanyIdentity,
  updateDisabledModules,
  updateSettings,
} from "./settings.service";
import { updateSettingsSchema } from "./settings.schema";
import type { AppSettingsData } from "./settings.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
const admin: AuthUser = { id: "a1", role: Role.admin, isActive: true };

function settings(over: Partial<AppSettingsData> = {}): AppSettingsData {
  return {
    organizationId: "default-organization",
    brandName: "qursor",
    brandLogoUrl: null,
    brandLogoStorageKey: null,
    brandLogoMimeType: null,
    brandWebsite: null,
    brandEmail: null,
    brandPhone: null,
    timezone: "Europe/Rome",
    defaultCurrency: "EUR",
    locale: "it-IT",
    dateFormat: "DD/MM/YYYY",
    quoteNumberPrefix: "PRV",
    quoteNumberIncludeYear: true,
    quoteNumberNextSequence: 1,
    quoteDefaultTaxRate: 22,
    quoteDefaultValidityDays: 30,
    quoteFontFamily: "geist",
    marcaDaBolloAmount: 2,
    marcaDaBolloThreshold: 77.47,
    invoiceDefaultPrefix: "FT",
    invoiceDefaultPaymentDueDays: 30,
    invoiceDefaultNotes: null,
    invoicingMode: "professionista",
    invoiceCurrentYear: null,
    invoiceNextSequence: 1,
    companyLegalName: null,
    companyVatNumber: null,
    companyTaxCode: null,
    companyTaxRegime: "ordinario",
    companyContributoPrevidenzialeRate: 0,
    companySdi: null,
    companyPec: null,
    companyAddressLine1: null,
    companyAddressLine2: null,
    companyCity: null,
    companyPostalCode: null,
    companyProvince: null,
    companyCountry: null,
    companyIban: null,
    companyBankName: null,
    companyDefaultMoneyAccountId: null,
    appDisplayName: "HUB",
    taskAutoArchiveDays: 30,
    taskStaleReminderDays: 0,
    revenueGoalEnabled: false,
    revenueGoalAmount: null,
    revenueGoalDeadline: null,
    discordWebhookUrl: null,
    mcpEnabled: null,
    disabledModules: [],
    discordEnabled: false,
    discordNotifyTaskAssigned: false,
    discordNotifyCalendarEvent: false,
    discordNotifyCallProposalCreated: false,
    discordNotifyCallProposalConfirmed: false,
    discordNotifyCallProposalDeclined: false,
  discordNotifyCallProposalSelected: false,
    discordNotifyTaskStale: false,
    discordNotifyLeadReceived: false,
    defaultTheme: "system",
    updatedAt: new Date("2026-01-01"),
    updatedById: null,
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("formatQuoteNumber", () => {
  it("con e senza anno", () => {
    expect(formatQuoteNumber("PRV", true, 7, 2026)).toBe("PRV-2026-007");
    expect(formatQuoteNumber("PRV", false, 42, 2026)).toBe("PRV-042");
  });
});

describe("updateSettings", () => {
  it("member non può modificare", async () => {
    await expect(
      updateSettings(member, { brandName: "x" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("owner aggiorna e scrive audit log", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(settings());
    vi.mocked(settingsRepo.update).mockResolvedValue(
      settings({ brandName: "qursor labs" }),
    );

    const result = await updateSettings(owner, { brandName: "qursor labs" });
    expect(result.brandName).toBe("qursor labs");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "settings.updated" }),
    );
  });

  describe("service account all'attivazione del connettore", () => {
    beforeEach(() => {
      vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(settings());
      vi.mocked(settingsRepo.update).mockResolvedValue(settings({ mcpEnabled: true }));
    });

    it("accendere il connettore da owner crea l'account", async () => {
      await updateSettings(owner, { mcpEnabled: true });
      expect(createServiceAccount).toHaveBeenCalledOnce();
      expect(createServiceAccount).toHaveBeenCalledWith(owner);
    });

    it("spegnerlo non crea niente", async () => {
      await updateSettings(owner, { mcpEnabled: false });
      expect(createServiceAccount).not.toHaveBeenCalled();
    });

    it("già acceso: non lo ricrea a ogni salvataggio", async () => {
      vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(settings({ mcpEnabled: true }));
      await updateSettings(owner, { mcpEnabled: true });
      expect(createServiceAccount).not.toHaveBeenCalled();
    });

    it("un admin lo accende ma non crea l'account (lo crea l'owner)", async () => {
      await updateSettings(admin, { mcpEnabled: true });
      expect(createServiceAccount).not.toHaveBeenCalled();
    });

    it("se la creazione fallisce il salvataggio resta valido", async () => {
      const errore = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(createServiceAccount).mockRejectedValueOnce(new Error("boom"));
      const result = await updateSettings(owner, { mcpEnabled: true });
      expect(result.mcpEnabled).toBe(true);
      expect(errore).toHaveBeenCalled();
      errore.mockRestore();
    });
  });
});

describe("updateDisabledModules", () => {
  it("l'owner spegne i gruppi: si salvano i loro moduli e si scrive l'audit", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(settings());
    vi.mocked(settingsRepo.updateDisabledModules).mockResolvedValue(
      settings({ disabledModules: ["communications", "email_accounts"] }),
    );
    await updateDisabledModules(owner, { disabledGroups: ["communications"] });
    expect(settingsRepo.updateDisabledModules).toHaveBeenCalledWith(["communications", "email_accounts"], owner.id);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "settings.modules_updated",
        before: { disabledModules: [] },
        after: { disabledModules: ["communications", "email_accounts"] },
      }),
    );
  });

  it("un admin non può, e un gruppo che non esiste non passa", async () => {
    await expect(updateDisabledModules(admin, { disabledGroups: ["communications"] })).rejects.toThrow(PermissionDeniedError);
    await expect(updateDisabledModules(owner, { disabledGroups: ["invoicing"] })).rejects.toThrow();
    expect(settingsRepo.updateDisabledModules).not.toHaveBeenCalled();
  });
});

describe("updateSettingsSchema", () => {
  it("campo non-nullable vuoto → undefined (preserva, Prisma ignora undefined)", () => {
    const parsed = updateSettingsSchema.parse({ brandName: "" });
    expect(parsed.brandName).toBeUndefined();
  });

  it("accetta decimali per la marca da bollo", () => {
    const parsed = updateSettingsSchema.parse({ marcaDaBolloAmount: "2.50" });
    expect(parsed.marcaDaBolloAmount).toBeCloseTo(2.5);
  });

  it("il sito del brand accetta solo http/https", () => {
    // Finisce in un `href` (barra laterale, pagina pubblica della proposta):
    // uno schema arbitrario qui sarebbe un vettore di injection.
    expect(
      updateSettingsSchema.parse({ brandWebsite: "https://qursor.it" }).brandWebsite,
    ).toBe("https://qursor.it");
    expect(() =>
      updateSettingsSchema.parse({ brandWebsite: "javascript:alert(1)" }),
    ).toThrow();
    expect(() =>
      updateSettingsSchema.parse({ brandWebsite: "qursor.it" }),
    ).toThrow();
  });

  it("il sito vuoto azzera il valore salvato", () => {
    expect(updateSettingsSchema.parse({ brandWebsite: "" }).brandWebsite).toBeNull();
  });

  it("i campi senza effetto non sono più accettati", () => {
    // Erano modificabili dalla pagina ma nessuno li leggeva: lasciarli nello
    // schema significherebbe continuare a promettere un comportamento assente.
    const parsed = updateSettingsSchema.parse({
      appDisplayName: "Altro",
      timezone: "America/New_York",
      marcaDaBolloThreshold: "10",
    }) as Record<string, unknown>;
    expect(parsed.appDisplayName).toBeUndefined();
    expect(parsed.timezone).toBeUndefined();
    expect(parsed.marcaDaBolloThreshold).toBeUndefined();
  });

  it("tema non valido rifiutato", () => {
    expect(() => updateSettingsSchema.parse({ defaultTheme: "neon" })).toThrow();
  });

  it("un enum vuoto non fa saltare l'intero salvataggio", () => {
    const parsed = updateSettingsSchema.parse({
      brandName: "qursor labs",
      defaultTheme: "",
    });
    expect(parsed.brandName).toBe("qursor labs");
    expect(parsed.defaultTheme).toBeUndefined();
  });

  // revenueGoalAmount/Deadline/Enabled: la casistica
  // "vuoto azzera / valorizzato converte" di questi campi nullable/coerce è
  // in un'unica tabella più sotto (describe "campi nullable/coerce").
});

describe("getSettingsForActor", () => {
  it("member riceve i campi sensibili redatti", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      settings({
        discordWebhookUrl: "https://discord.com/api/webhooks/x/y",
      }),
    );

    const result = await getSettingsForActor(member);
    expect(result.discordWebhookUrl).toBeNull();
    expect(result.brandName).toBe("qursor");
  });

  it("owner/admin ricevono l'oggetto completo", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      settings({ discordWebhookUrl: "https://discord.com/api/webhooks/x/y" }),
    );

    const result = await getSettingsForActor(owner);
    expect(result.discordWebhookUrl).toBe("https://discord.com/api/webhooks/x/y");
  });
});

describe("discordWebhookUrl (anti-SSRF)", () => {
  it("whitelist degli host Discord: ogni via d'ingresso SSRF resta chiusa", () => {
    const casi: [string, string, string | null | "throw"][] = [
    [
      "accetta un webhook Discord https valido",
      "https://discord.com/api/webhooks/123/abc",
      "https://discord.com/api/webhooks/123/abc",
    ],
    [
      "accetta discordapp.com",
      "https://discordapp.com/api/webhooks/123/abc",
      "https://discordapp.com/api/webhooks/123/abc",
    ],
    [
      "accetta i sottodomini di discord.com",
      "https://ptb.discord.com/api/webhooks/123/abc",
      "https://ptb.discord.com/api/webhooks/123/abc",
    ],
    ["rifiuta un host non-Discord (SSRF verso host interni)", "https://internal.local/webhook", "throw"],
    ["rifiuta discord.com nel path invece che nell'host (SSRF)", "https://evil.com/discord.com", "throw"],
    ["rifiuta un IP interno (SSRF)", "http://169.254.169.254/", "throw"],
    [
      "rifiuta http anche su host Discord valido",
      "http://discord.com/api/webhooks/123/abc",
      "throw",
    ],
    ["vuoto azzera (null), come gli altri campi nullable", "", null],
    ];
    for (const [caso, input, atteso] of casi) {
      if (atteso === "throw") {
        expect(() => updateSettingsSchema.parse({ discordWebhookUrl: input }), caso).toThrow();
      } else {
        expect(
          updateSettingsSchema.parse({ discordWebhookUrl: input }).discordWebhookUrl,
          caso,
        ).toBe(atteso);
      }
    }
  });

  it("assente resta undefined (non tocca il valore salvato)", () => {
    expect(updateSettingsSchema.parse({}).discordWebhookUrl).toBeUndefined();
  });
});

describe("reserveQuoteNumber", () => {
  it("formatta dal valore riservato", async () => {
    vi.mocked(settingsRepo.reserveQuoteSequence).mockResolvedValue({
      prefix: "PRV",
      includeYear: true,
      sequence: 5,
    });
    const num = await reserveQuoteNumber();
    expect(num).toMatch(/^PRV-\d{4}-005$/);
  });
});

describe("updateSettingsSchema — campi nullable/coerce (revenueGoal*)", () => {
  // Stesso pattern applicato a campi diversi (vuoto azzera o non tocca,
  // valorizzato converte al tipo giusto): una tabella sola invece di un
  // describe/it per campo.
  it("vuoto azzera (o non tocca), valorizzato converte — campo per campo", () => {
    const casi: [string, unknown, (v: unknown) => void][] = [
    ["revenueGoalAmount", "", (v) => expect(v).toBeNull()],
    ["revenueGoalAmount", "5000", (v) => expect(v).toBe(5000)],
    ["revenueGoalDeadline", "", (v) => expect(v).toBeNull()],
    ["revenueGoalDeadline", "2026-12-31", (v) => expect(v).toBeInstanceOf(Date)],
    ["revenueGoalEnabled", "false", (v) => expect(v).toBe(false)],
    ["revenueGoalEnabled", "true", (v) => expect(v).toBe(true)],
    ];
    for (const [campo, input, verifica] of casi) {
      const parsed = updateSettingsSchema.parse({ [campo]: input }) as Record<string, unknown>;
      try {
        verifica(parsed[campo]);
      } catch (error) {
        throw new Error(`caso ${campo}(${JSON.stringify(input)}): ${String(error)}`, { cause: error });
      }
    }
  });

});

// --- Logo della board ---
describe("setBrandLogo / removeBrandLogo", () => {
  /** PNG minimo che supera il controllo dei magic bytes. */
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

  function upload(over: Partial<{ mimeType: string; size: number; data: Buffer }> = {}) {
    return { mimeType: "image/png", size: png.length, data: png, ...over };
  }

  beforeEach(() => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(settings());
    vi.mocked(settingsRepo.setBrandLogo).mockImplementation(async (fields) =>
      settings(fields),
    );
  });

  it("carica il logo, lo scrive sotto il prefisso settings e aggiorna brandLogoUrl", async () => {
    const result = await setBrandLogo(owner, upload());

    const [key, data, contentType] = storage.put.mock.calls[0];
    expect(key).toMatch(/^org\/[A-Za-z0-9_-]+\/settings\/brand-logo-[0-9a-f-]+\.png$/);
    expect(data).toBe(png);
    expect(contentType).toBe("image/png");
    expect(settingsRepo.setBrandLogo).toHaveBeenCalledWith(
      {
        brandLogoUrl: expect.stringMatching(/^\/api\/v1\/settings\/brand-logo\?org=[^&]+&v=/),
        brandLogoStorageKey: key,
        brandLogoMimeType: "image/png",
      },
      owner.id,
    );
    expect(result.brandLogoStorageKey).toBe(key);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "settings.updated" }),
    );
  });

  it("il caricamento sovrascrive un brandLogoUrl scritto a mano", async () => {
    // Il campo resta modificabile via API (`updateSettingsSchema`): chi carica
    // un file si aspetta di vedere quello, non l'indirizzo di prima.
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      settings({ brandLogoUrl: "https://cdn.example.com/logo.png" }),
    );

    const result = await setBrandLogo(owner, upload());
    expect(result.brandLogoUrl).toMatch(/^\/api\/v1\/settings\/brand-logo\?org=[^&]+&v=/);
    // Non era un file nostro: niente da cancellare sullo storage.
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it("sostituire il logo cancella il file precedente, ma solo dopo averlo scritto", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      settings({ brandLogoStorageKey: "settings/brand-logo-vecchio.png" }),
    );

    await setBrandLogo(owner, upload());

    expect(storage.delete).toHaveBeenCalledWith("settings/brand-logo-vecchio.png");
    // L'ordine è la garanzia: le impostazioni non puntano mai a un oggetto già
    // cancellato, al massimo resta un file orfano.
    expect(storage.put.mock.invocationCallOrder[0]).toBeLessThan(
      storage.delete.mock.invocationCallOrder[0],
    );
  });

  it("la cancellazione del vecchio file non fa fallire il caricamento", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      settings({ brandLogoStorageKey: "settings/brand-logo-vecchio.png" }),
    );
    storage.delete.mockRejectedValueOnce(new Error("storage giù"));

    await expect(setBrandLogo(owner, upload())).resolves.toBeDefined();
  });

  it("formato non ammesso: rifiutato senza toccare lo storage", async () => {
    await expect(
      setBrandLogo(owner, upload({ mimeType: "image/gif" })),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(storage.put).not.toHaveBeenCalled();
  });

  it("logo SVG: salva la versione sanificata con estensione .svg", async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><rect width="1"/></svg>',
    );
    await setBrandLogo(owner, upload({ mimeType: "image/svg+xml", data: svg, size: svg.length }));

    const [key, data] = storage.put.mock.calls[0];
    expect(key).toMatch(/\.svg$/);
    expect((data as Buffer).toString()).not.toContain("onload");
  });

  it("logo dichiarato SVG ma non SVG: rifiutato senza toccare lo storage", async () => {
    await expect(
      setBrandLogo(owner, upload({ mimeType: "image/svg+xml" })),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(storage.put).not.toHaveBeenCalled();
  });

  it("file oltre il tetto: rifiutato senza toccare lo storage", async () => {
    await expect(
      setBrandLogo(owner, upload({ size: 6 * 1024 * 1024 })),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(storage.put).not.toHaveBeenCalled();
  });

  it("magic bytes non corrispondenti al tipo dichiarato: rifiutato", async () => {
    // Un eseguibile rinominato .png dichiara image/png e passerebbe il solo
    // controllo sul MIME.
    const finto = Buffer.from([0x4d, 0x5a, 0x90, 0x00]);
    await expect(
      setBrandLogo(owner, upload({ data: finto, size: finto.length })),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(storage.put).not.toHaveBeenCalled();
  });

  it("un member non può caricare il logo della board", async () => {
    await expect(setBrandLogo(member, upload())).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(storage.put).not.toHaveBeenCalled();
  });

  it("rimuovere azzera i tre campi, cancella il file e lascia traccia", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      settings({ brandLogoStorageKey: "settings/brand-logo-x.png" }),
    );

    await removeBrandLogo(owner);

    expect(settingsRepo.setBrandLogo).toHaveBeenCalledWith(
      {
        brandLogoUrl: null,
        brandLogoStorageKey: null,
        brandLogoMimeType: null,
      },
      owner.id,
    );
    expect(storage.delete).toHaveBeenCalledWith("settings/brand-logo-x.png");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "settings.updated" }),
    );
  });

  it("rimuovere senza logo caricato non tocca lo storage", async () => {
    await removeBrandLogo(owner);
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it("un member non può rimuovere il logo della board", async () => {
    await expect(removeBrandLogo(member)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});

describe("getBrandLogo", () => {
  it("nessun file caricato: null anche se brandLogoUrl è valorizzato", async () => {
    // Un indirizzo scritto a mano non ha byte nostri dietro: non è un asset
    // che la stampa possa copiare.
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      settings({ brandLogoUrl: "https://cdn.example.com/logo.png" }),
    );
    expect(await getBrandLogo()).toBeNull();
  });

  it("file caricato: chiave, MIME e indirizzo con cui mostrarlo", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      settings({
        brandLogoUrl: "/api/v1/settings/brand-logo?v=abc",
        brandLogoStorageKey: "settings/brand-logo-abc.png",
        brandLogoMimeType: "image/png",
      }),
    );
    expect(await getBrandLogo()).toEqual({
      previewUrl: "/api/v1/settings/brand-logo?v=abc",
      storageKey: "settings/brand-logo-abc.png",
      mimeType: "image/png",
    });
  });
});

describe("brandLogoRouteUrl", () => {
  it("senza versione porta solo l'azienda", () => {
    expect(brandLogoRouteUrl(undefined, "org1")).toBe("/api/v1/settings/brand-logo?org=org1");
  });

  it("azienda e versione entrano in query string, percent-encoded", () => {
    // Il `?v=` esiste per scavalcare la cache della route: senza, chi
    // sostituisce il logo vedrebbe il vecchio finché non scade.
    expect(brandLogoRouteUrl("a b", "o&1")).toBe("/api/v1/settings/brand-logo?org=o%261&v=a%20b");
  });
});

describe("getDefaultTaxRateForIssuer", () => {
  it("modalità azienda con regime forfettario: 0, anche se il profilo è ordinario", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      settings({ invoicingMode: "azienda", companyTaxRegime: "forfettario" }),
    );
    vi.mocked(userRepo.getProfile).mockResolvedValue({ taxRegime: "ordinario" } as never);
    expect(await getDefaultTaxRateForIssuer("u1")).toBe(0);
  });

  it("modalità professionista: conta il regime del profilo, non quello dell'azienda", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(
      settings({ invoicingMode: "professionista", companyTaxRegime: "forfettario" }),
    );
    vi.mocked(userRepo.getProfile).mockResolvedValue({ taxRegime: "ordinario" } as never);
    expect(await getDefaultTaxRateForIssuer("u2")).toBe(22);
  });
});

describe("updateCompanyIdentity", () => {
  it("chi non ha settings: manage è rifiutato", async () => {
    await expect(updateCompanyIdentity(member, { companyLegalName: "Acme Srl" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(settingsRepo.updateCompanyIdentity).not.toHaveBeenCalled();
  });

  it("aggiorna l'identità e scrive l'audit con i soli campi dell'azienda", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(settings());
    vi.mocked(settingsRepo.updateCompanyIdentity).mockResolvedValue(
      settings({ companyLegalName: "Acme Srl", companyVatNumber: "IT01234567890" }),
    );
    const result = await updateCompanyIdentity(admin, { companyLegalName: "Acme Srl", companyVatNumber: "IT01234567890" });
    expect(result.companyLegalName).toBe("Acme Srl");
    expect(settingsRepo.updateCompanyIdentity).toHaveBeenCalledWith(
      expect.objectContaining({ companyLegalName: "Acme Srl" }),
      "a1",
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "settings.company_identity_updated",
        before: expect.objectContaining({ companyLegalName: null }),
        after: expect.objectContaining({ companyLegalName: "Acme Srl" }),
      }),
    );
  });

  it("una stringa vuota azzera il campo e una PEC non valida è rifiutata", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(settings());
    vi.mocked(settingsRepo.updateCompanyIdentity).mockResolvedValue(settings());
    await updateCompanyIdentity(owner, { companyLegalName: "" });
    expect(settingsRepo.updateCompanyIdentity).toHaveBeenCalledWith(
      expect.objectContaining({ companyLegalName: null }),
      "o1",
    );
    await expect(updateCompanyIdentity(owner, { companyPec: "non-una-email" })).rejects.toThrow();
  });
});
