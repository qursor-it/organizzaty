import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

const m = vi.hoisted(() => ({ insertTrialSubscription: vi.fn(), rateLimit: vi.fn(), reset: vi.fn(), audit: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.service", () => ({ insertTrialSubscription: m.insertTrialSubscription }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit, rateLimitReset: m.reset }));
vi.mock("@/modules/platform/platform-audit", () => ({ recordPlatformAudit: m.audit }));

import {
  createSelfRegisteredAccount,
  noteRegistrationCapReached,
  noteRegistrationRequestsCapReached,
  RegistrationEmailTakenError,
} from "./registration.create";

const p2002 = (meta: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test", meta });

function fakeTx(userCreate: () => Promise<unknown>) {
  return {
    $executeRaw: vi.fn(async () => 1),
    user: { findFirst: vi.fn(async () => null), create: vi.fn(userCreate) },
    invitation: { findFirst: vi.fn(async () => null) },
    platformSettings: { findUnique: vi.fn(async () => ({ registrationDailyCap: 20 })) },
    organization: { count: vi.fn(async () => 0), create: vi.fn(async () => ({ id: "o1", name: "Acme" })) },
    legalAcceptance: { createMany: vi.fn() },
    platformAuditLog: { create: vi.fn() },
  };
}

const input = {
  name: "Mario",
  email: "mario@rossi.it",
  passwordHash: "H",
  organizationName: "Acme",
  invoicingMode: "azienda" as const,
  legal: { terms: "t", privacy: "p", acceptedAt: new Date(), source: "registration" },
  now: new Date(),
};

describe("createSelfRegisteredAccount: P2002", () => {
  it("sul vincolo dell'email diventa email_taken", async () => {
    const tx = fakeTx(async () => {
      throw p2002({ target: ["email"] });
    });
    await expect(createSelfRegisteredAccount(tx as never, input)).rejects.toBeInstanceOf(RegistrationEmailTakenError);
  });

  it("su un altro vincolo si rilancia com'e', senza mapparlo a email_taken", async () => {
    const original = p2002({ target: ["organizationId", "userId"] });
    const tx = fakeTx(async () => {
      throw original;
    });
    const error = await createSelfRegisteredAccount(tx as never, input).catch((e) => e);
    expect(error).toBe(original);
    expect(error).not.toBeInstanceOf(RegistrationEmailTakenError);
    expect(tx.legalAcceptance.createMany).not.toHaveBeenCalled();
  });
});

describe("noteRegistrationRequestsCapReached", () => {
  const at = new Date("2026-10-15T23:30:00Z");
  beforeEach(() => {
    vi.clearAllMocks();
    m.audit.mockResolvedValue(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("una volta al giorno: riga di sistema registration.requests_cap_reached con chiave propria, senza toccare quella del tetto", async () => {
    m.rateLimit.mockResolvedValue({ ok: true });
    await noteRegistrationRequestsCapReached(at);
    expect(m.rateLimit).toHaveBeenCalledWith("registration-requests-cap-logged:2026-10-15", 1, 86_400_000);
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ actor: null, action: "registration.requests_cap_reached" }));
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("le volte dopo, nello stesso giorno, non scrive niente", async () => {
    m.rateLimit.mockResolvedValue({ ok: false });
    await noteRegistrationRequestsCapReached(at);
    expect(m.audit).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("scrittura fallita: la chiave si libera e l'errore non si propaga", async () => {
    m.rateLimit.mockResolvedValue({ ok: true });
    m.reset.mockResolvedValue(undefined);
    m.audit.mockRejectedValue(Object.assign(new Error("dettaglio"), { name: "PrismaError" }));
    await expect(noteRegistrationRequestsCapReached(at)).resolves.toBeUndefined();
    expect(m.reset).toHaveBeenCalledWith("registration-requests-cap-logged:2026-10-15");
  });
});

describe("noteRegistrationCapReached", () => {
  const at = new Date("2026-10-15T23:30:00Z");
  beforeEach(() => {
    vi.clearAllMocks();
    m.audit.mockResolvedValue(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("la prima volta del giorno scrive la riga di sistema e l'avviso, con una chiave per il giorno UTC", async () => {
    m.rateLimit.mockResolvedValue({ ok: true });
    await noteRegistrationCapReached(at);
    expect(m.rateLimit).toHaveBeenCalledWith("registration-cap-logged:2026-10-15", 1, 86_400_000);
    expect(m.audit).toHaveBeenCalledTimes(1);
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ actor: null, action: "registration.cap_reached" }));
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("le volte dopo, nello stesso giorno, non scrive niente", async () => {
    m.rateLimit.mockResolvedValue({ ok: false });
    await noteRegistrationCapReached(at);
    expect(m.audit).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("un errore di scrittura non si propaga e si logga solo il nome", async () => {
    m.rateLimit.mockResolvedValue({ ok: true });
    m.reset.mockResolvedValue(undefined);
    m.audit.mockRejectedValue(Object.assign(new Error("dettaglio con mario@rossi.it"), { name: "PrismaError" }));
    await expect(noteRegistrationCapReached(at)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.any(String), "PrismaError");
    // La chiave del giorno si libera: il prossimo tetto raggiunto riprova a scrivere.
    expect(m.reset).toHaveBeenCalledWith("registration-cap-logged:2026-10-15");
  });
});
