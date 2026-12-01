import { describe, it, expect } from "vitest";
import {
  createNotificationsDeduped,
  buildMentionNotifications,
  selectRecentEditors,
  type NotificationDelegate,
  type NotificationInsert,
  type RecentEditorEntry,
} from "./notifications-core";

/**
 * notifications-core.ts è framework-free (delegate strutturale, niente
 * import concreto di Prisma): qui lo testiamo con un delegate finto
 * in-memory, che l'app (prisma.notification) e il sidecar (il suo prisma)
 * soddisfano entrambi via cast (vedi notification.repository.ts).
 */

interface FakeRow extends NotificationInsert {
  id: string;
  readAt: Date | null;
}

function makeFakeDelegate(seed: FakeRow[] = []): {
  delegate: NotificationDelegate;
  rows: FakeRow[];
} {
  const rows = [...seed];
  let nextId = rows.length + 1;

  const delegate: NotificationDelegate = {
    async findMany(args) {
      const ids = args.where.userId.in;
      const org = args.where.organizationId;
      return rows
        .filter(
          (r) =>
            ids.includes(r.userId) &&
            r.readAt === null &&
            (org === undefined || r.organizationId === org),
        )
        .map((r) => ({
          userId: r.userId,
          type: r.type,
          entityType: r.entityType,
          entityId: r.entityId,
        }));
    },
    async createMany(args) {
      for (const data of args.data) {
        rows.push({ ...data, id: `n${nextId++}`, readAt: null });
      }
      return { count: args.data.length };
    },
  };

  return { delegate, rows };
}

function row(over: Partial<NotificationInsert> = {}): NotificationInsert {
  return {
    userId: "u1",
    type: "mention",
    actorId: "actor1",
    title: "Titolo",
    snippet: null,
    url: "/dashboard/task/1",
    entityType: "task",
    entityId: "t1",
    ...over,
  };
}

describe("createNotificationsDeduped", () => {
  it("array vuoto → nessuna chiamata, ritorna []", async () => {
    const { delegate, rows } = makeFakeDelegate();
    const inserted = await createNotificationsDeduped(delegate, []);
    expect(inserted).toEqual([]);
    expect(rows).toHaveLength(0);
  });

  it("inserisce quando non esiste alcun duplicato", async () => {
    const { delegate, rows } = makeFakeDelegate();
    const inserted = await createNotificationsDeduped(delegate, [row()]);
    expect(inserted).toEqual(["u1"]);
    expect(rows).toHaveLength(1);
  });

  it("salta l'inserimento se il destinatario ha già una notifica NON letta identica (type, entityType, entityId)", async () => {
    const { delegate, rows } = makeFakeDelegate([
      { ...row(), id: "n0", readAt: null },
    ]);
    const inserted = await createNotificationsDeduped(delegate, [row()]);
    expect(inserted).toEqual([]);
    expect(rows).toHaveLength(1); // nessuna riga aggiunta
  });

  it("inserisce se il duplicato esistente è già letto", async () => {
    const { delegate, rows } = makeFakeDelegate([
      { ...row(), id: "n0", readAt: new Date() },
    ]);
    const inserted = await createNotificationsDeduped(delegate, [row()]);
    expect(inserted).toEqual(["u1"]);
    expect(rows).toHaveLength(2);
  });

  it("una entità/tipo diversi per lo stesso utente non sono considerati duplicati", async () => {
    const { delegate, rows } = makeFakeDelegate([
      { ...row({ entityId: "t2" }), id: "n0", readAt: null },
    ]);
    const inserted = await createNotificationsDeduped(delegate, [row({ entityId: "t1" })]);
    expect(inserted).toEqual(["u1"]);
    expect(rows).toHaveLength(2);
  });

  it("destinatari diversi non si bloccano a vicenda", async () => {
    const { delegate, rows } = makeFakeDelegate();
    const inserted = await createNotificationsDeduped(delegate, [
      row({ userId: "u1" }),
      row({ userId: "u2" }),
    ]);
    expect(inserted.sort()).toEqual(["u1", "u2"]);
    expect(rows).toHaveLength(2);
  });

  it("ritorna solo gli userId effettivamente inseriti, non quelli saltati", async () => {
    const { delegate } = makeFakeDelegate([{ ...row({ userId: "u1" }), id: "n0", readAt: null }]);
    const inserted = await createNotificationsDeduped(delegate, [
      row({ userId: "u1" }), // duplicato → saltato
      row({ userId: "u2" }), // nuovo → inserito
    ]);
    expect(inserted).toEqual(["u2"]);
  });
});

