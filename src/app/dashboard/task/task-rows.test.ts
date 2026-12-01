import { describe, expect, it } from "vitest";
import { mapTaskRows } from "./task-rows";

const base = {
  id: "t1",
  code: "HUB-1",
  title: "Titolo",
  status: "todo",
  priority: "medium",
  ownerId: null,
  clientId: null,
  projectId: null,
} as const;

const empty = new Map<string, string>();

describe("mapTaskRows, nome dell'assegnatario", () => {
  const userNames = new Map([
    ["attivo", "Anna Attiva"],
    ["disattivo", "Dario Disattivato"],
  ]);
  const nome = (assignedToId: string | null) =>
    mapTaskRows([{ ...base, assignedToId }], { userNames, clientName: empty, projectName: empty })[0]
      .assigneeName;

  it("membro attivo (anche se l'attore non puo' elencare gli utenti): il nome", () => {
    expect(nome("attivo")).toBe("Anna Attiva");
  });

  it("membro disattivato: il nome", () => {
    expect(nome("disattivo")).toBe("Dario Disattivato");
  });

  it("non membro: Ex membro", () => {
    expect(nome("uscito")).toBe("Ex membro");
  });

  it("nessun assegnatario: null", () => {
    expect(nome(null)).toBeNull();
  });
});
