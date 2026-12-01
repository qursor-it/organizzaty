import { describe, expect, it } from "vitest";
import { TaskPriority, TaskStatus } from "@/generated/prisma/client";
import {
  decideNoteAction,
  decideTaskAction,
  type ExistingNoteState,
  type ExistingTaskState,
  type IncomingNoteState,
  type IncomingTaskState,
} from "./doc-import.merge";
import type { NoteActionKind, PlanReason, TaskActionKind } from "./doc-import.types";

/**
 * `decideTaskAction` è pura: qui si prova la tabella di decisione per intero,
 * senza database e senza mock. È il posto in cui la policy "la board vince
 * sullo stato, il documento vince sul contenuto" o è vera o non lo è.
 */

const DOC = "claude:docs/plan.md#";
const ALTRO_DOC = "claude:docs/altro.md#";

function existing(over: Partial<ExistingTaskState> = {}): ExistingTaskState {
  return {
    id: "t1",
    code: "HUB-1",
    externalId: `${DOC}auth`,
    title: "Rifattorizzare l'auth",
    description: "<p>vecchia</p>",
    status: TaskStatus.todo,
    priority: TaskPriority.medium,
    startDate: null,
    dueDate: null,
    estimatedHours: null,
    assignedToId: null,
    clientId: null,
    projectId: null,
    workspaceId: "w1",
    archivedAt: null,
    deletedAt: null,
    ...over,
  };
}

function incoming(over: Partial<IncomingTaskState> = {}): IncomingTaskState {
  return {
    key: "auth",
    externalId: `${DOC}auth`,
    sourcePrefixes: [DOC],
    title: "Rifattorizzare l'auth",
    descriptionLocked: false,
    ...over,
  };
}

type CasoDecisione = [
  caso: string,
  before: ExistingTaskState | null,
  after: IncomingTaskState,
  action: TaskActionKind,
  reason: PlanReason | undefined,
];

const TABELLA: CasoDecisione[] = [
  ["non esiste in HUB", null, incoming(), "create", undefined],
  ["esiste e coincide", existing(), incoming(), "unchanged", undefined],
  [
    "esiste e il titolo diverge",
    existing(),
    incoming({ title: "Nuovo titolo" }),
    "update",
    undefined,
  ],
  ["cancellato", existing({ deletedAt: new Date() }), incoming(), "skipped", "deleted"],
  ["archiviato", existing({ archivedAt: new Date() }), incoming(), "skipped", "archived"],
  [
    "trovato per codice e mai ancorato",
    existing({ externalId: null }),
    incoming(),
    "adopt",
    undefined,
  ],
  [
    "ancorato allo stesso documento con una key vecchia",
    existing({ externalId: `${DOC}autenticazione` }),
    incoming(),
    "rekey",
    undefined,
  ],
  [
    "ancorato a un altro documento",
    existing({ externalId: `${ALTRO_DOC}auth` }),
    incoming(),
    "skipped",
    "foreign-external-id",
  ],
];

describe("decideTaskAction — tabella di decisione", () => {
  it.each(TABELLA)("%s → %s", (_caso, before, after, action, reason) => {
    const decision = decideTaskAction(before, after);
    expect(decision.action).toBe(action);
    expect(decision.reason).toBe(reason);
    if (action === "unchanged" || action === "skipped" || action === "create") {
      expect(decision.changed).toEqual([]);
    }
  });

  it("il rekey riallinea l'ancora e aggiorna comunque i campi", () => {
    const decision = decideTaskAction(
      existing({ externalId: `${ALTRO_DOC}auth` }),
      incoming({ sourcePrefixes: [DOC, ALTRO_DOC], title: "Nuovo titolo" }),
    );
    // Stesso documento sotto il nome precedente (previousRef): non è estraneo.
    expect(decision.action).toBe("rekey");
    expect(decision.changed).toEqual(["title", "externalId"]);
  });

  it("un task skippato non riporta mai campi da scrivere", () => {
    const decision = decideTaskAction(
      existing({ deletedAt: new Date() }),
      incoming({ title: "Nuovo titolo", dueDate: new Date("2026-09-01T00:00:00.000Z") }),
    );
    expect(decision.changed).toEqual([]);
    expect(decision.warnings).toHaveLength(1);
  });
});

