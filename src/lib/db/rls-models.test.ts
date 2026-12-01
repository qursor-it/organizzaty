import { describe, expect, it } from "vitest";
import { RLS_EXEMPT_MODELS, RLS_MEMBERSHIP_MODELS, readSchemaModels } from "./rls-models";

describe("RLS_EXEMPT_MODELS", () => {
  it("ogni modello esente ha un motivo", () => {
    for (const [model, reason] of Object.entries(RLS_EXEMPT_MODELS)) {
      expect(reason.trim(), model).not.toBe("");
    }
  });

  it("nessun modello esente ha organizationId, e tutti esistono nello schema", () => {
    const models = new Map(readSchemaModels().map((m) => [m.name, m]));
    for (const name of Object.keys(RLS_EXEMPT_MODELS)) {
      expect(models.has(name), `${name} non e' nello schema`).toBe(true);
      expect(models.get(name)?.hasOrganizationId, `${name} ha organizationId: serve la policy`).toBe(false);
    }
  });

  it("i modelli con policy per membership non sono esenti, non hanno organizationId e hanno un motivo", () => {
    const models = new Map(readSchemaModels().map((m) => [m.name, m]));
    for (const [name, { policies, reason }] of Object.entries(RLS_MEMBERSHIP_MODELS)) {
      expect(name in RLS_EXEMPT_MODELS, `${name} e' anche esente`).toBe(false);
      expect(models.get(name)?.hasOrganizationId, name).toBe(false);
      expect(reason.trim(), name).not.toBe("");
      expect(policies.length, name).toBeGreaterThan(0);
    }
  });
});
