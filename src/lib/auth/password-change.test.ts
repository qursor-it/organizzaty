import { describe, expect, it } from "vitest";


import { isStaleAfterPasswordChange } from "./password-change";

const changed = new Date("2026-10-09T10:00:00.000Z");
const before = changed.getTime() - 1_000;
const after = changed.getTime() + 1_000;

describe("sessioni e cambio della password", () => {
  it("una sessione nata prima del cambio non vale", () => {
    expect(isStaleAfterPasswordChange(changed, before)).toBe(true);
  });
  it("una sessione nata dopo il cambio vale", () => {
    expect(isStaleAfterPasswordChange(changed, after)).toBe(false);
  });
  it("senza istante di login e con la password cambiata non vale (fallisce chiuso)", () => {
    expect(isStaleAfterPasswordChange(changed, undefined)).toBe(true);
    expect(isStaleAfterPasswordChange(changed, Number.NaN)).toBe(true);
  });
  it("password mai cambiata: nessuna sessione e' toccata, con o senza istante di login", () => {
    expect(isStaleAfterPasswordChange(null, before)).toBe(false);
    expect(isStaleAfterPasswordChange(null, undefined)).toBe(false);
  });
});
