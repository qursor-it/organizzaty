import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { list as listAudit } from "@/modules/audit/audit.repository";
import * as commentRepo from "@/modules/comments/comment.repository";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import * as userRepo from "./user.repository";

/**
 * Policy di sola lettura su "User" (C1, task 11c): un'azienda vede solo chi ha una
 * membership nella sua. Le prove con la RLS richiedono il ruolo vero (`DATABASE_URL_APP`):
 * senza, il proprietario ignora le policy e si saltano.
 */
const hasAppRole = Boolean(process.env.DATABASE_URL_APP?.trim());

const orgIds: string[] = [];
const userIds: string[] = [];
const commentIds: string[] = [];

async function azienda(name: string) {
  const created = await createTestOrganization({ data: { name, settings: { create: {} } } });
  orgIds.push(created.id);
  return created.id;
}

async function utente(
  name: string,
  memberOf: string[],
  opts: { isActive?: boolean; role?: Role; passwordHash?: string } = {},
) {
  const user = await platformDb.user.create({
    data: {
      name,
      email: `zvis.${randomUUID()}@test.local`,
      isActive: opts.isActive ?? true,
      passwordHash: opts.passwordHash,
      memberships: { create: memberOf.map((organizationId) => ({ organizationId, role: opts.role ?? Role.member })) },
    },
  });
  userIds.push(user.id);
  return user;
}

afterEach(async () => {
  await platformDb.comment.deleteMany({ where: { id: { in: commentIds.splice(0) } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
  const ids = orgIds.splice(0);
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: ids } } });
  await deleteTestOrganizations({ where: { id: { in: ids } } });
});

afterAll(async () => {
  await disconnectDb();
});

