import { describe, expect, it } from "vitest";
import { issuerFieldLabel } from "./invoicing-labels";

describe("issuerFieldLabel", () => {
  it("in modalità azienda la persona è la responsabile, altrimenti l'emittente", () => {
    expect(issuerFieldLabel("azienda")).toBe("Responsabile");
    expect(issuerFieldLabel("professionista")).toBe("Emittente");
  });
});
