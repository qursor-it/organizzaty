import { afterAll, afterEach, beforeAll, describe, expect, it } from "@/tests/integration/vitest-organization";
import { CandidateStatus, InterviewStatus, Role } from "@/generated/prisma/client";
import { platformDb, prisma } from "@/lib/db";
import { displayUserName } from "@/lib/user-name";
import type { AuthUser } from "@/lib/permissions";
import { resolveUserNames } from "@/modules/users/user.service";
import { eraseUser } from "@/modules/account-erasure/erase-user";
import { withOrganization } from "@/lib/organization-context";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import {
  createCandidate,
  createInterview,
  deleteInterview,
  getCandidate,
  listCandidates,
  listInterviews,
  rateInterview,
  updateInterview,
} from "./candidate.service";

/**
 * Integration test del modulo colloqui: il voto unico per utente e colloquio
 * (vincolo DB + upsert) e le query dell'elenco (soft delete, ricerca, ordine).
 *
 * DB condiviso: si creano solo le righe necessarie e si cancellano per id.
 */

const owner: AuthUser = { id: "zinteg-cand-owner", role: Role.owner, isActive: true };
const admin: AuthUser = { id: "zinteg-cand-admin", role: Role.admin, isActive: true };
const marker = `ZIntegCand${Date.now()}`;
let candidateIds: string[] = [];
let extraUserIds: string[] = [];

afterEach(async () => {
  await prisma.auditLog.deleteMany({ where: { userId: owner.id } });
  // Interview e InterviewRating vanno via in cascata.
  await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
  candidateIds = [];
  await platformDb.membership.deleteMany({ where: { userId: { in: extraUserIds } } });
  await platformDb.pendingStorageOp.deleteMany({ where: { OR: extraUserIds.map((id) => ({ key: { contains: id } })) } });
  await platformDb.user.deleteMany({ where: { id: { in: extraUserIds } } });
  extraUserIds = [];
});

async function nuovoCandidato(position = "Sviluppatore") {
  const c = await createCandidate(owner, { firstName: marker, lastName: "Rossi", position });
  candidateIds.push(c.id);
  return c;
}

describe("voti dei colloqui", () => {
  it("un voto per utente: il secondo corregge il primo", async () => {
    const c = await nuovoCandidato();
    const i = await createInterview(owner, c.id, { title: "Primo colloquio" });

    await rateInterview(owner, i.id, { score: 2, comment: "Così così" });
    await rateInterview(owner, i.id, { score: 4 });
    await rateInterview(admin, i.id, { score: 5 });

    const righe = await prisma.interviewRating.findMany({ where: { interviewId: i.id }, orderBy: { score: "asc" } });
    expect(righe.map((r) => [r.userId, r.score, r.comment])).toEqual([
      [owner.id, 4, "Così così"],
      [admin.id, 5, null],
    ]);
    const [view] = await listInterviews(owner, c.id);
    expect(view).toMatchObject({ averageScore: 4.5, ratingCount: 2, myRating: { score: 4 } });
  });
});

describe("elenco candidati", () => {
  it("cerca per posizione, conta i colloqui vivi e ignora i voti dei colloqui eliminati", async () => {
    const c = await nuovoCandidato(`Designer ${marker}`);
    await nuovoCandidato("Commerciale");
    const tenuto = await createInterview(owner, c.id, { title: "Primo" });
    const eliminato = await createInterview(owner, c.id, { title: "Secondo" });
    await rateInterview(owner, tenuto.id, { score: 3 });
    await rateInterview(owner, eliminato.id, { score: 5 });
    await deleteInterview(owner, eliminato.id);

    const { items, total } = await listCandidates(owner, { search: `designer ${marker}` });

    expect(total).toBe(1);
    expect(items[0]).toMatchObject({
      id: c.id,
      status: CandidateStatus.in_progress,
      interviewCount: 1,
      averageScore: 3,
      ratingCount: 1,
    });
  });

  it("il prossimo colloquio è il primo fissato nel futuro", async () => {
    const c = await nuovoCandidato();
    const domani = new Date(Date.now() + 86_400_000);
    const tra3 = new Date(Date.now() + 3 * 86_400_000);
    await createInterview(owner, c.id, { title: "Fatto", scheduledAt: new Date(Date.now() - 86_400_000) });
    await createInterview(owner, c.id, { title: "Dopo", scheduledAt: tra3 });
    const annullato = await createInterview(owner, c.id, { title: "Annullato", scheduledAt: domani });
    await updateInterview(owner, annullato.id, { status: InterviewStatus.cancelled });

    const { items } = await listCandidates(owner, { search: marker });
    expect(items.find((r) => r.id === c.id)?.nextInterviewAt).toEqual(tra3);

    const titoli = (await listInterviews(owner, c.id)).map((i) => i.title);
    expect(titoli).toEqual(["Fatto", "Annullato", "Dopo"]);
  });
});

