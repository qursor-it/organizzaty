import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { generateApiToken, hashToken } from "@/lib/auth/api-token";

vi.mock("./apitoken.repository");
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));
vi.mock("@/modules/users/user.service", () => ({ getServiceAccount: vi.fn(), createServiceAccount: vi.fn() }));

import * as tokenRepo from "./apitoken.repository";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { createServiceAccount, getServiceAccount } from "@/modules/users/user.service";
import {
  createConnectorToken,
  createToken,
  revokeMcpToken,
  revokeToken,
} from "./apitoken.service";
import type { ApiTokenData } from "./apitoken.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
/** Amministra le impostazioni ma non è owner: vede i token, non li emette. */
const admin: AuthUser = {
  id: "a1",
  role: Role.admin,
  isActive: true,
  moduleAccess: { settings: "manage" },
};

function record(over: Partial<ApiTokenData> = {}): ApiTokenData {
  return {
    id: "t1",
    name: "CI",
    kind: "api",
    lastUsedAt: null,
    expiresAt: null,
    createdAt: new Date(),
    revokedAt: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServiceAccount).mockResolvedValue({ id: "svc1" } as never);
});

describe("api-token helpers", () => {
  it("hashToken è deterministico (SHA-256 hex)", () => {
    expect(hashToken("hub_abc")).toBe(hashToken("hub_abc"));
    expect(hashToken("hub_abc")).toMatch(/^[a-f0-9]{64}$/);
  });

  it("generateApiToken produce token con prefisso hub_ e hash coerente", () => {
    const { token, tokenHash } = generateApiToken();
    expect(token.startsWith("hub_")).toBe(true);
    expect(tokenHash).toBe(hashToken(token));
  });
});

describe("createToken", () => {
  it("ritorna il token in chiaro una volta e scrive audit", async () => {
    vi.mocked(tokenRepo.create).mockResolvedValue(record());
    const { token, record: rec } = await createToken(owner, { name: "CI" });
    expect(token.startsWith("hub_")).toBe(true);
    expect(rec.id).toBe("t1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "api_token.created" }),
    );
  });
});

