import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// recent-auth importa la sessione di NextAuth, che fuori da Next non si carica: la conferma qui e' iniettata.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
const deletedKeys = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/storage", () => ({
  createStorageProvider: () => ({
    deleteMany: async (keys: string[]) => {
      deletedKeys.push(...keys);
      return { deleted: keys.length };
    },
    put: async () => undefined,
  }),
}));

import type { AuthUser } from "@/lib/access-control/core";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { displayUserName } from "@/lib/user-name";
import { resolveUserNames } from "@/modules/users/user.service";
import { runPendingStorageOps } from "@/modules/subscriptions/subscription.cron.cleanup";
import { changeRole, setActive } from "@/modules/users/user.service";
import { getMemberExitSummary, leaveOrganization } from "./member-exit.service";

/** Aziende e utenti creati dal test. Mai `default-organization`. */
const tag = `zmx${Date.now().toString(36)}`;
const orgs: string[] = [];
const users: string[] = [];
const okConfirm = vi.fn(async () => undefined);
const hooks = { confirm: okConfirm };

async function makeOrg(n: string, status: "active" | "suspended" = "active") {
  const id = `${tag}-${n}`;
  orgs.push(id);
  await createTestOrganization({ data: { id, name: `Azienda ${id}` } });
  await platformDb.subscription.update({ where: { organizationId: id }, data: { status } });
  return id;
}
async function makeUser(n: string, organizationId: string, role: "owner" | "member" = "owner", extra: { isServiceAccount?: boolean } = {}) {
  const u = await platformDb.user.create({ data: { name: `U ${n}`, email: `${organizationId}-${n}@test.local`, ...extra } });
  users.push(u.id);
  await platformDb.membership.create({ data: { userId: u.id, organizationId, role } });
  return { id: u.id, email: u.email, actor: { id: u.id, role, isActive: true, via: "ui" } as AuthUser };
}
const input = (email: string) => ({ confirmEmail: email, exportConfirmed: false, skipExport: true });
const leave = (org: string, u: { actor: AuthUser; email: string }, over: Partial<ReturnType<typeof input>> = {}) =>
  withOrganization(org, () => leaveOrganization(u.actor, { ...input(u.email), ...over }, hooks));
const memberships = (org: string) => platformDb.membership.count({ where: { organizationId: org } });

afterAll(async () => {
  const w = { organizationId: { in: orgs } };
  await platformDb.notification.deleteMany({ where: w });
  await platformDb.invitation.deleteMany({ where: w });
  await platformDb.apiToken.deleteMany({ where: w });
  await platformDb.attachment.deleteMany({ where: w });
  await platformDb.collabDoc.deleteMany({ where: w });
  await platformDb.note.deleteMany({ where: w });
  await platformDb.task.deleteMany({ where: w });
  await platformDb.quote.deleteMany({ where: w });
  await platformDb.client.deleteMany({ where: w });
  await platformDb.emailAccount.deleteMany({ where: w });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgs } } });
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: { in: orgs } } });
  await platformDb.pendingStorageOp.deleteMany({ where: { key: { contains: tag } } });
  await platformDb.membership.deleteMany({ where: { organizationId: { in: orgs } } });
  await deleteTestOrganizations({ where: { id: { in: orgs } } });
  await platformDb.platformAdmin.deleteMany({ where: { userId: { in: users } } });
  await platformDb.user.deleteMany({ where: { id: { in: users } } });
});
beforeAll(() => {
  okConfirm.mockClear();
});

