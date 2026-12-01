import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateApiToken } from "@/lib/auth/api-token";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { requestOrganizationId } from "@/lib/auth/request-organization";
import { disconnectDb, platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { OrganizationLockedError, PermissionDeniedError } from "@/lib/errors";
import { hasModuleAccess } from "@/lib/access-control/core";
import { MODULE_KEYS } from "@/lib/access-control/modules";
import { listClients } from "@/modules/clients/client.service";
import { listCommunications } from "@/modules/communications/communication.service";
import { listEmailAccounts } from "@/modules/email-accounts/email-account.service";
import { getPersonalFinanceOverview } from "@/modules/personal-finance/personal-finance.service";
import { canEditSettings } from "@/modules/settings/settings.permissions";
import { getSettingsForActor } from "@/modules/settings/settings.service";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { listTasks } from "@/modules/tasks/task.service";
import * as noteRepo from "@/modules/notes/note.repository";
import { getClientTimeline } from "@/modules/timeline/timeline.service";
import { hasModuleAccess as hasAccess } from "@/lib/access-control/core";
import { seedSupportWorld, type SupportWorld } from "@/tests/integration/support-world";
import { resolveAuthUserFromTicket } from "../../../services/collab/auth";
import { signCollabTicket } from "@/lib/auth/session";

const { jar, auth, requestHeaders } = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  auth: vi.fn(),
  requestHeaders: { current: new Headers() },
}));
vi.mock("next/headers", async () => {
  const { makeCookieStore } = await import("@/tests/integration/support-world");
  return { headers: vi.fn(async () => requestHeaders.current), cookies: vi.fn(async () => makeCookieStore(jar)) };
});
vi.mock("@/auth", () => ({ auth }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
const { storagePut } = vi.hoisted(() => ({ storagePut: vi.fn() }));
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  createStorageProvider: () => ({ backend: "s3", put: storagePut }),
}));

import { SUPPORT_COOKIE } from "./support.constants";
import { SUPPORT_READABLE_MODULES } from "./support.modules";
import { clearSupportCache } from "./support.session";
import { clearEndedSessions } from "./support.session.service";

/**
 * L'attore sintetico della sessione di supporto, i controlli a ogni richiesta, le esclusioni e gli
 * effetti fuori dal database (task 15). I cookie si firmano con `AUTH_SECRET` di prova.
 */

let world: SupportWorld;
const HOUR = 3_600_000;
const NAMES = { visible: "Cliente Visibile", qursor: "Dati Di Qursor" };
let privateTitle = "";
let apiTokenId = "";
let publicNoteId = "";
let privateNoteId = "";
let clientId = "";
let privateTaskId = "";
let publicTaskId = "";