describe("createNotificationsDeduped con organizationId", () => {
  it("mette l'azienda in ogni riga creata", async () => {
    const { delegate, rows } = makeFakeDelegate();
    await createNotificationsDeduped(
      delegate,
      [row({ userId: "u1" }), row({ userId: "u2" })],
      "org-b",
    );
    expect(rows.map((r) => r.organizationId)).toEqual(["org-b", "org-b"]);
  });

  it("senza organizationId le righe restano senza (ci pensa il contesto dell'app)", async () => {
    const { delegate, rows } = makeFakeDelegate();
    await createNotificationsDeduped(delegate, [row()]);
    expect(rows[0].organizationId).toBeUndefined();
  });

  it("il dedup guarda solo le notifiche della stessa azienda", async () => {
    const { delegate, rows } = makeFakeDelegate([
      { ...row(), organizationId: "org-a", id: "n0", readAt: null },
    ]);
    const inserted = await createNotificationsDeduped(delegate, [row()], "org-b");
    expect(inserted).toEqual(["u1"]);
    expect(rows).toHaveLength(2);
  });
});

describe("buildMentionNotifications", () => {
  const base = {
    entityType: "note",
    entityId: "note1",
    label: "Roadmap",
    url: "/dashboard/note?note=note1",
  };

  it("un solo editor in editing → mention attribuita con il suo nome", () => {
    const rows = buildMentionNotifications({
      ...base,
      added: ["u2"],
      editingUserIds: ["u1"],
      editingUserNames: { u1: "Marco" },
    });
    expect(rows).toEqual([
      {
        userId: "u2",
        type: "mention",
        actorId: "u1",
        title: "«Marco» ti ha menzionato in «Roadmap»",
        url: "/dashboard/note?note=note1",
        entityType: "note",
        entityId: "note1",
      },
    ]);
  });

  it("più editor in editing → mention non attribuita", () => {
    const rows = buildMentionNotifications({
      ...base,
      added: ["u2"],
      editingUserIds: ["u1", "u3"],
      editingUserNames: { u1: "Marco", u3: "Anna" },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].actorId).toBeNull();
    expect(rows[0].title).toBe("Sei stato menzionato in «Roadmap»");
  });

  it("self-mention esclusa: l'unico editor non viene notificato se menziona se stesso", () => {
    const rows = buildMentionNotifications({
      ...base,
      added: ["u1", "u2"],
      editingUserIds: ["u1"],
      editingUserNames: { u1: "Marco" },
    });
    expect(rows.map((r) => r.userId)).toEqual(["u2"]);
  });

  it("added vuoto → nessuna riga", () => {
    const rows = buildMentionNotifications({
      ...base,
      added: [],
      editingUserIds: ["u1"],
      editingUserNames: { u1: "Marco" },
    });
    expect(rows).toEqual([]);
  });

  it("duplicati in added collassati", () => {
    const rows = buildMentionNotifications({
      ...base,
      added: ["u2", "u2"],
      editingUserIds: [],
      editingUserNames: {},
    });
    expect(rows).toHaveLength(1);
  });

  it("un solo editor in editing ma senza nome risolto (editingUserNames mancante per il suo id) → non attribuita", () => {
    // Caso emerso dal cablaggio reale (sidecar, Fase 4): editingUserIds ed
    // editingUserNames vengono entrambi dalla stessa presence snapshot (vedi
    // services/collab/hooks.ts), quindi un id senza nome non dovrebbe
    // accadere in pratica — ma la funzione non deve MAI attribuire un attore
    // "senza nome" nel titolo (es. "«undefined» ti ha menzionato…").
    const rows = buildMentionNotifications({
      ...base,
      added: ["u2"],
      editingUserIds: ["u1"],
      editingUserNames: {},
    });
    expect(rows[0].actorId).toBeNull();
    expect(rows[0].title).toBe("Sei stato menzionato in «Roadmap»");
  });
});

describe("selectRecentEditors", () => {
  const NOW = 1_000_000;
  const WINDOW = 15_000;

  function entry(over: Partial<RecentEditorEntry> = {}): RecentEditorEntry {
    return { userId: "u1", name: "Gianni", at: NOW - 1_000, ...over };
  }

  it("include chi ha editato dentro la finestra", () => {
    const result = selectRecentEditors([entry()], WINDOW, NOW);
    expect(result).toEqual([{ userId: "u1", name: "Gianni" }]);
  });

  it("esclude chi ha editato fuori dalla finestra", () => {
    const result = selectRecentEditors(
      [entry({ at: NOW - WINDOW - 1 })],
      WINDOW,
      NOW,
    );
    expect(result).toEqual([]);
  });

  it("il bordo esatto della finestra è incluso", () => {
    const result = selectRecentEditors([entry({ at: NOW - WINDOW })], WINDOW, NOW);
    expect(result).toHaveLength(1);
  });
});
