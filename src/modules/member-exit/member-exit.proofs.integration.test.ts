import { afterAll, describe, expect, it, vi } from "vitest";
// recent-auth importa la sessione di NextAuth, che fuori da Next non si carica: la conferma qui e' iniettata.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import type { AuthUser } from "@/lib/access-control/core";
import { findActiveMember } from "@/lib/auth/member";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { isEmailRegistered } from "@/lib/platform/email-registered";
import { resolveUserNames, updateUser } from "@/modules/users/user.service";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { applyMemberExit } from "./member-exit.apply";
import { getMemberExitSummary, leaveOrganization } from "./member-exit.service";

/** Le prove dello Step 1 del brief 13a: aziende e utenti creati dal test. Mai `default-organization`. */
const tag = `zpf${Date.now().toString(36)}`;
const orgs: string[] = [];
const users: string[] = [];
let seq = 0;
const hooks = { confirm: vi.fn(async () => undefined) };
const run = (sql: string, ...p: unknown[]) => platformDb.$executeRawUnsafe(sql, ...p);
const rows = async <T = Record<string, unknown>>(sql: string, ...p: unknown[]) => platformDb.$queryRawUnsafe<T[]>(sql, ...p);
const n = async (sql: string, ...p: unknown[]) => Number((await rows<{ n: bigint }>(sql, ...p))[0]!.n);

async function makeOrg(name: string) {
  const id = `${tag}-${name}`;
  orgs.push(id);
  await createTestOrganization({ data: { id, name: `Azienda ${id}` } });
  return id;
}
async function makeUser(name: string, memberOf: Array<[string, "owner" | "member"]>) {
  const u = await platformDb.user.create({ data: { name: `Nome ${name}`, email: `${tag}-${name}-${++seq}@test.local` } });
  users.push(u.id);
  for (const [organizationId, role] of memberOf) await platformDb.membership.create({ data: { userId: u.id, organizationId, role } });
  const actorRole = memberOf[0]?.[1] ?? "member";
  return { id: u.id, email: u.email, actor: { id: u.id, role: actorRole, isActive: true, via: "ui" } as AuthUser };
}
type U = Awaited<ReturnType<typeof makeUser>>;
const leave = (org: string, u: U) =>
  withOrganization(org, () => leaveOrganization(u.actor, { confirmEmail: u.email, exportConfirmed: false, skipExport: true }, hooks));

const sid = (p: string) => `${tag}-${p}-${++seq}`;
async function note(org: string, author: string, priv: boolean) {
  const id = sid("note");
  await run(`INSERT INTO "Note"("id","organizationId","authorId","content","isPublic","updatedAt") VALUES ($1,$2,$3,'x',$4,now())`, id, org, author, !priv);
  return id;
}
async function mailbox(org: string, userId: string, address: string, disconnected = false) {
  await run(
    `INSERT INTO "EmailAccount"("id","organizationId","userId","label","emailAddress","encryptedPassword","deletedAt","updatedAt") VALUES ($1,$2,$3,'l',$4,'x',${disconnected ? "now()" : "NULL"},now())`,
    sid("ea"), org, userId, address,
  );
}
async function mail(org: string, to: string, clientId: string | null = null) {
  const id = sid("mail");
  await run(
    `INSERT INTO "Communication"("id","organizationId","kind","body","occurredAt","fromAddress","toAddresses","clientId","updatedAt") VALUES ($1,$2,'email','b',now(),'ext@y.it',$3,$4,now())`,
    id, org, to, clientId,
  );
  return id;
}
const exists = async (table: string, id: string) => (await n(`SELECT count(*) AS n FROM "${table}" WHERE "id" = $1`, id)) === 1;

afterAll(async () => {
  for (const t of ["Comment", "AuditLog", "Task", "Communication", "EmailAccount", "MoneyAccount", "Note", "Invitation"]) {
    await run(`DELETE FROM "${t}" WHERE "organizationId" = ANY($1::text[])`, orgs);
  }
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: { in: orgs } } });
  await platformDb.pendingStorageOp.deleteMany({ where: { key: { contains: tag } } });
  await platformDb.membership.deleteMany({ where: { organizationId: { in: orgs } } });
  await deleteTestOrganizations({ where: { id: { in: orgs } } });
  await platformDb.user.deleteMany({ where: { id: { in: users } } });
});

