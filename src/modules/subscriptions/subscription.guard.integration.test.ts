import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { batch, disconnectDb, platformDb, prisma, transaction } from "@/lib/db";
import { OrganizationLockedError } from "@/lib/errors";
import { withOrganization, withWriteExemption } from "@/lib/organization-context";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { invalidateEntitlements } from "./subscription.entitlements";

/**
 * La guardia di blocco sul database vero, con i ruoli (hub_app soggetto alla RLS): A e' un'azienda
 * con la prova scaduta, B e' attiva. La guardia legge lo stato con `getEntitlements`, che tiene la
 * riga dell'abbonamento 15 secondi: un'azienda puo' quindi scrivere fino a 15 secondi dopo la
 * scadenza. I test cambiano lo stato e invalidano la cache, come farebbe chi cambia l'abbonamento.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

import { auth } from "@/auth";
import { requireUser } from "@/lib/auth";
import { GET as listTasks } from "@/app/api/v1/tasks/route";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { respondToMcp } from "@/modules/mcp/mcp.service";

const DAY = 86_400_000;
let A = "";
let B = "";
const userId = "u-zinteg-guard";
const orgIds: string[] = [];

type Status = "trial" | "active" | "suspended" | "deleting";
async function setState(organizationId: string, status: Status, trialEndsAt: Date | null, currentPeriodEndsAt: Date | null = null) {
  await platformDb.subscription.update({ where: { organizationId }, data: { status, trialEndsAt, currentPeriodEndsAt } });
  invalidateEntitlements(organizationId);
}
const lockA = () => setState(A, "trial", new Date(Date.now() - DAY));

beforeAll(async () => {
  A = (await createTestOrganization({ data: { name: "ZIntegTest Guard A" } })).id;
  B = (await createTestOrganization({ data: { name: "ZIntegTest Guard B" } })).id;
  orgIds.push(A, B);
  await lockA();
  await platformDb.user.upsert({
    where: { id: userId },
    create: { id: userId, name: "Guard", email: "u-zinteg-guard@test.local" },
    update: {},
  });
  await platformDb.membership.create({ data: { organizationId: A, userId, role: Role.owner } });
  // Le impostazioni esistono gia' (nascono con la prima visita): `getOrCreate` scrive solo se la riga manca.
  await platformDb.organizationSettings.create({ data: { organizationId: A, mcpEnabled: true } });
}, 60_000);

afterEach(async () => {
  vi.useRealTimers();
  await lockA();
});

afterAll(async () => {
  for (const id of orgIds) {
    await platformDb.attachment.deleteMany({ where: { organizationId: id } });
    await platformDb.exportJob.deleteMany({ where: { organizationId: id } });
    await platformDb.notification.deleteMany({ where: { organizationId: id } });
    await platformDb.auditLog.deleteMany({ where: { organizationId: id } });
    await platformDb.client.deleteMany({ where: { organizationId: id } });
    await platformDb.tag.deleteMany({ where: { organizationId: id } });
    await platformDb.fileShare.deleteMany({ where: { organizationId: id } });
    await platformDb.organizationSettings.deleteMany({ where: { organizationId: id } });
  }
  await platformDb.membership.deleteMany({ where: { userId } });
  await platformDb.user.deleteMany({ where: { id: userId } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await disconnectDb();
}, 60_000);

const inA = <T>(fn: () => Promise<T>) => withOrganization(A, fn);
const inB = <T>(fn: () => Promise<T>) => withOrganization(B, fn);
const tagCount = (id: string) => platformDb.tag.count({ where: { organizationId: id } });
const attachment = () =>
  prisma.attachment.create({
    data: { fileName: "z.txt", storageBackend: "s3", storageKey: "org/z/z.txt", fileSize: 1, mimeType: "text/plain" },
  });

describe("scritture con l'azienda bloccata", () => {
  it("in A la creazione e' rifiutata e non lascia righe, in B riesce", async () => {
    await expect(inA(() => prisma.tag.create({ data: { name: "zg-blocco" } }))).rejects.toMatchObject({
      code: "ORGANIZATION_LOCKED",
      httpStatus: 402,
    });
    await expect(inA(() => prisma.tag.create({ data: { name: "zg-blocco" } }))).rejects.toBeInstanceOf(OrganizationLockedError);
    expect(await tagCount(A)).toBe(0);
    await inB(() => prisma.tag.create({ data: { name: "zg-ok" } }));
    expect(await tagCount(B)).toBe(1);
  });

  it("ogni operazione di scrittura e il SQL grezzo che scrive sono rifiutati", async () => {
    await expect(inA(() => prisma.tag.createMany({ data: [{ name: "zg-1" }] }))).rejects.toBeInstanceOf(OrganizationLockedError);
    await expect(inA(() => prisma.tag.updateMany({ where: {}, data: { color: "x" } }))).rejects.toBeInstanceOf(OrganizationLockedError);
    await expect(inA(() => prisma.tag.deleteMany({}))).rejects.toBeInstanceOf(OrganizationLockedError);
    await expect(
      inA(() => prisma.tag.upsert({ where: { id: "x" }, create: { name: "zg-u" }, update: {} })),
    ).rejects.toBeInstanceOf(OrganizationLockedError);
    await expect(inA(() => prisma.$executeRaw`UPDATE "Tag" SET "color" = 'x'`)).rejects.toBeInstanceOf(OrganizationLockedError);
    // Una lettura grezza passa.
    await expect(inA(() => prisma.$queryRaw`SELECT 1 AS x`)).resolves.toBeTruthy();
  });

  it("transaction(): niente scritto, il controllo e' all'inizio; batch() uguale", async () => {
    await expect(
      inA(() =>
        transaction(async (tx) => {
          await tx.client.create({ data: { name: "zg-cliente" } });
          await tx.tag.create({ data: { name: "zg-tx" } });
        }),
      ),
    ).rejects.toBeInstanceOf(OrganizationLockedError);
    await expect(inA(() => batch([prisma.tag.create({ data: { name: "zg-b" } })]))).rejects.toBeInstanceOf(OrganizationLockedError);
    expect(await tagCount(A)).toBe(0);
    expect(await platformDb.client.count({ where: { organizationId: A } })).toBe(0);
  });

  it("un flusso senza transazione: la prima scrittura lancia, la seconda non parte", async () => {
    let secondStarted = false;
    const flow = inA(async () => {
      await prisma.client.create({ data: { name: "zg-flusso" } });
      secondStarted = true;
      await prisma.tag.create({ data: { name: "zg-flusso" } });
    });
    await expect(flow).rejects.toBeInstanceOf(OrganizationLockedError);
    expect(secondStarted).toBe(false);
    expect(await tagCount(A)).toBe(0);
  });

  it("una scheda aperta dopo la scadenza: scrive finche' la prova dura, poi no (cache invalidata)", async () => {
    // Fino a 15 secondi dopo la scadenza una scrittura puo' ancora passare: e' il costo della cache.
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = new Date("2026-10-07T10:00:00Z");
    vi.setSystemTime(start);
    await setState(A, "trial", new Date(start.getTime() + 1000));
    await inA(() => prisma.tag.create({ data: { name: "zg-prima" } }));
    vi.setSystemTime(new Date(start.getTime() + 2000));
    invalidateEntitlements(A);
    await expect(inA(() => prisma.tag.create({ data: { name: "zg-dopo" } }))).rejects.toBeInstanceOf(OrganizationLockedError);
    vi.useRealTimers();
    await platformDb.tag.deleteMany({ where: { organizationId: A } });
  });

  it("le eccezioni: audit, notifiche e export si scrivono anche da bloccata", async () => {
    await inA(async () => {
      await prisma.auditLog.create({ data: { action: "zg.test", entityType: "Test", entityId: "1" } });
      await prisma.notification.create({ data: { userId, type: "export_ready", title: "zg", url: "/dashboard", entityType: "ExportJob", entityId: "1" } });
      await prisma.exportJob.create({ data: { requestedById: userId } });
    });
    expect(await platformDb.auditLog.count({ where: { organizationId: A, action: "zg.test" } })).toBe(1);
  });

  it("withWriteExemption(exports): passa con locked e suspended, non con deleting", async () => {
    await inA(() => withWriteExemption("exports", attachment));
    await setState(A, "suspended", null);
    await inA(() => withWriteExemption("exports", attachment));
    await setState(A, "deleting", null);
    await expect(inA(() => withWriteExemption("exports", attachment))).rejects.toMatchObject({
      code: "ORGANIZATION_DELETING",
      httpStatus: 403,
    });
    // Senza l'eccezione, locked rifiuta.
    await lockA();
    await expect(inA(attachment)).rejects.toBeInstanceOf(OrganizationLockedError);
    expect(await platformDb.attachment.count({ where: { organizationId: A } })).toBe(2);
  });

  it("le letture passano da bloccata", async () => {
    await expect(inA(() => prisma.task.findMany())).resolves.toEqual([]);
    await expect(inA(() => prisma.tag.count())).resolves.toBe(0);
  });

  it("suspended e deleting hanno il loro codice, con 403", async () => {
    await setState(A, "suspended", null);
    await expect(inA(() => prisma.tag.create({ data: { name: "zg-s" } }))).rejects.toMatchObject({
      code: "ORGANIZATION_SUSPENDED",
      httpStatus: 403,
    });
    await setState(A, "deleting", null);
    await expect(inA(() => prisma.tag.create({ data: { name: "zg-d" } }))).rejects.toMatchObject({
      code: "ORGANIZATION_DELETING",
      httpStatus: 403,
    });
  });

  it("Qursor (default-organization) non e' mai bloccata dai valori di prova", async () => {
    const { getEntitlements } = await import("./subscription.entitlements");
    // Anche tra un secolo: nessuna data, override -1.
    const far = new Date("2126-01-01T00:00:00Z");
    const e = await getEntitlements("default-organization", far);
    expect(e.state).toBe("active");
    expect(e.writable).toBe(true);
    expect(e.limits).toEqual({ storageBytes: null, users: null });
    await withOrganization("default-organization", async () => {
      const tag = await prisma.tag.create({ data: { name: "zg-qursor" } });
      await prisma.tag.delete({ where: { id: tag.id } });
    });
  });
});

describe("creazione di default delle impostazioni", () => {
  it("in un'azienda bloccata e senza riga la lettura crea la riga; una scrittura vera resta rifiutata", async () => {
    const { getOrCreate } = await import("@/modules/settings/settings.repository");
    const C = (await createTestOrganization({ data: { name: "ZIntegTest Guard C" } })).id;
    orgIds.push(C);
    await setState(C, "trial", new Date(Date.now() - DAY));
    expect(await platformDb.organizationSettings.count({ where: { organizationId: C } })).toBe(0);
    await expect(withOrganization(C, () => getOrCreate())).resolves.toBeTruthy();
    expect(await platformDb.organizationSettings.count({ where: { organizationId: C } })).toBe(1);
    // Una scrittura vera passa dalla guardia e lancia.
    await expect(
      withOrganization(C, () => prisma.organizationSettings.update({ where: { organizationId: C }, data: { mcpEnabled: true } })),
    ).rejects.toBeInstanceOf(OrganizationLockedError);
    // Fuori da quella creazione, ogni altro modello resta protetto.
    await expect(withOrganization(C, () => prisma.tag.create({ data: { name: "zg-c" } }))).rejects.toBeInstanceOf(OrganizationLockedError);
  });
});

describe("link pubblici", () => {
  it("azienda bloccata: stessa risposta di un link che non esiste; azienda attiva: funziona", async () => {
    const share = (organizationId: string, publicToken: string) =>
      platformDb.fileShare.create({ data: { organizationId, type: "download", title: "zg", publicToken, passwordHash: "x" } });
    await share(A, "zg-token-bloccata");
    await share(B, "zg-token-attiva");
    const run = (token: string) => withPublicTokenOrganization("fileShare", token, async () => "dentro", () => "non trovato");
    for (const apply of [() => lockA(), () => setState(A, "suspended", null), () => setState(A, "deleting", null)]) {
      await apply();
      await expect(run("zg-token-bloccata")).resolves.toBe("non trovato");
    }
    await expect(run("zg-token-attiva")).resolves.toBe("dentro");
    await expect(run("zg-token-inesistente")).resolves.toBe("non trovato");
    // Una volta riattivata, il link torna a servire.
    await setState(A, "active", null, new Date(Date.now() + DAY));
    await expect(run("zg-token-bloccata")).resolves.toBe("dentro");
  });
});

describe("requireUser", () => {
  const session = () => vi.mocked(auth).mockResolvedValue({ user: { id: userId, organizationId: A } } as never);

  it("lancia per locked; con allowLocked passa; deleting lancia anche con allowLocked", async () => {
    session();
    await expect(requireUser()).rejects.toMatchObject({ code: "ORGANIZATION_LOCKED" });
    await expect(requireUser({ allowLocked: true })).resolves.toMatchObject({ id: userId, organizationId: A });
    await setState(A, "suspended", null);
    await expect(requireUser()).rejects.toMatchObject({ code: "ORGANIZATION_SUSPENDED" });
    await expect(requireUser({ allowLocked: true })).resolves.toMatchObject({ id: userId });
    await setState(A, "deleting", null);
    await expect(requireUser({ allowLocked: true })).rejects.toMatchObject({ code: "ORGANIZATION_DELETING" });
  });

  it("un'azienda attiva passa", async () => {
    await setState(A, "active", null, new Date(Date.now() + DAY));
    session();
    await expect(requireUser()).resolves.toMatchObject({ id: userId });
  });
});

describe("API e MCP", () => {
  it("una rotta /api/v1 risponde 402 con l'envelope", async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: userId, organizationId: A } } as never);
    const { NextRequest } = await import("next/server");
    const res = await withOrganization(A, () => listTasks(new NextRequest("http://test/api/v1/tasks")));
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.error.code).toBe("ORGANIZATION_LOCKED");
    expect(body.error.details.state).toBe("locked");
  });

  it("MCP: tools/call con l'azienda bloccata risponde isError in italiano, non un 500", async () => {
    const call = new Request("http://test/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-real-ip": "203.0.113.77" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_tasks", arguments: {} } }),
    });
    const res = await respondToMcp(
      async () => ({ id: userId, role: Role.owner, isActive: true, moduleAccess: { mcp: "write" }, organizationId: A }),
      call,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toMatch(/prova è finita/);
  });
});