describe("leaveOrganization", () => {
  it("uscita completa: membership tolta, account anonimizzato, audit senza nomi", async () => {
    const o = await makeOrg("a");
    const boss = await makeUser("boss", o);
    const m = await makeUser("m", o, "member");
    await leave(o, m);
    expect(await platformDb.membership.count({ where: { userId: m.id } })).toBe(0);
    const row = await platformDb.user.findUniqueOrThrow({ where: { id: m.id } });
    expect(row).toMatchObject({ name: "Ex membro", email: `ex-${m.id}@invalid`, isActive: false, erasedFromOrganizationId: o });
    const audit = await platformDb.auditLog.findFirst({ where: { organizationId: o, action: "organization.member_left" } });
    expect(audit?.entityId).toBe(m.id);
    expect(audit?.after).toEqual({ role: "member" });
    expect(JSON.stringify(audit)).not.toContain(m.email);
    expect(await memberships(o)).toBe(1);
    expect(boss.id).toBeTruthy();
  });

  it("rifiuta: ultimo owner, amministratore, account macchina, senza scelta sull'esportazione, email sbagliata, token", async () => {
    const o = await makeOrg("b");
    const last = await makeUser("last", o);
    await expect(leave(o, last)).rejects.toThrow("ultimo owner");
    const adm = await makeUser("adm", o, "member");
    await platformDb.platformAdmin.create({ data: { userId: adm.id, grantedBy: "test" } });
    await expect(leave(o, adm)).rejects.toThrow("amministratore");
    const bot = await makeUser("bot", o, "member", { isServiceAccount: true });
    await expect(leave(o, bot)).rejects.toThrow("account macchina");
    const m = await makeUser("m", o, "member");
    await expect(leave(o, m, { skipExport: false, exportConfirmed: false })).rejects.toThrow("Scarica");
    await expect(leave(o, m, { confirmEmail: "altro@test.local" })).rejects.toThrow("email");
    await expect(
      withOrganization(o, () => leaveOrganization({ ...m.actor, via: "api" }, input(m.email), hooks)),
    ).rejects.toThrow("solo dall'app");
    expect(await memberships(o)).toBe(4);
  });

  it("password sbagliata: non cambia niente", async () => {
    const o = await makeOrg("c");
    await makeUser("boss", o);
    const m = await makeUser("m", o, "member");
    const bad = vi.fn(async () => {
      throw new Error("Password non corretta");
    });
    await expect(withOrganization(o, () => leaveOrganization(m.actor, input(m.email), { confirm: bad }))).rejects.toThrow("Password");
    expect(await platformDb.user.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ name: `U m`, isActive: true });
    expect(await memberships(o)).toBe(2);
  });

  it("dopo startedAt rifiutata e non tocca niente; prima di startedAt (e in un'azienda sospesa) ammessa", async () => {
    const o = await makeOrg("d");
    await makeUser("boss", o);
    const m = await makeUser("m", o, "member");
    const m2 = await makeUser("m2", o, "member");
    const base = { organizationId: o, origin: "owner", requestedAt: new Date(), scheduledFor: new Date(), previousStatus: "active" as const, state: "running" };
    await platformDb.organizationDeletion.create({ data: { ...base, startedAt: new Date() } });
    await expect(leave(o, m)).rejects.toThrow("in corso");
    expect(await platformDb.user.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ isActive: true });
    await platformDb.organizationDeletion.update({ where: { organizationId: o }, data: { startedAt: null, state: "scheduled" } });
    await leave(o, m2);
    expect(await platformDb.membership.count({ where: { userId: m2.id } })).toBe(0);
    const s = await makeOrg("s", "suspended");
    await makeUser("sboss", s);
    const sm = await makeUser("sm", s, "member");
    await leave(s, sm);
    expect(await platformDb.membership.count({ where: { userId: sm.id } })).toBe(0);
  });

  it("la Partenza che scrive startedAt e l'uscita si serializzano: l'uscita aspetta e poi rifiuta", async () => {
    const o = await makeOrg("p");
    await makeUser("boss", o);
    const m = await makeUser("m", o, "member");
    await platformDb.organizationDeletion.create({
      data: { organizationId: o, origin: "owner", requestedAt: new Date(), scheduledFor: new Date(), previousStatus: "active", state: "scheduled" },
    });
    let release: () => void = () => undefined;
    let held: () => void = () => undefined;
    const holding = new Promise<void>((r) => (held = r));
    const gate = new Promise<void>((r) => (release = r));
    const starter = platformDb.$transaction(async (tx) => {
      await tx.organizationDeletion.update({ where: { organizationId: o }, data: { startedAt: new Date(), state: "running" } });
      held();
      await gate;
    });
    await holding;
    const exit = leave(o, m);
    const settled = vi.fn();
    void exit.then(settled, settled);
    await new Promise((r) => setTimeout(r, 300));
    expect(settled).not.toHaveBeenCalled();
    release();
    await starter;
    await expect(exit).rejects.toThrow("in corso");
    expect(await platformDb.membership.count({ where: { userId: m.id } })).toBe(1);
  });

  it("due owner che escono insieme: ne resta uno", async () => {
    const o = await makeOrg("e");
    const a = await makeUser("a", o);
    const b = await makeUser("b", o);
    const r = await Promise.allSettled([leave(o, a), leave(o, b)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await memberships(o)).toBe(1);
  });

  it("due uscite dello stesso utente: una sola riesce", async () => {
    const o = await makeOrg("f");
    await makeUser("boss", o);
    const m = await makeUser("m", o, "member");
    const r = await Promise.allSettled([leave(o, m), leave(o, m)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("un owner che esce mentre l'altro viene retrocesso o disattivato: ne resta uno", async () => {
    for (const how of ["role", "active"] as const) {
      const o = await makeOrg(`g${how}`);
      const a = await makeUser("a", o);
      const b = await makeUser("b", o);
      const other = how === "role"
        ? withOrganization(o, () => changeRole(a.actor, { userId: b.id, role: "member" }))
        : withOrganization(o, () => setActive(b.actor, { userId: b.id, isActive: false }));
      const r = await Promise.allSettled([leave(o, a), other]);
      const owners = await platformDb.membership.count({ where: { organizationId: o, role: "owner", user: { isActive: true } } });
      expect(owners, how).toBeGreaterThanOrEqual(1);
      expect(r.length).toBe(2);
    }
  });
});

describe("effetti dell'uscita: inviti, token, file, documenti, avvisi", () => {
  it("revoca gli inviti suoi, toglie token, note e file, avvisa gli owner senza nome", async () => {
    const o = await makeOrg("e1");
    const boss = await makeUser("boss", o);
    const m = await makeUser("m", o, "member");
    const other = await makeUser("other", o, "member");
    const inv = (n: string, invitedById: string, status: "pending" | "accepted" = "pending") =>
      platformDb.invitation.create({
        data: { organizationId: o, email: `${n}-${tag}@x.test`, name: `Nome ${n}`, tokenHash: `${tag}-${o}-${n}`, expiresAt: new Date(Date.now() + 1e9), invitedById, status, ...(status === "accepted" ? { acceptedUserId: m.id, acceptedAt: new Date() } : {}) },
      });
    const mine = await inv("mine", m.id);
    const theirs = await inv("theirs", other.id);
    const accepted = await inv("acc", boss.id, "accepted");
    for (const [u, n] of [[m, "m"], [other, "o"]] as const) {
      await platformDb.apiToken.create({ data: { organizationId: o, userId: u.id, name: n, tokenHash: `${tag}-${o}-tok-${n}` } });
    }
    const note = await platformDb.note.create({ data: { organizationId: o, authorId: m.id, content: "privata", isPublic: false } });
    await platformDb.collabDoc.create({ data: { organizationId: o, name: `note:${note.id}`, state: Buffer.from([1]) } });
    const key = `org/${o}/notes/${tag}-allegato.pdf`;
    await platformDb.attachment.create({
      data: { organizationId: o, entityType: "note", entityId: note.id, fileName: "a.pdf", storageBackend: "s3", storageKey: key, fileSize: 1, mimeType: "application/pdf", uploadedById: m.id },
    });
    await platformDb.task.create({ data: { organizationId: o, code: `TASK-${tag}`, title: "assegnato", assignedToId: m.id } });
    const sigKey = `org/${o}/users/${tag}-firma.png`;
    await platformDb.userProfile.create({ data: { userId: m.id, signatureStorageKey: sigKey } });
    await platformDb.emailAccount.create({ data: { organizationId: o, userId: m.id, label: "x", emailAddress: `${tag}@mail.test`, encryptedPassword: "enc" } });
    const cl = await platformDb.client.create({ data: { organizationId: o, name: `Cl ${tag}` } });
    await platformDb.quote.create({ data: { organizationId: o, clientId: cl.id, issuedByUserId: m.id, number: `Q-${tag}`, issuerTaxRegime: "ordinario" } });
    const sent: { to: string; text: string; subject: string }[] = [];

    const result = await withOrganization(o, () => leaveOrganization(m.actor, input(m.email), { ...hooks, sendMail: (x) => sent.push(x) }));

    expect(result).toEqual({ clearSession: true, redirectTo: "/login?uscito=1" });
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { id: mine.id } })).status).toBe("revoked");
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe("pending");
    expect(await platformDb.apiToken.count({ where: { organizationId: o, userId: m.id } })).toBe(0);
    expect(await platformDb.apiToken.count({ where: { organizationId: o, userId: other.id } })).toBe(1);
    expect(await platformDb.note.count({ where: { id: note.id } })).toBe(0);
    expect(await platformDb.collabDoc.count({ where: { name: `note:${note.id}` } })).toBe(0);
    expect(await platformDb.pendingStorageOp.findUnique({ where: { key } })).toMatchObject({ op: "delete" });

    const notices = await platformDb.notification.findMany({ where: { organizationId: o } });
    expect(notices.map((n) => n.userId)).toEqual([boss.id]);
    expect(JSON.stringify(notices)).not.toContain("U m");
    const toBoss = sent.find((x) => x.to === boss.email)!;
    expect(toBoss.text).toContain("U m");
    expect(toBoss.text).toContain("Task che aveva assegnati: 1");
    expect(toBoss.text).toContain("Preventivi in bozza che aveva emesso: 1");
    expect(await platformDb.emailAccount.count({ where: { organizationId: o, userId: m.id } })).toBe(0);
    expect(await platformDb.pendingStorageOp.findUnique({ where: { key: sigKey } })).toMatchObject({ op: "delete" });
    deletedKeys.length = 0;
    await runPendingStorageOps();
    expect(deletedKeys).toEqual(expect.arrayContaining([key, sigKey]));
    expect(await platformDb.pendingStorageOp.count({ where: { key: { in: [key, sigKey] } } })).toBe(0);
    expect(await platformDb.invitation.findUniqueOrThrow({ where: { id: accepted.id } })).toMatchObject({ name: "Ex membro", email: `ex-${m.id}@invalid` });
    const toSelf = sent.find((x) => x.to === m.email)!;
    expect(toSelf.subject).toContain("account è stato cancellato");
    expect(toSelf.text).not.toContain("http");

    const pa = await platformDb.platformAuditLog.findFirst({ where: { organizationId: o, action: "account.erased" } });
    expect(pa).toMatchObject({ actorEmail: null, actorUserId: null, entityId: m.id });
    expect(JSON.stringify(pa)).not.toContain(m.email);
    expect(notices[0]!.type).toBe("member_left");
    expect(notices[0]!.url).toBe("/dashboard/utenti");
    // L'etichetta: il risolutore dei nomi mostra Ex membro per chi e' uscito.
    const names = await withOrganization(o, () => resolveUserNames([m.id, boss.id]));
    expect(names.has(m.id)).toBe(false);
    expect(displayUserName(names.get(m.id))).toBe("Ex membro");
    expect(names.get(boss.id)).toBe("U boss");
  });
});

