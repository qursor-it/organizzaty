import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { prisma } from "@/lib/db";
import * as noteRepo from "./note.repository";

/**
 * Integration test del repository note su PostgreSQL reale: solo ciò che gli
 * unit test (Prisma mockato) non possono provare — l'ordinamento SQL vero dei
 * quattro `sort`, il `contains`/`insensitive` di `q` combinato con la
 * visibilità, e il `groupBy` dei conteggi per cartella/cliente.
 *
 * `Note.authorId`/`clientId`/`folderId` sono FK libere (nessun vincolo DB, v.
 * schema.prisma): gli id usati qui sono stringhe sintetiche, senza bisogno di
 * righe User/Client reali. Il cleanup cancella solo le note create qui (per
 * id), mai con una deleteMany({}) che toccherebbe il resto del DB.
 */

let noteIds: string[] = [];

afterEach(async () => {
  await prisma.note.deleteMany({ where: { id: { in: noteIds } } });
  noteIds = [];
});

function unique(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

async function createNote(data: {
  authorId: string;
  title?: string | null;
  content?: string;
  clientId?: string | null;
  projectId?: string | null;
  folderId?: string | null;
  sortOrder?: number;
  isPublic?: boolean;
  allowedViewerIds?: string[];
  createdAt?: Date;
  updatedAt?: Date;
  deletedAt?: Date | null;
}) {
  const note = await prisma.note.create({
    data: {
      content: "corpo",
      isPublic: true,
      ...data,
    },
  });
  noteIds.push(note.id);
  return note;
}

describe("addTask / removeTask / listTaskIdsForNote — NoteTask N:N", () => {
  it("una nota può collegarsi a più task; scollegarne uno lascia intatti gli altri", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const note = await createNote({ authorId: actorId });

    await noteRepo.addTask(note.id, "task-1");
    await noteRepo.addTask(note.id, "task-2");
    expect(new Set(await noteRepo.listTaskIdsForNote(note.id))).toEqual(
      new Set(["task-1", "task-2"]),
    );

    await noteRepo.removeTask(note.id, "task-1");
    expect(await noteRepo.listTaskIdsForNote(note.id)).toEqual(["task-2"]);
  });

  it("ricollegare lo stesso task (vincolo @@unique) è idempotente, non un errore", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const note = await createNote({ authorId: actorId });

    await noteRepo.addTask(note.id, "task-1");
    await expect(noteRepo.addTask(note.id, "task-1")).resolves.not.toThrow();
    expect(await noteRepo.listTaskIdsForNote(note.id)).toEqual(["task-1"]);
  });
});

describe("list — ordinamento", () => {
  it("i quattro sort (updated/created/title/manual) danno l'ordine SQL atteso", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    // clientId condiviso e unico solo per isolare la query dal resto del DB
    // condiviso (`list()` senza filtri vede anche le note pubbliche altrui):
    // non è il caso d'uso "note di un cliente", solo uno scope di test.
    const clientId = `ZIntegTest-client-${unique()}`;
    const t0 = new Date("2026-01-01T00:00:00Z").getTime();

    // sortOrder, createdAt, updatedAt e title deliberatamente scorrelati fra
    // loro: un ordinamento sbagliato per uno qualsiasi dei quattro criteri
    // farebbe fallire l'assert su quel criterio, non su un altro.
    const banana = await createNote({
      authorId: actorId,
      clientId,
      title: "Banana",
      sortOrder: 2,
      createdAt: new Date(t0 + 1000),
      updatedAt: new Date(t0 + 3000),
    });
    const ananas = await createNote({
      authorId: actorId,
      clientId,
      title: "Ananas",
      sortOrder: 0,
      createdAt: new Date(t0 + 2000),
      updatedAt: new Date(t0 + 1000),
    });
    const ciliegia = await createNote({
      authorId: actorId,
      clientId,
      title: "Ciliegia",
      sortOrder: 1,
      createdAt: new Date(t0 + 3000),
      updatedAt: new Date(t0 + 2000),
    });

    async function idsFor(sort: "updated" | "created" | "title" | "manual") {
      const res = await noteRepo.list(actorId, { page: 1, pageSize: 20, clientId, sort, kind: "NOTE" });
      return res.items.map((n) => n.id);
    }

    expect(await idsFor("updated")).toEqual([banana.id, ciliegia.id, ananas.id]);
    expect(await idsFor("created")).toEqual([ciliegia.id, ananas.id, banana.id]);
    expect(await idsFor("title")).toEqual([ananas.id, banana.id, ciliegia.id]);
    expect(await idsFor("manual")).toEqual([ananas.id, ciliegia.id, banana.id]);
  });

  it("manual: a parità di sortOrder ordina per createdAt (tie-break), come listInFolder", async () => {
    // `list()` è la vista AGGREGATA (più cartelle insieme, ognuna col proprio
    // sortOrder 0..n-1): una parità qui è la norma, non l'eccezione — senza
    // tie-break l'ordine tra le due sarebbe arbitrario (v. review).
    const actorId = `ZIntegTest-${unique()}`;
    const clientId = `ZIntegTest-client-${unique()}`;
    const t0 = new Date("2026-03-01T00:00:00Z").getTime();

    const prima = await createNote({
      authorId: actorId,
      clientId,
      title: "Prima",
      sortOrder: 0,
      createdAt: new Date(t0 + 1000),
    });
    const seconda = await createNote({
      authorId: actorId,
      clientId,
      title: "Seconda",
      sortOrder: 0,
      createdAt: new Date(t0 + 2000),
    });

    const res = await noteRepo.list(actorId, { page: 1, pageSize: 20, clientId, sort: "manual", kind: "NOTE" });
    expect(res.items.map((n) => n.id)).toEqual([prima.id, seconda.id]);
  });
});