beforeAll(async () => {
  world = await seedSupportWorld();
  const tag = randomUUID().slice(0, 6);
  privateTitle = `Task riservato ${tag}`;
  clientId = (await platformDb.client.create({ data: { organizationId: world.clientOrgId, name: NAMES.visible } })).id;
  await platformDb.client.create({ data: { organizationId: world.adminOrgId, name: NAMES.qursor } });
  privateTaskId = (
    await platformDb.task.create({
      data: { organizationId: world.clientOrgId, title: privateTitle, code: `PRIV-${tag}`, ownerId: world.ownerId },
    })
  ).id;
  publicTaskId = (
    await platformDb.task.create({
      data: { organizationId: world.clientOrgId, title: "Task pubblico", code: `PUB-${tag}` },
    })
  ).id;
  for (const [id, title] of [[privateTaskId, `Task completato: ${privateTitle}`], [publicTaskId, "Task completato: Task pubblico"]]) {
    await platformDb.timelineEvent.create({
      data: { organizationId: world.clientOrgId, entityType: "Task", entityId: id!, clientId, type: "task_completed", title: title!, occurredAt: new Date() },
    });
  }
  privateNoteId = (
    await platformDb.note.create({
      data: { organizationId: world.clientOrgId, authorId: world.ownerId, title: "Nota riservata", content: "segreto", isPublic: false },
    })
  ).id;
  publicNoteId = (
    await platformDb.note.create({
      data: { organizationId: world.clientOrgId, authorId: world.ownerId, title: "Nota condivisa", content: "per tutti", isPublic: true },
    })
  ).id;
  await platformDb.timelineEvent.create({
    data: {
      organizationId: world.clientOrgId,
      entityType: "communication",
      entityId: "comm-timeline",
      clientId,
      type: "communication_logged",
      title: "Email: Oggetto riservato della posta",
      description: "Estratto del corpo della posta riservata",
      occurredAt: new Date(),
    },
  });
  await platformDb.timelineEvent.create({
    data: {
      organizationId: world.clientOrgId,
      entityType: "client",
      entityId: clientId,
      clientId,
      type: "client_created",
      title: "Cliente creato",
      occurredAt: new Date(),
    },
  });
  const account = await platformDb.emailAccount.create({
    data: {
      organizationId: world.clientOrgId,
      userId: world.ownerId,
      label: "Posta",
      emailAddress: `posta-${tag}@test.local`,
      encryptedPassword: "iv.cifrata.tag",
    },
  });
  await platformDb.communication.create({
    data: {
      organizationId: world.clientOrgId,
      kind: "email",
      direction: "inbound",
      subject: "Messaggio privato",
      body: "contenuto della posta",
      occurredAt: new Date(),
      toAddresses: account.emailAddress,
    },
  });
  await platformDb.personalClient.create({
    data: { organizationId: world.clientOrgId, userId: world.ownerId, name: "Cliente personale" },
  });
  await platformDb.organizationSettings.upsert({
    where: { organizationId: world.clientOrgId },
    create: {
      organizationId: world.clientOrgId,
      discordWebhookUrl: "https://discord.test/webhook/segreto",
    },
    update: { discordWebhookUrl: "https://discord.test/webhook/segreto" },
  });
  const { tokenHash } = generateApiToken("api");
  apiTokenId = (
    await platformDb.apiToken.create({
      data: { userId: world.adminId, organizationId: world.adminOrgId, name: "t", tokenHash, kind: "api" },
    })
  ).id;
  requestHeaders.current = new Headers();
  // Il primo import dinamico di "@/auth" (mock) non regge a query in parallelo: si scalda qui.
  auth.mockResolvedValue(world.session());
  await requestOrganizationId();
}, 60_000);

afterAll(async () => {
  invalidateEntitlements();
  for (const table of [
    "timelineEvent",
    "communication",
    "emailAccount",
    "personalClient",
    "note",
    "task",
    "client",
    "organizationSettings",
  ] as const) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (platformDb as any)[table].deleteMany({ where: { organizationId: { in: world.orgIds } } });
  }
  await platformDb.apiToken.deleteMany({ where: { id: apiTokenId } });
  await world.cleanup();
  await disconnectDb();
});

beforeEach(() => {
  jar.clear();
  clearSupportCache();
  clearEndedSessions();
  invalidateEntitlements();
  requestHeaders.current = new Headers();
  auth.mockResolvedValue(world.session());
  jar.set("authjs.session-token", "sessione-prova");
  jar.set(SUPPORT_COOKIE, world.cookie());
});

afterEach(async () => {
  // Ripristina il mondo: consenso vivo, flag e TOTP dell'amministratore, abbonamento attivo.
  await platformDb.supportAccessGrant.update({
    where: { id: world.grantId },
    data: { revokedAt: null, revokedById: null, expiresAt: new Date(Date.now() + 72 * HOUR) },
  });
  await platformDb.platformAdmin.upsert({
    where: { userId: world.adminId },
    create: { userId: world.adminId, grantedBy: "test" },
    update: {},
  });
  await platformDb.userTotp.upsert({
    where: { userId: world.adminId },
    create: { userId: world.adminId, secretEncrypted: "x", confirmedAt: new Date(Date.now() - 20 * HOUR) },
    update: { confirmedAt: new Date(Date.now() - 20 * HOUR) },
  });
  await platformDb.subscription.update({ where: { organizationId: world.clientOrgId }, data: { status: "active" } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: world.orgIds } } });
});

