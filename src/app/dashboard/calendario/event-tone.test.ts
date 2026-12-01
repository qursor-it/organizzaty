import { describe, expect, it } from "vitest";
import { eventTone } from "./event-tone";

describe("eventTone", () => {
  it("è neutral senza cliente", () => {
    expect(eventTone(null)).toBe("neutral");
    expect(eventTone(undefined)).toBe("neutral");
    expect(eventTone("")).toBe("neutral");
  });

  it("è deterministico: stesso clientId → stesso tono", () => {
    const id = "cmf0abc123xyz";
    expect(eventTone(id)).toBe(eventTone(id));
  });

  it("non usa mai warning (riservato alle proposte) né muted", () => {
    const ids = Array.from({ length: 50 }, (_, i) => `client-${i}`);
    for (const id of ids) {
      expect(["info", "accent", "success", "orange", "danger"]).toContain(
        eventTone(id),
      );
    }
  });
});