describe("intervistatori usciti", () => {
  // Azienda creata dal test: l'uscita e il tombstone non toccano default-organization.
  let orgC = "";
  let candidateIdsC: string[] = [];

  beforeAll(async () => {
    orgC = (await createTestOrganization({ data: { name: `ZIntegTest Cand ${marker}` } })).id;
  });

  afterEach(async () => {
    await withOrganization(orgC, () => prisma.candidate.deleteMany({ where: { id: { in: candidateIdsC } } }));
    candidateIdsC = [];
  });

  afterAll(async () => {
    await deleteTestOrganizations({ where: { id: { in: [orgC] } } });
  });

  async function membro(n: string, isActive = true) {
    const u = await platformDb.user.create({
      data: { name: `Intervistatore ${n}`, email: `${marker.toLowerCase()}.${n}@test.local`, isActive },
    });
    extraUserIds.push(u.id);
    await platformDb.membership.create({ data: { userId: u.id, organizationId: orgC } });
    return u;
  }

  async function colloquioConExMembro() {
    const ex = await membro("ex");
    const c = await createCandidate(owner, { firstName: marker, lastName: "Rossi", position: "Sviluppatore" });
    candidateIdsC.push(c.id);
    const i = await createInterview(owner, c.id, { title: "Primo", interviewerIds: [ex.id] });
    await rateInterview({ id: ex.id, role: Role.admin, isActive: true }, i.id, { score: 3 });
    // Uscita: via la membership e account anonimizzato (tombstone).
    await platformDb.membership.deleteMany({ where: { userId: ex.id } });
    await platformDb.$transaction((tx) =>
      eraseUser(tx, ex.id, "tombstone", { leavingOrganizationId: orgC }),
    );
    return { ex, i };
  }

  it("modificare il titolo non toglie l'intervistatore uscito ne' la sua valutazione", () =>
    withOrganization(orgC, async () => {
      const { ex, i } = await colloquioConExMembro();
      const updated = await updateInterview(owner, i.id, { title: "Titolo nuovo", interviewerIds: [ex.id] });
      expect(updated.interviewerIds).toEqual([ex.id]);
      expect(updated.title).toBe("Titolo nuovo");
      expect(await prisma.interviewRating.count({ where: { interviewId: i.id, userId: ex.id } })).toBe(1);
    }));

  it("aggiungere un utente disattivato e' rifiutato, togliere l'uscito e' ammesso", () =>
    withOrganization(orgC, async () => {
      const { ex, i } = await colloquioConExMembro();
      const spento = await membro("spento", false);
      const updated = await updateInterview(owner, i.id, { interviewerIds: [ex.id, spento.id] });
      expect(updated.interviewerIds).toEqual([ex.id]);
      const tolto = await updateInterview(owner, i.id, { interviewerIds: [] });
      expect(tolto.interviewerIds).toEqual([]);
    }));
});

describe("valutatore che non e' piu' membro", () => {
  it("la scheda si apre, il voto resta nella media e il suo nome e' Ex membro", async () => {
    // Un utente che esiste ma non ha una membership in questa azienda (uscito): hub_app non lo legge.
    const ex = await platformDb.user.create({
      data: { name: "Ex Valutatore", email: `${marker.toLowerCase()}.ex@test.local` },
    });
    extraUserIds.push(ex.id);
    const exActor: AuthUser = { id: ex.id, role: Role.admin, isActive: true };
    const c = await nuovoCandidato();
    const i = await createInterview(owner, c.id, { title: "Primo colloquio", interviewerIds: [] });
    await rateInterview(exActor, i.id, { score: 2, comment: "Poco convinto" });
    await rateInterview(owner, i.id, { score: 4 });

    // La scheda: candidato e colloqui si leggono senza errori (nessuna relazione obbligatoria verso User).
    expect(await getCandidate(owner, c.id)).toMatchObject({ id: c.id });
    const [view] = await listInterviews(owner, c.id);
    expect(view).toMatchObject({ ratingCount: 2, averageScore: 3 });
    const ratingIds = view.ratings.map((r) => r.userId);
    expect(ratingIds).toContain(ex.id);

    // I nomi si risolvono per id sulla policy di visibilita': l'ex membro non c'e', chi vota ancora si.
    const names = await resolveUserNames(ratingIds);
    expect(names.has(ex.id)).toBe(false);
    expect(displayUserName(names.get(ex.id))).toBe("Ex membro");
  });
});