const endedRows = () =>
  platformDb.auditLog.count({ where: { organizationId: world.clientOrgId, action: "support.session_ended" } });

async function expectOrdinaryAdminContext() {
  const user = await getCurrentUser();
  expect(user).toMatchObject({ id: world.adminId, organizationId: world.adminOrgId, via: "ui" });
  expect(user?.support).toBeUndefined();
  expect(await requestOrganizationId()).toBe(world.adminOrgId);
}

describe("1. cookie forgiati e senza consenso", () => {
  it("firma sbagliata: ignorato, cancellato, la richiesta resta nel contesto dell'amministratore", async () => {
    jar.set(SUPPORT_COOKIE, world.cookie().replace(/.$/, (c) => (c === "A" ? "B" : "A")));
    await expectOrdinaryAdminContext();
    expect(jar.has(SUPPORT_COOKIE)).toBe(false);
  });

  it("exp passato: ignorato e cancellato", async () => {
    jar.set(SUPPORT_COOKIE, world.cookie({ exp: Date.now() - 1000 }));
    await expectOrdinaryAdminContext();
    expect(jar.has(SUPPORT_COOKIE)).toBe(false);
  });

  it("consenso di un'altra azienda: ignorato e cancellato", async () => {
    jar.set(SUPPORT_COOKIE, world.cookie({ organizationId: world.otherOrgId }));
    await expectOrdinaryAdminContext();
    expect(jar.has(SUPPORT_COOKIE)).toBe(false);
  });

  it("consenso inesistente o revocato: ignorato e cancellato", async () => {
    jar.set(SUPPORT_COOKIE, world.cookie({ grantId: "grant-inesistente" }));
    await expectOrdinaryAdminContext();
    expect(jar.has(SUPPORT_COOKIE)).toBe(false);
  });
});

describe("2. con consenso: i dati del cliente e solo quelli", () => {
  it("l'attore sintetico ha l'azienda del cliente, ruolo member, account macchina, canale support", async () => {
    const user = await getCurrentUser();
    expect(user).toMatchObject({
      id: world.adminId,
      organizationId: world.clientOrgId,
      role: "member",
      isServiceAccount: true,
      via: "support",
    });
    expect(user?.support?.grantId).toBe(world.grantId);
    expect(user?.support?.organizationName).toContain("Supporto Cliente");
    expect(await requestOrganizationId()).toBe(world.clientOrgId);
  });

  it("l'amministratore vede i clienti dell'azienda e non quelli di Qursor", async () => {
    const actor = (await getCurrentUser())!;
    const names = (await listClients(actor, {})).items.map((c) => c.name);
    expect(names).toContain(NAMES.visible);
    expect(names).not.toContain(NAMES.qursor);
  });

  it("un utente di un'altra azienda non vede niente di questo cliente (isolamento invariato)", async () => {
    jar.delete(SUPPORT_COOKIE);
    auth.mockResolvedValue({ user: { id: world.otherUserId, organizationId: world.otherOrgId, issuedAt: Date.now() } });
    const actor = (await getCurrentUser())!;
    const names = (await listClients(actor, {})).items.map((c) => c.name);
    expect(names).not.toContain(NAMES.visible);
  });

  it("i moduli: read sui moduli di lavoro, none su tutti gli altri", async () => {
    const actor = (await getCurrentUser())!;
    for (const key of MODULE_KEYS) {
      const readable = SUPPORT_READABLE_MODULES.includes(key);
      expect(hasModuleAccess(actor, key, "read"), key).toBe(readable);
      expect(hasModuleAccess(actor, key, "write"), key).toBe(false);
    }
    for (const key of ["personal_finance", "email_accounts", "communications", "settings", "users", "audit", "mcp", "file_shares"] as const) {
      expect(hasModuleAccess(actor, key, "read"), key).toBe(false);
    }
  });
});