describe("uscita: chi ha un'altra azienda", () => {
  it("esce da A restando in B: inviti di A anonimizzati, nessun account.erased, email senza \"account cancellato\", account vivo", async () => {
    const a = await makeOrg("mxa");
    const b = await makeOrg("mxb");
    const boss = await makeUser("boss", a);
    const m = await makeUser("m", a, "member");
    await platformDb.membership.create({ data: { userId: m.id, organizationId: b, role: "member" } });
    const invite = (org: string) =>
      platformDb.invitation.create({
        data: { organizationId: org, email: `acc-${org}@x.test`, name: "Nome vero", tokenHash: `${tag}-${org}-acc`, expiresAt: new Date(Date.now() + 1e9), invitedById: boss.id, status: "accepted", acceptedUserId: m.id, acceptedAt: new Date() },
      });
    const inA = await invite(a);
    const inB = await invite(b);
    const sent: { to: string; text: string; subject: string }[] = [];
    expect((await withOrganization(a, () => getMemberExitSummary(m.actor))).hasOtherMembership).toBe(true);

    const result = await withOrganization(a, () => leaveOrganization(m.actor, input(m.email), { ...hooks, sendMail: (x) => sent.push(x) }));

    expect(result.redirectTo).toBe("/login?uscito=2");
    expect(await platformDb.membership.count({ where: { userId: m.id, organizationId: a } })).toBe(0);
    expect(await platformDb.membership.count({ where: { userId: m.id, organizationId: b } })).toBe(1);
    expect(await platformDb.invitation.findUniqueOrThrow({ where: { id: inA.id } })).toMatchObject({ name: "Ex membro", email: `ex-${m.id}@invalid` });
    expect(await platformDb.invitation.findUniqueOrThrow({ where: { id: inB.id } })).toMatchObject({ name: "Nome vero", email: `acc-${b}@x.test` });
    expect(await platformDb.platformAuditLog.count({ where: { organizationId: a, action: "account.erased" } })).toBe(0);
    expect(await platformDb.platformAuditLog.findFirst({ where: { organizationId: a, action: "member.left" } })).toMatchObject({ entityId: m.id, actorEmail: null });
    const user = await platformDb.user.findUniqueOrThrow({ where: { id: m.id } });
    expect(user).toMatchObject({ email: m.email, deletedAt: null, erasedAt: null });
    const toSelf = sent.find((x) => x.to === m.email)!;
    expect(toSelf.subject).not.toContain("cancellato");
    expect(toSelf.text).toContain("resta attivo per le altre aziende");
    expect(toSelf.text).not.toContain("account è stato cancellato");
    expect(sent.find((x) => x.to === boss.email)!.text).not.toContain("account è stato cancellato");
  });
});