describe("list — ricerca (q)", () => {
  it("filtra per titolo o contenuto, case-insensitive, rispettando la visibilità", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const altro = `ZIntegTest-${unique()}`;
    const marker = `Fattura${unique()}`;

    const perTitolo = await createNote({ authorId: actorId, title: `${marker} urgente`, content: "corpo" });
    const perContenuto = await createNote({
      authorId: actorId,
      title: "Senza titolo rilevante",
      content: `Ricorda di inviare la ${marker} al cliente`,
    });
    const fuoriMatch = await createNote({ authorId: actorId, title: "Altro", content: "altro contenuto" });
    // Nota privata di un altro utente che contiene comunque il marker: la
    // ricerca non deve mai far trapelare una nota che l'attore non vede.
    const privataAltrui = await createNote({
      authorId: altro,
      title: `${marker} privata`,
      content: "corpo",
      isPublic: false,
    });

    const res = await noteRepo.list(actorId, {
      page: 1,
      pageSize: 20,
      sort: "updated",
      q: marker.toLowerCase(),
      kind: "NOTE",
    });
    const ids = res.items.map((n) => n.id);

    expect(ids).toEqual(expect.arrayContaining([perTitolo.id, perContenuto.id]));
    expect(ids).not.toContain(fuoriMatch.id);
    expect(ids).not.toContain(privataAltrui.id);
    expect(res.total).toBe(2);
  });
});

describe("searchForPicker — picker 'collega una nota a un task'", () => {
  it("matcha per titolo oppure per cliente/progetto già risolti dal nome", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const marker = `Kickoff${unique()}`;
    const clientId = `ZIntegTest-client-${unique()}`;
    const projectId = `ZIntegTest-project-${unique()}`;

    const perTitolo = await createNote({ authorId: actorId, title: `${marker} di lunedì` });
    // Titolo e contenuto senza marker: queste due entrano SOLO per
    // appartenenza (clientId/projectId in), che è la parte nuova della ricerca.
    const perCliente = await createNote({ authorId: actorId, title: "Riunione", clientId });
    const perProgetto = await createNote({ authorId: actorId, title: "Riunione", projectId });
    await createNote({ authorId: actorId, title: "Altro", content: "altro contenuto" });

    const res = await noteRepo.searchForPicker(actorId, {
      q: marker.toLowerCase(),
      clientIds: [clientId],
      projectIds: [projectId],
      take: 8,
    });

    expect(new Set(res.map((n) => n.id))).toEqual(
      new Set([perTitolo.id, perCliente.id, perProgetto.id]),
    );
  });

  it("non propone note cestinate né note private altrui", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const altro = `ZIntegTest-${unique()}`;
    const marker = `Kickoff${unique()}`;

    const visibile = await createNote({ authorId: actorId, title: `${marker} attiva` });
    await createNote({
      authorId: actorId,
      title: `${marker} cestinata`,
      deletedAt: new Date(),
    });
    await createNote({ authorId: altro, title: `${marker} privata`, isPublic: false });

    const res = await noteRepo.searchForPicker(actorId, {
      q: marker,
      clientIds: [],
      projectIds: [],
      take: 8,
    });

    expect(res.map((n) => n.id)).toEqual([visibile.id]);
  });
});