describe.skipIf(!hasAppRole)("visibilita' degli utenti con la RLS", () => {
  it("findMany, findUnique, findFirst, count, include e SQL grezzo non mostrano utenti di un'altra azienda", async () => {
    const [a, b] = [await azienda("ZVis A"), await azienda("ZVis B")];
    const inA = await utente("Membro A", [a]);
    const inB = await utente("Membro B", [b]);

    await withOrganization(a, async () => {
      const ids = (await prisma.user.findMany({ where: { id: { in: [inA.id, inB.id] } } })).map((u) => u.id);
      expect(ids).toEqual([inA.id]);
      expect(await prisma.user.findUnique({ where: { id: inB.id } })).toBeNull();
      expect(await prisma.user.findFirst({ where: { id: inB.id } })).toBeNull();
      expect(await prisma.user.count({ where: { id: { in: [inA.id, inB.id] } } })).toBe(1);
      expect(await prisma.user.findUnique({ where: { id: inA.id } })).not.toBeNull();

      // include dalla membership: l'utente dell'altra azienda non si raggiunge neanche per relazione
      const memberships = await prisma.membership.findMany({
        where: { userId: { in: [inA.id, inB.id] } },
        include: { user: true },
      });
      expect(memberships.map((m) => m.user.id)).toEqual([inA.id]);

      const raw = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE id IN (${inA.id}, ${inB.id})`;
      expect(raw.map((r) => r.id)).toEqual([inA.id]);
      const rawCount = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM "User" WHERE id = ${inB.id}`;
      expect(rawCount[0].n).toBe(0);
    });

    await withOrganization(b, async () => {
      expect(await prisma.user.findUnique({ where: { id: inA.id } })).toBeNull();
      expect(await prisma.user.findUnique({ where: { id: inB.id } })).not.toBeNull();
    });
  });

  it("il repository non elenca ne' risolve utenti dell'altra azienda", async () => {
    const [a, b] = [await azienda("ZVis A"), await azienda("ZVis B")];
    const inA = await utente("Membro A", [a]);
    const inB = await utente("Membro B", [b]);

    await withOrganization(a, async () => {
      expect((await userRepo.listUsers()).map((u) => u.id)).toEqual([inA.id]);
      expect(await userRepo.findById(inB.id)).toBeNull();
      expect((await userRepo.resolveUserNames([inA.id, inB.id])).has(inB.id)).toBe(false);
    });
  });

  it("l'audit: l'autore di un'altra azienda non si legge (include user)", async () => {
    const [a, b] = [await azienda("ZVis A"), await azienda("ZVis B")];
    const inB = await utente("Autore B", [b]);
    await platformDb.auditLog.create({
      data: { organizationId: a, userId: inB.id, action: "zvis.test", entityType: "x", entityId: "x" },
    });
    await withOrganization(a, async () => {
      const rows = await prisma.auditLog.findMany({
        where: { action: "zvis.test" },
        include: { user: { select: { name: true } } },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].user).toBeNull();
      const page = await listAudit({ action: "zvis.test", page: 1, pageSize: 10 });
      expect(page.items[0].userName).toBe("Ex membro");
    });
  });

  it("vede i membri dell'azienda anche disattivati", async () => {
    const a = await azienda("ZVis A");
    const attivo = await utente("Attivo", [a]);
    const spento = await utente("Spento", [a], { isActive: false });
    await withOrganization(a, async () => {
      const ids = (await prisma.user.findMany({ where: { id: { in: [attivo.id, spento.id] } } })).map((u) => u.id);
      expect(ids.sort()).toEqual([attivo.id, spento.id].sort());
    });
  });

  it("un utente membro di A e di B si vede da entrambe", async () => {
    const [a, b] = [await azienda("ZVis A"), await azienda("ZVis B")];
    const both = await utente("In due", [a, b]);
    for (const org of [a, b]) {
      await withOrganization(org, async () => {
        expect((await prisma.user.findUnique({ where: { id: both.id } }))?.id).toBe(both.id);
      });
    }
  });

  it("hub_app non crea ne' cancella utenti, neanche con una create annidata", async () => {
    const a = await azienda("ZVis A");
    const target = await utente("Da non cancellare", [a]);
    await withOrganization(a, async () => {
      await expect(
        prisma.user.create({ data: { name: "Nuovo", email: `zvis.${randomUUID()}@test.local` } }),
      ).rejects.toThrow(/row-level security/);
      await expect(
        prisma.user.create({
          data: { name: "Nuovo", email: `zvis.${randomUUID()}@test.local`, memberships: { create: { role: "member" } } },
        }),
      ).rejects.toThrow(/row-level security/);
      // DELETE: nessuna policy, quindi nessuna riga cancellabile (0 righe, non un errore).
      expect((await prisma.user.deleteMany({ where: { id: target.id } })).count).toBe(0);
      await expect(
        prisma.$executeRaw`INSERT INTO "User" (id, name, email, "updatedAt") VALUES (${randomUUID()}, 'x', ${`zvis.${randomUUID()}@test.local`}, now())`,
      ).rejects.toThrow(/row-level security/);
    });
    expect(await platformDb.user.findUnique({ where: { id: target.id } })).not.toBeNull();
  });

  it("l'UPDATE di un membro funziona; quello di un utente di un'altra azienda non tocca nulla", async () => {
    const [a, b] = [await azienda("ZVis A"), await azienda("ZVis B")];
    const collega = await utente("Collega", [a]);
    const estraneo = await utente("Estraneo", [b]);

    await withOrganization(a, async () => {
      expect((await userRepo.setActive(collega.id, false)).isActive).toBe(false);
      expect((await userRepo.setActive(collega.id, true)).isActive).toBe(true);
      expect((await userRepo.updateRole(collega.id, Role.admin)).role).toBe(Role.admin);

      const before = (await platformDb.user.findUniqueOrThrow({ where: { id: collega.id } })).passwordChangedAt;
      const updated = await userRepo.updateUser(collega.id, {
        name: "Collega Nuovo",
        email: collega.email,
        role: Role.member,
        isActive: true,
        passwordHash: "hash-nuovo",
      });
      expect(updated.name).toBe("Collega Nuovo");
      expect(updated.role).toBe(Role.member);
      const after = await platformDb.user.findUniqueOrThrow({ where: { id: collega.id } });
      expect(after.passwordHash).toBe("hash-nuovo");
      expect(after.passwordChangedAt?.getTime()).toBeGreaterThan(before?.getTime() ?? 0);

      expect((await prisma.user.updateMany({ where: { id: estraneo.id }, data: { name: "Hackerato" } })).count).toBe(0);
      await expect(userRepo.setActive(estraneo.id, false)).rejects.toThrow(/No record was found|not found|Record to update/i);
    });
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: estraneo.id } })).name).toBe("Estraneo");
  });

  it("un ex membro di A compare come Ex membro in un risolutore, mentre un membro conserva il nome", async () => {
    const [a, b] = [await azienda("ZVis A"), await azienda("ZVis B")];
    const membro = await utente("Membro A", [a]);
    const exMembro = await utente("Ex Di A", [b]);
    await withOrganization(a, async () => {
      for (const authorId of [membro.id, exMembro.id]) {
        const created = await commentRepo.create({ entityType: "task", entityId: "zvis-task", authorId, body: "ciao" });
        commentIds.push(created.id);
      }
      const rows = await commentRepo.listForEntity("task", "zvis-task");
      const byAuthor = new Map(rows.map((r) => [r.authorId, r.authorName]));
      expect(byAuthor.get(membro.id)).toBe("Membro A");
      expect(byAuthor.get(exMembro.id)).toBe("Ex membro");
    });
  });

  it("UserProfile: un profilo di un'altra azienda non si legge ne' si scrive; il proprio si crea e si aggiorna", async () => {
    const [a, b] = [await azienda("ZVis A"), await azienda("ZVis B")];
    const mio = await utente("Mio", [a]);
    const estraneo = await utente("Estraneo", [b]);
    await platformDb.userProfile.create({ data: { userId: estraneo.id, displayName: "Segreto" } });

    await withOrganization(a, async () => {
      expect(await prisma.userProfile.findUnique({ where: { userId: estraneo.id } })).toBeNull();
      expect(await prisma.userProfile.findMany({ where: { userId: { in: [mio.id, estraneo.id] } } })).toEqual([]);
      const raw = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "UserProfile" WHERE "userId" = ${estraneo.id}`;
      expect(raw[0].n).toBe(0);
      expect((await prisma.userProfile.updateMany({ where: { userId: estraneo.id }, data: { displayName: "Hack" } })).count).toBe(0);
      await expect(prisma.userProfile.create({ data: { userId: estraneo.id } })).rejects.toThrow(/row-level security/);
      expect((await prisma.userProfile.deleteMany({ where: { userId: mio.id } })).count).toBe(0);

      // upsert del proprio profilo (la riga manca: INSERT ... ON CONFLICT) e poi aggiornamento
      await userRepo.setSignature(mio.id, { signatureUrl: "u", signatureStorageKey: "k", signatureMimeType: "image/png" });
      expect((await prisma.userProfile.findUnique({ where: { userId: mio.id } }))?.signatureStorageKey).toBe("k");
      await userRepo.setSignature(mio.id, { signatureUrl: null, signatureStorageKey: null, signatureMimeType: null });
      expect((await prisma.userProfile.findUnique({ where: { userId: mio.id } }))?.signatureStorageKey).toBeNull();
    });
    expect((await platformDb.userProfile.findUniqueOrThrow({ where: { userId: estraneo.id } })).displayName).toBe("Segreto");
    await platformDb.userProfile.deleteMany({ where: { userId: { in: [mio.id, estraneo.id] } } });
  });
});