describe("revokeToken", () => {
  it("token non posseduto → NotFound", async () => {
    vi.mocked(tokenRepo.findOwned).mockResolvedValue(null);
    await expect(revokeToken(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("revoca con audit", async () => {
    vi.mocked(tokenRepo.findOwned).mockResolvedValue(record());
    await revokeToken(owner, "t1");
    expect(tokenRepo.revoke).toHaveBeenCalledWith("t1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "api_token.revoked" }),
    );
  });
});

/**
 * Il token del connettore claude.ai è intestato al SERVICE ACCOUNT, non a chi
 * preme il bottone: altrimenti claude.ai agirebbe coi permessi — e comparirebbe
 * nell'audit — di quella persona (docs/epic/connettore-claude-mcp.md, Fase 3).
 */
/**
 * Un token personale "solo connettore" è ciò che rende possibile attribuire a
 * una persona le scritture fatte da Claude, senza che quel token diventi anche
 * una chiave per le cento route di /api/v1.
 */
describe("createToken — canale del token personale", () => {
  it("di default resta un token API, com'era", async () => {
    vi.mocked(tokenRepo.create).mockResolvedValue(record());
    const { token } = await createToken(owner, { name: "CI" });
    expect(token).not.toMatch(/^hub_mcp_/);
    expect(vi.mocked(tokenRepo.create).mock.calls[0][0]).toMatchObject({ kind: "api" });
  });

  it("«solo connettore» emette un token mcp, che scade sempre", async () => {
    vi.mocked(tokenRepo.create).mockResolvedValue(record({ kind: "mcp" }));
    const { token } = await createToken(owner, { name: "Claude Code", kind: "mcp" });
    expect(token).toMatch(/^hub_mcp_/);
    const arg = vi.mocked(tokenRepo.create).mock.calls[0][0];
    expect(arg).toMatchObject({ userId: owner.id, kind: "mcp" });
    expect(arg.expiresAt).toBeInstanceOf(Date);
  });

  it("expiresInDays \"never\" emette un token mcp personale senza scadenza", async () => {
    vi.mocked(tokenRepo.create).mockResolvedValue(record({ kind: "mcp" }));
    await createToken(owner, { name: "Claude", kind: "mcp", expiresInDays: "never" });
    expect(vi.mocked(tokenRepo.create).mock.calls[0][0].expiresAt).toBeNull();
  });

  it("una scadenza indicata a mano vince sul default", async () => {
    vi.mocked(tokenRepo.create).mockResolvedValue(record({ kind: "mcp" }));
    const fra7 = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    await createToken(owner, { name: "Claude Code", kind: "mcp", expiresAt: fra7 });
    expect(vi.mocked(tokenRepo.create).mock.calls[0][0].expiresAt).toEqual(fra7);
  });
});

describe("createConnectorToken", () => {
  it("intesta il token al service account e registra in audit chi lo emette e per chi", async () => {
    vi.mocked(tokenRepo.create).mockResolvedValue(record({ kind: "mcp" }));

    const { token } = await createConnectorToken(owner, { name: "Connettore" });

    expect(token).toMatch(/^hub_mcp_/);
    expect(tokenRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "svc1", kind: "mcp", expiresAt: expect.any(Date) }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: owner.id,
        action: "api_token.created",
        after: expect.objectContaining({ forUserId: "svc1", kind: "mcp" }),
      }),
    );
  });

  it.each([
    [undefined, 90],
    ["30", 30],
  ])("scadenza %s → tra %i giorni (90 se non indicata)", async (expiresInDays, giorni) => {
    vi.mocked(tokenRepo.create).mockResolvedValue(record({ kind: "mcp" }));
    await createConnectorToken(owner, { name: "Connettore", expiresInDays });
    const { expiresAt } = vi.mocked(tokenRepo.create).mock.calls[0][0];
    const attesi = Date.now() + giorni * 24 * 3600 * 1000;
    expect(Math.abs((expiresAt as Date).getTime() - attesi)).toBeLessThan(60_000);
  });

  it("\"never\" emette un token senza scadenza", async () => {
    vi.mocked(tokenRepo.create).mockResolvedValue(record({ kind: "mcp" }));
    await createConnectorToken(owner, { name: "Connettore", expiresInDays: "never" });
    expect(vi.mocked(tokenRepo.create).mock.calls[0][0].expiresAt).toBeNull();
  });

  // Intestare credenziali a terzi è un privilegio a sé, non una variante di
  // "creo un mio token": non basta amministrare le impostazioni.
  it("un admin non può emettere il token del connettore", async () => {
    await expect(createConnectorToken(admin, { name: "Connettore" })).rejects.toThrow();
    expect(tokenRepo.create).not.toHaveBeenCalled();
  });

  // Il destinatario non è un parametro: è sempre il service account dell'azienda,
  // e se manca lo crea la stessa funzione del bottone e dell'interruttore.
  it("crea il service account se manca e intesta il token a lui", async () => {
    vi.mocked(getServiceAccount).mockResolvedValue(null);
    vi.mocked(createServiceAccount).mockResolvedValue({ id: "svc2" } as never);
    vi.mocked(tokenRepo.create).mockResolvedValue(record({ kind: "mcp" }));

    await createConnectorToken(owner, { name: "Connettore" });

    expect(createServiceAccount).toHaveBeenCalledWith(owner);
    expect(tokenRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "svc2", kind: "mcp" }),
    );
  });

  it("se l'account esiste già non lo ricrea", async () => {
    vi.mocked(tokenRepo.create).mockResolvedValue(record({ kind: "mcp" }));
    await createConnectorToken(owner, { name: "Connettore" });
    expect(createServiceAccount).not.toHaveBeenCalled();
  });
});

describe("revokeMcpToken", () => {
  it("revoca solo i token del connettore, non quelli personali di qualcun altro", async () => {
    vi.mocked(tokenRepo.findByKind).mockResolvedValue(null);
    await expect(revokeMcpToken(admin, "t1")).rejects.toBeInstanceOf(NotFoundError);
    expect(tokenRepo.findByKind).toHaveBeenCalledWith("t1", "mcp");
    expect(tokenRepo.revoke).not.toHaveBeenCalled();
  });

  it("chi amministra le impostazioni può revocare, anche senza essere owner", async () => {
    vi.mocked(tokenRepo.findByKind).mockResolvedValue(record({ kind: "mcp" }));
    await revokeMcpToken(admin, "t1");
    expect(tokenRepo.revoke).toHaveBeenCalledWith("t1");
  });
});