describe("searchTitles — picker [[", () => {
  it("cerca solo nel titolo, in Note e Knowledge Base, senza cestinate né private altrui", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const altro = `ZIntegTest-${unique()}`;
    const marker = `Link${unique()}`;

    const nota = await createNote({ authorId: actorId, title: `${marker} nota` });
    const kb = await prisma.note.create({
      data: { authorId: actorId, title: `${marker} guida`, content: "corpo", isPublic: true, kind: "KNOWLEDGE" },
    });
    noteIds.push(kb.id);
    await createNote({ authorId: actorId, title: "Altro", content: `${marker} solo nel corpo` });
    await createNote({ authorId: actorId, title: `${marker} cestinata`, deletedAt: new Date() });
    await createNote({ authorId: altro, title: `${marker} privata`, isPublic: false });

    const res = await noteRepo.searchTitles(actorId, { q: marker.toLowerCase(), take: 8 });
    expect(new Set(res.map((n) => n.id))).toEqual(new Set([nota.id, kb.id]));

    const soloKb = await noteRepo.searchTitles(actorId, { q: marker, take: 8, kind: "KNOWLEDGE" });
    expect(soloKb.map((n) => n.id)).toEqual([kb.id]);
  });

  it("query vuota: le note visibili modificate più di recente, fino a take", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    // Le pubbliche altrui sono visibili anche qui: la "recente" è nel 2030
    // apposta, così resta la prima qualunque cosa ci sia nel DB.
    await createNote({ authorId: actorId, title: "vecchia", isPublic: false, updatedAt: new Date("2020-01-01") });
    const recente = await createNote({ authorId: actorId, title: "recente", isPublic: false, updatedAt: new Date("2030-01-01") });

    const res = await noteRepo.searchTitles(actorId, { q: "", take: 1 });
    expect(res.map((n) => n.id)).toEqual([recente.id]);
  });
});

describe("listInFolder — sort e ricerca", () => {
  it("ordina come richiesto dentro la cartella", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const folderId = `ZIntegTest-folder-${unique()}`;
    const t0 = new Date("2026-02-01T00:00:00Z").getTime();

    const b = await createNote({
      authorId: actorId,
      folderId,
      title: "Banana",
      sortOrder: 1,
      updatedAt: new Date(t0 + 1000),
    });
    const a = await createNote({
      authorId: actorId,
      folderId,
      title: "Ananas",
      sortOrder: 0,
      updatedAt: new Date(t0 + 2000),
    });

    const byManual = await noteRepo.listInFolder(actorId, folderId, { sort: "manual", kind: "NOTE" });
    expect(byManual.map((n) => n.id)).toEqual([a.id, b.id]);

    const byUpdated = await noteRepo.listInFolder(actorId, folderId, { sort: "updated", kind: "NOTE" });
    expect(byUpdated.map((n) => n.id)).toEqual([a.id, b.id]);
  });

  it("filtra per q dentro la cartella, senza uscire dal suo perimetro", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const folderId = `ZIntegTest-folder-${unique()}`;
    const altraCartella = `ZIntegTest-folder-${unique()}`;
    const marker = `Fattura${unique()}`;

    const dentro = await createNote({ authorId: actorId, folderId, title: `${marker} urgente` });
    const fuoriMatch = await createNote({ authorId: actorId, folderId, title: "Altro" });
    const altrCartella = await createNote({
      authorId: actorId,
      folderId: altraCartella,
      title: `${marker} in un'altra cartella`,
    });

    const res = await noteRepo.listInFolder(actorId, folderId, { sort: "updated", q: marker, kind: "NOTE" });
    const ids = res.map((n) => n.id);

    expect(ids).toEqual([dentro.id]);
    expect(ids).not.toContain(fuoriMatch.id);
    expect(ids).not.toContain(altrCartella.id);
  });
});

