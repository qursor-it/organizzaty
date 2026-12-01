// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { ParticipantsField } from "./participants-field";

beforeAll(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia;
});

afterEach(cleanup);

describe("ParticipantsField", () => {
  it("un partecipante che non e' piu' membro si vede come Ex membro, non Utente", () => {
    const { container } = render(
      <ParticipantsField
        users={[{ id: "u1", name: "Anna Rossi" }]}
        participantIds={["u1", "gone"]}
        onParticipantIdsChange={() => {}}
        externalEmails={[]}
        onExternalEmailsChange={() => {}}
        idPrefix="t"
      />,
    );
    const titles = Array.from(container.querySelectorAll("span[title]")).map((e) => e.getAttribute("title"));
    expect(titles).toEqual(["Anna Rossi", "Ex membro"]);
  });

  it("un partecipante disattivato (nei nomi risolti, non nell'elenco) mostra il suo nome", () => {
    const { container } = render(
      <ParticipantsField
        users={[{ id: "u1", name: "Anna Rossi" }]}
        names={{ off: "Dina Disattiva" }}
        participantIds={["off"]}
        onParticipantIdsChange={() => {}}
        externalEmails={[]}
        onExternalEmailsChange={() => {}}
        idPrefix="t"
      />,
    );
    expect(container.querySelector("span[title]")?.getAttribute("title")).toBe("Dina Disattiva");
  });
});