describe("uscita: owner e invio email", () => {
  it("un owner che esce con un altro owner: l'altro riceve, lui no; un sendMail che lancia non fa fallire l'uscita", async () => {
    const o = await makeOrg("e2");
    const a = await makeUser("a", o);
    const b = await makeUser("b", o);
    const bot = await makeUser("bot", o, "owner", { isServiceAccount: true });
    const sent: string[] = [];
    await withOrganization(o, () => leaveOrganization(a.actor, input(a.email), { ...hooks, sendMail: (x) => { sent.push(x.to); } }));
    expect(sent.sort()).toEqual([a.email, b.email].sort());
    expect(sent).not.toContain(bot.email);
    const c = await makeUser("c", o, "member");
    await expect(
      withOrganization(o, () => leaveOrganization(c.actor, input(c.email), { ...hooks, sendMail: () => { throw new Error("smtp"); } })),
    ).resolves.toMatchObject({ clearSession: true });
    expect(await platformDb.membership.count({ where: { userId: c.id } })).toBe(0);
  });
});

describe("getMemberExitSummary", () => {
  it("blocchi e conteggi", async () => {
    const o = await makeOrg("h");
    const boss = await makeUser("boss", o);
    const s = await withOrganization(o, () => getMemberExitSummary(boss.actor));
    expect(s.blockers).toEqual(["last_owner"]);
    expect(s.counts).toEqual({ personalRecords: 0, privateNotes: 0, personalEmails: 0, draftQuotesAsIssuer: 0, assignedTasks: 0 });
    const m = await makeUser("m", o, "member");
    expect((await withOrganization(o, () => getMemberExitSummary(m.actor))).blockers).toEqual([]);
  });
});
