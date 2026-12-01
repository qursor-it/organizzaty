// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TimelineView } from "./timeline-view";
import type { TimelineEventData } from "@/modules/timeline/timeline.types";

afterEach(cleanup);

function makeEvent(over: Partial<TimelineEventData> = {}): TimelineEventData {
  return {
    id: "t1",
    entityType: "Note",
    entityId: "n1",
    clientId: "c1",
    type: "note_created",
    title: "Nota «Verbale call»",
    description: null,
    occurredAt: new Date("2026-01-10T10:00:00Z"),
    createdById: "u1",
    createdByName: "Luca",
    ...over,
  };
}

/** N eventi nota, uno per giorno diverso (così i gruppi non si accavallano). */
function manyEvents(n: number): TimelineEventData[] {
  return Array.from({ length: n }, (_, i) =>
    makeEvent({
      id: `t${i}`,
      title: `Nota numero ${i}`,
      occurredAt: new Date(2026, 0, 20 - i, 10, 0, 0),
    }),
  );
}

describe("TimelineView", () => {
  it("mostra i primi 15 eventi e «Mostra altri» rivela i restanti", () => {
    render(<TimelineView events={manyEvents(18)} />);

    expect(screen.getByText("Nota numero 14")).toBeTruthy();
    expect(screen.queryByText("Nota numero 15")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Mostra altri/ }));

    expect(screen.getByText("Nota numero 17")).toBeTruthy();
  });

  it("il chip di categoria tiene solo gli eventi di quell'ambito", () => {
    render(
      <TimelineView
        events={[
          makeEvent({ id: "t1", title: "Nota interna" }),
          makeEvent({
            id: "t2",
            type: "quote_created",
            entityType: "Quote",
            entityId: "q1",
            title: "Preventivo PRE-2025-014 creato",
          }),
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Commerciale/ }));

    expect(screen.getByText("Preventivo PRE-2025-014 creato")).toBeTruthy();
    expect(screen.queryByText("Nota interna")).toBeNull();
  });

  // Senza una voce in TYPE_META l'evento cadrebbe nel fallback di `metaFor`,
  // che usa il tipo grezzo come etichetta (title dell'icona).
  it("l'evento knowledge_created è mappato, non finisce nel fallback", () => {
    render(
      <TimelineView
        events={[makeEvent({ type: "knowledge_created", title: "Voce «Onboarding»" })]}
      />,
    );

    expect(screen.getByText("Voce «Onboarding»")).toBeTruthy();
    expect(screen.queryByTitle("knowledge_created")).toBeNull();
  });

  it("gli eventi della pagina corrente non linkano a sé stessi, gli altri sì", () => {
    render(
      <TimelineView
        selfEntityId="q1"
        events={[
          makeEvent({ id: "a", entityType: "Quote", entityId: "q1", type: "quote_created", title: "Preventivo creato" }),
          makeEvent({ id: "b", entityType: "Invoice", entityId: "i1", type: "invoice_created", title: "Fattura creata" }),
        ]}
      />,
    );

    expect(screen.queryByRole("link", { name: "Preventivo creato" })).toBeNull();
    expect(screen.getByRole("link", { name: "Fattura creata" }).getAttribute("href")).toBe(
      "/dashboard/fatture/i1",
    );
  });
});
