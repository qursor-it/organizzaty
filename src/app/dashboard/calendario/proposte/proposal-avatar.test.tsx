// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { ProposalAvatarStack } from "./proposal-avatar";

afterEach(cleanup);

const users = [{ id: "u1", name: "Anna Rossi" }];

describe("ProposalAvatarStack", () => {
  it("chi ha votato e non e' piu' membro si chiama Ex membro, anche senza i nomi risolti (dialog di voto)", () => {
    const { container } = render(<ProposalAvatarStack userIds={["u1", "gone"]} users={users} />);
    const titles = Array.from(container.querySelectorAll("[title]")).map((e) => e.getAttribute("title"));
    expect(titles).toEqual(["Anna Rossi", "Ex membro"]);
  });

  it("con i nomi risolti, l'ex membro che manca dalla mappa resta Ex membro", () => {
    const { container } = render(
      <ProposalAvatarStack userIds={["gone"]} users={users} names={{ u1: "Anna Rossi" }} />,
    );
    expect(container.querySelector("[title]")?.getAttribute("title")).toBe("Ex membro");
  });

  it("un membro disattivato (fuori da users ma nei nomi risolti) mostra il suo nome", () => {
    const { container } = render(
      <ProposalAvatarStack userIds={["off", "gone"]} users={users} names={{ off: "Dina Disattiva" }} />,
    );
    const titles = Array.from(container.querySelectorAll("[title]")).map((e) => e.getAttribute("title"));
    expect(titles).toEqual(["Dina Disattiva", "Ex membro"]);
  });
});
