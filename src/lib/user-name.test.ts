import { describe, expect, it } from "vitest";
import { displayUserName, EX_MEMBER_LABEL } from "./user-name";

describe("displayUserName", () => {
  it("torna il nome quando c'e'", () => {
    expect(displayUserName("Giulia Rossi")).toBe("Giulia Rossi");
  });

  it("torna Ex membro per null, undefined e stringhe vuote", () => {
    expect(displayUserName(null)).toBe("Ex membro");
    expect(displayUserName(undefined)).toBe("Ex membro");
    expect(displayUserName("")).toBe("Ex membro");
    expect(displayUserName("   ")).toBe("Ex membro");
    expect(EX_MEMBER_LABEL).toBe("Ex membro");
  });
});