describe("4. revoca immediata", () => {
  it("la revoca dell'owner vale alla richiesta dopo la cache e riporta all'amministratore", async () => {
    expect((await getCurrentUser())?.via).toBe("support");
    await platformDb.supportAccessGrant.update({ where: { id: world.grantId }, data: { revokedAt: new Date(), revokedById: world.ownerId } });
    // Dentro la cache di 5 secondi l'esito non cambia; passata la cache, la sessione e' finita.
    clearSupportCache();
    await expectOrdinaryAdminContext();
    expect(jar.has(SUPPORT_COOKIE)).toBe(false);
  });

  it("l'uscita automatica si scrive una volta sola nei due registri", async () => {
    await platformDb.supportAccessGrant.update({ where: { id: world.grantId }, data: { revokedAt: new Date() } });
    clearSupportCache();
    const cookie = world.cookie();
    for (let i = 0; i < 3; i++) {
      jar.set(SUPPORT_COOKIE, cookie);
      clearSupportCache();
      await getCurrentUser();
      await requestOrganizationId();
    }
    expect(await endedRows()).toBe(1);
    expect(await platformDb.platformAuditLog.count({ where: { organizationId: world.clientOrgId, action: "support.session_ended", reason: "consenso non piu' valido" } })).toBeGreaterThanOrEqual(1);
  });
});