describe("countByFolder / countByClient", () => {
  it("groupBy: conta solo le note visibili, per cartella e per cliente", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const altro = `ZIntegTest-${unique()}`;
    const cartella = `ZIntegTest-folder-${unique()}`;
    const cliente = `ZIntegTest-client-${unique()}`;

    // Il bucket "" (radice, nessuna cartella) è condiviso con tutte le altre
    // note pubbliche del DB (privacy vera: `isPublic` conta a prescindere
    // dall'autore) — si misura per differenza (prima/dopo), non in assoluto.
    const radicePrima = (await noteRepo.countByFolder(actorId))[""] ?? 0;

    await createNote({ authorId: actorId, folderId: cartella });
    await createNote({ authorId: actorId, folderId: cartella });
    await createNote({ authorId: actorId, folderId: null }); // radice, nessuna cartella
    await createNote({ authorId: actorId, clientId: cliente, folderId: null });
    // Non visibile all'attore: privata di un altro utente, nella stessa
    // cartella/cliente — non deve alterare i conteggi altrui.
    await createNote({ authorId: altro, folderId: cartella, isPublic: false });
    await createNote({ authorId: altro, clientId: cliente, folderId: null, isPublic: false });

    const perCartella = await noteRepo.countByFolder(actorId);
    const perCliente = await noteRepo.countByClient(actorId);

    expect(perCartella[cartella]).toBe(2);
    expect((perCartella[""] ?? 0) - radicePrima).toBe(1);
    expect(perCartella[cliente]).toBeUndefined();
    expect(perCliente[cliente]).toBe(1);
  });
});

describe("createDuplicate — copia in transazione", () => {
  it("inserisce la copia subito dopo l'originale, crea gli allegati e riscrive il contenuto", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const folderId = `folder-${unique()}`;
    const first = await createNote({ authorId: actorId, folderId, sortOrder: 0 });
    const source = await createNote({ authorId: actorId, folderId, sortOrder: 1 });
    const next = await createNote({ authorId: actorId, folderId, sortOrder: 2 });

    const copy = await noteRepo.createDuplicate({
      source,
      data: { authorId: actorId, title: "Copia", content: "img:old-1", type: "TEXT" },
      attachments: [
        {
          sourceId: "old-1",
          fileName: "a.png",
          storageBackend: "s3",
          storageKey: `note/${unique()}.png`,
          fileSize: 10,
          mimeType: "image/png",
          clientId: null,
        },
      ],
      uploadedById: actorId,
      buildContent: (idMap) => `img:${idMap.get("old-1")}`,
    });
    noteIds.push(copy.id);

    const rows = await prisma.attachment.findMany({
      where: { entityType: "note", entityId: copy.id },
    });
    await prisma.attachment.deleteMany({ where: { entityId: copy.id } });

    expect(rows).toHaveLength(1);
    expect(copy.content).toBe(`img:${rows[0].id}`);
    expect(rows[0].uploadedById).toBe(actorId);
    const order = await prisma.note.findMany({
      where: { folderId },
      orderBy: { sortOrder: "asc" },
      select: { id: true },
    });
    expect(order.map((n) => n.id)).toEqual([first.id, source.id, copy.id, next.id]);
  });

  it("se il contenuto non si può costruire, non resta né la nota né l'allegato", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const source = await createNote({ authorId: actorId });
    const storageKey = `note/${unique()}.png`;

    await expect(
      noteRepo.createDuplicate({
        source,
        data: { authorId: actorId, content: "x", type: "TEXT" },
        attachments: [
          {
            sourceId: "old-1",
            fileName: "a.png",
            storageBackend: "s3",
            storageKey,
            fileSize: 10,
            mimeType: "image/png",
            clientId: null,
          },
        ],
        uploadedById: actorId,
        buildContent: () => {
          throw new Error("boom");
        },
      }),
    ).rejects.toThrow("boom");

    expect(await prisma.note.count({ where: { authorId: actorId } })).toBe(1);
    expect(await prisma.attachment.count({ where: { storageKey } })).toBe(0);
  });
});
