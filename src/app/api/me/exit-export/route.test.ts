import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { OrganizationLockedError, UnauthorizedError } from "@/lib/errors";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn() }));
vi.mock("@/modules/org-deletion/org-deletion.repository", () => ({
  getDeletion: vi.fn(),
  getSubscriptionStatus: vi.fn(),
}));
vi.mock("@/modules/member-exit/member-exit.export", () => ({ buildMemberExport: vi.fn() }));

import { requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { buildMemberExport } from "@/modules/member-exit/member-exit.export";
import { getDeletion, getSubscriptionStatus } from "@/modules/org-deletion/org-deletion.repository";
import { GET } from "./route";

const user = (via: "ui" | "api") => ({
  id: "u1", name: "Utente", email: "u@test.it", role: Role.member, isActive: true,
  isServiceAccount: false, organizationId: "org-a", moduleAccess: {}, via,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireUser).mockResolvedValue(user("ui"));
  vi.mocked(rateLimit).mockResolvedValue({ ok: true, retryAfterMs: 0 });
  vi.mocked(getDeletion).mockResolvedValue(null as never);
  vi.mocked(getSubscriptionStatus).mockResolvedValue("active" as never);
  vi.mocked(buildMemberExport).mockResolvedValue({
    stream: Readable.from([Buffer.from("zip")]),
    fileName: "dati-personali.zip",
    counts: {},
  });
});

describe("GET /api/me/exit-export", () => {
  it("risponde con lo zip, senza cache", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/zip");
    expect(res.headers.get("Content-Disposition")).toContain("dati-personali.zip");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("zip");
  });

  it("senza sessione risponde 401", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    expect((await GET()).status).toBe(401);
    expect(buildMemberExport).not.toHaveBeenCalled();
  });

  it("un token API riceve 403", async () => {
    vi.mocked(requireUser).mockResolvedValue(user("api"));
    expect((await GET()).status).toBe(403);
    expect(buildMemberExport).not.toHaveBeenCalled();
  });

  it("chiede requireUser con allowLocked e allowDeleting", async () => {
    await GET();
    expect(requireUser).toHaveBeenCalledWith({ allowLocked: true, allowDeleting: true });
  });

  it("il quarto scaricamento del giorno riceve 429 con Retry-After", async () => {
    vi.mocked(rateLimit).mockResolvedValue({ ok: false, retryAfterMs: 3_600_000 });
    const res = await GET();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("3600");
    expect(rateLimit).toHaveBeenCalledWith("member-exit-export:u1", 3, 24 * 60 * 60 * 1000);
    expect(buildMemberExport).not.toHaveBeenCalled();
  });

  it("risponde con l'azienda locked", async () => {
    vi.mocked(getSubscriptionStatus).mockResolvedValue("locked" as never);
    expect((await GET()).status).toBe(200);
  });

  it("risponde con l'azienda in deleting prima della Partenza", async () => {
    vi.mocked(getSubscriptionStatus).mockResolvedValue("deleting" as never);
    vi.mocked(getDeletion).mockResolvedValue({ startedAt: null } as never);
    expect((await GET()).status).toBe(200);
  });

  it("rifiuta dopo la Partenza (startedAt scritto)", async () => {
    vi.mocked(getSubscriptionStatus).mockResolvedValue("deleting" as never);
    vi.mocked(getDeletion).mockResolvedValue({ startedAt: new Date() } as never);
    const res = await GET();
    expect(res.status).toBe(403);
    expect(buildMemberExport).not.toHaveBeenCalled();
  });

  it("rifiuta un'azienda in deleting senza la sua riga", async () => {
    vi.mocked(getSubscriptionStatus).mockResolvedValue("deleting" as never);
    expect((await GET()).status).toBe(403);
  });

  it("propaga il blocco della guardia", async () => {
    vi.mocked(requireUser).mockRejectedValue(new OrganizationLockedError("suspended", null));
    expect((await GET()).status).toBe(403);
  });

  it("registra un errore a meta' flusso senza dati personali", async () => {
    const stream = new Readable({ read() {} });
    vi.mocked(buildMemberExport).mockResolvedValue({ stream, fileName: "x.zip", counts: {} });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await GET();
    stream.emit("error", new Error("mario.rossi@test.it"));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(spy.mock.calls)).not.toContain("mario.rossi");
    spy.mockRestore();
  });
});