describe("prove dello Step 1 del 13a", () => {
  it("uscita con una membership in un'altra azienda: escono i dati di A, profilo, TOTP e la riga User restano", async () => {
    const A = await makeOrg("a1");
    const B = await makeOrg("b1");
    await makeUser("bossa", [[A, "owner"]]);
    const u = await makeUser("two", [[A, "member"], [B, "member"]]);
    await platformDb.userProfile.create({ data: { userId: u.id, firstName: "Mario" } });
    await platformDb.userTotp.create({ data: { userId: u.id, secretEncrypted: "s" } });
    const nA = await note(A, u.id, true);
    const nB = await note(B, u.id, true);
    await leave(A, u);
    expect(await exists("Note", nA)).toBe(false);
    expect(await exists("Note", nB)).toBe(true);
    expect(await platformDb.membership.count({ where: { userId: u.id, organizationId: B } })).toBe(1);
    expect(await platformDb.membership.count({ where: { userId: u.id, organizationId: A } })).toBe(0);
    expect(await platformDb.userProfile.count({ where: { userId: u.id } })).toBe(1);
    expect(await platformDb.userTotp.count({ where: { userId: u.id } })).toBe(1);
    expect(await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({ name: "Nome two", isActive: true, erasedAt: null });
  });

  it("email: restano quelle abbinate a un cliente e quelle di una casella condivisa; escono le non abbinate e quelle di una casella scollegata", async () => {
    const A = await makeOrg("a2");
    await makeUser("bossa", [[A, "owner"]]);
    const u = await makeUser("m", [[A, "member"]]);
    const v = await makeUser("col", [[A, "member"]]);
    const mine = `${tag}-m@mail.it`;
    const shared = `${tag}-shared@mail.it`;
    const old = `${tag}-old@mail.it`;
    await mailbox(A, u.id, mine);
    await mailbox(A, u.id, shared);
    await mailbox(A, v.id, shared);
    await mailbox(A, u.id, old, true);
    const orphan = await mail(A, mine);
    const matched = await mail(A, mine, "client-x");
    const sharedMail = await mail(A, shared);
    const oldMail = await mail(A, old);
    await leave(A, u);
    expect(await exists("Communication", orphan)).toBe(false);
    expect(await exists("Communication", oldMail)).toBe(false);
    expect(await exists("Communication", matched)).toBe(true);
    expect(await exists("Communication", sharedMail)).toBe(true);
    expect(await n(`SELECT count(*) AS n FROM "EmailAccount" WHERE "organizationId" = $1 AND "userId" = $2`, A, u.id)).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM "EmailAccount" WHERE "organizationId" = $1 AND "userId" = $2`, A, v.id)).toBe(1);
  });

  it("dopo l'uscita: profilo e TOTP via, la sessione vecchia non vale, l'email e' libera, Ex membro sulle righe che restano", async () => {
    const A = await makeOrg("a3");
    await makeUser("bossa", [[A, "owner"]]);
    const u = await makeUser("gone", [[A, "member"]]);
    await platformDb.userProfile.create({ data: { userId: u.id, firstName: "Mario" } });
    await platformDb.userTotp.create({ data: { userId: u.id, secretEncrypted: "s" } });
    const cid = sid("comment");
    await run(`INSERT INTO "Comment"("id","organizationId","entityType","entityId","authorId","body","updatedAt") VALUES ($1,$2,'task','t1',$3,'ciao',now())`, cid, A, u.id);
    const aid = sid("audit");
    await run(`INSERT INTO "AuditLog"("id","organizationId","userId","action","entityType","entityId") VALUES ($1,$2,$3,'task.created','Task','t1')`, aid, A, u.id);
    expect(await isEmailRegistered(u.email)).toBe(true);
    await leave(A, u);
    expect(await platformDb.userProfile.count({ where: { userId: u.id } })).toBe(0);
    expect(await platformDb.userTotp.count({ where: { userId: u.id } })).toBe(0);
    expect(await findActiveMember(platformDb, u.id)).toBeNull();
    expect(await isEmailRegistered(u.email)).toBe(false);
    // Si puo' invitare di nuovo: nessun account con quell'indirizzo.
    expect(await platformDb.user.count({ where: { email: u.email } })).toBe(0);
    // Le righe dell'azienda restano e mostrano Ex membro.
    expect(await exists("Comment", cid)).toBe(true);
    expect(await exists("AuditLog", aid)).toBe(true);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).name).toBe("Ex membro");
    const names = await withOrganization(A, () => resolveUserNames([u.id]));
    expect(names.get(u.id) ?? "Ex membro").toBe("Ex membro");
  });

  it("azienda davvero in deleting prima di startedAt: l'uscita e' ammessa", async () => {
    const A = await makeOrg("a4");
    await makeUser("bossa", [[A, "owner"]]);
    const u = await makeUser("m", [[A, "member"]]);
    await platformDb.subscription.update({ where: { organizationId: A }, data: { status: "deleting" } });
    await platformDb.organizationDeletion.create({
      data: { organizationId: A, origin: "owner", requestedAt: new Date(), scheduledFor: new Date(), previousStatus: "active", state: "scheduled" },
    });
    await leave(A, u);
    expect(await platformDb.membership.count({ where: { userId: u.id } })).toBe(0);
  });

  it("applyMemberExit da solo lascia lo stesso stato dell'uscita", async () => {
    const shape = async (org: string, userId: string) => ({
      notes: await n(`SELECT count(*) AS n FROM "Note" WHERE "organizationId" = $1`, org),
      accounts: await n(`SELECT count(*) AS n FROM "MoneyAccount" WHERE "organizationId" = $1`, org),
      mailboxes: await n(`SELECT count(*) AS n FROM "EmailAccount" WHERE "organizationId" = $1`, org),
      mails: await n(`SELECT count(*) AS n FROM "Communication" WHERE "organizationId" = $1`, org),
      memberships: await n(`SELECT count(*) AS n FROM "Membership" WHERE "organizationId" = $1`, org),
      user: await platformDb.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, isActive: true, erasedFromOrganizationId: true } }),
    });
    const seed = async (name: string) => {
      const o = await makeOrg(name);
      await makeUser("boss" + name, [[o, "owner"]]);
      const u = await makeUser("u" + name, [[o, "member"]]);
      await note(o, u.id, true);
      await note(o, u.id, false);
      await run(`INSERT INTO "MoneyAccount"("id","organizationId","name","ownerUserId","updatedAt") VALUES ($1,$2,'p',$3,now())`, sid("acc"), o, u.id);
      await mailbox(o, u.id, `${tag}-${name}@mail.it`);
      await mail(o, `${tag}-${name}@mail.it`);
      return { o, u };
    };
    const x = await seed("x");
    const y = await seed("y");
    await leave(x.o, x.u);
    await platformDb.$transaction((tx) => applyMemberExit(tx, { userId: y.u.id, organizationId: y.o }));
    const sx = await shape(x.o, x.u.id);
    const sy = await shape(y.o, y.u.id);
    expect({ ...sx, user: { ...sx.user, erasedFromOrganizationId: "o" } }).toEqual({ ...sy, user: { ...sy.user, erasedFromOrganizationId: "o" } });
  });

  it("getMemberExitSummary con dati veri", async () => {
    const A = await makeOrg("a6");
    await makeUser("bossa", [[A, "owner"]]);
    const colleague = await makeUser("col", [[A, "member"]]);
    const u = await makeUser("m", [[A, "member"]]);
    await note(A, u.id, true);
    await note(A, u.id, true);
    await note(A, u.id, false);
    await run(`INSERT INTO "MoneyAccount"("id","organizationId","name","ownerUserId","updatedAt") VALUES ($1,$2,'p',$3,now())`, sid("acc"), A, u.id);
    await mailbox(A, u.id, `${tag}-sum@mail.it`);
    await mail(A, `${tag}-sum@mail.it`);
    const t1 = sid("t");
    await run(`INSERT INTO "Task"("id","organizationId","code","title","ownerId","assignedToId","updatedAt") VALUES ($1,$2,$1,'t',$3,$4,now())`, t1, A, colleague.id, u.id);
    const s = await withOrganization(A, () => getMemberExitSummary(u.actor));
    expect(s.blockers).toEqual([]);
    expect(s.counts).toEqual({ personalRecords: 1, privateNotes: 2, personalEmails: 1, draftQuotesAsIssuer: 0, assignedTasks: 1 });
  });

  it("un owner che si retrocede con updateUser contro l'uscita dell'altro owner: ne resta uno", async () => {
    const A = await makeOrg("a7");
    const a = await makeUser("a", [[A, "owner"]]);
    const b = await makeUser("b", [[A, "owner"]]);
    const demote = withOrganization(A, () => updateUser(a.actor, { userId: a.id, name: "Nome a", email: a.email, role: "member", isActive: true }));
    const r = await Promise.allSettled([leave(A, b), demote]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await platformDb.membership.count({ where: { organizationId: A, role: "owner" } })).toBe(1);
  });
});