describe("decideTaskAction — semantica assente / null / valorizzato", () => {
  const conScadenza = existing({ dueDate: new Date("2026-09-01T00:00:00.000Z") });

  const CASI: [caso: string, dueDate: Date | null | undefined, cambia: boolean][] = [
    ["assente: non tocca la scadenza messa da un umano", undefined, false],
    ["null: azzera la scadenza", null, true],
    ["valorizzato: imposta la scadenza", new Date("2026-10-15T00:00:00.000Z"), true],
  ];

  it.each(CASI)("%s", (_caso, dueDate, cambia) => {
    const decision = decideTaskAction(conScadenza, incoming({ dueDate }));
    expect(decision.changed.includes("dueDate")).toBe(cambia);
  });

  it("le date si confrontano per giorno, non per istante", () => {
    const decision = decideTaskAction(
      conScadenza,
      incoming({ dueDate: new Date("2026-09-01T00:00:00.000Z") }),
    );
    expect(decision.action).toBe("unchanged");
  });
});

describe("decideTaskAction — assegnatario", () => {
  it("task libero: il documento lo assegna", () => {
    const decision = decideTaskAction(existing(), incoming({ assignedToId: "u1" }));
    expect(decision.changed).toContain("assignedToId");
    expect(decision.warnings).toEqual([]);
  });

  it("task già assegnato ad altri: warning, nessuna riassegnazione", () => {
    const decision = decideTaskAction(
      existing({ assignedToId: "u2" }),
      incoming({ assignedToId: "u1" }),
    );
    expect(decision.changed).not.toContain("assignedToId");
    expect(decision.reason).toBe("assignee-kept");
    expect(decision.warnings).toHaveLength(1);
  });

  it("null esplicito su un task assegnato: non lo libera", () => {
    const decision = decideTaskAction(
      existing({ assignedToId: "u2" }),
      incoming({ assignedToId: null }),
    );
    expect(decision.changed).not.toContain("assignedToId");
    expect(decision.reason).toBe("assignee-kept");
  });
});

describe("decideTaskAction — descrizione collaborativa", () => {
  it("con un CollabDoc aperto la descrizione non si scrive, gli altri campi sì", () => {
    const decision = decideTaskAction(
      existing(),
      incoming({
        title: "Nuovo titolo",
        descriptionHtml: "<p>nuova</p>",
        priority: TaskPriority.high,
        descriptionLocked: true,
      }),
    );
    expect(decision.action).toBe("update");
    expect(decision.changed).toEqual(["title", "priority"]);
    expect(decision.reason).toBe("collab-locked");
    expect(decision.warnings).toHaveLength(1);
  });

  it("senza CollabDoc la descrizione si aggiorna", () => {
    const decision = decideTaskAction(
      existing(),
      incoming({ descriptionHtml: "<p>nuova</p>" }),
    );
    expect(decision.changed).toEqual(["description"]);
    expect(decision.reason).toBeUndefined();
  });
});

describe("decideNoteAction", () => {
  const nota: ExistingNoteState = {
    id: "n1",
    title: "Piano",
    content: "<p>vecchio</p>",
    deletedAt: null,
  };

  const CASI: [
    caso: string,
    before: ExistingNoteState | null,
    after: IncomingNoteState,
    action: NoteActionKind,
    changed: string[],
  ][] = [
    ["non esiste", null, { contentHtml: "<p>x</p>", contentLocked: false }, "create", []],
    [
      "coincide",
      nota,
      { title: "Piano", contentHtml: "<p>vecchio</p>", contentLocked: false },
      "unchanged",
      [],
    ],
    [
      "contenuto diverso",
      nota,
      { contentHtml: "<p>nuovo</p>", contentLocked: false },
      "update",
      ["content"],
    ],
    [
      "eliminata: non si ricrea",
      { ...nota, deletedAt: new Date() },
      { contentHtml: "<p>nuovo</p>", contentLocked: false },
      "skipped",
      [],
    ],
  ];

  it.each(CASI)("%s → %s", (_caso, before, after, action, changed) => {
    const decision = decideNoteAction(before, after);
    expect(decision.action).toBe(action);
    expect(decision.changed).toEqual(changed);
  });

  it("nota aperta in collaborativo: il titolo cambia, il corpo no", () => {
    const decision = decideNoteAction(nota, {
      title: "Piano rivisto",
      contentHtml: "<p>nuovo</p>",
      contentLocked: true,
    });
    expect(decision.changed).toEqual(["title"]);
    expect(decision.reason).toBe("collab-locked");
  });
});
