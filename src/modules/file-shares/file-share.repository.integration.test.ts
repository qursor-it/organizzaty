import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { prisma } from "@/lib/db";
import * as fileShareRepo from "./file-share.repository";
import type { ListSharesQuery, ListSubmissionsQuery } from "./file-share.types";

/**
 * Integration test del repository condivisioni su PostgreSQL reale: solo ciò
 * che un mock di Prisma non proverebbe — il round-trip token/soft delete, la
 * traduzione in SQL del filtro `state` (revocata vs scaduta), l'append atomico
 * di `attachmentIds` e il findMany+deleteMany della pulizia bozze.
 *
 * `clientId`/`createdById` sono FK libere (v. schema.prisma): niente righe
 * User/Client da creare. Il cleanup cancella per id solo ciò che il test ha
 * creato (le submission seguono la share, onDelete: Cascade), mai deleteMany({}).
 */

let shareIds: string[] = [];

afterEach(async () => {
  await prisma.fileShare.deleteMany({ where: { id: { in: shareIds } } });
  shareIds = [];
});

function unique(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

async function createShare(
  over: Partial<Parameters<typeof fileShareRepo.createShare>[0]> = {},
) {
  const share = await fileShareRepo.createShare({
    type: "upload",
    title: `ZIntegTest share ${unique()}`,
    publicToken: `zinteg-${unique()}`,
    passwordHash: "$2a$10$fakehashfakehashfakehashfakehashfakehashfakeha",
    ...over,
  });
  shareIds.push(share.id);
  return share;
}

function sharesQuery(over: Partial<ListSharesQuery> = {}): ListSharesQuery {
  return { type: "upload", state: "all", page: 1, pageSize: 20, ...over };
}

function submissionsQuery(over: Partial<ListSubmissionsQuery> = {}): ListSubmissionsQuery {
  return { status: "all", page: 1, pageSize: 20, ...over };
}

describe("file-share.repository — share", () => {
  it("createShare/findShareByToken fanno round-trip e softDeleteShare nasconde la riga", async () => {
    const created = await createShare({
      type: "download",
      description: "Materiali del progetto",
      clientId: "client-zinteg",
      createdById: "user-zinteg",
      expiresAt: new Date("2030-01-01T00:00:00.000Z"),
    });

    const byToken = await fileShareRepo.findShareByToken(created.publicToken);
    expect(byToken?.id).toBe(created.id);
    expect(byToken?.description).toBe("Materiali del progetto");
    expect(byToken?.clientId).toBe("client-zinteg");
    expect(byToken?.revokedAt).toBeNull();
    expect(await fileShareRepo.findShareById(created.id)).not.toBeNull();

    await fileShareRepo.softDeleteShare(created.id);

    // Il token resta occupato a DB (unique), ma le letture non lo trovano più.
    expect(await fileShareRepo.findShareByToken(created.publicToken)).toBeNull();
    expect(await fileShareRepo.findShareById(created.id)).toBeNull();
  });

  it("listShares filtra per state: attiva vs revocata vs scaduta", async () => {
    const tag = `ZScope${unique()}`;
    const active = await createShare({ title: `${tag} attiva` });
    const revoked = await createShare({ title: `${tag} revocata` });
    await fileShareRepo.setShareRevoked(revoked.id, new Date());
    const expired = await createShare({
      title: `${tag} scaduta`,
      expiresAt: new Date("2020-01-01T00:00:00.000Z"),
    });

    // `q` restringe la lista alle sole righe di questo test (DB condiviso).
    const all = await fileShareRepo.listShares(sharesQuery({ q: tag }));
    expect(all.total).toBe(3);

    const activeOnly = await fileShareRepo.listShares(sharesQuery({ q: tag, state: "active" }));
    expect(activeOnly.total).toBe(1);
    expect(activeOnly.items.map((s) => s.id)).toEqual([active.id]);
    // La share attiva non ha ancora invii: il conteggio parte da zero.
    expect(activeOnly.items[0]._count.submissions).toBe(0);

    const inactiveOnly = await fileShareRepo.listShares(
      sharesQuery({ q: tag, state: "inactive" }),
    );
    expect(inactiveOnly.total).toBe(2);
    expect(inactiveOnly.items.map((s) => s.id).sort()).toEqual([expired.id, revoked.id].sort());

    // Il tipo è un filtro, non un'etichetta: le upload non compaiono tra le download.
    const asDownload = await fileShareRepo.listShares(
      sharesQuery({ q: tag, type: "download" }),
    );
    expect(asDownload.total).toBe(0);
  });
});

describe("file-share.repository — submission", () => {
  it("pushSubmissionAttachmentId accumula e listSubmissions esclude le bozze", async () => {
    const share = await createShare();
    const draft = await fileShareRepo.createSubmission({
      shareId: share.id,
      uploaderName: "Mario Rossi",
    });
    const completed = await fileShareRepo.createSubmission({
      shareId: share.id,
      uploaderName: "Anna Bianchi",
      message: "Ecco i documenti",
    });

    await fileShareRepo.pushSubmissionAttachmentId(completed.id, "att-1");
    const withTwo = await fileShareRepo.pushSubmissionAttachmentId(completed.id, "att-2");
    expect(withTwo.attachmentIds).toEqual(["att-1", "att-2"]);

    // Finché nessuno completa, l'inbox è vuota.
    expect((await fileShareRepo.listSubmissions(submissionsQuery({ shareId: share.id }))).total)
      .toBe(0);

    await fileShareRepo.completeSubmission(completed.id, { clientId: "client-zinteg" });

    const listed = await fileShareRepo.listSubmissions(submissionsQuery({ shareId: share.id }));
    expect(listed.total).toBe(1);
    expect(listed.items[0].id).toBe(completed.id);
    expect(listed.items[0].clientId).toBe("client-zinteg");
    expect(listed.items[0].share).toEqual({
      id: share.id,
      title: share.title,
      type: share.type,
      clientId: share.clientId,
    });

    // "new" = non ancora presa in carico; dopo setSubmissionReviewed passa a "handled".
    expect(
      (await fileShareRepo.listSubmissions(submissionsQuery({ shareId: share.id, status: "new" })))
        .total,
    ).toBe(1);
    await fileShareRepo.setSubmissionReviewed(completed.id, {
      reviewedAt: new Date(),
      reviewedById: "user-zinteg",
    });
    expect(
      (await fileShareRepo.listSubmissions(submissionsQuery({ shareId: share.id, status: "new" })))
        .total,
    ).toBe(0);
    expect(
      (
        await fileShareRepo.listSubmissions(
          submissionsQuery({ shareId: share.id, status: "handled" }),
        )
      ).total,
    ).toBe(1);

    // Il conteggio della lista share vede solo l'invio completato, non la bozza.
    const shares = await fileShareRepo.listShares(sharesQuery({ q: share.title }));
    expect(shares.items[0]._count.submissions).toBe(1);

    // La bozza esiste ancora a DB: è esclusa dalla lista, non cancellata.
    expect(await fileShareRepo.findSubmissionById(draft.id)).not.toBeNull();

    // Il soft delete toglie l'invio dall'inbox e dal conteggio.
    await fileShareRepo.softDeleteSubmission(completed.id);
    expect((await fileShareRepo.listSubmissions(submissionsQuery({ shareId: share.id }))).total)
      .toBe(0);
    expect(await fileShareRepo.findSubmissionById(completed.id)).toBeNull();
  });

  it("deleteDraftSubmissionsOlderThan cancella solo le bozze vecchie e ne ritorna gli attachmentIds", async () => {
    const share = await createShare();
    const cutoff = new Date("2026-01-01T00:00:00.000Z");

    const oldDraft = await fileShareRepo.createSubmission({
      shareId: share.id,
      uploaderName: "Bozza vecchia",
    });
    await fileShareRepo.pushSubmissionAttachmentId(oldDraft.id, "att-old");
    const oldCompleted = await fileShareRepo.createSubmission({
      shareId: share.id,
      uploaderName: "Invio vecchio completato",
    });
    const recentDraft = await fileShareRepo.createSubmission({
      shareId: share.id,
      uploaderName: "Bozza recente",
    });

    // `createdAt` ha @default(now()): lo si arretra a mano per simulare l'età.
    await prisma.fileShareSubmission.updateMany({
      where: { id: { in: [oldDraft.id, oldCompleted.id] } },
      data: { createdAt: new Date("2025-12-01T00:00:00.000Z") },
    });
    await fileShareRepo.completeSubmission(oldCompleted.id, {});

    const deleted = await fileShareRepo.deleteDraftSubmissionsOlderThan(cutoff);
    const deletedForShare = deleted.filter((d) => d.id === oldDraft.id);
    expect(deletedForShare).toEqual([{ id: oldDraft.id, attachmentIds: ["att-old"] }]);

    expect(await fileShareRepo.findSubmissionById(oldDraft.id)).toBeNull();
    expect(
      await prisma.fileShareSubmission.findUnique({ where: { id: oldDraft.id } }),
    ).toBeNull();
    // L'invio completato e la bozza recente sopravvivono.
    expect(await fileShareRepo.findSubmissionById(oldCompleted.id)).not.toBeNull();
    expect(await fileShareRepo.findSubmissionById(recentDraft.id)).not.toBeNull();
  });
});