describe("5. scadenze e perdita dei requisiti", () => {
  it("consenso scaduto: uscita", async () => {
    await platformDb.supportAccessGrant.update({ where: { id: world.grantId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expectOrdinaryAdminContext();
  });

  it("exp del cookie passato: uscita e riga di fine", async () => {
    jar.set(SUPPORT_COOKIE, world.cookie({ exp: Date.now() - 1 }));
    await expectOrdinaryAdminContext();
    expect(await endedRows()).toBe(1);
  });

  it("l'amministratore perde il flag: uscita", async () => {
    await platformDb.platformAdmin.delete({ where: { userId: world.adminId } });
    const user = await getCurrentUser();
    expect(user?.via).toBe("ui");
    expect(jar.has(SUPPORT_COOKIE)).toBe(false);
  });

  it("l'amministratore perde il TOTP: uscita", async () => {
    await platformDb.userTotp.delete({ where: { userId: world.adminId } });
    expect((await getCurrentUser())?.via).toBe("ui");
  });

  it("l'amministratore viene disattivato: nessuna sessione (ne' di supporto)", async () => {
    await platformDb.user.update({ where: { id: world.adminId }, data: { isActive: false } });
    try {
      expect(await getCurrentUser()).toBeNull();
    } finally {
      await platformDb.user.update({ where: { id: world.adminId }, data: { isActive: true } });
    }
  });

  it("la scadenza della sessione e' il minimo tra cookie e consenso", async () => {
    const soon = Date.now() + 2 * HOUR;
    jar.set(SUPPORT_COOKIE, world.cookie({ exp: soon }));
    const user = await getCurrentUser();
    expect(user?.support?.until.getTime()).toBe(soon);
  });
});

describe("6. esclusioni", () => {
  it("elementi privati: i task e le note riservati di un utente non si vedono", async () => {
    const actor = (await getCurrentUser())!;
    const tasks = (await listTasks(actor, {})).items.map((t) => t.title);
    expect(tasks).toContain("Task pubblico");
    expect(tasks).not.toContain(privateTitle);
    const visible = await noteRepo.visibleIds(actor.id, [publicNoteId, privateNoteId]);
    expect(visible.has(publicNoteId)).toBe(true);
    expect(visible.has(privateNoteId)).toBe(false);
  });

  it("finanza personale, caselle email e comunicazioni: permesso negato", async () => {
    const actor = (await getCurrentUser())!;
    await expect(getPersonalFinanceOverview(actor, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(listEmailAccounts(actor)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(listCommunications(actor, {} as never)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("impostazioni: il modulo settings e' escluso, la pagina e' 404, il webhook non esce", async () => {
    const actor = (await getCurrentUser())!;
    expect(hasAccess(actor, "settings", "read")).toBe(false);
    expect(canEditSettings(actor)).toBe(false);
    const { default: ImpostazioniPage } = await import("@/app/dashboard/impostazioni/page");
    await expect(ImpostazioniPage()).rejects.toThrow("NEXT_NOT_FOUND");
    const settings = JSON.stringify(await getSettingsForActor(actor));
    expect(settings).not.toContain("discord.test");
    // Importa la pagina Impostazioni: a freddo la compilazione supera i 5 s di default.
  }, 30_000);
});

describe("6b. le comunicazioni escono dalla timeline del cliente", () => {
  it("il supporto non vede oggetto ed estratto, gli altri eventi si", async () => {
    const actor = (await getCurrentUser())!;
    const events = await getClientTimeline(actor, clientId);
    expect(events.some((e) => e.type === "client_created")).toBe(true);
    expect(JSON.stringify(events)).not.toContain("Oggetto riservato");
    expect(JSON.stringify(events)).not.toContain("Estratto del corpo");
  });

  it("un membro senza il modulo comunicazioni non le vede, chi lo ha si", async () => {
    const base = { id: world.ownerId, role: "member" as const, isActive: true };
    const without = await withOrganization(world.clientOrgId, () =>
      getClientTimeline({ ...base, moduleAccess: { clients: "read", communications: "none" } }, clientId),
    );
    expect(JSON.stringify(without)).not.toContain("Oggetto riservato");
    const withModule = await withOrganization(world.clientOrgId, () =>
      getClientTimeline({ ...base, moduleAccess: { clients: "read", communications: "read" } }, clientId),
    );
    expect(JSON.stringify(withModule)).toContain("Oggetto riservato");
  });
});

describe("6c. i task privati escono dalla timeline del cliente", () => {
  it("il supporto vede l'evento del task pubblico e non quello del task privato", async () => {
    const actor = (await getCurrentUser())!;
    const json = JSON.stringify(await getClientTimeline(actor, clientId));
    expect(json).toContain("Task completato: Task pubblico");
    expect(json).not.toContain(privateTitle);
  });

  it("un membro diverso dal proprietario non lo vede, il proprietario si", async () => {
    const access = { moduleAccess: { clients: "read", tasks: "read" } } as const;
    const other = await withOrganization(world.clientOrgId, () =>
      getClientTimeline({ id: "altro-membro", role: "member", isActive: true, ...access }, clientId),
    );
    expect(JSON.stringify(other)).not.toContain(privateTitle);
    expect(JSON.stringify(other)).toContain("Task completato: Task pubblico");
    const proprietario = await withOrganization(world.clientOrgId, () =>
      getClientTimeline({ id: world.ownerId, role: "member", isActive: true, ...access }, clientId),
    );
    expect(JSON.stringify(proprietario)).toContain(privateTitle);
  });
});

describe("7. effetti fuori dal database", () => {
  it("lo storage non riceve scritture (stub senza PUT) e il caricamento e' rifiutato", async () => {
    const { uploadDirectFile } = await import("@/modules/attachments/attachment.service");
    const actor = (await getCurrentUser())!;
    const file = { fileName: "a.txt", mimeType: "text/plain", data: Buffer.from("x"), size: 1 };
    await expect(uploadDirectFile(actor, {}, file)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(storagePut).not.toHaveBeenCalled();
  });

  it("il layout della dashboard non reindirizza alla pagina di blocco, e mostra il banner", async () => {
    await platformDb.subscription.update({ where: { organizationId: world.clientOrgId }, data: { status: "suspended" } });
    invalidateEntitlements();
    const { default: DashboardLayout } = await import("@/app/dashboard/layout");
    const tree = await DashboardLayout({ children: null });
    // Nessun redirect (avrebbe lanciato) e il banner e' nell'albero.
    const found = (node: unknown, depth = 0): boolean => {
      if (!node || typeof node !== "object" || depth > 6) return false;
      const props = (node as { props?: Record<string, unknown> }).props;
      if (props && typeof props.organizationName === "string" && props.organizationName.includes("Supporto Cliente")) return true;
      const children = props?.children;
      return (Array.isArray(children) ? children : [children]).some((c) => found(c, depth + 1));
    };
    expect(found(tree)).toBe(true);
  }, 60_000);

  it("il ticket del collab torna 403", async () => {
    const { GET } = await import("@/app/api/v1/collab/ticket/route");
    const res = await GET();
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).not.toContain("ticket\":\"");
  });

  it("il flusso SSE delle notifiche torna 403", async () => {
    const { GET } = await import("@/app/api/v1/notifications/events/route");
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it("il sidecar rifiuta comunque un ticket con un userId che non e' membro", async () => {
    const ticket = signCollabTicket(
      { userId: world.adminId, organizationId: world.clientOrgId, iat: Date.now(), exp: Date.now() + 60_000 },
      process.env.AUTH_SECRET as string,
    );
    expect(await resolveAuthUserFromTicket(ticket)).toBeNull();
  });
});

describe("9. il cookie vale solo per l'amministratore indicato, e non con un Bearer", () => {
  it("un altro utente con quel cookie: ignorato e cancellato", async () => {
    auth.mockResolvedValue({ user: { id: world.otherUserId, organizationId: world.otherOrgId, issuedAt: Date.now() } });
    const user = await getCurrentUser();
    expect(user).toMatchObject({ id: world.otherUserId, via: "ui" });
    expect(await requestOrganizationId()).toBe(world.otherOrgId);
    expect(jar.has(SUPPORT_COOKIE)).toBe(false);
  });

  it("con un Bearer (nessuna sessione) il cookie non vale", async () => {
    const { token, tokenHash } = generateApiToken("api");
    const row = await platformDb.apiToken.create({
      data: { userId: world.adminId, organizationId: world.adminOrgId, name: "bearer", tokenHash, kind: "api" },
    });
    try {
      auth.mockResolvedValue(null);
      requestHeaders.current = new Headers({ authorization: `Bearer ${token}` });
      const user = await getCurrentUser();
      expect(user).toMatchObject({ id: world.adminId, organizationId: world.adminOrgId });
      expect(user?.via).not.toBe("support");
      expect(await requestOrganizationId()).toBe(world.adminOrgId);
    } finally {
      await platformDb.apiToken.delete({ where: { id: row.id } });
    }
  });
});

describe("10. azienda bloccata", () => {
  it("la sessione di supporto legge comunque, un utente normale no", async () => {
    await platformDb.subscription.update({ where: { organizationId: world.clientOrgId }, data: { status: "suspended" } });
    invalidateEntitlements();
    const actor = await requireUser();
    expect(actor.via).toBe("support");
    const names = (await listClients(actor, {})).items.map((c) => c.name);
    expect(names).toContain(NAMES.visible);
    // Un membro dell'azienda, senza supporto, e' respinto.
    jar.delete(SUPPORT_COOKIE);
    auth.mockResolvedValue({ user: { id: world.ownerId, organizationId: world.clientOrgId, issuedAt: Date.now() } });
    await expect(requireUser()).rejects.toBeInstanceOf(OrganizationLockedError);
  });
});
