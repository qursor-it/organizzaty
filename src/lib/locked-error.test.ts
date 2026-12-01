import { describe, expect, it } from "vitest";
import { actionError, isOrganizationLockedResult } from "@/lib/action-result";
import { OrganizationLockedError, ValidationError } from "@/lib/errors";
import { isOrganizationLockedError } from "./locked-error";

describe("isOrganizationLockedError", () => {
  it("riconosce l'errore dal nome e dal messaggio", () => {
    expect(isOrganizationLockedError(new OrganizationLockedError("locked", null))).toBe(true);
    expect(isOrganizationLockedError({ name: "Error", message: "L'azienda è in cancellazione" })).toBe(true);
  });
  it("non scambia un errore qualunque", () => {
    expect(isOrganizationLockedError(new Error("boom"))).toBe(false);
  });
});

describe("actionError con l'azienda bloccata", () => {
  it("porta il codice e viene riconosciuto", () => {
    const r = actionError(new OrganizationLockedError("locked", null));
    expect(r.code).toBe("ORGANIZATION_LOCKED");
    expect(isOrganizationLockedResult(r)).toBe(true);
    expect(isOrganizationLockedResult(actionError(new OrganizationLockedError("suspended", null)))).toBe(true);
  });
  it("un errore normale non ha codice e un esito riuscito non e' bloccato", () => {
    const r = actionError(new ValidationError("no"));
    expect(r.code).toBeUndefined();
    expect(isOrganizationLockedResult(r)).toBe(false);
    expect(isOrganizationLockedResult({ ok: true })).toBe(false);
  });
});
